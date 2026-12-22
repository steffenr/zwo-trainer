// Ride.tick owns sensor readings and effort sums. Record each step against its own workout second.
import { powerAt, segmentAt } from '../zwo.js';

/**
 * The seconds one tick records. `lastSec` is the last recorded second, `sampleCount` the samples recorded
 * so far, `startedAt` the ride start in ms, `speed` the dev fast-forward factor and `now` the wall clock.
 * Returns null when no whole second has passed since the last sample; otherwise { sec, from, nowWall }:
 * record every second from..sec, the newest at nowWall and one second apart before it.
 *
 * A late tick (a throttled or hidden webview, ?speed fast-forward) fills the gap, so recordings stay
 * 1 Hz and a test effort does not look short. After a seek `lastSec` sits on the second before the new
 * position, so `from` is the new second itself: a jump never records the seconds in between.
 */
export function recordingFill({ t, lastSec, sampleCount, startedAt, speed = 1, now = Date.now() }) {
  const sec = Math.floor(t);
  if (sec === lastSec) return null;
  const from = sec > lastSec ? lastSec + 1 : sec;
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
