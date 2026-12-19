// Editor controls, chart and undo history live only as long as this view.
// Cycles with app/actions run only after boot.
import { $, $$, OS, bounds, ftp, toast, modal, rovingKey } from '../core.js';
import { bindActions } from '../actions.js';
import { t, pct } from '../i18n/index.js';
import { html, mount, tHtml, tText } from '../html.js';
import { Diagram, fmtTime, zoneBands } from '../render.js';
import { IC } from '../components/icons.js';
import { segCtl, selectSeg } from '../components/buttons.js';
import { zoneBreakdown } from '../views/parts.js';
import { blockTime, cueTextError, expand, invalidXml, isRamp, MAX_STEP_SECS, MAX_WORKOUT_SECS, newBlock, single, stats, types, validCueTime } from './model.js';

const kind = (s) => t(types[s.type]);
const round = (n) => Math.round(n * 1e6) / 1e6;
// Keep fractional seconds in decimal form even for offsets below 0.000001.
const decimal = new Intl.NumberFormat('en', { useGrouping: false, maximumSignificantDigits: 21 });
function cueTime(seconds) {
  const [whole, fraction] = decimal.format(seconds).split('.');
  return fmtTime(Number(whole)).padStart(5, '0') + (fraction ? '.' + fraction : '');
}
function cueErrors(cue, duration, badTime = false) {
  const text = cueTextError(cue.msg);
  let timing = '';
  if (badTime) timing = t('bCueTime');
  else if (!Number.isInteger(duration) || duration <= 0) timing = t('bInvalid');
  else if (!validCueTime(cue.t, duration)) timing = t('bCueBefore', { time: cueTime(duration) });
  return { text, timing, warning: [text && t(text), timing].filter(Boolean).join(' ') };
}
const disabled = (v) => v && 'disabled';
const repeatHint = (repeat) => html`<span class="b-repeats small muted" ${!(repeat > 1) && 'hidden'}>${tHtml('bRepeatHint')}</span>`;
const shortcuts = { Z: 'undo', 'Shift+Z': 'redo', Y: 'redo', C: 'copy', V: 'paste', D: 'duplicate', S: 'save' };
function toolTitle(action, key) {
  const keys = Object.keys(shortcuts).filter((k) => shortcuts[k] === action);
  if (!keys.length) return html`title="${tText(key)}"`;
  const mac = OS === 'mac';
  const hint = keys.map((k) => mac ? '⌘' + k.replace('Shift+', '⇧') : 'Ctrl+' + k).join(' / ');
  const aria = keys.map((k) => (mac ? 'Meta+' : 'Control+') + k).join(' ');
  return html`title="${tText(key)} (${hint})" aria-keyshortcuts="${aria}"`;
}
const tool = (action, key, icon, off) => html`<button class="btn ghost sm" data-act="${action}"
  ${toolTitle(action, key)} aria-label="${tText(key)}" ${disabled(off)}>${icon ?? tHtml(key)}</button>`;

function powerValue(p, asWatts) {
  if (!Number.isFinite(p)) return null;
  return asWatts ? Math.round(p * ftp()) : round(p * 100);
}

function powerText(p, asWatts = false) {
  const value = powerValue(p, asWatts);
  if (value == null) return '—';
  return asWatts ? t('bWattsShort', { n: value }) : pct(value);
}

const targetText = (p) => `${powerText(p)} FTP · ${powerText(p, true)}`;

function groupType(b) {
  if (b.steps.length > 1) return 'bIntervals';
  if (b.repeat > 1) return b.steps[0].type === 'ramp' ? 'bSawtooth' : 'bIntervals';
}

const markDisabled = (group, checked) => !!group && !checked;

function dragHints(hasPower) {
  const key = OS === 'mac' ? '⌘' : t('bCtrl');
  return [tText(hasPower ? 'bDrag' : 'bDragDuration'), `${tText('bDragFine')} · ${tText('bDragMove', { key })}`];
}

function row(b, i, selected, checked) {
  const first = b.steps[0];
  const group = groupType(b);
  const label = group ? html`${b.repeat} × ${tHtml(group)}` : tHtml(types[first.type]);
  const duration = blockTime(b);
  const power = (s) => s.p0 == null ? kind(s) : powerText(s.p0) + (isRamp(s) ? ' → ' + powerText(s.p1) : '');
  return html`<div class="b-row b-block ${selected && 'on'}" data-i="${i}">
    <span class="muted b-handle" aria-hidden="true">⠿</span>
    <input type="checkbox" data-mark="${i}" aria-label="${tText('bSelectBlock', { n: i + 1 })}" ${checked && 'checked'} ${disabled(markDisabled(group, checked))}>
    <button class="b-row" data-act="select" aria-pressed="${String(selected)}"
      aria-description="${dragHints(b.steps.some((s) => s.p0 != null)).join(' ')}">
      <span class="b-index">${i + 1}</span><span class="b-swatches">${b.steps.map((s) => html`<i style="background:${swatch(s)}"></i>`)}</span>
      ${group === 'bSawtooth' && IC.sawtooth}<b>${label}</b>
      <span class="muted grow">${b.steps.length === 1 && first.p0 == null ? '' : b.steps.map(power).join(' / ')}</span><strong>${Number.isFinite(duration) ? fmtTime(duration) : '—'}</strong>
    </button></div>`;
}

/** A step's list swatch shows every zone it passes through (a ramp from Z1 into Z2 is grey, then blue), like the chart. */
function swatch(s) {
  const bands = zoneBands(s, bounds());
  if (bands.length === 1) return bands[0].color;
  const stop = (n) => (100 * n).toFixed(1) + '%';
  return `linear-gradient(90deg, ${bands.map((x) => `${x.color} ${stop(x.from)} ${stop(x.to)}`).join(', ')})`;
}

const number = (label, key, value, min, max, step = 1) => html`<label>${label}
  <input type="number" data-field="${key}" value="${Number.isFinite(value) ? value : ''}" min="${min}" max="${max}" step="${step}" required></label>`;

const RPM = Array.from({ length: 21 }, (_, k) => 30 + 5 * k);
/** Cadence target: none, an imported range, or 30–130 rpm in 5 rpm steps. A value from elsewhere (an imported 92 rpm) stays as its own option. */
function cadenceField(s) {
  const cur = Number.isFinite(s.cadence) && s.cadence > 0 ? s.cadence : null;
  const range = cur == null && Number.isFinite(s.cadenceLow) && Number.isFinite(s.cadenceHigh)
    ? s.cadenceLow + '–' + s.cadenceHigh : null;
  const values = cur != null && !RPM.includes(cur) ? [...RPM, cur].sort((a, b) => a - b) : RPM;
  return html`<label>${s.cadenceLow ? s.cadenceLow + '–' + s.cadenceHigh + ' rpm' : t('cadence') + ' · rpm'}
    <select data-field="cadence"><option value="" ${cur == null && !range && 'selected'}>${tHtml('bNoCadence')}</option>
      ${range && html`<option value="${range}" selected>${range}</option>`}
      ${values.map((v) => html`<option value="${v}" ${v === cur && 'selected'}>${v}</option>`)}</select></label>`;
}

function powerFields(s, watts) {
  const power = (k, name) => html`<div class="b-fields">
    ${watts ? number(name + ' · W', k, powerValue(s[k], true), 0, ftp() * 5)
      : number(name + ' · % FTP', k, powerValue(s[k], false), 0, 500, 'any')}
    <label>${name} · ${watts ? '% FTP' : 'W'}<output data-for="${k}">${powerText(s[k], !watts)}</output></label>
    </div>`;
  return html`${power('p0', t(isRamp(s) ? 'bStart' : 'colPower'))}
    ${isRamp(s) && power('p1', t('bEnd'))}`;
}

function messages(s) {
  return s.texts.map((x, k) => {
    const { timing, warning } = cueErrors(x, s.duration);
    return html`<div class="b-row b-cue">
      <strong>${cueTime(x.t)}</strong><span class="grow">${x.msg}</span>
      <button class="btn sm ghost" data-act="editCue" data-k="${k}">${tHtml('edit')}</button>
      <button class="btn sm ghost" data-act="uncue" data-k="${k}">${tHtml('bRemove')}</button>
      <span class="small b-cue-error" ${timing && 'data-timing'}>${warning}</span></div>`;
  });
}

function fields(b, j, watts) {
  if (!b) return html`<p class="muted">${tHtml('bAddHint')}</p>`;
  const s = b.steps[j];
  return html`<div class="b-row">
      <h3>${kind(s)}</h3><span class="grow"></span>
      ${number(t('bRepeat'), 'repeat', b.repeat, 1, 1000)}
    </div>
    ${repeatHint(b.repeat)}
    ${b.steps.length > 1 && html`<div class="b-row b-tabs">${b.steps.map((x, k) => html`<button data-act="step" data-j="${k}" class="btn sm ${k === j && 'primary'}">${k+1} · ${kind(x)}</button>`)}</div>`}
    <div class="b-fields">
      ${cadenceField(s)}
    </div>
    ${!['freeride','maxeffort'].includes(s.type) && html`<div class="b-targets">${powerFields(s, watts)}</div>`}
    <div class="b-row">${tool('split', 'bSplit', null, b.steps.length === 1 && b.repeat === 1)}</div>`;
}

export function editWorkout(host, initial, { existing, copyOnly, back, persist, save, preferences, savePreferences }) {
  let watts = preferences?.powerUnit === 'watts';
  let xAxis = preferences?.xAxis === 'blocks' ? 'blocks' : 'time';
  let doc = initial, i = 0, j = 0, clipboard, chart, input, drag, moving, busy = false;
  const undo = [], redo = [];
  const q = (selector) => $(selector, host);
  const current = () => doc.blocks[i];
  const step = () => current().steps[j];
  const snapshot = () => structuredClone({ doc, i, j });
  const marked = () => $$('[data-mark]:checked', list).map((el) => +el.dataset.mark);
  const noticeAttr = copyOnly && html`aria-describedby="b-copy-notice"`;
  mount(host, html`<fieldset class="b-row b-head">
    ${tool('back','back','←')}
    <input class="grow" type="text" data-field="name" maxlength="100" required aria-label="${tText('name')}" aria-describedby="title-error" placeholder="${tText('name')}">
    ${tool('undo', 'bUndo', '↶')}${tool('redo', 'bRedo', '↷')}
    ${existing && html`<button class="btn ghost" data-act="saveAs">${tHtml('bSaveAs')}</button>`}
    <button class="btn" data-act="save" ${toolTitle('save', 'save')} ${noticeAttr}>${tHtml('save')}</button>
    <button class="btn primary" data-act="saveRide" ${noticeAttr}>▶ ${tHtml('bRide')}</button>
    <span class="small b-title-error" id="title-error" role="status"></span>
  </fieldset>
  ${copyOnly && html`<div class="b-draft" id="b-copy-notice">${tHtml('bCopyNotice')}</div>`}
  <div class="card b-overview">
    <div class="b-row b-axes">
      <div class="b-metrics grow"></div>
      ${segCtl('b-unit', [['percent', '% FTP', { 'data-act': 'unit' }], ['watts', tHtml('watts'), { 'data-act': 'unit' }]],
        watts ? 'watts' : 'percent', { label: tText('bPowerUnit') })}
      ${segCtl('b-axis', [['blocks', tHtml('bBlocks'), { 'data-act': 'axis' }], ['time', tHtml('bTime'), { 'data-act': 'axis' }]],
        xAxis, { label: tText('bAxis') })}
    </div>
    <div class="b-chart"></div>
    <div class="b-messages">
      <div class="b-row b-selected"></div>
      <div class="b-cues" aria-live="polite"></div>
    </div>
    <form class="b-compose" hidden></form>
    <div class="b-notes small" role="status"></div>
    <details><summary><span class="small muted">${ftp()} W FTP</span>${tHtml('details')}</summary><div class="b-extra"></div></details>
  </div>
  <div class="b-row b-add">${Object.keys(types).filter((key) => key !== 'maxeffort').map((key) => html`<button class="btn sm" data-act="add" data-type="${key}">+ ${tHtml(types[key])}</button>`)}
  </div>
  <div class="b-grid">
    <section class="card b-list"><div class="b-row b-tools"></div><div class="b-rows"></div></section>
    <section class="card b-properties" aria-label="${tText('bProperties')}"></section>
  </div>`);

  const form = q('.b-compose');
  function showForm(open) {
    clearHover();
    form.hidden = !open;
    q('.b-messages').hidden = open;
    q('.b-head').disabled = open;
    for (const el of $$('.b-add, .b-chart, .b-grid, .b-axes', host)) el.inert = open;
  }
  function closeCue() {
    showForm(false);
    form.replaceChildren();
    q('[data-act=cue]').focus();
  }
  function compose(el) {
    const index = el.dataset.k ?? step().texts.length;
    const cue = step().texts[index];
    const offset = cue?.t ?? 0;
    const min = String(Math.floor(offset / 60)).padStart(2, '0');
    const sec = cueTime(offset).split(':').at(-1);
    showForm(true);
    form.dataset.index = index;
    mount(form, html`<label class="grow">${tHtml('bMessage')} · ${kind(step())}
      <input type="text" name="message" aria-label="${tText('bMessage')}" aria-describedby="cue-error" required></label>
      <fieldset class="b-row" aria-describedby="cue-error"><legend>${tHtml('bAt')}</legend>
        <label>${tHtml('bMinutes')}<input type="number" name="minutes" value="${min}" min="0" required></label>
        <label>${tHtml('bSeconds')}<input type="number" name="seconds" value="${sec}" min="0" step="any" required></label>
      </fieldset>
      <button type="button" class="btn" data-act="cancelCue" aria-keyshortcuts="Escape"
        title="${tText('cancel')} (${tText('keyEscape')})">${tHtml('cancel')}</button>
      <button type="submit" class="btn primary" data-act="applyCue" disabled>${tHtml(cue ? 'bApply' : 'bAdd')}</button>
      <span class="small b-cue-error" id="cue-error" role="status"></span>
      ${repeatHint(current().repeat)}`);
    if (cue) {
      // HTML parsing would replace an invalid NUL in a resumed draft with valid U+FFFD.
      form.elements.message.defaultValue = cue.msg.replace(/\r\n?|\n/g, ' ');
      validateCueForm();
    }
    form.elements.message.focus({ preventScroll: true });
    q('.b-overview').scrollIntoView({ block: 'center' });
  }
  function validateCueForm() {
    const { message, minutes, seconds } = form.elements;
    const cue = { t: minutes.valueAsNumber * 60 + seconds.valueAsNumber, msg: message.value };
    const badMinutes = !minutes.validity.valid;
    const badSeconds = !seconds.validity.valid || seconds.valueAsNumber >= 60;
    const { text, timing, warning } = cueErrors(cue, step().duration, badMinutes || badSeconds);
    const tooLate = !badMinutes && !badSeconds && !!timing;
    message.setAttribute('aria-invalid', String(!!text));
    minutes.setAttribute('aria-invalid', String(badMinutes || tooLate));
    seconds.setAttribute('aria-invalid', String(badSeconds || tooLate));
    q('#cue-error').textContent = warning;
    q('[data-act=applyCue]').disabled = !!warning;
    if (!warning) return cue;
  }
  form.oninput = validateCueForm;
  form.onsubmit = (e) => {
    e.preventDefault();
    const cue = validateCueForm();
    if (!cue) return;
    checkpoint();
    // Keep imported line breaks when only the delay changed.
    const { message } = form.elements;
    const original = step().texts[form.dataset.index];
    if (original && message.value === message.defaultValue) cue.msg = original.msg;
    step().texts[form.dataset.index] = cue;
    changed();
    closeCue();
  };

  function overview() {
    clearHover();
    const title = q('[data-field=name]');
    const titleError = invalidXml(doc.name) ? t('bTitleCharacters') : '';
    q('#title-error').textContent = titleError;
    title.setAttribute('aria-invalid', String(!!titleError || !doc.name.trim()));
    const w = expand(doc.blocks, { preview: true });
    const valid = w?.duration && !w.invalidCue && !titleError && doc.name.trim() && !q('input:invalid');
    for (const el of $$('[data-act^="save"]', host)) el.disabled = !valid || busy;
    q('[data-act=undo]').disabled = !undo.length;
    q('[data-act=redo]').disabled = !redo.length;
    chart?.ro.disconnect();
    if (!w?.duration) {
      mount(plot, html`<div class="b-empty">${IC.bars} ${tHtml(doc.blocks.length ? 'bInvalid' : 'bAddHint')}</div>`);
      for (const key of ['.b-metrics','.b-extra','.b-notes']) q(key).replaceChildren();
      return;
    }
    const m = stats(w, ftp());
    mount(q('.b-metrics'), html`<div>${IC.watch} <strong>${fmtTime(w.duration)}</strong>
      ${doc.generator && html`<small>/ ${doc.generator.durMin} min</small>`}</div>
      <div><strong>${m.tss}</strong> TSS</div><div><strong>${m.intensity.toFixed(2)}</strong> IF</div>
      <div>${IC.bolt} <strong>${m.avg}</strong> Ø W</div>`);
    mount(q('.b-extra'), html`<span class="meta">${tHtml('bNP')} ${m.np} W · ${tHtml('bPeak')} ${m.peak} W · ${tHtml('stEnergy')} ${m.kj} kJ</span>
      ${zoneBreakdown(w, { showTime: true })}`);
    const notes = [];
    if (w.invalidCue) notes.push(t('bCheckMessage', w.invalidCue));
    else if (!valid && !titleError) notes.push(t('bInvalid'));
    if (w.segments[0].type !== 'warmup') notes.push(t('bNoWarm'));
    if (w.segments.at(-1).type !== 'cooldown') notes.push(t('bNoCool'));
    if (m.peak > ftp() * 2 || m.peak > 2000) notes.push(t('bHigh'));
    if (w.segments.length > 100) notes.push(t('bFit'));
    if (w.segments.some((s) => s.p0 == null)) notes.push(t('bFree'));
    q('.b-notes').textContent = notes.join(' · ');
    const axes = drag?.axes;
    if (axes) {
      // Keep both shapes on fixed axes until the preview needs more room.
      if (w.duration > axes.duration) axes.duration = w.duration * 1.25;
      const target = step()[drag.power];
      if (target > axes.maxP) axes.maxP = target * 1.25;
    }
    chart = new Diagram(plot, w, { bounds: bounds(), ftp: ftp(),
      axes: { ...axes, xAxis, powerUnit: watts ? 'watts' : 'percent' } });
    chart.segEls.forEach((g, k) => {
      const s = w.segments[k];
      g.classList.toggle('current', s.i === i && s.j === j);
    });
    if (drag?.key) {
      drag.original.setAttribute('d', chart.segmentPath(drag.s));
      chart.svg.append(drag.original);
      const { power } = drag;
      const values = (s) => html`<strong>${fmtTime(s.duration)}</strong>
        <div>${s.p0 == null ? kind(s) : html`${isRamp(s) && tHtml(power === 'p1' ? 'bEnd' : 'bStart')}
          ${targetText(s[power])}`}</div>`;
      tooltip('b-comparison', drag.side, html`<span>${tHtml('bOriginal')}</span>${values(drag.s)}
        <span>${tHtml('bCurrent')}</span>${values(step())}`);
    }
  }

  function tools() {
    const marks = marked();
    const group = marks.length > 1 && marks.at(-1) - marks[0] === marks.length - 1 &&
      (!marks.includes(i) || !q('.b-selected input:invalid, .b-properties input:invalid')) &&
      expand(marks.map((n) => doc.blocks[n]));
    mount(q('.b-tools'), html`<h3>${tHtml('bBlocks')}</h3><span class="grow"></span>
      ${tool('up','moveUp','↑',i === 0)}${tool('down','moveDown','↓',i >= doc.blocks.length - 1)}
      ${tool('copy','bCopy',null,!current())}${tool('paste','bPaste',null,!clipboard)}
      ${tool('duplicate','bDuplicate',null,!current())}${tool('group','bGroup',null,!group)}
      ${tool('remove','delete',IC.x,!current())}`);
  }

  function draw({ partial, resetMarks } = {}) {
    if (!partial) {
      input = null;
      q('[data-field=name]').value = doc.name;
      mount(q('.b-properties'), fields(current(), j, watts));
      q('.b-messages').hidden = !current() || !form.hidden;
      const s = current()?.steps[j];
      mount(q('.b-selected'), s && html`<strong>${kind(s)}</strong>
        ${number(t('bDuration') + ' · min', 'min', Math.floor(s.duration / 60), 0, 1440)}
        ${number('s', 'sec', s.duration % 60, 0, 59)}
        ${tool('cue', 'bCue', html`${IC.chat} ${tHtml('bCue')}`)}`);
      if (s) drawMessages();
    }
    const marks = new Set(resetMarks ? [] : marked());
    mount(q('.b-rows'), doc.blocks.map((b, n) => row(b, n, n === i, marks.has(n))));
    tools();
    overview();
  }
  function drawMessages() {
    const list = q('.b-cues');
    mount(list, messages(step()));
    const error = q('.b-cues [data-timing]') || q('.b-cues .b-cue-error:not(:empty)');
    if (error) list.scrollTop = error.offsetTop + error.offsetHeight - list.clientHeight;
  }
  function checkpoint(before = snapshot()) {
    undo.push(before);
    if (undo.length > 60) undo.shift();
    redo.length = 0;
  }
  function changed(options) {
    persist(doc);
    draw(options);
  }
  function restore(from, to) {
    if (!from.length) return;
    to.push(snapshot());
    ({ doc, i, j } = from.pop());
    changed({ resetMarks: true });
  }
  function insert(block, at = i + 1) {
    if (!block) return;
    checkpoint();
    i = Math.min(at, doc.blocks.length);
    j = 0;
    doc.blocks.splice(i, 0, structuredClone(block));
    changed({ resetMarks: true });
    q('.b-block.on')?.scrollIntoView({ block: 'nearest' });
  }
  function move(from, to, grabbedStep) {
    if (!doc.blocks[to] || from === to) return;
    checkpoint();
    const [block] = doc.blocks.splice(from, 1);
    doc.blocks.splice(to, 0, block);
    i = to;
    j = grabbedStep ?? 0;
    changed({ resetMarks: true });
    q('.b-block.on button').focus({ preventScroll: grabbedStep != null });
  }
  function dropAt(from, slot, grabbedStep) {
    move(from, slot > from ? slot - 1 : slot, grabbedStep);
  }
  function pastMiddle(offset, size, from, to) {
    // Favour the direction of travel at rounded midpoints, preserving both edges of narrow bars.
    const delta = offset - size / 2;
    return Math.abs(delta) < Math.min(1, size / 4) ? to > from : delta > 0;
  }
  async function submit(el) {
    if (busy || el.disabled) return;
    busy = true;
    host.inert = true;
    try { await save({ ...doc, name: doc.name.trim() }, el.dataset.act === 'saveRide', el.dataset.act === 'saveAs'); }
    catch (e) { toast(t('couldNotSave', { e })); }
    finally { busy = false; host.inert = false; }
  }
  q('.b-axes').onkeydown = rovingKey;
  bindActions(host, {
    unit: (el) => {
      if (el.classList.contains('on')) return;
      const targets = q('.b-targets');
      const invalid = targets?.querySelector('input:invalid');
      if (invalid) return invalid.reportValidity();
      selectSeg(q('#b-unit'), el);
      watts = el.dataset.v === 'watts';
      savePreferences({ powerUnit: el.dataset.v });
      if (targets) mount(targets, powerFields(step(), watts));
      overview();
    },
    axis: (el) => {
      if (el.classList.contains('on')) return;
      selectSeg(q('#b-axis'), el);
      xAxis = el.dataset.v;
      savePreferences({ xAxis });
      overview();
    },
    back, save: submit, saveAs: submit, saveRide: submit,
    undo: () => restore(undo, redo), redo: () => restore(redo, undo),
    add: (el) => insert(newBlock(el.dataset.type)),
    select: (el) => { i = +el.closest('[data-i]').dataset.i; j = 0; draw(); q('.b-block.on button').focus({ preventScroll: true }); },
    step: (el) => { j = +el.dataset.j; draw(); q('[data-act=step].primary').focus(); },
    up: () => move(i, i-1), down: () => move(i, i+1),
    copy: () => { clipboard = structuredClone(current()); tools(); toast(t('bCopied')); },
    paste: () => insert(clipboard), duplicate: () => insert(current()),
    remove: () => {
      checkpoint();
      doc.blocks.splice(i, 1);
      i = Math.max(0, Math.min(doc.blocks.length - 1, i));
      j = 0;
      changed({ resetMarks: true });
    },
    group: () => {
      const indexes = marked();
      checkpoint();
      i = indexes[0]; j = 0;
      const steps = doc.blocks.splice(i, indexes.length).flatMap((b) =>
        Array.from({ length: b.repeat }, () => structuredClone(b.steps[0])));
      doc.blocks.splice(i, 0, { repeat: 2, steps });
      changed({ resetMarks: true });
    },
    split: () => {
      const w = expand([current()], { preview: true });
      if (!w) return toast(t('bInvalid'));
      checkpoint();
      const parts = w.segments.map((s) => single(structuredClone(current().steps[s.j])));
      doc.blocks.splice(i, 1, ...parts);
      j = 0;
      changed({ resetMarks: true });
    },
    cue: compose, editCue: compose, cancelCue: closeCue,
    uncue: (el) => { checkpoint(); step().texts.splice(+el.dataset.k, 1); changed(); },
  });

  host.addEventListener('focusout', () => { input = null; });
  host.oninput = ({ target: el }) => {
    if (el.hasAttribute('data-mark')) {
      el.disabled = markDisabled(groupType(doc.blocks[+el.dataset.mark]), el.checked);
      return tools();
    }
    const key = el.dataset.field;
    if (!key) return;
    if (input !== el) checkpoint();
    input = el;
    const n = el.valueAsNumber;
    if (key === 'name') doc.name = el.value;
    else if (key === 'repeat') {
      current().repeat = n;
      q('.b-repeats').hidden = !(n > 1);
      q('[data-act=split]').disabled = current().steps.length === 1 && n === 1;
    } else if (key === 'min' || key === 'sec') {
      step().duration = q('[data-field=min]').valueAsNumber * 60 + q('[data-field=sec]').valueAsNumber;
      drawMessages();
    } else if (key === 'cadence') {
      const v = el.value === '' ? null : Number(el.value);
      // A shown range stays until a number or "No target" is chosen.
      if (el.value === '' || Number.isFinite(v)) {
        step().cadence = v;
        delete step().cadenceLow; delete step().cadenceHigh;
      }
    } else {
      const p = el.validity.valid ? n / (watts ? ftp() : 100) : NaN;
      step()[key] = p;
      if (!isRamp(step())) step().p1 = p;
      q('[data-for=' + key + ']').textContent = powerText(p, !watts);
    }
    el.setAttribute('aria-invalid', String(!el.validity.valid));
    changed({ partial: true });
  };

  // Pointer capture also works on webviews where the native window handles file drops.
  const list = q('.b-rows');
  list.onpointerdown = (e) => {
    const item = e.target.closest('.b-block');
    if (!item || moving || drag || e.button !== 0 || e.target.matches('input')) return;
    e.target.setPointerCapture(e.pointerId);
    moving = { item, id: e.pointerId, startX: e.clientX, startY: e.clientY };
  };
  list.onpointermove = (e) => {
    if (moving?.id !== e.pointerId) return;
    const { item, startX, startY } = moving;
    if (!moving.copy) {
      if (Math.abs(startY - e.clientY) < 5) return;
      list.setPointerCapture(e.pointerId);
      const rect = item.getBoundingClientRect();
      const copy = moving.copy = item.cloneNode(true);
      copy.inert = true;
      copy.classList.add('b-floating');
      copy.style.width = rect.width + 'px';
      copy.style.left = rect.left + 'px';
      copy.style.top = rect.top + 'px';
      const line = moving.line = document.createElement('div');
      line.className = 'b-drop';
      host.append(copy, line);
      item.classList.add('b-moving');
      document.addEventListener('scroll', updateDrop, true);
    }
    moving.copy.style.transform = `translate(${e.clientX - startX}px, ${e.clientY - startY}px)`;
    moving.pointer = e;
    updateDrop();
  };
  function updateDrop() {
    if (!moving?.copy) return;
    cancelAnimationFrame(moving.frame);
    const { clientX, clientY } = moving.pointer;
    const target = document.elementFromPoint(clientX, clientY)?.closest('.b-block');
    const { line } = moving;
    line.hidden = !target;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    const top = Math.max(box.top, $('.topbar').getBoundingClientRect().bottom);
    const bottom = Math.min(box.bottom, innerHeight);
    const lowerHalf = pastMiddle(clientY - rect.top, rect.height, +moving.item.dataset.i, +target.dataset.i);
    // Use a visible boundary, allowing for rounded scroll offsets.
    const canBefore = rect.top >= top - 1, canAfter = rect.bottom <= bottom + 1;
    const after = canAfter && (!canBefore || lowerHalf);
    line.hidden = !canBefore && !canAfter;
    const half = line.offsetHeight / 2;
    moving.slot = +target.dataset.i + Number(after);
    line.style.left = rect.left + 'px';
    line.style.width = rect.width + 'px';
    line.style.top = Math.max(top + half, Math.min(bottom - half, after ? rect.bottom : rect.top)) + 'px';

    const dy = clientY < top + 16 ? -12 : clientY > bottom - 16 ? 12 : 0;
    if (dy) moving.frame = requestAnimationFrame(() => {
      // Expose the clipped edge of the list before scrolling its contents.
      const pageStep = dy < 0 ? Math.max(dy, box.top - top) : Math.min(dy, box.bottom - bottom);
      const scroller = Math.abs(pageStep) > 1 ? document.scrollingElement : list;
      const before = scroller.scrollTop;
      scroller.scrollTop += scroller === list ? dy : pageStep;
      if (before !== scroller.scrollTop) updateDrop();
    });
  }
  function finishMove(drop = false) {
    if (!moving) return;
    document.removeEventListener('scroll', updateDrop, true);
    const { item, copy, line, slot } = moving;
    cancelAnimationFrame(moving.frame);
    moving = null;
    item.classList.remove('b-moving');
    copy?.remove();
    line?.remove();
    if (drop && line && !line.hidden) dropAt(+item.dataset.i, slot);
  }
  list.onlostpointercapture = list.onpointercancel = list.onpointerup = (e) => {
    if (e.type === 'lostpointercapture' && e.target !== list) return;
    if (moving?.id === e.pointerId) finishMove(e.type === 'pointerup');
  };
  // ↑ / ↓ on the selected block move it through the list (see docs-site/reference/keyboard.md).
  list.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const el = e.target.closest('button[data-act=select]');
    if (!el || el.getAttribute('aria-pressed') !== 'true') return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const n = +el.closest('[data-i]').dataset.i;
    move(n, n + (e.key === 'ArrowUp' ? -1 : 1));
  };

  const plot = q('.b-chart');
  function tooltip(cls, side, content) {
    const tip = document.createElement('div');
    tip.className = 'b-tip ' + cls;
    tip.setAttribute('role', 'tooltip');
    tip.style[side] = '0';
    plot.append(mount(tip, content));
  }
  let hovered, hoverTimer;
  function clearHover() {
    clearTimeout(hoverTimer);
    hovered = null;
    q('.b-hover')?.remove();
  }
  function hover(e) {
    const g = e.target.closest('.seg');
    if (g === hovered) return;
    clearHover();
    if (!g || e.buttons || e.pointerType === 'touch') return;
    hovered = g;
    hoverTimer = setTimeout(() => {
      const s = chart.w.segments[+g.dataset.i];
      const rect = chart.svg.getBoundingClientRect();
      const group = groupType(doc.blocks[s.i]);
      tooltip('b-hover', e.clientX < rect.left + rect.width / 2 ? 'right' : 'left', html`
        <strong>${s.label} · ${group && html`${tHtml(group)} · `}${kind(s)} · ${fmtTime(s.duration)}</strong>
        ${s.p0 != null && html`<div>${targetText(s.p0)}${isRamp(s) && ' → ' + targetText(s.p1)}</div>`}
        ${dragHints(s.p0 != null).map((text) => html`<span>${text}</span>`)}`);
    }, 300);
  }
  plot.onpointerleave = clearHover;
  function startMove() {
    const { svg, H } = chart;
    const ghost = drag.ghost = document.createElementNS(svg.namespaceURI, 'g');
    ghost.classList.add('b-ghost');
    chart.segEls.forEach((g, k) => {
      if (chart.w.segments[k].i !== drag.s.i) return;
      const copy = g.cloneNode(true);
      copy.removeAttribute('class');
      // Reuse the original ramp's clip paths without duplicating their ids.
      copy.querySelector('defs')?.remove();
      ghost.append(copy);
    });
    const line = drag.line = document.createElementNS(svg.namespaceURI, 'line');
    line.classList.add('b-insertion');
    line.setAttribute('y2', H);
    svg.append(ghost, line);
    document.addEventListener('scroll', repositionMove);
  }
  function repositionMove() {
    positionMove(drag.pointer);
  }
  function positionMove(e) {
    drag.pointer = e;
    const { ghost, line } = drag;
    const rect = chart.svg.getBoundingClientRect();
    const offset = e.clientX - rect.left;
    const x = offset * chart.W / rect.width, y = (e.clientY - rect.top) * chart.H / rect.height;
    drag.x ??= x;
    drag.y ??= y;
    ghost.setAttribute('transform', `translate(${x - drag.x} ${y - drag.y})`);
    const valid = x >= 0 && x <= chart.W && y >= 0 && y <= chart.H &&
      chart.svg.contains(document.elementFromPoint(e.clientX, e.clientY));
    line.style.display = valid ? '' : 'none';
    if (!valid) return;
    const px = rect.width / chart.w.duration;
    let start = 0, slot = 0;
    for (const block of doc.blocks) {
      const length = blockTime(block);
      if (!pastMiddle(offset - start * px, length * px, drag.s.i, slot)) break;
      start += length;
      slot++;
    }
    line.setAttribute('transform', `translate(${chart.x(start)} 0)`);
    return slot;
  }
  const controls = $$('.b-head, .b-axes, .b-messages, .b-add, .b-grid', host);
  plot.onpointerdown = (e) => {
    const g = e.target.closest('.seg');
    if (!g || drag || moving || e.button !== 0) return;
    clearHover();
    const s = chart.w.segments[+g.dataset.i];
    plot.setPointerCapture(e.pointerId);
    for (const el of controls) el.inert = true;
    if (OS === 'mac' ? e.metaKey : e.ctrlKey) {
      e.preventDefault();
      drag = { id: e.pointerId, s };
      startMove();
      positionMove(e);
      return;
    }
    const rect = chart.svg.getBoundingClientRect();
    const bar = g.getBoundingClientRect();
    const spare = Math.floor((MAX_WORKOUT_SECS - chart.w.duration) / doc.blocks[s.i].repeat);
    const original = g.querySelector('path').cloneNode();
    original.classList.add('b-original');
    drag = { id: e.pointerId, before: { doc, i, j }, s, original, middle: rect.left + rect.width / 2,
      axes: { duration: chart.w.duration, maxP: chart.maxP },
      x: e.clientX, y: e.clientY, dx: chart.w.duration / rect.width,
      maxDuration: Math.min(MAX_STEP_SECS, s.duration + spare),
      dy: chart.maxP / (rect.height * (1 - chart.top / chart.H)),
      power: isRamp(s) && e.clientX > bar.left + bar.width / 2 ? 'p1' : 'p0' };
    i = s.i; j = s.j;
    draw();
  };
  plot.onpointermove = (e) => {
    if (!drag && !moving) return hover(e);
    if (drag?.id !== e.pointerId) return;
    if (drag.ghost) return positionMove(e);
    const { x, y, dx, dy, power, s } = drag;
    const horizontal = e.clientX - x, vertical = y - e.clientY;
    if (!drag.key) {
      if (Math.max(Math.abs(horizontal), Math.abs(vertical)) < 4) return;
      drag.key = Math.abs(horizontal) > Math.abs(vertical) ? 'duration' : power;
    }
    const { key } = drag;
    if (s[key] == null) return;
    const value = key === 'duration'
      ? snap(s.duration, horizontal * dx, e.shiftKey ? 5 : 30, 1, drag.maxDuration)
      : snap(s[key], vertical * dy, e.shiftKey ? .01 : .05, 0, 5);
    const side = e.clientX < drag.middle ? 'right' : 'left';
    if (drag.last === value && drag.side === side) return;
    drag.side = side;
    // The draft and history keep the original document until release.
    if (drag.last === undefined) doc = structuredClone(doc);
    drag.last = value;
    step()[key] = value;
    if (key === 'p0' && !isRamp(s)) step().p1 = value;
    draw();
  };
  function snap(start, delta, unit, lo, hi) {
    const n = Math.round(delta / unit);
    return Math.max(lo, Math.min(hi, start + n * unit));
  }
  function finishDrag(drop) {
    const { before, s, key, ghost, line } = drag;
    const slot = ghost && drop ? positionMove(drop) : null;
    drag = null;
    for (const el of controls) el.inert = false;
    if (ghost) {
      document.removeEventListener('scroll', repositionMove);
      ghost.remove();
      line.remove();
      if (slot != null) dropAt(s.i, slot, s.j);
    } else if (!drop) {
      ({ doc, i, j } = before);
      draw();
    } else if (key && s[key] !== step()[key]) {
      checkpoint(before);
      changed();
    } else if (key) draw();
  }
  plot.onpointerup = plot.onpointercancel = plot.onlostpointercapture = (e) => {
    if (drag?.id === e.pointerId) finishDrag(e.type === 'pointerup' ? e : null);
  };

  const shortcut = (e) => {
    if (modal.open || busy || !host.isConnected || $('#popover')) return;
    if (drag) {
      if (e.key === 'Escape') finishDrag();
      return;
    }
    if (moving) {
      if (e.key === 'Escape') {
        // Before the drag threshold, the pressed button still owns the pending click.
        list.setPointerCapture(moving.id);
        finishMove();
      }
      return;
    }
    const key = e.key.toLowerCase();
    if (!form.hidden) {
      if (key === 'escape') closeCue();
      return;
    }
    if (!e.ctrlKey && !e.metaKey) return;
    const action = shortcuts[e.shiftKey && key === 'z' ? 'Shift+Z' : key.toUpperCase()];
    if (!action || (action !== 'save' && e.target.matches(':read-write'))) return;
    if (action === 'copy' && window.getSelection()?.toString()) return;
    e.preventDefault();
    q('[data-act=' + action + ']')?.click();
  };
  document.addEventListener('keydown', shortcut);
  draw();
  return () => {
    clearHover();
    finishMove();
    document.removeEventListener('scroll', repositionMove);
    chart?.ro.disconnect();
    document.removeEventListener('keydown', shortcut);
  };
}
