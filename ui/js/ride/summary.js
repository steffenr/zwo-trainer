// The end of a ride: finishRide() (called by Ride.finish) releases ERG, saves the FIT file, adds the ride to
// history and the plan, evaluates FTP tests and opens the ride summary (test result, stats, uploads to
// Garmin and other platforms, next plan workout). The functions take the Ride as their first argument.
//
// Import cycles: through app.js (api), actions.js (bindActions, markEntry), connections.js (uploads) and
// views/tests.js (applyFtp), which lead back here through ride.js, and directly with ./ride.js (startRide for "Start next now", while
// ride.js imports finishRide from here). They are safe because nothing from those modules is used while this
// module is evaluated: only inside functions that run after a ride has ended.
import { fmtTime, fmtDur, miniProfile, motionOK } from '../render.js';
import { invoke } from '../ble.js';
import { evaluateGeneric, vo2max } from '../tests.js';
import { t, pct, fmtLocale } from '../i18n/index.js';
import { endChime } from '../sound.js';
import { html, raw, tHtml, mount } from '../html.js';
import { thumbnail, summaryPreview, exportImage } from '../components/summary-image.js';
import { badge } from '../components/indicators.js';
import {
  $, state, trainer, bounds, ftp, weight, wkg, planById, planProgress, modal, openModal, onDialogEnd, closeModal, toast, announce,
} from '../core.js';
import { api } from '../app.js';
import { choicePending, imageApproved, saveImageChoice } from '../garmin-choice.js';
import { imageNotice } from '../components/notice.js';
import { garminPhoto, garminVerification } from '../components/list.js';
import { bindActions, markEntry } from '../actions.js';
import { refreshGarminHistory, refreshServiceHistory, imagePending } from '../views/history.js';
import { weekDay } from '../views/parts.js';
import { applyFtp } from '../views/tests.js';
import {
  syncMode, svcMode, SVC_LOGO, refreshServices, svcRoute, uploadToGarmin, uploadToService, garminImport,
  manualImport, exportFit, checkGarminActivity,
} from '../connections.js';
import { newRideId } from './id.js';
import { renderSummaryImage } from './summary-image.js';
import { startRide } from './ride.js';

export { finishRide };

/** Plausibility note for a test result that differs a lot (> 15 %) from the current FTP. */
function ftpCheck(next, cur, source) {
  if (!next || !cur) return html``;
  const d = (next - cur) / cur;
  if (Math.abs(d) <= 0.15) return html``;
  const src = source ? tHtml('ftpSrcFrom', { name: html`<b>${source}</b>` }) : tHtml('ftpSrcRight');
  return html`<p class="ftp-check">${tHtml(d > 0 ? 'ftpHigh' : 'ftpLow', { pct: pct(Math.round(Math.abs(d) * 100)), src })}</p>`;
}

/** Count a number up (or down) to its final value once, ~0.8 s ease-out; the end text is exact. */
function countUp(el, from, to, fmt, delay = 0) {
  if (from === to) return;
  el.textContent = fmt(from);
  setTimeout(() => {
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 800), e = 1 - (1 - k) ** 3;
      el.textContent = fmt(k < 1 ? Math.round(from + (to - from) * e) : to);
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, delay);
}

// ------------------------------------------------------------------ summary pieces (showSummary)

/** Test detail rows (label, value) as a definition list body. */
const detailRows = (details) => details.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`);

/**
 * FTP test block: the new FTP with apply / keep, or why there is none (effort not completed, only power
 * bests, not enough data). Only for test rides.
 */
function summaryTest(r) {
  const cur = ftp();
  if (r?.ftp) {
    const vo2 = r.vo2est ? html`<dt>${tHtml('vo2Estimate')}</dt><dd>${r.vo2est.rel} ml/kg/min · ${r.vo2est.abs} L/min <small class="muted">${r.vo2est.method}</small></dd>`
      : r.vo2 && !weight() ? html`<dt>VO2max</dt><dd class="muted">${tHtml('addWeightSettings')}</dd>` : null;
    return html`
        <div class="ftp-result">
          <div><span class="k">${tHtml('yourFtpIs')}</span><b>${r.ftp} W</b><small class="${r.ftp >= cur ? 'up' : 'down'}">${tHtml('vsCurrent', { diff: `${r.ftp >= cur ? '+' : ''}${r.ftp - cur}`, cur })}</small></div>
          <dl>${detailRows(r.details)}
            ${wkg(r.ftp) && html`<dt>${tHtml('ftpPerKg')}</dt><dd>${wkg(r.ftp)} W/kg</dd>`}
            ${vo2}</dl>
          ${ftpCheck(r.ftp, cur, trainer.connected ? trainer.name : null)}
          <div class="ftp-actions"><button class="btn primary" data-act="apply">${tHtml('useAsFtp', { w: r.ftp })}</button><button class="btn ghost" data-act="keep">${tHtml('keepW', { w: cur })}</button></div>
        </div>`;
  }
  if (r?.incomplete) {
    return html`<div class="ftp-result incomplete">
          <div><span class="k">${tHtml(r.incomplete.noPower ? 'noPowerTitle' : 'effortNotCompleted')}</span></div>
          <p>${r.incomplete.text} ${tHtml(r.incomplete.noPower ? 'noPowerStays' : 'incompleteStays', { w: cur })}${Object.keys(r.bests || {}).length > 0 && html` ${tHtml('bestsSaved')}`}</p>
          <dl>${detailRows(r.details)}</dl>
          <p class="muted small">${tHtml('repeatFresh')}</p>
        </div>`;
  }
  if (r?.details) {
    return html`<div class="ftp-result"><div><span class="k">${tHtml('powerBestsSaved')}</span></div><dl>${detailRows(r.details)}${r.vo2est && html`<dt>${tHtml('vo2Estimate')}</dt><dd>${r.vo2est.rel} ml/kg/min</dd>`}</dl></div>`;
  }
  return html`<p class="danger-text">${tHtml('notEnoughData')} — ${tHtml('powerSourceQ')}.</p>`;
}

/** The six ride numbers (time, average power, NP, HR, cadence, energy); '–' when not recorded. */
function summaryStats(st, ridden) {
  const cell = (k, v) => html`<div><span class="k">${k}</span><b>${v ?? '–'}</b></div>`;
  return html`<div class="stats">
          ${cell(tHtml('stTime'), fmtTime(ridden))}${cell(tHtml('stAvgPower'), st.avgPower && `${st.avgPower} W`)}${cell('NP', st.np && `${st.np} W`)}
          ${cell(tHtml('stAvgHr'), st.avgHr && `${st.avgHr} bpm`)}${cell(tHtml('stCadence'), st.avgCadence && `${st.avgCadence} rpm`)}${cell(tHtml('stEnergy'), st.kj && `${st.kj} kJ`)}
        </div>`;
}

/** Rides shorter than this (seconds) are not uploaded automatically; the summary asks first (#37). */
const SHORT_RIDE_S = 15 * 60;

/**
 * Short ride with automatic uploads pending: "Short ride (8:42). Upload to Garmin Connect?" with
 * Upload / Don't upload. Until answered, the destinations show their manual buttons.
 */
const summaryShortRide = (seconds, names) => html`<div class="short-ride" role="group" aria-labelledby="short-ride-q">
          <p id="short-ride-q">${tHtml('shortRideQ', { time: fmtTime(seconds), names: names.join(', ') })}</p>
          <button class="btn ghost sm" data-act="short-skip">${tHtml('dontUpload')}</button><button class="btn sm" data-act="short-up">${tHtml('upload')}</button>
        </div>`;

/**
 * Where the ride goes: Garmin (automatic, upload, or manual import), other platforms, the FIT file.
 * `hold`: automatic uploads wait for the short-ride question, so their rows show the manual buttons.
 */
function summarySyncList({ entry, garmin, autoGarmin, rideSvcs, hold = false }) {
  const garminState = autoGarmin && !hold ? html`<span class="spinner"></span> ${tHtml('uploading')}`
    : garmin.connected && syncMode('garmin') !== 'off' ? html`<button class="btn ghost sm" data-act="garmin-up">${tHtml('upload')}</button>`
      : html`<button class="btn ghost sm" data-act="garmin">${tHtml('importDots')}</button>`;
  const svcRow = (sv) => {
    const auto = sv.connected && svcMode(sv) === 'auto' && !hold;
    const act = auto ? html`<span class="spinner"></span> ${tHtml('uploading')}`
      : sv.connected ? html`<button class="btn ghost sm" data-act="svc-up" data-id="${sv.id}">${tHtml('upload')}</button>`
        : html`<button class="btn ghost sm" data-act="svc-man" data-id="${sv.id}">${tHtml('importDots')}</button>`;
    return html`<div class="sl-row"><span class="svc-logo ext sm">${SVC_LOGO[sv.id]}</span><span class="sl-name">${sv.name}</span><span class="sl-state" id="svc-${sv.id}">${act}</span></div>`;
  };
  return html`<div class="sync-list">
          <div class="sl-row"><span class="svc-logo garmin sm">G</span><span class="sl-name">Garmin Connect</span><span class="sl-state" id="garmin-state">${garminState}</span><div id="garmin-verification" data-garmin-verification role="status"></div>${garminPhoto(entry)}</div>
          ${rideSvcs.map(svcRow)}
          <div class="sl-row sl-file"><span class="sl-name muted">${tHtml('rideFile')}</span><span class="sl-state"><button class="btn ghost sm" data-act="fit">${tHtml('saveFit')}</button></span></div>
        </div>`;
}

/** Plan rides: the next workout of the plan, or "that was the last one". */
function summaryNext(plan, next) {
  if (!next) return html`<p class="done-msg">${tHtml('lastWorkoutDone')}</p>`;
  return html`<div class="next-card"><div class="eyebrow">${tHtml('upNextIn', { name: plan.name })} ${weekDay(next)}</div><h3>${next.title}</h3><div class="meta">${fmtDur(next.duration)} · TSS ~${next.tss}</div>${raw(miniProfile(next.profile, bounds(), { width: 420, height: 48 }))}</div>`;
}

// ------------------------------------------------------------------ end of the ride

/** Summary numbers of the recorded samples: duration, average / normalized power, HR, cadence, kJ, distance. */
function stats(ride) {
  const ps = ride.samples.filter((s) => s.p != null);
  const avg = (arr, k) => { const v = arr.map((x) => x[k]).filter((x) => x != null && x > 0); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  let np = null;
  if (ps.length >= 30) {
    const roll = [];
    for (let i = 29; i < ps.length; i++) { let s = 0; for (let j = i - 29; j <= i; j++) s += ps[j].p; roll.push(Math.pow(s / 30, 4)); }
    np = Math.round(Math.pow(roll.reduce((a, b) => a + b, 0) / roll.length, 0.25));
  }
  const kj = Math.round(ps.reduce((a, s) => a + s.p, 0) / 1000);
  const IF = np ? np / ftp() : null;
  const tss = IF ? Math.round(((ride.ridden * np * IF) / (ftp() * 3600)) * 100) : null;
  return { avgPower: avg(ride.samples, 'p'), np, avgHr: avg(ride.samples, 'hr'), maxHr: Math.max(0, ...ride.samples.map((s) => s.hr || 0)) || null, avgCadence: avg(ride.samples, 'c'), kj: kj || null, tss };
}

/** End of the ride: save the FIT file, add to history and plan, evaluate FTP tests, show the summary, upload to Garmin and services. */
async function finishRide(ride, completed) {
  // Runs once: a controller ▶ on the last segment or a key during the save would otherwise
  // save a second FIT file and history entry. Every ride input checks `ending`.
  if (ride.ending) return;
  ride.ending = true;
  $('#btn-compact').hidden = true;
  clearInterval(ride.loop);
  ride.running = false;
  trainer.setFreeRide(); // don't leave the trainer holding the last ERG target while the summary is open
  // Saving/results must still proceed if the OS rejects a window resize.
  await ride.compact.set(false);
  // ridden to the end: the ring closes and turns into a check, then the summary rises
  const ridToEnd = completed && ride.t >= ride.w.duration - 1;
  const endAnim = ridToEnd && motionOK();
  if (ridToEnd && !ride.test && state.settings.endChime !== false) endChime();
  const animStart = performance.now();
  if (endAnim) {
    ride.ring.update(1, 'var(--ok)');
    $('.panel.seg')?.classList.remove('closing');
    $('.seg-ring')?.classList.add('finished');
    $('#gauge')?.classList.remove('on-target');
  }
  const st = stats(ride);
  const title = ride.info?.title || ride.w.name;
  const result = { status: 'done', planDuration: ride.w.duration, doneDuration: Math.round(ride.ridden), completed, ...st };

  let rideId, image;
  try {
    rideId = newRideId();
    if (ride.samples.length) image = captureImage(ride, rideId, title, st);
  } catch {
    // Even a webview without a usable random source must still save the recording.
    image = null;
  }
  const fit = await saveFit(ride, title);
  const entry = { rideId, file: ride.file, plan: ride.planId, title, startedAt: ride.startedAt?.toISOString(), startDate: image?.startDate, at: new Date().toISOString(), ...result, fitPath: fit?.path || null, distanceKm: fit?.summary?.distanceKm ?? null };
  state.history.unshift(entry); // never capped: old rides stay the rider's (and sync keeps them all)
  if (ride.planId) await markEntry(ride.planId, ride.file, result); else await api.saveState();
  const testResult = ride.test ? await recordTest(ride, title) : null;

  if (endAnim) { const wait = 650 - (performance.now() - animStart); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); }
  await showSummary(ride, { title, completed, st, fit, entry, testResult, endAnim, image });
}

/**
 * Store the ride as a FIT file (for Garmin and export). The planned workout goes in as well: Garmin
 * names the activity after it (and forwards that name to Strava); the rename after the upload comes
 * too late for Strava. Resolves Rust's { path, garminPath, summary } or null (nothing recorded / error).
 */
async function saveFit(ride, title) {
  if (!ride.samples.length) return null;
  const F = ftp(), m = ride.mult();
  const steps = ride.w.segments.map((sg) => ({
    duration: Math.max(1, Math.round(sg.duration)),
    lo: sg.p0 == null || sg.erg === false ? null : Math.round(sg.p0 * F * m),
    hi: sg.p0 == null || sg.erg === false ? null : Math.round(sg.p1 * F * m),
    kind: sg.type === 'warmup' ? 'warmup' : sg.type === 'cooldown' ? 'cooldown' : sg.type === 'off' ? 'rest' : null,
  }));
  return invoke('save_activity', { ride: { name: title, ftp: F, steps, samples: ride.samples.map(({ wall, p, c, hr, v, seg }) => ({ wall, p, c, hr, v, seg })) } })
    .catch((e) => { toast(t('couldNotSaveRide', { e })); return null; });
}

/** FTP test: evaluate the tagged samples, keep new power bests, and add the result to state.tests (not applied yet). */
async function recordTest(ride, title) {
  const testResult = ride.test.protocol ? ride.test.protocol.evaluate(ride.samples) : evaluateGeneric(ride.samples, ride.w);
  if (!testResult) return null;
  const v = vo2max(testResult.vo2, weight());
  if (v) testResult.vo2est = v;
  const bests = { ...(state.settings.bests || {}) };
  for (const [k, val] of Object.entries(testResult.bests || {})) if (val && (!bests[k] || val > bests[k])) bests[k] = val;
  state.settings.bests = bests;
  state.tests = [{ at: new Date().toISOString(), protocol: ride.test.protocol?.id || 'library', name: ride.test.protocol?.name || title, ftp: testResult.ftp, incomplete: !!testResult.incomplete, prevFtp: ftp(), details: testResult.details, cp: testResult.cp ?? null, wPrime: testResult.wPrime ?? null, vo2: testResult.vo2est?.rel ?? null, vo2abs: testResult.vo2est?.abs ?? null, weight: weight(), accepted: false }, ...(state.tests || [])].slice(0, 200);
  await api.saveState();
  return testResult;
}

/**
 * The ride summary dialog: test result, stats, where the ride goes (Garmin, platforms, FIT file) and
 * the next plan workout. Automatic uploads start right away and update their row when done; for a
 * ride under SHORT_RIDE_S they wait until the rider answers the short-ride question.
 */
async function showSummary(ride, { title, completed, st, fit, entry, testResult, endAnim, image }) {
  const [garmin, svcs] = fit ? await Promise.all([invoke('garmin_status').catch(() => ({})), refreshServices()]) : [{}, []];
  const autoGarmin = fit && garmin.connected && syncMode('garmin') === 'auto';
  const rideSvcs = svcs.filter((sv) => svcRoute(sv) && svcMode(sv) !== 'off');
  // automatic destinations: Garmin upload, platforms in auto mode, or opening Garmin's import page
  const autoSvcs = rideSvcs.filter((sv) => sv.connected && svcMode(sv) === 'auto');
  const autoImport = fit && !garmin.connected && !!state.settings.garmin?.autoOpen;
  const pending = new Map();
  if (autoGarmin || autoImport) pending.set('garmin', 'Garmin Connect');
  for (const sv of autoSvcs) pending.set(sv.id, sv.name);
  const hold = pending.size > 0 && entry.doneDuration < SHORT_RIDE_S;
  const askPhoto = image && garmin.connected && syncMode('garmin') !== 'off' && choicePending();
  // Only an automatic long ride can already be uploading while the choice is
  // pending. A short ride needs the photo named at the time of confirmation.
  let resolveChoice;
  const waitForChoice = askPhoto && autoGarmin && !hold && new Promise(resolve => { resolveChoice = resolve; });
  let withPhoto = !!image && imageApproved();
  const names = () => [...pending].map(([id, name]) =>
    id === 'garmin' && autoGarmin && withPhoto ? t('garminWithPhoto') : name);
  const plan = ride.planId && planById(ride.planId);
  const next = plan && planProgress(plan).next;
  const heading = tHtml(ride.test ? 'ftpTestResult' : completed ? 'workoutComplete' : 'workoutSaved');
  openModal(html`
    <div class="summary">
      <div class="eyebrow">${heading}</div>
      <h2>${title}</h2>
      ${ride.test && summaryTest(testResult)}
      ${summaryStats(st, ride.ridden)}
      ${ride.samples.length > 0 && html`<div class="summary-image" role="status"></div>`}
      ${askPhoto && imageNotice()}
      ${hold && summaryShortRide(entry.doneDuration, names())}
      ${fit && summarySyncList({ entry, garmin, autoGarmin, rideSvcs, hold })}
      ${plan && summaryNext(plan, next)}
      <div class="modal-actions">
        <button class="btn ${next ? 'ghost' : 'primary'}" data-act="home">${tHtml('done')}</button>
        ${next && html`<button class="btn primary" data-act="next">${tHtml('startNextNow')}</button>`}
      </div>
    </div>`, endAnim ? 'small sticky rise' : 'small sticky');
  const imageRow = $('.summary-image', modal);
  onDialogEnd(() => {
    // The modal keeps its contents when hidden. Release the thumbnail and the ride captured by handlers.
    resolveChoice?.(false);
    lastImage?.then(resolveImage);
    imageRow?.remove();
    modal.onclick = null;
  });
  const ftpEl = ride.test && testResult?.ftp && motionOK() ? $('.ftp-result > div > b', modal) : null;
  if (ftpEl) countUp(ftpEl, ftp(), testResult.ftp, (v) => `${v} W`, endAnim ? 450 : 150);

  // upload state per destination row: spinner → link / ✓ / failure with retry
  const summary = $('.summary', modal);
  const rowState = (id, frag) => { const el = $(`#${id}`, summary); if (el?.isConnected) mount(el, frag); return el; };
  const uploaded = (url) => (url ? html`<a href="#" class="link" data-act="open-url" data-url="${url}">${tHtml('uploaded')}</a>` : html`<span class="ok-text">${tHtml('uploaded')}</span>`);
  const updateQuestion = (started) => {
    pending.delete(started);
    const question = $('#short-ride-q', summary);
    if (!question) return;
    if (!pending.size) {
      question.closest('.short-ride').remove();
      announce(t('shortUploadsStarted'));
      return;
    }
    const updated = t('shortRideQ', { time: fmtTime(entry.doneDuration), names: names().join(', ') });
    if (question.textContent !== updated) {
      question.textContent = updated;
      announce(updated);
    }
  };
  // A recoverable save failure keeps the original request pending until
  // a successful retry or the last in-flight save after the summary closes.
  let resolveImage, lastImage;
  const imageSaved = image && new Promise(resolve => { resolveImage = resolve; });
  const renderImage = () => {
    const saved = showImage(imageRow, image).then(() => !!image?.saved);
    if (image) {
      imagePending(image, saved);
      lastImage = saved;
      saved.then(ok => { if (ok) resolveImage(true); });
    }
  };
  if (imageRow) renderImage();
  const choosePhoto = async enabled => {
    const notice = $('.photo-choice', summary);
    for (const button of notice.querySelectorAll('button')) button.disabled = true;
    const saved = saveImageChoice(enabled);
    resolveChoice?.(saved.then(ok => ok && enabled));
    withPhoto = await saved && enabled;
    if (notice.isConnected) {
      updateQuestion();
      notice.remove();
      $('[data-act=short-up], [data-act=garmin-up], [data-act=home]', summary)?.focus();
    }
  };
  const doGarmin = async (permission = withPhoto) => {
    const riderId = state.id;
    updateQuestion('garmin');
    if (!waitForChoice) $('.photo-choice', summary)?.remove();
    rowState('garmin-state', html`<span class="spinner"></span> ${tHtml('uploadingGarmin')}`);
    try {
      const requested = Promise.all([imageSaved, permission]).then(([saved, approved]) => saved && approved);
      rowState('garmin-state', uploaded((await uploadToGarmin(entry, requested)).url));
      rowState('garmin-verification', garminVerification(entry));
    } catch (e) {
      rowState('garmin-state', html`<span class="danger-text" title="${String(e)}">${tHtml('uploadFailed')}</span> <button class="btn ghost sm" data-act="garmin-up">${tHtml('retry')}</button> <button class="btn ghost sm" data-act="garmin">${tHtml('manual')}</button>`);
    } finally {
      refreshGarminHistory(riderId, entry);
    }
  };
  const doSvc = async (id) => {
    updateQuestion(id);
    rowState(`svc-${id}`, html`<span class="spinner"></span> ${tHtml('uploading')}`);
    try { rowState(`svc-${id}`, uploaded((await uploadToService(entry, id)).url)); } catch (err) {
      rowState(`svc-${id}`, html`<span class="danger-text" title="${String(err)}">${tHtml('failed')}</span> <button class="btn ghost sm" data-act="svc-up" data-id="${id}">${tHtml('retry')}</button>`);
    } finally { refreshServiceHistory(entry); }
  };
  const leave = () => { closeModal(); return ride.close(); };
  const doImport = () => { updateQuestion('garmin'); garminImport(fit.path); };
  const startAutoUploads = () => {
    if (pending.has('garmin')) {
      if (autoGarmin) doGarmin(waitForChoice || withPhoto);
      else doImport();
    }
    for (const sv of autoSvcs) if (pending.has(sv.id)) doSvc(sv.id);
  };
  bindActions(modal, {
    'photo-keep': () => choosePhoto(true),
    'photo-disable': () => choosePhoto(false),
    // short-ride question: upload everywhere it would have gone automatically, or leave it manual
    'short-up': (el) => { el.closest('.short-ride').remove(); startAutoUploads(); },
    'short-skip': (el) => el.closest('.short-ride').remove(),
    apply: (el) => { applyFtp(state.tests[0]); mount(el.closest('.ftp-actions'), badge(tHtml('ftpUpdated', { w: state.tests[0].ftp }), 'ok')); },
    keep: (el) => mount(el.closest('.ftp-actions'), html`<span class="muted small">${tHtml('keptFtp')}</span>`),
    garmin: doImport,
    'garmin-up': () => doGarmin(),
    'garmin-check': (el) => checkGarminActivity(el, entry),
    'svc-up': (el) => doSvc(el.dataset.id),
    'svc-man': (el) => manualImport(el.dataset.id, fit.path),
    fit: () => exportFit(fit.path),
    'image-preview': summaryPreview(summary, entry),
    'image-save': (el) => exportImage(el, entry),
    'image-retry': renderImage,
    home: leave,
    next: async () => { await leave(); startRide(next.file, plan.id); },
  });
  if (!hold) startAutoUploads();
}

// Resolve language, theme tokens and FTP before a test result or a new ride can change them.
function captureImage(ride, rideId, title, st) {
  const root = getComputedStyle(document.documentElement);
  const style = {};
  for (const key of ['bg', 'text', 'text-2', 'accent', 'trace', 'font', 'num']) style[key] = root.getPropertyValue(`--${key}`).trim();
  const locale = fmtLocale(), start = ride.startedAt;
  const hasPower = ride.samples.some((s) => s.p != null);
  const hasTargets = ride.samples.some((s) => s.tp != null);
  const metrics = [[t('bDuration'), fmtTime(ride.ridden)]];
  if (st.avgPower != null) metrics.push([t('imageAvgPower'), `${st.avgPower} W`]);
  if (st.tss != null) metrics.push(['TSS', String(st.tss)]);
  return {
    riderId: state.id, rideId, title, locale, style, ftp: ftp(), bounds: [...bounds()], metrics,
    startDate: new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    date: start.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
    note: !hasPower && hasTargets ? t('noPowerTitle') : null,
    samples: hasPower || hasTargets ? ride.samples.map(({ p, tp }) => ({ p, tp })) : [],
  };
}

// The packaged webview allows data: images under its CSP.
function dataUrl(png) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(png);
  });
}

async function showImage(row, image) {
  if (image) {
    mount(row, html`<span class="spinner"></span> ${tHtml('imagePending')}`);
    try {
      // A late encoder still owns this ride after Done, even across a rider switch.
      const { riderId, rideId } = image;
      image.token ??= await invoke('begin_activity_image', { riderId, rideId });
      image.src ??= await dataUrl(await renderSummaryImage(image));
      image.samples = null;
      if (!image.saved) {
        await invoke('save_activity_image', { riderId, rideId, token: image.token, png: image.src.split(',')[1] });
        image.saved = true;
      }
      if (!row.isConnected) return;
      const img = new Image(96, 120);
      img.alt = [image.title, image.date, ...image.metrics.map(([key, value]) => `${key} ${value}`), image.note].filter(Boolean).join(' · ');
      img.src = image.src;
      await img.decode();
      if (row.isConnected) thumbnail(row, img);
      return;
    } catch { /* The ride and uploads are independent. Retry only the image. */ }
  }
  if (row.isConnected) mount(row, html`<span class="danger-text">${tHtml('imageFailed')}</span>
    ${image && html`<button class="btn ghost sm" data-act="image-retry">${tHtml('retry')}</button>`}`);
}
