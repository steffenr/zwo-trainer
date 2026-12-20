// Pieces shared by the views (Home, plan page, Workouts, FTP Tests, the workout preview): plan or collection
// (isPlan, planMeta, showWeekDay), the plan description block, favourites (favs, isFav, starBtn), the plan
// progress bar, the "W3 D2" tag, one workout row (workoutRow) and one segment in words (segmentText, also
// the ride chart's tooltip). Imports only core.js and leaf modules, so it is not part of an import cycle.
import { ZONES, FREE_COLOR, zoneBands, zoneOf, fmtTime, fmtDur, miniProfile, Diagram, motionOK } from '../render.js';
import { renderMarkdown, markdownPlain, smartTrim } from '../markdown.js';
import { t, pct } from '../i18n/index.js';
import { html, raw, tHtml, tText, mount } from '../html.js';
import { closeBtn } from '../components/dialog.js';
import { infoFor } from '../components/forms.js';
import { wdTag, zoneTag } from '../components/indicators.js';
import { $, openModal, announce, state, bounds, ftp, planById, folderOf, lastRidden, lastRiddenText, justDone } from '../core.js';

export {
  isPlan, fileInPlan, planWeeks, planMeta, showWeekDay, descriptionBlock, favs, isFav, starBtn, progressBar, weekDay,
  workoutRow, segmentText, zoneBreakdown, workoutPreview,
};

/** Workout category → zone number (1–5; 0 = no single zone). Shared by both builders. */
export const CATEGORY_ZONE = { auto: 0, recovery: 1, endurance: 2, tempo: 3, sweetspot: 4, threshold: 4, vo2max: 5, anaerobic: 5, sprint: 5 };

/** Focus areas (engine WEAKNESSES, passed in so the engine stays off the startup path) as checkbox cards
 *  with the zone dot of the workouts they add, like the workout type cards. */
export function focusChoices(weaknesses, selected = []) {
  const tip = infoFor('bWeak', 'iFocus');
  return html`<fieldset class="b-choices b-focus"><legend>${tHtml('bWeak')}${tip.button}</legend>${tip.panel}
    ${Object.entries(weaknesses).map(([w, { category }]) => html`<label>
      <input type="checkbox" name="weaknesses" value="${w}" ${selected.includes(w) && 'checked'}>
      ${tHtml(`builder.${w}`)}${CATEGORY_ZONE[category] > 0 && html`<i style="background:${ZONES[CATEGORY_ZONE[category] - 1].color}"></i>`}</label>`)}
  </fieldset>`;
}

export function intensityChoices(selected) {
  const levels = [1, 2, 3, 4, 5];
  if (!levels.includes(selected)) selected = 3;
  const tip = infoFor('intensity', 'iIntensity');
  return html`<fieldset class="b-choices"><legend>${tHtml('intensity')}${tip.button}</legend>${tip.panel}
    ${levels.map((n) => html`<label><input type="radio" name="intensity" value="${n}" ${n === selected && 'checked'}>
      ${tHtml(`builder.level${n}`)}</label>`)}
  </fieldset>`;
}

/** Folder shown under Plans? Rider override first, then folders already ridden as a plan, then
 *  the library's guess (≥ 2 weeks = plan, otherwise a collection that lives in Workouts only). */
function isPlan(p) {
  if (!p) return false;
  const o = state.settings.folderKinds?.[p.id];
  if (o) return o === 'plan';
  if (state.activePlan === p.id || Object.keys(state.plans?.[p.id]?.entries || {}).length) return true;
  return p.kind !== 'collection';
}
const fileInPlan = (file, scan) => isPlan(planById(folderOf(file), scan));
const planWeeks = (p) => (p.kind === 'plan' && p.weeks ? p.weeks : null);
const planMeta = (p) => [t('nWorkouts', { n: p.count }), planWeeks(p) ? t('nWeeks', { n: planWeeks(p) }) : null, fmtDur(p.duration)].filter(Boolean).join(' · ');
/** Workouts of a collection carry fake Week01_DayNN numbers — don't show them. */
const showWeekDay = (w) => planById(folderOf(w.file))?.kind === 'plan';

/** Description block: a smart-trimmed ~300-character preview that expands to the full Markdown. */
const DESC_PREVIEW = 300;
function descriptionBlock(md) {
  if (!md) return html``;
  const { text, cut } = smartTrim(markdownPlain(md), DESC_PREVIEW);
  // renderMarkdown() escapes everything itself and only emits its own tags, so its output is trusted
  const full = raw(renderMarkdown(md));
  if (!cut) return html`<section class="plan-desc card"><div class="md">${full}</div></section>`;
  return html`<section class="plan-desc card is-collapsed">
    <div class="md md-preview"><p>${text} <a href="#" class="md-toggle" data-act="desc-toggle">${tHtml('showMore')}</a></p></div>
    <div class="md md-full">${full}<p><a href="#" class="md-toggle" data-act="desc-toggle">${tHtml('showLess')}</a></p></div>
  </section>`;
}

const favs = () => (state.favorites ||= []);
const isFav = (file) => favs().includes(file);

/** Favourite toggle (☆ / ★) for a workout file. */
const starBtn = (file) => html`<button class="star ${isFav(file) ? 'on' : ''}" data-act="fav" data-file="${file}" title="${tText(isFav(file) ? 'favRemove' : 'favAdd')}" aria-label="${tText('favorite')}">${isFav(file) ? '★' : '☆'}</button>`;

/** Plan progress bar (done / skipped); remembers the last widths per plan so the bar can glide to new values. */
function progressBar(pp, id) {
  const d = (pp.done / pp.total) * 100, s = (pp.skipped / pp.total) * 100;
  return html`<div class="pbar"${id && html` data-pid="${id}" data-d="${d}" data-s="${s}"`} title="${tText('progressTitle', { done: pp.done, skipped: pp.skipped, total: pp.total })}"><i class="d" style="width:${d}%"></i><i class="s" style="width:${s}%"></i></div>`;
}

/** "W3 D2" tag for a plan workout (nothing outside plans). */
function weekDay(w) {
  return w.week ? wdTag(tHtml('weekDayShort', { w: w.week, d: w.day })) : '';
}

/** Status column of a workout row: done (pops once right after the ride) · skipped · next · locked · ridden before · empty. */
function rowStatus(w, { status, isNext, locked } = {}) {
  const st = (cls, titleKey, mark) => html`<span class="st ${cls}" title="${tText(titleKey)}">${mark}</span>`;
  return status === 'done' ? st(`done${justDone === w.file && !document.body.classList.contains('riding') ? ' just-done' : ''}`, 'stDone', '✓')
    : status === 'skipped' ? st('skipped', 'stSkipped', '↷')
      : isNext ? st('next', 'upNext', '●')
        : locked ? st('locked', 'stLocked', '🔒')
          : lastRidden.has(w.file) ? st('ridden', 'stRidden', '✓') : html`<span class="st"></span>`;
}

/** Sub-line under a workout row's title (note · folder · week-day · last ridden), only when it adds something. */
function rowSub(w, { showFolder, note } = {}) {
  const folder = showFolder ? (planById(folderOf(w.file))?.name || '') : '';
  const wd = w.week && showWeekDay(w);
  const sub = [note, folder, wd ? t('weekDayShort', { w: w.week, d: w.day }) : '', lastRiddenText(w.file)].filter(Boolean).join(' · ');
  return sub && (showFolder || note || lastRidden.has(w.file)) && html`<small>${showFolder || note ? sub : lastRiddenText(w.file)}</small>`;
}

/** Main action of a workout row: start / skip the next plan workout, undo a skip, or ride free. */
function rowMain(w, { isNext, status, free } = {}) {
  return isNext ? html`<button class="btn primary sm" data-act="start-next">${tHtml('start')}</button><button class="btn ghost sm" data-act="skip-next">${tHtml('skip')}</button>`
    : status === 'skipped' ? html`<button class="btn ghost sm" data-act="unskip" data-file="${w.file}">${tHtml('undoSkip')}</button>`
      : free && html`<button class="btn ghost sm" data-act="ride-free" data-file="${w.file}">${tHtml('ride')}</button>`;
}

/** One workout row (.wrow): status, title, mini profile, duration, zone/TSS and actions. Used by plans, Workouts, Favorites and FTP Tests. */
function workoutRow(w, o = {}) {
  const { showFolder, favTools } = o;
  const wd = w.week && showWeekDay(w);
  const favMove = favTools && html`<span class="favtools"><button class="btn ghost sm" data-act="fav-up" data-file="${w.file}" title="${tText('moveUp')}">↑</button><button class="btn ghost sm" data-act="fav-down" data-file="${w.file}" title="${tText('moveDown')}">↓</button></span>`;
  return html`<div class="wrow ${o.isNext ? 'is-next' : ''} ${o.status || ''}" data-act="preview" data-file="${w.file}" tabindex="0">
    ${rowStatus(w, o)}
    <div class="wtitle">${!showFolder && wd && wdTag(tHtml('dayShort', { d: w.day }))}<div class="wt"><span>${w.title}</span>${rowSub(w, o)}</div></div>
    <div class="wprof">${raw(miniProfile(w.profile, bounds(), { width: 200, height: 28 }))}</div>
    <div class="wdur">${fmtDur(w.duration)}</div>
    <div class="wtss">${zoneTag(w.zone)}<span title="${tText('tssTitle')}">${w.tss ?? '–'}<small> TSS</small></span></div>
    <div class="wact">${favMove}${starBtn(w.file)}<button class="more" data-act="more" data-file="${w.file}" title="${tText('more')}" aria-label="${tText('moreActions')}">⋯</button>${rowMain(w, o)}</div>
  </div>`;
}

function targetText(s, watts) {
  if (s.p0 === null) return s.type === 'maxeffort' ? t('maxEffort') : t('freeRide');
  const a = Math.round(s.p0 * 100), b = Math.round(s.p1 * 100);
  const wa = Math.round(s.p0 * watts), wb = Math.round(s.p1 * watts);
  return a === b ? `${pct(a)} · ${wa} W` : `${pct(`${a}–${b}`)} · ${wa}–${wb} W`;
}

/** One segment in words (name, type, duration, target, cadence, zone): chart tooltip and preview line. */
function segmentText(s, watts = ftp()) {
  const kind = tHtml({ steady: 'segSteady', recovery: 'bRecovery', warmup: 'segWarmup', cooldown: 'segCooldown', ramp: 'segRamp', on: 'segOn', off: 'segOff', freeride: 'freeRide', maxeffort: 'maxEffort' }[s.type] || 'segment');
  const z = s.p0 !== null ? zoneOf((s.p0 + s.p1) / 2, bounds()) : null;
  return html`<b>${s.label}${s.reps > 0 && ` (${s.rep}/${s.reps})`}</b> ${kind} · ${fmtTime(s.duration)} · ${targetText(s, watts)}${s.cadence > 0 && ` · ${s.cadence} rpm`}${z && html` · <span style="color:var(--z${z.id}-ink)">${z.short} ${z.name}</span>`}`;
}

/** Shared presentation only. The caller supplies the FTP and binds its own actions. */
function workoutPreview(workout, watts, { eyebrow, title, meta, tools, details, actions }) {
  const count = workout.segments.length;
  const modal = openModal(html`
    <div class="pv-head">
      <div><div class="eyebrow">${eyebrow}</div><h2>${title}</h2><div class="meta">${meta}</div></div>
      <div class="pv-tools">${tools}${closeBtn()}</div>
    </div>
    <div class="pv-diagram" ${count > 0 && html`tabindex="0" role="slider" aria-label="${tText('segment')}"
      aria-valuemin="1" aria-valuemax="${count}" aria-valuenow="1"`}></div>
    <div class="seg-info muted">${tHtml('tapSegment', { ftp: watts })}</div>
    ${zoneBreakdown(workout)}
    ${details}
    ${actions && html`<div class="modal-actions">${actions}</div>`}`, 'wide');

  const chart = $('.pv-diagram', modal);
  const info = $('.seg-info', modal);
  let selected = 0;
  function select(i) {
    selected = i;
    d.highlight(i);
    mount(info, segmentText(workout.segments[i], watts));
    const value = `${i + 1}/${count} · ${info.textContent.trim()}`;
    chart.setAttribute('aria-valuenow', i + 1);
    chart.setAttribute('aria-valuetext', value);
    announce(value);
  }
  const d = new Diagram(chart, workout, { bounds: bounds(), ftp: watts, onSelect: select });
  chart.onfocus = () => select(selected);
  chart.onkeydown = (e) => {
    const next = { ArrowRight: selected + 1, ArrowUp: selected + 1, ArrowLeft: selected - 1,
      ArrowDown: selected - 1, Home: 0, End: count - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    if (next >= 0 && next < count) select(next);
  };
  if (motionOK()) d.segEls.forEach((g, i) => { g.style.animationDelay = `${80 + Math.min(i, 30) * 12}ms`; g.classList.add('grow'); });
  return modal;
}

/** Seconds per zone of a workout, for the zone bar and legend in the editor and workout preview. */
function zoneBreakdown(workout, { showTime = false } = {}) {
  const secs = [0, 0, 0, 0, 0];
  let free = 0;
  for (const s of workout.segments) {
    if (s.p0 === null) { free += s.duration; continue; }
    // Count even the narrow bands merged away for display in the chart.
    for (const { id, from, to } of zoneBands(s, bounds(), 0)) secs[id - 1] += (to - from) * s.duration;
  }
  const total = workout.duration || 1;
  return html`<div class="zones-bar">${ZONES.map((z, i) => secs[i] > 0 && html`<i style="flex:${secs[i]};background:${z.color}" title="${z.short} ${z.name}: ${fmtTime(secs[i])}"></i>`)}${free > 0 && html`<i style="flex:${free};background:${FREE_COLOR}" title="${tText('freeRide')} ${fmtTime(free)}"></i>`}</div>
  <div class="zones-legend">${ZONES.map((z, i) => html`<span><i style="background:${z.color}"></i>${z.short} ${z.name}
    ${showTime && fmtTime(secs[i])} <b>${pct(Math.round((secs[i] / total) * 100))}</b></span>`)}
    ${showTime && free > 0 && html`<span><i style="background:${FREE_COLOR}"></i>${tHtml('freeRide')} ${fmtTime(free)}</span>`}</div>`;
}
