// Time zones. Free Sleep accepts a limited list, so PodSleep follows the phone's zone by picking
// the listed zone with the same clock all year (for example Melbourne uses Sydney, Perth uses Shanghai).
import { useEffect, useRef } from 'react';
import type { Settings as PodSettings } from '@api/settingsSchema';
import { useSave, useSettings } from './data';
import { useApp } from './store';

/** [zone, city, region], grouped for Settings › Time zone. UTC is kept for the Pod's sake but not offered. */
export const ZONE_GROUPS: [string, [string, string, string][]][] = [
  ['Americas', [
    ['Pacific/Honolulu', 'Honolulu', 'Hawaii'],
    ['America/Anchorage', 'Anchorage', 'Alaska'],
    ['America/Los_Angeles', 'Los Angeles', 'US & Canada Pacific'],
    ['America/Denver', 'Denver', 'US & Canada Mountain'],
    ['America/Chicago', 'Chicago', 'US & Canada Central'],
    ['America/New_York', 'New York', 'US & Canada Eastern'],
    ['America/Sao_Paulo', 'São Paulo', 'Brazil'],
  ]],
  ['Europe and Africa', [
    ['Atlantic/Reykjavik', 'Reykjavik', 'Iceland'],
    ['Europe/London', 'London', 'UK and Ireland'],
    ['Europe/Berlin', 'Berlin', 'Central Europe'],
    ['Europe/Moscow', 'Moscow', 'Moscow time'],
    ['Africa/Lagos', 'Lagos', 'West Africa'],
    ['Africa/Johannesburg', 'Johannesburg', 'South Africa'],
  ]],
  ['Asia', [
    ['Asia/Dubai', 'Dubai', 'Gulf'],
    ['Asia/Kolkata', 'Kolkata', 'India'],
    ['Asia/Shanghai', 'Shanghai', 'China'],
    ['Asia/Tokyo', 'Tokyo', 'Japan'],
  ]],
  ['Australia and New Zealand', [
    ['Australia/Brisbane', 'Brisbane', 'Queensland'],
    ['Australia/Sydney', 'Sydney', 'NSW, Victoria, ACT, Tasmania'],
    ['Pacific/Auckland', 'Auckland', 'New Zealand'],
  ]],
  ['Other', [['UTC', 'UTC', 'Coordinated Universal Time']]],
];

export const ZONES = ZONE_GROUPS.flatMap(([, list]) => list);

const offsetOn = (zone: string, d: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? '';

/** True if two zones show the same clock all year (checked on dates either side of every daylight-saving change). */
export const sameClock = (a: string, b: string) => {
  if (a === b) return true;
  const y = new Date().getFullYear();
  const dates = ['01-15', '03-20', '04-15', '07-15', '10-20', '11-05'].map((md) => new Date(`${y}-${md}T12:00:00Z`));
  try {
    return dates.every((d) => offsetOn(a, d) === offsetOn(b, d));
  } catch {
    return false;
  }
};

/** The listed zone for the phone's time zone, or null if none has the same clock. */
export const phoneZone = (): string | null => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!tz) return null;
  const exact = ZONES.find(([z]) => z === tz);
  if (exact) return exact[0];
  return ZONES.find(([z]) => z !== 'UTC' && sameClock(z, tz))?.[0] ?? null;
};

/** Once per visit: if the Pod's time zone doesn't match the phone's clock, set it to match. */
export const useAutoTimeZone = () => {
  const { data: settings } = useSettings();
  const save = useSave();
  const say = useApp((s) => s.say);
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !settings) return;
    done.current = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || sameClock(settings.timeZone, tz)) return;
    const zone = phoneZone();
    if (!zone) return;
    void save.settings({ timeZone: zone as PodSettings['timeZone'] });
    say(`Time zone set to ${ZONES.find(([z]) => z === zone)![1]} to match your phone`);
  }, [settings, save, say]);
};
