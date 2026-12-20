import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildSingle } from '../ui/js/builder/engine/single.js';
import { expand, fromWorkout, halfHours, newBlock, stats, variants, weeklyHours } from '../ui/js/builder/model.js';
import { isTestWorkout } from '../ui/js/tests.js';

const data = JSON.parse(readFileSync(new URL('../ui/js/builder/engine/data.json', import.meta.url)));

test('30-minute composed labels and work time match the short intervals', () => {
  for (const [category, label, durations, goal] of [
    ['sweetspot', 'Sweet Spot 2x7min', [420, 420]],
    ['sweetspot', 'Sweet Spot 2x7min', [420, 420], 'climbing'],
    ['anaerobic', 'Anaerobic 3x1min', [60, 60, 60]],
  ]) {
    const options = buildSingle({ category, goal, source: 'composed', durMin: 30, seed: 1, ftp: 250, weight: 75 }, data);
    for (const option of options) {
      const [{ w, name }] = variants([option]);
      assert.equal(w.duration, 1800);
      const efforts = w.segments.filter((s) => s.p0 >= (category === 'sweetspot' ? .88 : 1.2));
      assert.deepEqual(efforts.map((s) => s.duration), durations);
      assert.ok(efforts.every((s) => s.cadence === null));
      assert.equal(option.label, label);
      assert.ok(name.endsWith(': ' + label), name);
      assert.equal(option.workSec, durations.length * durations[0]);
    }
  }
});

test('a mixed library set keeps its effort summary, excluding the warm-up and recoveries', () => {
  const library = [{
    id: 1, primary: 'sweetspot', level: 3, flags: [], workMin: { sweetspot: 20 },
    blocks: [['w', 480, .45, .7], ['s', 600, .9], ['s', 120, .5], ['s', 300, .9],
      ['s', 120, .5], ['s', 300, .9], ['c', 300, .6, .45]],
  }];
  const options = buildSingle({ category: 'sweetspot', durMin: 40, source: 'library', seed: 1 }, { library, rules: data.rules });
  assert.equal(options[0].source.id, 1);
  assert.match(variants(options)[0].name, /^.+: Sweet Spot 3 efforts, 20min$/);
});

test('library titles count exact efforts and preserve seconds in mixed sets', () => {
  for (const [id, durMin, label] of [
    [1985, 35, 'Tempo 2 efforts, 19min45s'],
    [1091, 35, 'Tempo 8x1min10s'],
    [36, 80, 'Threshold 6 efforts, 29min15s'],
    [123, 60, 'VO2max 12x40s'],
    [1565, 90, 'Anaerobic 15x30s'],
    [1430, 95, 'Sprint 5x15s'],
  ]) {
    const entry = data.library[id];
    const input = { category: entry.primary, durMin, seed: 48, ftp: 250, weight: 75 };
    const [option] = buildSingle(input, { library: [entry], rules: data.rules });
    assert.equal(option.source.id, id);
    assert.ok(variants([option])[0].name.endsWith(': ' + label), option.label);
  }
});

test('duplicate segments appear once, distinct workouts with a colliding name keep their main set', () => {
  const [base] = buildSingle({ category: 'sweetspot', source: 'composed', durMin: 30, seed: 1 }, data);
  const duplicate = { ...base, seed: 234 };
  const alternate = structuredClone(base);
  alternate.blocks[0].cad = 90;
  const results = variants([base, duplicate, alternate]);
  assert.equal(results.length, 2);
  assert.deepEqual(results.map((r) => r.w.segments[0].cadence), [null, 90]);
  assert.deepEqual(results.map((r) => [r.series, r.label]), [['Sweet Spot Builder', 'Sweet Spot 2x7min'], ['Golden Zone', 'Sweet Spot 2x7min']]);
  assert.deepEqual(results.map((r) => r.name), ['Sweet Spot Builder: Sweet Spot 2x7min', 'Golden Zone: Sweet Spot 2x7min']);
});

test('all categories give repeatable, distinct names at each selectable duration', () => {
  for (const category of ['auto','recovery','endurance','tempo','sweetspot','threshold','vo2max','anaerobic','sprint']) {
    for (let durMin = 30; durMin <= 180; durMin += 5) {
      const input = { category, durMin, ftp: 280, weight: 72, seed: 1 };
      const results = variants(buildSingle(input, data));
      assert.deepEqual(variants(buildSingle(input, data)), results);
      assert.ok(results.length && results.length <= 3);
      assert.equal(new Set(results.map((r) => r.name)).size, results.length);
      for (const r of results) {
        assert.equal(r.w.duration, durMin * 60, category + ' ' + durMin);
        assert.match(r.name, /^[A-Za-z ]+: .+/);
        assert.ok(r.name.length <= 100, r.name);
        if (['recovery', 'endurance'].includes(r.category)) assert.ok(r.name.endsWith(' ' + durMin + 'min'), r.name);
      }
      if (category === 'recovery') assert.equal(results.length, 1);
    }
  }
});

test('Sawtooth repeats a standard ramp with no gap or final return', () => {
  const b = newBlock('sawtooth');
  const manual = newBlock('ramp');
  manual.repeat = 3;
  Object.assign(manual.steps[0], { duration: 60, p0: 1, p1: 1.5 });
  assert.deepEqual(b, manual);
  const w = expand([b]);
  assert.equal(w.duration, 180);
  assert.deepEqual(w.segments.map((s) => s.start), [0, 60, 120]);
  assert.deepEqual(fromWorkout(w).map((block) => block.repeat), [1, 1, 1]);
  const m = stats(w, 250);
  assert.equal(m.tss, 8);
  assert.equal(m.intensity.toFixed(2), '1.23');
  assert.deepEqual(m, stats(expand([manual]), 250));
  assert.equal(expand([{ repeat: 1, steps: [{ ...b.steps[0], type: 'sawtooth', p1: 1 }] }]), null);
  b.steps[0].texts.push({ t: 60, msg: 'Late' });
  assert.equal(expand([b]), null);
});

test('one-level groups retain offsets and cues, invalid targets and repeats block saving', () => {
  const b = newBlock('intervals');
  b.steps[0].texts.push({ t: 12, msg: 'hold' });
  const w = expand([b]);
  assert.equal(w.duration, 900);
  assert.equal(w.segments[2].start, 300);
  assert.equal(w.segments[2].texts[0].t, 12);
  for (const repeat of [0, -1, 1.5, 1000, 1001]) assert.equal(expand([{ ...b, repeat }]), null);
  b.steps[0].p0 = 5.1;
  assert.equal(expand([b]), null);
  b.steps[0].p0 = b.steps[0].p1;
  b.steps[0].duration = 12;
  assert.equal(expand([b]), null);
});

test('existing intervals with distinct messages stay distinct when copied', () => {
  const segments = expand([newBlock('intervals')]).segments.map((s, i) =>
    ({ ...s, type: i % 2 ? 'off' : 'on', idx: 1, rep: 1 + Math.floor(i / 2), reps: 3, texts: [] }));
  assert.equal(fromWorkout({ segments }).length, 1);
  segments[4].texts.push({ t: 0, msg: 'Last!' });
  const copy = expand(fromWorkout({ segments }));
  assert.equal(copy.duration, 900);
  assert.deepEqual(copy.segments.map((s) => s.texts), segments.map((s) => s.texts));
});

test('free ride estimates average, normalized and peak power at 60% of FTP', () => {
  const { avg, np, peak } = stats(expand([newBlock('freeride')]), 250);
  assert.deepEqual({ avg, np, peak }, { avg: 150, np: 150, peak: 150 });
});

test('power uses the current FTP and history counts actual seconds in six weeks', () => {
  const w = expand([newBlock('steady')]);
  assert.deepEqual(stats(w, 200), { avg: 150, peak: 150, np: 150, kj: 45, tss: 5, intensity: .75 });
  const now = Date.parse('2026-03-01T12:00Z');
  assert.equal(weeklyHours([], now), null);
  assert.equal(weeklyHours([{ at:'2026-02-25', doneDuration:21600, completed:false }, { at:'2025-03-01', doneDuration:36000 }], now), 1);
  assert.equal(isTestWorkout({ built: true, name: 'FTP Test', title: 'Ramp Test' }), false);
});

test('weekly hours keep half-hour steps and cap at 35 h', () => {
  assert.equal(halfHours(4.3), 4.5);
  assert.equal(halfHours(25), 25); // used to be clamped to 20
  assert.equal(halfHours(35), 35);
  assert.equal(halfHours(36), 35);
  assert.equal(halfHours(-1), 0);
});
