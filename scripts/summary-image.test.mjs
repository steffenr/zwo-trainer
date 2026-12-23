import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTitle, imageHeading } from '../ui/js/ride/summary-image.js';

// Every character is 0.6 em wide: 34 px fits 15 characters in the 320 px column.
const measure = (text, size) => [...text].length * size * 0.6;
const fit = (title) => fitTitle(title, 'en', measure);

test('a short title keeps the full size', () => {
  assert.deepEqual(fit('Tempo Surges'), { size: 34, lines: ['Tempo Surges'] });
});

test('a longer title shrinks just enough to stay on one line', () => {
  const sizes = ['Tempo Surges Tues', 'Tempo Surges Tuesday', 'Tempo Surges Tuesday Night'].map((title) => {
    const { size, lines } = fit(title);
    assert.deepEqual(lines, [title]);
    assert.ok(measure(title, size) <= 320, 'fits');
    assert.ok(measure(title, size + 0.5) > 320, 'is no smaller than needed');
    return size;
  });
  assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2]);
});

test('a title too long for one readable line wraps at a word', () => {
  const title = 'Threshold Over-Unders with Long Tempo Finish';
  const { size, lines } = fit(title);
  assert.equal(lines.length, 2);
  assert.equal(lines.join(' '), title);
  assert.ok(size >= 16 && lines.every((line) => measure(line, size) <= 320));
});

test('an extreme title ends in an ellipsis and never splits an emoji', () => {
  const { size, lines } = fitTitle('🚴🏾‍♀️'.repeat(60), 'en', measure);
  assert.equal(size, 16);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^(🚴🏾‍♀️)+…$/u);
  assert.match(lines[0], /^(🚴🏾‍♀️)+$/u);
});

const labels = { test: 'FTP test', structured: 'Structured Workout', free: 'Free ride' };
const steady = [{ type: 'steady', p0: 0.8, p1: 0.8 }];
const heading = (more) => imageHeading({ title: 'Tempo Surges', segments: steady, duration: 2700, ridden: 1800, labels, ...more });

test('a single workout shows its name and planned time', () => {
  assert.deepEqual(heading(), { title: 'Tempo Surges', subtitle: '45 min · Structured Workout' });
});

test('a plan session keeps the workout name as title and names the plan below', () => {
  assert.deepEqual(heading({ plan: { name: 'Base Builder 6wk' } }), { title: 'Tempo Surges', subtitle: '45 min · Base Builder 6wk' });
  assert.equal(heading({ plan: { name: 'Base Builder 6wk' }, test: {} }).subtitle, '45 min · Base Builder 6wk');
});

test('tests and free rides are not called structured workouts', () => {
  assert.equal(heading({ test: {} }).subtitle, '30 min · FTP test'); // a ramp test ends when the rider does
  assert.equal(heading({ segments: [{ type: 'freeride', p0: null, p1: null }] }).subtitle, '45 min · Free ride');
  assert.equal(heading({ segments: [{ type: 'maxeffort', p0: null, p1: null }] }).subtitle, '45 min · Structured Workout');
});
