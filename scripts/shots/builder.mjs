// Exercise the full UI with the screenshot runner's virtual devices. Run with npx -p playwright.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';
import { rider } from './rider.mjs';
import { expand, newBlock } from '../../ui/js/builder/model.js';

async function checkBuilder(browser, base, check, { theme = 'light', mode = 'workouts', otherProfiles = [] } = {}) {
  const fixture = loadFixture();
  const { page, context, errors } = await newShotPage(browser, { base, theme, fixture: { ...fixture, otherProfiles },
    tweakRider: (p) => { p.settings.mode = mode; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, theme);
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).click();
  const name = page.getByRole('textbox', { name: 'Name' });
  try {
    await check({ page, s, button, click, name, root: fixture.library.root });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  } finally { await context.close(); }
}

async function checkGrouping({ page, s, button, click, name }) {
  const mark = (n) => page.getByRole('checkbox', { name: `Select block ${n} for grouping` });
  const repeat = page.getByRole('spinbutton', { name: 'Repetitions' });
  const power = page.getByRole('spinbutton', { name: 'Power · % FTP' });
  await s.open('#/builder');
  await click('+ Start blank');
  await click('+ Warm-up');
  await click('+ Steady state');
  await click('+ Recovery');
  await mark(1).check();
  await mark(3).check();
  assert.ok(await button('Group').isDisabled());
  await click(/1 Warm-up/);
  await click('+ Ramp');
  assert.ok(!await mark(3).isChecked());
  assert.ok(await button('Group').isDisabled());
  await mark(2).check();
  await click('Undo');
  assert.ok(!await mark(2).isChecked());
  assert.ok(await button('Group').isDisabled());
  await click(/2 Steady state/);
  await mark(2).check();
  await mark(3).check();
  await name.clear();
  for (const [label, invalid, valid] of [['s', '60', '30'], ['Duration · min', '1.5', '2']]) {
    const field = page.getByRole('spinbutton', { name: label, exact: true });
    await field.fill(invalid);
    assert.ok(await button('Group').isDisabled());
    await field.fill(valid);
    assert.ok(await button('Group').isEnabled());
  }
  for (const [field, value] of [[repeat, '10'], [power, '123']]) {
    await field.clear();
    assert.ok(await button('Group').isDisabled());
    await page.keyboard.type(value);
    assert.equal(await field.inputValue(), value);
    assert.ok(await field.evaluate((el) => el.matches(':focus')));
    assert.ok(await mark(2).isChecked());
    assert.ok(await mark(3).isChecked());
    assert.ok(await button('Group').isEnabled());
  }
  await click('Group');
  assert.ok(await mark(2).isDisabled());
  assert.ok(await button('Group').isDisabled());
  assert.equal(await repeat.inputValue(), '2');
  assert.equal(await power.inputValue(), '123');
  await power.fill('105');
  await click('10 · Steady state');
  assert.equal(await power.inputValue(), '123');
  await click('11 · Recovery');
  assert.equal(await power.inputValue(), '50');
  await click('Undo');
  await click('Undo');
  assert.equal(await repeat.inputValue(), '10');
  assert.equal(await power.inputValue(), '123');
  await repeat.fill('1');
  await mark(2).check();
  await repeat.fill('3');
  await mark(2).uncheck();
  assert.ok(await mark(2).isDisabled());
}

async function checkShortcuts({ page, s, button, click, name }) {
  await s.open('#/builder');
  await click('+ Start blank');
  await click('+ Steady state');
  const blocks = page.locator('.b-block');
  await name.press('ControlOrMeta+z');
  assert.equal(await blocks.count(), 1);
  const power = page.getByRole('spinbutton', { name: 'Power · % FTP' });
  const cadence = page.getByRole('combobox', { name: 'Cadence' });
  await power.press('Meta+d');
  await cadence.selectOption('75');
  assert.equal(await cadence.inputValue(), '75');
  await cadence.press('ControlOrMeta+z');
  assert.equal(await cadence.inputValue(), '');
  await cadence.press('ControlOrMeta+Shift+z');
  assert.equal(await cadence.inputValue(), '75');
  assert.equal(await blocks.count(), 1);

  await page.getByRole('checkbox', { name: 'Select block 1' }).press('Meta+c');
  const copied = page.locator('#toast').filter({ hasText: 'Block copied' });
  assert.ok(await copied.isVisible());
  await s.tick(4000);
  await click('+ Ramp');
  await click('Add message');
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.pressSequentially('Push');
  await message.press('ControlOrMeta+z');
  assert.equal(await message.inputValue(), '');
  await message.press('ControlOrMeta+Shift+z');
  await click('Add');
  await page.getByText('Push', { exact: true }).dblclick({ position: { x: 10, y: 8 } });
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Push');
  for (const key of ['Control+c', 'Meta+c']) {
    await s.key(key);
    assert.ok(await copied.isHidden());
  }
  await name.press('ControlOrMeta+a');
  await name.press('ControlOrMeta+v');
  assert.equal(await name.inputValue(), 'Push');
  await button('Copy').press('Control+v');
  assert.equal(await blocks.count(), 3);
  assert.match(await blocks.last().innerText(), /Steady state.*75%/s);
  assert.equal(await cadence.inputValue(), '75');

  await s.key('Control+d');
  assert.equal(await blocks.count(), 4);
  await s.key('Meta+z');
  assert.equal(await blocks.count(), 3);
  await s.key('Control+y');
  assert.equal(await blocks.count(), 4);
  await click('Settings');
  await button('Done').press('Control+d');
  await s.key('Escape');
  assert.equal(await blocks.count(), 4);
  await name.press('Meta+s');
  await page.locator('.wrow').getByText('Push', { exact: true }).waitFor();
}

async function checkSawtooth({ page, s, button, click, name }) {
  const field = (name) => page.getByRole('spinbutton', { name, exact: true });
  const repeat = field('Repetitions'), minutes = field('Duration · min');
  const selected = (name) => page.getByRole('button', { name, pressed: true });
  const block = selected(/3 × Sawtooth.*100% → 150%.*3:00/);
  const icon = block.locator('svg[aria-hidden=true]');
  const ramps = () => page.locator('.b-chart').evaluate((chart) => {
    const ftp = chart.querySelector('.grid.ftp').getBoundingClientRect().y;
    return [...chart.querySelectorAll('.seg')].map((bar) => {
      const { left, right, bottom } = bar.getBoundingClientRect();
      // Sample just inside each edge, using the FTP line to read the chart to the nearest 10%.
      const power = (x) => [160, 150, 140, 130, 120, 110, 100, 90].find((pct) =>
        bar.contains(document.elementFromPoint(x, bottom - (bottom - ftp) * (pct - 5) / 100)));
      return [power(left + 4), power(right - 4)];
    });
  });
  const profile = async () => ({
    ramps: await ramps(),
    totals: await page.locator('.b-metrics').innerText(),
    fields: await Promise.all(['Repetitions', 'Duration · min', 's', 'Start · % FTP', 'End · % FTP'].map((k) => field(k).inputValue())),
  });
  await s.open('#/builder');
  await click('+ Start blank');
  await name.fill('Three climbs');
  await click('+ Sawtooth');
  assert.ok(await icon.isVisible());
  const preset = await profile();
  assert.deepEqual(preset.ramps, Array(3).fill([100, 150]));
  assert.match(preset.totals, /3:00\s+8\s+TSS\s+1\.23\s+IF/);
  assert.deepEqual(preset.fields, ['3', '1', '0', '100', '150']);
  await click('Undo');
  assert.equal(await page.locator('.b-chart .seg').count(), 0);
  await click('Redo');
  assert.deepEqual(await profile(), preset);
  await click('Delete');

  await click('+ Ramp');
  assert.ok(await selected(/Ramp.*75% → 100%.*5:00/).isVisible());
  await minutes.fill('1');
  await field('Start · % FTP').fill('100');
  await field('End · % FTP').fill('150');
  await repeat.fill('3');
  assert.ok(await icon.isVisible());
  assert.deepEqual(await profile(), preset);
  await repeat.fill('1');
  assert.ok(await selected(/Ramp.*1:00/).isVisible());
  await click('+ Warm-up');
  await repeat.fill('2');
  assert.ok(await selected(/2 × Intervals/).isVisible());
  await repeat.fill('1');
  await page.getByRole('checkbox', { name: /Select block 1/ }).check();
  await page.getByRole('checkbox', { name: /Select block 2/ }).check();
  await click('Group');
  assert.ok(await selected(/2 × Intervals/).isVisible());
  await click('Delete');
  await click('+ Intervals');
  assert.ok(await selected(/3 × Intervals.*115%.*50%.*15:00/).isVisible());
  await click('Delete');

  await click('+ Sawtooth');
  await page.getByRole('combobox', { name: 'Cadence · rpm' }).selectOption('90');
  await click('Add message');
  await page.getByRole('textbox', { name: 'Message' }).fill('Climb!');
  await field('Seconds').fill('10');
  await click('Add');
  await field('s').fill('10');
  await minutes.fill('0');
  assert.ok(await page.getByText(/before 00:10/).isVisible());
  assert.ok(await button('Save').isDisabled());
  await click('Undo');
  await click('Undo');
  await page.reload();
  await click('Resume editing');
  assert.ok(await block.isVisible());
  assert.ok(await page.getByText('Climb!', { exact: true }).isVisible());
  await click('Ungroup');
  await click(/3 Ramp/);
  assert.equal(await page.getByRole('combobox', { name: 'Cadence · rpm' }).inputValue(), '90');
  assert.ok(await page.getByText('Climb!', { exact: true }).isVisible());
  await field('End · % FTP').fill('80');
  assert.ok(await selected(/3 Ramp.*100% → 80%/).isVisible());
  assert.ok(await button(/1 Ramp.*100% → 150%/).isVisible());
  await click('Undo');
  await click('Undo');
  assert.ok(await block.isVisible());
  await click('Save');
  await click('Settings');
  await field('FTP W').fill('250');
  await click('Done');
  await click('More actions');
  await click('Edit');
  await block.waitFor();
  await page.getByRole('radio', { name: 'Watts' }).click();
  const start = field('Start · W'), end = field('End · W');
  assert.equal(await start.inputValue(), '250');
  assert.equal(await end.inputValue(), '375');
  await start.fill('375');
  await end.fill('250');
  assert.ok(await selected(/3 × Sawtooth.*150% → 100%/).isVisible());
  assert.deepEqual(await ramps(), Array(3).fill([150, 100]));
  await click('Undo');
  await click('Undo');
  await click('+ Steady state');
  await click('▶ Save and ride');
  await page.locator('#btn-play').click();
  const target = () => page.evaluate(() => window.__shots.ride.target);
  for (let i = 0; i < 3; i++) {
    assert.equal(await target(), 250);
    await s.tick(10_250);
    assert.ok(await page.getByText('Climb!', { exact: true }).isVisible());
    await s.tick(48_750);
    assert.equal(await target(), 373);
    await s.tick(1000);
  }
  assert.equal(await target(), 188);
}

async function checkDrafts({ page, s, button, click, name }) {
  await s.open('#/builder');
  await click('+ Start blank');
  await name.fill('Lena');
  await click('+ Intervals');
  await page.getByRole('spinbutton', { name: 'Repetitions' }).fill('4');
  await click('Add message');
  await page.getByRole('textbox', { name: 'Message' }).fill('Breathe');
  await click('Add');
  // An older draft can contain an invalid message on a step that isn't selected.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((key) => key.startsWith('workout-draft-v1:'));
    const draft = JSON.parse(localStorage.getItem(key));
    const cues = draft.document.blocks[0].steps[1].texts;
    cues.push({ t: 12, msg: 'Easy\0' });
    for (let t = 20; t < 55; t += 5) cues.push({ t, msg: 'Breathe' });
    cues.push({ t: 73, msg: 'Finish\v' });
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Lena');
  assert.equal(await page.getByText(copyNotice).count(), 0);
  assert.ok(await button('Save').isDisabled());
  assert.ok(await page.getByText(/Check message 1 in block 1, step 2/).isVisible());
  await click(/2 · Recovery/);
  await page.getByRole('spinbutton', { name: 'Duration · min' }).fill('1');
  const both = /Retype the message.*before 01:00/;
  const warning = page.getByText(both);
  assert.ok(await warning.isVisible());
  assert.ok(await warning.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el === document.elementFromPoint(box.x + 1, box.y + box.height / 2);
  }));
  await button('Edit').last().click();
  assert.match(await page.locator('#cue-error').innerText(), both);
  await page.getByRole('textbox', { name: 'Message' }).fill('Finish');
  assert.ok(await button('Apply').isDisabled());
  await page.getByRole('spinbutton', { name: 'Minutes', exact: true }).fill('0');
  await click('Apply');
  await button('Edit').first().click();
  assert.ok(await button('Apply').isDisabled());
  await page.getByRole('textbox', { name: 'Message' }).fill('Easy\uFFFD');
  await click('Apply');
  assert.ok(await page.getByText('00:12', { exact: true }).isVisible());
  assert.ok(await button('Save').isEnabled());
  await name.fill('Saved locally');
  await click('Back');
  await page.evaluate(() => { Storage.prototype.getItem = () => { throw new DOMException('Denied', 'SecurityError'); }; });
  await click(/Create workout/);
  await button('+ Start blank').waitFor();
  assert.ok(await button('Resume editing').isVisible());
  await click('+ Start blank');
  assert.ok(await page.getByRole('dialog').getByText('Saved locally').isVisible());
  await click('Cancel');
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Saved locally');
  await page.reload();
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Saved locally');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
  await name.fill('Lena intervals');
  assert.match(await page.locator('#toast').innerText(), /Local draft storage unavailable/);
  await click('Rider: Lena');
  await click(/Jo/);
  await click(/Create workout/);
  assert.equal(await button('Resume editing').count(), 0);
  await click('+ Start blank');
  await name.fill('Jo recovery');
  await click('Rider: Jo');
  await click(/Lena/);
  await click(/Create workout/);
  await click('+ Start blank');
  assert.ok(await page.getByRole('dialog').getByText('Lena intervals', { exact: true }).isVisible());
  await click('Cancel');
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Lena intervals');
  assert.equal(await page.getByRole('spinbutton', { name: 'Repetitions' }).inputValue(), '4');
  assert.ok(await page.getByText('Breathe', { exact: true }).isVisible());
  await click('Save');
  await click(/Create workout/);
  assert.equal(await button('Resume editing').count(), 0);
  await click('Rider: Lena');
  await click(/Jo/);
  await click(/Create workout/);
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Jo recovery');
}

async function editOriginal({ s, click, name }) {
  await s.open('#/builder');
  await click('+ Start blank');
  await click('+ Ramp');
  await name.fill('Original');
  await click('Save');
  await click('More actions');
  await click('Edit');
  await name.fill('Variation');
}

const copyNotice = 'Saving this draft creates a new file. Existing workouts stay unchanged.';

async function checkResumedEdit(ui) {
  const { page, click, button, name } = ui;
  await editOriginal(ui);
  await click('Rider: Lena');
  await click(/Jo/);
  await click(/Create workout/);
  await click('+ Start blank');
  await name.fill('Jo recovery');
  await click('Rider: Jo');
  await click(/Lena/);
  await click(/Create workout/);
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Variation');
  assert.ok(await button('Save a copy').isVisible());
  assert.equal(await page.getByText(copyNotice).count(), 0);
  await click('Save');
  await page.locator('.wrow[data-file="My Workouts/Original.zwo"]').getByText('Variation', { exact: true }).waitFor();
  assert.equal(await page.locator('.wrow').count(), 1);
}

async function checkSavedCopy(page, original, copy) {
  const row = (title) => page.locator(`.wrow[data-file="My Workouts/${title}.zwo"]`).getByText(title, { exact: true });
  await row(copy).waitFor();
  assert.ok(await row(original).isVisible());
}

async function saveVariation({ page, click, name, button }) {
  assert.equal(await name.inputValue(), 'Variation');
  assert.equal(await button('Save a copy').count(), 0);
  assert.ok(await page.getByText(copyNotice).isVisible());
  await click('Save');
  await checkSavedCopy(page, 'Original', 'Variation');
}

async function checkMissingFolder(ui) {
  const { page, s, click, name } = ui;
  await editOriginal(ui);
  await click('Settings');
  await s.click('#tab-app');
  await page.evaluate(() => { window.__shots.missing = true; });
  await s.click('[data-act=rescan]');
  await click('Done');
  await click('Resume editing');
  assert.ok(await page.getByText(copyNotice).isVisible());
  await page.evaluate(() => { window.__shots.folder = null; });
  await click('Save');
  assert.equal(await name.inputValue(), 'Variation');
  await page.evaluate(() => { Object.assign(window.__shots, { folder: '/other', saveError: 'Disk full' }); });
  await click('Save');
  assert.equal(await page.locator('#toast').innerText(), 'Could not save: Disk full — Check free space and folder permissions, then try again.');
  await page.evaluate(() => { Object.assign(window.__shots, { folder: null, saveError: null }); });
  await click('Back');
  await click(/Create workout/);
  await click('Resume editing');
  await saveVariation(ui);
}

async function checkFolderPickedInPlanner(ui) {
  const { page, s, click } = ui;
  await editOriginal(ui);
  await click('Back');
  await s.click('[data-mode=plans]');
  await click('Settings');
  await s.click('#tab-app');
  await page.evaluate(() => { window.__shots.missing = true; });
  await s.click('[data-act=rescan]');
  await click('Done');
  await click(/Create plan/);
  await click(/Continue/);
  await click(/Continue/);
  await click(/Preview plan/);
  // The missing library was replaced at the same path.
  await click('Save plan');
  await ui.button('Start plan').waitFor();
  await click('Workouts');
  await click(/Create workout/);
  await click('Resume editing');
  await saveVariation(ui);
}

async function switchFolders({ page, s, root, click }) {
  await click('Settings');
  await s.click('#tab-app');
  // Both roots have the same relative paths and revisions.
  for (const dir of ['/other', root]) {
    await page.evaluate((dir) => { window.__shots.folder = dir; }, dir);
    await s.click('[data-act=dir]');
    await page.getByRole('dialog').getByText(dir, { exact: true }).waitFor();
  }
  await click('Done');
}

async function checkFolderChange(ui) {
  const { page, s, click, button, name } = ui;
  await editOriginal(ui);
  await click('Back');
  await switchFolders(ui);
  await click('+ Create workout');
  await click('Resume editing');
  await saveVariation(ui);
  await page.evaluate(() => { window.__shots.loadDelay = 2000; });
  await button('More actions').first().click();
  await click('Edit');
  await click('+ Start blank');
  await name.fill('New draft');
  await s.tick(2500);
  assert.equal(await name.inputValue(), 'New draft');
}

async function checkRestart(ui) {
  const { page, click, button, name } = ui;
  await editOriginal(ui);
  await click('Back');
  await click('+ Create workout');
  await click('Resume editing');
  assert.ok(await button('Save a copy').isVisible());
  await click('Back');
  await page.evaluate(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
  });
  await switchFolders(ui);
  await page.reload();
  await click('+ Create workout');
  await click('Resume editing');
  assert.equal(await name.inputValue(), 'Variation');
  assert.equal(await button('Save a copy').count(), 0);
  assert.ok(await page.getByText(copyNotice).isVisible());
}

async function checkReloadedEdit(browser, base, language) {
  // The mock starts fresh on reload, so include the original in both scans.
  const fixture = loadFixture();
  const id = 'My Workouts', file = id + '/Original.zwo';
  const document = { name: 'Original', blocks: [newBlock('ramp')] };
  const workout = { name: document.name, ...expand(document.blocks) };
  fixture.workouts[file] = { file, workout, editor: { document, source: { file, revision: 'original' } } };
  fixture.library.plans.push({ id, name: id, count: 1, kind: 'collection', workouts: [{
    file, name: document.name, title: document.name, duration: 300, built: true, profile: [[300, .75, 1]], tss: 6, zone: 3,
  }] });
  const theme = language === 'de' ? 'dark' : 'light';
  const { page, context, errors } = await newShotPage(browser, { base, theme, fixture, viewport: [1400, 900],
    tweakRider: (p) => Object.assign(p.settings, { language, mode: 'workouts' }),
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, theme);
  const act = (a) => s.click('[data-act="' + a + '"]');
  const name = page.locator('[data-field=name]');
  const notice = {
    en: copyNotice,
    de: 'Beim Speichern dieses Entwurfs entsteht eine neue Datei. Bestehende Workouts bleiben unverändert.',
    fr: 'Ce brouillon sera enregistré dans un nouveau fichier. Les séances existantes resteront inchangées.',
  }[language];
  await s.open('#/builder/' + encodeURIComponent(file));
  await page.locator('[data-field=min]').fill('1');
  await page.reload();
  await act('resume');
  assert.equal(await name.inputValue(), 'Original');
  assert.ok(await page.getByText(notice).isVisible());
  await act('saveRide');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Original (2)', { exact: true }).waitFor();
  await s.key('Escape');
  assert.ok(await page.locator('#ride').isHidden());
  const loadOriginal = () => page.evaluate((file) => window.__TAURI__.core.invoke('load_workout', { file }), file);
  assert.deepEqual(await loadOriginal(), fixture.workouts[file]);
  const library = await page.evaluate(() => window.__TAURI__.core.invoke('scan_library'));
  assert.deepEqual(library.plans.find((p) => p.id === id).workouts.map((w) => w.file), [file]);
  assert.equal(await name.inputValue(), 'Original');
  assert.equal(await page.locator('[data-field=min]').inputValue(), '1');
  await name.fill('Variation');
  await page.reload();
  await act('resume');
  assert.equal(await name.inputValue(), 'Variation');
  assert.ok(await page.getByText(notice).isVisible());
  await act('save');
  await checkSavedCopy(page, 'Original', 'Variation');

  await s.open('#/builder/' + encodeURIComponent(file));
  await page.locator('[data-field=min]').fill('1');
  // Even a matching source in old or malformed storage cannot authorize an overwrite.
  await page.evaluate(({ root, source }) => {
    const key = 'workout-draft-v1:p_lena';
    const draft = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...draft, root, source, editing: 0 }));
  }, { root: fixture.library.root, source: fixture.workouts[file].editor.source });
  await page.reload();
  await act('resume');
  assert.ok(await page.getByText(notice).isVisible());
  await act('saveRide');
  await s.click('#modal [data-r="1"]');
  await page.locator('#btn-play').click();
  await s.tick(62_000);
  const history = await page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile.history);
  assert.equal(history[0].file, 'My Workouts/Original (2).zwo');
  assert.deepEqual(await loadOriginal(), fixture.workouts[file]);
  assert.deepEqual(errors, []);
  await context.close();
}

async function checkPlanCopy({ page, s, click, name }) {
  const progress = page.getByText('4 done · 0 skipped · 14 to go');
  await s.open('#/plan/base-builder-6wk');
  assert.ok(await progress.isVisible());
  await page.getByRole('button', { name: 'More actions' }).first().click();
  await page.getByRole('button', { name: 'Edit a copy' }).click();
  assert.match(await page.getByRole('dialog').innerText(), /Other XML details may be lost/);
  await click('Edit a copy');
  assert.equal(await name.inputValue(), 'Aerobic Foundation (copy)');
  // A loose file has taken the next name since the editor opened.
  await page.evaluate(() => {
    const { invoke } = window.__TAURI__.core;
    window.__TAURI__.core.invoke = async (cmd, args) => {
      const result = await invoke(cmd, args);
      if (cmd !== 'scan_library') return result;
      window.__TAURI__.core.invoke = invoke;
      const loose = { ...result.plans[0].workouts[0], file: 'ride.zwo', name: 'Aerobic Foundation (2)', title: 'ride' };
      return { ...result, singles: [...result.singles, loose] };
    };
  });
  await name.fill('Aerobic Foundation');
  await click('Save');
  assert.ok(await page.getByRole('dialog').getByText('Aerobic Foundation (3)', { exact: true }).isVisible());
  await click('Cancel');
  await name.fill('Shorter');
  await click('Save');
  await s.click('[data-mode=plans]');
  await page.getByRole('link', { name: 'Base Builder 6wk', exact: true }).click();
  await progress.waitFor();
  assert.equal(await page.getByText('Aerobic Foundation', { exact: true }).count(), 4);

  await s.click('[data-mode=workouts]');
  await page.getByText('Shorter', { exact: true }).waitFor();
  await click('More actions');
  await click('Edit');
  await name.fill('Shorter again');
  await click('Back');
  await click('Folder actions');
  await s.click('[data-act=set-kind][data-kind=plan]');
  await page.getByRole('heading', { name: 'My Workouts', level: 1 }).waitFor();
  await s.click('[data-mode=workouts]');
  await click('+ Create workout');
  await click('Resume editing');
  assert.equal(await page.getByRole('button', { name: 'Save a copy' }).count(), 0);
  assert.ok(await page.getByText(copyNotice).isVisible());
  await click('Save');
  await checkSavedCopy(page, 'Shorter', 'Shorter again');
}

async function checkPowerUnits(browser, base) {
  const other = { ...rider(), id: 'p_jo', name: 'Jo' };
  other.settings.mode = 'workouts';
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'light',
    fixture: { ...loadFixture(), otherProfiles: [other] },
    tweakRider: (p) => Object.assign(p.settings, { mode: 'workouts', ftp: 250 }),
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'light');
  const click = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
  const percent = page.getByRole('radio', { name: '% FTP' });
  const watts = page.getByRole('radio', { name: 'Watts' });
  const time = page.getByRole('radio', { name: 'Time' });
  const blocks = page.getByRole('radio', { name: 'Blocks' });
  await s.open('#/builder');
  await click('+ Start blank');
  await watts.click();
  await watts.press('Tab');
  assert.ok(await time.isChecked() && await time.evaluate((el) => el.matches(':focus-visible')));
  await time.press('ArrowLeft');
  assert.ok(await blocks.isChecked());
  await click('Rider: Lena');
  await click(/Jo/);
  await click(/Create workout/);
  await click('+ Start blank');
  assert.ok(await percent.isChecked());
  assert.ok(await time.isChecked());
  await click('Rider: Jo');
  await click(/Lena/);
  await click(/Create workout/);
  const tempo = page.getByRole('radio', { name: 'Tempo' });
  const easy = page.getByRole('radio', { name: 'Easy', exact: true });
  const duration = page.getByRole('slider', { name: /Duration/ });
  await tempo.check();
  await easy.check();
  await duration.press('ArrowRight');
  await click('Show suggestions');
  await page.getByRole('button', { name: /Option 1 · Tempo/i }).waitFor();
  await click(/Back/);
  await click(/Create workout/);
  assert.ok(await tempo.isChecked());
  assert.ok(await easy.isChecked());
  assert.equal(await duration.inputValue(), '65');
  assert.equal(await page.getByRole('spinbutton', { name: /Duration/ }).inputValue(), '65');
  await click('Resume editing');
  assert.ok(await watts.isChecked());
  assert.ok(await blocks.isChecked());

  await click('+ Ramp');
  const field = (name) => page.getByRole('spinbutton', { name, exact: true });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const mac = await page.locator('html').getAttribute('data-os') === 'mac';
  for (const [action, keys] of Object.entries({
    Undo: ['Z'], Redo: ['Shift+Z', 'Y'], Copy: ['C'], Paste: ['V'], Duplicate: ['D'], Save: ['S'],
  })) {
    const control = page.getByRole('button', { name: action, exact: true });
    const title = await control.getAttribute('title');
    const shortcuts = await control.getAttribute('aria-keyshortcuts');
    for (const key of keys) {
      assert.ok(title?.includes(mac ? '⌘' + (key === 'Shift+Z' ? '⇧Z' : key) : 'Ctrl+' + key), action);
      assert.ok(shortcuts?.split(' ').includes((mac ? 'Meta+' : 'Control+') + key), action);
    }
  }
  const start = field('Start · W'), end = field('End · W');
  // cadence: no target or 30–130 rpm in 5 rpm steps
  const cadence = page.getByRole('combobox', { name: 'Cadence · rpm' });
  const rpm = Array.from({ length: 21 }, (_, k) => String(30 + 5 * k));
  assert.deepEqual(await cadence.locator('option').evaluateAll((o) => o.map((x) => x.value)), ['', ...rpm]);
  assert.equal(await cadence.locator('option').first().innerText(), 'No target');
  await cadence.selectOption('95');
  assert.equal(await cadence.inputValue(), '95');
  await cadence.selectOption('');
  await start.fill('0');
  await end.fill('1250');
  assert.ok(await save.isEnabled());
  for (const invalid of ['-1', '1251', '275.5']) {
    await end.fill(invalid);
    await percent.click();
    assert.ok(await save.isDisabled());
    assert.equal(await end.inputValue(), invalid);
    assert.equal(await page.getByText(/NaN/).count(), 0);
  }
  await end.fill('275');
  assert.ok(await save.isEnabled());
  assert.equal(await page.getByRole('status', { name: 'End · % FTP' }).textContent(), '110%');
  await percent.click();
  const startPct = field('Start · % FTP');
  await startPct.fill('500.00001');
  await watts.click();
  assert.ok(await save.isDisabled());
  assert.equal(await startPct.inputValue(), '500.00001');
  await startPct.fill('500');
  await startPct.press('Tab');
  assert.ok(await save.isEnabled());
  await startPct.fill('77.77777');
  assert.equal(await page.getByRole('status', { name: 'Start · W' }).textContent(), '194 W');
  for (let n = 0; n < 3; n++) {
    await watts.click();
    await percent.click();
  }
  assert.equal(await startPct.inputValue(), '77.77777');
  await click('Undo');
  assert.equal(await startPct.inputValue(), '500');
  await click('Redo');
  assert.equal(await startPct.inputValue(), '77.77777');
  await click('+ Free ride');
  await watts.click();
  assert.equal(await page.getByRole('spinbutton', { name: /· (W|% FTP)$/ }).count(), 0);
  await save.click();
  await click('Settings');
  await field('FTP W').fill('270');
  await click('Done');
  await click('More actions');
  await click('Edit');
  assert.equal(await end.inputValue(), '297');
  assert.equal(await start.inputValue(), '210');
  await percent.click();
  assert.equal(await startPct.inputValue(), '77.77777');
  assert.deepEqual(errors, []);
  await context.close();
}

async function checkCadenceRange(browser, base) {
  const fixture = loadFixture();
  const file = 'My Workouts/Imported cadence.zwo';
  const document = {
    name: 'Imported cadence',
    blocks: [{ repeat: 1, steps: [{ type: 'steady', duration: 300, p0: .7, p1: .7, cadence: null, cadenceLow: 80, cadenceHigh: 100, texts: [] }] }],
  };
  fixture.workouts[file] = {
    file, editor: { document, source: { file, revision: 'imported' } },
    workout: { name: document.name, duration: 300,
      segments: [{ type: 'steady', start: 0, duration: 300, p0: .7, p1: .7, cadenceLow: 80, cadenceHigh: 100, texts: [] }] },
  };
  fixture.library.plans.push({ id: 'My Workouts', name: 'My Workouts', count: 1, kind: 'collection',
    workouts: [{ file, name: document.name, title: document.name, duration: 300, tss: 5, zone: 2, profile: [[300, .7, .7]] }] });
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'light', fixture,
    tweakRider: (p) => { p.settings.mode = 'workouts'; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'light');
  try {
    await s.open('#/builder/' + encodeURIComponent(file));
    const cadence = page.locator('[data-field=cadence]');
    assert.equal(await cadence.inputValue(), '80–100');
    assert.equal(await cadence.locator('option:checked').innerText(), '80–100');
    await cadence.selectOption('');
    assert.equal(await cadence.inputValue(), '');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(() => location.hash === '#/');
    const saved = await page.evaluate((file) => window.__TAURI__.core.invoke('load_workout', { file }), file);
    const step = saved.editor.document.blocks[0].steps[0];
    assert.equal(step.cadence, null);
    assert.ok(!('cadenceLow' in step));
    assert.ok(!('cadenceHigh' in step));
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  } finally { await context.close(); }
}

async function checkMessages(browser, base) {
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'dark', fixture: loadFixture(),
    viewport: [900, 640], tweakRider: (p) => { p.settings.mode = 'workouts'; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'dark');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const field = (name) => page.getByRole('spinbutton', { name, exact: true });
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  const chartVisible = async (...items) => {
    const top = await page.getByRole('banner').boundingBox();
    for (const item of [page.locator('.b-chart .diagram-svg'), page.locator(':focus'), ...items]) {
      const box = await item.boundingBox();
      assert.ok(box && box.y >= top.y + top.height && box.y + box.height <= page.viewportSize().height, String(item));
    }
  };
  await s.open('#/builder');
  await click('+ Start blank');
  await click('+ Steady state');
  await click('Add message');
  await chartVisible();
  for (const radio of await page.locator('.b-overview').getByRole('radio').all()) await radio.focus();
  assert.ok((await page.locator('.b-compose').boundingBox()).y < (await page.locator('.b-notes').boundingBox()).y);
  assert.ok(await message.evaluate((el) => el === document.activeElement));
  assert.equal(await field('Minutes').inputValue(), '00');
  assert.equal(await field('Seconds').inputValue(), '00');
  await message.fill('  ');
  assert.ok(await button('Add').isDisabled());
  assert.equal(await message.getAttribute('aria-invalid'), 'true');
  await message.fill('Discard me');
  assert.equal(await button('Cancel').getAttribute('aria-keyshortcuts'), 'Escape');
  await message.press('Escape');
  assert.equal(await page.getByText('Discard me').count(), 0);
  await chartVisible();
  await click('Add message');
  await message.fill('Go!');
  await click('Add');
  assert.ok(await page.getByText('00:00', { exact: true }).isVisible());
  assert.ok(await page.getByText('Go!', { exact: true }).isVisible());
  await click('Undo');
  assert.equal(await page.getByText('Go!').count(), 0);
  await click('Redo');
  assert.ok(await page.getByText('Go!', { exact: true }).isVisible());
  const canSave = async (enabled) => {
    for (const name of ['Save', '▶ Save and ride']) assert.equal(await button(name).isEnabled(), enabled);
  };
  for (const reminder of ['Relax', 'Breathe', 'Drink']) {
    await click('Add message');
    await message.fill(reminder);
    await message.press('Enter');
  }
  await click('Add message');
  await message.fill('Finish strong');
  await field('Seconds').fill('0.0000001');
  await click('Add');
  assert.ok(await page.getByText('00:00.0000001', { exact: true }).isVisible());
  await button('Edit').last().click();
  assert.equal(await field('Seconds').inputValue(), '00.0000001');
  await field('Minutes').fill('4');
  await field('Seconds').fill('59.9999999');
  await click('Apply');
  await chartVisible();
  await button('Edit').last().click();
  assert.equal(await field('Seconds').inputValue(), '59.9999999');
  await field('Seconds').fill('30');
  await click('Apply');
  await canSave(true);
  await field('Duration · min').fill('');
  assert.equal(await page.getByText(/NaN/).count(), 0);
  await field('Duration · min').fill('3');
  assert.ok(await page.getByText('Finish strong', { exact: true }).isVisible());
  assert.ok(await page.getByText('04:30', { exact: true }).isVisible());
  const error = page.getByText(/before 03:00/);
  await chartVisible(error);
  assert.ok(await error.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el === document.elementFromPoint(box.x + 1, box.y + box.height / 2);
  }));
  await canSave(false);
  await button('Remove').last().click();
  await canSave(true);
  await click('Undo');
  await canSave(false);
  await button('Edit').last().click();
  await chartVisible();
  assert.equal(await message.inputValue(), 'Finish strong');
  await message.fill('Discard me');
  await click('Cancel');
  assert.ok(await page.getByText('Finish strong', { exact: true }).isVisible());
  await button('Edit').last().click();
  await field('Minutes').fill('3');
  await field('Seconds').fill('0');
  assert.ok(await button('Apply').isDisabled());
  assert.equal(await field('Minutes').getAttribute('aria-invalid'), 'true');
  await chartVisible();
  await field('Minutes').fill('2');
  await field('Seconds').fill('60');
  assert.ok(await button('Apply').isDisabled());
  assert.equal(await field('Seconds').getAttribute('aria-invalid'), 'true');
  await field('Seconds').fill('59');
  assert.equal(await field('Seconds').getAttribute('aria-invalid'), 'false');
  await click('Apply');
  assert.ok(await page.getByText('02:59', { exact: true }).isVisible());
  await canSave(true);
  await click('Undo');
  assert.ok(await page.getByText('04:30', { exact: true }).isVisible());
  await canSave(false);
  await click('Redo');
  await canSave(true);

  while (await button('Remove').count() > 1) await button('Remove').last().click();
  await field('s').fill('12');
  await field('Duration · min').fill('0');
  await field('Repetitions').fill('2');
  assert.ok(await page.getByText(/every repetition.*Ungroup/).isVisible());
  await click('Ungroup');
  const second = page.getByRole('button', { name: /2 Steady state/ });
  await second.click();
  assert.ok(await page.getByText('Go!', { exact: true }).isVisible());
  await click('Edit');
  await message.fill('Last one!');
  await field('Seconds').fill('2');
  await click('Apply');
  await click('Save');
  await click('More actions');
  await click('Edit');
  await page.getByText('Go!', { exact: true }).waitFor();
  assert.equal(await page.getByText('Last one!').count(), 0);
  await second.click();
  assert.ok(await page.getByText('Last one!', { exact: true }).isVisible());
  assert.ok(await page.getByText('00:02', { exact: true }).isVisible());
  await click('▶ Save and ride');
  await page.locator('#btn-play').click();
  await s.tick(2500);
  assert.ok(await page.getByText('Go!', { exact: true }).isVisible());
  await s.tick(11000);
  assert.equal(await page.getByText('Last one!').count(), 0);
  await s.tick(1000);
  assert.ok(await page.getByText('Last one!', { exact: true }).isVisible());
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  await context.close();
}

async function checkCopyOnly(browser, base) {
  const builderFolder = 'MY WORKOUTS';
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'light', fixture: { ...loadFixture(), builderFolder },
    tweakRider: (p) => { p.settings.mode = 'workouts'; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'light');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const name = page.getByRole('textbox', { name: 'Name' });
  await s.open('#/builder');
  await click('+ Start blank');
  await name.fill('Original');
  await click('+ Steady state');
  await click('Save');
  await click('More actions');
  await click('Edit');
  await name.fill('Revised');
  // The folder becomes a plan while the editor is open.
  await page.evaluate((folder) => {
    const { invoke } = window.__TAURI__.core;
    window.__TAURI__.core.invoke = async (cmd, args) => {
      const result = await invoke(cmd, args);
      if (cmd === 'scan_library') result.plans.find((p) => p.id === folder).kind = 'plan';
      if (cmd === 'load_workout') result.editor = null;
      return result;
    };
  }, builderFolder);
  await click('Save');
  await page.getByRole('dialog').getByText(/Save a copy as “Revised”/).waitFor();
  await click('Cancel');
  await click('Back');
  await click('Folder actions');
  await s.click('[data-act=set-kind][data-kind=plan]');
  await page.getByRole('heading', { name: 'My Workouts', level: 1 }).waitFor();
  await s.click('[data-mode=workouts]');
  await click('+ Create workout');
  await click('Resume editing');
  assert.equal(await button('Save a copy').count(), 0);
  await click('Save');
  await page.getByText('Revised', { exact: true }).waitFor();
  assert.ok(await page.getByText('Original', { exact: true }).isVisible());
  await button('More actions').first().click();
  await click('Edit a copy');
  await page.getByRole('dialog').getByText(/Other XML details may be lost/).waitFor();
  await click('Edit a copy');
  assert.match(await name.inputValue(), / \(copy\)$/);
  assert.equal(await button('Save a copy').count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  await context.close();
}

async function checkSaving(browser, base, language) {
  const fixture = loadFixture();
  const original = 'Golden Zone', file = 'My Workouts/Golden Zone.zwo';
  if (language === 'fr') Object.assign(fixture.library, { plans: [], singles: [], exists: false });
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'light', fixture,
    viewport: [1400, 900], tweakRider(p) {
      p.history = [{ ...p.history[0], file, title: original, plan: null }];
      p.favorites = [file];
      Object.assign(p.settings, { language, mode: 'workouts', ftp: 250 });
    },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'light');
  const act = (a) => s.click('[data-act="' + a + '"]');
  const name = page.getByRole('textbox', { name: language === 'fr' ? 'Nom' : 'Name' });
  const title = 'Golden Zone: Sweet Spot 3x10min';
  async function resumeDraft(expectedTitle) {
    await act('back');
    await act('create-workout');
    await act('resume');
    assert.equal(await name.inputValue(), expectedTitle);
  }
  const [copy, changed, retry, kept, unsupported, more] = {
    en: ['Save a copy', 'Workout changed outside the editor', 'try again', 'Your edits were saved', 'another local folder', 'More actions'],
    de: ['Kopie speichern', 'Workout wurde außerhalb des Editors geändert', 'erneut', 'Deine Änderungen wurden gespeichert', 'anderen lokalen Ordner', 'Weitere Aktionen'],
    fr: ['Enregistrer une copie', 'Séance modifiée en dehors de l’éditeur', 'réessayez', 'Vos modifications ont été enregistrées', 'autre dossier local', 'Plus d’actions'],
  }[language];
  await s.open('#/builder');
  await act('blank');
  await name.fill(original);
  await s.click('[data-type=steady]');
  await page.locator('[data-field=min]').fill('1');
  await page.locator('[data-field=p0]').fill('90');
  const titleError = {
    en: 'Retype the title to remove characters that ZWO files don’t support.',
    de: 'Gib den Titel neu ein, um Zeichen zu entfernen, die ZWO-Dateien nicht unterstützen.',
    fr: 'Retapez le titre pour retirer les caractères incompatibles avec les fichiers ZWO.',
  }[language];
  await name.fill(original + '\v');
  assert.ok(await page.getByText(titleError).isVisible());
  assert.equal(await name.getAttribute('aria-invalid'), 'true');
  assert.ok(await page.isDisabled('[data-act=save]'));
  assert.ok(await page.isDisabled('[data-act=saveRide]'));
  await act('cue');
  const message = page.locator('[name=message]');
  const seconds = page.locator('[name=seconds]');
  const messageError = {
    en: 'Retype the message to remove characters that ZWO files don’t support.',
    de: 'Gib den Hinweis neu ein, um Zeichen zu entfernen, die ZWO-Dateien nicht unterstützen.',
    fr: 'Retapez le message pour retirer les caractères incompatibles avec les fichiers ZWO.',
  }[language];
  await seconds.fill('15');
  await message.fill('\vAllez 🚲 & <go>!');
  assert.ok(await page.getByText(messageError).isVisible());
  assert.equal(await message.getAttribute('aria-invalid'), 'true');
  assert.ok(await page.isDisabled('[data-act=applyCue]'));
  await message.fill('Allez 🚲 & <go>!');
  assert.equal(await seconds.inputValue(), '15');
  await act('applyCue');
  assert.ok(await page.isDisabled('[data-act=saveRide]'));
  await name.fill(original);
  assert.ok(await page.getByText(titleError).isHidden());
  assert.ok(await page.isEnabled('[data-act=saveRide]'));
  await page.evaluate(() => {
    const { invoke } = window.__TAURI__.core;
    let cancelPicker = true;
    window.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd === 'pick_zwo_dir' && cancelPicker) { cancelPicker = false; return null; }
      if (cmd === 'save_workout' && window.__shots.error) throw window.__shots.error;
      if (cmd === 'save_workout' && args.source && window.__shots.recovery) {
        return { ...await invoke(cmd, args), recovery: window.__shots.recovery };
      }
      return invoke(cmd, args);
    };
  });
  if (language === 'fr') {
    await act('saveRide');
    assert.equal(await name.inputValue(), original);
    assert.ok(await page.locator('#ride').isHidden());
  }
  for (const [error, detail] of [
    ['Disk full', 'Disk full'], ['Permission denied', 'Permission denied'],
    ['Cannot publish workout safely.', unsupported],
  ]) {
    await page.evaluate((e) => { window.__shots.error = e; }, error);
    await act('saveRide');
    const text = await page.locator('#toast').innerText();
    assert.ok(text.includes(detail) && text.includes(retry), text);
    assert.ok(await page.locator('#ride').isHidden());
    assert.equal(await page.evaluate(() => window.__shots.ride.target), null);
  }
  await page.evaluate(() => { delete window.__shots.error; });
  await resumeDraft(original);
  await act('save');
  await page.getByRole('button', { name: more }).click();
  await act('build');
  const dialog = page.getByRole('dialog');
  assert.ok(await page.getByText('Allez 🚲 & <go>!', { exact: true }).isVisible());
  assert.ok(await page.getByText('00:15', { exact: true }).isVisible());
  await name.fill(title);
  await page.evaluate(() => { window.__shots.error = 'Cannot publish workout safely.'; });
  await act('saveRide');
  assert.ok((await page.locator('#toast').innerText()).includes(unsupported));
  assert.ok(await page.locator('#ride').isHidden());
  await resumeDraft(title);
  const recovery = 'My Workouts/' + 'W'.repeat(100) + '.recovery';
  await page.evaluate((path) => { delete window.__shots.error; window.__shots.recovery = path; }, recovery);
  await act('save');
  await dialog.getByText(kept, { exact: false }).waitFor();
  assert.equal(await dialog.getByRole('heading').innerText(), {
    en: 'Workout saved', de: 'Workout gespeichert', fr: 'Séance enregistrée',
  }[language]);
  assert.ok((await dialog.innerText()).includes(recovery));
  await dialog.getByRole('button', { name: 'OK' }).click();
  await page.getByText(title, { exact: true }).waitFor();
  const profile = await page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  assert.deepEqual(profile.favorites, [file]);
  assert.equal(profile.history[0].file, file);
  assert.equal(await page.evaluate(async (file) =>
    (await window.__TAURI__.core.invoke('load_workout', { file })).workout.name, file), title);
  await page.getByRole('button', { name: more }).click();
  await act('build');
  const confirm = () => dialog.getByRole('button', { name: copy }).click();
  await page.getByRole('button', { name: copy }).click();
  await dialog.getByText(title + ' (2)').waitFor();
  await confirm();
  await page.getByText(title + ' (2)', { exact: true }).filter({ visible: true }).waitFor();
  await page.locator('.wrow').filter({ has: page.getByText(title, { exact: true }) })
    .getByRole('button', { name: more }).click();
  await act('build');
  assert.equal(await name.inputValue(), title);
  await page.evaluate((path) => { window.__shots.error = 'Original workout kept at ' + path; }, recovery);
  await act('saveRide');
  await dialog.getByText(recovery, { exact: false }).waitFor();
  assert.equal(await dialog.getByRole('heading').innerText(), {
    en: 'Could not restore the original workout',
    de: 'Das ursprüngliche Workout konnte nicht wiederhergestellt werden',
    fr: 'Impossible de restaurer la séance d’origine',
  }[language]);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await dialog.getByRole('button', { name: 'OK' }).click();
  assert.equal(await name.inputValue(), title);
  await page.evaluate(() => { delete window.__shots.error; });
  // The library goes offline after publication and reopening would return different targets.
  await page.evaluate(() => {
    const { invoke } = window.__TAURI__.core;
    window.__TAURI__.core.invoke = async (cmd, args) => {
      if (cmd === 'save_workout' && args.source) throw 'Workout changed. Save a copy.';
      const result = await invoke(cmd, args);
      if (cmd === 'save_workout') {
        result.file = 'My Workouts/Golden Zone_ Sweet Spot 3x10min (3).zwo';
        window.__shots.scanError = 'Library offline';
      }
      if (cmd === 'load_workout') Object.assign(result.workout.segments[0], { p0: 0.4, p1: 0.4 });
      return result;
    };
  });
  await act('saveRide');
  await dialog.getByText(changed).waitFor();
  await dialog.getByText(title + ' (3)', { exact: false }).waitFor();
  await s.key('Escape');
  assert.equal(await name.inputValue(), title);
  assert.ok(await page.locator('#ride').isHidden());
  assert.equal(await page.evaluate(() => window.__shots.ride.target), null);
  await act('saveRide');
  await confirm();
  const saved = title + ' (3)';
  await page.getByRole('heading', { name: saved }).waitFor();
  assert.equal(await page.evaluate(() => window.__shots.ride.target), 225);
  await page.locator('#btn-play').click();
  await s.tick(62_000);
  await dialog.getByRole('heading', { name: saved, exact: true }).waitFor();
  const history = await page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile.history);
  assert.equal(history.length, 2);
  assert.equal(history[0].title, saved);
  assert.equal(history[0].file, 'My Workouts/Golden Zone_ Sweet Spot 3x10min (3).zwo');
  assert.equal(history[0].plan, null);
  assert.equal(history[0].completed, true);
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  await context.close();
}

async function checkSidebar(s) {
  const { page } = s;
  const side = page.locator('.wk-side');
  const plans = side.getByRole('button', { name: 'Plans', exact: true });
  const collections = side.getByRole('button', { name: 'Collections', exact: true });
  const checkGroup = async (button, expanded) => {
    assert.equal(await button.getAttribute('aria-expanded'), String(expanded));
    const list = page.locator('#' + await button.getAttribute('aria-controls'));
    assert.equal(await list.isVisible(), expanded);
  };
  await checkGroup(plans, true);
  await checkGroup(collections, true);
  await s.click('[data-folder="lunch-break-rides"]');
  await page.fill('#wk-q', 'tempo');
  await s.click('#wk-dur [data-v="60"]');
  await s.click('#wk-zones [data-z="3"]');
  await page.selectOption('#wk-sort', 'tss');
  const checkFilters = async () => {
    assert.equal(await side.locator('.wk-folder.on').getAttribute('data-folder'), 'lunch-break-rides');
    assert.equal(await page.inputValue('#wk-q'), 'tempo');
    assert.equal(await page.getAttribute('#wk-dur [aria-checked=true]', 'data-v'), '60');
    assert.equal(await page.getAttribute('#wk-zones .on', 'data-z'), '3');
    assert.equal(await page.inputValue('#wk-sort'), 'tss');
    assert.equal(await page.locator('#wk-list .wrow').getAttribute('data-file'), 'lunch-break-rides/Tempo_Surges.zwo');
  };
  await plans.press('Enter');
  await checkGroup(plans, false);
  await s.key('Tab');
  await s.key('Space');
  await checkGroup(collections, false);
  await checkFilters();
  await s.click('[data-act="create-workout"]');
  await s.click('[data-act="back"]');
  await checkGroup(plans, false);
  await checkGroup(collections, false);
  await collections.press('Enter');
  await plans.press('Space');
  await checkGroup(plans, true);
  await checkGroup(collections, true);
  await checkFilters();
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder.mjs').chromium.launch();
try {
  await checkBuilder(browser, server.base, checkGrouping);
  await checkBuilder(browser, server.base, checkShortcuts);
  await checkBuilder(browser, server.base, checkFolderPickedInPlanner);
  await checkBuilder(browser, server.base, checkSawtooth);
  await checkBuilder(browser, server.base, checkRestart);
  await checkBuilder(browser, server.base, checkPlanCopy, { theme: 'dark', mode: 'plans' });
  await checkBuilder(browser, server.base, checkMissingFolder);
  await checkBuilder(browser, server.base, checkFolderChange);
  const other = { ...rider(), id: 'p_jo', name: 'Jo' };
  other.settings.mode = 'workouts';
  await checkBuilder(browser, server.base, checkResumedEdit, { otherProfiles: [other] });
  await checkBuilder(browser, server.base, checkDrafts, { otherProfiles: [other] });
  await checkMessages(browser, server.base);
  await checkPowerUnits(browser, server.base);
  await checkCadenceRange(browser, server.base);
  await checkCopyOnly(browser, server.base);
  for (const language of ['en', 'de', 'fr']) {
    await checkReloadedEdit(browser, server.base, language);
    await checkSaving(browser, server.base, language);
    const fixture = loadFixture();
    const template = fixture.library.plans[0].workouts[0].file;
    if (language === 'en') fixture.workouts[template].workout.segments[0].texts = [{ t: 0, msg: 'First\nSecond' }];
    if (language === 'fr') Object.assign(fixture.library, { plans: [], singles: [], exists: false });
    const theme = language === 'de' ? 'dark' : 'light';
    const { page, context, errors } = await newShotPage(browser, { base: server.base, theme, fixture,
      viewport: language === 'en' ? [1360, 880] : [900, 640],
      tweakRider: (p) => Object.assign(p.settings, { language, mode: 'workouts' }),
    });
    const s = helpers(page, server.base, theme);
    let dataRequests = 0;
    await context.route((url) => !url.href.startsWith(server.base), (route) => {
      errors.push('External request: ' + route.request().url());
      return route.abort();
    });
    const checkMock = async () => assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
    page.on('request', (req) => { if (req.url().endsWith('/engine/data.json')) dataRequests++; });
    page.setDefaultTimeout(5000);
    const act = (a) => s.click('[data-act="' + a + '"]');
    const field = (k) => page.locator('[data-field="' + k + '"]');
    const checkWidth = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await s.open();
    if (language === 'en') await checkSidebar(s);
    await act('create-workout');
    if (language === 'en') {
      await act('template');
      await s.click(`[data-act=import][data-file="${template}"]`);
      await s.click('#modal [data-r="1"]');
      await page.waitForSelector('.b-block');
      assert.equal(await page.locator('[data-act=saveAs]').count(), 0);
      await field('min').fill('62');
      await act('editCue');
      await page.getByRole('spinbutton', { name: 'Minutes' }).fill('61');
      await page.getByRole('spinbutton', { name: 'Seconds' }).fill('15.5');
      await page.getByRole('button', { name: 'Apply' }).click();
      assert.equal(await page.getByText(/^First/).textContent(), 'First\nSecond');
      assert.ok(await page.getByText('1:01:15.5', { exact: true }).isVisible());
      await field('min').fill('60');
      assert.ok(await page.getByText(/before 1:00:00/).isVisible());
      await s.click('.b-head [data-act=back]');
      await act('create-workout');
      await act('blank');
      await s.click('#modal [data-r="1"]');
      await page.waitForSelector('.b-empty');
      assert.ok(await page.isDisabled('.b-head [data-act=save]'));
      await s.click('[data-type=steady]');
      await s.click('[data-type=cooldown]');
      const handles = page.locator('.b-handle');
      await handles.first().dragTo(handles.last());
      assert.equal(await field('p0').inputValue(), '75');
      const graph = page.locator('.b-chart .seg').last();
      const box = await graph.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 25, { steps: 4 });
      await page.mouse.up();
      assert.ok(Number(await field('p0').inputValue()) > 75);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 95, y, { steps: 4 });
      await page.mouse.up();
      assert.ok(Number(await field('min').inputValue()) > 5);
      await s.click('.b-head [data-act=back]');
      await act('create-workout');
    }
    await s.click('.b-generator summary');
    await page.check('[name=category][value=sweetspot]');
    assert.equal(dataRequests, 0);
    await act('generate');
    await page.waitForSelector('.b-option');
    assert.equal(dataRequests, 1);
    const titles = await page.locator('.b-option').getByRole('heading').allTextContents();
    assert.equal(new Set(titles).size, titles.length);
    assert.match(titles[0], /^.+: Sweet Spot .+/);
    await checkWidth();
    await act('use');
    if (language === 'en') await s.click('#modal [data-r="1"]');
    assert.equal(await field('name').inputValue(), titles[0]);
    await checkWidth();
    await s.click('.b-overview summary');
    await page.waitForSelector('.b-extra .zones-bar');
    const name = language === 'fr' ? titles[0] : 'Tempo & <cadence> ' + language;
    if (language !== 'fr') await field('name').fill(name);
    await s.click('[data-type="intervals"]');
    await field('repeat').fill('4');
    const [unit, watts, power, percent] = {
      en: ['Power unit', 'Watts', 'Power', '100%'],
      de: ['Leistungseinheit', 'Watt', 'Leistung', '100 %'],
      fr: ['Unité de puissance', 'Watts', 'Puissance', '100 %'],
    }[language];
    const units = page.getByRole('radiogroup', { name: unit });
    const percentButton = units.getByRole('radio', { name: '% FTP' });
    const wattButton = units.getByRole('radio', { name: watts });
    assert.ok(await percentButton.isChecked());
    await percentButton.press('ArrowRight');
    assert.ok(await wattButton.isChecked());
    assert.ok(await wattButton.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
    assert.equal(await page.getByRole('spinbutton', { name: power }).count(), 1);
    await page.getByRole('spinbutton', { name: power + ' · W' }).fill('265');
    assert.equal(await page.getByRole('status', { name: power + ' · % FTP' }).textContent(), percent);
    await act('cue');
    const [message, seconds, add] = {
      en: ['Message', 'Seconds', 'Add'], de: ['Hinweis', 'Sekunden', 'Hinzufügen'], fr: ['Message', 'Secondes', 'Ajouter'],
    }[language];
    await page.getByRole('textbox', { name: message }).fill('A -- B <&>');
    await page.getByRole('spinbutton', { name: seconds }).fill('10');
    await page.getByRole('button', { name: add, exact: true }).click();
    assert.ok(await page.getByText('A -- B <&>', { exact: true }).isVisible());
    await act('split');
    await s.click('[data-mark="1"]');
    await s.click('[data-mark="2"]');
    await act('group');
    await act('copy');
    await act('paste');
    const count = await page.locator('.b-block').count();
    await s.key('Control+z');
    assert.equal(await page.locator('.b-block').count(), count - 1);
    await s.key('Control+Shift+z');
    assert.equal(await page.locator('.b-block').count(), count);
    assert.equal(await field('name').inputValue(), name);
    if (language === 'en') {
      await s.click('#btn-settings');
      await s.click('#tab-app');
      await s.click('#lang-ctl [lang=de]');
      assert.equal(await page.locator('[data-act=resume]').textContent(), 'Weiter bearbeiten');
      await s.click('#lang-ctl [lang=en]');
      await s.click('#modal .set-foot [data-act=close]');
    } else {
      await s.click('.b-head [data-act=back]');
      await act('create-workout');
    }
    const [replace, storage, failed, unreadable] = {
      en: [/Replace unsaved draft/, /Save before closing the app/, /Could not save/, /couldn’t check for a draft/],
      de: [/Ungespeicherten Entwurf ersetzen/, /Vor dem Schließen der App speichern/, /Speichern fehlgeschlagen/, /nicht prüfen, ob ein Entwurf vorliegt/],
      fr: [/Remplacer le brouillon non enregistré/, /Enregistrez avant de fermer l’application/, /Enregistrement impossible/, /Impossible de vérifier si un brouillon existe/],
    }[language];
    await act('blank');
    assert.match(await page.getByRole('dialog').innerText(), replace);
    await s.key('Escape');
    await checkMock();
    // On restart the first read fails, then storage recovers before the rider starts a new workout.
    await s.open();
    await page.evaluate(() => {
      window.getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = () => { throw new DOMException('Denied', 'SecurityError'); };
    });
    await act('create-workout');
    await s.wait('[data-act=blank]');
    assert.match(await page.locator('#toast').innerText(), storage);
    await page.evaluate(() => { Storage.prototype.getItem = window.getItem; });
    await act('blank');
    assert.match(await page.getByRole('dialog').innerText(), unreadable);
    await s.key('Escape');
    await checkMock();
    await page.reload();
    await act('resume');
    assert.equal(await field('name').inputValue(), name);
    await page.evaluate(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
      window.__shots.saveError = 'Disk full';
    });
    await field('name').fill('Retry');
    assert.match(await page.locator('#toast').innerText(), storage);
    await s.click('.b-head [data-act=save]');
    assert.match(await page.locator('#toast').innerText(), failed);
    assert.equal(await field('name').inputValue(), 'Retry');
    await page.evaluate(() => { window.__shots.saveError = null; });
    await field('name').fill(name);
    await s.click('.b-head [data-act=save]');
    await page.waitForSelector('.wrow[data-file^="My Workouts/"]');
    const [group, entry] = {
      en: ['Custom Workouts', 'My Workouts'],
      de: ['Eigene Workouts', 'Meine Workouts'],
      fr: ['Séances personnalisées', 'Mes séances'],
    }[language];
    const side = page.getByRole('complementary');
    assert.ok(await side.getByRole('button', { name: group, expanded: true }).isVisible());
    assert.ok(await side.getByRole('button', { name: entry + ' 1', exact: true }).isVisible());
    assert.ok(await page.getByRole('heading', { name: entry, exact: true }).isVisible());
    assert.ok(await page.getByText(name, { exact: true }).isVisible());
    await checkWidth();
    await s.click('.wrow[data-file^="My Workouts/"] .more');
    await act('build');
    await page.waitForSelector('[data-act=saveAs]');
    assert.equal(await field('name').inputValue(), name);
    await checkWidth();
    await act('saveRide');
    await page.waitForSelector('#btn-play');
    await s.click('#btn-play');
    await s.tick(1200);
    await s.key('ArrowRight'); // Skip the warm-up to the edited interval.
    assert.equal(await page.locator('#s-tw').innerText(), '265 W');
    assert.equal(await page.evaluate(() => window.__shots.ride.target), 265);
    await s.tick(10_000);
    assert.ok(await page.getByText('A -- B <&>', { exact: true }).isVisible());
    assert.deepEqual(errors, []);
    await checkMock();
    await context.close();
    console.log(language, theme, 'ok');
  }
} finally {
  await browser.close();
  server.close();
}
