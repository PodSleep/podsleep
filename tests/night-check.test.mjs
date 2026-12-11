// Run with Node 22.18+ or 24: node --test tests/night-check.test.mjs
// PodSleep: which earlier nights the afternoon check takes another look at (server/src/routes/podsleep/nightCheckPlan.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addToHistory, nightsToCatchUp } from '../server/src/routes/podsleep/nightCheckPlan.ts';

const entry = (night, side, reason) => ({ night, side, reason, ranAt: `${night}T02:00:00Z`, nights: [], error: null });

test('a missed night with readings is caught up once', () => {
  const candidates = [
    { night: '2026-12-08', hasRecord: false, hasReadings: true },
    { night: '2026-12-07', hasRecord: false, hasReadings: true },
    { night: '2026-12-06', hasRecord: true, hasReadings: true },
    { night: '2026-12-05', hasRecord: false, hasReadings: false },
  ];
  assert.deepEqual(nightsToCatchUp(candidates, 'right', []), ['2026-12-08', '2026-12-07']);
  // Already caught up (or asked about) on the right side: not again. Last night's own check doesn't count.
  const history = [entry('2026-12-07', 'right', 'catch-up'), entry('2026-12-08', 'right', 'last night'), entry('2026-12-08', 'left', 'asked')];
  assert.deepEqual(nightsToCatchUp(candidates, 'right', history), ['2026-12-08']);
});

test('history keeps two weeks of nights', () => {
  const history = [entry('2026-11-20', 'right', 'last night'), entry('2026-11-28', 'right', 'last night')];
  const kept = addToHistory(history, [entry('2026-12-11', 'right', 'last night')], '2026-12-12');
  assert.deepEqual(kept.map((item) => item.night), ['2026-11-28', '2026-12-11']);
});
