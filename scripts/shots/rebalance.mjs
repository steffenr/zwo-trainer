// Plan page: ⋯ → Rebalance plan… shows the changed weeks, saves exactly those moves and redraws the plan.
// SHOTS_OUT=<folder> also saves screenshots of the dialog.
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const { chromium } = loadPlaywright('scripts/shots/rebalance.mjs');
const server = await startServer();
const browser = await chromium.launch();
const out = process.env.SHOTS_OUT;
const ID = 'climb-prep-4wk';

async function scenario(name, { theme = 'light', language = 'en', viewport, found = true, tweak }, check) {
  const fixture = loadFixture();
  const week = fixture.library.plans.find((p) => p.id === ID).workouts.filter((w) => w.week === 1);
  const days = [1, 4, 3, 2];   // the second and fourth workouts trade places
  const workouts = week.map((w, i) => ({ file: w.file, title: w.title, duration: w.duration, tss: w.tss, from: w.day, day: days[i] })).sort((a, b) => a.day - b.day);
  const moves = workouts.filter((w) => w.from !== w.day).map(({ file, day }) => ({ file, week: 1, day }));
  const { page, context, errors } = await newShotPage(browser, { fixture, theme, viewport,
    tweakRider: (p) => { p.settings.language = language; p.plans = {}; p.activePlan = null; tweak?.(p, fixture); } });
  page.setDefaultTimeout(4000);
  const s = helpers(page, server.base, theme);
  try {
    await s.open(`#/plan/${ID}`);
    if (found) await page.evaluate((r) => { window.__shots.rebalance = r; }, { moves, weeks: [{ week: 1, workouts }] });
    await check({ page, s, moves, choose: async () => { await s.click('.plan-actions [data-act="menu"]'); await s.click('[data-act="rebalance-plan"]:visible'); } });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
    console.log(`ok    ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n${e.stack}`);
    process.exitCode = 1;
  } finally { await context.close(); }
}
const saved = (page) => page.evaluate(() => window.__shots.rebalanced ?? null);
const firstWeek = (page) => page.locator('.week').first().locator('.wrow').evaluateAll((rows) => rows.map((r) => r.dataset.file));

try {
  await scenario('Confirming saves the shown moves and redraws the plan', {}, async ({ page, s, moves, choose }) => {
    const before = await firstWeek(page);
    await choose();
    assert.equal(await page.locator('#modal h2').innerText(), 'Rebalance plan?');
    assert.equal(await page.locator('#modal li').count(), 4);
    assert.equal(await page.locator('#modal li.moved').count(), 2);
    await s.click('#modal [data-act="rebalance-ok"]');
    assert.deepEqual(await saved(page), { id: ID, moves });
    assert.notDeepEqual(await firstWeek(page), before);
    assert.match(await page.locator('#toast').innerText(), /rebalanced/);
  });
  await scenario('Cancel and Escape save nothing', {}, async ({ page, s, choose }) => {
    await choose();
    await s.click('#modal [data-act="close"]');
    await choose();
    await s.key('Escape');
    assert.equal(await page.locator('#modal').evaluate((m) => m.open), false);
    assert.equal(await saved(page), null);
  });
  await scenario('A balanced plan only says so', { found: false }, async ({ page, choose }) => {
    await choose();
    assert.equal(await page.locator('#modal').evaluate((m) => m.open), false);
    assert.match(await page.locator('#toast').innerText(), /Nothing to rebalance/);
  });
  await scenario('A failed save shows why', {}, async ({ page, s, choose }) => {
    await page.evaluate(() => { window.__shots.saveError = 'P/x.zwo was just completed'; });
    await choose();
    await s.click('#modal [data-act="rebalance-ok"]');
    assert.match(await page.locator('#toast').innerText(), /just completed/);
  });
  await scenario('A finished plan has no rebalance entry', {
    tweak: (p, { library }) => { p.plans = { [ID]: { startedAt: '2026-01-01T00:00:00Z', entries: Object.fromEntries(library.plans.find((x) => x.id === ID).workouts.map((w) => [w.file, { status: 'done' }])) } }; },
  }, async ({ page, s }) => {
    await s.click('.plan-actions [data-act="menu"]');
    assert.equal(await page.locator('[data-act="reset-plan"]:visible').count(), 1);
    assert.equal(await page.locator('[data-act="rebalance-plan"]').count(), 0);
  });
  for (const [language, theme] of [['en', 'dark'], ['de', 'light'], ['fr', 'dark']]) {
    await scenario(`The dialog fits a small window (${language}, ${theme})`, { language, theme, viewport: [900, 640] }, async ({ page, choose }) => {
      await choose();
      const fits = await page.locator('#modal').evaluate((m) => [m, m.querySelector('.rb-weeks')].every((el) => el.scrollWidth <= el.clientWidth));
      assert.ok(fits, 'nothing is cut off sideways');
      if (out) await page.screenshot({ path: path.join(out, `rebalance-${language}-${theme}.png`) });
    });
  }
} finally {
  await browser.close();
  server.close();
}
