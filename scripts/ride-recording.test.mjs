import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingFill, recordedStep } from '../ui/js/ride/recording.js';

// Ride.tick pushes one sample per whole second; recordingFill only computes which ones and when.

test('recordingFill: nothing to record before the next whole second', () => {
  assert.equal(recordingFill({ ridden: 11.4, lastSec: 10, sampleCount: 11, startedAt: 0 }), null);
  assert.equal(recordingFill({ ridden: 0.25, lastSec: -1, sampleCount: 0, startedAt: 0 }), null);
});

test('recordingFill: one second is one sample at the wall clock', () => {
  const now = 1700000000000;
  assert.deepEqual(recordingFill({ ridden: 10.5, lastSec: 9, sampleCount: 10, startedAt: 0, now }), { sec: 10, from: 10, nowWall: now });
});

test('recordingFill: a late tick fills every second in between', () => {
  const f = recordingFill({ ridden: 13.5, lastSec: 9, sampleCount: 10, startedAt: 0, now: 42 });
  assert.deepEqual(f, { sec: 13, from: 10, nowWall: 42 });
  // four samples (10..13), the newest at now and each one second after the one before
  const walls = [10, 11, 12, 13].map((ts) => f.nowWall - (f.sec - ts) * 1000);
  assert.equal(walls.at(-1), f.nowWall);
  assert.deepEqual(walls.slice(1).map((x, k) => x - walls[k]), [1000, 1000, 1000]);
});

test('recordingFill: fast-forward spaces the samples one second apart from the ride start', () => {
  const f = recordingFill({ ridden: 13.5, lastSec: 9, sampleCount: 10, startedAt: 1000, speed: 40, now: 0 });
  assert.deepEqual(f, { sec: 13, from: 10, nowWall: 14000 });
  assert.equal(f.nowWall - (f.sec - 10) * 1000, 11000);
});

test('recordingFill: after a seek recording carries on from the landing second', () => {
  // seek() puts lastSec on the second before the new position; the 20 ridden seconds stay recorded
  assert.deepEqual(recordingFill({ ridden: 20.5, lastSec: 4, sampleCount: 20, startedAt: 0, now: 7 }), { sec: 5, from: 5, nowWall: 7 });
});

test('recordingFill: as many samples as the timer shows, wherever the ride stops', () => {
  for (const end of [52.4, 52.5, 53, 3600]) {
    let lastSec = -1, sampleCount = 0;
    for (let ridden = 0; ; ridden = Math.min(end, ridden + 0.25)) {
      const fill = recordingFill({ ridden, lastSec, sampleCount, startedAt: 0 });
      if (fill) { sampleCount += fill.sec - fill.from + 1; lastSec = fill.sec; }
      if (ridden === end) break;
    }
    assert.equal(sampleCount, Math.round(end), `stopped at ${end} s`);
    assert.equal(lastSec, Math.round(end) - 1);
  }
});

test('a late tick records each second of a ramp and the next step at the selected intensity', () => {
  const segments = [
    { start: 0, duration: 10, p0: 0.5, p1: 1, measure: 'ramp' },
    { start: 10, duration: 30, p0: 0.5, p1: 0.5 },
  ];
  const workout = { segments, duration: 40 };
  const fill = recordingFill({ ridden: 11.6, lastSec: 7, sampleCount: 8, startedAt: 0 });
  const steps = [];
  for (let ts = fill.from; ts <= fill.sec; ts++) steps.push(recordedStep(workout, ts, 1.25, 200));
  segments[0].duration = 9; // shortening the test must not change earlier samples
  assert.deepEqual(steps, [
    { seg: 0, measure: 'ramp', tp: 225 },
    { seg: 0, measure: 'ramp', tp: 237.5 },
    { seg: 1, measure: undefined, tp: 125 },
    { seg: 1, measure: undefined, tp: 125 },
  ]);
  assert.equal(recordedStep(workout, 10, 1, 200).tp, 100);
});

test('free and all-out steps have no target, including virtual shifting with a nominal power', () => {
  const workout = { duration: 20, segments: [
    { start: 0, duration: 10, p0: null, p1: null },
    { start: 10, duration: 10, p0: 1.1, p1: 1.1, erg: false, measure: 'allOut' },
  ] };
  assert.equal(recordedStep(workout, 9, 1, 200).tp, null);
  assert.deepEqual(recordedStep(workout, 10, 1, 200), { seg: 1, measure: 'allOut', tp: null });
});
