import test from 'node:test';
import assert from 'node:assert/strict';
import { recordedStep } from '../ui/js/ride/recording.js';
import { zoneColor, zoneBands, MIN_BAND, FREE_COLOR, ZONES } from '../ui/js/render.js';

const B = [55, 75, 90, 105];
const near = (a, b) => Math.abs(a - b) < 1e-6;
const shape = (bands) => bands.map(({ id, color, from, to }) => ({ id, color, from: +from.toFixed(6), to: +to.toFixed(6) }));

test('a steady segment inside one zone stays one band of today\'s colour', () => {
  assert.deepEqual(zoneBands({ duration: 600, p0: 0.65, p1: 0.65 }, B), [{ id: 2, from: 0, to: 1, color: '#338cff' }]);
});

test('a spoke warm-up splits where it crosses the zone limit (grey, then blue)', () => {
  const b = zoneBands({ p0: 0.45, p1: 0.8 }, B);
  assert.equal(b.length, 3);
  assert.deepEqual(b.map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(b.map((x) => x.color), [ZONES[0].color, ZONES[1].color, ZONES[2].color]);
  assert.equal(b[0].from, 0);
  assert.ok(near(b[1].from, 0.1 / 0.35)); // 55 % of FTP
  assert.ok(near(b[2].from, 0.3 / 0.35)); // 75 % of FTP
  assert.equal(b[2].to, 1);
});

test('starting exactly on a limit emits no zero-width band', () => {
  assert.deepEqual(shape(zoneBands({ p0: 0.65, p1: 0.7 }, B)), [{ id: 2, color: '#338cff', from: 0, to: 1 }]);
  assert.deepEqual(shape(zoneBands({ p0: 0.75, p1: 0.55 }, B)), [{ id: 2, color: '#338cff', from: 0, to: 1 }]);
});

test('a backwards ramp bands in time order with the zones it passes through', () => {
  const b = zoneBands({ p0: 0.95, p1: 0.6 }, B);
  assert.deepEqual(b.map((x) => x.id), [4, 3, 2]);
  assert.ok(near(b[1].from, (0.9 - 0.95) / (0.6 - 0.95)));
});

test('a three-zone ramp gives one band per zone', () => {
  const b = zoneBands({ p0: 0.4, p1: 1.1 }, B);
  assert.deepEqual(b.map((x) => x.id), [1, 2, 3, 4, 5]);
});

test('custom rider bounds drive the split', () => {
  assert.deepEqual(shape(zoneBands({ p0: 0.85, p1: 0.85 }, [70, 80, 90, 100])), [{ id: 3, color: '#59bf59', from: 0, to: 1 }]);
});

test('a free ride is one free-colour band', () => {
  assert.deepEqual(zoneBands({ p0: null, p1: null }, B), [{ id: 0, from: 0, to: 1, color: FREE_COLOR }]);
});

test('bands under MIN_BAND merge into the narrower neighbour', () => {
  // a 0.1 % Z1 sliver at the start: the wide Z2 side takes it
  assert.deepEqual(shape(zoneBands({ p0: 0.5499, p1: 0.7 }, B)), [{ id: 2, color: '#338cff', from: 0, to: 1 }]);
  // sliver at the end
  assert.deepEqual(shape(zoneBands({ p0: 0.5, p1: 0.5501 }, B)), [{ id: 1, color: '#7f7f7f', from: 0, to: 1 }]);
  // a sliver between two wide bands goes to the narrower one
  const b = zoneBands({ p0: 0.52, p1: 0.58 }, B); // Z1 3 %, Z2 2 % at the 55 % limit
  assert.deepEqual(shape(b), [
    { id: 1, color: '#7f7f7f', from: 0, to: 0.5 },
    { id: 2, color: '#338cff', from: 0.5, to: 1 },
  ]);
});

test('an off-by-a-hair example: consecutive steady segments on each side of a limit never split', () => {
  for (const p of [0.3, 0.6, 0.8]) assert.equal(zoneBands({ p0: p, p1: p }, B).length, 1);
  assert.ok(MIN_BAND > 0 && MIN_BAND < 0.01);
});

test('bands are contiguous: 0 → 1, each from equals the previous to', () => {
  for (const seg of [{ p0: 0.4, p1: 1.2 }, { p0: 1.2, p1: 0.4 }, { p0: 0.5, p1: 0.9 }, { p0: 0.7, p1: 0.7 }]) {
    const b = zoneBands(seg, B);
    assert.equal(b[0].from, 0);
    assert.equal(b.at(-1).to, 1);
    for (let i = 1; i < b.length; i++) assert.equal(b[i].from, b[i - 1].to);
    for (const x of b) assert.ok(x.to > x.from);
  }
});

test('miniProfile draws one polygon per zone band, a single one for a steady segment', async () => {
  const { miniProfile } = await import('../ui/js/render.js');
  assert.equal((miniProfile([[600, 0.65, 0.65]], B, { width: 200, height: 28 }).match(/<polygon/g) || []).length, 1);
  assert.ok(miniProfile([[600, 0.65, 0.65]], B).includes('fill="#338cff"'));
  const ramp = miniProfile([[60, 0.45, 0.8]], B, { width: 200, height: 28 });
  assert.deepEqual([...ramp.matchAll(/fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]), ['#7f7f7f', '#338cff', '#59bf59']);
  // a free segment keeps the free-ride colour, and every top edge stays above the baseline
  const mixed = miniProfile([[10, null, null], [60, 0.45, 0.8]], B);
  assert.ok(mixed.includes(`fill="${FREE_COLOR}"`));
  for (const m of mixed.matchAll(/points="([^"]+)"/g)) {
    const ys = m[1].split(' ').slice(1, 3).map((pt) => +pt.split(',')[1]);
    for (const y of ys) assert.ok(y >= 0 && y <= 28, `top edge ${y} inside 0…28`);
  }
});

test('miniProfile draws ramps from their start to their end power, not flat at the peak', async () => {
  const { miniProfile } = await import('../ui/js/render.js');
  const W = 200, H = 28;
  /** Power (fraction of FTP) at the left end of polygon `first` and the right end of polygon `last`; the scale tops out at 1.2. */
  const ends = (profile, first, last) => {
    const polys = [...miniProfile(profile, B, { width: W, height: H }).matchAll(/points="([^"]+)"/g)]
      .map((m) => m[1].split(' ').map((pt) => +pt.split(',')[1]));
    const power = (y) => ((H - y) / H) * 1.2;
    return [power(polys.at(first)[1]), power(polys.at(last)[2])];
  };
  const drawn = (actual, expected) => actual.forEach((p, i) =>
    assert.ok(Math.abs(p - expected[i]) < 0.001, `drawn ${actual.map((x) => x.toFixed(3))}, expected ${expected}`));
  drawn(ends([[600, 0.78, 0.92]], 0, -1), [0.78, 0.92]); // rising across a zone limit
  drawn(ends([[600, 0.55, 0.25]], 0, -1), [0.55, 0.25]); // falling inside one zone
  drawn(ends([[600, 0.65, 0.65]], 0, -1), [0.65, 0.65]); // steady
  // a ramp one unit wide whose last band rounds to no width still ends at its end power
  drawn(ends([[1990, 0.5, 0.5], [10, 0.78, 0.95]], 1, -1), [0.78, 0.95]);
  // zero power keeps a visible sliver above the baseline
  assert.ok(ends([[600, 0.5, 0]], 0, -1)[1] > 0);
});

test('recorded ramp colours cross the rider’s zone limit after the exact boundary', () => {
  // At 265 W FTP, 90 % means 238.5 W. Rounding to 239 W would enter yellow too soon.
  const workout = { duration: 10, segments: [{ start: 0, duration: 10, p0: 0.8, p1: 1 }] };
  const colors = [4, 5, 6].map((ts) => zoneColor(recordedStep(workout, ts, 1, 265).tp / 265, B));
  assert.deepEqual(colors, ['#59bf59', '#59bf59', '#ffcc3f']);
});
