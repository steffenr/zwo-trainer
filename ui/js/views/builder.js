// Lazy route. Like library.js, imports app and actions only for calls made after boot.
import { $, $$, library, state, planById, folderOf, allWorkouts, bounds, ftp, weight, workoutInfo, confirmDialog, choiceDialog, toast, mode } from '../core.js';
import { api, loadLibrary } from '../app.js';
import { bindActions } from '../actions.js';
import { invoke } from '../ble.js';
import { startRide } from '../ride/ride.js';
import { wf } from './library.js';
import { isPlan } from './parts.js';
import { html, mount, raw, tHtml, tText } from '../html.js';
import { t } from '../i18n/index.js';
import { miniProfile, fmtTime } from '../render.js';
import { fromWorkout, stats, weeklyHours, variants } from '../builder/model.js';
import { editWorkout } from '../builder/editor.js';
import { detachDraft, loadDraft, storeDraft } from '../builder/drafts.js';
import { buildSingle, GOALS, RIDER_TYPES, WEAKNESSES } from '../builder/engine/single.js';

const categories = ['auto', 'recovery', 'endurance', 'tempo', 'sweetspot', 'threshold', 'vo2max', 'anaerobic', 'sprint'];
const label = (v) => t(`builder.${v}`);
let data;

function options(values, selected) {
  return values.map((v) => html`<option value="${v}" ${v === selected && 'selected'}>${label(v)}</option>`);
}

function generator() {
  const p = state.settings.builder || {};
  const hours = weeklyHours(state.history || []);
  const bests = [['s5', '5 s'], ['m1', '1 min'], ['m5', '5 min'], ['m20', '20 min']]
    .filter(([k]) => state.settings.bests?.[k]).map(([k, time]) => time + ' · ' + state.settings.bests[k] + ' W');
  const select = (name, key, values, current) => html`<label>${tHtml(key)}<select name="${name}">${options(values, current)}</select></label>`;
  return html`<form class="card b-generator">
    <div class="b-row"><h2>${tHtml('bGenerate')}</h2><span class="grow"></span>
      <span class="meta">${state.name} · ${ftp()} W FTP${weight() && html` · ${weight()} kg`}</span></div>
    <div class="b-fields">
      ${select('category', 'bType', categories, p.category)}
      <label>${tHtml('bDuration')} (min)<input type="number" name="durMin" value="${p.durMin ?? 60}" min="30" max="180" step="5" required></label>
      <label>${tHtml('intensity')}<select name="intensity">${[1,2,3,4,5].map((n) => html`<option value="${n}" ${n === (p.intensity ?? 3) && 'selected'}>${n} · ${label('level' + n)}</option>`)}</select></label>
    </div>
    <details><summary>${tHtml('advanced')}</summary>
      <div class="b-fields">
        ${select('goal', 'bGoal', Object.keys(GOALS), p.goal)}
        ${select('riderType', 'bRider', Object.keys(RIDER_TYPES), p.riderType)}
        ${select('years', 'bExperience', ['new','one','two','many'], p.years || 'one')}
        <label>${tHtml('bHours')}<input type="number" name="hours" value="${hours ?? p.hours ?? 4}" min="0" max="168" step="0.1" required>
          <small class="muted">${tHtml(hours == null ? 'bNoHistory' : 'bHistory')}</small></label>
      </div>
      ${bests.length > 0 && html`<p class="meta">${tHtml('personalBests')} · ${bests.join(' / ')}</p>`}
      <fieldset><legend>${tHtml('bWeak')}</legend><div class="b-row">
        ${Object.keys(WEAKNESSES).map((w) => html`<label><input type="checkbox" name="weaknesses" value="${w}" ${Array.isArray(p.weaknesses) && p.weaknesses.includes(w) && 'checked'}> ${label(w)}</label>`)}
      </div></fieldset>
      <label><input type="checkbox" name="cadence" ${p.cadence && 'checked'}> ${tHtml('bCadence')}</label>
    </details>
    <button class="btn primary" type="submit" data-act="generate">${tHtml('bSuggest')}</button>
  </form><div class="b-results" aria-live="polite"></div>`;
}

function proposal({ series, label: structure, w }, i) {
  const m = stats(w, ftp());
  const profile = w.segments.map((s) => [s.duration, s.p0, s.p1]);
  return html`<button class="card b-option" data-act="use" data-i="${i}">
    <span class="eyebrow">${tHtml('bOption', { n: i + 1 })}</span>
    <h2><span class="b-series">${series}</span><span class="sr-only">: </span><span class="b-structure">${structure}</span></h2>
    ${raw(miniProfile(profile, bounds(), { width: 360, height: 78 }))}
    <span class="meta">${fmtTime(w.duration)} · ${m.tss} TSS · ${m.intensity.toFixed(2)} IF</span>
    <span class="link">${tHtml('bChoose')} →</span></button>`;
}

async function writeWorkout(root, document, source) {
  try {
    return await invoke('save_workout', { root, document, source });
  } catch (e) {
    const message = String(e);
    if (source && message.startsWith('Workout changed.')) return { changed: true };
    if (message.startsWith('Cannot create hard link.')) throw t('bHardLink');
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
  if (draft?.source && (!library.exists || draft.root !== library.root || isPlan(planById('My Workouts')))) {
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
    if (resume && source && isPlan(planById('My Workouts'))) source = null;
    if (!active()) return;
    if (!resume && draft !== null) {
      const previous = draft?.document.name ?? t('bDraftUnreadable');
      if (!await confirmDialog(t('bReplace'), previous, t('bReplaceOk'), true)) return;
    }
    if (!active()) return;
    const root = library.root;
    const persist = (document) => storeDraft(id, { document, source, root });
    if (!resume) persist(document);
    cleanup = editWorkout(host, document, !!source, {
      back,
      powerUnit: state.settings.builder?.powerUnit,
      setPowerUnit: (powerUnit) => savePreferences({ powerUnit }),
      persist,
      save: async (doc, ride, copy) => {
        let target = library.root;
        if (!library.exists) {
          target = await invoke('pick_zwo_dir');
          if (!target || !active()) return;
          state.settings.zwoDir = target;
          await loadLibrary({ redraw: false });
          if (!active()) return;
        }
        const update = source && !copy && target === root;
        let scan = await api.library();
        if (!active()) return;
        let saved;
        if (update && !isPlan(scan.plans.find((p) => p.id === 'My Workouts'))) {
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
        Object.assign(wf, { folder: 'My Workouts', q: '', dur: 'all', zones: new Set(), sort: 'name', limit: 80 });
        if (mode() !== 'workouts') {
          state.settings.mode = 'workouts';
          await api.saveState();
        }
        if (!active()) return;
        history.replaceState(null, '', '#/');
        await loadLibrary();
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
        copy ||= isPlan(planById(folderOf(path)));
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
      $('fieldset', form).hidden = form.elements.category.value !== 'auto';
    };
    form.oninput = update;
    form.addEventListener('invalid', () => { $('details', form).open = true; }, true);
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
      button.setAttribute('aria-disabled', 'true');
      try {
        data ??= await fetch(new URL('../builder/engine/data.json', import.meta.url)).then((r) => r.json());
        if (changed || !form.isConnected || !active()) return;
        const seed = Math.floor(Math.random() * 2 ** 32);
        const { category, durMin, intensity, cadence } = prefs;
        recipe = { category, durMin, intensity, cadence, seed };
        results = variants(buildSingle({ ...prefs, seed, ftp: ftp(), weight: weight(), years: ['new','one','two','many'].indexOf(prefs.years) }, data));
        mount($('.b-results', host), results.length ? results.map(proposal) : t('bInvalid'));
        button.textContent = t('bAgain');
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
