// Generated FTP tests in a shared plan. Ride against the simulated trainer with a different FTP.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';
import { protocolById } from '../../ui/js/tests.js';

async function checkRide(id, check, theme = 'light') {
  const fixture = loadFixture();
  const plan = fixture.library.plans.find((p) => p.id === 'base-builder-6wk');
  const workout = protocolById(id).build(250);
  workout.tags = [`zwoTrainer:test:${id}`];
  const { name, duration, segments } = workout;
  const file = `${plan.id}/Week01_Day01_${name}.zwo`;
  Object.assign(plan.workouts[0], { file, title: name, name, duration, profile: segments.map((s) => [s.duration, s.p0, s.p1]) });
  fixture.workouts[file] = { file, workout };
  const { page, context, errors } = await newShotPage(browser, { fixture, theme,
    tweakRider(p) { p.plans[plan.id].entries = {}; p.history = []; p.tests = []; },
  });
  const s = helpers(page, server.base, theme);
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).click();
  const target = () => page.evaluate(() => window.__shots.ride.target);
  const profile = () => page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  page.setDefaultTimeout(4000);
  try {
    await s.open('', { speed: 40 });
    await check({ page, s, button, click, target, profile, file, plan });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  } finally { await context.close(); }
}

async function rideRamp({ page, s, click, target }, warmup) {
  await click('Start workout');
  assert.equal(await target(), warmup);
  await click('Start');
  await page.keyboard.press('ArrowRight');
  await s.tick(2500);
  await click('End workout');
  await click('Finish & evaluate');
}

async function accept(ride) {
  await rideRamp(ride, 100);
  const { page, button, click, target, profile, file, plan } = ride;
  const apply = button(/^Use \d+ W as my FTP$/);
  const result = Number((await apply.innerText()).match(/\d+/)[0]);
  assert.ok(result > 0 && result !== 265);
  const saved = await profile();
  assert.equal(saved.settings.ftp, 265);
  assert.equal(saved.tests[0].protocol, 'ramp');
  assert.equal(saved.history[0].file, file);
  assert.equal(saved.history[0].plan, plan.id);
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  await apply.click();
  assert.equal((await profile()).settings.ftp, result);
  await click('Start next now');
  assert.equal(await target(), Math.round(result * 0.45));
}

async function decline(ride) {
  await rideRamp(ride, 80);
  const { page, click, profile, file, plan } = ride;
  await click('Keep 265 W');
  await click('Done');
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  const saved = await profile();
  assert.equal(saved.settings.ftp, 265);
  assert.equal(saved.tests[0].protocol, 'ramp-lite');
  assert.ok(saved.tests[0].ftp > 0 && !saved.tests[0].accepted);
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
}

async function incomplete({ page, s, button, click, profile, file, plan }) {
  await click('Start workout');
  await click('Start');
  await s.tick(500);
  await click('End workout');
  await click('Finish & evaluate');
  assert.match(await page.getByRole('dialog').innerText(), /20-minute effort wasn't reached.*FTP stays at 265 W/);
  assert.equal(await button(/as my FTP/).count(), 0);
  await click('Done');
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  const saved = await profile();
  assert.equal(saved.settings.ftp, 265);
  assert.equal(saved.tests[0].protocol, '20min');
  assert.ok(saved.tests[0].incomplete);
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
}

async function discardAndSkip({ page, s, click, profile, file, plan }) {
  for (const action of ['Discard', 'Count as skipped']) {
    await page.getByRole('heading', { name: '20-Minute Test' }).waitFor();
    await click('Start workout');
    await click('Start');
    await s.tick(500);
    await click('End workout');
    await click(action);
  }
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  const saved = await profile();
  assert.equal(saved.plans[plan.id].entries[file].status, 'skipped');
  assert.deepEqual(saved.history, []);
  assert.deepEqual(saved.tests, []);
}

async function outsidePlan({ page, s, button, click, profile, file, plan }) {
  await click('Workouts');
  await page.getByText('Ramp Test', { exact: true }).click();
  await page.getByRole('dialog').locator('.seg').first().click();
  assert.match(await page.getByRole('dialog').innerText(), /100 W/);
  await page.getByRole('dialog').getByRole('button', { name: 'Ride', exact: true }).click();
  for (const source of ['library', 'standalone']) {
    if (source === 'standalone') {
      await click('FTP Tests');
      await button('Start test').first().click();
    }
    await click('Start');
    await s.tick(500);
    await click('End workout');
    assert.equal(await button('Count as skipped').count(), 0);
    await click('Finish & evaluate');
    await click('Done');
    const saved = await profile();
    assert.equal(saved.history[0].plan, null);
    assert.equal(saved.history[0].file, source === 'library' ? file : 'test:ramp');
    assert.deepEqual(saved.plans[plan.id].entries, {});
    await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Plans' }).click();
    await page.getByRole('heading', { name: 'Ramp Test' }).waitFor();
  }
}

const browser = await loadPlaywright('scripts/shots/plan-ride.mjs').chromium.launch();
const server = await startServer();
try {
  await checkRide('ramp', outsidePlan);
  await checkRide('20min', incomplete);
  await checkRide('ramp-lite', decline, 'dark');
  await checkRide('20min', discardAndSkip, 'dark');
  await checkRide('ramp', accept);
  console.log('Plan rides passed for all three protocols, FTP choices, progress and trainer targets.');
} finally {
  server.close();
  await browser.close();
}
