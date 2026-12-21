// Real UI, simulated rides and synthetic Tauri responses. Never contact Garmin.
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-auto.mjs').chromium.launch();

async function open(garmin, fixture = {}, hash = '') {
  const { page, context, errors } = await newShotPage(browser, {
    fixture: { ...loadFixture(), ...fixture }, theme: 'dark', viewport: [900, 640],
    tweakRider(p) { p.history = fixture.history || []; p.settings.garmin = garmin; },
  });
  const s = helpers(page, server.base, 'dark');
  const button = name => page.getByRole('button', { name, exact: true }).last();
  const profile = () => page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  const transfers = () => page.evaluate(() => window.__shots.calls.filter(x => ['garmin_upload', 'attach_garmin_photo', 'service_upload', 'garmin_import'].includes(x)));
  const close = async () => { assert.deepEqual(errors, []); await context.close(); };
  page.setDefaultTimeout(4000);
  await s.open(hash, { speed: 40 });
  return { page, s, button, profile, transfers, close };
}

try {
  const { page, s, button, profile, transfers, close } = await open({}, { signedOut: true });
  await s.click('#btn-settings');
  await s.click('[data-tab=sync]');
  await s.click('[data-act=garmin-on]');
  const check = page.getByRole('checkbox', { name: 'Attach workout image automatically' });
  assert.ok(await check.isChecked());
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
} finally {
  await browser.close();
  server.close();
}
