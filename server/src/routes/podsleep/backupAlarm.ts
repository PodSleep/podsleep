// PodSleep: a backup alarm, a set number of minutes after each side's normal alarm.
// It goes off whether or not anyone is in bed (it doesn't check presence), but not in Away mode
// or on a night with no alarm. Uses Free Sleep's own alarm, with the same vibration settings.
//
//   GET  /api/podsleep/backup-alarm                         -> { left: { minutesAfter }, right: { minutesAfter } }
//   POST /api/podsleep/backup-alarm { side, minutesAfter }   -> minutesAfter 0 turns it off
import express, { Request, Response } from 'express';
import type { Moment } from 'moment-timezone';
import type { Alarm, DayOfWeek, Side } from '../../db/schedulesSchema.js';
import fs from 'fs';
import moment from 'moment-timezone';
import logger from '../../logger.js';
import config from '../../config.js';
import settingsDB from '../../db/settings.js';
import schedulesDB from '../../db/schedules.js';
import { executeAlarm } from '../../jobs/alarmScheduler.js';
import { getDayIndexForSchedule } from '../../jobs/scheduleTiming.js';
const ALLOWED_MINUTES = [0, 5, 10, 15, 20, 30];
const STATE_FILE = `${config.lowDbFolder}podsleepBackupAlarm.json`;
const CHECK_EVERY_MS = 20 * 1000;
const DAYS: DayOfWeek[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const fired = new Set<string>(); // "side|YYYY-MM-DD HH:mm" already sounded
type State = Record<Side, { minutesAfter: number }>;
const readState = (): State => {
    try {
        return { left: { minutesAfter: 0 }, right: { minutesAfter: 0 }, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) };
    }
    catch {
        return { left: { minutesAfter: 0 }, right: { minutesAfter: 0 } };
    }
};
/** The main alarms for a side on a given date (usually one), as "HH:mm" plus their vibration settings. */
const mainAlarmsOn = (side: Side, date: Moment, now: Moment): { time: string; alarm: Alarm }[] => {
    const settings = settingsDB.data;
    const override = settings[side]?.scheduleOverrides?.alarm;
    const overrideActive = override?.expiresAt && moment(override.expiresAt).isAfter(now);
    const found: { time: string; alarm: Alarm }[] = [];
    for (const day of DAYS) {
        const daily = schedulesDB.data?.[side]?.[day];
        if (!daily?.power.enabled || !daily.alarm.enabled)
            continue;
        if (getDayIndexForSchedule(day, daily.alarm.time, daily.power.on) !== date.day())
            continue;
        if (overrideActive) {
            // An alarm override replaces tonight's alarm (or turns it off), as it does for the main alarm.
            if (override!.disabled || !override!.timeOverride)
                return [];
            return [{ time: override!.timeOverride, alarm: daily.alarm }];
        }
        found.push({ time: daily.alarm.time, alarm: daily.alarm });
    }
    return found;
};
const tick = async () => {
    try {
        const state = readState();
        if (!state.left.minutesAfter && !state.right.minutesAfter)
            return;
        await settingsDB.read();
        await schedulesDB.read();
        const tz = settingsDB.data.timeZone;
        if (!tz)
            return;
        const now = moment.tz(tz);
        for (const side of ['left', 'right'] as Side[]) {
            const minutes = state[side].minutesAfter;
            if (!minutes || settingsDB.data[side].awayMode)
                continue;
            // Look at today's alarm and yesterday's, so a backup that crosses midnight still goes off.
            let due: { at: Moment; main: { time: string; alarm: Alarm } } | null = null;
            for (const date of [now.clone(), now.clone().subtract(1, 'day')]) {
                for (const main of mainAlarmsOn(side, date, now)) {
                    const [hour, minute] = main.time.split(':').map(Number);
                    const at = date.clone().hour(hour).minute(minute).second(0).millisecond(0).add(minutes, 'minutes');
                    const secondsSince = now.diff(at, 'seconds');
                    if (secondsSince >= 0 && secondsSince <= 90) {
                        due = { at, main };
                        break;
                    }
                }
                if (due)
                    break;
            }
            if (!due)
                continue;
            const { at, main } = due;
            const key = `${side}|${at.format('YYYY-MM-DD HH:mm')}`;
            if (fired.has(key))
                continue;
            fired.add(key);
            logger.info(`PodSleep backup alarm for ${side} side (${minutes} min after ${main.time})`);
            await executeAlarm({
                side,
                vibrationIntensity: main.alarm.vibrationIntensity,
                duration: main.alarm.duration,
                vibrationPattern: main.alarm.vibrationPattern,
                force: true, // sound even if the bed has already turned off; Away mode is checked above
            });
        }
    }
    catch (error) {
        logger.error(error);
    }
};
export const startBackupAlarm = () => {
    setInterval(() => void tick(), CHECK_EVERY_MS);
};
const router = express.Router();
router.get('/podsleep/backup-alarm', (_req: Request, res: Response) => {
    res.json(readState());
});
router.post('/podsleep/backup-alarm', (req: Request, res: Response) => {
    const { side, minutesAfter } = req.body || {};
    if ((side !== 'left' && side !== 'right') || !ALLOWED_MINUTES.includes(minutesAfter)) {
        res.status(400).json({ error: `side must be left or right; minutesAfter one of ${ALLOWED_MINUTES.join(', ')}` });
        return;
    }
    const state = readState();
    state[side as Side] = { minutesAfter };
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
    res.json(state);
});
export default router;
