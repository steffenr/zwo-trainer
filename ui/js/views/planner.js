// Lazy route. app.js and actions.js are used only after boot.
import { $, $$, profiles, state, ftp, weight, confirmDialog, toast, announce, planById } from '../core.js';
import { api, loadLibrary, saveRoot } from '../app.js';
import { bindActions } from '../actions.js';
import { invoke } from '../ble.js';
import { html, mount, tHtml, tText } from '../html.js';
import { t, fmtLocale } from '../i18n/index.js';
import { fmtDur, ZONES } from '../render.js';
import { intensityChoices, focusChoices, CATEGORY_ZONE } from './parts.js';
import { protocolById } from '../tests.js';
import { weeklyHours, halfHours } from '../builder/model.js';
import { pills, info, infoFor } from '../components/forms.js';
import { planRecipe, readPlanDraft, writePlanDraft, saveRecipe } from '../builder/plans.js';
import { engineData } from '../builder/engine/data.js';
import { GOALS, RIDER_TYPES, WEAKNESSES } from '../builder/engine/single.js';
import { buildPlan, reservation, sharedSession, swapSession } from '../builder/engine/plan.js';
import { preview, overview, inspect, weekday, load } from './plan-preview.js';

const steps = ['plRider', 'bGoal', 'plWeek', 'plPreview'];
const experience = ['new', 'one', 'two', 'many'];
const styles = { auto: 'plAuto', pyramidal: 'plPyramid', polarized: 'plPolar', sweetspot: 'builder.sweetspot' };
const tests = { off: 'off', beginning: 'plBeginning', end: 'plEnd', both: 'plBoth' };

// How the length was chosen (lengthBy, eventDate) is not compared: the weeks it produced are.
function comparisonKey({ weaknesses, days, protocol, lengthBy, eventDate, ...rest }) {
  return JSON.stringify({ ...rest, protocol: rest.tests === 'off' ? undefined : protocol, weaknesses: weaknesses.toSorted(),
    days: days.map(({ day, minutes, outdoor }) => [day, minutes, !!minutes && outdoor]) });
}

function preferences(p) {
  return {
    goal: Object.keys(GOALS).includes(p.goal) ? p.goal : 'fitness',
    intensity: [1, 2, 3, 4, 5].includes(p.intensity) ? p.intensity : 3,
    riderType: Object.keys(RIDER_TYPES).includes(p.riderType) ? p.riderType : 'allrounder',
    weaknesses: Object.keys(WEAKNESSES).filter((w) => Array.isArray(p.weaknesses) && p.weaknesses.includes(w)),
    cadence: p.cadence === true,
    lengthBy: p.lengthBy === 'event' ? 'event' : 'weeks',
    eventDate: typeof p.eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.eventDate) ? p.eventDate : '',
  };
}

const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const longDate = (d) => d.toLocaleDateString(fmtLocale(), { day: 'numeric', month: 'long' });

/** Plan weeks for an event date: the plan starts next Monday and its last week holds the event. `raw` is
 *  the unclamped count, `start` the Monday to start on (later than next Monday for events over 16 weeks away). */
function eventWeeks(date, today = new Date()) {
  if (!date) return null;
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
  const [y, m, d] = date.split('-').map(Number);
  const days = Math.round((new Date(y, m - 1, d) - monday) / 86400000);
  const raw = days < 0 ? 0 : Math.floor(days / 7) + 1;
  const weeks = Math.min(16, Math.max(4, raw));
  const start = new Date(monday);
  start.setDate(start.getDate() + 7 * Math.max(0, raw - 16));
  return { raw, weeks, start };
}

function eventNote(date) {
  const e = eventWeeks(date);
  if (!e) return t('plEventPick');
  if (e.raw === 0) return t('plEventNow');
  const weeks = t('nWeeks', { n: e.raw });
  if (e.raw < 4) return t('plEventSoon', { weeks });
  if (e.raw > 16) return t('plEventFar', { weeks, date: longDate(e.start) });
  return t('plEventFits', { weeks, date: longDate(e.start) });
}

function defaults() {
  const p = state.settings.builder || {};
  return {
    ftp: ftp(), weight: weight(), hours: halfHours(weeklyHours(state.history || []) ?? p.hours),
    years: experience.includes(p.years) ? experience.indexOf(p.years) : 1, weeks: 12,
    ...preferences(p), style: 'auto', tests: 'off', protocol: 'ramp',
    days: [0, 60, 0, 45, 0, 90, 0].map((minutes, i) => ({ day: i + 1, minutes, outdoor: false })),
  };
}

/** Available time (indoor, then outdoor) against the usual weekly hours (tick). The text beside it says the same. */
function meter(indoor, outdoor, hours) {
  const usual = hours > 0 ? hours * 60 : 0;
  const scale = Math.max(indoor + outdoor, usual, 60) * 1.1;
  const width = (minutes) => `width:${(100 * minutes / scale).toFixed(1)}%`;
  return html`<span class="pl-meter ${usual > 0 && indoor + outdoor > usual * 2 && 'over'}" aria-hidden="true">
    <i style="${width(indoor)}"></i><i class="out" style="${width(outdoor)}"></i>
    ${usual > 0 && html`<u style="left:${(100 * usual / scale).toFixed(1)}%"></u>`}</span>`;
}

/** How a goal's key sessions spread over the zones (weighted by their order in each phase). Decorative: the
 *  goal's description says it in words. */
function goalMix(goal) {
  const weight = [0, 0, 0, 0, 0];
  for (const list of Object.values(GOALS[goal].phases)) {
    list.forEach((category, i) => { const z = CATEGORY_ZONE[category]; if (z) weight[z - 1] += 3 - Math.min(i, 2); });
  }
  return html`<span class="pl-mix" aria-hidden="true">${weight.map((w, i) => w > 0 && html`<i style="flex:${w};background:${ZONES[i].color}"></i>`)}</span>`;
}

function summary(p) {
  const minutes = (outdoor) => p.days.reduce((n, d) => n + (d.outdoor === outdoor ? d.minutes : 0), 0);
  const indoor = minutes(false), outdoor = minutes(true);
  return html`<div><div class="eyebrow">${tHtml('plRider')}</div>
      <strong>${p.ftp ?? '–'} W${p.weight != null && html` · ${p.weight} kg`}${p.ftp > 0 && p.weight > 0 && html` · ${(p.ftp / p.weight).toFixed(1)} W/kg`}</strong>
      ${t(`builder.${experience[p.years]}`)} · ${t(`builder.${p.riderType}`)}</div>
    <div><div class="eyebrow">${tHtml('bGoal')}</div>
      <strong>${t(`builder.${p.goal}`)} · ${tHtml('nWeeks', { n: p.weeks })}</strong>
      ${p.lengthBy === 'event' && p.eventDate && html`<div>${tHtml('plByEvent')} · ${longDate(new Date(p.eventDate + 'T00:00'))}</div>`}
      ${t(styles[p.style])} · ${t(`builder.level${p.intensity}`)}
      ${p.weaknesses.length > 0 && html`<div>${p.weaknesses.map((w) => t(`builder.${w}`)).join(' · ')}</div>`}
      ${p.cadence && html`<div>${tHtml('bCadence')}</div>`}</div>
    <div><div class="eyebrow">${tHtml('plAvailable')}</div>
      <strong>${fmtDur((indoor + outdoor) * 60)} · ${tHtml('plUsual', { time: p.hours == null ? '–' : fmtDur(p.hours * 3600) })}</strong>
      ${meter(indoor, outdoor, p.hours)}
      ${tHtml('plIndoor')} ${fmtDur(indoor * 60)} · ${tHtml('plOutdoor')} ${fmtDur(outdoor * 60)}
      ${p.tests !== 'off' && html`<div>${protocolById(p.protocol).name} · ${t(tests[p.tests])}</div>`}</div>`;
}

function rider(p) {
  const hoursTip = info(tText('bHours'), `${t('iHours')} ${t(weeklyHours(state.history || []) == null ? 'bNoHistory' : 'bHistory')}`);
  return html`<p class="meta">${tHtml('plLocal')}</p>
    <div class="b-fields">
      <label>FTP (W)<input type="number" name="ftp" min="50" max="600" required value="${p.ftp}"></label>
      <label>${tHtml('weight')} (kg, ${tHtml('plOptional')})<input type="number" name="weight" min="30" max="200" step="0.1" value="${p.weight}"></label>
    </div>
    <div class="b-duration b-slider">
      <span class="b-label"><label for="pl-hours">${tHtml('bHours')}</label>${hoursTip.button}</span>
      0 <input id="pl-hours" type="range" name="hours" min="0" max="35" step="0.5" value="${p.hours}"
        aria-valuetext="${fmtDur(p.hours * 3600)}"> 35 h
      <output for="pl-hours">${fmtDur(p.hours * 3600)}</output>
      ${hoursTip.panel}
    </div>
    ${pills('years', tHtml('bExperience'), experience.map((v) => [v, tHtml(`builder.${v}`)]), experience[p.years],
      { tip: infoFor('bExperience', 'iYears') })}`;
}

function goal(p) {
  const styleTip = infoFor('plStyle', 'iStyle'), cadenceTip = infoFor('bCadence', 'iCadence');
  return html`<fieldset class="b-choices pl-goals"><legend class="sr-only">${tHtml('bGoal')}</legend>
      ${Object.keys(GOALS).map((v) => html`<label><input type="radio" name="goal" value="${v}" ${v === p.goal && 'checked'}>
        <span>${tHtml(`builder.${v}`)}<small>${tHtml(`plGoal.${v}`)}</small>${goalMix(v)}</span></label>`)}
    </fieldset>
    <fieldset class="pl-length"><legend>${tHtml('plLengthBy')}</legend>
      <div class="pl-seg">${[['weeks', 'plByWeeks'], ['event', 'plByEvent']].map(([v, key]) => html`<label>
        <input type="radio" name="lengthBy" value="${v}" ${p.lengthBy === v && 'checked'}>${tHtml(key)}</label>`)}</div>
      <div class="b-duration b-slider" ${p.lengthBy === 'event' && 'hidden'}>
        <label for="pl-weeks">${tHtml('plLength')}</label>
        4 <input id="pl-weeks" type="range" name="weeks" min="4" max="16" step="1" value="${p.weeks}" aria-valuetext="${tText('nWeeks', { n: p.weeks })}"> 16
        <output for="pl-weeks">${tHtml('nWeeks', { n: p.weeks })}</output>
      </div>
      <div class="pl-event" ${p.lengthBy !== 'event' && 'hidden'}>
        <label>${tHtml('plEventDate')}<input type="date" name="eventDate" value="${p.eventDate}"
          min="${isoDate(new Date(Date.now() + 86400000))}" aria-describedby="pl-event-note" ${p.lengthBy === 'event' && 'required'}></label>
        <p class="meta" id="pl-event-note" role="status">${eventNote(p.eventDate)}</p>
      </div>
    </fieldset>
    <details><summary>${tHtml('advanced')}</summary>
      <fieldset class="b-choices pl-four"><legend>${tHtml('plStyle')}${styleTip.button}</legend>${styleTip.panel}
        ${Object.entries(styles).map(([v, key]) => html`<label><input type="radio" name="style" value="${v}" ${v === p.style && 'checked'}>
          ${tHtml(key)}</label>`)}
      </fieldset>
      ${intensityChoices(p.intensity)}
      ${pills('riderType', tHtml('bRider'), Object.keys(RIDER_TYPES).map((v) => [v, tHtml(`builder.${v}`)]), p.riderType,
        { tip: infoFor('bRider', 'iRider') })}
      ${focusChoices(WEAKNESSES, p.weaknesses)}
      <div class="b-check"><label><input type="checkbox" name="cadence" ${p.cadence && 'checked'}> ${tHtml('bCadence')}</label>${cadenceTip.button}</div>
      ${cadenceTip.panel}
    </details>`;
}

const atLimit = (minutes, delta) => delta < 0 ? minutes <= 30 : minutes >= 300;

function dayTile({ day, minutes, outdoor }) {
  const label = weekday(day);
  const radio = (name, value, key, checked) => html`<label>
    <input type="radio" name="${name}${day}" value="${value}" ${checked && 'checked'}
      aria-label="${label} · ${tText(key)}">${tHtml(key)}</label>`;
  const adjust = (delta) => {
    const sign = delta < 0 ? '−' : '+';
    const title = `${label} · ${sign}${tText('bMinutesShort', { n: Math.abs(delta) })}`;
    return html`<button type="button" class="btn sm" data-act="adjust" data-delta="${delta}"
      aria-label="${title}" title="${title}" ${atLimit(minutes, delta) && 'disabled'}>${sign}</button>`;
  };
  return html`<fieldset data-day="${day}"><legend>${label}</legend>
    <div class="pl-seg pl-mode">${radio('day', 'rest', 'plRest', !minutes)}${radio('day', 'ride', 'ride', !!minutes)}</div>
    <div class="pl-ride" ${!minutes && 'hidden'}>
      <div class="pl-seg">${radio('place', 'indoor', 'plIndoor', !outdoor)}${radio('place', 'outdoor', 'plOutdoor', outdoor)}</div>
      <div class="pl-time">${adjust(-15)}<output aria-label="${label} · ${tText('plMax')}">${tHtml('bMinutesShort', { n: minutes })}</output>${adjust(15)}</div>
    </div>
  </fieldset>`;
}

function week(p) {
  return html`<p class="meta">${tHtml('plRepeat')}</p>
    <div class="pl-days">${p.days.map(dayTile)}</div>
    <div class="pl-tests">
      ${pills('tests', tHtml('ftpTest'), Object.entries(tests).map(([v, key]) => [v, tHtml(key)]), p.tests,
        { tip: infoFor('ftpTest', 'iTests') })}
      ${pills('protocol', tHtml('plTest'), ['ramp', 'ramp-lite', '20min'].map((v) => [v, protocolById(v).name]), p.protocol,
        { hidden: p.tests === 'off', cls: 'pl-protocol', tip: info(tText('plTest'), protocolById(p.protocol).about) })}
    </div><div role="status" id="pl-check"></div>`;
}

function check(form, p) {
  const needed = p.tests === 'off' ? 0 : reservation(p.protocol, p.ftp);
  const indoor = p.days.filter((d) => d.minutes && !d.outdoor);
  const total = p.days.reduce((n, d) => n + d.minutes, 0);
  const error = !indoor.length ? t('plNeedIndoor') : !Number.isFinite(needed) ? t('plRampLimit')
    : !indoor.some((d) => d.minutes >= needed) ? t('plNeeds', { n: needed }) : '';
  const notes = [p.days.every((d) => d.minutes) && t('plNoRest'), p.hours && total > p.hours * 120 && t('plBig')]
    .filter(Boolean).join(' ');
  const message = error ? html`<strong class="danger-text">${error}</strong>` : needed > 0 && tHtml('plSlot', { n: needed });
  mount($('#pl-check', form), html`${message}${notes && html`<div class="warn-text">${notes}</div>`}`);
  $('[data-act=next]', form).disabled = !!error;
}

export function renderBuilder(host, similar) {
  host.className = 'builder b-start planner';
  const id = state.id;
  const active = () => host.isConnected && state.id === id;
  let draft = readPlanDraft(id);
  if (draft) {
    Object.assign(draft.input, preferences(draft.input));
    draft.input.hours = halfHours(draft.input.hours);
    if (draft.generated) draft.generated.hours = halfHours(draft.generated.hours);
    // An event plan's weeks depend on today's date, and a resumed draft may be weeks old.
    const inp = draft.input;
    if (inp.lengthBy === 'event' && inp.eventDate) {
      if (inp.eventDate < isoDate(new Date())) inp.eventDate = '';
      else inp.weeks = eventWeeks(inp.eventDate).weeks;
    }
  }
  const persist = () => writePlanDraft(id, draft);
  const stale = () => draft.plan && comparisonKey(draft.input) !== comparisonKey(draft.generated);
  const fresh = (input = defaults()) => ({ input, step: 0 });
  const pending = async (fn) => {
    if (host.inert) return;
    const trigger = document.activeElement;
    host.inert = true;
    try { await fn(); }
    catch (e) {
      if (!active()) return;
      if (fn !== save) return toast(t('plEngineError'));
      const code = String(e).split(' ', 1)[0];
      const message = ['plUnsafe', 'plDenied', 'plFull'].includes(code) ? t(code) : String(e);
      const notice = $('#pl-save-error', host);
      notice.hidden = false;
      notice.textContent = message;
      announce(message);
    }
    finally {
      host.inert = false;
      if (active() && trigger?.isConnected) trigger.focus({ preventScroll: true });
    }
  };

  function updateReview() {
    const { input, step, plan } = draft;
    const form = $('form', host);
    mount($('.pl-summary', host), summary(input));
    if (step === 2) {
      $('.pl-protocol', form).hidden = input.tests === 'off';
      check(form, input);
    }
    if (!plan) return;
    const changed = stale();
    $('[data-step="3"]', host).disabled = changed;
    const notice = $('#pl-stale', form);
    if (notice.hidden && changed) announce(t('plStale'));
    notice.hidden = !changed;
    if (step === 2) $('[data-act=next]', form).textContent = t(changed ? 'plAgain' : 'plGenerate') + ' →';
  }

  function editDay(el) {
    const tile = el.closest('[data-day]');
    const d = draft.input.days[+tile.dataset.day - 1];
    if (el.value === 'rest') {
      d.lastMinutes = d.minutes;
      d.minutes = 0;
    } else if (el.value === 'ride') d.minutes = d.lastMinutes || 60;
    else if (el.dataset.delta) d.minutes += +el.dataset.delta;
    else d.outdoor = el.value === 'outdoor';
    $('.pl-ride', tile).hidden = !d.minutes;
    $('output', tile).textContent = t('bMinutesShort', { n: d.minutes });
    const [less, more] = $$('button', tile);
    less.disabled = atLimit(d.minutes, -15);
    more.disabled = atLimit(d.minutes, 15);
    if (el.disabled) (el === less ? more : less).focus();
    updateReview();
    persist();
  }

  function show(focus, open) {
    host.inert = false;
    if (draft.step === 3 && stale()) draft.step = 2;
    const { input, step, plan } = draft;
    const page = [rider, goal, week][step];
    mount(host, html`<div class="section-head">
        <a class="back" href="#/">← ${tHtml('allPlans')}</a>
        <button class="btn ghost sm" data-act="reset">${tHtml('plNew')}</button>
      </div>
      <ol class="pl-steps">${steps.map((key, i) => html`<li>
        <button data-act="step" data-step="${i}" aria-current="${i === step ? 'step' : 'false'}"
          ${(i === step || (!plan && i > (draft.visited ?? step))) && 'disabled'}>${i + 1} · ${tHtml(key)}</button>
      </li>`)}</ol>
      <div class="${page ? 'pl-setup' : ''}">
      ${page && html`<div class="card pl-summary" role="status" aria-label="${tText('plSummary')}"></div>`}
      <form class="card b-generator">
        <div class="b-row"><h1 tabindex="-1">${tHtml('plCreate')} · ${tHtml(steps[step])}</h1>
          <span class="grow"></span><span class="meta">${state.name}</span></div>
        ${page ? page(input) : html`<div class="b-row">
          <label class="grow">${tHtml('plName')}<input type="text" name="name" maxlength="55" required value="${plan.name}"></label>
          <button type="button" class="btn" data-act="again">${tHtml('plAgain')}</button>
          <button class="btn primary" type="submit" data-act="save-plan">${tHtml('plSave')}</button>
        </div><p class="meta">${tHtml('plStartLater')}</p>
        <p id="pl-save-error" class="meta danger-text" hidden></p>`}
        ${page && plan && html`<div class="b-row" id="pl-stale" hidden>
          <span class="meta">${tHtml('plStale')}</span>
          <button type="button" class="btn sm" data-act="restore">${tHtml('plRestore')}</button>
        </div>`}
        <div class="b-row">
          ${step > 0 && html`<button class="btn ghost" type="button" data-act="back">← ${tHtml('back')}</button>`}
          ${page && html`<button class="btn primary" type="submit" data-act="next">${tHtml(step === 2 ? 'plGenerate' : 'plNext')} →</button>`}
        </div>
      </form></div>
      ${!page && preview(draft, open)}`);
    const form = $('form', host);
    if (page) updateReview();
    form.onsubmit = (e) => { e.preventDefault(); next(); };
    form.oninput = ({ target: el }) => {
      const { name, value } = el;
      if (name === 'name') plan.name = value;
      else {
        if (el.closest('[data-day]')) return editDay(el);
        if (name === 'weaknesses') input.weaknesses = new FormData(form).getAll(name);
        else if (name === 'cadence') input.cadence = el.checked;
        else if (name === 'years') input.years = experience.indexOf(value);
        else if (name === 'lengthBy' || name === 'eventDate') input[name] = value;
        else if (['number', 'range'].includes(el.type) || name === 'intensity') input[name] = value === '' ? null : +value;
        else input[name] = value;
        if (name === 'hours') {
          el.setAttribute('aria-valuetext', fmtDur(+value * 3600));
          $('output', el.parentElement).textContent = fmtDur(+value * 3600);
        }
        if (name === 'lengthBy' || name === 'eventDate') applyLength(form);
        if (name === 'protocol') $('.pl-protocol .info-text', form).textContent = protocolById(value).about;
        if (name === 'weeks') {
          el.setAttribute('aria-valuetext', t('nWeeks', { n: +value }));
          $('output', el.parentElement).textContent = t('nWeeks', { n: +value });
        }
        updateReview();
      }
      persist();
    };
    if (!focus) window.scrollTo(0, 0);
    $(focus || 'h1', host)?.focus({ preventScroll: true });
  }

  /** Show the weeks slider or the event date, and take the weeks from the date. */
  function applyLength(form) {
    const { input } = draft;
    const byEvent = input.lengthBy === 'event';
    const slider = $('.pl-length .b-slider', form), event = $('.pl-event', form);
    slider.hidden = byEvent;
    event.hidden = !byEvent;
    form.elements.eventDate.required = byEvent;
    $('#pl-event-note', form).textContent = eventNote(input.eventDate);
    const e = byEvent && eventWeeks(input.eventDate);
    if (e && e.weeks !== input.weeks) {
      input.weeks = e.weeks;
      form.elements.weeks.value = e.weeks;
      form.elements.weeks.setAttribute('aria-valuetext', t('nWeeks', { n: e.weeks }));
      $('output', slider).textContent = t('nWeeks', { n: e.weeks });
    }
    updateReview();
  }

  function go(step) {
    draft.visited = Math.max(step, draft.visited ?? draft.step);
    draft.step = step;
    persist();
    show();
  }

  async function generate() {
    // Older previews have no swap count, so confirm before replacing those too.
    if (draft.plan && draft.swaps !== 0 &&
        !await confirmDialog(t('plReplace'), t('plLoseSwaps'), t('plAgain'), true)) return;
    if (!active()) return;
    const data = await engineData();
    if (!active()) return;
    const random = Math.floor(Math.random() * 2 ** 32);
    const seed = random === draft.seed ? (random + 1) >>> 0 : random;
    const plan = buildPlan({ ...draft.input, seed }, data);
    if (draft.plan) plan.name = draft.plan.name;
    Object.assign(draft, { plan, seed, generated: structuredClone(draft.input), swaps: 0, undo: null });
    go(3);
  }

  async function save() {
    if (draft.step !== 3 || stale()) return;
    $('#pl-save-error', host).hidden = true;
    const { plan } = draft;
    const submitted = JSON.stringify(draft);
    const input = draft.generated;
    const root = await saveRoot();
    if (!root || !active()) return;
    const shared = plan.weeks.map((w) => ({ ...w, sessions: w.sessions.map(sharedSession) }));
    const markdown = overview(shared, input.goal);
    const weeks = shared.map((w) => w.sessions.filter((s) => !s.outdoor)
      .map(({ day, name, blocks, protocol }) => ({ day, name, blocks, protocol })));
    let name = plan.name.trim(), saved;
    do {
      saved = await invoke('save_plan', { root, name, weeks, overview: markdown });
      if (saved.suggestion) {
        if (!active()) return;
        name = saved.suggestion;
        if (!await confirmDialog(t('bExists'), name, t('plSave')) || !active()) return;
      }
    } while (saved.suggestion);
    // The rider may have switched profiles or edited the draft while publication was in flight.
    if (!profiles.some((p) => p.id === id)) return;
    saveRecipe(saved.id, input, id, root);
    if (JSON.stringify(readPlanDraft(id)) === submitted) writePlanDraft(id, null);
    if (!active()) return;
    host.replaceChildren();
    try {
      if (state.settings.mode !== 'plans') {
        state.settings.mode = 'plans';
        await api.saveState();
      }
      if (!active()) return;
      await loadLibrary({ redraw: false });
      if (!active()) return;
      if (!planById(saved.id)) throw new Error();
      location.hash = '#/plan/' + encodeURIComponent(saved.id);
    } catch {
      if (!active()) return;
      location.hash = '#/';
      toast(t('plRefresh', { name }));
    }
  }

  function next() {
    const form = $('form', host);
    if (!form.reportValidity() || $('[data-act=next]', form)?.disabled) return;
    if (draft.step === 3) return pending(save);
    if (draft.step === 2 && (!draft.plan || stale())) return pending(generate);
    go(draft.step + 1);
  }

  async function replace(input) {
    if (draft !== null && !await confirmDialog(t('bReplace'), draft?.plan?.name ?? t(draft ? 'plCreate' : 'plBad'), t('bReplaceOk'), true)) {
      if (active() && !draft) location.hash = '#/';
      return;
    }
    if (!active()) return;
    draft = fresh(input && { ...input, ...preferences(input) });
    go(0);
  }

  function highlightWeek(bar) {
    for (const current of $$('[aria-current=true]', host)) current.removeAttribute('aria-current');
    const target = $('#' + bar.getAttribute('aria-controls'), host);
    bar.setAttribute('aria-current', 'true');
    target.setAttribute('aria-current', 'true');
    return target;
  }

  /** Swap (or undo the last swap of) one session. Returns false when nothing fits, true otherwise. */
  async function change(week, index, undo) {
    if (draft.step !== 3 || stale()) return true;
    const current = draft.plan.weeks[week].sessions[index];
    const replacement = undo ? draft.undo.session : swapSession({ ...draft.input, seed: draft.seed }, await engineData(), week, current);
    if (!active()) return true;
    if (!replacement) {
      announce(t('plNone'));
      return false;
    }
    if (draft.swaps != null) draft.swaps += undo ? -1 : 1;
    draft.undo = undo ? null : { week, index, session: current };
    draft.plan.weeks[week].sessions[index] = replacement;
    persist();
    const selected = $('.pl-week[aria-current=true]', host)?.id;
    const open = $$('details[open]', host).map((d) => d.id);
    const y = window.scrollY;
    show(`[data-act=swap][data-week="${week}"][data-index="${index}"]`, open);
    if (selected) highlightWeek($(`[aria-controls="${selected}"]`, host));
    window.scrollTo(0, y);

    announce(t(undo ? 'plRestored' : 'plChanged', {
      week: t('weekN', { n: week + 1 }), n: load(draft.plan.weeks[week].sessions).tss,
    }));
    return true;
  }

  async function swapRow(el) {
    if (await change(+el.dataset.week, +el.dataset.index, el.dataset.act === 'undo')) return;
    $('.pl-none', el.closest('.pl-session')).textContent = t('plNone');
  }

  /** The session dialog. Indoor workouts offer Swap for another (and Undo after it) next to Close. */
  function openSession(week, index) {
    const trigger = $(`[data-act=inspect][data-week="${week}"][data-index="${index}"]`, host);
    const s = draft.plan.weeks[week].sessions[index];
    const swap = !s.protocol && !stale() && {
      undo: draft.undo?.week === week && draft.undo.index === index,
      run: async (undo) => {
        const ok = await change(week, index, undo);
        if (ok && active()) openSession(week, index);
        return ok;
      },
    };
    inspect(s, draft.input.ftp, trigger, swap);
  }

  bindActions(host, {
    adjust: editDay,
    step: (el) => {
      const step = +el.dataset.step;
      if (step === 3 && (!draft.plan || stale())) return;
      if (step < draft.step || $('form', host).reportValidity()) go(step);
    },
    restore: () => {
      draft.input = structuredClone(draft.generated);
      go(3);
    },
    reset: () => replace(), back: () => go(draft.step - 1), next, 'save-plan': next,
    again: () => pending(generate), inspect: (el) => openSession(+el.dataset.week, +el.dataset.index),
    swap: (el) => pending(() => swapRow(el)), undo: (el) => pending(() => swapRow(el)),
    week: (el) => {
      const target = highlightWeek(el);
      target.open = true;
      $('summary', target).focus();
      target.scrollIntoView({ block: 'start' });
    },
  });
  const input = similar && planById(similar) && planRecipe(similar);
  if (similar) history.replaceState(null, '', '#/planner');
  if (draft === null && !input) draft = fresh();
  if (draft) {
    try { show(); } catch { draft = undefined; }
  }
  if (input || draft === undefined) replace(input || undefined);
}
