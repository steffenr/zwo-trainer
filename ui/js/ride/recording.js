// Ride.tick owns sensor readings and effort sums. Record each step against its own workout second.
import { powerAt, segmentAt } from '../zwo.js';

/**
 * The seconds one tick records. `ridden` is the time ridden so far, `lastSec` the last recorded workout
 * second, `sampleCount` the samples recorded so far, `startedAt` the ride start in ms, `speed` the dev
 * fast-forward factor and `now` the wall clock. Returns null when no sample is due; otherwise
 * { sec, from, nowWall }: record every second from..sec, the newest at nowWall and one second apart before it.
 *
 * There are always as many samples as `ridden` rounds to, which is the duration the rider sees, so the
 * FIT timer and TSS count that same time. A late tick (a throttled or hidden webview, ?speed
 * fast-forward) fills the gap, so recordings stay 1 Hz and a test effort does not look short. After a
 * seek `lastSec` sits on the second before the new position, so a jump never records the seconds in between.
 */
export function recordingFill({ ridden, lastSec, sampleCount, startedAt, speed = 1, now = Date.now() }) {
  const due = Math.round(ridden) - sampleCount;
  if (due <= 0) return null;
  const from = lastSec + 1, sec = lastSec + due;
  // wall time per sample: one second apart, ending at now (real time; fast-forward spaces them 1 s)
  const nowWall = speed > 1 ? startedAt + (sampleCount + sec - from) * 1000 : now;
  return { sec, from, nowWall };
}

/** Capture the target now, before a seek, intensity change or shortened ramp can rewrite it.
 * Keep fractional watts so rounding to a trainer command cannot change the target's zone. */
export function recordedStep(workout, ts, multiplier, ftp) {
  const seg = Math.max(0, segmentAt(workout.segments, Math.min(ts, workout.duration - 0.01)));
  const step = workout.segments[seg];
  const power = step.erg === false ? null : powerAt(step, ts - step.start);
  return { seg, measure: step.measure, tp: power === null ? null : power * multiplier * ftp };
}
