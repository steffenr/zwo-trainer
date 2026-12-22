// The queued workout on Home: it stays until its ride is really open, however the ride is started.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const { chromium } = loadPlaywright('scripts/shots/queued-ride.mjs');
const NEXT = 'base-builder-6wk/Week02_Day03_Tempo_Surges.zwo';
const server = await startServer();
const browser = await chromium.launch();

async function scenario(name, check, tweakFixture) {
  const fixture = loadFixture();
  assert.ok(fixture.workouts[NEXT], 'the sample plan still has the workout');
  tweakFixture?.(fixture);
  const { page, context, errors } = await newShotPage(browser, { fixture, theme: 'light',
    tweakRider(p) { p.nextWorkout = { file: NEXT, at: '2026-10-19T11:00:00Z' }; },
  });
  page.setDefaultTimeout(4000);
  const s = helpers(page, server.base, 'light');
  // The app's own state: the mock merges a saved profile into the old one, so a removed key would survive there.
  const queued = () => page.evaluate(async () => (await import(new URL('js/core.js', location.href))).state.nextWorkout);
  const rideOpen = () => page.evaluate(() => !document.querySelector('#ride').hidden);
  try {
    await s.open();
    await check({ page, s, queued, rideOpen, card: page.locator('.queued') });
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n${e.message}`);
    process.exitCode = 1;
  } finally { await context.close(); }
}

try {
  await scenario('Start on the card opens the ride and uses the queue up', async ({ s, queued, rideOpen, card }) => {
    await card.getByRole('button', { name: 'Start workout' }).click();
    await s.tick(300);
    assert.equal(await rideOpen(), true);
    assert.equal((await queued())?.file ?? null, null);
  });

  await scenario('Start in Details uses the queue up too', async ({ page, s, queued, rideOpen, card }) => {
    await card.getByRole('button', { name: 'Details' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start workout' }).click();
    await s.tick(300);
    assert.equal(await rideOpen(), true);
    assert.equal((await queued())?.file ?? null, null);
  });

  await scenario('a workout that cannot start stays queued', async ({ s, queued, rideOpen, card }) => {
    await card.getByRole('button', { name: 'Start workout' }).click();
    await s.tick(300);
    assert.equal(await rideOpen(), false);
    assert.equal((await queued())?.file, NEXT);
  }, (fixture) => { fixture.workouts[NEXT].workout.segments = []; });

  await scenario('✕ clears the queue and keeps when, so sync does not bring it back', async ({ s, queued, card }) => {
    await card.getByRole('button', { name: 'Remove from the queue' }).click();
    await s.tick(300);
    assert.equal(await card.count(), 0);
    const { file, at } = (await queued()) ?? {};
    assert.equal(file, null);
    assert.ok(at > '2026-10-19T11:00:00Z');
  });
} finally {
  await browser.close();
  server.close();
}
