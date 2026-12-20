// Pure timing of the Ride's 1 Hz recording fill: which whole seconds one tick records and at what wall
// time. No DOM and no imports, so node can test it (scripts/ride-recording.test.mjs). Ride.tick keeps the
// samples themselves (power, cadence, segment, effort sums).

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
