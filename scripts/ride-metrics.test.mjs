import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mockRideMetrics } from './shots/mock.js';

// The browser scenarios run against this stand-in. The Rust tests read the same cases, so it cannot
// drift from fit::power_metrics unnoticed.
const cases = JSON.parse(readFileSync(new URL('./shots/metrics-cases.json', import.meta.url)));

for (const c of cases) {
  test(`mock ride_metrics: ${c.name}`, () => {
    const power = c.power.flatMap(([seconds, watts]) => Array(seconds).fill(watts));
    assert.deepEqual(mockRideMetrics({ power, ftp: c.ftp }), c.expect);
  });
}
