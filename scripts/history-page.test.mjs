import test from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_PAGE, historyPage } from '../ui/js/views/history-page.js';

const rides = (n) => Array.from({ length: n }, (_, i) => ({ title: `Ride ${i}`, at: `2026-01-${String((i % 28) + 1).padStart(2, '0')}` }));

test('the first page shows 50 rides', () => {
  const page = historyPage(rides(120));
  assert.equal(HISTORY_PAGE, 50);
  assert.equal(page.length, 50);
  assert.deepEqual(page.map(({ i }) => i), Array.from({ length: 50 }, (_, i) => i));
});

test('loading more appends the next page', () => {
  const history = rides(120);
  const first = historyPage(history, 0);
  const second = historyPage(history, first.length);
  assert.deepEqual([...first, ...second].map(({ h }) => h), history.slice(0, 100));
});

test('rows keep their index in the whole history, not the page', () => {
  const history = rides(120);
  const page = historyPage(history, 50);
  assert.equal(page[0].i, 50);
  assert.equal(page.at(-1).i, 99);
  for (const { h, i } of page) assert.equal(h, history[i]);
  // the h-* actions look a ride up as state.history[+el.dataset.i]
  assert.equal(history[page[0].i].title, 'Ride 50');
});

test('a re-render starts at the first page again (the helper keeps no state)', () => {
  const history = rides(120);
  historyPage(history, 100); // a deep page changes nothing
  const fresh = historyPage(history);
  assert.equal(fresh.length, 50);
  assert.equal(fresh[0].i, 0);
});

test('a short history is one page and the last page is capped', () => {
  assert.equal(historyPage(rides(5)).length, 5);
  assert.equal(historyPage(rides(120), 100).length, 20);
  assert.equal(historyPage(rides(120), 120).length, 0);
});
