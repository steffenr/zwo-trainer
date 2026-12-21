// Ride history (#/history): one row per ride with date, workout and plan, time, power, heart rate, where it
// was uploaded (Garmin Connect, other platforms) and its FIT and ⋯ actions (handled by the h-* actions).
// The list is paged: the first page is drawn at once, "Show more" appends the next one.
//
// Import cycle with actions.js (bindActions here; the Garmin action updates its row) and through app.js,
// which routes here. Safe because nothing from those modules is used while this module is evaluated, only
// inside functions that run after boot.
import { choicePending, imageApproved, saveImageChoice } from '../garmin-choice.js';
import { garminPhoto, setPhotoImageAvailable, refreshPhoto, refreshPhotos } from '../garmin-photo.js';
import { fmtTime } from '../render.js';
import { fmtLocale, t } from '../i18n/index.js';
import { html, tHtml, tText, mount } from '../html.js';
import { menuBtn } from '../components/buttons.js';
import { invoke } from '../ble.js';
import { previewHistory } from '../components/summary-image.js';
import { $, state, planById, announce, modal, ride, choiceDialog } from '../core.js';
import { garminVerification } from '../components/list.js';
import { bindActions } from '../actions.js';
import { svcCache, svcRoute, garminUploading, checkGarminActivity } from '../connections.js';
import { HISTORY_PAGE, historyPage } from './history-page.js';

export { renderHistory };

// how many rides of state.history the list shows; renderHistory starts again at the first page
let shown = HISTORY_PAGE;

// ------------------------------------------------------------------ history
/** ✓ badges for platforms a ride reached. */
function svcBadges(h) {
  return Object.entries(h.services || {}).filter(([, v]) => v && !v.error).map(([id]) => {
    const name = svcCache.find((x) => x.id === id)?.name || id;
    const v = h.services[id];
    return v.url ? html`<a class="sync gok" data-act="open-url" data-url="${v.url}">${name} ✓</a>` : html`<span class="sync gok">${name} ✓</span>`;
  });
}

/** "⋯" with upload / import actions for the other platforms. */
function historyMenu(h, i) {
  const items = svcCache.filter((sv) => svcRoute(sv) && !(h.services?.[sv.id] && !h.services[sv.id].error)).map((sv) => (svcRoute(sv) === 'api'
    ? html`<button data-act="h-svc" data-i="${i}" data-id="${sv.id}">${tHtml('uploadTo', { name: sv.name })}</button>`
    : html`<button data-act="h-svc-man" data-i="${i}" data-id="${sv.id}">${tHtml('importTo', { name: sv.name })}</button>`));
  return items.length ? menuBtn(html`${items}`, tText('sendOther')) : '';
}

function garminAction(h, i) {
  if (h.garmin?.url) return html`<a href="#" class="sync gok" data-act="open-url" data-url="${h.garmin.url}">Garmin ✓</a>`;
  if (garminUploading(h)) return html`<button class="btn ghost sm" data-act="h-garmin" data-i="${i}" disabled>${tHtml('uploading')}</button>`;
  return html`<button class="btn ghost sm" data-act="h-garmin" data-i="${i}" title="${tText('uploadTo', { name: 'Garmin Connect' })}">Garmin</button>`;
}

/** Keep pagination, focus and unrelated rows intact when an upload finishes after navigation. */
export function refreshGarminHistory(riderId, { rideId }) {
  if (state.id !== riderId || (ride && !ride.ending)) return;
  const i = state.history.findIndex(h => h.rideId === rideId);
  const h = state.history[i];
  const action = $(`#h-list [data-garmin-action="${i}"]`);
  if (!action) return;
  mount(action, garminAction(h, i));
  mount($('[data-garmin-verification]', action.closest('.hrow')), garminVerification(h, i));
}

// A service upload can finish while the rider is previewing a different image on page two.
export function refreshServiceHistory(h) {
  if (ride) return;
  const i = state.history.indexOf(h);
  const badges = $(`#h-list [data-service-badges="${i}"]`);
  if (!badges) return;
  mount(badges, html`${svcBadges(h)}`);
  mount($('[data-service-menu]', badges.parentElement), historyMenu(h, i));
}

// A pending local record becomes a failed generation only once this encoder has stopped.
const encoding = new Map();

// The history action can immediately follow Done, before the summary has
// saved its PNG. Share the same result and skip machines without an image.
export async function historyPhotoPermission(h) {
  const { rideId } = h;
  if (!rideId || state.settings.garmin?.mode === 'off') return false;
  const pending = encoding.get(state.id + ':' + rideId);
  const approved = imageApproved();
  if (!approved && !choicePending()) return false;
  const local = pending || invoke('activity_images', { riderId: state.id, rideIds: [rideId] })
    .then(results => results[rideId] === 'ready', () => false);
  if (approved) return local;
  const list = $('#h-list');
  if (!pending && !await local) return false;
  if (!list?.isConnected || !state.history.includes(h) || ride || modal.open) return false;
  const choice = await choiceDialog(t('photoAuto'), t('photoNotice'), [
    ['disable', t('photoDisable'), 'ghost'], ['keep', t('photoKeep'), 'primary'],
  ]);
  if (!choice || !state.history.includes(h)) return false;
  const saved = await saveImageChoice(choice === 'keep');
  return saved && choice === 'keep' && local;
}

export function imagePending({ riderId, rideId }, saved) {
  const key = riderId + ':' + rideId;
  encoding.set(key, saved);
  saved.then(() => {
    encoding.delete(key);
    imageFinished(riderId, rideId);
  });
}

function imageFinished(riderId, rideId) {
  if (state.id !== riderId || (ride && !ride.ending)) return;
  if (ride?.ending) {
    const entry = state.history.find(h => h.rideId === rideId);
    if (entry) refreshPhoto(entry);
    return;
  }
  if (!$('#h-list')) return;
  const i = state.history.findIndex(h => h.rideId === rideId);
  if (i >= 0 && i < shown) imageActions(i, 1);
}

// A Garmin sign-in change updates only the mounted rows, preserving paging.
export function refreshHistoryPhotos() {
  if (ride || !$('#h-list')) return;
  for (let i = 0; i < shown; i += HISTORY_PAGE) refreshPhotos(state.history.slice(i, Math.min(shown, i + HISTORY_PAGE)));
}

// Check only the just-mounted rows. The list may be replaced before Rust replies.
async function imageActions(from, count) {
  const list = $('#h-list');
  if (!list) return;
  const rows = historyPage(state.history, from, count).filter(({ h }) => typeof h.rideId === 'string' && !encoding.has(state.id + ':' + h.rideId));
  if (!rows.length) return;
  refreshPhotos(rows.map(({ h }) => h));
  const rideIds = rows.map(({ h }) => h.rideId);
  const local = await invoke('activity_images', { riderId: state.id, rideIds }).catch(() => ({}));
  if (!list.isConnected || ride) return;
  for (const { h, i } of rows) {
    const slot = $(`[data-image="${i}"]`, list);
    if (local[h.rideId] === 'ready') {
      mount(slot, html`<button class="btn ghost sm" data-act="h-image" data-i="${i}" title="${tText('workoutImage')}">${tHtml('imageAction')}</button>`);
    } else if (local[h.rideId] === 'failed') {
      mount(slot, html`<span class="muted small">${tHtml('imageFailed')}</span>`);
    }
  }
}

function unavailable(el, focused) {
  setPhotoImageAvailable(state.history[el.dataset.i], false);
  const slot = mount(el.parentElement, html`<span tabindex="-1" class="danger-text small">${tHtml('imageUnavailable')}</span>`);
  if (focused) slot.firstElementChild.focus({ preventScroll: true });
  announce(t('imageUnavailable'));
}

async function openImage(el) {
  const entry = state.history[el.dataset.i];
  const riderId = state.id;
  const img = new Image();
  try {
    const png = await invoke('read_activity_image', { riderId, rideId: entry.rideId });
    img.src = 'data:image/png;base64,' + png;
    img.alt = entry.title;
    await img.decode();
    setPhotoImageAvailable(entry, true);
  } catch {
    if (!el.isConnected || ride || state.id !== riderId) return;
    unavailable(el, document.activeElement === el);
    return;
  }
  if (el.isConnected && !ride && !modal.open && state.id === riderId) previewHistory(img, el, entry, unavailable);
}

/** One ride in the history: date, workout and plan, time, power, HR, where it was uploaded, actions. */
function historyRow(h, i) {
  const at = new Date(h.at);
  const garmin = (h.fitPath || h.garmin?.url) && html`<span data-garmin-action="${i}">${garminAction(h, i)}</span>`;
  return html`<div class="hrow">
      <div class="hdate">${at.toLocaleDateString(fmtLocale(), { weekday: 'short', day: 'numeric', month: 'short' })}<small>${at.toLocaleTimeString(fmtLocale(), { hour: '2-digit', minute: '2-digit' })}</small></div>
      <div class="htitle"><b>${h.title}</b><small class="muted">${h.plan ? planById(h.plan)?.name || h.plan : tHtml('freeRide')}${h.completed === false && html` · ${tHtml('endedEarly')}`}</small>
        <span data-garmin-verification="${i}">${garminVerification(h, i)}</span></div>
      <div class="hstat">${fmtTime(h.doneDuration || 0)}</div>
      <div class="hstat">${h.avgPower ? `${h.avgPower} W` : '–'}</div>
      <div class="hstat">${h.avgHr ? `${h.avgHr} bpm` : '–'}</div>
      <div class="hact">${garmin}<span data-service-badges="${i}">${svcBadges(h)}</span>
        ${h.fitPath && html`<button class="btn ghost sm" data-act="h-fit" data-i="${i}" title="${tText('saveFitFile')}">FIT</button>`}
        <span data-image="${i}"></span><span data-service-menu>${h.fitPath && historyMenu(h, i)}</span></div>
      ${garminPhoto(h)}
    </div>`;
}

/** "Show more" with the rides left, or nothing once every ride is shown. */
function moreRides() {
  const rest = state.history.length - shown;
  return rest > 0 && html`<button class="btn ghost" data-act="h-more">${tHtml('showMoreLeft', { n: rest })}</button>`;
}

/** Ride rows [from, from + count) with their index in the whole history (the h-* actions use it). */
function historyRows(from, count) {
  return historyPage(state.history, from, count).map(({ h, i }) => historyRow(h, i));
}

/** Append markup to an element: mount() is the only innerHTML writer, so it goes through a holder. */
function append(el, fragment) {
  const holder = document.createElement('div');
  mount(holder, fragment);
  el.append(...holder.children);
}

/** Load the next page: append its rows, then update the button (kept focused while there is more). */
function moreHistory() {
  const list = $('#h-list');
  if (!list) return;
  const from = shown;
  shown = Math.min(shown + HISTORY_PAGE, state.history.length);
  append(list, html`${historyRows(from, shown - from)}`);
  imageActions(from, shown - from);
  mount($('#h-more'), moreRides());
  const next = $('#h-more button');
  if (next) next.focus(); else announce(t('allRidesShown'));
}

/** Ride history: the first page of rides with stats, upload state per service and the ⋯ menu. */
function renderHistory() {
  shown = HISTORY_PAGE;
  const v = $('#view');
  const head = html`<div class="hrow hhead"><div>${tHtml('colDate')}</div><div>${tHtml('colWorkout')}</div><div class="hstat">${tHtml('colTime')}</div><div class="hstat">${tHtml('colPower')}</div><div class="hstat">${tHtml('colHr')}</div><div></div></div>`;
  mount(v, html`
    <a class="back" href="#/">← ${tHtml('back')}</a>
    <section class="section-head"><h1>${tHtml('rideHistory')} <small class="muted">${state.name}</small></h1></section>
    ${state.history.length ? html`<div class="hlist" id="h-list">${head}${historyRows(0, shown)}</div><div class="hmore" id="h-more">${moreRides()}</div>` : html`<p class="muted">${tHtml('noRides')}</p>`}`);
  imageActions(0, shown);
  bindActions(v, { 'h-more': moreHistory, 'h-image': openImage, 'garmin-check': (el) => checkGarminActivity(el, state.history[el.dataset.i]) });
}
