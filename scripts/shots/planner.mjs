// Exercise the four-step workflow against the Tauri mock, with no external requests.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';
import { rider } from './rider.mjs';

const server = await startServer();
const browser = await loadPlaywright().chromium.launch();
async function open(theme, language, empty = false, builder) {
  const fixture = loadFixture();
  if (empty) Object.assign(fixture.library, { plans: [], singles: [], exists: false });
  fixture.otherProfiles = [{ ...rider(), id: 'p_jo', name: 'Jo' }];
  const { page, context, errors } = await newShotPage(browser, { fixture, theme, viewport: [900, 640],
    tweakRider: (p) => { p.settings.language = language; if (builder) p.settings.builder = builder; } });
  page.setDefaultTimeout(4000);
  page.on('pageerror', (e) => console.error(e));
  page.on('request', (req) => assert.ok(req.url().startsWith(server.base), req.url()));
  const s = helpers(page, server.base, theme);
  await s.open();
  // field(name) or, for pill and radio groups, field(name, value): one radio of the group
  const field = (name, value) => page.locator(value == null ? `[name="${name}"]` : `[name="${name}"][value="${value}"]`);
  const act = (key) => page.locator(`[data-act="${key}"]:visible`).first();
  const next = () => act('next').press('Enter');
  const finish = async () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
    await context.close();
  };
  return { page, s, field, act, next, finish };
}

async function invalidPreferences() {
  const { page, act, field, next, finish } = await open('light', 'en', false, {
    goal: '<button>Unknown goal</button>', intensity: 9, riderType: 'unknown', weaknesses: 'sprint',
  });
  await act('create-plan').click();
  const summary = page.getByRole('status', { name: 'Plan summary' });
  assert.match(await summary.innerText(), /General fitness/);
  assert.match(await summary.innerText(), /Moderate/);
  await next();
  assert.ok(await page.getByRole('radio', { name: /General fitness/ }).isChecked());
  await page.getByText('Advanced', { exact: true }).click();
  assert.ok(await field('riderType', 'allrounder').isChecked());
  assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0);
  await next();
  await next();
  await act('save-plan').waitFor();
  await page.evaluate(() => {
    const key = 'plan-draft-v1:p_lena';
    const draft = JSON.parse(localStorage.getItem(key));
    draft.plan.weeks[0].sessions[0].category = '<button>Unknown category</button>';
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await act('save-plan').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Unknown category' }).count(), 0);
  await finish();
}

async function setup() {
  const { page, field, act, next, finish } = await open('light', 'en');
  const button = (name) => page.getByRole('button', { name });
  const focused = (el) => el.evaluate((node) => node === document.activeElement);
  await act('create-plan').press('Enter');
  const summary = page.getByRole('status', { name: 'Plan summary' });
  const radio = (name) => page.getByRole('radio', { name });
  await field('weight').fill('');
  await field('hours').fill('5');
  await radio('Under a year').press('ArrowRight');
  assert.match(await summary.innerText(), /1–3 years/);
  assert.match(await summary.innerText(), /5h 00m/);
  await next();
  await radio(/Raise FTP/).press('Space');
  await field('weeks').fill('4');
  await page.getByText('Advanced', { exact: true }).press('Enter');
  await radio('Polarized').press('Space');
  await page.getByRole('radio', { name: 'Hard', exact: true }).press('Space');
  assert.match(await summary.innerText(), /Raise FTP/);
  assert.match(await summary.innerText(), /Polarized/);
  assert.match(await summary.innerText(), /Hard/);
  assert.match(await summary.innerText(), /4 weeks/);
  await field('riderType', 'climber').check();
  await page.getByRole('checkbox', { name: 'Sprint' }).check();
  await field('cadence').check();
  assert.match(await summary.innerText(), /Climber/);
  assert.match(await summary.innerText(), /Sprint/);
  assert.match(await summary.innerText(), /cadence drills/);
  await field('cadence').uncheck();
  assert.doesNotMatch(await summary.innerText(), /cadence drills/);
  await next();
  await field('tests', 'both').check();
  await field('protocol', '20min').check();
  await radio('Saturday · Outdoor').press('Space');
  assert.equal(await button('Thursday · +15 min').getAttribute('title'), 'Thursday · +15 min');
  await button('Thursday · +15 min').press('Enter');
  assert.ok(await act('next').isDisabled());
  assert.match(await summary.innerText(), /3h 30m/);
  assert.match(await summary.innerText(), /Indoor 2h 00m/);
  await button('Tuesday · +15 min').press('Enter');
  assert.ok(await act('next').isEnabled());
  await radio('Tuesday · Rest').check();
  await page.reload();
  await radio('Tuesday · Ride').press('Space');
  assert.match(await summary.innerText(), /Indoor 2h 15m/);
  assert.ok(await act('next').isEnabled());
  assert.equal(await act('save-plan').count(), 0);
  await button(/1 · Rider/).press('Space');
  assert.ok(await focused(page.getByRole('heading', { name: /Create plan · Rider/ })));
  await field('ftp').fill('40');
  await button(/3 · Training week/).press('Enter');
  assert.ok(await focused(field('ftp')));
  await page.reload();
  assert.equal(await field('ftp').inputValue(), '40');
  await field('ftp').fill('250');
  await page.reload();
  await button(/3 · Training week/).press('Enter');
  assert.ok(await focused(page.getByRole('heading', { name: /Create plan · Training week/ })));
  await next();
  await act('save-plan').waitFor();
  await button(/1 · Rider/).press('Enter');
  await field('ftp').fill('260');
  assert.ok(await button(/4 · Preview/).isDisabled());
  await field('ftp').fill('250');
  await button(/4 · Preview/).press('Space');
  assert.ok(await focused(page.getByRole('heading', { name: /Create plan · Preview/ })));
  await button(/3 · Training week/).press('Enter');
  const more = button('Saturday · +15 min');
  for (let i = 0; i < 14; i++) await more.press('Enter');
  assert.ok(await more.isDisabled());
  for (const day of ['Monday', 'Wednesday', 'Friday', 'Sunday']) await radio(day + ' · Ride').press('Space');
  assert.match(await summary.innerText(), /Outdoor 5h 00m/);
  assert.match(await page.getByRole('status').filter({ hasText: 'Every day' }).innerText(), /more than twice/);
  assert.ok(await act('next').isEnabled());
  assert.ok(await button(/4 · Preview/).isDisabled());
  await finish();
}

async function reviewWeeks() {
  const { page, s, act, next, finish } = await open('light', 'en');
  await act('create-plan').press('Enter');
  await next();
  await next();
  await next();
  const fourth = page.getByRole('button', { name: /^\d+ TSS · Week 4 .*Recovery/ });
  const sixth = page.getByRole('button', { name: /^\d+ TSS · Week 6 / });
  await sixth.press('Enter');
  await fourth.press('Space');
  const focus = page.locator(':focus');
  assert.match(await focus.innerText(), /^Week 4 /);
  assert.notEqual(await sixth.getAttribute('aria-current'), 'true');

  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const before = await focus.innerText();
  assert.match(before, /^Swap/);
  const position = await page.evaluate(() => scrollY);
  const checkReview = async (load, total) => {
    assert.equal(await fourth.getAttribute('aria-current'), 'true');
    assert.equal(await page.getByText('Tuesday', { exact: true }).filter({ visible: true }).count(), 3);
    assert.equal(await page.evaluate(() => scrollY), position);
    assert.ok((await fourth.innerText()).includes(String(load)));
    assert.match(await page.locator('summary').filter({ hasText: /^Week 4 / }).innerText(), new RegExp(load + ' TSS'));
    assert.equal(await page.getByText('27h 35m · ' + total + ' TSS', { exact: true }).count(), 2);
    assert.match(await focus.innerText(), /^Swap/);
  };
  await checkReview(60, 1495);
  await page.keyboard.press('Enter');
  await act('undo').waitFor();
  await checkReview(57, 1492);
  assert.notEqual(await focus.innerText(), before);
  await page.getByText('Swapped', { exact: true }).waitFor();
  await s.tick(100);
  assert.match(await page.locator('#live').textContent(), /Week 4 · 57 TSS/);
  await page.keyboard.press('Tab');
  assert.equal(await focus.innerText(), 'Undo');
  await page.keyboard.press('Space');
  await checkReview(60, 1495);
  assert.equal(await focus.innerText(), before);
  assert.equal(await act('undo').count(), 0);
  await s.tick(100);
  assert.match(await page.locator('#live').textContent(), /restored.*Week 4 · 60 TSS/);
  await finish();
}

async function unavailableSwap() {
  const { page, s, act, next, finish } = await open('dark', 'en');
  // With only the fallback workouts, the recovery ride has no alternative.
  await page.route('**/engine/data.json', async (route) => {
    const response = await route.fetch();
    const { rules } = await response.json();
    await route.fulfill({ json: { rules, library: [] } });
  });
  await act('create-plan').click();
  await next();
  await next();
  await next();
  await act('swap').click();
  await act('undo').waitFor();
  await page.getByRole('button', { name: /^\d+ TSS · Week 4 / }).press('Enter');
  await page.keyboard.press('Tab');
  const workout = await page.locator(':focus').innerText();
  await page.keyboard.press('Tab');
  const button = await page.locator(':focus').innerText();
  await page.keyboard.press('Enter');
  const message = 'No different workout fits this duration and difficulty.';
  await page.locator('#view').getByText(message).waitFor();
  await s.tick(100);
  assert.equal(await page.locator('#live').textContent(), message);
  assert.equal(await page.locator(':focus').innerText(), button);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator(':focus').innerText(), workout);
  assert.ok(await act('undo').isVisible());
  await finish();
}

async function recovery() {
  const { page, s, field, act, next, finish } = await open('light', 'en');
  const restore = page.getByRole('button', { name: 'Restore previous answers' });
  const review = () => page.locator('#view').innerText();
  await act('create-plan').click();
  await next();
  await next();
  await next();
  await field('name').fill('My spring plan');
  await act('swap').press('Enter');
  await act('undo').waitFor();
  const swapped = await review();
  await act('back').click();
  await field('tests', 'both').check();
  await field('protocol', '20min').check();
  assert.ok(await restore.isVisible());
  await field('tests', 'off').check();
  assert.ok(await restore.isHidden());
  assert.ok(await page.getByRole('group', { name: 'Test protocol' }).isHidden());
  await next();
  assert.equal(await review(), swapped);
  await act('back').click();
  await act('back').click();
  await field('weeks').fill('8');
  assert.ok(await restore.isVisible());
  await s.tick(100);
  assert.match(await page.locator('#live').textContent(), /out of date/);
  await field('weeks').fill('12');
  assert.ok(await restore.isHidden());
  await next();
  await next();
  assert.equal(await review(), swapped);
  await act('back').click();
  await act('back').click();
  await field('weeks').fill('8');
  await page.reload();
  assert.equal(await field('weeks').inputValue(), '8');
  await restore.press('Enter');
  assert.equal(await field('name').inputValue(), 'My spring plan');
  assert.equal(await review(), swapped);

  // Undo the second swap. The first still needs protection on both regeneration paths.
  await page.getByRole('button', { name: /^Swap/ }).nth(1).press('Enter');
  await act('undo').click();
  assert.equal(await act('undo').count(), 0);
  const reviewed = await review();
  await act('again').click();
  const dialog = page.getByRole('dialog');
  assert.match(await dialog.innerText(), /swapped workouts/i);
  await dialog.getByText('Cancel').click();
  assert.equal(await review(), reviewed);
  await act('back').click();
  await act('back').click();
  await field('weeks').fill('8');
  await next();
  await page.reload();
  await restore.waitFor();
  assert.equal(await act('save-plan').count(), 0);
  assert.equal(await act('swap').count(), 0);
  await next();
  await dialog.getByText('Cancel').click();
  assert.ok(await restore.isVisible());
  assert.ok(!await page.evaluate(() => window.__shots.plan));
  await page.route('**/engine/data.json', (route) => route.fulfill({ body: 'invalid' }), { times: 1 });
  await next();
  await dialog.getByText('Regenerate').click();
  await page.getByText(/Could not generate/).first().waitFor();
  await page.reload();
  await act('back').click();
  assert.equal(await field('weeks').inputValue(), '8');
  await restore.click();
  assert.equal(await review(), reviewed);
  await act('back').click();
  await act('back').click();
  await field('weeks').fill('8');
  await next();
  await next();
  await dialog.getByText('Regenerate').click();
  assert.equal(await field('name').inputValue(), 'My spring plan');
  assert.equal(await page.locator('[data-act=week]').count(), 8);
  assert.equal(await act('undo').count(), 0);
  await act('again').click();
  assert.ok(await dialog.isHidden());
  await field('name').press('Enter');
  await act('start-plan').waitFor();
  assert.equal(await page.evaluate(() => window.__shots.plan.weeks.length), 8);
  await finish();
}

async function draftStorage() {
  const { page, s, field, act, next, finish } = await open('dark', 'en');
  const dialog = page.getByRole('dialog');
  await page.evaluate(() => localStorage.setItem('plan-draft-v1:p_lena', '{'));
  await act('create-plan').click();
  assert.match(await dialog.innerText(), /Unable to read the plan draft/);
  await dialog.getByText('Cancel').click();
  await act('create-plan').click();
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await field('ftp').fill('250');
  await next();
  await next();
  await next();
  await field('name').fill('Before the update');
  await act('swap').click();
  await act('undo').waitFor();
  // Reopen a draft in the previous release's format.
  await page.evaluate(() => {
    const key = 'plan-draft-v1:p_lena';
    const { input, step, plan, seed, undo } = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ input, step, plan, seed, undo }));
  });
  await page.reload();
  await act('undo').waitFor();
  await act('back').click();
  await act('back').click();
  await act('back').click();
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
  await field('ftp').fill('240');
  await page.getByText(/Local draft storage unavailable/).first().waitFor();
  await field('ftp').press('Enter');
  assert.equal(await field('weeks').inputValue(), '12');
  assert.ok(!await page.evaluate(() => window.__shots.plan));
  await act('back').click();
  await s.click('#btn-profile');
  await s.click('[data-id="p_jo"] [data-act=switch]');
  await act('create-plan').click();
  assert.equal(await field('ftp').inputValue(), '265');
  await field('ftp').fill('270');
  await s.click('#btn-profile');
  await s.click('[data-id="p_lena"] [data-act=switch]');
  await act('create-plan').click();
  assert.equal(await field('ftp').inputValue(), '240');
  await page.getByRole('button', { name: 'Restore previous answers' }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Plan name' }).inputValue(), 'Before the update');
  await act('undo').waitFor();
  await act('back').click();
  await act('back').click();
  await act('back').click();
  assert.equal(await field('ftp').inputValue(), '250');
  await finish();
}

async function showOwnPlans(page) {
  const filter = page.locator('#plan-filter');
  // Wait for the list to settle after navigation or a rider switch.
  await filter.click({ trial: true });
  await filter.selectOption('own');
}

async function workflow() {
  const { page, field, act, next, s, finish } = await open('light', 'en');
  const current = async () => page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  const before = await current();
  const start = performance.now();
  await page.getByRole('button', { name: /Create plan/ }).click();
  await field('ftp').waitFor();
  console.log('Open', Math.round(performance.now() - start), 'ms');
  assert.equal(await field('ftp').inputValue(), '265');
  await field('ftp').fill('250');
  await field('hours').fill('5');
  await next();
  assert.equal(await field('weeks').inputValue(), '12');
  await page.getByRole('radio', { name: /Raise FTP/ }).click();
  await act('back').click();
  assert.equal(await field('ftp').inputValue(), '250');
  await next();
  await next();
  await page.getByRole('radio', { name: 'Saturday · Outdoor' }).check();
  const add = page.getByRole('button', { name: 'Saturday · +15 min' });
  await add.click();
  await add.click();
  await field('tests', 'both').check();
  await field('protocol', '20min').check();
  assert.ok(await act('next').isDisabled());
  assert.match(await page.getByRole('status').filter({ hasText: '75 min' }).first().innerText(), /75 min/);
  await field('tests', 'off').check();
  const generate = performance.now();
  await next();
  await act('save-plan').waitFor();
  console.log('Generate', Math.round(performance.now() - generate), 'ms');
  const review = () => page.locator('#view').innerText();
  const original = await review();
  assert.match(original, /Outdoor estimate/);
  assert.equal(await page.getByRole('button', { name: /^Swap/ }).count(), 2);
  assert.equal(await page.getByRole('button', { name: /Outdoor estimate/ }).count(), 0);
  await act('inspect').click();
  assert.match(await page.getByRole('dialog').innerText(), /IF[\s\S]* W/);
  await s.key('Escape');
  const swap = performance.now();
  await act('swap').press('Enter');
  await act('undo').waitFor();
  console.log('Swap', Math.round(performance.now() - swap), 'ms');
  const changed = await review();
  assert.notEqual(changed, original);
  await page.reload();
  await act('undo').waitFor();
  assert.equal(await review(), changed);
  await act('undo').click();
  assert.equal(await review(), original);
  await act('again').click();
  await page.waitForFunction((previous) => document.querySelector('#view').innerText !== previous, original);
  assert.notEqual(await review(), original);
  await act('back').click();
  const less = page.getByRole('button', { name: 'Thursday · −15 min' });
  await less.click();
  assert.ok(await less.isDisabled());
  assert.equal(await act('save-plan').count(), 0);
  await next();
  await field('name').fill('base-builder-6wk');
  await page.evaluate(() => { window.__shots.saveError = 'disk full'; });
  await act('save-plan').click();
  await page.getByText('disk full').first().waitFor();
  await page.reload();
  assert.equal(await field('name').inputValue(), 'base-builder-6wk');
  await act('save-plan').click();
  await page.getByRole('dialog').getByText('Cancel').click();
  await s.tick(300);
  await act('save-plan').click();
  await page.getByRole('dialog').getByText('Save plan').click();
  await act('start-plan').waitFor();
  const saved = await page.evaluate(() => window.__shots.plan);
  assert.equal(saved.name, 'base-builder-6wk (2)');
  assert.equal(saved.weeks.length, 12);
  assert.ok(saved.weeks.flat().every((s) => [2, 4].includes(s.day)));
  assert.match(saved.overview, /Saturday · Outdoor estimate/);
  assert.doesNotMatch(JSON.stringify(saved), /Lena|seed|weight|riderType|weaknesses/);
  assert.deepEqual(await current(), before);
  await act('start-plan').click();
  await s.click('#modal [data-r="1"]');
  assert.equal((await current()).activePlan, saved.name);
  await showOwnPlans(page);
  assert.equal(await page.locator('#plan-grid a').count(), 1);
  await page.locator('#plan-grid a').click();
  await act('menu').click();
  await page.getByText('Create similar plan').click();
  assert.equal(await field('ftp').inputValue(), '250');
  await next();
  assert.ok(await page.getByRole('radio', { name: /Raise FTP/ }).isChecked());
  await next();
  assert.ok(await less.isDisabled());
  await act('reset').click();
  await page.getByRole('dialog').getByText('Cancel').click();
  await s.tick(300);
  assert.ok(await less.isDisabled());
  await s.click('#btn-profile');
  await s.click('[data-id="p_jo"] [data-act=switch]');
  await showOwnPlans(page);
  assert.equal(await page.locator('#plan-grid a').count(), 0);
  await act('create-plan').click();
  assert.equal(await field('ftp').inputValue(), '265');
  await s.click('#btn-profile');
  await s.click('[data-id="p_lena"] [data-act=switch]');
  await page.evaluate(() => { window.__shots.folder = '/second'; });
  await s.click('#btn-settings');
  await s.click('#tab-app');
  await s.click('[data-act=dir]');
  await s.key('Escape');
  await showOwnPlans(page);
  assert.equal(await page.locator('#plan-grid a').count(), 0);
  await page.evaluate(() => { window.__shots.folder = '/Users/lena/Training/Workouts'; });
  await s.click('#btn-settings');
  await s.click('#tab-app');
  await s.click('[data-act=dir]');
  await s.key('Escape');
  await showOwnPlans(page);
  assert.equal(await page.locator('#plan-grid a').count(), 1);
  await page.locator('#plan-filter').selectOption('');

  await page.locator('a[href="#/plan/base-builder-6wk"]').first().click();
  await act('start-plan').click();
  await s.click('#modal [data-r="1"]');
  assert.deepEqual((await current()).plans[before.activePlan], before.plans[before.activePlan]);
  await showOwnPlans(page);
  await page.locator('#plan-grid a').click();
  await act('more').click();
  await s.click('[data-act=build]');
  await s.click('#modal [data-r="1"]');
  await act('save').click();
  await page.getByText('My Workouts', { exact: true }).first().waitFor();
  await finish();
}

async function matrix(language, theme) {
  const { page, field, act, next, finish } = await open(theme, language, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const fit = async () => {
    for (const [width, height] of [[1920,1080], [1360,880], [900,640]]) {
      await page.setViewportSize({ width, height });
      const overflow = await page.evaluate(() => [...document.querySelectorAll('#view, #view button, #view select, #view label, #view summary, #view fieldset, #view [role=status]')]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map((el) => el.innerText.slice(0, 60)));
      assert.deepEqual(overflow, [], [language, theme, width].join(' '));
    }
  };
  await act('create-plan').press('Enter');
  await field('ftp').waitFor();
  await fit();
  await next();
  await field('weeks').fill('16');
  await page.locator('summary').press('Enter');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await fit();
  await next();
  for (const day of [2, 4, 6]) await field('day' + day).last().press('ArrowLeft');
  assert.ok(await act('next').isDisabled());
  await field('day7').first().press('ArrowRight');
  const add = page.getByRole('button', { name: /\+15 min/ });
  await add.press('Enter');
  await add.press('Enter');
  await field('tests', 'both').check();
  await field('protocol', 'ramp-lite').check();
  await fit();
  await next();
  await act('save-plan').waitFor();
  const testName = { en: 'Ramp Test Lite', de: 'Rampentest Lite', fr: 'Test en rampe Lite' }[language];
  assert.ok((await act('inspect').innerText()).includes(testName));
  assert.equal(await page.locator('[data-act=week]').count(), 16);
  assert.equal(await act('swap').count(), 0);
  await page.locator('[data-act=week]').last().press('Space');
  assert.ok(await page.evaluate(() => document.activeElement.tagName === 'SUMMARY' && document.activeElement.parentElement.open));
  await fit();
  await page.evaluate(() => { window.__shots.folder = null; });
  await act('save-plan').click();
  assert.ok(await field('name').isVisible());
  const name = await field('name').inputValue();
  await page.evaluate(() => { window.__shots.folder = '/new'; });
  let reviewed;
  for (const [code, message] of [
    ['plDenied', { en: /write permission/, de: /Schreibrechte/, fr: /droits d’écriture/ }],
    ['plFull', { en: /free up space/i, de: /Speicherplatz/, fr: /libérez de l’espace/i }],
    ['plUnsafe', {
      en: /Try again.*local workouts folder.*Settings → App/,
      de: /Versuche es erneut.*Einstellungen → App.*lokalen Workout-Ordner/,
      fr: /Réessayez.*Réglages → App.*dossier local/,
    }],
  ]) {
    await page.evaluate((code) => { window.__shots.saveError = code + ' native error'; }, code);
    await act('save-plan').press('Enter');
    await page.locator('#view').getByText(message[language]).waitFor();
    const attempt = await page.evaluate(() => window.__shots.plan);
    if (reviewed) assert.deepEqual(attempt, reviewed);
    else reviewed = attempt;
  }
  await fit();
  assert.equal(await field('name').inputValue(), name);
  assert.equal(await page.locator('[data-act=week]').count(), 16);
  await page.evaluate(() => { window.__shots.saveError = null; });
  await act('save-plan').press('Enter');
  await act('start-plan').waitFor();
  const saved = await page.evaluate(() => window.__shots.plan);
  assert.deepEqual(saved, reviewed);
  assert.equal(saved.root, '/new');
  assert.equal(saved.weeks.at(-1)[0].protocol, 'ramp-lite');
  const ramp = saved.weeks[0][0];
  assert.equal(ramp.name, 'Ramp Test Lite');
  assert.ok(saved.overview.includes(testName));
  assert.equal(ramp.blocks[0].steps[0].p0, .32);
  assert.equal(ramp.blocks.at(-2).steps[0].p0, 1.8);
  assert.equal(ramp.blocks.at(-1).steps[0].p0, .32);
  assert.ok(saved.weeks.every((week) => week.length === 1 && week[0].day === 7));
  assert.match(saved.overview, { en: /Sunday/, de: /Sonntag/, fr: /dimanche/ }[language]);
  await finish();
}

async function leaveDuringSave(edit) {
  const { page, s, field, act, next, finish } = await open('light', 'en');
  await act('create-plan').click();
  await next();
  await next();
  await next();
  await page.evaluate(() => { window.__shots.planDelay = 5000; });
  await act('save-plan').click();
  if (edit) {
    await page.getByRole('button', { name: 'Plans', exact: true }).click();
    await act('create-plan').click();
    await field('name').fill('Revised');
  } else {
    await s.click('#btn-profile');
    await s.click('[data-id="p_jo"] [data-act=switch]');
  }
  await s.tick(6000);
  if (edit) {
    await page.reload();
    assert.equal(await field('name').inputValue(), 'Revised');
  } else {
    await s.click('#btn-profile');
    await s.click('[data-id="p_lena"] [data-act=switch]');
    await showOwnPlans(page);
    assert.equal(await page.locator('#plan-grid a').count(), 1);
    await act('create-plan').click();
    await field('ftp').waitFor();
  }
  await finish();
}

async function refreshError() {
  const { page, act, field, next, finish } = await open('dark', 'en');
  await act('create-plan').click();
  await next();
  await next();
  await field('tests', 'beginning').check();
  await page.route('**/engine/data.json', (route) => route.fulfill({ body: 'invalid' }), { times: 1 });
  await next();
  await page.getByText(/Could not generate/).first().waitFor();
  await next();
  await page.evaluate(() => { window.__shots.scanError = 'refresh error'; });
  await act('save-plan').click();
  await page.getByText(/Plan saved in/).first().waitFor();
  assert.equal(await page.evaluate(() => window.__shots.calls.filter((cmd) => cmd === 'save_plan').length), 1);
  const ramp = await page.evaluate(() => window.__shots.plan.weeks[0].find((s) => s.protocol === 'ramp'));
  assert.equal(ramp.blocks[0].steps[0].p0, .4);
  assert.equal(ramp.blocks.at(-2).steps[0].p0, 2);
  await act('create-plan').click();
  await page.locator('[name=ftp]').waitFor();
  assert.equal(await act('save-plan').count(), 0);
  await finish();
}

// Hours slider, plan length until an event (clock: Monday 19 Oct 2026, so plans start Monday 26 Oct) and
// Swap for another / Undo from the session dialog.
async function eventAndDialogSwap() {
  const { page, s, field, act, next, finish } = await open('light', 'en');
  const summary = page.getByRole('status', { name: 'Plan summary' });
  await act('create-plan').press('Enter');
  const hours = page.getByRole('slider', { name: 'Hours per week' });
  await hours.focus();
  await page.keyboard.press('ArrowRight');
  assert.match(await hours.getAttribute('aria-valuetext'), /\dh \d\dm|\d+ min/);
  await hours.fill('5.5');
  assert.match(await summary.innerText(), /usually 5h 30m/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('plan-draft-v1:p_lena')).input.hours), 5.5);
  await next();
  await page.getByRole('radio', { name: 'Until an event' }).press('Space');
  assert.ok(await field('weeks').isHidden());
  assert.ok(await field('eventDate').evaluate((el) => el.required));
  assert.match(await page.locator('#pl-event-note').innerText(), /Choose the date/);
  await field('eventDate').fill('2027-01-10');
  assert.match(await page.locator('#pl-event-note').innerText(), /^11 weeks, starting on Monday (October 26|26 October)/);
  assert.match(await summary.innerText(), /11 weeks/);
  await field('eventDate').fill('2026-11-08');
  assert.match(await page.locator('#pl-event-note').innerText(), /minimum of 4 weeks/);
  assert.equal(await field('weeks').inputValue(), '4');
  // An event before next Monday is this week, never "0 weeks".
  await field('eventDate').fill('2026-10-25');
  assert.doesNotMatch(await page.locator('#pl-event-note').innerText(), /0 weeks/);
  assert.match(await page.locator('#pl-event-note').innerText(), /this week/);
  await field('eventDate').fill('2027-06-20');
  assert.match(await page.locator('#pl-event-note').innerText(), /34 weeks away\. Start this 16-week plan on Monday (March 1|1 March)/);
  assert.match(await summary.innerText(), /16 weeks/);
  await page.getByRole('radio', { name: 'Number of weeks' }).press('Space');
  assert.ok(await field('weeks').isVisible());
  assert.equal(await field('eventDate').evaluate((el) => el.required), false);
  await page.getByRole('radio', { name: 'Until an event' }).press('Space');
  await next();
  await next();
  await act('save-plan').waitFor();
  assert.equal(await page.locator('[data-act=week]').count(), 16);
  const row = page.locator('[data-act=inspect][data-week="0"]').first();
  await row.press('Enter');
  const dialog = page.getByRole('dialog');
  const title = await dialog.locator('h2').innerText();
  await dialog.getByRole('button', { name: 'Swap for another' }).press('Enter');
  await s.tick(300);
  assert.notEqual(await dialog.locator('h2').innerText(), title);
  assert.ok(await dialog.getByRole('button', { name: 'Swap for another' }).evaluate((el) => el === document.activeElement));
  assert.match(await page.locator('#modal-live').textContent(), /Week 1 · \d+ TSS/);
  await dialog.getByRole('button', { name: 'Undo' }).press('Enter');
  await s.tick(300);
  assert.equal(await dialog.locator('h2').innerText(), title);
  assert.equal(await dialog.getByRole('button', { name: 'Undo' }).count(), 0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().press('Enter');
  await s.tick(300);
  // the dialog's close event (which returns focus) arrives a task after close(): wait for it
  for (let i = 0; i < 40 && !(await row.evaluate((el) => el === document.activeElement)); i++) await s.tick(25);
  assert.ok(await row.evaluate((el) => el === document.activeElement));
  await finish();
}

// ⓘ next to a field: a toggle button whose explanation opens in the flow below its label
async function infoTips() {
  const { page, act, next, finish } = await open('dark', 'en');
  await act('create-plan').press('Enter');
  await next();
  await page.getByText('Advanced', { exact: true }).click();
  const tip = page.getByRole('button', { name: 'More about Training style' });
  const text = page.locator(`#${await tip.getAttribute('aria-controls')}`);
  assert.equal(await tip.getAttribute('aria-expanded'), 'false');
  assert.ok(await text.isHidden());
  await tip.press('Enter');
  assert.equal(await tip.getAttribute('aria-expanded'), 'true');
  assert.match(await text.innerText(), /^How the hard work is spread/);
  // opening it pushes the cards down instead of covering them
  const box = await text.boundingBox(), card = await page.getByRole('radio', { name: 'Automatic' }).locator('..').boundingBox();
  assert.ok(card.y >= box.y + box.height);
  await tip.press('Space');
  assert.ok(await text.isHidden());
  await next();
  await page.locator('[name=tests][value=both]').check();
  const protocol = page.getByRole('button', { name: 'More about Test protocol' });
  await protocol.click();
  const about = page.locator(`#${await protocol.getAttribute('aria-controls')}`);
  assert.match(await about.innerText(), /20 W every minute/);
  await page.locator('[name=protocol][value="20min"]').check();
  assert.match(await about.innerText(), /Allen & Coggan/);
  await finish();
}

try {
  await infoTips();
  await eventAndDialogSwap();
  await invalidPreferences();
  await setup();
  await reviewWeeks();
  await unavailableSwap();
  await recovery();
  await draftStorage();
  await leaveDuringSave(false);
  await leaveDuringSave(true);
  await workflow();
  await refreshError();
  for (const language of ['en', 'de', 'fr']) for (const theme of ['light', 'dark']) await matrix(language, theme);
  console.log('Planner workflow, review, recovery and 18 layouts passed.');
} finally {
  await browser.close();
  server.close();
}
