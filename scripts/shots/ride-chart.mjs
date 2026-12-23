// Ride chart: finished segments stay dimmed, also while the pointer rests on them.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const { chromium } = loadPlaywright('scripts/shots/ride-chart.mjs');
const FILE = 'base-builder-6wk/Week02_Day03_Tempo_Surges.zwo';
const server = await startServer();
const browser = await chromium.launch();

try {
  for (const theme of ['light', 'dark']) {
    const { page, context, errors } = await newShotPage(browser, { fixture: loadFixture(), theme,
      tweakRider(p) { p.nextWorkout = { file: FILE, at: '2026-10-19T11:00:00Z' }; },
    });
    page.setDefaultTimeout(4000);
    const s = helpers(page, server.base, theme);
    const segs = page.locator('#ride .diagram-svg .seg');
    /** Settled opacity: CSS transitions don't follow the fake clock, so finish a running one first. */
    const opacity = (i) => segs.nth(i).evaluate((g) => {
      g.getAnimations().forEach((a) => a.finish());
      return +getComputedStyle(g).opacity;
    });
    const hover = async (i) => {
      const b = await segs.nth(i).boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height - 12);
      await s.tick(300);
      assert.equal(await segs.nth(i).evaluate((g) => g.matches(':hover')), true, `pointer is on segment ${i}`);
    };
    try {
      await s.open();
      await page.locator('.queued').getByRole('button', { name: 'Start workout' }).click();
      await s.tick(300);
      const dimmed = await page.evaluate(() => +getComputedStyle(document.documentElement).getPropertyValue('--seg-done'));
      // jump to the third segment: the first two are finished
      await hover(2);
      await page.mouse.down();
      await page.mouse.up();
      await page.locator('#dg-tip [data-act="goto"]').click();
      await s.tick(600);
      await page.mouse.move(2, 2);
      await s.tick(300);
      assert.deepEqual([await opacity(0), await opacity(1), await opacity(2), await opacity(3)], [dimmed, dimmed, 1, 1]);
      await hover(0);
      assert.equal(await opacity(0), dimmed, 'a finished segment stays dimmed under the pointer');
      await hover(2);
      assert.equal(await opacity(2), 1, 'the current segment stays bright under the pointer');
      await hover(3);
      assert.equal(await opacity(3), 0.8, 'an upcoming segment reacts to the pointer');
      assert.deepEqual(errors, []);
      console.log(`ok    finished segments stay dimmed (${theme})`);
    } catch (e) {
      console.error(`FAIL  finished segments stay dimmed (${theme})\n${e.message}`);
      process.exitCode = 1;
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  server.close();
}
