// blocks.js — block constructors, compact encoding and helpers shared by the engine.
// Block shape is the same as parseZwo() produces, so computeMetrics() works on both.

// Zwift power targets carry two decimals; rounding here keeps metrics identical after export.
const r3 = (x) => Math.round(x * 100) / 100;

export const warmup = (dur, p0, p1, cad = null) => ({ kind: 'warmup', dur, p0: r3(p0), p1: r3(p1), cad });
export const cooldown = (dur, p0, p1, cad = null) => ({ kind: 'cooldown', dur, p0: r3(p0), p1: r3(p1), cad });
export const ramp = (dur, p0, p1, cad = null) => ({ kind: 'ramp', dur, p0: r3(p0), p1: r3(p1), cad });
export const steady = (dur, p, cad = null) => ({ kind: 'steady', dur, p: r3(p), cad });
export const intervals = (repeat, onDur, onP, offDur, offP, cad = null, cadRest = null) => ({
  kind: 'intervals', repeat, onDur, offDur, onP: r3(onP), offP: r3(offP), cad, cadRest,
});
export const free = (dur) => ({ kind: 'free', dur, maxEffort: false });
/** All-out effort: Zwift releases ERG and shows "MAX", so sprints are not capped by a target. */
export const maxEffort = (dur) => ({ kind: 'free', dur, maxEffort: true });

/** Total duration in seconds. */
export function blocksDuration(blocks) {
  return blocks.reduce((a, b) => a + (b.kind === 'intervals' ? b.repeat * (b.onDur + b.offDur) : b.dur), 0);
}

export function decodeBlocks(arr) {
  return arr.map((a) => {
    switch (a[0]) {
      case 'w': return warmup(a[1], a[2], a[3], a[4] ?? null);
      case 'c': return cooldown(a[1], a[2], a[3], a[4] ?? null);
      case 'r': return ramp(a[1], a[2], a[3], a[4] ?? null);
      case 's': return steady(a[1], a[2], a[3] ?? null);
      case 'i': return intervals(a[1], a[2], a[4], a[3], a[5], a[6] ?? null, a[7] ?? null);
      case 'm': return maxEffort(a[1]);
      default: return free(a[1]);
    }
  });
}

/** Split into lead warm-up blocks, main part and trailing cool-down blocks. */
export function splitWorkout(blocks) {
  let i = 0;
  while (i < blocks.length && blocks[i].kind === 'warmup') i++;
  let j = blocks.length;
  while (j > i && blocks[j - 1].kind === 'cooldown') j--;
  return { warm: blocks.slice(0, i), main: blocks.slice(i, j), cool: blocks.slice(j) };
}

/** Round seconds to a nice value. */
export const roundTo = (s, step) => Math.max(step, Math.round(s / step) * step);
