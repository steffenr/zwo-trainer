// Generated FTP tests in a shared plan. Ride against the simulated trainer with a different FTP.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';
import { buildPlan, sharedSession } from '../../ui/js/builder/engine/plan.js';
import { expand } from '../../ui/js/builder/model.js';

const data = JSON.parse(readFileSync(new URL('../../ui/js/builder/engine/data.json', import.meta.url)));

function scheduled(protocol, missingStep = false) {
  const plan = buildPlan({ goal: 'ftp', ftp: 250, weeks: 4, seed: 1, tests: 'beginning', protocol,
    days: [{ day: 1, minutes: 75 }] }, data);
  const { name, blocks } = sharedSession(plan.weeks[0].sessions[0]);
  if (missingStep) blocks.splice(5, 1);
  return { name, tags: [`zwoTrainer:test:${protocol}`], ...expand(blocks) };
}

async function checkRide(workout, check, theme = 'light', language = 'en', speed = 40) {
  const fixture = loadFixture();
  const plan = fixture.library.plans.find((p) => p.id === 'base-builder-6wk');
  const { name, duration, segments } = workout;
  const file = `${plan.id}/Week01_Day01_${name}.zwo`;
  Object.assign(plan.workouts[0], { file, title: name, name, duration, profile: segments.map((s) => [s.duration, s.p0, s.p1]) });
  fixture.workouts[file] = { file, workout };
  const { page, context, errors } = await newShotPage(browser, { fixture, theme,
    tweakRider(p) { p.settings.language = language; p.plans[plan.id].entries = {}; p.history = []; p.tests = []; },
  });
  const s = helpers(page, server.base, theme);
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).last().click(); // dialogs: the footer button after ✕
  const target = () => page.evaluate(() => window.__shots.ride.target);
  const profile = () => page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  page.setDefaultTimeout(4000);
  try {
    await s.open('', { speed });
    await check({ page, s, button, click, target, profile, file, plan, duration });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  } finally { await context.close(); }
}

async function ordinaryRide({ page, s, click, target, profile, file, duration }, count, watts, preview) {
  await click('Details');
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.getByRole('slider').getAttribute('aria-valuemax'), String(count));
  await dialog.locator('.seg').first().click();
  assert.ok((await dialog.innerText()).includes(preview));
  await dialog.getByRole('button', { name: 'Start workout' }).click();
  assert.equal(await target(), watts);
  await click('Start');
  await s.tick(2000);
  if (duration > 80) { // Two seconds at 40×.
    await click('End workout');
    await click('Save as done');
  }
  await click('Done');
  const saved = await profile();
  assert.equal(saved.history[0].file, file);
  assert.deepEqual(saved.tests, []);
}

// Two Starts in one task (double click, or Enter held down) while the workout is still loading:
// without a re-entrancy guard both build a Ride, the second replaces the first in core, and the
// first Ride's loop keeps running after close(), sending its ERG target forever.
async function doubleStart({ page, s, click, target }) {
  await click('Details');
  const dialog = page.getByRole('dialog');
  // Count workout loads and Ride loops from here (the preview above already loaded once).
  await page.evaluate(() => {
    window.__starts = { loads: 0, loops: 0 };
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (cmd, args) => { if (cmd === 'load_workout') window.__starts.loads++; return invoke(cmd, args); };
    const interval = window.setInterval;
    window.setInterval = (...a) => { window.__starts.loops++; return interval(...a); };
    window.__shots.loadDelay = 300; // keep the load pending so the second click lands during it
  });
  await dialog.getByRole('button', { name: 'Start workout' }).evaluate((b) => { b.click(); b.click(); });
  await s.tick(500); // the delayed load resolves
  assert.deepEqual(await page.evaluate(() => window.__starts), { loads: 1, loops: 1 });
  await click('Start');
  await s.tick(300);
  await click('End workout');
  await click('Discard');
  await page.waitForFunction(() => document.querySelector('#ride').hidden);
  await s.tick(1000); // a leaked loop would send its target now
  assert.equal(await target(), null);
}

async function openDraft(page, s, protocol) {
  await s.resize(900, 640);
  await page.locator('[data-act=create-plan]').first().press('Enter');
  await page.locator('[name=ftp]').fill('250');
  const next = () => page.locator('[data-act=next]').press('Enter');
  await next();
  await next();
  await page.locator('[name=tests][value=beginning]').check();
  await page.locator(`[name=protocol][value="${protocol}"]`).check();
  await next();
}

async function draftRamp({ page, s, button }) {
  await openDraft(page, s, 'ramp-lite');
  const row = button(/Ramp Test Lite/);
  await row.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Ramp Test Lite' });
  assert.match(await dialog.innerText(), /Week 1 · Tuesday/i);
  assert.match(await dialog.innerText(), /TSS.*IF.*39 segments/);
  assert.match(await dialog.innerText(), /FTP 250 W/);
  assert.match(await dialog.innerText(), /Z4 Threshold\s+\d+%/);
  // Close (✕ and the footer button) is the only action: no Ride in a draft.
  assert.equal(await dialog.getByRole('button').count(), 2);
  assert.equal(await dialog.getByRole('button', { name: 'Close', exact: true }).count(), 2);
  assert.doesNotMatch(await dialog.innerText(), /free ride|doesn.t count/i);
  const chart = dialog.getByRole('slider', { name: 'Segment' });
  await s.key('Tab');
  assert.ok(await chart.evaluate((el) => el.matches(':focus-visible')));
  assert.match(await chart.getAttribute('aria-valuetext'), /80 W/);
  // 80 W warm-up, then 90 W, 100 W, …, 250 W.
  await dialog.locator('.seg').nth(17).click();
  await s.tick(100);
  assert.match(await page.locator('#modal-live').textContent(), /100% · 250 W · Z4/);
  await chart.press('ArrowRight');
  assert.match(await chart.getAttribute('aria-valuetext'), /260 W/);
  await s.tick(100);
  assert.match(await page.locator('#modal-live').textContent(), /260 W/);
  await chart.press('ArrowLeft');
  assert.match(await dialog.innerText(), /100% · 250 W · Z4/);
  assert.equal(await dialog.getByRole('listitem').count(), 0);
  await dialog.getByText('All segments').press('Enter');
  const list = await dialog.getByRole('list').innerText();
  assert.match(list, /Steady · 1:00 · 100% · 250 W · Z4/);
  assert.match(list, /Cool-down · 5:00 · 32–26% · 80–64 W/);
  await s.key('Escape');
  assert.ok(await row.evaluate((el) => el === document.activeElement));
}

async function draftEffort({ page, s, button, click }) {
  await openDraft(page, s, '20min');
  const row = button(/Test de 20 minutes/);
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Test de 20 minutes' });
  assert.match(await dialog.innerText(), /Semaine 1 · samedi/i);
  await dialog.getByText('Tous les segments').press('Space');
  const list = await dialog.getByRole('list').innerText();
  assert.match(list, /Effort maximal · 20:00/);
  assert.match(list, /175 W · 110 rpm/);
  await click('Fermer');
  assert.ok(await row.evaluate((el) => el === document.activeElement));
}

async function rideRamp({ page, s, click, target }, warmup) {
  await click('Start workout');
  assert.equal(await target(), warmup);
  await click('Start');
  await page.keyboard.press('ArrowRight');
  await s.tick(2500);
  await click('End workout');
  await click('Finish & evaluate');
}

async function accept(ride) {
  await rideRamp(ride, 100);
  const { page, button, click, target, profile, file, plan } = ride;
  const apply = button(/^Use \d+ W as my FTP$/);
  const result = Number((await apply.innerText()).match(/\d+/)[0]);
  assert.ok(result > 0 && result !== 265);
  const saved = await profile();
  assert.equal(saved.settings.ftp, 265);
  assert.equal(saved.tests[0].protocol, 'ramp');
  assert.equal(saved.history[0].file, file);
  assert.equal(saved.history[0].plan, plan.id);
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  await apply.click();
  assert.equal((await profile()).settings.ftp, result);
  await click('Start next now');
  assert.equal(await target(), Math.round(result * 0.45));
}

async function decline(ride) {
  await rideRamp(ride, 80);
  const { page, click, profile, file, plan } = ride;
  await click('Keep 265 W');
  await click('Done');
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  const saved = await profile();
  assert.equal(saved.settings.ftp, 265);
  assert.equal(saved.tests[0].protocol, 'ramp-lite');
  assert.ok(saved.tests[0].ftp > 0 && !saved.tests[0].accepted);
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
}

// The FTP-check note formats its percentage with the helper: French puts a narrow no-break space before %.
async function ftpNoteFr({ page, s, click }) {
  await click('Démarrer la séance');
  await click('Démarrer');
  await page.keyboard.press('ArrowRight');
  await s.tick(2500);
  await click('Terminer la séance');
  await click('Terminer & évaluer');
  const note = page.locator('.ftp-check');
  await note.waitFor();
  const text = await note.innerText();
  assert.match(text, /\d+\u202f%/);
  assert.doesNotMatch(text, /\d+ %/);
}

async function incomplete({ page, s, button, click, profile, file, plan, target }) {
  await click('Details');
  const dialog = page.getByRole('dialog', { name: '20-Minute Test' });
  assert.ok(await dialog.getByRole('button', { name: 'Skip' }).isVisible());
  await dialog.locator('.seg').nth(1).click();
  assert.match(await dialog.innerText(), /70% · 186 W · 110 rpm/);
  await dialog.getByRole('button', { name: 'Start workout' }).click();
  assert.equal(await target(), 172);
  await click('Start');
  await s.tick(500);
  await click('End workout');
  await click('Finish & evaluate');
  assert.match(await page.getByRole('dialog').innerText(), /20-minute effort wasn't reached.*FTP stays at 265 W/);
  assert.equal(await button(/as my FTP/).count(), 0);
  await click('Done');
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  const saved = await profile();
  assert.equal(saved.settings.ftp, 265);
  assert.equal(saved.tests[0].protocol, '20min');
  assert.ok(saved.tests[0].incomplete);
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
}

async function discardAndSkip({ page, s, click, profile, file, plan }) {
  for (const action of ['Discard', 'Count as skipped']) {
    await page.getByRole('heading', { name: '20-Minute Test' }).waitFor();
    await click('Start workout');
    await click('Start');
    await s.tick(500);
    await click('End workout');
    await click(action);
  }
  await page.getByRole('heading', { name: 'Cadence Builder' }).waitFor();
  const saved = await profile();
  assert.equal(saved.plans[plan.id].entries[file].status, 'skipped');
  assert.deepEqual(saved.history, []);
  assert.deepEqual(saved.tests, []);
}

// The end-of-ride dialog owns the ride: a controller press behind it must not resume the ride.
async function dialogBlocksInput({ page, s, click }) {
  await click('Details');
  await page.getByRole('dialog').getByRole('button', { name: 'Start workout' }).click();
  await click('Start');
  await s.tick(500);
  await click('End workout');
  await page.getByRole('dialog').waitFor();
  const clock = () => page.locator('#d-el').textContent();
  const before = await clock();
  await s.emit('button', { button: 'a', device: 'c1' }); // play / pause
  await s.tick(500);
  assert.equal(await clock(), before);
}

// render() runs every tick: after the first paint it must reuse the cached bar children and coach span.
async function noPerTickLookups({ page, s, click }) {
  await click('Details');
  await page.getByRole('dialog').getByRole('button', { name: 'Start workout' }).click();
  await click('Start');
  await s.tick(500); // the coach message is mounted
  await page.evaluate(() => {
    window.__lookups = { bars: 0, coach: 0 };
    const qs = Element.prototype.querySelector;
    Element.prototype.querySelector = function (sel) {
      if (sel === '.fill' || sel === '.mark' || sel === '.band') window.__lookups.bars++;
      else if (sel === 'span' && this.id === 'coach') window.__lookups.coach++;
      return qs.call(this, sel);
    };
  });
  await s.tick(250); // one paint fills the caches
  await page.evaluate(() => { window.__lookups = { bars: 0, coach: 0 }; });
  await s.tick(1000);
  assert.deepEqual(await page.evaluate(() => window.__lookups), { bars: 0, coach: 0 });
}

async function outsidePlan({ page, s, button, click, profile, file, plan }) {
  await click('Workouts');
  await page.getByText('Ramp Test', { exact: true }).click();
  await page.getByRole('dialog').locator('.seg').first().click();
  assert.match(await page.getByRole('dialog').innerText(), /100 W/);
  await page.getByRole('dialog').getByRole('button', { name: 'Ride', exact: true }).click();
  for (const source of ['library', 'standalone']) {
    if (source === 'standalone') {
      await click('FTP Tests');
      await button('Start test').first().click();
    }
    await click('Start');
    await s.tick(500);
    await click('End workout');
    assert.equal(await button('Count as skipped').count(), 0);
    await click('Finish & evaluate');
    await click('Done');
    const saved = await profile();
    assert.equal(saved.history[0].plan, null);
    assert.equal(saved.history[0].file, source === 'library' ? file : 'test:ramp');
    assert.deepEqual(saved.plans[plan.id].entries, {});
    await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Plans' }).click();
    await page.getByRole('heading', { name: 'Ramp Test' }).waitFor();
  }
}

const browser = await loadPlaywright('scripts/shots/plan-ride.mjs').chromium.launch();
const server = await startServer();
try {
  for (const id of [null, 'ramp', 'ramp-lite', '20min', '8min']) {
    const tags = id ? [`zwoTrainer:test:${id}`] : [];
    await checkRide({ name: 'Steady', tags, duration: 60,
      segments: [{ type: 'steady', start: 0, duration: 60, p0: .7, p1: .7, texts: [] }] },
      (ride) => ordinaryRide(ride, 1, 186, '70% · 186 W'), id === 'ramp-lite' ? 'dark' : 'light');
  }
  for (const [id, count, watts] of [['ramp', 21, 106], ['ramp-lite', 38, 85]]) {
    const workout = scheduled(id, true);
    // Keep the title neutral so library test detection doesn't interfere.
    for (const tags of [[], workout.tags]) {
      await checkRide({ ...workout, name: 'Intervals', tags },
        (ride) => ordinaryRide(ride, count, watts, `${watts} W`));
    }
  }
  await checkRide(scheduled('ramp-lite'), draftRamp);
  await checkRide(scheduled('20min'), draftEffort, 'dark', 'fr');
  await checkRide(scheduled('ramp'), outsidePlan);
  await checkRide(scheduled('20min'), incomplete);
  await checkRide(scheduled('ramp-lite'), decline, 'dark');
  await checkRide(scheduled('ramp'), ftpNoteFr, 'light', 'fr');
  await checkRide(scheduled('20min'), discardAndSkip, 'dark');
  await checkRide(scheduled('ramp'), accept);
  await checkRide({ name: 'Steady', tags: [], duration: 60,
    segments: [{ type: 'steady', start: 0, duration: 60, p0: .7, p1: .7, texts: [] }] }, doubleStart);
  // A long steady ride with a coach message: controller input behind the end dialog, and the per-tick DOM lookups.
  const steady = () => ({ name: 'Steady', tags: [], duration: 600,
    segments: [{ type: 'steady', start: 0, duration: 600, p0: .7, p1: .7, texts: [{ t: 0, msg: 'Smooth and steady' }] }] });
  await checkRide(steady(), dialogBlocksInput);
  await checkRide(steady(), noPerTickLookups, 'light', 'en', 1);
  console.log('Draft previews and plan rides passed for scheduled tests, stray tags, FTP choices, progress and trainer targets.');
} finally {
  server.close();
  await browser.close();
}
