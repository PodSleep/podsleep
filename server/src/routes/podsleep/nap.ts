// PodSleep: Nap. Turns a side on (at its current temperature) and wakes you with that side's alarm
// after the chosen time. If the side was off before, it turns off again when the nap ends.
// Runs on the Pod, so the alarm still goes off with the phone locked or the app closed.
//
//   GET    /api/podsleep/nap                      -> { left: Nap | null, right: Nap | null }
//   POST   /api/podsleep/nap { side, minutes }    -> start (or restart) a nap
//   DELETE /api/podsleep/nap?side=left|right      -> end the nap now, without the alarm
//
// Naps are saved to disk, so a server restart still wakes you.
import express, { Request, Response } from 'express';
import type { Side } from '../../db/schedulesSchema.js';
import fs from 'fs';
import { z } from 'zod';
import logger from '../../logger.js';
import config from '../../config.js';
import schedulesDB from '../../db/schedules.js';
import { connectFranken } from '../../8sleep/frankenServer.js';
import { updateDeviceStatus } from '../deviceStatus/updateDeviceStatus.js';
import { executeAlarm } from '../../jobs/alarmScheduler.js';
export const NAP_MINUTES = [10, 15, 20, 30, 45, 60, 90];
const MAX_TIMER_MS = 24 * 60 * 60 * 1000; // a nap is never more than this away once the clock is right
const NAP_FILE = `${config.lowDbFolder}podsleepNap.json`;
const DEFAULT_FEEL: { vibrationPattern: 'rise' | 'double'; vibrationIntensity: number; duration: number } = { vibrationPattern: 'rise', vibrationIntensity: 60, duration: 120 };
const NapRequestSchema = z.object({
    side: z.enum(['left', 'right']),
    minutes: z.number().int().refine((m) => NAP_MINUTES.includes(m), { message: `minutes must be one of ${NAP_MINUTES.join(', ')}` }),
}).strict();
export type Nap = { until: number; wasOn: boolean };
let naps: Record<Side, Nap | null> = { left: null, right: null };
const timers: Partial<Record<Side, NodeJS.Timeout>> = {};
const save = () => {
    try {
        fs.writeFileSync(NAP_FILE, JSON.stringify(naps));
    }
    catch (error) {
        logger.error('PodSleep nap: could not save state', error);
    }
};
/** The side's usual alarm feel (from its schedule), so a nap wakes you the way your mornings do. */
const alarmFeel = async (side: Side) => {
    await schedulesDB.read();
    const alarm = schedulesDB.data?.[side]?.monday?.alarm;
    return alarm
        ? { vibrationPattern: alarm.vibrationPattern, vibrationIntensity: alarm.vibrationIntensity, duration: alarm.duration }
        : DEFAULT_FEEL;
};
/** Ends a side's nap: sounds the alarm (unless cancelled), then turns the side off if it was off before. */
const endNap = async (side: Side, withAlarm: boolean) => {
    const nap = naps[side];
    if (!nap)
        return;
    clearTimeout(timers[side]);
    delete timers[side];
    naps = { ...naps, [side]: null };
    save();
    logger.info(`PodSleep nap: ${side} side ${withAlarm ? 'finished' : 'cancelled'}`);
    try {
        if (withAlarm)
            await executeAlarm({ side, ...(await alarmFeel(side)), force: true });
        if (!nap.wasOn)
            await updateDeviceStatus({ [side]: { isOn: false } });
    }
    catch (error) {
        logger.error('PodSleep nap: could not finish the nap', error);
    }
};
const schedule = (side: Side): void => {
    clearTimeout(timers[side]);
    const nap = naps[side];
    if (!nap)
        return;
    const wait = Math.max(0, nap.until - Date.now());
    // After a power cut the Pod's clock can read 2010 until it syncs, putting the nap years away. Timers that long
    // fire at once, so check again in a minute instead.
    timers[side] = wait > MAX_TIMER_MS ? setTimeout(() => schedule(side), 60_000) : setTimeout(() => void endNap(side, true), wait);
};
/** Starts a nap on one side. Restarting a nap keeps whether the side was on before the first one. */
export const startNap = async (side: Side, minutes: number) => {
    const franken = await connectFranken();
    const status = await franken.getDeviceStatus();
    const wasOn = naps[side]?.wasOn ?? status[side].isOn;
    if (!status[side].isOn)
        await updateDeviceStatus({ [side]: { isOn: true } });
    const nap: Nap = { until: Date.now() + minutes * 60_000, wasOn };
    naps = { ...naps, [side]: nap };
    save();
    schedule(side);
    logger.info(`PodSleep nap: ${side} side for ${minutes} min`);
    return nap;
};
export const stopNap = (side: Side) => endNap(side, false);
/** Called once at start-up: picks up naps that were running (a nap already over wakes you straight away). */
export const resumeNaps = () => {
    try {
        if (!fs.existsSync(NAP_FILE))
            return;
        naps = { left: null, right: null, ...JSON.parse(fs.readFileSync(NAP_FILE, 'utf8')) };
        (['left', 'right'] as Side[]).forEach(schedule);
    }
    catch (error) {
        logger.error('PodSleep nap: could not read saved state', error);
    }
};
const router = express.Router();
router.get('/podsleep/nap', (_req: Request, res: Response) => {
    res.json(naps);
});
router.post('/podsleep/nap', async (req: Request, res: Response) => {
    const parsed = NapRequestSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Invalid request data', details: parsed.error.errors });
        return;
    }
    await startNap(parsed.data.side, parsed.data.minutes);
    res.json(naps);
});
router.delete('/podsleep/nap', async (req: Request, res: Response) => {
    const side = req.query.side;
    if (side !== 'left' && side !== 'right') {
        res.status(400).json({ error: 'side must be left or right' });
        return;
    }
    await stopNap(side);
    res.json(naps);
});
export default router;
