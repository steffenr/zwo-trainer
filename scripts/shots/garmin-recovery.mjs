// Exercise recovery via the real completion dialog and history. No network outside the test server.
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-recovery.mjs').chromium.launch();
try {
  const { page, context, errors } = await newShotPage(browser, {
    fixture: loadFixture(), theme: 'dark', viewport: [900, 640],
    tweakRider(p) { p.history = []; Object.assign(p.settings.garmin, { autoImage: false, imageNoticeSeen: true }); },
  });
  const s = helpers(page, server.base, 'dark');
  const button = name => page.getByRole('button', { name, exact: true }).last();
  page.setDefaultTimeout(4000);
  await s.open('', { speed: 40 });
  await page.evaluate(() => {
    const shots = window.__shots;
    shots.garminPending = true;
    shots.holdPhoto = new Promise(resolve => { shots.releasePhoto = resolve; });
  });
  await button('Details').click();
  await button('Start workout').click();
  await button('Start').click();
  await s.tick(2000);
  await button('End workout').click();
  await button('Save as done').click();
  await s.click('[data-act=short-up]');
  const checkContrast = async el => {
    const ratio = await el.evaluate(button => {
      const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).map(Number).reduce((sum, n, i) => {
        const c = n / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
      let background = button;
      while (getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') background = background.parentElement;
      const fg = luminance(getComputedStyle(button).color), bg = luminance(getComputedStyle(background).backgroundColor);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
    assert.ok(ratio >= 4.5, 'Insufficient contrast: ' + ratio);
  };
  await checkContrast(button('Check activity again'));
  await button('Check activity again').press('Enter');
  await button('Preview').press('Enter');
  await checkContrast(button('Attach photo to Garmin'));
  await button('Back').press('Enter');
  await button('Attach photo to Garmin').press('Enter');
  await button('Start next now').click();
  await s.wait('#ready');
  await button('Start').click();
  await s.tick(500);
  await page.evaluate(() => {
    window.__shots.lostPhoto = true;
    window.__shots.releasePhoto();
  });
  await s.tick(1000);
  assert.equal(await page.locator('#modal').isVisible(), false);
  assert.equal(await page.getByText('Photo unconfirmed. Check Garmin').count(), 0);
  assert.ok(await button('End workout').isVisible());
  const { images, photos, history, uploads } = await page.evaluate(async () => ({
    images: [...window.__shots.images], photos: [...window.__shots.photos],
    history: (await window.__TAURI__.core.invoke('app_state')).profile.history,
    uploads: window.__shots.calls.filter(x => ['garmin_upload', 'attach_garmin_photo'].includes(x)),
  }));
  assert.deepEqual(uploads, ['garmin_upload', 'attach_garmin_photo']);
  assert.equal(photos[0][1].status, 'unknown');
  assert.deepEqual(errors, []);
  await context.close();

  // Restart with the saved PNG, FIT result and interrupted job. A readback alone cannot authorize a send.
  const resumed = await newShotPage(browser, {
    fixture: { ...loadFixture(), images, photos }, theme: 'dark', viewport: [900, 640],
    tweakRider(p) { p.history = history; },
  });
  const view = resumed.page;
  view.setDefaultTimeout(4000);
  await helpers(view, server.base, 'dark').open('#/history');
  const unknown = view.getByRole('link', { name: 'Photo unconfirmed. Check Garmin' });
  assert.equal(await unknown.getAttribute('data-url'), 'https://connect.garmin.com/modern/activity/18273645');
  const check = view.getByRole('button', { name: 'Check photos' });
  const retry = view.getByRole('button', { name: 'Retry photo' });
  assert.equal(await retry.count(), 0);
  await check.press('Enter');
  const absent = view.getByRole('checkbox', { name: 'I checked Garmin and the photo is missing' });
  await absent.waitFor();
  assert.ok((await view.locator('.hrow').nth(1).boundingBox()).height <= 320, 'recovery should fit in half the minimum window');
  assert.ok(await retry.isDisabled());
  await absent.press('Space');
  await view.getByRole('button', { name: 'Image', exact: true }).press('Enter');
  await view.getByRole('button', { name: 'Back' }).press('Enter');
  await view.locator('.image-panel').waitFor({ state: 'detached' });
  assert.ok(await absent.isChecked());
  assert.ok(await retry.isEnabled());
  await retry.press('Enter');
  await view.getByRole('link', { name: 'Garmin photo attached' }).waitFor();
  assert.deepEqual(await view.evaluate(() => window.__shots.calls.filter(x => /garmin_photo|garmin_upload/.test(x))),
    ['check_garmin_photo', 'retry_garmin_photo']);
  assert.deepEqual(await view.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile.history), history);
  assert.deepEqual(resumed.errors, []);
  await resumed.context.close();

  // A new view joins a still-running job. The native notification refreshes just this row.
  const [rideId, previous] = photos[0];
  const interrupted = await newShotPage(browser, {
    fixture: { ...loadFixture(), images, photos: [[rideId, { ...previous, blocked: true }]] }, theme: 'dark', viewport: [900, 640],
    tweakRider(p) {
      p.history = structuredClone(history);
      p.history[0].garmin.verification = { status: 'unresolved' };
    },
  });
  const blocked = interrupted.page;
  blocked.setDefaultTimeout(4000);
  await helpers(blocked, server.base, 'dark').open('#/history');
  await blocked.getByRole('link', { name: 'Photo unconfirmed. Check Garmin' }).waitFor();
  assert.equal(await blocked.locator('[data-act=photo-check], [data-act=photo-retry], [data-act=garmin-photo]').count(), 0);
  assert.deepEqual(interrupted.errors, []);
  await interrupted.context.close();

  const waiting = await newShotPage(browser, {
    fixture: { ...loadFixture(), images, photos: [[rideId, { status: 'sending' }]] }, theme: 'light', viewport: [900, 640],
    tweakRider(p) { p.history = history; },
  });
  const late = waiting.page;
  late.setDefaultTimeout(4000);
  await helpers(late, server.base, 'light').open('#/history');
  await late.getByText('Attaching photo…').waitFor();
  await late.evaluate(async ({ rideId, previous }) => {
    const { profile } = await window.__TAURI__.core.invoke('app_state');
    window.__shots.photos.set(rideId, { ...previous, status: 'failed' });
    window.__shots.emit('garmin-photo-changed', { riderId: profile.id, rideId });
  }, { rideId, previous });
  await late.getByText('Could not attach the Garmin photo').waitFor();
  await late.getByRole('button', { name: 'Retry photo' }).press('Enter');
  await late.getByRole('link', { name: 'Garmin photo attached' }).waitFor();
  assert.deepEqual(await late.evaluate(() => window.__shots.calls.filter(x => /garmin_photo|garmin_upload/.test(x))), ['retry_garmin_photo']);
  assert.deepEqual(waiting.errors, []);
  await waiting.context.close();
} finally {
  await browser.close();
  server.close();
}
