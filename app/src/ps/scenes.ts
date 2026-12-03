// Settings › Scene: how the room on Home is lit. Each scene is a relit render of the same room,
// aligned to the bed outlines, plus a matching strip of floor that continues below it.
import { useEffect, useState } from 'react';
import { sunTimes } from './sun';
import originalBed from './assets/bed.webp';
import originalFloor from './assets/floor.webp';

export const AUTO = 'auto';

export type Scene = { id: string; name: string; about: string; bed: string; floor: string; slot: string };

const files = import.meta.glob('./assets/scenes/*.webp', { eager: true, import: 'default', query: '?url' }) as Record<string, string>;
const file = (id: string, part: 'bed' | 'floor') => files[`./assets/scenes/${id}-${part}.webp`];

/** `slot` groups variations of the same time of day; Auto rotates through them day by day. */
const scene = (id: string, name: string, about: string, slot = id): Scene | null => {
  const bed = file(id, 'bed');
  const floor = file(id, 'floor');
  return bed && floor ? { id, name, about, bed, floor, slot } : null;
};

export const ORIGINAL: Scene = { id: 'original', name: 'Original', about: 'The evenly lit photo', bed: originalBed, floor: originalFloor, slot: 'original' };

export const SCENES: Scene[] = [
  scene('dawn', 'Dawn', 'First light from the left'),
  scene('dawn-peach', 'Dawn · peach', 'Soft peach glow on the wall', 'dawn'),
  scene('morning', 'Morning', 'Sun through the blind, from the left'),
  scene('morning-window', 'Morning · window', 'Cool window shadows across the room', 'morning'),
  scene('morning-beams', 'Morning · beams', 'Bright beams across the wall', 'morning'),
  scene('morning-leaves', 'Morning · leaves', 'Leaf shadows on the wall', 'morning'),
  scene('midday', 'Midday', 'Soft light from above'),
  scene('midday-window', 'Midday · bright', 'Bright, airy window light', 'midday'),
  scene('midday-patch', 'Midday · window patch', 'Crisp sun patch by the window', 'midday'),
  scene('midday-slats', 'Midday · slats', 'Soft light through slats', 'midday'),
  scene('afternoon', 'Afternoon', 'Golden sun from the right'),
  scene('afternoon-slats', 'Afternoon · slats', 'Warm slatted light, vase and lemons', 'afternoon'),
  scene('afternoon-amber', 'Afternoon · amber', 'Warm amber patch on the wall', 'afternoon'),
  scene('early-evening', 'Early evening', 'Low sun through trees'),
  scene('early-evening-leaves', 'Early evening · leaves', 'Golden leaf shadows', 'early-evening'),
  scene('early-evening-glow', 'Early evening · glow', 'Warm dappled glow', 'early-evening'),
  scene('evening', 'Evening', 'Sunset glow'),
  scene('evening-orange', 'Evening · orange', 'Orange sunset through the window', 'evening'),
  scene('evening-red', 'Evening · red', 'Deep red sunset through leaves', 'evening'),
  scene('bedtime', 'Bedtime', 'Lamp glow'),
  scene('bedtime-amber', 'Bedtime · amber', 'Amber glow and headboard light', 'bedtime'),
  scene('lights-out', 'Lights out', 'Faint moonlight on the wall'),
  scene('night', 'Night', 'Moonlight through the window'),
  scene('late-night', 'Late night', 'Moonlight through the trees'),
  scene('late-night-leaves', 'Late night · leaves', 'Blue night with leaf shadows', 'late-night'),
  scene('late-night-blue', 'Late night · blue', 'Deep blue before dawn', 'late-night'),
  ORIGINAL,
].filter((s): s is Scene => s !== null);

export const sceneById = (id: string) => SCENES.find((s) => s.id === id) ?? ORIGINAL;

const BEDTIME_ENDS = 23 * 60; // 11 pm: after this, Lights out
const LIGHTS_OUT_ENDS = 30; // 12:30 am
const NIGHT_ENDS = 150; // 2:30 am

/** The scene for a moment of the day, following the sun where the phone is. */
export const autoScene = (now = new Date()): Scene => {
  const { sunrise, noon, sunset } = sunTimes(now);
  const until = (d: Date) => (d.getTime() - now.getTime()) / 60_000; // minutes until d
  const clock = now.getHours() * 60 + now.getMinutes();
  // A different variation each day, the same all day.
  const dayNo = Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);
  const pick = (...slots: string[]) => {
    const slot = slots.find((s) => SCENES.some((x) => x.slot === s));
    const options = SCENES.filter((x) => x.slot === slot);
    return options.length ? options[dayNo % options.length] : ORIGINAL;
  };
  if (until(sunrise) > 45) {
    if (clock < LIGHTS_OUT_ENDS) return pick('lights-out', 'night');
    if (clock < NIGHT_ENDS) return pick('night');
    return pick('late-night', 'night');
  }
  if (until(sunrise) > -60) return pick('dawn', 'morning');
  if (until(noon) > 90) return pick('morning');
  if (until(noon) > -90) return pick('midday', 'morning');
  if (until(sunset) > 120) return pick('afternoon', 'midday', 'morning');
  if (until(sunset) > 30) return pick('early-evening', 'afternoon');
  if (until(sunset) > -30) return pick('evening', 'early-evening');
  return pick(clock < BEDTIME_ENDS && clock > 720 ? 'bedtime' : 'lights-out', 'night');
};

/** The scene to show for a Settings choice; Auto re-checks every minute. */
export const useScene = (choice: string): Scene => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (choice !== AUTO) return;
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, [choice]);
  return choice === AUTO ? autoScene(now) : sceneById(choice);
};
