// Home: a plan the MCP server's create_plan wrote (scan field source: 'ai') shows an
// AI-generated badge, and the plan filter offers AI-generated next to Self-created.
// SHOTS_OUT=<folder> also saves a screenshot of the plan list.
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const { chromium } = loadPlaywright('scripts/shots/home-ai.mjs');
const server = await startServer();
const browser = await chromium.launch();
const out = process.env.SHOTS_OUT;

async function scenario(name, theme, check) {
  const fixture = loadFixture();
  const plans = fixture.library.plans.filter((p) => p.kind === 'plan');
  assert.ok(plans.length >= 2, 'the fixture has two plans to tell apart');
  const ai = plans[plans.length - 1];
  ai.source = 'ai';
  const { page, context, errors } = await newShotPage(browser, { fixture, theme });
  page.setDefaultTimeout(4000);
  const s = helpers(page, server.base, theme);
  try {
    await s.open();
    await check({ page, ai, total: plans.length });
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n${e.message}`);
    process.exitCode = 1;
  } finally { await context.close(); }
}

const cards = (page) => page.locator('#plan-grid .plan-card');

try {
  await scenario('Only the AI plan carries the AI-generated badge', 'light', async ({ page, ai }) => {
    const badged = cards(page).filter({ hasText: 'AI-generated' });
    assert.equal(await badged.count(), 1);
    assert.match(await badged.locator('h3').textContent(), new RegExp(ai.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    if (out) await page.locator('#plan-grid').screenshot({ path: path.join(out, 'home-ai-light.png') });
  });

  await scenario('The filter shows AI-generated plans and back to all', 'dark', async ({ page, ai, total }) => {
    const filter = page.locator('#plan-filter');
    assert.deepEqual(await filter.locator('option').evaluateAll((o) => o.map((x) => x.value)), ['', 'own', 'ai']);
    await filter.selectOption('ai');
    assert.equal(await cards(page).count(), 1);
    assert.match(await cards(page).first().locator('h3').textContent(), new RegExp(ai.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await filter.selectOption('own');
    assert.equal(await cards(page).count(), 0, 'an AI plan is not self-created');
    await filter.selectOption('');
    assert.ok((await cards(page).count()) >= total);
    if (out) await page.locator('#plan-grid').screenshot({ path: path.join(out, 'home-ai-dark.png') });
  });
} finally {
  await browser.close();
  server.close();
}
