// Run with npx -y -p playwright node scripts/shots/builder-reorder.mjs.
import assert from 'node:assert/strict';
import { luminance } from '../../ui/js/components/avatar.js';
import { loadPlaywright, loadFixture, helpers, newShotPage, shape, startServer } from './lib.mjs';

async function checkContrast(row) {
  // Composite the row background and each label separately over the list surface.
  const colors = await row.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(el);
    const surface = getComputedStyle(document.querySelector('.b-list')).backgroundColor;
    const labels = [...el.querySelectorAll('.b-index, b, .grow, strong')];
    return [style.backgroundColor, ...labels.map((label) => getComputedStyle(label).color)].map((color) => {
      ctx.globalAlpha = 1;
      ctx.fillStyle = surface;
      ctx.fillRect(0, 0, 1, 1);
      ctx.globalAlpha = Number(style.opacity);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
    });
  });
  const [bg, ...text] = colors.map((rgb) => luminance('#' + Buffer.from(rgb).toString('hex')) + .05);
  for (const fg of text) assert.ok(Math.max(bg / fg, fg / bg) >= 4.5, 'drag label contrast below 4.5:1');
}

async function checkReorder(browser, base, theme) {
  const { page, context, errors } = await newShotPage(browser, { base, theme, fixture: loadFixture(),
    viewport: theme === 'light' ? [1360, 880] : [900, 640],
    tweakRider: (p) => { p.settings.mode = 'workouts'; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, theme);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const list = page.locator('.b-rows');
  const rows = list.locator('.b-block');
  const order = () => rows.locator('b').allTextContents();
  const intervalsMiddle = ['Warm-up', '3 × Intervals', 'Cool-down'];
  const intervalsLast = ['Warm-up', 'Cool-down', '3 × Intervals'];
  const intervalsFirst = ['3 × Intervals', 'Warm-up', 'Cool-down'];
  const opacity = (locator) => locator.evaluate((el) => Number(getComputedStyle(el).opacity));
  const chart = page.locator('.b-chart');
  const bars = chart.locator('.seg');
  const ghost = chart.locator('.b-ghost');
  const insertion = chart.locator('.b-insertion');
  async function moveOnChart() {
    await chart.scrollIntoViewIfNeeded();
    const modifier = await page.locator('html').getAttribute('data-os') === 'mac' ? 'Meta' : 'Control';
    await page.keyboard.down(modifier);
    await bars.nth(3).hover();
    await page.mouse.down();
    await page.keyboard.up(modifier);
    const svg = await chart.locator('svg').boundingBox();
    return (fraction) => page.mouse.move(svg.x + svg.width * fraction, svg.y + svg.height * .8);
  }
  async function grab(index) {
    const handle = rows.nth(index).locator('.b-handle');
    await handle.hover();
    await page.mouse.down();
  }
  async function point(index, fraction) {
    const { x, y, height } = await rows.nth(index).boundingBox();
    await page.mouse.move(x + 32, y + height * fraction);
  }

  if (theme === 'dark') await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'macOS' } });
  });
  await s.open('#/builder');
  await button('+ Start blank').click();
  await button('+ Warm-up').click();
  await button('+ Intervals').click();
  await page.getByRole('combobox', { name: 'Cadence' }).selectOption('90');
  await button('Add message').click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Push');
  await page.getByRole('spinbutton', { name: 'Seconds' }).fill('42');
  await button('Add').click();
  const cue = page.getByText('Push', { exact: true });
  await button('+ Cool-down').click();
  if (theme === 'dark') await page.getByRole('radio', { name: 'Blocks' }).click();
  for (const [bar, round, expected] of [[bars.first(), Math.ceil, intervalsFirst], [bars.last(), Math.floor, intervalsLast]]) {
    await moveOnChart();
    const { x, y, width, height } = await shape(bar);
    await page.mouse.move(round(x + width / 2), y + height * .8);
    await page.mouse.up();
    assert.deepEqual(await order(), expected);
    await button('Undo').click();
  }
  const movePointer = await moveOnChart();
  const startBar = await shape(bars.first()), endBar = await shape(bars.last());
  await movePointer(.98);
  assert.ok(await opacity(ghost) > 0 && await opacity(ghost) < 1);
  const endCopy = await ghost.boundingBox();
  assert.ok(Math.abs(endCopy.width - (endBar.left - startBar.right)) < 1);
  assert.ok(Math.abs((await shape(insertion)).x - endBar.right) < 1);
  await movePointer(.4);
  assert.ok(Math.abs((await shape(insertion)).x - startBar.right) < 1);
  await movePointer(.03);
  assert.ok((await ghost.boundingBox()).x < endCopy.x);
  assert.ok(Math.abs((await shape(insertion)).x - startBar.x) < 1);
  assert.deepEqual(await shape(bars.last()), endBar);
  assert.deepEqual(await order(), intervalsMiddle);
  await page.mouse.up();
  assert.deepEqual(await order(), intervalsFirst);
  assert.ok(await cue.isVisible());
  await button('Undo').click();
  for (const cancel of ['Escape', 'lostpointercapture', 'pointercancel', 'outside', 'return']) {
    const point = await moveOnChart();
    await point(.99);
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else if (cancel === 'outside') await page.mouse.move(1, 1);
    else if (cancel === 'return') await point(.6);
    else await chart.dispatchEvent(cancel, { pointerId: 1 });
    await page.mouse.up();
    assert.equal(await ghost.count(), 0);
    assert.equal(await insertion.count(), 0);
    assert.deepEqual(await order(), intervalsMiddle);
    assert.ok(await rows.last().getByRole('button', { pressed: true }).isVisible());
  }
  if (theme === 'dark') {
    await (await moveOnChart())(.99);
    const before = await shape(ghost);
    const avatar = await shape(page.locator('#btn-profile'));
    const svg = chart.locator('svg');
    await svg.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 10));
    // The paused fake clock holds back the rendering step that fires `scroll`; fire it as the browser would.
    await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
    const covered = await shape(svg);
    const x = avatar.x + avatar.width / 2, y = avatar.y + avatar.height / 2;
    assert.ok(x < covered.right && y > covered.top && y < covered.bottom);
    await insertion.waitFor({ state: 'hidden' });
    assert.ok(Math.abs((await shape(ghost)).y - before.y) < 1);
    await page.mouse.move(x, y);
    assert.ok(await insertion.isHidden());
    await page.mouse.up();
    assert.deepEqual(await order(), intervalsMiddle);
    assert.equal(await ghost.count(), 0);
    assert.equal(await insertion.count(), 0);
  }
  await button('Redo').click();
  assert.deepEqual(await order(), intervalsFirst);
  await button('Undo').click();
  await (await moveOnChart())(.99);
  await page.mouse.up();
  assert.deepEqual(await order(), intervalsLast);
  await page.reload();
  await button('Resume editing').click();
  assert.deepEqual(await order(), intervalsLast);
  await bars.nth(4).click();
  assert.equal(await page.getByRole('combobox', { name: 'Cadence' }).inputValue(), '90');
  assert.ok(await cue.isVisible() && await page.getByText('00:42', { exact: true }).isVisible());
  await button('Move up').click();
  await list.scrollIntoViewIfNeeded();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await grab(1);
  await point(2, .75);
  const copy = page.locator('.b-block[inert]');
  const source = rows.nth(1);
  assert.equal(await source.evaluate((el) => getComputedStyle(el).transitionDuration), '0.15s');
  await source.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  assert.ok(await opacity(source) < 1);
  assert.ok(await opacity(copy) > 0 && await opacity(copy) < 1);
  await checkContrast(source);
  await checkContrast(copy);
  assert.equal(await copy.innerText(), await source.innerText());
  assert.equal(await copy.evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
  const line = page.locator('.b-drop');
  async function checkLine(index, after) {
    const row = await rows.nth(index).boundingBox();
    const marker = await line.boundingBox();
    assert.ok(marker.height >= 2 && marker.height <= 5 && marker.width >= row.width - 4);
    const box = await list.boundingBox();
    assert.ok(marker.y >= box.y && marker.y + marker.height <= Math.min(box.y + box.height, page.viewportSize().height));
    assert.ok(Math.abs(marker.y + marker.height / 2 - row.y - (after ? row.height : 0)) <= 2.5);
    assert.equal(await line.evaluate((el) => getComputedStyle(el).backgroundColor),
      await rows.locator('[aria-pressed=true]').evaluate((el) => getComputedStyle(el.parentElement).borderColor));
  }
  await checkLine(2, true);
  const start = await copy.boundingBox();
  await point(0, .25);
  assert.ok((await copy.boundingBox()).y < start.y);
  await checkLine(0, false);
  await page.mouse.up();
  assert.deepEqual(await order(), intervalsFirst);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const efforts = page.locator('.b-chart .seg.current');
  assert.equal(await efforts.count(), 3);
  assert.ok(await cue.isVisible());
  const firstX = (await efforts.first().boundingBox()).x;
  // Selecting the intervals reveals their message above the list.
  await list.scrollIntoViewIfNeeded();
  await grab(0);
  await point(2, .25);
  await checkContrast(rows.first());
  await checkLine(2, false);
  await page.mouse.up();
  assert.deepEqual(await order(), intervalsMiddle);
  await grab(1);
  await point(2, .75);
  await page.mouse.up();
  assert.deepEqual(await order(), intervalsLast);
  assert.ok((await efforts.first().boundingBox()).x > firstX);
  for (const cancel of ['early Escape', 'Escape', 'pointercancel', 'return']) {
    await rows.first().getByRole('button').hover();
    await page.mouse.down();
    if (cancel === 'early Escape') await page.keyboard.press('Escape');
    await point(2, .75);
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    if (cancel === 'pointercancel') await list.dispatchEvent('pointercancel', { pointerId: 1 });
    if (cancel !== 'return') assert.equal(await copy.count(), 0);
    if (cancel !== 'early Escape') await point(0, .5);
    await page.mouse.up();
    assert.equal(await copy.count(), 0);
    assert.equal(await line.count(), 0);
    assert.equal(await opacity(rows.first()), 1);
    assert.deepEqual(await order(), intervalsLast);
    assert.ok(await rows.last().getByRole('button', { pressed: true }).isVisible());
  }
  await button('Undo').click();
  assert.deepEqual(await order(), intervalsMiddle);
  await button('Redo').click();
  assert.deepEqual(await order(), intervalsLast);
  await page.reload();
  await button('Resume editing').click();
  assert.deepEqual(await order(), intervalsLast);
  await rows.last().getByRole('button').press('Enter');
  await button('Move up').press('Enter');
  assert.deepEqual(await order(), intervalsMiddle);
  const focused = () => list.getByRole('button', { pressed: true })
    .evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none');
  assert.ok(await focused());
  await button('Move down').press('Space');
  assert.ok(await focused());
  assert.deepEqual(await order(), intervalsLast);
  assert.ok(await cue.isVisible());
  // ↑ / ↓ on the selected block move it, as the keyboard docs promise.
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await order(), intervalsMiddle);
  await page.keyboard.press('ArrowDown');
  assert.deepEqual(await order(), intervalsLast);

  for (let n = 0; n < 10; n++) await button('+ Ramp').click();
  await list.scrollIntoViewIfNeeded();
  await grab(12);
  const { x, y, height } = await list.boundingBox();
  await page.mouse.move(x + 24, y + 3);
  for (let n = 0; n < 5; n++) {
    await s.tick(16);
    const marker = await line.boundingBox();
    assert.ok(marker.y + marker.height / 2 >= y - 1, 'marker above the list while scrolling');
  }
  await s.tick(1200);
  await checkLine(0, false);
  await page.mouse.up();
  assert.equal((await order())[0], 'Ramp');
  // In a short window the page can clip the bottom of the list.
  if (theme === 'dark') await list.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top + 105 - innerHeight));
  await grab(1);
  const bottom = Math.min((await list.boundingBox()).y + height, page.viewportSize().height);
  await page.mouse.move(x + 24, bottom - 3);
  await s.tick(1200);
  await checkLine(12, true);
  await page.mouse.up();
  assert.equal((await order()).at(-1), 'Warm-up');
  if (theme === 'dark') {
    // At the end of the list, scrolling the page can move the list out from under the pointer.
    await list.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await grab(11);
    await point(12, .75);
    await checkLine(12, true);
    await page.evaluate(() => window.scrollBy(0, 300));
    await line.waitFor({ state: 'hidden', timeout: 1500 });
    await page.mouse.up();
    assert.equal((await order()).at(-1), 'Warm-up');
  }
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Reorder', theme, 'ok');
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder-reorder.mjs').chromium.launch();
try {
  for (const theme of ['light', 'dark']) await checkReorder(browser, server.base, theme);
} finally {
  await browser.close();
  server.close();
}
