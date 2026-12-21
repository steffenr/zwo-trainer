// Real summary and history with synthetic Tauri results. No credentials or external requests.
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-activity.mjs').chromium.launch();
try {
  const id = '57827208-10e6-412e-a95e-2c036b608ea0';
  const malformed = [
    { rideId: undefined }, { rideId: 'invalid' }, { accountId: 0 }, { accountId: '99' },
    { accountId: Number.MAX_SAFE_INTEGER + 1 }, { activityId: -1 }, { basis: 'approximate' },
  ];
  const { page, context, errors } = await newShotPage(browser, {
    fixture: loadFixture(), theme: 'dark', viewport: [1400, 900],
    tweakRider(p) {
      const [legacy] = p.history;
      p.history = [legacy, ...malformed.map((fields, i) => {
        const association = { rideId: id.slice(0, -1) + i, accountId: 99, activityId: 21, basis: 'direct', ...fields };
        const verification = { status: 'verified', association };
        return { ...legacy, rideId: association.rideId, garmin: { url: 'https://connect.garmin.com/modern/activity/21', verification } };
      })];
    },
  });
  const s = helpers(page, server.base, 'dark');
  page.setDefaultTimeout(4000);
  await s.open('#/history');
  assert.equal(await page.getByText('Garmin activity unverified').count(), malformed.length);
  assert.equal(await page.getByRole('button', { name: 'Check activity again' }).count(), malformed.length);
  await s.click('[data-act=h-garmin]');
  // A recording predating ride IDs must be saved with one before Rust resolves its upload.
  const [saved] = await page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile.history);
  assert.match(saved.rideId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(saved.garmin.verification.association.rideId, saved.rideId);
  const row = page.locator('.hrow').nth(1);
  assert.match(await row.innerText(), /Garmin ✓/);
  assert.match(await row.innerText(), /Garmin activity verified/);
  assert.equal(await row.getByRole('button', { name: 'Check activity again' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();

  const finish = async (hold) => {
    const summary = await newShotPage(browser, {
      fixture: loadFixture(), theme: 'light', viewport: [1920, 1080],
      tweakRider(p) { p.history = []; },
    });
    const ride = helpers(summary.page, server.base, 'light');
    const button = name => summary.page.getByRole('button', { name, exact: true }).last();
    summary.page.setDefaultTimeout(4000);
    await ride.open('', { speed: 40 });
    await summary.page.evaluate((hold) => {
      const shots = window.__shots;
      shots.garminPending = true;
      if (hold) shots.holdGarmin = new Promise((resolve) => { shots.releaseGarmin = resolve; });
    }, hold);
    await button('Details').click();
    await button('Start workout').click();
    await button('Start').click();
    await ride.tick(2000);
    await button('End workout').click();
    await button('Save as done').click();
    await ride.click('[data-act=short-up]');
    return { summary, button };
  };

  const delayed = await finish(true);
  await delayed.button('Done').click();
  const latePage = delayed.summary.page;
  await latePage.evaluate(() => { location.hash = '#/history'; });
  const lateRow = latePage.locator('.hrow').nth(1);
  const upload = lateRow.locator('[data-act=h-garmin]');
  assert.ok(await upload.isDisabled());
  await lateRow.locator('[data-act=h-fit]').focus();
  await latePage.evaluate(() => window.__shots.releaseGarmin());
  await lateRow.getByRole('button', { name: 'Check activity again' }).waitFor();
  assert.match(await lateRow.innerText(), /Waiting for Garmin activity/);
  assert.equal(await upload.count(), 0);
  assert.ok(await lateRow.locator('[data-act=h-fit]').evaluate(el => el.matches(':focus')));
  assert.equal(await latePage.evaluate(() => window.__shots.calls.filter(x => x === 'garmin_upload').length), 1);
  assert.deepEqual(delayed.summary.errors, []);
  await delayed.summary.context.close();

  // A recheck started in the summary can finish after the rider moves to History.
  const recheck = await finish(false);
  const checking = recheck.summary.page;
  await checking.evaluate(() => {
    const shots = window.__shots;
    shots.holdCheck = new Promise(resolve => { shots.releaseCheck = resolve; });
  });
  await recheck.button('Check activity again').press('Enter');
  await recheck.button('Done').click();
  await checking.evaluate(() => { location.hash = '#/history'; });
  const checkingRow = checking.locator('.hrow').nth(1);
  const image = checkingRow.getByRole('button', { name: 'Image', exact: true });
  await image.focus();
  assert.match(await checkingRow.innerText(), /Waiting for Garmin activity/);
  await checking.evaluate(() => window.__shots.releaseCheck());
  await checkingRow.getByRole('button', { name: 'Attach photo to Garmin' }).waitFor();
  assert.match(await checkingRow.innerText(), /Garmin activity verified/);
  assert.doesNotMatch(await checkingRow.innerText(), /Waiting for Garmin activity|Check activity again/);
  assert.ok(await image.evaluate(el => el.matches(':focus')));
  assert.deepEqual(recheck.summary.errors, []);
  await recheck.summary.context.close();

  const { summary, button } = await finish(false);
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
