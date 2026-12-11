// PodSleep: the temperature a side's schedule wants right now.
// Turning a side on by hand during a scheduled night should start at the night's current temperature,
// not whatever was last set. A night's schedule belongs to the day it starts and runs past midnight
// until its bed-off time, so a night that started yesterday is checked first.
import moment from 'moment-timezone';
import settingsDB from '../../db/settings.js';
import schedulesDB from '../../db/schedules.js';
import { DAYS_OF_WEEK } from '../../jobs/scheduleTiming.js';
import type { DayOfWeek, Side } from '../../db/schedulesSchema.js';
import { findNightNow, type CandidateNight, type NightNow } from './nightTiming.js';
/**
 * The scheduled night running now for this side and the temperature it wants,
 * or undefined outside a scheduled night (or when the side is away).
 */
export const scheduledNightNow = async (side: Side): Promise<NightNow | undefined> => {
  await settingsDB.read();
  await schedulesDB.read();
  const settings = settingsDB.data;
  if (!settings.timeZone || settings[side].awayMode)
    return undefined;
  const now = moment.tz(settings.timeZone);
  const candidates: CandidateNight[] = ([1, 0] as const).map((daysBack) => {
    const day = DAYS_OF_WEEK[(now.day() - daysBack + 7) % 7] as DayOfWeek;
    return { day, daysBack, daily: schedulesDB.data?.[side]?.[day] };
  });
  return findNightNow(candidates, now.hours() * 60 + now.minutes());
};
/** The scheduled temperature for this side now, or undefined outside a scheduled night (or when the side is away). */
export const scheduledTemperatureNow = async (side: Side): Promise<number | undefined> =>
  (await scheduledNightNow(side))?.temperatureF;
