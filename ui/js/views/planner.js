// Lazy route. app.js and actions.js are used only after boot.
import { $, $$, profiles, state, ftp, weight, confirmDialog, toast, announce, planById } from '../core.js';
import { api, loadLibrary, saveRoot } from '../app.js';
import { bindActions } from '../actions.js';
import { invoke } from '../ble.js';
import { html, mount, tHtml, tText } from '../html.js';
import { t } from '../i18n/index.js';
import { protocolById } from '../tests.js';
import { weeklyHours } from '../builder/model.js';
import { planRecipe, readPlanDraft, writePlanDraft, saveRecipe } from '../builder/plans.js';
import { engineData } from '../builder/engine/data.js';
import { GOALS, RIDER_TYPES, WEAKNESSES } from '../builder/engine/single.js';
import { buildPlan, reservation, sharedSession, swapSession } from '../builder/engine/plan.js';
import { preview, overview, inspect, weekday, load } from './plan-preview.js';

const steps = ['plRider', 'bGoal', 'plWeek', 'plPreview'];
const experience = ['new', 'one', 'two', 'many'];
const option = (value, label, selected) => html`<option value="${value}" ${selected === value && 'selected'}>${label}</option>`;
const choices = (values, selected) => values.map((v) => option(v, tHtml(`builder.${v}`), selected));

function answers({ weaknesses, days, ...rest }) {
  return JSON.stringify({ ...rest, weaknesses: weaknesses.toSorted(),
    days: days.map(({ day, minutes, outdoor }) => [day, minutes, !!minutes && outdoor]) });
}

function defaults() {
  const p = state.settings.builder || {};
  return {
    ftp: ftp(), weight: weight(), hours: weeklyHours(state.history || []) ?? p.hours ?? 4,
    years: Math.max(0, experience.indexOf(p.years ?? 'one')), goal: p.goal || 'fitness', weeks: 12,
    style: 'auto', intensity: p.intensity ?? 3, riderType: p.riderType || 'allrounder',
    weaknesses: p.weaknesses || [], cadence: !!p.cadence, tests: 'off', protocol: 'ramp',
    days: [0, 60, 0, 45, 0, 90, 0].map((minutes, i) => ({ day: i + 1, minutes, outdoor: false })),
  };
}

function rider(p) {
  return html`<p class="meta">${tHtml('plLocal')}</p>
    <div class="b-fields">
      <label>FTP (W)<input type="number" name="ftp" min="50" max="600" required value="${p.ftp}"></label>
      <label>${tHtml('weight')} (kg, ${tHtml('plOptional')})<input type="number" name="weight" min="30" max="200" step="0.1" value="${p.weight}"></label>
      <label>${tHtml('bExperience')}<select name="years">${choices(experience, experience[p.years])}</select></label>
      <label>${tHtml('bHours')}<input type="number" name="hours" min="0" max="168" step="0.1" required value="${p.hours}">
        <small class="muted">${tHtml(weeklyHours(state.history || []) == null ? 'bNoHistory' : 'bHistory')}</small></label>
    </div>`;
}

function goal(p) {
  return html`<div class="b-fields">
    <label>${tHtml('bGoal')}<select name="goal">${choices(Object.keys(GOALS), p.goal)}</select></label>
    <label>${tHtml('plLength')}<select name="weeks">${Array.from({ length: 13 }, (_, i) => option(i + 4, i + 4, p.weeks))}</select></label>
    </div>
    <details><summary>${tHtml('advanced')}</summary>
      <div class="b-fields">
        <label>${tHtml('plStyle')}<select name="style">${Object.entries({ auto: 'plAuto', pyramidal: 'plPyramid', polarized: 'plPolar', sweetspot: 'builder.sweetspot' })
          .map(([v, key]) => option(v, tHtml(key), p.style))}</select></label>
        <label>${tHtml('intensity')}<select name="intensity">${[1,2,3,4,5].map((v) => option(v, v + ' · ' + t(`builder.level${v}`), p.intensity))}</select></label>
        <label>${tHtml('bRider')}<select name="riderType">${choices(Object.keys(RIDER_TYPES), p.riderType)}</select></label>
      </div>
      <fieldset><legend>${tHtml('bWeak')}</legend><div class="b-row">${Object.keys(WEAKNESSES).map((w) =>
        html`<label><input type="checkbox" name="weaknesses" value="${w}" ${p.weaknesses.includes(w) && 'checked'}> ${tHtml(`builder.${w}`)}</label>`)}</div></fieldset>
      <label><input type="checkbox" name="cadence" ${p.cadence && 'checked'}> ${tHtml('bCadence')}</label>
    </details>`;
}

function week(p) {
  return html`<p class="meta">${tHtml('plRepeat')}</p>
    <div class="pl-days">${p.days.map(({ day, minutes, outdoor }) => html`<div>
      <label>${weekday(day)}<select name="day${day}" data-day="${day}">
        ${option('rest', tHtml('plRest'), !minutes && 'rest')}
        ${option('indoor', tHtml('plIndoor'), minutes && !outdoor && 'indoor')}
        ${option('outdoor', tHtml('plOutdoor'), outdoor && 'outdoor')}
      </select></label>
      <select aria-label="${weekday(day)} · ${tText('plMax')}" name="minutes${day}" data-day="${day}" ${!minutes && 'disabled'}>
        ${Array.from({ length: 19 }, (_, i) => option(30 + i * 15, (30 + i * 15) + ' min', minutes || 60))}
      </select>
    </div>`)}</div>
    <div class="b-fields">
      <label>${tHtml('ftpTest')}<select name="tests">${Object.entries({ off: 'off', beginning: 'plBeginning', end: 'plEnd', both: 'plBoth' })
        .map(([v, key]) => option(v, tHtml(key), p.tests))}</select></label>
      <label>${tHtml('plTest')}<select name="protocol" ${p.tests === 'off' && 'disabled'}>
        ${['ramp', 'ramp-lite', '20min'].map((v) => option(v, protocolById(v).name, p.protocol))}
      </select></label>
    </div><div role="status" id="pl-check"></div>`;
}

function check(form, p) {
  const needed = p.tests === 'off' ? 0 : reservation(p.protocol, p.ftp);
  const indoor = p.days.filter((d) => d.minutes && !d.outdoor);
  const total = p.days.reduce((n, d) => n + d.minutes, 0);
  const error = !indoor.length ? t('plNeedIndoor') : !Number.isFinite(needed) ? t('plRampLimit')
    : !indoor.some((d) => d.minutes >= needed) ? t('plNeeds', { n: needed }) : '';
  const notes = [needed && !error && t('plSlot', { n: needed }), p.days.every((d) => d.minutes) && t('plNoRest'),
    p.hours && total > p.hours * 120 && t('plBig'), error];
  $('#pl-check', form).textContent = notes.filter(Boolean).join(' ');
  $('[data-act=next]', form).disabled = !!error;
}

export function renderBuilder(host, similar) {
  host.className = 'builder b-start planner';
  const id = state.id;
  const active = () => host.isConnected && state.id === id;
  let draft = readPlanDraft(id);
  const persist = () => writePlanDraft(id, draft);
  const stale = () => draft.plan && answers(draft.input) !== answers(draft.generated);
  const fresh = (input = defaults()) => ({ input, step: 0 });
  const session = (el) => draft.plan.weeks[+el.dataset.week].sessions[+el.dataset.index];
  const pending = async (fn) => {
    if (host.inert) return;
    const trigger = document.activeElement;
    host.inert = true;
    try { await fn(); }
    catch (e) { if (active()) toast(fn === save ? String(e) : t('plEngineError')); }
    finally {
      host.inert = false;
      if (active() && trigger?.isConnected) trigger.focus({ preventScroll: true });
    }
  };

  function show(focus, open) {
    host.inert = false;
    if (draft.step === 3 && stale()) draft.step = 2;
    const { input, step, plan } = draft;
    const page = [rider, goal, week][step];
    mount(host, html`<div class="section-head">
        <a class="back" href="#/">← ${tHtml('allPlans')}</a>
        <button class="btn ghost sm" data-act="reset">${tHtml('plNew')}</button>
      </div>
      <ol class="pl-steps">${steps.map((key, i) => html`<li aria-current="${i === step ? 'step' : 'false'}">${i + 1} · ${tHtml(key)}</li>`)}</ol>
      <form class="card b-generator">
        <div class="b-row"><h1 tabindex="-1">${tHtml('plCreate')} · ${tHtml(steps[step])}</h1>
          <span class="grow"></span><span class="meta">${state.name}</span></div>
        ${page ? page(input) : html`<div class="b-row">
          <label class="grow">${tHtml('plName')}<input type="text" name="name" maxlength="55" required value="${plan.name}"></label>
          <button type="button" class="btn" data-act="again">${tHtml('plAgain')}</button>
          <button class="btn primary" type="submit" data-act="save-plan">${tHtml('plSave')}</button>
        </div><p class="meta">${tHtml('plStartLater')}</p>`}
        ${page && plan && html`<div class="b-row" id="pl-stale" hidden>
          <span class="meta">${tHtml('plStale')}</span>
          <button type="button" class="btn sm" data-act="restore">${tHtml('plRestore')}</button>
        </div>`}
        <div class="b-row">
          ${step > 0 && html`<button class="btn ghost" type="button" data-act="back">← ${tHtml('back')}</button>`}
          ${page && html`<button class="btn primary" type="submit" data-act="next">${tHtml(step === 2 ? 'plGenerate' : 'plNext')} →</button>`}
        </div>
      </form>
      ${!page && preview(draft, open)}`);
    const form = $('form', host);
    function updateReview() {
      if (!page || !plan) return;
      const changed = stale();
      const notice = $('#pl-stale', form);
      if (notice.hidden && changed) announce(t('plStale'));
      notice.hidden = !changed;
      if (step === 2) $('[data-act=next]', form).textContent = t(changed ? 'plAgain' : 'plGenerate') + ' →';
    }
    updateReview();
    if (step === 2) check(form, input);
    form.onsubmit = (e) => { e.preventDefault(); next(); };
    form.oninput = ({ target: el }) => {
      const { name, value } = el;
      if (name === 'name') plan.name = value;
      else {
        if (el.dataset.day) {
          const day = +el.dataset.day;
          const type = form.elements['day' + day].value;
          const duration = form.elements['minutes' + day];
          duration.disabled = type === 'rest';
          input.days[day - 1] = { day, minutes: duration.disabled ? 0 : +duration.value, outdoor: type === 'outdoor' };
        } else if (name === 'weaknesses') input.weaknesses = new FormData(form).getAll(name);
        else if (name === 'cadence') input.cadence = el.checked;
        else if (name === 'years') input.years = experience.indexOf(value);
        else if (el.type === 'number' || ['weeks', 'intensity'].includes(name)) input[name] = value === '' ? null : +value;
        else input[name] = value;
        updateReview();
        if (step === 2) {
          form.elements.protocol.disabled = input.tests === 'off';
          check(form, input);
        }
      }
      persist();
    };
    if (!focus) window.scrollTo(0, 0);
    $(focus || 'h1', host)?.focus({ preventScroll: true });
  }

  function go(step) {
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
    if (state.settings.mode !== 'plans') {
      state.settings.mode = 'plans';
      await api.saveState();
    }
    try {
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
    draft = fresh(input);
    go(0);
  }

  function highlightWeek(bar) {
    for (const current of $$('[aria-current=true]', host)) current.removeAttribute('aria-current');
    const target = $('#' + bar.getAttribute('aria-controls'), host);
    bar.setAttribute('aria-current', 'true');
    target.setAttribute('aria-current', 'true');
    return target;
  }

  async function change(el) {
    if (draft.step !== 3 || stale()) return;
    const week = +el.dataset.week, index = +el.dataset.index;
    const current = session(el);
    const undo = el.dataset.act === 'undo';
    const replacement = undo ? draft.undo.session : swapSession({ ...draft.input, seed: draft.seed }, await engineData(), week, current);
    if (!active()) return;
    if (!replacement) {
      const message = t('plNone');
      $('.pl-none', el.closest('.pl-session')).textContent = message;
      return announce(message);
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
  }

  bindActions(host, {
    restore: () => {
      draft.input = structuredClone(draft.generated);
      go(3);
    },
    reset: () => replace(), back: () => go(draft.step - 1), next, 'save-plan': next,
    again: () => pending(generate), inspect: (el) => inspect(session(el), draft.input.ftp, el),
    swap: (el) => pending(() => change(el)), undo: (el) => pending(() => change(el)),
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
