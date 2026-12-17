// Run with npx -y -p playwright node scripts/shots/builder-chart.mjs.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, shape, startServer } from './lib.mjs';

async function checkChart(browser, base, theme, language, viewport) {
  const { page, context, errors } = await newShotPage(browser, { base, theme, fixture: loadFixture(), viewport,
    tweakRider: (p) => Object.assign(p.settings, { mode: 'workouts', language, ftp: 200 }),
  });
  page.setDefaultTimeout(4000);
  const s = helpers(page, base, theme);
  await s.open('#/builder');
  await s.click('[data-act=blank]');
  await s.click('[data-type=steady]');
  const metrics = page.locator('.b-metrics');
  const chart = page.locator('.b-chart');
  const details = page.locator('.b-overview summary');
  const extra = page.locator('.b-extra');
  assert.ok((await shape(metrics)).bottom <= (await shape(chart)).top);
  const notes = page.locator('.b-notes');
  const selected = page.locator('.b-selected');
  assert.ok((await shape(chart)).bottom <= (await shape(selected)).top);
  assert.ok((await shape(selected)).bottom <= (await shape(notes)).top);
  assert.ok((await shape(notes)).bottom <= (await shape(details)).top);
  assert.match(await details.innerText(), /D[eé]tails/);
  assert.equal(await details.locator('span').innerText(), '200 W FTP');
  assert.equal(await extra.isVisible(), false);
  await details.press('Enter');
  assert.match(await metrics.innerText(), /5:00.*TSS.*0\.75.*IF.*150.*W/s);
  assert.match(await extra.innerText(), /150 W.*150 W.*45 kJ/s);
  assert.match(await extra.locator('.zones-legend').innerText(), /Z2.*5:00/s);
  await details.press('Space');
  assert.equal(await extra.isVisible(), false);

  const field = (name) => page.locator(`[data-field="${name}"]`);
  const bars = chart.locator('.seg');
  const original = chart.locator('.b-original');
  const tip = chart.getByRole('tooltip');
  const yLabels = chart.locator('.dg-yaxis span');
  const xLabels = chart.locator('.dg-labels span:visible');
  const ftpLine = chart.locator('.grid.ftp');
  const reference = await shape(ftpLine);
  const steadyBar = await shape(bars.first());
  assert.ok(Math.abs((steadyBar.bottom - reference.y) * .75 - steadyBar.height) < 1);
  assert.ok((await yLabels.allTextContents()).every((text) => /^\d+\s*%$/.test(text)));
  await page.locator('#b-unit .on').press('ArrowRight');
  assert.equal(await field('p0').inputValue(), '150');
  assert.ok((await yLabels.allTextContents()).every((text) => /^\d+ W$/.test(text)));
  assert.deepEqual(await shape(ftpLine), reference);
  await page.locator('#b-unit .on').press('ArrowLeft');
  assert.equal(await xLabels.first().innerText(), '0 min');
  await field('sec').fill('30');
  await field('min').fill('0');
  await xLabels.filter({ hasText: /^30 s$/ }).waitFor();
  await field('min').fill('5');
  await field('sec').fill('0');
  if (language === 'en') {
    async function checkTimes() {
      // ResizeObserver replaces the labels, so measure the live set and chart together.
      const { bounds, labels } = await chart.evaluate((el) => ({
        bounds: el.getBoundingClientRect().toJSON(),
        labels: [...el.querySelectorAll('.dg-labels span')].map((lab) => lab.getBoundingClientRect().toJSON()),
      }));
      for (const [i, label] of labels.entries()) {
        assert.ok(label.width > 0 && label.x >= bounds.left && label.right <= bounds.right + 1 && (!i || label.x > labels[i - 1].right),
          `Label ${i} spans ${label.x}–${label.right} in a chart ending at ${bounds.right}`);
      }
      return labels.length;
    }
    await s.resize(900, 640);
    await field('min').fill('240');
    await xLabels.filter({ hasText: '240 min' }).waitFor();
    const narrow = await checkTimes();
    await s.resize(1920, 1080);
    await page.waitForFunction((n) => document.querySelectorAll('.dg-labels span').length > n, narrow);
    assert.ok(await checkTimes() > narrow && narrow >= 3);
    await s.resize(...viewport);
    await field('min').fill('5');
  }
  async function grab(index, fraction = .25) {
    const bar = bars.nth(index);
    await chart.scrollIntoViewIfNeeded();
    const box = await shape(bar.locator('path:visible'));
    const x = box.x + box.width * fraction, y = box.y + box.height * .8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    return { box, move: (dx, dy) => page.mouse.move(x + dx, y - dy) };
  }
  async function checkClean() {
    assert.equal(await tip.count(), 0);
    assert.equal(await original.count(), 0);
  }
  async function hover(index) {
    await bars.nth(index).hover();
    assert.equal(await tip.count(), 0);
    await s.tick(500);
    assert.ok(await tip.isVisible());
    const text = await tip.innerText();
    assert.match(text, /Ctrl|Strg|⌘/);
    assert.match(text, /Shift|Umschalt|Maj/);
    return text;
  }
  await s.click('[data-type=sawtooth]');
  assert.doesNotMatch(await page.locator('.b-overview').innerText(), /Ctrl|Strg|⌘|Shift|Umschalt|Maj/);
  const instructions = (index) => page.locator('.b-block').nth(index).getByRole('button').getAttribute('aria-description');
  assert.match(await instructions(0), /(power|Leistung|puissance).*(Shift|Umschalt|Maj).*(Ctrl|Strg|⌘)/);
  assert.match(await hover(0), /1.*(Steady state|Konstante Belastung|Effort constant).*5:00.*75\s*%.*150 W/s);
  assert.equal(await field('repeat').inputValue(), '3');
  await metrics.hover();
  await checkClean();
  assert.match(await hover(2), /2.*(Sawtooth|Sägezahn|Dents de scie).*Ramp.*1:00.*100\s*%.*200 W.*150\s*%.*300 W/s);
  await page.mouse.down();
  await checkClean();
  await page.mouse.up();
  await page.locator('#b-axis .on').press('ArrowLeft');
  assert.deepEqual(await xLabels.allTextContents(), ['1', '2', '2', '2']);
  await page.locator('#b-axis .on').press('ArrowRight');
  for (const cancel of [true, false]) {
    const middleRamp = await grab(2, .75);
    await middleRamp.move(0, -middleRamp.box.height / 10);
    for (const index of [1, 2, 3]) {
      const bar = await shape(bars.nth(index).locator('path:visible'));
      assert.ok(Math.abs(bar.height - middleRamp.box.height * .9) < 1);
    }
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await field('p1').inputValue(), cancel ? '150' : '135');
    await checkClean();
  }
  await s.click('[data-act=undo]');
  assert.equal(await field('p1').inputValue(), '150');
  await s.click('[data-act=undo]');
  const steady = await grab(0, .49);
  await steady.move(0, steady.box.height * .13);
  assert.equal(await field('p0').inputValue(), '85');
  assert.ok(await tip.isVisible());
  const middle = steady.box.x + steady.box.width / 2;
  assert.ok((await shape(tip)).left > middle);
  await steady.move(steady.box.width * .02, steady.box.height * .13);
  assert.ok((await shape(tip)).right < middle, 'tooltip crosses sides even within the same snap');
  const [before, now] = { en: ['Original', 'Current'], de: ['Ursprünglich', 'Aktuell'], fr: ['Initial', 'Actuel'] }[language];
  assert.match(await tip.innerText(), new RegExp(before + '.*5:00.*75\\s*%.*150 W.*' + now + '.*5:00.*85\\s*%.*170 W', 's'));
  assert.deepEqual(await shape(original), steady.box);
  const opacity = await original.evaluate((el) => Number(getComputedStyle(el).fillOpacity));
  assert.ok(opacity > 0 && opacity < 1);
  await steady.move(0, steady.box.height * 20 / 75);
  assert.deepEqual(await shape(original), steady.box);
  assert.ok((await shape(bars.first())).height > steady.box.height);
  await page.mouse.up();
  await checkClean();
  assert.equal(await field('p0').inputValue(), '95');
  await page.keyboard.press('Control+z');
  assert.equal(await field('p0').inputValue(), '75');
  for (const cancel of ['Escape', 'pointercancel', 'lostpointercapture']) {
    const pending = await grab(0);
    await pending.move(0, pending.box.height / 5);
    assert.equal(await field('p0').inputValue(), '90');
    if (cancel === 'Escape') await page.keyboard.press(cancel);
    else await chart.dispatchEvent(cancel, { pointerId: 1 });
    await checkClean();
    assert.equal(await field('p0').inputValue(), '75');
    await page.mouse.up();
    assert.deepEqual(await shape(bars.first()), steady.box);
  }
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await field('p0').inputValue(), '95');

  // Even a single bar at the chart maximum must show the change on a common scale.
  await field('p0').fill('130');
  for (const axis of ['height', 'width']) {
    const bar = await grab(0);
    const move = (n) => axis === 'height' ? bar.move(0, n * bar.box.height * 5 / 130) : bar.move(n * bar.box.width / 10, 0);
    await move(-2);
    assert.deepEqual(await shape(original), bar.box);
    assert.ok((await shape(bars.first()))[axis] < bar.box[axis]);
    await move(axis === 'height' ? 3 : 1);
    const reference = await shape(original);
    const ratio = axis === 'height' ? 145 / 130 : 330 / 300;
    assert.ok(Math.abs((await shape(bars.first()))[axis] - reference[axis] * ratio) < 1, axis);
    await move(axis === 'height' ? 4 : 2);
    assert.deepEqual(await shape(original), reference);
    await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  await field('p0').fill('85.123456');
  const precise = await grab(0);
  await precise.move(0, precise.box.height * 10 / 85);
  await page.mouse.up();
  assert.equal(await field('p0').inputValue(), '95.123456');
  await field('p0').fill('95');

  const pending = await grab(0);
  await pending.move(-pending.box.width / 5, 0);
  // Minutes normally follows the horizontal axis selector in the tab order.
  await page.locator('#b-axis .on').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.reload();
  await s.click('[data-act=resume]');
  assert.equal(await field('min').inputValue(), '5', 'competing input cannot save a drag preview');

  await s.click('[data-type=ramp]');
  await field('sec').fill('5');
  await field('min').fill('0');
  await details.press('Enter');
  // The five-second ramp adds three seconds in Z3 and two to the steady five minutes in Z4.
  assert.match(await extra.locator('.zones-legend').innerText(), /Z3.*0:03.*Z4.*5:02/s);
  await details.press('Enter');
  await field('min').fill('5');
  await field('sec').fill('0');
  const [start, end] = { en: ['Start', 'End'], de: ['Start', 'Ende'], fr: ['Début', 'Fin'] }[language];
  const left = await grab(1);
  await left.move(0, -left.box.height * .15);
  assert.match(await tip.innerText(), new RegExp(start + '.*75\\s*%.*150 W.*60\\s*%.*120 W', 's'));
  await page.mouse.up();
  assert.equal(await field('p0').inputValue(), '60');
  assert.equal(await field('p1').inputValue(), '100');
  const right = await grab(1, .75);
  await page.keyboard.down('Shift');
  await right.move(0, right.box.height * .08);
  assert.ok((await shape(tip)).left >= (await shape(bars.first())).left, 'tooltip leaves watt labels clear');
  assert.match(await tip.innerText(), new RegExp(end + '.*100\\s*%.*200 W.*108\\s*%.*216 W', 's'));
  assert.deepEqual(await shape(original), right.box);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.equal(await field('p0').inputValue(), '60');
  assert.equal(await field('p1').inputValue(), '108');
  await field('p1').fill('107');
  await field('p1').press('Tab');
  assert.equal(await field('p1').inputValue(), '107');

  await s.click('[data-type=freeride]');
  await field('sec').fill('13');
  const freeHelp = await hover(2);
  assert.match(freeHelp, /3.*(Free ride|Freies Fahren|Sortie libre).*5:13/s);
  assert.doesNotMatch(freeHelp, /FTP| W\b|%|power|Leistung|puissance/i);
  assert.doesNotMatch(await instructions(2), /power|Leistung|puissance/);
  const free = await grab(2);
  await free.move(0, 20);
  await page.mouse.up();
  assert.equal(await field('sec').inputValue(), '13');
  assert.equal(await field('p0').count(), 0);
  const shorter = await grab(2);
  await page.keyboard.down('Shift');
  await shorter.move(-shorter.box.width * 9 / 313, 0);
  assert.match(await tip.innerText(), /5:13.*5:03/s);
  assert.doesNotMatch(await tip.innerText(), /FTP| W|%/);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.equal(await field('sec').inputValue(), '3');
  assert.equal(await field('p0').count(), 0);

  await s.click('[data-type=intervals]');
  assert.match(await hover(5), /4.*Interva.*(Steady state|Konstante Belastung|Effort constant).*3:00/s);
  const effort = await grab(5);
  await effort.move(effort.box.width * .19, 0);
  assert.match(await tip.innerText(), /3:00.*115\s*%.*230 W.*3:30/s);
  const effortWidth = (await shape(original)).width;
  for (const index of [3, 5, 7]) assert.ok(Math.abs((await shape(bars.nth(index))).width - effortWidth * 210 / 180) < 1);
  await page.mouse.up();
  await checkClean();
  assert.equal(await field('sec').inputValue(), '30');
  await page.keyboard.press('Control+z');
  assert.equal(await field('sec').inputValue(), '0');
  await page.keyboard.press('Control+y');
  assert.equal(await field('sec').inputValue(), '30');
  const canceled = await grab(0);
  await canceled.move(0, 20);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await field('repeat').inputValue(), '3');

  await page.reload();
  await s.click('[data-act=resume]');
  assert.equal(await field('p0').inputValue(), '95');
  await bars.nth(5).click();
  assert.equal(await field('sec').inputValue(), '30');
  // Repeated edits must stay within the 48-hour limit for the full workout.
  await field('min').fill('950');
  await chart.locator('.dg-free span').waitFor({ state: 'hidden' });
  const long = await grab(5);
  await long.move(long.box.width / 2, 0);
  assert.ok(await tip.isVisible());
  assert.match(await metrics.innerText(), /48:00:00/);
  await page.mouse.up();
  await checkClean();
  await page.reload();
  await s.click('[data-act=resume]');
  assert.match(await metrics.innerText(), /48:00:00/);
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Chart', theme, language, viewport, 'ok');
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder-chart.mjs').chromium.launch();
try {
  for (const theme of ['light', 'dark']) {
    await checkChart(browser, server.base, theme, 'en', [1400, 900]);
    await checkChart(browser, server.base, theme, 'de', [900, 640]);
    await checkChart(browser, server.base, theme, 'fr', [1920, 1080]);
  }
} finally {
  await browser.close();
  server.close();
}
