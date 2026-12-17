// Run with npx -p playwright. Exercise the real generator through the Tauri screenshot fixture.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

const aligned = (a, b) => assert.ok(Math.abs(a - b) <= 1, `Misaligned: ${a} vs ${b}`);
const keyboardSizes = [[900, 640], [1400, 900], [1920, 1080]];

async function showSuggestions(s) {
  await s.click('[data-act=generate]');
  await s.wait('[data-act=use]');
}

function focused(page) {
  return page.evaluate(() => {
    const el = document.activeElement, style = getComputedStyle(el), box = el.getBoundingClientRect();
    const visible = box.top > document.querySelector('.topbar').getBoundingClientRect().bottom && box.bottom < innerHeight;
    const ring = el.matches(':focus-visible') && (style.outlineStyle !== 'none' || style.boxShadow !== 'none');
    return { control: el.dataset.field || el.dataset.act || el.name || el.tagName, visible, ring };
  });
}

async function checkKeyboard(s) {
  const { page } = s;
  await s.click('.b-generator summary');
  const advanced = ['goal', 'riderType', 'years', 'hours', ...Array(5).fill('weaknesses'), 'cadence', 'generate'];
  const tab = async (control, key = 'Tab') => {
    await s.key(key);
    assert.deepEqual(await focused(page), { control, visible: true, ring: true });
  };
  for (const control of advanced) await tab(control);
  await s.key('Enter');
  await s.wait('[data-act=use]');
  assert.deepEqual(await focused(page), { control: 'generate', visible: true, ring: true });
  for (let i = 0; i < 3; i++) await tab('use');
  for (const control of ['use', 'use', ...advanced.reverse(), 'SUMMARY', 'intensity', 'durMin', 'category', 'resume', 'blank', 'template', 'back']) {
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

async function checkLayout(page, expanded, advancedColumns) {
  const box = (selector) => page.locator(selector).boundingBox();
  const title = await box('.b-start h1'), blank = await box('[data-act=blank]');
  aligned(title.y + title.height / 2, blank.y + blank.height / 2);
  aligned((await box('[data-act=template]')).y, blank.y);
  const draft = await box('.b-draft'), resume = await box('[data-act=resume]');
  aligned(draft.x, title.x);
  aligned(draft.y + draft.height / 2, resume.y + resume.height / 2);
  aligned(draft.x + draft.width, blank.x + blank.width);

  const first = await box('[name=category]'), last = await box('[name=intensity]');
  const rows = [['category', 'durMin', 'intensity']];
  if (expanded) {
    if (advancedColumns === 2) rows.push(['goal', 'riderType'], ['years', 'hours']);
    else rows.push(['goal', 'riderType', 'years', 'hours']);
    const help = await box('.b-generator small'), hours = await box('[name=hours]');
    aligned(help.x, hours.x);
    assert.ok(help.y > hours.y + hours.height);
  }
  for (const names of rows) {
    const fields = await Promise.all(names.map((name) => box('[name=' + name + ']')));
    aligned(fields[0].x, first.x);
    aligned(fields.at(-1).x + fields.at(-1).width, last.x + last.width);
    for (const field of fields) {
      aligned(field.width, fields[0].width);
      aligned(field.height, first.height);
      aligned(field.y, fields[0].y);
    }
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
      tweakRider: (p) => Object.assign(p.settings, { language, mode: 'workouts' }),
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
    await page.locator('.b-generator small').evaluate((el) => { el.textContent = Array(3).fill(el.textContent).join(' · '); });
    for (const expanded of [false, true]) {
      if (expanded) await s.click('.b-generator summary');
      for (const [width, height, advancedColumns, cardColumns] of [
        [900, 640, 2, 2], [960, 640, 2, 3], [1360, 880, 4, 3],
        [1400, 900, 4, 3], [1920, 1080, 4, 3], [2560, 1440, 4, 3],
      ]) {
        await s.resize(width, height);
        await checkLayout(page, expanded, advancedColumns);
        await checkCards(page, 3, cardColumns);
      }
    }
    if (language === 'fr' && theme === 'light') {
      for (const edit of [
        () => page.selectOption('[name=goal]', 'climbing'),
        () => page.selectOption('[name=riderType]', 'climber'),
        () => page.selectOption('[name=years]', 'two'),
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
      await page.selectOption('[name=category]', category);
      assert.equal(await page.locator('[data-act=use]').count(), 0);
      await showSuggestions(s);
      await checkCards(page, count);
    }
    await page.locator('[data-act=use]').first().click();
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
