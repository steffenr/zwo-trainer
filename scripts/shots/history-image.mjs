// Real ride completion and paged history with synthetic Tauri storage. No external services.
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/history-image.mjs').chromium.launch();

async function ride(options, check) {
  const { page, context, errors } = await newShotPage(browser, {
    fixture: loadFixture(), theme: 'dark', viewport: [1400, 900],
    tweakRider(p) { p.history = []; },
  });
  const s = helpers(page, server.base, 'dark');
  const button = name => page.getByRole('button', { name, exact: true }).last();
  page.setDefaultTimeout(4000);
  try {
    await s.open('', { speed: 40 });
    await page.evaluate(opts => {
      const shots = Object.assign(window.__shots, opts);
      if (opts.holdImage) shots.holdImage = new Promise(resolve => { shots.releaseImage = resolve; });
    }, options);
    await button('Details').click();
    await button('Start workout').click();
    await button('Start').click();
    await s.tick(2000);
    await button('End workout').click();
    await button('Save as done').click();
    await s.wait('.summary .stats');
    await check({ page, s, button });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  } finally { await context.close(); }
}

try {
  await ride({}, async ({ page, button, s }) => {
    const thumb = page.getByRole('button').filter({ has: page.locator('img') });
    const original = await page.locator('.summary img').getAttribute('src');
    await page.context().setOffline(true);
    await thumb.click();
    assert.equal(await page.getByRole('dialog').getByRole('img').getAttribute('src'), original);
    await s.key('Escape');
    assert.ok(await thumb.evaluate(el => el.matches(':focus')));
    assert.ok(await page.locator('[data-act=short-up]').isVisible());
    await page.evaluate(() => {
      window.__shots.holdGarmin = new Promise(resolve => { window.releaseUpload = resolve; });
    });
    await page.locator('[data-act=short-up]').click();
    await button('Preview').press('Enter');
    await button('Back').waitFor();
    await page.evaluate(() => window.releaseUpload());
    await button('Back').press('Enter');
    assert.ok(await button('Preview').evaluate(el => el.matches(':focus')));
    await page.locator('#garmin-state a').waitFor();
    assert.equal(await page.locator('[data-act=short-up]').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.__shots.calls.filter(c => c.endsWith('_upload')).sort()), ['garmin_upload', 'service_upload']);
    await button('Start next now').waitFor();
    await button('Done').click();
    assert.equal(await page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile.history.length), 1);
  });
  await ride({ cancelExport: true }, async ({ page, button, s }) => {
    const original = await page.locator('.summary img').getAttribute('src');
    await page.context().setOffline(true);
    const save = button('Save PNG');
    await save.press('Enter');
    assert.ok(await save.evaluate(el => el.matches(':focus')));
    assert.equal(await page.evaluate(() => window.__shots.exported), undefined);
    assert.equal(await page.getByText('PNG saved.').count(), 0);
    await page.evaluate(() => { window.__shots.cancelExport = false; window.__shots.failExport = true; });
    await save.click();
    await page.getByText('Could not save the PNG. Try another folder.').waitFor();
    await page.evaluate(() => { window.__shots.failExport = false; window.__shots.exportExists = true; });
    await save.press('Enter');
    await page.getByText('File already exists. Choose a new name.').waitFor();
    await page.evaluate(() => { window.__shots.exportExists = false; });
    await save.press('Enter');
    await page.getByText('PNG saved.').waitFor();
    assert.equal(await page.evaluate(() => window.__shots.exported), original.split(',')[1]);
    await button('Preview').press('Enter');
    await save.press('Enter');
    await page.getByRole('dialog').getByText('PNG saved.').last().waitFor();
    await s.key('Escape');
    await button('Done').click();
    await page.evaluate(() => { location.hash = '#/history'; });
    await button('Image').press('Enter');
    await save.press('Enter');
    await page.getByText('PNG saved.').waitFor();
    assert.equal(await page.evaluate(() => window.__shots.exported), original.split(',')[1]);
    assert.equal(await page.evaluate(() => window.__shots.calls.filter(c => c.endsWith('_upload')).length), 0);
  });
  await ride({}, async ({ page, button, s }) => {
    const original = await page.locator('.summary img').getAttribute('src');
    await button('Done').click();
    await page.evaluate(() => { location.hash = '#/history'; });
    await button('Image').press('Enter');
    await button('Save PNG').waitFor();
    await page.evaluate(() => window.__shots.images.clear());
    await button('Save PNG').click();
    await page.getByText('Image missing or damaged. Save again to copy the open image.').waitFor();
    await button('Save PNG').press('Enter');
    await page.getByText('PNG saved.').waitFor();
    assert.equal(await page.evaluate(() => window.__shots.exported), original.split(',')[1]);
    await s.key('Escape');
    assert.equal(await button('Image').count(), 0);
    assert.ok(await page.locator('#h-list').getByText('Image missing or damaged.').evaluate(el => el.matches(':focus')));
    assert.ok(await button('FIT').isVisible());
  });
  await ride({}, async ({ page, button, s }) => {
    await button('Preview').waitFor();
    await button('Done').click();
    await page.evaluate(() => {
      window.__shots.holdService = new Promise(resolve => { window.releaseService = resolve; });
      location.hash = '#/history';
    });
    await s.click('#h-list [data-act=menu]');
    await s.click('#popover [data-act=h-svc]');
    await button('Image').press('Enter');
    await button('Back').waitFor();
    await page.evaluate(() => window.releaseService());
    await page.locator('#h-list').getByText('Intervals.icu ✓').waitFor();
    await s.key('Escape');
    assert.ok(await button('Image').evaluate(el => el.matches(':focus')));
  });
  await ride({ failImage: true }, async ({ page, button }) => {
    await button('Retry').waitFor();
    await page.locator('[data-act=short-up]').click();
    await page.evaluate(() => { window.__shots.failImage = false; });
    await button('Retry').press('Enter');
    await page.locator('.summary img').waitFor();
    const [history, uploads, stored] = await page.evaluate(async () => [
      (await window.__TAURI__.core.invoke('app_state')).profile.history,
      window.__shots.calls.filter(c => c.endsWith('_upload')).sort(),
      window.__shots.images.size,
    ]);
    assert.equal(stored, 1);
    assert.deepEqual(uploads, ['garmin_upload', 'service_upload']);
    assert.equal(history.length, 1);
    assert.ok(history[0].fitPath);
    assert.doesNotMatch(JSON.stringify(history), /png|image|samples/i);
  });
  await ride({ holdImage: true }, async ({ page, button, s }) => {
    await page.waitForFunction(() => window.__shots.calls.includes('save_activity_image'), null, { polling: 10 });
    await button('Done').click();
    await page.evaluate(() => { location.hash = '#/history'; });
    await s.wait('[data-act=h-fit]');
    assert.doesNotMatch(await page.locator('#h-list').innerText(), /Could not create/);
    await page.evaluate(() => window.__shots.releaseImage());
    await button('Image').waitFor();
    await button('Image').press('Enter');
    await button('Back').press('Enter');
    assert.ok(await button('Image').evaluate(el => el.matches(':focus')));
    await page.evaluate(() => window.__shots.images.clear());
    await button('Image').press('Enter');
    const error = page.locator('#h-list').getByText('Image missing or damaged.');
    await error.waitFor();
    assert.ok(await error.evaluate(el => el.matches(':focus')));
    await s.tick(100);
    assert.equal(await page.locator('#live').textContent(), 'Image missing or damaged.');
    assert.equal(await button('Image').count(), 0);
    assert.ok(await button('FIT').isVisible());
  });
  await ride({ failFit: true }, async ({ page }) => {
    const original = await page.locator('.summary img').getAttribute('src');
    const [saved, images] = await page.evaluate(async () => [
      (await window.__TAURI__.core.invoke('app_state')).profile.history[0],
      Array.from(window.__shots.images),
    ]);
    assert.equal(saved.fitPath, null);
    // Restart into another language and theme. The ride is now on page two.
    const next = await newShotPage(browser, {
      fixture: { ...loadFixture(), images }, theme: 'light',
      tweakRider(p) {
        p.settings.language = 'fr';
        p.settings.ftp = 310;
        const [legacy] = p.history;
        p.history = [legacy, ...Array.from({ length: 49 }, (_, i) => ({
          ...legacy, rideId: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'),
        })), saved];
      },
    });
    next.page.setDefaultTimeout(4000);
    const s = helpers(next.page, server.base, 'light');
    await s.open('#/history');
    const imagesButton = next.page.locator('[data-act=h-image]');
    assert.equal(await imagesButton.count(), 0);
    await s.click('[data-act=h-more]');
    await imagesButton.waitFor();
    assert.equal(await next.page.locator('.hrow').last().locator('[data-act=h-fit]').count(), 0);
    await imagesButton.press('Enter');
    const preview = next.page.getByRole('dialog').locator('img');
    assert.equal(await preview.getAttribute('src'), original);
    await s.key('Escape');
    assert.ok(await imagesButton.evaluate(el => el.matches(':focus')));
    assert.equal(await next.page.locator('#h-list .hrow:not(.hhead)').count(), 51);
    assert.deepEqual(await next.page.evaluate(() => window.__shots.imageBatches), [49, 1]);
    // A temporary local file lock must not show a successful sync.
    await s.click('#btn-settings');
    await s.click('[data-tab="sync"]');
    await next.page.evaluate(() => { window.__shots.cleanupFailed = true; });
    await s.click('[data-act="sync-now"]');
    const syncStatus = next.page.locator('#sync-status');
    assert.match(await syncStatus.textContent(), /Impossible de supprimer/);
    assert.match(await next.page.locator('#toast').textContent(), /Impossible de supprimer/);
    await next.page.evaluate(() => { window.__shots.cleanupFailed = false; });
    await s.click('[data-act="sync-now"]');
    assert.doesNotMatch(await syncStatus.textContent(), /Impossible de supprimer/);
    assert.deepEqual(next.errors, []);
    await next.context.close();
  });
  console.log('History images passed for retry, late saves, missing files, restart and paging.');
} finally {
  server.close();
  await browser.close();
}
