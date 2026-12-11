// PodSleep: pure timing helpers for "which scheduled night is running now". No database or device access,
// so they can be tested on their own (tests/schedule-save.test.mjs).
import type { DailySchedule, DayOfWeek, Side } from '../../db/schedulesSchema.js';

const DAY_MINUTES = 1440;
const SIDES: Side[] = ['left', 'right'];

const toMinutes = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours * 60 + minutes) % DAY_MINUTES;
};

/** Minutes forward from one clock time to another, wrapping past midnight. */
const forward = (from: number, to: number) => (((to - from) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

/** The temperature in effect `since` minutes after this night's bed-on. */
const temperatureAt = (daily: DailySchedule, since: number) => {
  const on = toMinutes(daily.power.on);
  const changes = Object.entries(daily.temperatures || {})
    .map(([time, temperatureF]) => ({ offset: forward(on, toMinutes(time)), temperatureF }))
    .sort((a, b) => a.offset - b.offset);
  let temperatureF = daily.power.onTemperature;
  for (const change of changes)
    if (change.offset <= since)
      temperatureF = change.temperatureF;
  return temperatureF;
};

export type NightNow = { day: DayOfWeek; temperatureF: number };
export type CandidateNight = { day: DayOfWeek; daysBack: 0 | 1; daily?: DailySchedule };

/**
 * The scheduled night running at `nowMinutes` (minutes past midnight today) and the temperature it wants.
 * A night belongs to the day it starts and runs past midnight until bed-off, so pass yesterday's night
 * first, then today's.
 */
export const findNightNow = (candidates: CandidateNight[], nowMinutes: number): NightNow | undefined => {
  for (const { day, daysBack, daily } of candidates) {
    if (!daily?.power.enabled)
      continue;
    const on = toMinutes(daily.power.on);
    const since = nowMinutes + daysBack * DAY_MINUTES - on;
    const length = forward(on, toMinutes(daily.power.off)) || DAY_MINUTES;
    if (since >= 0 && since < length)
      return { day, temperatureF: temperatureAt(daily, since) };
  }
  return undefined;
};

/** The days each side's schedule save touched, from a POST /schedules body ({ side: { day: … } }). */
export const savedDaysBySide = (body: unknown): Partial<Record<Side, DayOfWeek[]>> => {
  const saved: Partial<Record<Side, DayOfWeek[]>> = {};
  if (!body || typeof body !== 'object')
    return saved;
  for (const side of SIDES) {
    const days = (body as Record<string, unknown>)[side];
    if (days && typeof days === 'object')
      saved[side] = Object.keys(days) as DayOfWeek[];
  }
  return saved;
};
