// Run with npx -p playwright. Exercise the real generator through the Tauri screenshot fixture.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const aligned = (a, b) => assert.ok(Math.abs(a - b) <= 1, `Misaligned: ${a} vs ${b}`);
const keyboardSizes = [[900, 640], [1360, 880], [1920, 1080]];

async function checkChoices(page) {
  const type = page.getByRole('group', { name: 'Workout type' });
  const intensity = page.getByRole('group', { name: 'Intensity' });
  await type.waitFor();
  assert.equal(await type.getByRole('radio').count(), 9);
  assert.equal(await intensity.getByRole('radio').count(), 5);
  const automatic = type.getByRole('radio', { name: 'Pick for me' });
  assert.ok(await automatic.isChecked());
  assert.ok(await page.getByText('Focus areas for automatic selection').isHidden());
  await page.getByText('Advanced', { exact: true }).click();
  const focus = page.getByRole('group', { name: 'Focus areas for automatic selection' });
  assert.ok(await focus.isVisible());
  await focus.getByRole('checkbox', { name: 'Sprint' }).check();
  await automatic.press('ArrowRight');
  assert.ok(await type.getByRole('radio', { name: 'Recovery' }).isChecked());
  assert.ok(await focus.isHidden());
  await automatic.check();
  assert.ok(await focus.getByRole('checkbox', { name: 'Sprint' }).isChecked());
  await focus.getByRole('checkbox', { name: 'Sprint' }).uncheck();
  await page.getByText('Advanced', { exact: true }).click();
  await intensity.getByRole('radio', { name: 'Moderate' }).press('ArrowRight');
  assert.ok(await intensity.getByRole('radio', { name: 'Hard', exact: true }).isChecked());
  await intensity.getByRole('radio', { name: 'Moderate' }).check();
}

async function checkDuration(page) {
  const slider = page.getByRole('slider', { name: /Duration/ });
  const minutes = page.getByRole('spinbutton', { name: /Duration/ });
  await slider.press('Home');
  assert.equal(await minutes.inputValue(), '30');
  await slider.press('End');
  assert.equal(await minutes.inputValue(), '180');
  await slider.press('ArrowLeft');
  assert.equal(await minutes.inputValue(), '175');
  for (const value of ['', '2', '63', '185']) {
    await minutes.fill(value);
    await page.getByRole('button', { name: 'Show suggestions' }).click();
    assert.equal(await minutes.inputValue(), value);
    assert.ok(await minutes.evaluate((el) => el.matches(':invalid:focus')));
    assert.ok(await page.getByText('Focus areas for automatic selection').isHidden());
    assert.equal(await page.locator('[data-act=use]').count(), 0);
  }
  await minutes.fill('75');
  assert.equal(await slider.inputValue(), '75');
}

async function showSuggestions(s) {
  await s.click('[data-act=generate]');
  await s.wait('[data-act=use]');
}

function focused(page) {
  return page.evaluate(() => {
    const el = document.activeElement, style = getComputedStyle(el), box = el.getBoundingClientRect();
    const visible = box.top > document.querySelector('.topbar').getBoundingClientRect().bottom && box.bottom < innerHeight;
    const ring = el.matches(':focus-visible') && (style.outlineStyle !== 'none' || style.boxShadow !== 'none');
    return { control: el.dataset.field || el.dataset.act || el.name || el.type || el.tagName, visible, ring };
  });
}

async function checkKeyboard(s) {
  const { page } = s;
  await s.click('.b-generator summary');
  // each ⓘ (data-act=info) is its own Tab stop, before the group or field it explains
  const advanced = ['info', 'goal', 'info', 'riderType', 'info', 'years', 'info', 'hours', 'info', ...Array(5).fill('weaknesses'), 'cadence', 'info', 'generate'];
  const tab = async (control, key = 'Tab') => {
    await s.key(key);
    assert.deepEqual(await focused(page), { control, visible: true, ring: true });
  };
  for (const control of advanced) await tab(control);
  await s.key('Enter');
  await s.wait('[data-act=use]');
  assert.deepEqual(await focused(page), { control: 'generate', visible: true, ring: true });
  await page.fill('[name=durMin]', '65');
  await s.key('Enter');
  await s.wait('[data-act=use]');
  assert.deepEqual(await focused(page), { control: 'generate', visible: true, ring: true });
  assert.ok(await page.locator('[data-act=use]').first().evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
  for (let i = 0; i < 3; i++) await tab('use');
  for (const control of ['use', 'use', ...advanced.reverse(), 'SUMMARY', 'intensity', 'info', 'durMin', 'range', 'category', 'info', 'resume', 'blank', 'template', 'back']) {
    await tab(control, 'Shift+Tab');
  }
  await s.click('.b-generator summary');
}

async function checkSawtooth(s, language) {
  const { page } = s;
  const label = { en: 'Sawtooth', de: 'Sägezahn', fr: 'Dents de scie' }[language];
  const add = page.getByRole('button', { name: '+ ' + label, exact: true });
  const selected = (n) => page.getByRole('button', { name: new RegExp(n + ' × ' + label), pressed: true });
  for (const [width, height] of keyboardSizes) {
    await s.resize(width, height);
    await page.locator('[data-type=ramp]').press('Tab');
    assert.ok(await add.evaluate((el) => el.matches(':focus-visible')));
    assert.deepEqual(await focused(page), { control: 'add', visible: true, ring: true });
    await s.key('Enter');
    assert.ok(await selected(3).isVisible());
    for (let i = 0; i < 15 && (await focused(page)).control !== 'repeat'; i++) await s.key('Tab');
    assert.deepEqual(await focused(page), { control: 'repeat', visible: true, ring: true });
    await s.key('ArrowUp');
    assert.ok(await selected(4).isVisible());
    assert.deepEqual(await page.locator('.b-add, .b-add button, .b-block, .b-block button, .b-block button > *, .b-properties')
      .evaluateAll((els) => els.filter((el) => el.clientWidth && (el.scrollWidth > el.clientWidth + 1 ||
        el.scrollHeight > el.clientHeight + 1)).map((el) => el.innerText)), []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await s.click('[data-act=remove]');
  }
}

async function checkLayout(page, expanded) {
  const box = (selector) => page.locator(selector).boundingBox();
  const title = await box('.b-start h1'), blank = await box('[data-act=blank]');
  aligned(title.y + title.height / 2, blank.y + blank.height / 2);
  aligned((await box('[data-act=template]')).y, blank.y);
  const draft = await box('.b-draft'), resume = await box('[data-act=resume]');
  aligned(draft.x, title.x);
  aligned(draft.y + draft.height / 2, resume.y + resume.height / 2);
  aligned(draft.x + draft.width, blank.x + blank.width);

  // type 9 + intensity 5 + goal 9, rider type 5, structured training 4 (pills): one choice each
  assert.equal(await page.getByRole('radio').count(), expanded ? 32 : 14);
  assert.equal(await page.getByRole('radio', { checked: true }).count(), expanded ? 5 : 2);
  assert.equal(await page.locator('.b-duration input[type=range]:not([name])').inputValue(), await page.inputValue('[name=durMin]'));
  if (expanded) {
    // no hint line under the hours slider: its explanation lives in the ⓘ text, which opens below the row
    assert.equal(await page.locator('.b-slider small').count(), 0);
    const tip = page.locator('.b-slider .info-btn');
    await tip.click();
    // one read for all three, so a scroll still settling between reads cannot skew them
    const [text, label, hours] = await page.evaluate(() => ['.b-slider .info-text', 'label[for=b-hours]', '[name=hours]']
      .map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x, y: r.y, height: r.height }; }));
    aligned(text.x, label.x);
    assert.ok(text.y > hours.y + hours.height);
    await tip.click();
    assert.match(await page.locator('[name=hours]').getAttribute('aria-valuetext'), /\d+h \d\dm|\d+ min/);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

async function checkCards(page, count, columns = count) {
  const cards = await page.locator('[data-act=use]').evaluateAll((buttons) => buttons.map((button) => {
    const box = (selector) => button.querySelector(selector).getBoundingClientRect();
    return { card: button.getBoundingClientRect(), title: box('.b-series'), structure: box('.b-structure'),
      profile: box('.mini'), metrics: box('.meta'), choose: box('.link'), text: button.innerText };
  }));
  assert.equal(cards.length, count);
  const first = cards[0];
  for (const [i, item] of cards.entries()) {
    assert.match(item.text, /\d+:\d\d .*\d+ TSS .*\d+\.\d\d IF/);
    assert.ok(item.title.height && item.structure.height && item.profile.height);
    assert.ok(item.title.bottom <= item.structure.top && item.structure.bottom <= item.profile.top);
    aligned(item.card.width, first.card.width);
    if (i < columns) {
      for (const key of ['card', 'title', 'structure', 'profile', 'metrics', 'choose']) aligned(item[key].y, first[key].y);
    } else assert.ok(item.card.top > first.card.bottom);
  }
  const form = await page.locator('.b-generator').boundingBox();
  aligned(cards[columns - 1].card.right, form.x + form.width);
  assert.deepEqual(await page.locator('.b-start *:visible:not(.sr-only)').evaluateAll((els) => els.filter((el) =>
    el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || (getComputedStyle(el).overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1))
  ).map((el) => [el.tagName, el.className, el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])), []);
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder-layout.mjs').chromium.launch();
try {
  for (const language of ['en', 'de', 'fr']) for (const theme of ['light', 'dark']) {
    const { page, context, errors } = await newShotPage(browser, { base: server.base, theme, fixture: loadFixture(),
      tweakRider: (p) => Object.assign(p.settings, { language, mode: 'workouts', builder: { category: 'unknown', intensity: 9 } }),
    });
    const s = helpers(page, server.base, theme);
    page.setDefaultTimeout(5000);
    await s.open('#/builder');
    await s.click('[data-act=blank]');
    await checkSawtooth(s, language);
    await s.click('[data-type=steady]');
    const power = await page.locator('.b-fields:has([data-field=p0]) label').last().boundingBox();
    const cadence = await page.locator('[data-field=cadence]').boundingBox();
    aligned(power.x + power.width, cadence.x + cadence.width);
    await page.fill('[data-field=name]', 'Alpenüberquerung'.repeat(6));
    await s.click('.b-head [data-act=back]');
    await s.click('[data-act=create-workout]');
    if (language === 'en' && theme === 'light') {
      await checkChoices(page);
      await checkDuration(page);
      let pending;
      await page.route('**/engine/data.json', async (route) => {
        pending = await page.locator('[data-act=generate]').evaluate((el) => {
          const { opacity, cursor } = getComputedStyle(el);
          return { focused: el.matches(':focus'), opacity, cursor };
        });
        await page.fill('[name=durMin]', '65');
        await route.continue();
      });
      await s.click('[data-act=generate]');
      await s.wait('[data-act=generate]:enabled:not([aria-disabled=true])');
      assert.deepEqual(pending, { focused: true, opacity: '0.45', cursor: 'not-allowed' });
      assert.equal(await page.inputValue('[name=durMin]'), '65');
      assert.equal(await page.locator('[data-act=use]').count(), 0, 'stale results after changing duration while loading');
    }
    for (const [width, height] of keyboardSizes) {
      await s.resize(width, height);
      await checkKeyboard(s);
    }
    await checkCards(page, 3);
    // Stress each line independently of the generator's naming vocabulary.
    await page.locator('.b-series').first().evaluate((el) => { el.textContent = 'The Long Climb Over the Mountain Pass'; });
    await page.locator('.b-structure').nth(1).evaluate((el) => { el.textContent = '3 sets: 6 × 30s at 120% with 30s recovery and 5 min between sets'; });
    for (const expanded of [false, true]) {
      if (expanded) await s.click('.b-generator summary');
      for (const [width, height, cardColumns] of [
        [900, 640, 2], [960, 640, 3], [1360, 880, 3],
        [1400, 900, 3], [1920, 1080, 3], [2560, 1440, 3],
      ]) {
        await s.resize(width, height);
        await checkLayout(page, expanded);
        await checkCards(page, 3, cardColumns);
      }
    }
    if (language === 'fr' && theme === 'light') {
      for (const edit of [
        () => page.check('[name=goal][value=climbing]'),
        () => page.check('[name=riderType][value=climber]'),
        () => page.check('[name=years][value=two]'),
        () => page.fill('[name=hours]', '6'),
        () => page.check('[name=weaknesses][value=sprint]'),
        () => page.check('[name=cadence]'),
      ]) {
        await edit();
        assert.equal(await page.locator('[data-act=use]').count(), 0);
        await showSuggestions(s);
      }
    }
    for (const [category, count] of [['sweetspot', 2], ['recovery', 1]]) {
      await page.fill('[name=durMin]', '30');
      await page.check(`[name=category][value="${category}"]`);
      assert.equal(await page.locator('[data-act=use]').count(), 0);
      await showSuggestions(s);
      await checkCards(page, count);
      const type = category === 'sweetspot' ? /· Sweet spot/i : { en: /· Recovery/i, de: /· Regeneration/i, fr: /· Récupération/i }[language];
      assert.equal(await page.getByRole('button', { name: type }).count(), count);
    }
    await page.locator('[data-act=use]').first().press('Enter');
    await s.click('#modal [data-r="1"]');
    assert.match(await page.locator('.b-metrics').innerText(), /\/ 30 min/);
    for (const [width, height] of keyboardSizes) {
      await s.resize(width, height);
      const row = await page.locator('.b-overview .b-metrics > div, .b-overview [role=radiogroup]')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
      assert.equal(row.length, 6);
      for (const [i, box] of row.entries()) {
        aligned(box.y + box.height / 2, row[0].y + row[0].height / 2);
        assert.ok(box.right <= width && (!i || box.x >= row[i - 1].right));
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
    await context.close();
    console.log(language, theme, 'ok');
  }
} finally {
  await browser.close();
  server.close();
}
