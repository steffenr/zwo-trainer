import test from 'node:test';
import assert from 'node:assert/strict';

// The translator falls back to English without a DOM language; give it the bits it reads.
globalThis.document = { documentElement: { lang: '' } };
Object.defineProperty(globalThis, 'navigator', { value: { languages: ['en-US'], language: 'en-US' }, configurable: true });

const { endChoices } = await import('../ui/js/ride/end.js');
const ids = (o) => endChoices(o).map(([id]) => id);

test('free workout: resume, discard, save', () => {
  assert.deepEqual(ids({}), ['resume', 'discard', 'save']);
  assert.equal(endChoices({}).at(-1)[1], 'Save');
});

test('plan workout: can be counted as skipped or saved as done', () => {
  assert.deepEqual(ids({ planId: 'plan' }), ['resume', 'skip', 'discard', 'save']);
  assert.equal(endChoices({ planId: 'plan' }).at(-1)[1], 'Save as done');
});

test('planned FTP test: "Count as skipped" is offered on purpose, save evaluates the test', () => {
  const choices = endChoices({ test: true, planId: 'plan' });
  assert.deepEqual(choices.map(([id]) => id), ['resume', 'skip', 'discard', 'save']);
  assert.equal(choices.at(-1)[1], 'Finish & evaluate');
  assert.equal(choices.at(-1)[2], 'primary');
});

test('FTP test outside a plan: no skip', () => {
  assert.deepEqual(ids({ test: true }), ['resume', 'discard', 'save']);
});
