// The preview and the shared Markdown overview use the same session totals.
import { bounds, onDialogEnd } from '../core.js';
import { bindActions } from '../actions.js';
import { badge } from '../components/indicators.js';
import { html, raw, tHtml } from '../html.js';
import { t, fmtLocale } from '../i18n/index.js';
import { protocolById } from '../tests.js';
import { miniProfile, fmtDur } from '../render.js';
import { expand } from '../builder/model.js';
import { segmentText, workoutPreview } from './parts.js';

export function weekday(day) {
  return new Date(2024, 0, day).toLocaleDateString(fmtLocale(), { weekday: 'long' }); // Jan 1 was Monday.
}

export function load(sessions) {
  return { minutes: sessions.reduce((n, s) => n + s.minutes, 0), tss: sessions.reduce((n, s) => n + s.tss, 0) };
}
const metrics = ({ minutes, tss }) => `${fmtDur(minutes * 60)} · ${tss} TSS`;
const totals = (sessions) => `${t('nSessions', { n: sessions.length })} · ${metrics(load(sessions))}`;
const phase = (week) => t({ base: 'plBase', build: 'plBuild', peak: 'plPeak' }[week.phase]) +
  (week.kind === 'recovery' ? ' · ' + t('bRecovery') : '');
// The bar shows the number only; its accessible name reads "213 TSS · Week 1 · Base", visible text first (WCAG 2.5.3).
const weekWord = () => t('weekN', { n: '' }).trim();
const heading = (week, i) => t('weekN', { n: i + 1 }) + ' · ' + phase(week);
const short = (input, sessions) => input.days.some((d) => d.minutes > (sessions.find((s) => s.day === d.day)?.minutes || 0));

const sessionName = (s) => s.protocol ? protocolById(s.protocol).name : s.name;

export function overview(weeks, goal) {
  const lines = [t('bGoal') + ' · ' + t(`builder.${goal}`), '', t('plEase')];
  for (const [i, week] of weeks.entries()) {
    lines.push('', '## ' + heading(week, i), '', totals(week.sessions), '');
    for (const s of week.sessions) {
      lines.push(`- ${weekday(s.day)} · ${s.outdoor ? t('plEstimate') : sessionName(s)} · ${metrics(s)}`);
    }
  }
  return lines.join('\n') + '\n';
}

function profile(session) {
  const { segments } = expand(session.blocks);
  return raw(miniProfile(segments.map((s) => [s.duration, s.p0, s.p1]), bounds(), { width: 228, height: 38 }));
}

/** `swap` (optional): { undo, run(undo) } adds Swap for another (and Undo after a swap) before Close. `run`
 *  reopens the dialog with the new session; when nothing fits it returns false and the dialog says so. */
export function inspect(s, ftp, trigger, swap) {
  const workout = expand(s.blocks);
  // Safari doesn't focus clicked buttons. Give the native dialog a return target.
  trigger.focus({ preventScroll: true });
  const modal = workoutPreview(workout, ftp, {
    eyebrow: html`${tHtml('weekN', { n: +trigger.dataset.week + 1 })} · ${weekday(s.day)}`,
    title: sessionName(s),
    meta: html`${metrics(s)} · ${s.intensity.toFixed(2)} IF · ${tHtml('nSegments', { n: workout.segments.length })}`,
    details: html`<details class="pl-targets">
      <summary>${tHtml('allSegments')}</summary>
      <ol role="list">${workout.segments.map((segment) => html`<li>${segmentText(segment, ftp)}</li>`)}</ol>
    </details>`,
    actions: html`${swap && html`<span class="meta pl-none" role="status"></span>
      ${swap.undo && html`<button class="btn ghost" data-act="dlg-undo">${tHtml('bUndo')}</button>`}
      <button class="btn" data-act="dlg-swap">${tHtml('plSwapAnother')}</button>`}
      <button class="btn" data-act="close">${tHtml('close')}</button>`,
  });
  const run = async (button, undo) => {
    if (button.disabled) return;
    for (const b of modal.querySelectorAll('.modal-actions .btn')) b.disabled = true;
    let done = false;
    try { done = await swap.run(undo); } catch { /* re-enable the buttons below and report that nothing fits */ }
    // A swap reopens this dialog with the new session: keep the keyboard on Swap for another.
    if (done) return modal.querySelector('[data-act=dlg-swap]')?.focus();
    if (button.isConnected) {
      for (const b of modal.querySelectorAll('.modal-actions .btn')) b.disabled = false;
      modal.querySelector('.pl-none').textContent = t('plNone');
      button.focus();
    }
  };
  // A swap re-renders the preview, so the row the native dialog would return focus to may be gone: return
  // to this session's current row when the dialog closes (not when a swap replaces it with the next one).
  // Only when focus was lost: the close event lands a moment later, and by then the rider may already be
  // on another control, which must keep it.
  onDialogEnd(() => {
    const a = document.activeElement, lost = !a || a === document.body || modal.contains(a);
    if (!modal.open && lost && trigger.isConnected) trigger.focus();
  });
  bindActions(modal, swap ? { 'dlg-swap': (el) => run(el, false), 'dlg-undo': (el) => run(el, true) } : {});
}

function sessionRow(s, week, index, undo) {
  const pos = html`data-week="${week}" data-index="${index}"`;
  const swapped = undo?.week === week && undo.index === index;
  const key = s.protocol ? 'ftpTest' : `builder.${s.category}`;
  const category = t(key);
  return html`<div class="pl-session">
    <div><strong>${weekday(s.day)}</strong>${swapped && html`<br>${badge(tHtml('plSwapped'))}`}</div>
    ${s.outdoor ? html`<span>${tHtml('plEstimate')}</span><span class="meta">${metrics(s)}</span>` : html`
      <button class="pl-detail" data-act="inspect" ${pos}>
        <span>${sessionName(s)}<small class="meta">${category === key ? t('workout') : category} · ${metrics(s)} · ${s.intensity.toFixed(2)} IF</small></span>
        ${profile(s)}
      </button>
      ${!s.protocol && html`<div class="b-row">
        <button class="btn sm" data-act="swap" ${pos}>${tHtml('plSwap')}<span class="sr-only"> ${s.name}</span></button>
        ${swapped && html`<button class="btn ghost sm" data-act="undo" ${pos}>${tHtml('bUndo')}</button>`}
      </div><small class="pl-none"></small>`}`}
  </div>`;
}

export function preview({ plan, input, undo }, open) {
  const sessions = plan.weeks.flatMap((w) => w.sessions);
  const loads = plan.weeks.map((w) => load(w.sessions).tss);
  const max = Math.max(...loads, 1);
  const total = (key, rows) => html`<div><div class="eyebrow">${tHtml(key)}</div>
    <strong>${metrics(load(rows))}</strong><div class="meta">${tHtml('nSessions', { n: rows.length })}</div></div>`;
  return html`<section class="card pl-load">
    <div class="pl-totals">${total('plIndoor', sessions.filter((s) => !s.outdoor))}
      ${total('plEstimate', sessions.filter((s) => s.outdoor))}${total('plTotal', sessions)}</div>
    <h2>${tHtml('plLoad')}</h2>
    <div class="pl-bars">${plan.weeks.map((w, i) => html`<button data-act="week" aria-controls="week-${i}" class="${w.kind}">
      <b>${loads[i]}</b><span class="sr-only"> TSS · ${weekWord()}</span>
      <span class="pl-bar" style="height:${Math.round(72 * loads[i] / max)}px"></span>
      ${i + 1}<span class="sr-only"> · ${phase(w)}</span></button>`)}</div>
  </section>
  ${plan.weeks.map((w, i) => html`<details class="card pl-week" id="week-${i}" ${(open ? open.includes('week-' + i) : i === 0) && 'open'}>
    <summary>${heading(w, i)} <span class="meta">${totals(w.sessions)}</span></summary>
    ${short(input, w.sessions) && html`<p class="meta">${tHtml('plEase')}</p>`}
    ${w.sessions.map((s, j) => sessionRow(s, i, j, undo))}
  </details>`)}`;
}
