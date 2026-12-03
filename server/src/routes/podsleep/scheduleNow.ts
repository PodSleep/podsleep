// PodSleep: the temperature a side's schedule wants right now.
// Turning a side on by hand during a scheduled night should start at the night's current temperature,
// not whatever was last set. A night's schedule belongs to the day it starts and runs past midnight
// until its bed-off time, so a night that started yesterday is checked first.
import moment from 'moment-timezone';
import settingsDB from '../../db/settings.js';
import schedulesDB from '../../db/schedules.js';
import { DAYS_OF_WEEK } from '../../jobs/scheduleTiming.js';
import type { DailySchedule, DayOfWeek, Side } from '../../db/schedulesSchema.js';
const DAY_MINUTES = 1440;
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
/** The scheduled temperature for this side now, or undefined outside a scheduled night (or when the side is away). */
export const scheduledTemperatureNow = async (side: Side): Promise<number | undefined> => {
    await settingsDB.read();
    await schedulesDB.read();
    const settings = settingsDB.data;
    if (!settings.timeZone || settings[side].awayMode)
        return undefined;
    const now = moment.tz(settings.timeZone);
    const nowMinutes = now.hours() * 60 + now.minutes();
    for (const daysBack of [1, 0]) {
        const day = DAYS_OF_WEEK[(now.day() - daysBack + 7) % 7] as DayOfWeek;
        const daily = schedulesDB.data?.[side]?.[day];
        if (!daily?.power.enabled)
            continue;
        const on = toMinutes(daily.power.on);
        const since = nowMinutes + daysBack * DAY_MINUTES - on;
        const length = forward(on, toMinutes(daily.power.off)) || DAY_MINUTES;
        if (since >= 0 && since < length)
            return temperatureAt(daily, since);
    }
    return undefined;
};
