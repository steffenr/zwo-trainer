// Editor blocks contain a single level of repeated steps. The steps use the Rust segment shape.
import { estimateTss } from '../zwo.js';
import { normalizedPower } from './engine/metrics.js';
import { workoutName } from './engine/naming.js';

export const types = {
  warmup: 'segWarmup', steady: 'kindSteady', intervals: 'bIntervals', ramp: 'segRamp', sawtooth: 'bSawtooth',
  recovery: 'bRecovery', freeride: 'freeRide', cooldown: 'segCooldown', maxeffort: 'maxEffort',
};
export const isRamp = (s) => ['warmup', 'cooldown', 'ramp'].includes(s.type);
const step = (type, duration, p0, p1 = p0, cadence = null) => ({ type, duration, p0, p1, cadence, texts: [] });
export const single = (s) => ({ repeat: 1, steps: [s] });
export const blockTime = (b) => b.steps.reduce((n, s) => n + s.duration, 0) * b.repeat;
export const MAX_STEP_SECS = 86400, MAX_WORKOUT_SECS = 172800;

export function newBlock(type) {
  switch (type) {
    case 'warmup': return single(step(type, 600, .45, .75));
    case 'cooldown': return single(step(type, 300, .65, .4));
    case 'ramp': return single(step(type, 300, .75, 1));
    case 'sawtooth': return { repeat: 3, steps: [step('ramp', 60, 1, 1.5)] };
    case 'intervals': return { repeat: 3, steps: [step('steady', 180, 1.15), step('recovery', 120, .5)] };
    case 'recovery': return single(step(type, 120, .5));
    case 'freeride': return single(step(type, 300, null));
    default: return single(step('steady', 300, .75));
  }
}

export function fromEngine(blocks) {
  return blocks.map((b) => {
    if (b.kind === 'intervals') {
      const steps = [step('steady', b.onDur, b.onP, b.onP, b.cad), step('recovery', b.offDur, b.offP, b.offP, b.cadRest)];
      return { repeat: b.repeat, steps: steps.filter((s) => s.duration > 0) };
    }
    const type = b.kind === 'free' ? (b.maxEffort ? 'maxeffort' : 'freeride') : b.kind;
    return single(step(type, b.dur, b.p ?? b.p0 ?? null, b.p ?? b.p1 ?? null, b.cad));
  }).filter((b) => blockTime(b) > 0);
}

export function fromWorkout({ segments }) {
  const blocks = [];
  const withCues = new Set(segments.filter((s) => s.texts.length).map((s) => s.idx));
  for (const s of segments) {
    const { type, duration, p0, p1, cadence, cadenceLow, cadenceHigh, texts } = s;
    const item = { type: ({ on: 'steady', off: 'recovery' })[type] || type, duration, p0, p1, cadence, cadenceLow, cadenceHigh, texts };
    // A cue can be specific to a single repetition. Keep those repetitions separate.
    if (s.reps && !withCues.has(s.idx)) {
      if (s.rep > 1) continue;
      if (blocks.at(-1)?.idx !== s.idx) blocks.push({ idx: s.idx, repeat: s.reps, steps: [] });
      blocks.at(-1).steps.push(item);
    } else blocks.push(single(item));
  }
  return blocks;
}

// XML 1.0 Char, checked before trim() can hide forbidden whitespace.
export const invalidXml = (text) => /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(text);
export const cueTextError = (msg) => invalidXml(msg) ? 'bMessageCharacters' : msg.trim() ? '' : 'bEnterMessage';
export const validCueTime = (time, duration) => Number.isFinite(time) && time >= 0 && time < duration;

function firstInvalidCue(blocks) {
  for (const [i, b] of blocks.entries()) {
    for (const [j, s] of b.steps.entries()) {
      const k = s.texts.findIndex((x) => cueTextError(x.msg) || !validCueTime(x.t, s.duration));
      if (k >= 0) return { block: i + 1, step: j + 1, message: k + 1 };
    }
  }
  return false;
}

export function expand(blocks, { preview = false } = {}) {
  let duration = 0;
  const segments = [];
  const invalidCue = firstInvalidCue(blocks);
  if (invalidCue && !preview) return null;
  for (const [i, b] of blocks.entries()) {
    if (!Number.isInteger(b.repeat) || b.repeat < 1 || b.repeat > 1000 || !b.steps.length) return null;
    for (let r = 0; r < b.repeat; r++) {
      for (const [j, s] of b.steps.entries()) {
        const free = ['freeride', 'maxeffort'].includes(s.type);
        if (!Object.hasOwn(types, s.type) || s.type === 'intervals' || s.type === 'sawtooth' ||
            !Number.isInteger(s.duration) || s.duration < 1 || s.duration > MAX_STEP_SECS ||
            (free ? s.p0 !== null || s.p1 !== null : ![s.p0, s.p1].every((p) => Number.isFinite(p) && p >= 0 && p <= 5)) ||
            (!isRamp(s) && s.p0 !== s.p1) ||
            [s.cadence, s.cadenceLow, s.cadenceHigh].some((c) => c != null && (!Number.isInteger(c) || c < 1 || c > 300)) ||
            s.cadenceLow > s.cadenceHigh) return null;
        segments.push({ ...s, i, j, start: duration, label: String(i + 1) });
        duration += s.duration;
        if (duration > MAX_WORKOUT_SECS || segments.length > 30000) return null;
      }
    }
  }
  return { segments, duration, invalidCue };
}

export function stats({ segments, duration }, ftp) {
  const power = new Float64Array(duration);
  let total = 0, peak = 0;
  for (const s of segments) {
    const a = s.p0 ?? .6, b = s.p1 ?? .6;
    peak = Math.max(peak, a, b);
    total += (a + b) * .5 * s.duration;
    for (let sec = 0; sec < s.duration; sec++) power[s.start + sec] = a + (b - a) * (sec + .5) / s.duration;
  }
  const intensity = normalizedPower(power);
  return { tss: estimateTss(segments), intensity, np: Math.round(intensity * ftp), peak: Math.round(peak * ftp),
    avg: Math.round(total * ftp / (duration || 1)), kj: Math.round(total * ftp / 1000) };
}

/** Usual weekly hours on the hours sliders' half-hour scale (0–35 h; 4 when unknown). */
export const halfHours = (h) => Math.min(35, Math.max(0, Math.round((Number.isFinite(h) ? h : 4) * 2) / 2));

export function weeklyHours(history, now = Date.now()) {
  const secs = history.reduce((n, h) => {
    const age = now - Date.parse(h.at);
    return age >= 0 && age < 42 * 86400000 && h.doneDuration > 0 ? n + Number(h.doneDuration) : n;
  }, 0);
  return secs ? Math.round(secs / (6 * 3600) * 10) / 10 : null;
}

export function variants(options) {
  const seen = new Set();
  const results = [];
  for (const option of options) {
    const blocks = fromEngine(option.blocks);
    const w = expand(blocks);
    if (!w?.duration) continue;
    const key = JSON.stringify(w.segments.map((s) => [s.duration, s.p0, s.p1, s.cadence, s.type === 'maxeffort']));
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ...workoutName(option, w.duration / 60, results), category: option.category, blocks, w });
  }
  return results;
}
