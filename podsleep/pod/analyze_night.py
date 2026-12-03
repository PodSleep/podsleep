"""
PodSleep night analysis. Runs on the Pod once a day (scheduled by PodSleep's server add-on) and uses Free Sleep's
own sensor loading and presence detection, with three changes that let it find whole nights:

  1. it runs after you've got up (early afternoon) rather than at the bed's off time;
  2. the two sensors are lined up to the second before they're joined;
  3. breaks of up to 45 minutes stay part of the same night (Free Sleep allows 15).

A night it finds is saved only if Free Sleep hasn't already recorded one at least as long for the same time.
A shorter overlapping record for that side (a night cut off early) is replaced. Nothing else is changed.
Prints one JSON line with the result, which the server add-on shows in Settings > Sleep tracking.

  /home/dac/venv/bin/python analyze_night.py --side right --start "2026-11-24 07:00:00" --end "2026-11-25 02:00:00" [--dry-run]
(times are UTC)
"""
import argparse
import json
import os
import sys
from datetime import datetime, timezone

FREE_SLEEP_BIOMETRICS = '/home/dac/free-sleep/biometrics/'
sys.path.append(FREE_SLEEP_BIOMETRICS)
sys.path.append(FREE_SLEEP_BIOMETRICS + 'sleep_detection/')
os.chdir(FREE_SLEEP_BIOMETRICS)

from get_logger import get_logger  # noqa: E402  (must come before Free Sleep's other modules)
logger = get_logger('sleep-analyzer')

import pandas as pd  # noqa: E402
from load_raw_files import load_raw_files  # noqa: E402
from piezo_data import load_piezo_df, detect_presence_piezo  # noqa: E402
from sleep_detection.cap_data import load_cap_df, load_baseline, detect_presence_cap  # noqa: E402
from sleep_detection.sleep_detector import build_sleep_records  # noqa: E402
from resource_usage import get_available_memory_mb  # noqa: E402
import db  # noqa: E402

MAX_GAP_MINUTES = 45  # a test night had a 29-min break; 60 pulled in the evening


def utc(text: str) -> datetime:
    return datetime.strptime(text, '%Y-%m-%d %H:%M:%S').replace(tzinfo=timezone.utc)


def find_nights(side: str, start: datetime, end: datetime):
    """Free Sleep's presence detection, with the sensors lined up to the second, then nights with breaks of up to 45 min."""
    data = load_raw_files('/persistent/', start, end, side, sensor_count=1, raw_data_types=['capSense', 'piezo-dual'])
    piezo_df = load_piezo_df(data, side)
    cap_df = load_cap_df(data, side)
    cap_format = cap_df.attrs['cap_format']
    del data
    # Same settings as Free Sleep's detect_sleep().
    detect_presence_piezo(piezo_df, side, rolling_seconds=10, threshold_percent=0.70,
                          range_threshold=20_000, range_rolling_seconds=10, clean=True)
    piezo_df = piezo_df.groupby(piezo_df.index.floor('s')).max()
    cap_df = cap_df.groupby(cap_df.index.floor('s')).mean(numeric_only=True)
    piezo_df.index.name = 'ts'
    cap_df.index.name = 'ts'
    merged = piezo_df.merge(cap_df, on='ts', how='inner')
    # As Free Sleep's detect_sleep() does; without it a false 57-min gap split a test night.
    merged.drop_duplicates(inplace=True)
    detect_presence_cap(merged, load_baseline(side, cap_format=cap_format), side,
                        occupancy_threshold=5, rolling_seconds=10, threshold_percent=0.90, clean=False)
    merged[f'final_{side}_occupied'] = merged[f'piezo_{side}1_presence'] + merged[f'cap_{side}_occupied']
    return build_sleep_records(merged, side, max_gap_in_minutes=MAX_GAP_MINUTES)


def save_night(record, dry_run: bool) -> str:
    """Save the night unless an overlapping record for this side is already at least as long."""
    side = record['side']
    start = int(pd.Timestamp(record['entered_bed_at']).tz_localize('UTC').timestamp())
    end = int(pd.Timestamp(record['left_bed_at']).tz_localize('UTC').timestamp())
    rows = db.conn.execute(
        'SELECT id, entered_bed_at, left_bed_at FROM sleep_records WHERE side = ? AND entered_bed_at < ? AND left_bed_at > ?',
        (side, end, start),
    ).fetchall()
    if any((row_end - row_start) >= (end - start) for _, row_start, row_end in rows):
        return 'already recorded'
    if dry_run:
        return 'would save' + (f' (replacing {len(rows)} shorter)' if rows else '')
    for row_id, _, _ in rows:
        db.conn.execute('DELETE FROM sleep_records WHERE id = ?', (row_id,))
    db.insert_sleep_records([record])
    return 'saved' + (f' (replaced {len(rows)} shorter)' if rows else '')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--side', choices=['left', 'right'], required=True)
    parser.add_argument('--start', required=True)
    parser.add_argument('--end', required=True)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    result = {'side': args.side, 'ranAt': datetime.now(timezone.utc).isoformat(), 'nights': [], 'error': None}
    try:
        if get_available_memory_mb() < 400:
            raise MemoryError('Not enough free memory on the Pod to analyse the night')
        for record in find_nights(args.side, utc(args.start), utc(args.end)):
            outcome = save_night(record, args.dry_run)
            result['nights'].append({
                'enteredBedAt': pd.Timestamp(record['entered_bed_at']).tz_localize('UTC').isoformat(),
                'leftBedAt': pd.Timestamp(record['left_bed_at']).tz_localize('UTC').isoformat(),
                'hours': round((record['left_bed_at'] - record['entered_bed_at']).total_seconds() / 3600, 1),
                'outcome': outcome,
            })
    except Exception as error:  # report rather than crash, so Settings can show what happened
        logger.error(error)
        result['error'] = repr(error)
    print('PODSLEEP_RESULT ' + json.dumps(result))


if __name__ == '__main__':
    main()
