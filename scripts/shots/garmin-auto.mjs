// Real UI, simulated rides and synthetic Tauri responses. Never contact Garmin.
import assert from 'node:assert/strict';
import { rider } from './rider.mjs';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-auto.mjs').chromium.launch();

async function checkHistoryPhoto(page) {
  await page.waitForFunction(() => [...window.__shots.photos.values()].some(photo => photo.status === 'confirmed'));
  await page.getByRole('link', { name: 'Garmin ✓' }).waitFor();
  assert.doesNotMatch(await page.locator('#h-list').innerText(), /Garmin activity verified|Garmin photo attached/);
}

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
  const help = button('More about Attach workout image automatically');
  const panel = page.locator('#' + await help.getAttribute('aria-controls'));
  assert.ok(await panel.isHidden());
  assert.equal(await button('Disable').count(), 0);
  assert.equal(await button('Keep enabled').count(), 0);
  await help.press('Enter');
  assert.equal(await help.getAttribute('aria-expanded'), 'true');
  assert.match(await panel.innerText(), /workout title, plan name, date, power profile and ride metrics/);
  await help.press('Space');
  assert.ok(await panel.isHidden());
  assert.ok(await check.isChecked());
  assert.equal((await profile()).settings.garmin.autoImage, undefined);
  await check.press('Space');
  assert.equal((await profile()).settings.garmin.autoImage, false);
  await s.click('[data-act=garmin-off]');
  await button('Sign out').click();
  await s.click('[data-act=garmin-on]');
  assert.equal(await check.isChecked(), false);
  await page.evaluate(() => { window.__shots.failChoice = true; });
  await check.press('Space');
  assert.equal(await check.isChecked(), false);
  assert.equal((await profile()).settings.garmin.autoImage, false);
  await page.evaluate(() => { window.__shots.failChoice = false; });
  await check.press('Space');
  await s.click('#mode-garminMode [data-v=off]');
  assert.ok(await check.isDisabled());
  assert.equal((await profile()).settings.garmin.autoImage, true);
  assert.deepEqual(await transfers(), []);
  await close();

  // The first FIT can finish before the PNG, even with the legacy unseen notice flag.
  const long = await open({ mode: 'auto', autoImage: true, imageNoticeSeen: false }, { duration: 900, hold: 'Image' });
  await long.page.locator('#garmin-state a').waitFor();
  assert.equal(await long.page.locator('.short-ride').count(), 0);
  assert.deepEqual(await long.transfers(), ['garmin_upload', 'service_upload']);
  assert.equal(await long.button('Keep enabled').count(), 0);
  await long.button('Done').click();
  await long.page.evaluate(() => { location.hash = '#/history'; window.__shots.release(); });
  await checkHistoryPhoto(long.page);
  assert.deepEqual(await long.transfers(), ['garmin_upload', 'service_upload', 'attach_garmin_photo']);
  await long.close();

  // The short-ride question names the photo immediately, even for an older profile.
  const short = await open({ mode: 'auto' }, { duration: 899, hold: 'Garmin' });
  const question = short.page.locator('.short-ride');
  assert.match(await question.innerText(), /Garmin Connect with photo, Intervals.icu/);
  assert.deepEqual(await short.transfers(), []);
  await short.s.click('[data-act=svc-up]');
  assert.doesNotMatch(await question.innerText(), /Intervals/);
  assert.match(await short.page.locator('#modal-live').textContent(), /Garmin Connect with photo/);
  await short.button('Preview').waitFor();
  await short.s.click('[data-act=short-up]');
  await short.button('Start next now').click();
  await short.s.wait('#ready');
  await short.button('Start').click();
  await short.page.evaluate(() => window.__shots.release());
  await short.page.waitForFunction(() => window.__shots.photos.size === 1);
  assert.deepEqual(await short.transfers(), ['service_upload', 'garmin_upload', 'attach_garmin_photo']);
  assert.ok(await short.button('End workout').isVisible());
  assert.equal(await short.page.getByRole('link', { name: 'Garmin photo attached' }).count(), 0);
  await short.close();

  // An individual Garmin action must be excluded from a later group action,
  // even when the FIT and photo have already finished.
  const enabled = { mode: 'auto', imageNoticeSeen: true, autoImage: true };
  const refreshed = await open(enabled, { duration: 60, hold: 'Garmin' });
  await refreshed.s.click('[data-act=short-up]');
  await refreshed.button('Preview').waitFor();
  await refreshed.button('Done').click();
  await refreshed.page.evaluate(() => { location.hash = '#/history'; });
  await refreshed.button('Image').waitFor();
  await refreshed.page.evaluate(async () => {
    const { applyAppState, loadLibrary } = await import('/js/app.js');
    const app = await window.__TAURI__.core.invoke('app_state');
    app.profile.settings.ftp = 333;
    applyAppState(app);
    await loadLibrary();
    window.__shots.release();
  });
  await checkHistoryPhoto(refreshed.page);
  assert.equal((await refreshed.profile()).settings.ftp, 333);
  assert.deepEqual(await refreshed.transfers(), ['garmin_upload', 'service_upload', 'attach_garmin_photo']);
  await refreshed.close();

  const delayed = await open(enabled, { duration: 60 });
  await delayed.page.evaluate(() => { window.__shots.garminPending = true; });
  await delayed.s.click('[data-act=short-up]');
  await delayed.button('Preview').waitFor();
  await delayed.button('Check activity again').click();
  const attached = delayed.page.getByRole('link', { name: 'Garmin photo attached' });
  await attached.waitFor();
  assert.equal(await attached.locator('svg').count(), 2);
  assert.equal(await attached.getAttribute('data-url'), 'https://connect.garmin.com/modern/activity/18273645');
  assert.ok(await delayed.page.locator('#garmin-state a').evaluate(el => el.matches(':focus')));
  assert.deepEqual(await delayed.transfers(), ['garmin_upload', 'service_upload', 'attach_garmin_photo']);
  await delayed.close();

  const recovered = await open(enabled, { duration: 60, hold: 'Image' });
  await recovered.s.click('[data-act=short-up]');
  await recovered.page.locator('#garmin-state a').waitFor();
  await recovered.page.evaluate(() => { window.__shots.failImage = true; window.__shots.release(); });
  await recovered.s.wait('[data-act=image-retry]');
  await recovered.page.evaluate(() => { window.__shots.failImage = false; });
  await recovered.s.click('[data-act=image-retry]');
  await recovered.page.getByRole('link', { name: 'Garmin photo attached' }).waitFor();
  assert.deepEqual(await recovered.transfers(), ['garmin_upload', 'service_upload', 'attach_garmin_photo']);
  await recovered.close();

  const individual = await open(enabled, { duration: 60 });
  await individual.s.click('[data-act=garmin-up]');
  await individual.s.click('[data-act=svc-up]');
  assert.equal(await individual.page.locator('#modal-live').textContent(), 'All automatic uploads started.');
  await individual.close();

  const manual = await open(enabled, { duration: 60 });
  await manual.s.click('[data-act=garmin-up]');
  await manual.page.getByRole('link', { name: 'Garmin photo attached' }).waitFor();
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

  const disabled = await open({ mode: 'auto', autoImage: false }, { duration: 60 });
  assert.doesNotMatch(await disabled.page.locator('.short-ride').innerText(), /photo/);
  await disabled.s.click('[data-act=short-up]');
  await disabled.button('Attach photo to Garmin').waitFor();
  assert.deepEqual(await disabled.transfers(), ['garmin_upload', 'service_upload']);
  await disabled.close();

  // Dismiss the short-ride question, then explicitly send the saved FIT.
  const source = await open({ mode: 'auto' }, { duration: 60 });
  await source.button('Preview').waitFor();
  await source.button('Done').click();
  assert.deepEqual(await source.transfers(), []);
  const images = await source.page.evaluate(() => [...window.__shots.images]);
  const { history } = await source.profile();
  await source.close();

  const existing = await open({ mode: 'manual' }, { images, history }, '#/history');
  await existing.s.click('[data-act=h-garmin]');
  await checkHistoryPhoto(existing.page);
  assert.equal(await existing.page.getByRole('dialog').count(), 0);
  assert.deepEqual(await existing.transfers(), ['garmin_upload', 'attach_garmin_photo']);
  await existing.close();

  for (const action of ['disabled', 'missing', 'off', 'browser']) {
    const settings = { mode: action === 'off' ? 'off' : 'manual' };
    if (action === 'disabled') settings.autoImage = false;
    const view = await open(settings, { images: action === 'missing' ? [] : images, history, signedOut: action === 'browser' }, '#/history');
    await view.s.click('[data-act=h-garmin]');
    if (action !== 'browser') await view.page.getByRole('link', { name: 'Garmin ✓' }).waitFor();
    await view.s.tick(400);
    assert.deepEqual(await view.transfers(), [action === 'browser' ? 'garmin_import' : 'garmin_upload']);
    assert.equal(await view.button('Keep enabled').count(), 0);
    if (action === 'disabled') {
      await view.button('Attach photo to Garmin').click();
      await checkHistoryPhoto(view.page);
    }
    await view.close();
  }

  const other = rider();
  other.id = 'p_abc';
  other.name = 'Second rider';
  other.settings.garmin = { mode: 'manual', autoImage: false, imageNoticeSeen: true };
  const shared = await open(enabled, { duration: 60, hold: 'Image', otherProfiles: [other] });
  await shared.s.click('[data-act=short-up]');
  await shared.page.locator('#garmin-state a').waitFor();
  await shared.button('Done').click();
  await shared.s.click('#btn-profile');
  await shared.s.click('[data-id=p_abc] [data-act=switch]');
  await shared.s.click('#btn-settings');
  await shared.s.click('[data-tab=sync]');
  assert.equal(await shared.page.locator('[name=autoImage]').isChecked(), false);
  await shared.page.evaluate(() => window.__shots.release());
  await shared.page.waitForFunction(() => window.__shots.images.size === 1);
  assert.deepEqual(await shared.transfers(), ['garmin_upload', 'service_upload']);
  await shared.close();

  const later = await open({ ...enabled, mode: 'manual' }, { duration: 60, hold: 'Image' });
  await later.button('Done').click();
  await later.page.evaluate(() => { location.hash = '#/history'; });
  await later.s.click('[data-act=h-garmin]');
  await later.page.getByRole('link', { name: 'Garmin ✓' }).waitFor();
  await later.page.evaluate(() => window.__shots.release());
  await checkHistoryPhoto(later.page);
  assert.deepEqual(await later.transfers(), ['garmin_upload', 'attach_garmin_photo']);
  await later.close();

  // Re-enabling the preference must not revive an earlier, cancelled request.
  const withdrawn = await open(enabled, { duration: 60, hold: 'Image' });
  await withdrawn.s.click('[data-act=short-up]');
  await withdrawn.page.locator('#garmin-state a').waitFor();
  await withdrawn.button('Done').click();
  await withdrawn.s.click('#btn-settings');
  await withdrawn.s.click('[data-tab=sync]');
  await withdrawn.s.click('[name=autoImage]');
  await withdrawn.s.click('[name=autoImage]');
  await withdrawn.button('Done').click();
  await withdrawn.page.evaluate(() => { location.hash = '#/history'; window.__shots.release(); });
  await withdrawn.button('Image').waitFor();
  await withdrawn.s.tick(400);
  assert.deepEqual(await withdrawn.transfers(), ['garmin_upload', 'service_upload']);
  await withdrawn.close();

  const firstManual = await open({ mode: 'manual' }, { duration: 60 });
  await firstManual.s.click('[data-act=garmin-up]');
  await firstManual.page.getByRole('link', { name: 'Garmin photo attached' }).waitFor();
  assert.deepEqual(await firstManual.transfers(), ['garmin_upload', 'attach_garmin_photo']);
  await firstManual.close();

  const dismissed = await open({ mode: 'auto' }, { duration: 900, hold: 'Garmin' });
  await dismissed.button('Done').click();
  await dismissed.page.evaluate(() => { location.hash = '#/history'; window.__shots.release(); });
  await checkHistoryPhoto(dismissed.page);
  assert.deepEqual(await dismissed.transfers(), ['garmin_upload', 'service_upload', 'attach_garmin_photo']);
  await dismissed.close();

  const imported = await open({ autoOpen: true }, { duration: 60, signedOut: true });
  assert.equal(await imported.button('Keep enabled').count(), 0);
  await imported.s.click('[data-act=garmin]');
  assert.doesNotMatch(await imported.page.locator('.short-ride').innerText(), /Garmin/);
  await imported.s.click('[data-act=short-up]');
  assert.deepEqual(await imported.transfers(), ['garmin_import', 'service_upload']);
  await imported.close();
} finally {
  await browser.close();
  server.close();
}
