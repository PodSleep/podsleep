// PodSleep: a second look at each night, after you've got up.
//
// Free Sleep analyses sleep at the bed's scheduled off time, often before you're up, and splits a night at any
// break over 15 minutes. Once a day at 1 pm (Pod time zone) this runs PodSleep's analyze_night.py for each side
// over 6 pm the day before to 1 pm, which keeps whole nights together. It only adds or extends nights.
// A side that wasn't turned on overnight is skipped (power is checked every 10 minutes), which saves the Pod a few minutes' work.
//
//   GET  /api/podsleep/night-analysis               -> last run per side
//   POST /api/podsleep/night-analysis { dryRun? }    -> run now for last night (dryRun: report only)
import express, { Request, Response } from 'express';
import type { Moment } from 'moment-timezone';
import type { Side } from '../../db/schedulesSchema.js';
import fs from 'fs';
import { execFile } from 'child_process';
import moment from 'moment-timezone';
import logger from '../../logger.js';
import config from '../../config.js';
import settingsDB from '../../db/settings.js';
import servicesDB from '../../db/services.js';
import { connectFranken } from '../../8sleep/frankenServer.js';
const PYTHON = '/home/dac/venv/bin/python';
const SCRIPT = '/home/dac/podsleep/analyze_night.py';
const RUN_AT_HOUR = 13;
const WINDOW_START_HOUR = 18; // the evening before
const CHECK_EVERY_MS = 10 * 60 * 1000;
const STATE_FILE = `${config.lowDbFolder}podsleepNightAnalysis.json`;
let running = false;

type SideResult = { ranAt: string; nights: { hours: number; outcome: string }[]; error: string | null; skipped?: string };
type State = {
    lastRunDate: string | null;
    results: Partial<Record<Side, SideResult>>;
    powerCheckedSince?: string;
    lastOnAt?: Partial<Record<Side, string>>;
};
const readState = (): State => {
    try {
        return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }
    catch {
        return { lastRunDate: null, results: {} };
    }
};
const writeState = (state: State) => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
/** Runs analyze_night.py for one side and returns its result line. */
const analyseSide = (side: Side, startUtc: string, endUtc: string, dryRun: boolean) => new Promise<SideResult>((resolve) => {
    const args = ['-B', SCRIPT, '--side', side, '--start', startUtc, '--end', endUtc, ...(dryRun ? ['--dry-run'] : [])];
    execFile(PYTHON, args, { timeout: 15 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout) => {
        const line = stdout.split('\n').find((l) => l.startsWith('PODSLEEP_RESULT '));
        if (line) {
            try {
                resolve(JSON.parse(line.slice('PODSLEEP_RESULT '.length)));
                return;
            }
            catch { /* fall through */ }
        }
        resolve({ ranAt: new Date().toISOString(), nights: [], error: error ? error.message : 'No result from the analysis script' });
    });
});
/** True if the side was seen on since `start`, or if power hasn't been tracked for long enough to know. */
const wasOnSince = (state: State, side: Side, start: Moment) => {
    if (!state.powerCheckedSince || moment(state.powerCheckedSince).isAfter(start))
        return true;
    const lastOn = state.lastOnAt?.[side];
    return !!lastOn && !moment(lastOn).isBefore(start);
};
/** Notes which sides are on right now (called every 10 minutes). */
const recordPower = async () => {
    const status = await (await connectFranken()).getDeviceStatus();
    const state = readState();
    const nowIso = new Date().toISOString();
    state.powerCheckedSince ??= nowIso;
    state.lastOnAt = { ...state.lastOnAt };
    for (const side of ['left', 'right'] as Side[]) {
        if (status[side].isOn)
            state.lastOnAt[side] = nowIso;
    }
    writeState(state);
};
/** Analyses last night (6 pm yesterday to 1 pm today, or to now if earlier) for both sides. */
const runNow = async (dryRun: boolean): Promise<State | null> => {
    if (running)
        return null;
    running = true;
    try {
        await settingsDB.read();
        const tz = settingsDB.data.timeZone || 'UTC';
        const now = moment.tz(tz);
        const end = moment.min(now.clone().hour(RUN_AT_HOUR).minute(0).second(0), now.clone());
        const start = now.clone().subtract(1, 'day').hour(WINDOW_START_HOUR).minute(0).second(0);
        const fmt = (m: Moment) => m.clone().utc().format('YYYY-MM-DD HH:mm:ss');
        const results: State['results'] = {};
        for (const side of ['left', 'right'] as Side[]) {
            if (!wasOnSince(readState(), side, start)) {
                logger.info(`PodSleep night analysis: ${side} side wasn't turned on overnight, skipped`);
                results[side] = { ranAt: new Date().toISOString(), nights: [], error: null, skipped: 'Not turned on overnight' };
                continue;
            }
            logger.info(`PodSleep night analysis (${dryRun ? 'dry run' : 'saving'}): ${side} ${fmt(start)} -> ${fmt(end)} UTC`);
            results[side] = await analyseSide(side, fmt(start), fmt(end), dryRun);
        }
        // Re-read before saving, so power checks made while this ran aren't lost.
        const state: State = { ...readState(), results };
        if (!dryRun) {
            state.lastRunDate = now.format('YYYY-MM-DD');
            writeState(state);
        }
        return state;
    }
    finally {
        running = false;
    }
};
/** Every 10 minutes: once it's past 1 pm and today's run hasn't happened, run it (survives restarts and reboots). */
const tick = async () => {
    try {
        if (!fs.existsSync(SCRIPT))
            return;
        await servicesDB.read();
        if (!servicesDB.data.biometrics.enabled)
            return;
        await recordPower().catch((error) => logger.error('PodSleep night analysis: power check failed', error));
        await settingsDB.read();
        const now = moment.tz(settingsDB.data.timeZone || 'UTC');
        if (now.hour() < RUN_AT_HOUR || readState().lastRunDate === now.format('YYYY-MM-DD'))
            return;
        await runNow(false);
    }
    catch (error) {
        logger.error(error);
    }
};
export const startNightAnalysis = () => {
    setInterval(() => void tick(), CHECK_EVERY_MS);
    setTimeout(() => void tick(), 60 * 1000);
};
const router = express.Router();
router.get('/podsleep/night-analysis', (_req: Request, res: Response) => {
    res.json({ ...readState(), running, installed: fs.existsSync(SCRIPT) });
});
router.post('/podsleep/night-analysis', async (req: Request, res: Response) => {
    const dryRun = req.body?.dryRun === true;
    const state = await runNow(dryRun);
    if (!state) {
        res.status(409).json({ error: 'Already running' });
        return;
    }
    res.json(state);
});
export default router;
