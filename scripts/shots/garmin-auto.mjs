// Real UI, simulated rides and synthetic Tauri responses. Never contact Garmin.
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-auto.mjs').chromium.launch();

async function open(garmin, fixture = {}, hash = '') {
  const data = loadFixture();
  const plan = data.library.plans.find(p => p.id === 'base-builder-6wk');
  const duration = fixture.duration;
  if (duration) {
    const first = plan.workouts[0];
    const segments = [{ type: 'steady', start: 0, duration, p0: 0.8, p1: 0.8, texts: [] }];
    Object.assign(first, { duration, profile: [[duration, 0.8, 0.8]] });
    data.workouts[first.file] = { file: first.file, workout: { name: first.title, duration, segments, tags: [] } };
  }
  const { page, context, errors } = await newShotPage(browser, {
    fixture: { ...data, ...fixture }, theme: 'dark', viewport: [900, 640],
    tweakRider(p) { p.plans[plan.id].entries = {}; p.history = fixture.history || []; p.settings.garmin = garmin; },
  });
  const s = helpers(page, server.base, 'dark');
  const button = name => page.getByRole('button', { name, exact: true }).last();
  const profile = () => page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  const transfers = () => page.evaluate(() => window.__shots.calls.filter(x => ['garmin_upload', 'attach_garmin_photo', 'service_upload', 'garmin_import'].includes(x)));
  const close = async () => { assert.deepEqual(errors, []); await context.close(); };
  page.setDefaultTimeout(4000);
  const speed = duration === 899 ? 31 : 40; // Whole 250 ms ride ticks at the boundary.
  await s.open(hash, { speed });
  if (duration) {
    await page.evaluate(hold => {
      const shots = window.__shots;
      if (hold) shots['hold' + hold] = new Promise(resolve => { shots.release = resolve; });
    }, fixture.hold);
    await page.locator('[data-act=start-next]').click();
    await page.locator('#btn-play').click();
    await s.tick(duration * 1000 / speed + 600);
    await s.wait('.summary .stats');
    assert.equal((await profile()).history[0].doneDuration, duration);
  }
  return { page, s, button, profile, transfers, close };
}

try {
  const { page, s, button, profile, transfers, close } = await open({}, { signedOut: true });
  await s.click('#btn-settings');
  await s.click('[data-tab=sync]');
  await s.click('[data-act=garmin-on]');
  const check = page.getByRole('checkbox', { name: 'Attach workout image automatically' });
  assert.ok(await check.isChecked());
  const label = await page.locator('#mode-garminMode-l').boundingBox();
  const control = await page.locator('#mode-garminMode').boundingBox();
  assert.ok(control.x > label.x + label.width, 'Separate the upload label from the selector');
  assert.equal((await profile()).settings.garmin.imageNoticeSeen, undefined);
  await button('Disable').press('Enter');
  await page.waitForFunction(() => !document.querySelector('[name=autoImage]').checked);
  assert.equal((await profile()).settings.garmin.imageNoticeSeen, true);
  assert.equal((await profile()).settings.garmin.autoImage, false);
  await s.click('[data-act=garmin-off]');
  await button('Sign out').click();
  await s.click('[data-act=garmin-on]');
  assert.equal(await check.isChecked(), false);
  assert.equal(await button('Keep enabled').count(), 0);
  await check.press('Space');
  await s.click('#mode-garminMode [data-v=off]');
  assert.ok(await check.isDisabled());
  assert.equal((await profile()).settings.garmin.autoImage, true);
  assert.deepEqual(await transfers(), []);
  await close();

  // The FIT can finish while both the consent and PNG are still pending.
  const long = await open({ mode: 'auto' }, { duration: 900, hold: 'Image' });
  await long.page.getByText('Garmin activity verified').waitFor();
  assert.equal(await long.page.locator('.short-ride').count(), 0);
  assert.deepEqual(await long.transfers(), ['garmin_upload', 'service_upload']);
  await long.button('Keep enabled').press('Enter');
  await long.button('Done').click();
  await long.page.evaluate(() => { location.hash = '#/history'; window.__shots.release(); });
  await long.page.getByText('Garmin photo attached').waitFor();
  assert.equal((await long.profile()).settings.garmin.imageNoticeSeen, true);
  assert.deepEqual(await long.transfers(), ['garmin_upload', 'service_upload', 'attach_garmin_photo']);
  await long.close();

  // One question names only the remaining automatic destinations, including
  // the photo only after the separate consent is durable.
  const short = await open({ mode: 'auto' }, { duration: 899, hold: 'Garmin' });
  const question = short.page.locator('.short-ride');
  assert.match(await question.innerText(), /Garmin Connect, Intervals.icu/);
  assert.doesNotMatch(await question.innerText(), /photo/);
  await short.button('Keep enabled').press('Enter');
  await short.page.getByText(/Garmin Connect with photo/).waitFor();
  await short.s.click('[data-act=svc-up]');
  assert.doesNotMatch(await question.innerText(), /Intervals/);
  await short.button('Preview').waitFor();
  await short.s.click('[data-act=short-up]');
  await short.button('Start next now').click();
  await short.s.wait('#ready');
  await short.button('Start').click();
  await short.page.evaluate(() => window.__shots.release());
  await short.page.waitForFunction(() => window.__shots.photos.size === 1);
  assert.deepEqual(await short.transfers(), ['service_upload', 'garmin_upload', 'attach_garmin_photo']);
  assert.ok(await short.button('End workout').isVisible());
  assert.equal(await short.page.getByText('Garmin photo attached').count(), 0);
  await short.close();

  // An individual Garmin action must be excluded from a later group action,
  // even when the FIT and photo have already finished.
  const enabled = { mode: 'auto', imageNoticeSeen: true, autoImage: true };
  const manual = await open(enabled, { duration: 60 });
  await manual.s.click('[data-act=garmin-up]');
  await manual.page.getByText('Garmin photo attached').waitFor();
  assert.doesNotMatch(await manual.page.locator('.short-ride').innerText(), /Garmin/);
  await manual.s.click('[data-act=short-up]');
  assert.deepEqual(await manual.transfers(), ['garmin_upload', 'attach_garmin_photo', 'service_upload']);
  await manual.close();

  const declined = await open(enabled, { duration: 60 });
  await declined.s.click('[data-act=short-skip]');
  assert.deepEqual(await declined.transfers(), []);
  assert.ok(await declined.page.locator('[data-act=garmin-up]').isVisible());
  assert.ok(await declined.page.locator('[data-act=svc-up]').isVisible());
  await declined.close();

  const failed = await open({ mode: 'auto' }, { duration: 60 });
  await failed.page.evaluate(() => { window.__shots.failChoice = true; });
  await failed.button('Keep enabled').click();
  assert.doesNotMatch(await failed.page.locator('.short-ride').innerText(), /photo/);
  await failed.s.click('[data-act=short-up]');
  await failed.button('Attach photo to Garmin').waitFor();
  assert.equal((await failed.profile()).settings.garmin.imageNoticeSeen, undefined);
  assert.deepEqual(await failed.transfers(), ['garmin_upload', 'service_upload']);
  await failed.close();
} finally {
  await browser.close();
  server.close();
}
