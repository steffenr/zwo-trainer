import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingFill } from '../ui/js/ride/recording.js';

// Ride.tick pushes one sample per whole second; recordingFill only computes which ones and when.

test('recordingFill: nothing to record before the next whole second', () => {
  assert.equal(recordingFill({ t: 10.9, lastSec: 10, sampleCount: 100, startedAt: 0 }), null);
  assert.equal(recordingFill({ t: 0.25, lastSec: 0, sampleCount: 0, startedAt: 0 }), null);
});

test('recordingFill: one second is one sample at the wall clock', () => {
  const now = 1700000000000;
  assert.deepEqual(recordingFill({ t: 10.3, lastSec: 9, sampleCount: 10, startedAt: 0, now }), { sec: 10, from: 10, nowWall: now });
});

test('recordingFill: a late tick fills every second in between', () => {
  const f = recordingFill({ t: 13.2, lastSec: 9, sampleCount: 5, startedAt: 0, now: 42 });
  assert.deepEqual(f, { sec: 13, from: 10, nowWall: 42 });
  // four samples (10..13), the newest at now and each one second after the one before
  const walls = [10, 11, 12, 13].map((ts) => f.nowWall - (f.sec - ts) * 1000);
  assert.equal(walls.at(-1), f.nowWall);
  assert.deepEqual(walls.slice(1).map((x, k) => x - walls[k]), [1000, 1000, 1000]);
});

test('recordingFill: fast-forward spaces the samples one second apart from the ride start', () => {
  const f = recordingFill({ t: 13.2, lastSec: 9, sampleCount: 5, startedAt: 1000, speed: 40, now: 0 });
  assert.deepEqual(f, { sec: 13, from: 10, nowWall: 9000 });
  assert.equal(f.nowWall - (f.sec - 10) * 1000, 6000);
});

test('recordingFill: after a seek only the new second is recorded, never the skipped ones', () => {
  // seek() puts lastSec on the second before the new position
  assert.deepEqual(recordingFill({ t: 5.4, lastSec: 4, sampleCount: 20, startedAt: 0, now: 7 }), { sec: 5, from: 5, nowWall: 7 });
  // a clock that went back without a seek records the current second again, not a backwards run
  assert.deepEqual(recordingFill({ t: 5.2, lastSec: 8, sampleCount: 20, startedAt: 0, now: 7 }), { sec: 5, from: 5, nowWall: 7 });
});
