// Lazy route. Like library.js, imports app and actions only for calls made after boot.
import { $, $$, library, state, allWorkouts, bounds, ftp, weight, workoutInfo, confirmDialog, choiceDialog, toast, mode } from '../core.js';
import { api, loadLibrary, route, saveRoot } from '../app.js';
import { bindActions } from '../actions.js';
import { invoke } from '../ble.js';
import { startRide } from '../ride/ride.js';
import { selectCustomWorkouts } from './library.js';
import { intensityChoices, focusChoices, fileInPlan, CATEGORY_ZONE as categories } from './parts.js';
import { html, mount, raw, tHtml, tText } from '../html.js';
import { t } from '../i18n/index.js';
import { miniProfile, fmtTime, fmtDur, ZONES } from '../render.js';
import { pills, info, infoFor } from '../components/forms.js';
import { fromWorkout, stats, weeklyHours, halfHours, variants } from '../builder/model.js';
import { editWorkout } from '../builder/editor.js';
import { detachDraft, loadDraft, storeDraft } from '../builder/drafts.js';
import { engineData } from '../builder/engine/data.js';
import { buildSingle, GOALS, RIDER_TYPES, WEAKNESSES } from '../builder/engine/single.js';

const label = (v) => t(`builder.${v}`);

/** Pills for one of the generator's choices; an unknown stored value selects the first. */
function choice(name, key, values, current, textKey) {
  return pills(name, tHtml(key), values.map((v) => [v, label(v)]), values.includes(current) ? current : values[0],
    { tip: infoFor(key, textKey) });
}

function generator() {
  const p = state.settings.builder || {};
  const category = Object.hasOwn(categories, p.category) ? p.category : 'auto';
  const duration = html`value="${p.durMin ?? 60}" min="30" max="180" step="5" aria-labelledby="b-minutes"`;
  const usual = weeklyHours(state.history || []);
  const hours = halfHours(usual ?? p.hours);
  const bests = [['s5', '5 s'], ['m1', '1 min'], ['m5', '5 min'], ['m20', '20 min']]
    .filter(([k]) => state.settings.bests?.[k]).map(([k, time]) => time + ' · ' + state.settings.bests[k] + ' W');
  const typeTip = infoFor('bType', 'iType'), hoursTip = info(tText('bHours'), `${t('iHours')} ${t(usual == null ? 'bNoHistory' : 'bHistory')}`), cadenceTip = infoFor('bCadence', 'iCadence');
  return html`<form class="card b-generator">
    <div class="b-row"><h2>${tHtml('bGenerate')}</h2><span class="grow"></span>
      <span class="meta">${state.name} · ${ftp()} W FTP${weight() && html` · ${weight()} kg`}</span></div>
    <fieldset class="b-choices b-types"><legend>${tHtml('bType')}${typeTip.button}</legend>${typeTip.panel}
      ${Object.entries(categories).map(([v, zone]) => html`<label>
        <input type="radio" name="category" value="${v}" ${v === category && 'checked'}>
        ${label(v)}${zone > 0 && html`<i style="background:${ZONES[zone - 1].color}"></i>`}</label>`)}
    </fieldset>
    <div class="b-duration">
      <label id="b-minutes" for="b-exact">${tHtml('bDuration')} (min) <span class="muted">· ${tHtml('bMinuteStep')}</span></label>
      30 <input type="range" ${duration}> 180
      <input id="b-exact" type="number" name="durMin" ${duration} required>
    </div>
    ${intensityChoices(p.intensity)}
    <details><summary>${tHtml('advanced')}</summary>
      ${choice('goal', 'bGoal', Object.keys(GOALS), p.goal, 'iGoal')}
      ${choice('riderType', 'bRider', Object.keys(RIDER_TYPES), p.riderType, 'iRider')}
      ${choice('years', 'bExperience', ['new', 'one', 'two', 'many'], p.years || 'one', 'iYears')}
      <div class="b-duration b-slider">
        <span class="b-label"><label for="b-hours">${tHtml('bHours')}</label>${hoursTip.button}</span>
        0 <input id="b-hours" type="range" name="hours" min="0" max="35" step="0.5" value="${hours}"
          aria-valuetext="${fmtDur(hours * 3600)}"> 35 h
        <output for="b-hours">${fmtDur(hours * 3600)}</output>
        ${hoursTip.panel}
      </div>
      ${bests.length > 0 && html`<p class="meta">${tHtml('personalBests')} · ${bests.join(' / ')}</p>`}
      ${focusChoices(WEAKNESSES, Array.isArray(p.weaknesses) ? p.weaknesses : [])}
      <div class="b-check"><label><input type="checkbox" name="cadence" ${p.cadence && 'checked'}> ${tHtml('bCadence')}</label>${cadenceTip.button}</div>
      ${cadenceTip.panel}
    </details>
    <button class="btn primary" type="submit" data-act="generate">${tHtml('bSuggest')}</button>
  </form><div class="b-results" aria-live="polite"></div>`;
}

function proposal({ category, series, label: structure, w }, i) {
  const m = stats(w, ftp());
  const profile = w.segments.map((s) => [s.duration, s.p0, s.p1]);
  return html`<button class="card b-option" data-act="use" data-i="${i}">
    <span class="eyebrow">${tHtml('bOption', { n: i + 1 })} · ${label(category)}</span>
    <h2><span class="b-series">${series}</span><span class="sr-only">: </span><span class="b-structure">${structure}</span></h2>
    ${raw(miniProfile(profile, bounds(), { width: 360, height: 78 }))}
    <span class="meta">${fmtTime(w.duration)} · ${m.tss} TSS · ${m.intensity.toFixed(2)} IF</span>
    <span class="link">${tHtml('bChoose')} →</span></button>`;
}

async function writeWorkout(root, document, source) {
  try {
    const saved = await invoke('save_workout', { root, document, source });
    if (saved.recovery) {
      await choiceDialog(t('workoutSaved'), t('bSavedBoth', { path: saved.recovery }), [['ok', t('ok'), 'primary']]);
    }
    return saved;
  } catch (e) {
    const message = String(e);
    if (source && message.startsWith('Workout changed.')) return { changed: true };
    if (message === 'Cannot publish workout safely.') throw t('bPublish');
    const recovery = 'Original workout kept at ';
    if (message.startsWith(recovery)) {
      await choiceDialog(t('bRestoreFailed'), t('bRecoverAt', { path: message.slice(recovery.length) }), [['ok', t('ok'), 'primary']]);
      return;
    }
    throw t('bRetry', { e: message });
  }
}

export function renderBuilder(host, file) {
  host.className = 'builder';
  const id = state.id, draft = loadDraft(id);
  if (draft?.source && (!library.exists || draft.root !== library.root || fileInPlan(draft.source.file))) {
    detachDraft(id);
  }
  let cleanup, results, recipe;
  const active = () => host.isConnected && state.id === id;
  const back = () => { location.hash = '#/'; };

  function savePreferences(prefs) {
    state.settings.builder = { ...state.settings.builder, ...prefs };
    api.saveState();
  }

  async function begin(document, source = null, resume = false) {
    if (resume && source && fileInPlan(source.file)) source = null;
    if (!active()) return;
    if (!resume && draft !== null) {
      const previous = draft?.document.name ?? t('bDraftUnreadable');
      if (!await confirmDialog(t('bReplace'), previous, t('bReplaceOk'), true)) return;
    }
    if (!active()) return;
    const root = library.root;
    const editing = resume ? draft.editing : !!source;
    const persist = (document) => storeDraft(id, { document, source, root, editing });
    if (!resume) persist(document);
    cleanup = editWorkout(host, document, {
      existing: !!source,
      copyOnly: editing && !source,
      back,
      preferences: state.settings.builder,
      savePreferences,
      persist,
      save: async (doc, ride, copy) => {
        const target = await saveRoot();
        if (!target || !active()) return;
        const update = source && !copy && target === root;
        let scan = await api.library();
        if (!active()) return;
        let saved;
        if (update && !fileInPlan(source.file, scan)) {
          saved = await writeWorkout(target, doc, source);
          if (!saved || !active()) return;
          if (saved.changed) scan = await api.library();
        }
        if (!saved || saved.changed) {
          if (!active()) return;
          const used = new Set(allWorkouts(scan).flatMap((w) => [w.title, w.name]).map((v) => v.toLowerCase()));
          let name = doc.name;
          for (let n = 2; used.has(name.toLowerCase()); n++) name = doc.name + ' (' + n + ')';
          if (update || name !== doc.name) {
            const heading = t(update ? 'bChanged' : 'bExists');
            const message = update ? t('bConflict', { name }) : name;
            if (!await confirmDialog(heading, message, t('bSaveAs')) || !active()) return;
            doc.name = name;
          }
          saved = await writeWorkout(target, doc, null);
          if (!saved) return;
        }
        if (!active()) return;
        storeDraft(id, null);
        if (mode() !== 'workouts') {
          state.settings.mode = 'workouts';
          await api.saveState();
        }
        if (!active()) return;
        history.replaceState(null, '', '#/');
        selectCustomWorkouts();
        try {
          await loadLibrary();
        } catch {
          if (state.id !== id) return;
          route();
          toast(t('bRefresh', { file: saved.file }));
          if (!ride) return;
        }
        if (state.id !== id) return;
        if (ride) await startRide(saved.file, null, saved.workout);
        else toast(t('savedFile', { file: saved.file }));
      },
    });
    window.scrollTo(0, 0);
  }

  async function open(path, copy) {
    try {
      const loaded = await api.workout(path);
      if (!active() || cleanup) return;
      if (loaded.editor) {
        copy ||= fileInPlan(path);
        const { document, source } = loaded.editor;
        if (copy) document.name = t('bCopyOf', { name: document.name });
        return begin(document, copy ? null : source);
      }
      if (!await confirmDialog(t('bEditCopy'), t('bImport'), t('bEditCopy'))) return;
      return begin({ name: t('bCopyOf', { name: workoutInfo(path)?.title || loaded.workout.name }), blocks: fromWorkout(loaded.workout) });
    } catch (e) { toast(String(e)); }
  }

  function show() {
    mount(host, html`<div class="b-start">
      <button class="back" data-act="back">← ${tHtml('back')}</button>
      <div class="section-head"><h1>${tHtml('bCreate')}</h1>
        <div class="b-row"><button class="btn ghost" data-act="template" ${!allWorkouts().length && 'disabled'}>${tHtml('bTemplate')}</button>
        <button class="btn" data-act="blank">+ ${tHtml('bBlank')}</button></div></div>
      ${draft && html`<div class="b-row b-draft"><strong>${tHtml('bDraft')}</strong>
        <span class="grow">${draft.document.name}</span><button class="btn sm" data-act="resume">${tHtml('bResume')}</button></div>`}
      <section id="b-main">${generator()}</section></div>`);
    const form = $('form', host);
    const button = $('button[type=submit]', form);
    let changed;
    const update = () => {
      changed = true;
      $('.b-results', host).replaceChildren();
      button.textContent = t('bSuggest');
      $('.b-focus', form).hidden = form.elements.category.value !== 'auto';
    };
    const slider = $('input[type=range]:not([name])', form), minutes = form.elements.durMin;
    form.oninput = ({ target }) => {
      if (target.name === 'hours') {
        target.setAttribute('aria-valuetext', fmtDur(+target.value * 3600));
        $('output', target.parentElement).textContent = fmtDur(+target.value * 3600);
      }
      if (target === slider) minutes.value = slider.value;
      if (target === minutes && minutes.validity.valid) slider.value = minutes.value;
      update();
    };
    const advanced = $('details', form);
    advanced.addEventListener('invalid', () => { advanced.open = true; }, true);
    update();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (button.hasAttribute('aria-disabled')) return;
      const f = new FormData(form);
      const prefs = { category: f.get('category'), durMin: +f.get('durMin'), intensity: +f.get('intensity'),
        years: f.get('years'), riderType: f.get('riderType'), goal: f.get('goal'), cadence: f.has('cadence'),
        weaknesses: f.getAll('weaknesses'), hours: +f.get('hours') };
      savePreferences(prefs);
      changed = false;
      button.focus();
      button.setAttribute('aria-disabled', 'true');
      try {
        const data = await engineData();
        if (changed || !form.isConnected || !active()) return;
        const seed = Math.floor(Math.random() * 2 ** 32);
        const { category, durMin, intensity, cadence } = prefs;
        recipe = { category, durMin, intensity, cadence, seed };
        results = variants(buildSingle({ ...prefs, seed, ftp: ftp(), weight: weight(), years: ['new','one','two','many'].indexOf(prefs.years) }, data));
        mount($('.b-results', host), results.length ? results.map(proposal) : t('bInvalid'));
        button.textContent = t('bAgain');
        $('.b-option', host)?.scrollIntoView({ block: 'nearest' });
      } catch (e) { toast(String(e)); } finally { button.removeAttribute('aria-disabled'); }
    };
    bindActions(host, {
      back, blank: () => begin({ name: t('bNew'), blocks: [] }),
      resume: () => begin(structuredClone(draft.document), draft.source, true),
      use: (el) => {
        const { name, blocks } = results[+el.dataset.i];
        return begin({ name, blocks, generator: recipe });
      },
      template: () => {
        const items = allWorkouts();
        mount($('#b-main', host), html`<div class="card"><div class="section-head"><h2>${tHtml('bTemplate')}</h2>
          <button class="btn ghost" data-act="return">${tHtml('cancel')}</button></div>
          <input type="search" placeholder="${tText('searchWorkouts')}" aria-label="${tText('searchWorkouts')}">
          <div class="b-files"></div></div>`);
        const search = $('input', host);
        const filter = () => {
          const q = search.value.toLowerCase();
          mount($('.b-files', host), items.filter((w) => (w.title + ' ' + w.file).toLowerCase().includes(q))
            .map((w) => html`<button data-act="import" data-file="${w.file}"><b>${w.title}</b><span class="meta">${w.file}</span></button>`));
        };
        search.oninput = filter;
        filter();
        search.focus();
      },
      return: show, import: (el) => open(el.dataset.file, true),
    });
  }
  show();
  if (file) {
    // A settings redraw must not reopen the file or replace the settings dialog.
    history.replaceState(null, '', '#/builder');
    if (workoutInfo(file)) open(file, false);
  }
  return () => cleanup?.();
}
