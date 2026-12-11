// PodSleep: saving a schedule applies to the night that's running now.
// Free Sleep only reschedules future jobs when a schedule is saved, so a bed that's already on kept its old
// temperature until the next phase change, or until it was switched off and on. This listens for
// POST /api/schedules (it runs before Free Sleep's own handler and lets it carry on), and once the save has
// gone through, sets each side whose running night was changed to the temperature the new schedule wants now.
// A side that's off stays off. If a Cold Shot / Heat Boost is running, the boost carries on and returns to
// the new temperature when it ends.
import express, { Request, Response, NextFunction } from 'express';
import { connectFranken } from '../../8sleep/frankenServer.js';
import { updateDeviceStatus } from '../deviceStatus/updateDeviceStatus.js';
import { currentBoost, setBoostRestoreTemperature } from '../boost/boost.js';
import logger from '../../logger.js';
import type { DayOfWeek, Side } from '../../db/schedulesSchema.js';
import { scheduledNightNow } from './scheduleNow.js';
import { savedDaysBySide } from './nightTiming.js';

/** Brings one side to its schedule's current temperature, if the save changed the night that's running now. */
const applyToRunningNight = async (side: Side, savedDays: DayOfWeek[]) => {
  const night = await scheduledNightNow(side);
  if (!night || !savedDays.includes(night.day))
    return;
  if (currentBoost()?.sides.includes(side)) {
    setBoostRestoreTemperature(side, night.temperatureF);
    return;
  }
  const status = await (await connectFranken()).getDeviceStatus();
  if (!status[side].isOn || status[side].targetTemperatureF === night.temperatureF)
    return;
  await updateDeviceStatus({ [side]: { targetTemperatureF: night.temperatureF } });
  logger.info(`PodSleep: ${side} side set to ${night.temperatureF}°F after its schedule was saved`);
};

const router = express.Router();

router.post('/schedules', (req: Request, res: Response, next: NextFunction) => {
  const saved = savedDaysBySide(req.body);
  res.on('finish', () => {
    if (res.statusCode !== 200)
      return;
    // One side at a time, so the two updates don't talk to the Pod at once.
    void (async () => {
      for (const [side, days] of Object.entries(saved) as [Side, DayOfWeek[]][]) {
        try {
          await applyToRunningNight(side, days);
        } catch (error) {
          logger.error('PodSleep: could not apply saved schedule now', error);
        }
      }
    })();
  });
  next();
});

export default router;
