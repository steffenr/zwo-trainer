// Exercise the real ride and PNG with synthetic Tauri responses. No external traffic.
import { uploadShortRide, checkContrast } from './garmin-helpers.mjs';
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/garmin-photo.mjs').chromium.launch();
try {
  const damage = () => {
    const [image] = window.__shots.images.values();
    image.png = 'A' + image.png.slice(1);
  };
  const checkReceipt = async (view, link) => {
    await view.evaluate(damage);
    await view.getByRole('button', { name: 'Image', exact: true }).press('Enter');
    await view.locator('#h-list').getByText('Image missing or damaged.').waitFor();
    assert.ok(await link.isVisible());
  };

  const { page, context, errors } = await newShotPage(browser, {
    fixture: loadFixture(), theme: 'dark', viewport: [1400, 900],
    tweakRider(p) { p.history = []; Object.assign(p.settings.garmin, { autoImage: false, imageNoticeSeen: true }); },
  });
  const s = helpers(page, server.base, 'dark');
  const button = name => page.getByRole('button', { name, exact: true }).last();
  const attach = button('Attach photo to Garmin');
  const done = page.getByRole('link', { name: 'Garmin photo attached' });
  page.setDefaultTimeout(5000);
  await s.open('', { speed: 40 });
  await page.evaluate(() => {
    const shots = window.__shots;
    shots.holdImage = new Promise(resolve => { shots.releaseImage = resolve; });
    shots.holdPhoto = new Promise(resolve => { shots.releasePhoto = resolve; });
  });
  await uploadShortRide(s, button);
  await page.locator('#garmin-state a').waitFor();
  // Canvas encoding runs on the browser's real clock. Wait until storage is
  // actually blocked before asserting that the verified FIT cannot send a photo.
  await page.waitForFunction(() => window.__shots.calls.includes('save_activity_image'), null, { polling: 10, timeout: 15000 });
  assert.equal(await attach.count(), 0);
  const placeholder = await page.locator('.summary-image').boundingBox();
  await page.evaluate(() => window.__shots.releaseImage());
  assert.deepEqual(await button('Preview').boundingBox(), placeholder);
  await button('Preview').press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Attach photo to Garmin' }).waitFor();
  await button('Back').press('Enter');
  assert.doesNotMatch(await page.getByRole('dialog').innerText(), /Garmin activity verified|Attach photo to Garmin/);
  assert.equal(await attach.locator('svg').count(), 2);
  const icon = await attach.boundingBox();
  const upload = await page.locator('#garmin-state').boundingBox();
  assert.ok(icon.x + icon.width <= upload.x && Math.abs(icon.y + icon.height / 2 - upload.y - upload.height / 2) < 1);
  await attach.press('Enter');
  await page.getByText('Attaching photo…').waitFor();
  assert.equal(await attach.count(), 0);
  assert.match(await page.getByRole('dialog').innerText(), /Uploaded ✓/);
  await page.evaluate(() => {
    const shots = window.__shots;
    shots.holdPhotoStatus = new Promise(resolve => { shots.releasePhotoStatus = resolve; });
  });
  await button('Done').click();
  await page.evaluate(() => { location.hash = '#/history'; });
  const row = page.locator('.hrow').nth(1);
  await row.getByText('Attaching photo…').waitFor();
  await page.evaluate(() => window.__shots.releasePhoto());
  await row.getByText('Attaching photo…').waitFor({ state: 'detached' });
  await page.evaluate(() => window.__shots.releasePhotoStatus());
  await s.tick(50);
  assert.doesNotMatch(await row.innerText(), /Garmin activity verified|Garmin photo attached/);
  assert.match(await row.innerText(), /Garmin ✓/);
  assert.equal(await attach.count(), 0);
  await button('Image').press('Enter');
  assert.equal(await done.getAttribute('data-url'), 'https://connect.garmin.com/modern/activity/18273645');
  await button('Back').press('Enter');
  await page.locator('.image-panel').waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.__shots.calls.filter(x => ['garmin_upload', 'attach_garmin_photo'].includes(x))),
    ['garmin_upload', 'attach_garmin_photo']);
  const { images, history } = await page.evaluate(async () => ({
    images: [...window.__shots.images], history: (await window.__TAURI__.core.invoke('app_state')).profile.history,
  }));
  const photos = await page.evaluate(() => [...window.__shots.photos]);
  await checkReceipt(page, row.getByRole('link', { name: 'Garmin ✓' }));
  assert.deepEqual(errors, []);
  await context.close();

  // A synced receipt prevents another upload without adding status links.
  const second = await newShotPage(browser, {
    fixture: { ...loadFixture(), photos }, theme: 'light', viewport: [1200, 800],
    tweakRider(p) { p.history = history; },
  });
  second.page.setDefaultTimeout(5000);
  await helpers(second.page, server.base, 'light').open('#/history');
  await second.page.getByRole('link', { name: 'Garmin ✓' }).waitFor();
  assert.doesNotMatch(await second.page.locator('#h-list').innerText(), /Garmin activity verified|Garmin photo attached/);
  assert.equal(await second.page.locator('[data-act=h-image], [data-act=garmin-photo], [data-act=h-garmin]').count(), 0);
  assert.deepEqual(await second.page.evaluate(() => window.__shots.calls.filter(x => ['garmin_upload', 'attach_garmin_photo'].includes(x))), []);
  assert.deepEqual(second.errors, []);
  await second.context.close();

  // An independent installation with a verified local recording. Preserve FIT and other service
  // outcomes when the photo response is lost, including after navigating away and returning.
  const manual = await newShotPage(browser, {
    fixture: { ...loadFixture(), images }, theme: 'light', viewport: [1200, 800],
    tweakRider(p) { p.history = history; p.settings.garmin = { mode: 'manual' }; },
  });
  const view = manual.page;
  view.setDefaultTimeout(5000);
  const historyView = helpers(view, server.base, 'light');
  await historyView.open('#/history');
  const action = view.getByRole('button', { name: 'Attach photo to Garmin' });
  await action.waitFor();
  await historyView.click('#btn-settings');
  await historyView.click('[data-tab=sync]');
  await historyView.click('[data-act=garmin-off]');
  await view.getByRole('button', { name: 'Sign out', exact: true }).click();
  await view.locator('[data-act=garmin-on]').waitFor();
  await view.getByRole('button', { name: 'Done', exact: true }).click();
  await action.waitFor({ state: 'detached' });
  await historyView.click('#btn-settings');
  await historyView.click('[data-tab=sync]');
  await historyView.click('[data-act=garmin-on]');
  await view.locator('[data-act=garmin-off]').waitFor();
  await view.getByRole('button', { name: 'Done', exact: true }).click();
  await action.waitFor();
  await view.getByRole('button', { name: 'Image', exact: true }).press('Enter');
  await view.getByRole('dialog').getByRole('button', { name: 'Attach photo to Garmin' }).waitFor();
  await view.getByRole('button', { name: 'Back' }).press('Enter');
  await view.locator('.image-panel').waitFor({ state: 'detached' });
  await view.locator('[data-act=h-image]:focus').waitFor();
  await view.evaluate(() => { window.__shots.lostPhoto = true; });
  await action.evaluate(el => { el.focus(); el.click(); el.click(); });
  const unknown = view.getByRole('link', { name: 'Photo unconfirmed. Check Garmin' });
  await unknown.waitFor();
  assert.ok(await unknown.evaluate(el => el.matches(':focus')));
  assert.equal(await action.count(), 0);
  await view.evaluate(() => { location.hash = '#/'; });
  await view.locator('#h-list').waitFor({ state: 'detached' });
  await view.evaluate(() => { location.hash = '#/history'; });
  await unknown.waitFor();
  assert.equal(await action.count(), 0);
  assert.deepEqual(await view.evaluate(() => window.__shots.calls.filter(x => ['garmin_upload', 'attach_garmin_photo'].includes(x))),
    ['attach_garmin_photo']);
  assert.deepEqual(await view.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile.history), history);
  const checkPhotos = view.getByRole('button', { name: 'Check photos' });
  await checkPhotos.press('Enter');
  const retry = view.getByRole('button', { name: 'Retry photo' });
  await retry.waitFor();
  await checkReceipt(view, unknown);
  assert.equal(await retry.count(), 0);
  await checkPhotos.press('Enter');
  await unknown.waitFor();
  assert.equal(await retry.count(), 0);
  assert.deepEqual(manual.errors, []);
  await manual.context.close();

  // A sign-out while the photo is prepared fails the request. The healthy image must stay attachable.
  const signedOut = await newShotPage(browser, {
    fixture: { ...loadFixture(), images }, theme: 'dark', viewport: [1200, 800],
    tweakRider(p) { p.history = history; },
  });
  const signedOutView = signedOut.page;
  signedOutView.setDefaultTimeout(4000);
  await helpers(signedOutView, server.base, 'dark').open('#/history');
  const attachAgain = signedOutView.getByRole('button', { name: 'Attach photo to Garmin' });
  await attachAgain.waitFor();
  await signedOutView.evaluate(() => window.__TAURI__.core.invoke('garmin_disconnect'));
  await attachAgain.click();
  await attachAgain.waitFor({ state: 'detached' });
  await signedOutView.getByText('Attaching photo…').waitFor({ state: 'detached' });
  assert.doesNotMatch(await signedOutView.locator('#h-list').innerText(), /Image missing or damaged/);
  await signedOutView.evaluate(() => window.__TAURI__.core.invoke('garmin_connect'));
  await signedOutView.evaluate(() => { location.hash = '#/'; });
  await signedOutView.locator('#h-list').waitFor({ state: 'detached' });
  await signedOutView.evaluate(() => { location.hash = '#/history'; });
  await attachAgain.waitFor();
  assert.deepEqual(signedOut.errors, []);
  await signedOut.context.close();

  for (const [theme, changeFile] of [['light', () => window.__shots.images.clear()], ['dark', damage]]) {
    const missing = await newShotPage(browser, {
      fixture: { ...loadFixture(), images }, theme, viewport: [1200, 800],
      tweakRider(p) { p.history = history; },
    });
    const imageView = missing.page;
    imageView.setDefaultTimeout(4000);
    await helpers(imageView, server.base, theme).open('#/history');
    await imageView.getByRole('button', { name: 'Image', exact: true }).click();
    await imageView.getByRole('dialog').getByRole('button', { name: 'Attach photo to Garmin' }).waitFor();
    await imageView.evaluate(changeFile);
    await imageView.getByRole('button', { name: 'Save PNG' }).click();
    await imageView.getByText('Image missing or damaged. Save again to copy the open image.').waitFor();
    assert.equal(await imageView.locator('[data-act=garmin-photo]').count(), 0);
    await imageView.getByRole('button', { name: 'Save PNG' }).press('Enter');
    await imageView.getByText('PNG saved.').waitFor();
    await checkContrast(imageView.getByText('PNG saved.'));
    assert.equal(await imageView.evaluate(() => window.__shots.exported), images[0][1].png);
    assert.deepEqual(missing.errors, []);
    await missing.context.close();
  }

  // Length checks still find a local image after its PNG signature changes.
  const damaged = await newShotPage(browser, {
    fixture: { ...loadFixture(), images }, theme: 'light', viewport: [1200, 800],
    tweakRider(p) { p.history = history; },
  });
  const damagedView = damaged.page;
  damagedView.setDefaultTimeout(4000);
  await helpers(damagedView, server.base, 'light').open('#/history');
  await damagedView.getByRole('button', { name: 'Attach photo to Garmin' }).waitFor();
  await damagedView.evaluate(damage);
  await damagedView.getByRole('button', { name: 'Attach photo to Garmin' }).click();
  await damagedView.locator('[data-photo]').getByText('Image missing or damaged.').waitFor();
  await damagedView.evaluate(() => { location.hash = '#/'; });
  await damagedView.locator('#h-list').waitFor({ state: 'detached' });
  await damagedView.evaluate(() => { location.hash = '#/history'; });
  await damagedView.locator('[data-act=h-image]').waitFor();
  assert.equal(await damagedView.locator('[data-act=garmin-photo], [data-act=photo-retry]').count(), 0);
  await damagedView.getByRole('button', { name: 'Image', exact: true }).press('Enter');
  await damagedView.locator('#h-list').getByText('Image missing or damaged.').waitFor();
  assert.equal(await damagedView.locator('[data-act=garmin-photo]').count(), 0);
  assert.ok(await damagedView.getByRole('button', { name: 'FIT' }).isVisible());
  // A later successful full read of the restored original makes attachment possible again.
  await damagedView.evaluate(() => { location.hash = '#/'; });
  await damagedView.locator('#h-list').waitFor({ state: 'detached' });
  await damagedView.evaluate(([id, image]) => {
    window.__shots.images.set(id, image);
    location.hash = '#/history';
  }, images[0]);
  const restored = damagedView.getByRole('button', { name: 'Image', exact: true });
  await restored.waitFor();
  assert.equal(await damagedView.locator('[data-act=garmin-photo]').count(), 0);
  await restored.press('Enter');
  await damagedView.getByRole('dialog').getByRole('button', { name: 'Attach photo to Garmin' }).waitFor();
  assert.deepEqual(damaged.errors, []);
  await damaged.context.close();
} finally {
  await browser.close();
  server.close();
}
