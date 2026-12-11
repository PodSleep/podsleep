// Run with Node 22.18+ or 24: node --test tests/schedule-save.test.mjs
// PodSleep: which night a schedule save affects right now (server/src/routes/podsleep/nightTiming.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findNightNow, savedDaysBySide } from '../server/src/routes/podsleep/nightTiming.ts';

const at = (time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

// On 22:00 at 75°F, cooler at 01:00, warmer at 05:00, off 07:30.
const night = {
  power: { on: '22:00', off: '07:30', onTemperature: 75, enabled: true },
  temperatures: { '01:00': 68, '05:00': 80 },
  alarm: {},
};

test('a night that started yesterday is found after midnight, at the phase in effect', () => {
  const candidates = [{ day: 'thursday', daysBack: 1, daily: night }, { day: 'friday', daysBack: 0, daily: night }];
  assert.deepEqual(findNightNow(candidates, at('00:30')), { day: 'thursday', temperatureF: 75 });
  assert.deepEqual(findNightNow(candidates, at('02:00')), { day: 'thursday', temperatureF: 68 });
  assert.deepEqual(findNightNow(candidates, at('06:00')), { day: 'thursday', temperatureF: 80 });
});

test('tonight is found once it has started, and nothing between bed-off and bed-on', () => {
  const candidates = [{ day: 'thursday', daysBack: 1, daily: night }, { day: 'friday', daysBack: 0, daily: night }];
  assert.deepEqual(findNightNow(candidates, at('23:00')), { day: 'friday', temperatureF: 75 });
  assert.equal(findNightNow(candidates, at('07:30')), undefined);
  assert.equal(findNightNow(candidates, at('15:00')), undefined);
});

test('a night that is switched off is skipped', () => {
  const off = { ...night, power: { ...night.power, enabled: false } };
  assert.equal(findNightNow([{ day: 'thursday', daysBack: 1, daily: off }, { day: 'friday', daysBack: 0 }], at('02:00')), undefined);
});

test('a save reports the days it touched for each side', () => {
  assert.deepEqual(savedDaysBySide({ right: { thursday: { power: {} } } }), { right: ['thursday'] });
  assert.deepEqual(savedDaysBySide({ left: { monday: {}, tuesday: {} }, right: { friday: {} } }), { left: ['monday', 'tuesday'], right: ['friday'] });
  assert.deepEqual(savedDaysBySide(null), {});
  assert.deepEqual(savedDaysBySide({ middle: { monday: {} } }), {});
});
