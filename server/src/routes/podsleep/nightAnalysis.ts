// PodSleep: a second look at each night, after you've got up.
//
// Free Sleep analyses sleep at the bed's scheduled off time, often before you're up, and splits a night at any
// break over 15 minutes. Once a day at 1 pm (Pod time zone) this runs PodSleep's analyze_night.py for each side
// over 6 pm the day before to 1 pm, which keeps whole nights together. It only adds or extends nights.
// It also takes one more look at each of the previous week's nights that still have no record but have readings
// (someone was in bed), and keeps two weeks of results so a missed night can be explained later.
// A side that wasn't turned on overnight and has no readings is skipped, which saves the Pod a few minutes' work.
//
//   GET  /api/podsleep/night-analysis                                   -> last run per side, history
//   POST /api/podsleep/night-analysis { dryRun? }                       -> run the daily check now
//   POST /api/podsleep/night-analysis { night: 'YYYY-MM-DD', side?, dryRun? } -> check one night (the evening it starts)
//
// The state is kept outside Free Sleep's lowdb folder: Free Sleep reloads all its jobs whenever a file there changes.
import express, { Request, Response } from 'express';
import type { Moment } from 'moment-timezone';
import type { Side } from '../../db/schedulesSchema.js';
import fs from 'fs';
import { execFile } from 'child_process';
import moment from 'moment-timezone';
import { z } from 'zod';
import logger from '../../logger.js';
import config from '../../config.js';
import settingsDB from '../../db/settings.js';
import servicesDB from '../../db/services.js';
import { prisma } from '../../db/prisma.js';
import { connectFranken } from '../../8sleep/frankenServer.js';
import {
  CATCH_UP_NIGHTS, addToHistory, nightsToCatchUp, type HistoryEntry, type SideResult,
} from './nightCheckPlan.js';

const PYTHON = '/home/dac/venv/bin/python';
const SCRIPT = '/home/dac/podsleep/analyze_night.py';
const RUN_AT_HOUR = 13;
const WINDOW_START_HOUR = 18; // the evening before
const CHECK_EVERY_MS = 10 * 60 * 1000;
const SIDES: Side[] = ['left', 'right'];
const STATE_FOLDER = `${config.dbFolder}podsleep/`;
const STATE_FILE = `${STATE_FOLDER}nightAnalysis.json`;
const OLD_STATE_FILE = `${config.lowDbFolder}podsleepNightAnalysis.json`; // before 1.1.3
let running = false;

type State = {
  lastRunDate: string | null;
  results: Partial<Record<Side, SideResult>>;
  history: HistoryEntry[];
  powerCheckedSince?: string;
  lastOnAt?: Partial<Record<Side, string>>;
};

const readState = (): State => {
  for (const file of [STATE_FILE, OLD_STATE_FILE]) {
    try {
      return { lastRunDate: null, results: {}, history: [], ...(JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<State>) };
    } catch { /* try the next one */ }
  }
  return { lastRunDate: null, results: {}, history: [] };
};

/** Saves the state, and removes the pre-1.1.3 copy from Free Sleep's lowdb folder once the new one exists. */
const writeState = (state: State) => {
  fs.mkdirSync(STATE_FOLDER, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  if (fs.existsSync(OLD_STATE_FILE)) fs.unlinkSync(OLD_STATE_FILE);
};

/** Runs analyze_night.py for one side and returns its result line. */
const analyseSide = (side: Side, startUtc: string, endUtc: string, dryRun: boolean) => new Promise<SideResult>((resolve) => {
  const args = ['-B', SCRIPT, '--side', side, '--start', startUtc, '--end', endUtc, ...(dryRun ? ['--dry-run'] : [])];
  execFile(PYTHON, args, { timeout: 15 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout) => {
    const line = stdout.split('\n').find((text) => text.startsWith('PODSLEEP_RESULT '));
    if (line) {
      try {
        resolve(JSON.parse(line.slice('PODSLEEP_RESULT '.length)) as SideResult);
        return;
      } catch { /* fall through */ }
    }
    resolve({ ranAt: new Date().toISOString(), nights: [], error: error ? error.message : 'No result from the analysis script' });
  });
});

/** The window checked for a night: 6 pm on its evening to 1 pm the next day (or now, if that's earlier). */
const nightWindow = (night: string, timeZone: string) => {
  const start = moment.tz(night, 'YYYY-MM-DD', timeZone).hour(WINDOW_START_HOUR);
  const end = moment.min(start.clone().add(1, 'day').hour(RUN_AT_HOUR), moment.tz(timeZone));
  return { start, end };
};

const hasRecord = async (side: Side, start: Moment, end: Moment) =>
  (await prisma.sleep_records.count({ where: { side, entered_bed_at: { lt: end.unix() }, left_bed_at: { gt: start.unix() } } })) > 0;

/** Heart and breathing readings are only worked out while someone is in bed, so any at all means the side was used. */
const hasReadings = async (side: Side, start: Moment, end: Moment) =>
  (await prisma.vitals.count({ where: { side, timestamp: { gte: start.unix(), lt: end.unix() } } })) > 0;

/** True if the side was seen on since `start`, or if power hasn't been tracked for long enough to know. */
const wasOnSince = (state: State, side: Side, start: Moment) => {
  if (!state.powerCheckedSince || moment(state.powerCheckedSince).isAfter(start)) return true;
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
  for (const side of SIDES) {
    if (status[side].isOn) state.lastOnAt[side] = nowIso;
  }
  writeState(state);
};

/** Checks one side for one night and returns the result for the history. */
const checkNight = async (side: Side, night: string, reason: HistoryEntry['reason'], timeZone: string, dryRun: boolean) => {
  const { start, end } = nightWindow(night, timeZone);
  const format = (time: Moment) => time.clone().utc().format('YYYY-MM-DD HH:mm:ss');
  logger.info(`PodSleep night analysis (${reason}, ${dryRun ? 'dry run' : 'saving'}): ${side} ${format(start)} -> ${format(end)} UTC`);
  const result = await analyseSide(side, format(start), format(end), dryRun);
  return { ...result, night, side, reason } as HistoryEntry;
};

/** Runs `work` unless a check is already running; returns null if one was. */
const exclusively = async <T>(work: () => Promise<T>): Promise<T | null> => {
  if (running) return null;
  running = true;
  try {
    return await work();
  } finally {
    running = false;
  }
};

/** The daily check: last night for both sides, then one more look at any earlier night that was missed. */
const runDaily = (dryRun: boolean) => exclusively(async (): Promise<State> => {
  await settingsDB.read();
  const timeZone = settingsDB.data.timeZone || 'UTC';
  const now = moment.tz(timeZone);
  const nightOf = (daysBack: number) => now.clone().subtract(daysBack, 'day').format('YYYY-MM-DD');
  const lastNight = nightOf(1);
  const results: State['results'] = {};
  const added: HistoryEntry[] = [];
  for (const side of SIDES) {
    const { start, end } = nightWindow(lastNight, timeZone);
    if (!wasOnSince(readState(), side, start) && !(await hasReadings(side, start, end))) {
      logger.info(`PodSleep night analysis: ${side} side wasn't turned on or used overnight, skipped`);
      results[side] = { ranAt: new Date().toISOString(), nights: [], error: null, skipped: 'Not turned on overnight' };
    } else {
      const entry = await checkNight(side, lastNight, 'last night', timeZone, dryRun);
      results[side] = { ranAt: entry.ranAt, nights: entry.nights, error: entry.error };
      added.push(entry);
    }
    const candidates = [];
    for (let daysBack = 2; daysBack <= CATCH_UP_NIGHTS; daysBack++) {
      const night = nightOf(daysBack);
      const window = nightWindow(night, timeZone);
      candidates.push({
        night,
        hasRecord: await hasRecord(side, window.start, window.end),
        hasReadings: await hasReadings(side, window.start, window.end),
      });
    }
    for (const night of nightsToCatchUp(candidates, side, readState().history)) {
      added.push(await checkNight(side, night, 'catch-up', timeZone, dryRun));
    }
  }
  // Re-read before saving, so power checks made while this ran aren't lost.
  const saved = readState();
  const state: State = { ...saved, results, history: dryRun ? saved.history : addToHistory(saved.history, added, now.format('YYYY-MM-DD')) };
  if (!dryRun) {
    state.lastRunDate = now.format('YYYY-MM-DD');
    writeState(state);
  }
  return state;
});

/** Checks one night you asked about (for one side or both) and adds the results to the history. */
const runForNight = (night: string, sides: Side[], dryRun: boolean) => exclusively(async () => {
  await settingsDB.read();
  const timeZone = settingsDB.data.timeZone || 'UTC';
  const checked: HistoryEntry[] = [];
  for (const side of sides) checked.push(await checkNight(side, night, 'asked', timeZone, dryRun));
  const state = readState();
  if (!dryRun) {
    state.history = addToHistory(state.history, checked, moment.tz(timeZone).format('YYYY-MM-DD'));
    writeState(state);
  }
  return { ...state, checked };
});

/** Every 10 minutes: once it's past 1 pm and today's run hasn't happened, run it (survives restarts and reboots). */
const tick = async () => {
  try {
    if (!fs.existsSync(SCRIPT)) return;
    await servicesDB.read();
    if (!servicesDB.data.biometrics.enabled) return;
    await recordPower().catch((error) => logger.error('PodSleep night analysis: power check failed', error));
    await settingsDB.read();
    const now = moment.tz(settingsDB.data.timeZone || 'UTC');
    if (now.hour() < RUN_AT_HOUR || readState().lastRunDate === now.format('YYYY-MM-DD')) return;
    await runDaily(false);
  } catch (error) {
    logger.error(error);
  }
};

export const startNightAnalysis = () => {
  setInterval(() => void tick(), CHECK_EVERY_MS);
  setTimeout(() => void tick(), 60 * 1000);
};

const RequestSchema = z.object({
  dryRun: z.boolean().optional(),
  night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  side: z.enum(['left', 'right']).optional(),
});

const router = express.Router();

router.get('/podsleep/night-analysis', (_req: Request, res: Response) => {
  res.json({ ...readState(), running, installed: fs.existsSync(SCRIPT) });
});

router.post('/podsleep/night-analysis', async (req: Request, res: Response) => {
  const parsed = RequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request data', details: parsed.error.errors });
    return;
  }
  const { dryRun = false, night, side } = parsed.data;
  const state = night ? await runForNight(night, side ? [side] : SIDES, dryRun) : await runDaily(dryRun);
  if (!state) {
    res.status(409).json({ error: 'Already running' });
    return;
  }
  res.json(state);
});

export default router;
