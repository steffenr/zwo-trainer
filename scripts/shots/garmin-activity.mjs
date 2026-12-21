// Real summary and history with synthetic Tauri results. No credentials or external requests.
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-activity.mjs').chromium.launch();
try {
  const { page, context, errors } = await newShotPage(browser, {
    fixture: loadFixture(), theme: 'dark', viewport: [1400, 900],
    tweakRider(p) { p.history[0].rideId = '57827208-10e6-412e-a95e-2c036b608ea0'; },
  });
  const s = helpers(page, server.base, 'dark');
  page.setDefaultTimeout(4000);
  await s.open('#/history');
  await s.click('[data-act=h-garmin]');
  const row = page.locator('.hrow').nth(1);
  assert.match(await row.innerText(), /Garmin ✓/);
  assert.match(await row.innerText(), /Garmin activity verified/);
  assert.equal(await row.getByRole('button', { name: 'Check activity again' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();

  const summary = await newShotPage(browser, {
    fixture: loadFixture(), theme: 'light', viewport: [1920, 1080],
    tweakRider(p) { p.history = []; },
  });
  const ride = helpers(summary.page, server.base, 'light');
  const button = name => summary.page.getByRole('button', { name, exact: true }).last();
  summary.page.setDefaultTimeout(4000);
  await ride.open('', { speed: 40 });
  await summary.page.evaluate(() => { window.__shots.garminPending = true; });
  await button('Details').click();
  await button('Start workout').click();
  await button('Start').click();
  await ride.tick(2000);
  await button('End workout').click();
  await button('Save as done').click();
  await ride.click('[data-act=short-up]');
  const dialog = summary.page.getByRole('dialog');
  assert.match(await dialog.innerText(), /Uploaded ✓/);
  assert.match(await dialog.innerText(), /Waiting for Garmin activity/);
  await summary.page.evaluate(() => { window.__shots.garminUnavailable = true; });
  await button('Check activity again').press('Enter');
  assert.match(await dialog.innerText(), /Garmin activity unverified/);
  assert.match(await dialog.innerText(), /Uploaded ✓/);
  await summary.page.evaluate(() => { window.__shots.garminUnavailable = false; });
  await button('Done').click();
  await summary.page.evaluate(() => { location.hash = '#/history'; });
  const check = button('Check activity again');
  await check.press('Enter');
  const first = summary.page.locator('.hrow').nth(1);
  assert.match(await first.innerText(), /Garmin activity verified/);
  assert.equal(await first.locator('.gok').first().getAttribute('data-url'), 'https://connect.garmin.com/modern/activities');
  const confirmed = first.getByRole('link', { name: 'Garmin activity verified' });
  assert.equal(await confirmed.getAttribute('data-url'), 'https://connect.garmin.com/modern/activity/18273645');
  assert.ok(await confirmed.evaluate(el => el.matches(':focus')));
  assert.deepEqual(await summary.page.evaluate(() => window.__shots.calls.filter(x => /^garmin_(?!status)/.test(x))),
    ['garmin_upload', 'garmin_check_activity', 'garmin_check_activity']);
  assert.deepEqual(summary.errors, []);
  await summary.context.close();
} finally {
  await browser.close();
  server.close();
}
