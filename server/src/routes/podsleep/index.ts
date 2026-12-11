// PodSleep's additions to Free Sleep's server, loaded from setup/routes.ts by PodSleep's installer.
import express from 'express';
import boost, { resumeBoost } from '../boost/boost.js';
import nightAnalysis, { startNightAnalysis } from './nightAnalysis.js';
import backupAlarm, { startBackupAlarm } from './backupAlarm.js';
import nap, { resumeNaps } from './nap.js';
import commands from './commands.js';
import scheduleSync from './scheduleSync.js';
const router = express.Router();
router.use(boost);
router.use(nightAnalysis);
router.use(backupAlarm);
router.use(nap);
router.use(commands);
router.use(scheduleSync);
/** Picks up any boost or nap that was running before a restart, and starts the night analysis and backup alarms. */
export const startPodSleep = () => {
    resumeBoost();
    resumeNaps();
    startNightAnalysis();
    startBackupAlarm();
};
export default router;
