// library-changed (watch.rs): the UI rescans and redraws in place, keeps the builder's screen, and
// waits for the ride screen to close before rescanning.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const { chromium } = loadPlaywright('scripts/shots/library-watch.mjs');
const server = await startServer();
const browser = await chromium.launch();

async function scenario(name, check) {
  const { page, context, errors } = await newShotPage(browser, { fixture: loadFixture(), theme: 'light' });
  page.setDefaultTimeout(4000);
  const s = helpers(page, server.base, 'light');
  const scans = () => page.evaluate(() => window.__shots.calls.filter((c) => c === 'scan_library').length);
  const changed = async () => { await s.emit('library-changed', null); await s.tick(300); };
  try {
    await check({ page, s, scans, changed });
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n${e.message}`);
    process.exitCode = 1;
  } finally { await context.close(); }
}

try {
  await scenario('A change rescans and redraws the current view', async ({ page, s, scans, changed }) => {
    await s.open('#/', { mode: 'workouts' });
    const before = await scans();
    const view = await page.locator('#view > *').first().elementHandle();
    await changed();
    assert.equal(await scans(), before + 1);
    assert.equal(await view.evaluate((el) => el.isConnected), false, 'the view was redrawn');
  });

  await scenario('The builder keeps its screen while the library rescans', async ({ page, s, scans, changed }) => {
    await s.open('#/builder');
    await s.tick(600);
    const host = await page.locator('#view > section').elementHandle();
    const before = await scans();
    await changed();
    assert.equal(await scans(), before + 1);
    assert.equal(await host.evaluate((el) => el.isConnected), true, 'the builder was not redrawn');
  });

  await scenario('During a ride nothing rescans until the ride screen closes', async ({ page, s, scans, changed }) => {
    await s.open();
    await page.evaluate(() => document.body.classList.add('riding'));
    const before = await scans();
    await changed();
    assert.equal(await scans(), before, 'no rescan while riding');
    await page.evaluate(async () => {
      document.body.classList.remove('riding');
      (await import(new URL('js/app.js', location.href))).route();
    });
    await s.tick(300);
    assert.equal(await scans(), before + 1, 'caught up when the ride screen closed');
  });
} finally {
  await browser.close();
  server.close();
}
