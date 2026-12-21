// Shared across history, preview and summary. Rust resolves the activity and owns the job.
import { invoke, listen } from './ble.js';
import { ride, state } from './core.js';
import { html, mount, tHtml } from './html.js';

const sending = new Set();
const pending = new WeakMap();
const key = (rider, id) => rider + '/' + id;

export function garminPhoto(entry) {
  return entry.rideId && html`<span class="garmin-photo small" tabindex="-1" data-photo="${entry.rideId}" data-rider="${state.id}" role="status"></span>`;
}

function content(photo, missing) {
  switch (photo?.status) {
    case 'ready': return !missing && html`<button class="link small" data-act="garmin-photo">${tHtml('photoAttach')}</button>`;
    case 'checking': return html`<span class="spinner"></span> ${tHtml('photoChecking')}`;
    case 'sending': return html`<span class="spinner"></span> ${tHtml('photoSending')}`;
    case 'confirmed':
    case 'unknown': {
      const url = `https://connect.garmin.com/modern/activity/${photo.activityId}`;
      const link = html`<a href="#" class="link small" data-act="open-url" data-url="${url}">${tHtml(photo.status === 'confirmed' ? 'photoAttached' : 'photoUnknown')}</a>`;
      if (photo.status === 'confirmed') return link;
      if (photo.blocked) return html`${link} ${tHtml('photoConnection')}`;
      return html`${link}
        <button class="link small" data-act="photo-check">${tHtml('photoCheck')}</button>
        ${photo.unavailable && tHtml('imageUnavailable')}
        ${photo.checkFailed && html`<span class="danger-text">${tHtml('photoCheckFailed')}</span>`}
        ${photo.review && !missing && html`<span>${tHtml('photoDuplicate')}</span>
          <label><input type="checkbox" data-act="photo-absent"> ${tHtml('photoAbsent')}</label>
          <button class="btn ghost sm" data-act="photo-retry" data-review="${photo.review}" disabled>${tHtml('photoRetry')}</button>`}`;
    }
    case 'oversize': return tHtml('photoOversize');
    case 'login':
    case 'denied':
    case 'failed': {
      if (photo.blocked) return tHtml('photoConnection');
      if (photo.unavailable || missing) return tHtml('imageUnavailable');
      const message = photo.status === 'login' ? 'photoLogin' : photo.status === 'denied' ? 'photoDenied' : 'photoFailed';
      return html`<span class="danger-text">${tHtml(message)}</span>
        <button class="link small" data-act="${photo.unreserved ? 'garmin-photo' : 'photo-retry'}">${tHtml('photoRetry')}</button>`;
    }
    case 'unavailable': return tHtml('imageUnavailable');
    default: return null;
  }
}

function photoHosts(riderId, rideId) {
  if (state.id !== riderId || (ride && !ride.ending)) return [];
  return [...document.querySelectorAll('[data-photo]')].filter(host =>
    host.dataset.rider === riderId && host.dataset.photo === rideId && !host.closest('dialog:not([open])'));
}

// Full reads can detect corruption that the batched file-length check misses.
// Keep the result off the profile and leave existing upload outcomes intact.
const unavailable = new Set();
const displayed = new WeakMap();

export function setPhotoImageAvailable(entry, available) {
  if (!state.history.includes(entry)) return;
  const id = key(state.id, entry.rideId);
  if (available) { unavailable.delete(id); return; }
  unavailable.add(id);
  for (const host of photoHosts(state.id, entry.rideId)) renderPhoto(host, displayed.get(host));
}

function renderPhoto(host, photo) {
  displayed.set(host, photo);
  const focused = host.contains(document.activeElement);
  mount(host, content(photo, unavailable.has(key(host.dataset.rider, host.dataset.photo))));
  if (focused) (host.querySelector('button, a') || host).focus({ preventScroll: true });
}

function show(riderId, rideId, photo) {
  for (const host of photoHosts(riderId, rideId)) {
    pending.delete(host);
    const current = displayed.get(host);
    // Opening Preview reads status without the single-use review token.
    // Keep an unchanged review mounted, including its checkbox and focus.
    if (current?.review && photo?.status === 'unknown' && !photo.review && !photo.blocked && !photo.unavailable
        && current.accountId === photo.accountId && current.activityId === photo.activityId && current.at === photo.at) continue;
    renderPhoto(host, photo);
  }
}

export function refreshPhoto(entry) { return refreshPhotos([entry]); }

export async function refreshPhotos(entries) {
  const riderId = state.id;
  const rideIds = entries.map(h => h.rideId).filter(Boolean);
  if (!rideIds.length) return;
  // A slow history lookup must never replace a newer photo result or another rider's controls.
  const hosts = [...document.querySelectorAll('[data-photo]')].filter(el => el.dataset.rider === riderId && rideIds.includes(el.dataset.photo));
  if (!hosts.length) return;
  for (const id of rideIds) {
    if (sending.has(key(riderId, id))) show(riderId, id, { status: 'sending' });
  }
  const lookup = invoke('activity_photo_status', { riderId, rideIds }).catch(() => ({}));
  for (const host of hosts) pending.set(host, lookup);
  const results = await lookup;
  for (const host of hosts) {
    if (!host.isConnected || pending.get(host) !== lookup) continue;
    const id = host.dataset.photo;
    show(riderId, id, sending.has(key(riderId, id)) ? { status: 'sending' } : results[id]);
  }
}

export function watchPhotos() {
  listen('garmin-photo-changed', ({ riderId, rideId }) => {
    if (state.id !== riderId || (ride && !ride.ending) || sending.has(key(riderId, rideId))) return;
    const entry = state.history.find(h => h.rideId === rideId);
    if (entry) refreshPhoto(entry);
  }).catch(() => {});
}

export function attachPhoto(el) {
  const host = el.closest('[data-photo]');
  if (!host) return;
  const { rider: riderId, photo: rideId } = host.dataset;
  switch (el.dataset.act) {
    case 'photo-absent':
      host.querySelector('[data-act=photo-retry]').disabled = !el.checked;
      return;
    case 'photo-check':
      return runPhoto('check_garmin_photo', { riderId, rideId });
    case 'photo-retry':
      if (el.dataset.review && !host.querySelector('input:checked')) return;
      return runPhoto('retry_garmin_photo', { riderId, rideId, review: el.dataset.review || null });
    default:
      return sendPhoto(riderId, rideId);
  }
}

export function sendPhoto(riderId, rideId, automatic = false) {
  return runPhoto('attach_garmin_photo', { riderId, rideId, automatic });
}

async function runPhoto(command, args) {
  const { riderId, rideId } = args;
  const job = key(riderId, rideId);
  if (state.id !== riderId || sending.has(job)) return;
  sending.add(job);
  show(riderId, rideId, { status: command === 'check_garmin_photo' ? 'checking' : 'sending' });
  let result;
  try {
    result = await invoke(command, args);
  } catch {
    // Even an IPC error can follow a successful POST. Always recover the native state first.
    const all = await invoke('activity_photo_status', { riderId, rideIds: [rideId] }).catch(() => ({}));
    result = all[rideId] || { status: 'unavailable' };
    if (result.status === 'ready') result = { status: 'failed', unreserved: true };
    if (result.status === 'unknown') result.checkFailed = true;
  } finally {
    sending.delete(job);
  }
  if (result?.status === 'unavailable' || result?.unavailable) unavailable.add(job);
  show(riderId, rideId, result);
  return result;
}
