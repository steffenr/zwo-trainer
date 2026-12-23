// Settings → App → AI assistants: off by default, changes need access, the choice is kept, and
// Copy setup puts a configuration on the clipboard that starts this app with `mcp`.
// SHOTS_OUT=<folder> also saves screenshots of the group in both themes.
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const { chromium } = loadPlaywright('scripts/shots/settings-mcp.mjs');
const server = await startServer();
const browser = await chromium.launch();
const out = process.env.SHOTS_OUT;

async function scenario(name, theme, check) {
  const { page, context, errors } = await newShotPage(browser, { fixture: loadFixture(), theme });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.base });
  page.setDefaultTimeout(4000);
  const s = helpers(page, server.base, theme);
  const appTab = async () => {
    await s.click('#btn-settings');
    await s.click('#tab-app');
  };
  const box = (n) => page.locator(`#modal [name=${n}]`);
  try {
    await s.open();
    await appTab();
    await check({ page, s, box, appTab, copy: page.locator('#modal [data-act="mcp-copy"]') });
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n${e.message}`);
    process.exitCode = 1;
  } finally { await context.close(); }
}

try {
  await scenario('Off by default: changes and Copy setup wait for access', 'light', async ({ box, copy }) => {
    assert.equal(await box('mcpOn').isChecked(), false);
    assert.equal(await box('mcpWrite').isChecked(), false);
    assert.equal(await box('mcpWrite').isDisabled(), true);
    assert.equal(await box('mcpEdit').isChecked(), false);
    assert.equal(await box('mcpEdit').isDisabled(), true);
    assert.equal(await copy.isDisabled(), true);
  });

  await scenario('Turning access on and off keeps changes tied to it, across reopening', 'dark', async ({ page, s, box, copy, appTab }) => {
    await box('mcpOn').check(); await s.tick(300);
    assert.equal(await box('mcpWrite').isDisabled(), false);
    assert.equal(await copy.isDisabled(), false);
    assert.equal(await box('mcpEdit').isDisabled(), true, 'changing plans waits for changes');
    await box('mcpWrite').check(); await s.tick(300);
    await box('mcpEdit').check(); await s.tick(300);
    if (out) await page.locator('#pane-app').screenshot({ path: path.join(out, 'settings-mcp-dark.png') });
    await s.key('Escape');
    await appTab();
    assert.equal(await box('mcpOn').isChecked(), true, 'access is kept');
    assert.equal(await box('mcpWrite').isChecked(), true, 'changes are kept');
    assert.equal(await box('mcpEdit').isChecked(), true, 'changing plans is kept');
    await box('mcpWrite').uncheck(); await s.tick(300);
    assert.equal(await box('mcpEdit').isChecked(), false, 'no changes, no plan changes');
    assert.equal(await box('mcpEdit').isDisabled(), true);
    await box('mcpWrite').check(); await box('mcpEdit').check(); await s.tick(300);
    await box('mcpOn').uncheck(); await s.tick(300);
    assert.equal(await box('mcpWrite').isChecked(), false, 'no access, no changes');
    assert.equal(await box('mcpEdit').isChecked(), false, 'no access, no plan changes');
    assert.equal(await box('mcpWrite').isDisabled(), true);
    await s.key('Escape');
    await appTab();
    assert.equal(await box('mcpWrite').isChecked(), false, 'changes stay off after access was off');
    assert.equal(await box('mcpEdit').isChecked(), false, 'plan changes stay off after access was off');
  });

  await scenario('Copy setup puts a configuration that starts the app with mcp on the clipboard', 'light', async ({ page, s, box, copy }) => {
    await box('mcpOn').check(); await s.tick(300);
    if (out) await page.locator('#pane-app').screenshot({ path: path.join(out, 'settings-mcp-light.png') });
    await copy.click(); await s.tick(300);
    const config = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    assert.deepEqual(config.mcpServers.zwotrainer.args, ['mcp']);
    assert.match(config.mcpServers.zwotrainer.command, /zwotrainer$/);
    assert.match(await page.locator('.toast').last().textContent(), /Setup copied/);
  });
} finally {
  await browser.close();
  server.close();
}
