// Drive the completion dialog against the virtual trainer and inspect its PNG at both sizes.
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { helpers, loadFixture, loadPlaywright, newShotPage, startServer } from './lib.mjs';

async function ride({ theme = 'dark', language = 'en', name = 'Steady', planName, speed = 40, power, virtual = false, steps = [[60, 180]] }, check) {
  const fixture = loadFixture();
  const plan = fixture.library.plans.find((p) => p.id === 'base-builder-6wk');
  const { file } = plan.workouts[0];
  if (planName) plan.name = planName;
  const ftp = 265;
  let duration = 0;
  const segments = steps.map(([seconds, from, to = from]) => {
    const start = duration;
    duration += seconds;
    return { type: from == null ? 'free' : 'steady', duration: seconds, start,
      p0: from == null ? null : from / ftp, p1: to == null ? null : to / ftp, texts: [] };
  });
  const workout = { name, duration, segments, tags: [] };
  Object.assign(plan.workouts[0], { title: name, name, duration, profile: segments.map((s) => [s.duration, s.p0, s.p1]) });
  fixture.workouts[file] = { file, workout };
  const { page, context, errors } = await newShotPage(browser, { fixture, theme,
    tweakRider(p) {
      p.settings.language = language;
      if (virtual) p.settings.shifting.mode = 'virtual';
      p.plans[plan.id].entries = {};
      p.history = [];
    },
  });
  const s = helpers(page, server.base, theme);
  const profile = () => page.evaluate(async () => (await window.__TAURI__.core.invoke('app_state')).profile);
  page.setDefaultTimeout(4000);
  try {
    await s.open('', { speed });
    await page.locator('[data-act=start-next]').click();
    await page.clock.setSystemTime(new Date('2026-12-20T23:59:55+01:00'));
    await page.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob;
      window.encoded = [];
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        return encode.call(this, (blob) => {
          window.encoded.push(blob?.type);
          callback(blob);
        }, ...args);
      };
    });
    if (power !== undefined) await page.evaluate((watts) => {
      const emit = window.__shots.emit;
      window.sensorPower = watts;
      window.__shots.emit = (event, payload) => {
        if (event === 'sensor') {
          if (window.sensorPower == null) delete payload.power;
          else payload.power = window.sensorPower;
        }
        emit(event, payload);
      };
      if (watts != null) emit('sensor', { power: watts });
    }, power);
    await page.locator('#btn-play').click();
    await check({ page, s, profile, file, plan, theme, language });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  } finally { await context.close(); }
}

async function doubleFinish({ page, s, profile }) {
  await page.evaluate(() => { crypto.randomUUID = undefined; });
  await s.tick(1000);
  await page.locator('#ride [data-act=next]:visible').first().evaluate((btn) => { btn.click(); btn.click(); });
  await s.wait('.summary .stats');
  await s.tick(500);
  const img = page.locator('.summary img');
  await img.waitFor();
  assert.equal(await img.count(), 1);
  assert.deepEqual(await img.evaluate(async (el) => {
    await el.decode();
    return [el.naturalWidth, el.naturalHeight, window.encoded];
  }), [2160, 2160, ['image/png']]);
  const { history } = await profile();
  assert.equal(history.length, 1);
  assert.match(history[0].rideId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
}

const block = [[180, 218], [120, 265], [60, 312], [120, 218], [120, 265], [60, 312]];
const recovery = [240, 161];
const threshold = [[660, 117, 218], ...block, recovery, ...block, recovery, ...block, [480, 218, 117]];

async function phoneCard({ page, s, profile, theme, language }) {
  await s.tick(91000);
  await s.wait('.summary .stats');
  await s.tick(500);
  const [entry] = (await profile()).history;
  assert.deepEqual([entry.doneDuration, entry.avgPower, entry.tss], [3600, 213, 76]);
  const img = page.locator('.summary img');
  await img.waitFor();
  assert.equal(entry.startDate, '2026-12-20'); // The ride crosses midnight in Berlin.
  const dates = { en: 'Dec 20, 2026', de: '20. Dez. 2026', fr: '20 déc. 2026' };
  const labels = { en: 'Avg power', de: 'Ø Leistung', fr: 'Puiss. moy.' };
  const alt = await img.getAttribute('alt');
  assert.ok(alt.includes(dates[language]) && alt.includes(labels[language]));
  assert.match(alt, /^Threshold Steps · 1h 00m · Base Builder 6wk · .*1:00:00.*213 W.*NP \d+ W · TSS 76 · IF 0[.,]\d\d · .*\d+ kJ$/);
  const colors = await img.evaluate(async (el, theme) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el, 0, 0);
    const rgb = (x, y) => Array.from(ctx.getImageData(x * 6, y * 6, 1, 1).data);
    // Look for fully painted text pixels away from the icon and the date.
    const wordmark = ctx.getImageData(80 * 6, 20 * 6, 80 * 6, 26 * 6).data;
    const accent = theme === 'dark' ? '28,196,230,255' : '0,118,144,255';
    let accentPixels = 0;
    for (let i = 0; i < wordmark.length; i += 4) {
      if (wordmark.subarray(i, i + 4).join() === accent) accentPixels++;
    }
    if (!accentPixels) throw Error('Missing accessible accent in wordmark');
    // Keep the values clear of the divider between duration and power regardless of system font.
    const bg = rgb(0, 0).join();
    const gutter = ctx.getImageData(118 * 6, 260 * 6, 8 * 6, 38 * 6).data;
    for (let i = 0; i < gutter.length; i += 4) {
      if (gutter.subarray(i, i + 4).join() !== bg) throw Error('Overlapping metrics');
    }
    return [rgb(0, 0), ...[25, 50, 80, 100, 108].map((x) => rgb(x, 215))];
  }, theme);
  assert.deepEqual(colors, [
    theme === 'dark' ? [0, 0, 0, 255] : [255, 255, 255, 255],
    [127, 127, 127, 255], [51, 140, 255, 255], [89, 191, 89, 255], [255, 204, 63, 255], [255, 102, 57, 255],
  ]);
  assert.doesNotMatch(await inkRows(page, 246, 14), /1/, 'nothing between the chart and the metrics');
  const save = { en: 'Save PNG', de: 'PNG speichern', fr: 'Enregistrer le PNG' };
  const labelsPreview = { en: 'Preview', de: 'Vorschau', fr: 'Aperçu' };
  const open = page.getByRole('button', { name: labelsPreview[language], exact: true });
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.locator('.summary-image').innerText(), '');
  assert.equal(await dialog.locator('[data-act=image-save]').count(), 0);
  const stats = await dialog.locator('.stats').boundingBox();
  assert.ok((await open.boundingBox()).x >= stats.x + stats.width);
  for (const [width, height] of [[900, 640], [1400, 900], [2560, 1440]]) {
    await s.resize(width, height);
    await open.press('Enter');
    const large = dialog.getByRole('img');
    assert.ok((await large.boundingBox()).width > 300);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    const exportButton = dialog.getByRole('button', { name: save[language], exact: true });
    assert.ok(await exportButton.isVisible());
    if (process.env.SHOTS_DIR) {
      mkdirSync(process.env.SHOTS_DIR, { recursive: true });
      await dialog.screenshot({ path: `${process.env.SHOTS_DIR}/preview-${language}-${theme}-${width}.png` });
    }
    await s.key('Escape');
    assert.ok(await open.evaluate(el => el.matches(':focus')));
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (process.env.SHOTS_DIR) await dialog.screenshot({ path: `${process.env.SHOTS_DIR}/summary-${language}-${theme}-${width}.png` });
  }
  await savePhone(img, language + '-' + theme);
}

async function savePhone(img, name) {
  if (process.env.SHOTS_DIR) {
    mkdirSync(process.env.SHOTS_DIR, { recursive: true });
    await img.evaluate((el) => { el.style.cssText = 'width:360px; height:360px; max-width:none; border-radius:0; box-shadow:none; flex:none'; });
    await img.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
  }
}

async function noImage({ page, s }, choice) {
  if (choice !== 'save') await s.tick(500);
  await page.keyboard.press('Escape');
  await page.locator(`#modal [data-v="${choice}"]`).click();
  if (choice === 'save') await s.wait('.summary .stats'); // stopped before the first tick
  else await page.locator('#ride').waitFor({ state: 'hidden' });
  await s.tick(500);
  assert.equal(await page.locator('.summary img').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.encoded), []);
}

async function failedEncoding({ page, s, profile, file, plan }) {
  // Leave encoding pending through the FIT save, plan progress and both automatic uploads.
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      HTMLCanvasElement.prototype.toBlob = encode;
      window.failEncoding = () => callback(null);
    };
  });
  await s.tick(31000);
  await s.wait('.summary .stats');
  await page.waitForFunction(() => !!window.failEncoding, null, { polling: 10 });
  const saved = await profile();
  assert.equal(saved.plans[plan.id].entries[file].status, 'done');
  assert.ok(saved.tests[0].ftp > 0);
  assert.match(saved.history[0].fitPath, /\.fit$/);
  const uploads = () => page.evaluate(() => window.__shots.calls.filter((cmd) => cmd.endsWith('_upload')).sort());
  assert.deepEqual(await uploads(), ['garmin_upload', 'service_upload']);
  await page.locator('.ftp-actions [data-act=apply]').click();
  assert.equal((await profile()).settings.ftp, 209);
  await page.evaluate(() => window.failEncoding());
  await page.getByRole('button', { name: 'Retry' }).press('Enter');
  await s.wait('.summary img');
  // All-out 220 W is green at the original 265 W FTP, red at the newly accepted 209 W.
  assert.deepEqual(await pixels(page, [[180, 215]]), [green]);
  await savePhone(page.locator('.summary img'), 'ftp');
  assert.equal((await profile()).history.length, 1);
  assert.deepEqual(await uploads(), ['garmin_upload', 'service_upload']);
}

// The virtual trainer reports 0, 0, 300 W repeatedly. The three-second line should hold at
// 100 W, 65 px above the baseline on a profile whose 205 W target fills 134 px.
async function actualPower({ page, s }) {
  await page.evaluate(() => {
    const emit = window.__shots.emit;
    let tick = 0;
    window.__shots.emit = (event, payload) => {
      if (event === 'sensor') payload.power = ++tick % 3 === 0 ? 300 : 0;
      emit(event, payload);
    };
  });
  await s.tick(3500);
  assert.deepEqual(await pixels(page, [[180, 178.5], [218, 178.5], [263, 178.5]]), [white, white, white]);
}

async function closeDuringEncoding({ page, s }) {
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      window.resumeEncoding = () => encode.apply(this, args);
    };
  });
  await s.tick(2000);
  await s.wait('.summary .stats');
  await page.waitForFunction(() => !!window.resumeEncoding, null, { polling: 10 });
  await page.getByRole('button', { name: 'Start next now' }).click();
  await s.wait('#ready');
  await page.evaluate(() => window.resumeEncoding());
  await page.waitForFunction(() => window.encoded.length > 0, null, { polling: 10 });
  await page.waitForFunction(() => window.__shots.images?.size === 1, null, { polling: 10 });
  assert.deepEqual(await page.evaluate(() => window.encoded), ['image/png']);
  assert.equal(await page.locator('.summary img').count(), 0);
  assert.equal(await page.locator('#modal').isVisible(), false);
}

async function pixels(page, points) {
  return page.locator('.summary img').evaluate(async (el, pts) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el, 0, 0);
    return pts.map(([x, y]) => Array.from(ctx.getImageData(x * 6, y * 6, 1, 1).data).slice(0, 3));
  }, points);
}

const white = [255, 255, 255], grey = [127, 127, 127], blue = [51, 140, 255], green = [89, 191, 89];
const yellow = [255, 204, 63], red = [255, 102, 57];

async function progression({ page, s, profile }) {
  // At 40×, turn up intensity halfway through a ten-second tick, then repeat
  // the first interval, skip the rest of it and save halfway through the second.
  await s.tick(125);
  await page.keyboard.press('Shift+ArrowUp');
  await s.tick(125);
  await page.locator('#btn-play').click();
  await s.tick(1000);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowDown');
  await page.locator('#btn-play').click();
  await s.tick(250);
  await page.keyboard.press('ArrowRight');
  await s.tick(250);
  await stopEarly(page, s);
  assert.equal((await profile()).history[0].doneDuration, 30);
  await savePhone(page.locator('.summary img'), 'progression');
  // 0..4 at 190 W, 5..10 at 209 W, 0..10 at 190 W, 20..30 at 300 W.
  assert.deepEqual(await pixels(page, [[40, 215], [97, 215], [170, 215], [310, 215]]), [blue, green, blue, red]);
}

async function mixed({ page, s }) {
  await s.tick(4500);
  await savePhone(page.locator('.summary img'), 'mixed');
  // 4 s at 100 W, 4 s ramp from 190 to 270 W, 4 s free with virtual gears, 4 s at 300 W.
  // The sensor holds 230 W through the changes. Only the free segment takes its colour.
  assert.deepEqual(await pixels(page, [[55, 215], [102, 215], [125, 215], [160, 215], [210, 215], [300, 215]]),
    [grey, blue, green, yellow, green, red]);
}

// Look for visible rows at phone size without matching specific fonts or antialiasing.
async function inkRows(page, y, height) {
  return page.locator('.summary img').evaluate(async (el, { y, height }) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el, 0, 0, 360, 360);
    const bg = ctx.getImageData(0, 0, 1, 1).data[0];
    const ink = (row) => ctx.getImageData(20, row, 320, 1).data.some((c, i) => i % 4 !== 3 && Math.abs(c - bg) > 40);
    return Array.from({ length: height }, (_, i) => ink(y + i) ? '1' : '0').join('');
  }, { y, height });
}

async function targetsOnly({ page, s, language, theme }) {
  await s.tick(2000);
  assert.deepEqual(await pixels(page, [[180, 215]]), [blue]);
  assert.match(await inkRows(page, 250, 18), /1111/, 'missing no-power note');
  const img = page.locator('.summary img');
  assert.doesNotMatch(await img.getAttribute('alt'), / W|TSS/);
  await savePhone(img, language + '-' + theme + '-targets');
}

async function stopEarly(page, s) {
  await page.keyboard.press('Escape');
  await page.locator('#modal [data-v=save]').click();
  await s.wait('.summary .stats');
}

async function reduced({ page, s }) {
  await s.tick(750);
  await stopEarly(page, s);
  const img = page.locator('.summary img');
  assert.match(await img.getAttribute('alt'), /Duration 0:01$/);
  assert.match(await inkRows(page, 190, 45), /1111/, 'center the duration when neither series exists');
  assert.doesNotMatch(await inkRows(page, 235, 125), /1/);
  await savePhone(img, 'reduced');
}

async function longTitle({ page, s }) {
  await s.tick(2000);
  const title = await inkRows(page, 44, 64);
  assert.match(title, /1{5,}0{2,}1{5,}0+1{5,}/, 'two distinct title lines and the subtitle');
  assert.match(title, /0{4,}$/, 'clear gutter above the graph');
  await savePhone(page.locator('.summary img'), 'long-title');
}

async function shortRecording({ page, s, profile }, seconds) {
  // At 2× speed, stop halfway into the last recorded second (the first sample is t=0).
  await s.tick((seconds - 0.5) * 500);
  await stopEarly(page, s);
  const img = page.locator('.summary img');
  const alt = await img.getAttribute('alt');
  if (seconds === 1) {
    assert.match(alt, /Duration 0:01 · Avg power 0 W · Energy 0 kJ$/); // coasting is a reading, not a dropout
    assert.deepEqual(await pixels(page, [[180, 244]]), [white]);
  } else if (seconds === 29) {
    assert.equal((await profile()).tests[0].incomplete, true);
    assert.match(alt, /Duration 0:29 · Avg power 100 W · Energy 3 kJ$/);
    assert.deepEqual(await pixels(page, [[180, 215]]), [grey]);
  } else {
    assert.match(alt, /Duration 0:30 · Avg power 100 W · NP 100 W · TSS 0 · IF 0\.38 · Energy 3 kJ$/);
  }
  await savePhone(img, 'seconds-' + seconds);
}

/** Keep what the app sends to Rust, to check the recording itself. */
const watchSaves = (page) => page.evaluate(() => {
  const { invoke } = window.__TAURI__.core;
  window.__TAURI__.core.invoke = (cmd, args) => {
    if (cmd === 'save_activity') window.saved = args.ride;
    return invoke(cmd, args);
  };
});

/** Ridden to the end: the recording, the timer and TSS count the same seconds. */
async function fullRide({ page, s, profile }, ms) {
  await watchSaves(page);
  await s.tick(ms);
  await s.wait('.summary .stats');
  await s.tick(500);
  const [entry] = (await profile()).history;
  assert.equal(await page.evaluate(() => window.saved.samples.length), 53);
  // 53 s at FTP is TSS 1; a 54th sample would make it 2
  assert.deepEqual([entry.doneDuration, entry.tss], [53, 1]);
  assert.match(await page.locator('.summary img').getAttribute('alt'), /Duration 0:53 .*TSS 1 /);
}

/** A target below 0 W must cost neither the FIT file nor, when saving fails anyway, the figures. */
async function negativeTarget({ page, s, profile }, failFit) {
  await watchSaves(page);
  await page.evaluate((fail) => { window.__shots.failFit = fail; }, failFit);
  await s.tick(21000);
  await s.wait('.summary .stats');
  const [entry] = (await profile()).history;
  assert.deepEqual([entry.avgPower, entry.np, entry.kj], [200, 200, 8]);
  assert.equal(!!entry.fitPath, !failFit);
  assert.deepEqual(await page.evaluate(() => [window.saved.steps[0].lo, window.saved.steps[0].hi]), [0, 0]);
}

/** Only negative readings are no power data at all. */
async function allNegative({ page, s }) {
  await s.tick(2000);
  await stopEarly(page, s);
  const alt = await page.locator('.summary img').getAttribute('alt');
  assert.match(alt, /Duration 0:04 · No power data$/);
}

async function dropout({ page, s }, gap) {
  // The last real reading remains fresh for four seconds. Resume at 0 W after the gap.
  await s.tick(3000);
  await page.evaluate((watts) => { window.sensorPower = watts; }, gap);
  await s.tick(8000);
  await page.evaluate(() => { window.sensorPower = 0; });
  await s.tick(4500);
  assert.deepEqual(await pixels(page, [[50, 178.5], [215, 178.5], [290, 244]]), [white, green, white]);
  await savePhone(page.locator('.summary img'), 'dropout');
}

async function compressed({ page, s }) {
  // 4,000 samples share 1,920 output columns. The one-second surge and
  // free second with no reading land in columns 480 and 960 respectively.
  // A second surge immediately before a dropout shares column 1440 with it.
  await s.tick(10500);
  assert.deepEqual(await pixels(page, [[20 + 1439 / 6, 130], [20 + 1440 / 6, 215]]), [red, [0, 0, 0]]);
  assert.deepEqual(await pixels(page, [[20 + 480 / 6, 130], [20 + 960 / 6, 215]]), [red, [0, 0, 0]]);
}

const browser = await loadPlaywright('scripts/shots/summary-image.mjs').chromium.launch();
const server = await startServer();
try {
  await ride({ steps: [[1000, 100], [1, 300], [999, 100], [1, null], [1000, 100], [1, 300], [1, null], [997, 100]], speed: 400, power: null }, compressed);
  for (const gap of [null, -12]) await ride({ steps: [[15, 205]], speed: 1, power: 100 }, (r) => dropout(r, gap));
  await ride({ steps: [[10, 180]], speed: 2, power: -12 }, allNegative);
  await ride({ steps: [[53, 265]], speed: 1, power: 265 }, (r) => fullRide(r, 54000));
  // a late tick running past the end records nothing extra
  await ride({ steps: [[53, 265]], speed: 40, power: 265 }, (r) => fullRide(r, 2000));
  for (const failFit of [false, true]) {
    await ride({ steps: [[40, -25]], speed: 2, power: 200 }, (r) => negativeTarget(r, failFit));
  }
  await ride({ steps: [[60, null]], speed: 2, power: 0 }, (r) => shortRecording(r, 1));
  await ride({ name: 'FTP Test', steps: [[1200, 265]], speed: 2, power: 100 }, (r) => shortRecording(r, 29));
  await ride({ steps: [[60, 100]], speed: 2, power: 100 }, (r) => shortRecording(r, 30));
  await ride({ name: 'Äußere Schwelle 🚴🏾‍♀️ — Très longue séance · '.repeat(5), planName: 'Très longue préparation 🚴🏾‍♀️ — Äußere Schwelle · '.repeat(5), language: 'de', theme: 'light' }, longTitle);
  await ride({ steps: [[60, null]], speed: 1, power: null, name: 'Free ride' }, reduced);
  await ride({ steps: [[4, 100], [4, 190, 270], [4, null], [4, 300]], speed: 4, virtual: true, power: 230 }, mixed);
  await ride({ steps: [[20, 190], [20, 300]] }, progression);
  await ride({}, doubleFinish);
  await ride({ steps: [[12, 205]], speed: 4 }, actualPower);
  await ride({}, closeDuringEncoding);
  for (const choice of ['discard', 'skip', 'save']) await ride({}, (r) => noImage(r, choice));
  await ride({ name: 'FTP Test', steps: [[1200, 265]], power: 220 }, failedEncoding);
  await ride({ name: 'FTP Test', steps: [[1200, 265]], power: 220 }, async ({ page, s, profile }) => {
    await s.tick(31000);
    await page.getByRole('button', { name: 'Preview', exact: true }).press('Enter');
    await s.key('Escape');
    assert.equal((await profile()).settings.ftp, 265);
    await page.locator('.ftp-actions [data-act=apply]').press('Enter');
    assert.equal((await profile()).settings.ftp, 209);
  });
  for (const language of ['en', 'de', 'fr']) {
    for (const theme of ['dark', 'light']) {
      await ride({ language, theme, power: null }, targetsOnly);
      await ride({ language, theme, name: 'Threshold Steps', steps: threshold }, phoneCard);
    }
  }
  console.log('Summary images passed for ride completion, progression, sensor gaps, FTP tests, retry and all six theme and language combinations.');
} finally {
  server.close();
  await browser.close();
}
