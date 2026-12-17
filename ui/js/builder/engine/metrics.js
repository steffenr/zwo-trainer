/** Power assumed for FreeRide blocks (no target given) when estimating load. */
export const FREERIDE_ASSUMED_POWER = 0.6;

/** Power assumed for MaxEffort blocks (all-out, no target) when estimating load. */
export const MAX_EFFORT_ASSUMED_POWER = { sprint: 2.0, long: 1.5 };

/** Flatten blocks into power segments {dur, p0, p1}. Intervals are expanded. */
export function toSegments(blocks) {
  const segs = [];
  for (const b of blocks) {
    if (b.kind === 'intervals') {
      for (let i = 0; i < b.repeat; i++) {
        segs.push({ dur: b.onDur, p0: b.onP, p1: b.onP });
        segs.push({ dur: b.offDur, p0: b.offP, p1: b.offP });
      }
    } else if (b.kind === 'steady') {
      segs.push({ dur: b.dur, p0: b.p, p1: b.p });
    } else if (b.kind === 'free' && b.maxEffort) {
      // all-out effort without a target: counted as work at an assumed power (sprint-length
      // efforts ~200 % FTP, longer ones ~150 %) so load and classification see it
      const p = b.dur <= 30 ? MAX_EFFORT_ASSUMED_POWER.sprint : MAX_EFFORT_ASSUMED_POWER.long;
      segs.push({ dur: b.dur, p0: p, p1: p });
    } else if (b.kind === 'free') {
      segs.push({ dur: b.dur, p0: FREERIDE_ASSUMED_POWER, p1: FREERIDE_ASSUMED_POWER });
    } else {
      segs.push({ dur: b.dur, p0: b.p0, p1: b.p1 });
    }
  }
  return segs.filter((s) => s.dur > 0);
}

/** 1-second power samples (fraction of FTP). */
export function toTimeline(segs) {
  const power = [];
  for (const s of segs) {
    const n = Math.round(s.dur);
    for (let i = 0; i < n; i++) {
      const fraction = n > 1 ? i / (n - 1) : 0;
      power.push(s.p0 + (s.p1 - s.p0) * fraction);
    }
  }
  return power;
}

/** Normalized power (fraction of FTP) using a 30 s rolling average. */
export function normalizedPower(power) {
  if (!power.length) return 0;
  let sum = 0;
  let acc = 0;
  const w = 30;
  let total = 0;
  for (let i = 0; i < power.length; i++) {
    sum += power[i];
    if (i >= w) sum -= power[i - w];
    const avg = sum / Math.min(i + 1, w);
    acc += avg ** 4;
    total++;
  }
  return (acc / total) ** 0.25;
}

/**
 * Detect "efforts": contiguous runs at or above `threshold` (default: Z3 floor 0.76).
 * Returns [{start, dur, avg, max, restBefore, restAfter}]
 */
export function detectEfforts(power, threshold = 0.76) {
  const efforts = [];
  let i = 0;
  while (i < power.length) {
    if (power[i] >= threshold) {
      let j = i;
      let sum = 0;
      let max = 0;
      while (j < power.length && power[j] >= threshold) {
        sum += power[j];
        max = Math.max(max, power[j]);
        j++;
      }
      efforts.push({ start: i, dur: j - i, avg: sum / (j - i), max });
      i = j;
    } else i++;
  }
  for (let k = 0; k < efforts.length; k++) {
    const prevEnd = k > 0 ? efforts[k - 1].start + efforts[k - 1].dur : 0;
    efforts[k].restBefore = efforts[k].start - prevEnd;
    const nextStart = k < efforts.length - 1 ? efforts[k + 1].start : power.length;
    efforts[k].restAfter = nextStart - (efforts[k].start + efforts[k].dur);
  }
  return efforts;
}
