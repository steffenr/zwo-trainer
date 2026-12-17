// Exercise the full UI with the screenshot runner's virtual devices. Run with npx -p playwright.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';
import { rider } from './rider.mjs';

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
  await s.open('#/builder');
  await click('+ Start blank');
  await watts.click();
  await click('Rider: Lena');
  await click(/Jo/);
  await click(/Create workout/);
  await click('+ Start blank');
  assert.ok(await percent.isChecked());
  await click('Rider: Jo');
  await click(/Lena/);
  await click(/Create workout/);
  await page.getByRole('combobox', { name: 'Workout type' }).selectOption({ label: 'Tempo' });
  await click('Show suggestions');
  await click('Resume editing');
  assert.ok(await watts.isChecked());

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
  const cadence = field('Cadence');
  for (const [from, key, to] of [
    [93, 'ArrowUp', 98], [93, 'ArrowDown', 88], [93, 'Shift+ArrowUp', 94],
    [3, 'ArrowDown', 1], [298, 'ArrowUp', 300],
  ]) {
    await cadence.fill(String(from));
    await cadence.press(key);
    assert.equal(await cadence.inputValue(), String(to));
  }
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
  await checkMessages(browser, server.base);
  await checkPowerUnits(browser, server.base);
  for (const language of ['en', 'de', 'fr']) {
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
    await page.selectOption('[name=category]', 'sweetspot');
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
    await act('resume');
    assert.equal(await field('name').inputValue(), name);
    await s.click('.b-head [data-act=save]');
    await page.waitForSelector('.wrow[data-file^="My Workouts/"]');
    await s.click('.wrow[data-file^="My Workouts/"] .more');
    await act('build');
    await page.waitForSelector('[data-act=saveAs]');
    assert.equal(await field('name').inputValue(), name);
    await checkWidth();
    await act('saveRide');
    await page.waitForSelector('#btn-play');
    await s.click('#btn-play');
    await s.tick(1200);
    assert.ok(await page.evaluate(() => window.__shots.calls.includes('trainer_set_power')));
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
    await context.close();
    console.log(language, theme, 'ok');
  }
} finally {
  await browser.close();
  server.close();
}
