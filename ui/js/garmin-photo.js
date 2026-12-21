// One action for history, preview and summary. The only outbound arguments are rider and ride.
import { invoke } from './ble.js';
import { ride, state } from './core.js';
import { html, mount, tHtml } from './html.js';

const sending = new Set();
const pending = new WeakMap();
const key = (rider, id) => rider + '/' + id;

export function garminPhoto(entry) {
  return entry.rideId && html`<span class="garmin-photo small" tabindex="-1" data-photo="${entry.rideId}" data-rider="${state.id}" role="status"></span>`;
}

function content(photo) {
  switch (photo?.status) {
    case 'ready': return html`<button class="link small" data-act="garmin-photo">${tHtml('photoAttach')}</button>`;
    case 'sending': return html`<span class="spinner"></span> ${tHtml('photoSending')}`;
    case 'confirmed':
    case 'unknown': {
      const url = `https://connect.garmin.com/modern/activity/${photo.activityId}`;
      return html`<a href="#" class="link small" data-act="open-url" data-url="${url}">${tHtml(photo.status === 'confirmed' ? 'photoAttached' : 'photoUnknown')}</a>`;
    }
    case 'oversize': return tHtml('photoOversize');
    case 'failed': return html`<span class="danger-text">${tHtml('photoFailed')}</span>`;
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
const unavailable = new WeakSet();

export function setPhotoImageAvailable(entry, available) {
  if (available) { unavailable.delete(entry); return; }
  if (!state.history.includes(entry)) return;
  unavailable.add(entry);
  for (const host of photoHosts(state.id, entry.rideId)) {
    host.querySelector('[data-act=garmin-photo]')?.remove();
  }
}

function show(riderId, rideId, photo) {
  for (const host of photoHosts(riderId, rideId)) {
    pending.delete(host);
    const focused = host.contains(document.activeElement);
    mount(host, content(photo));
    if (focused) (host.querySelector('button, a') || host).focus({ preventScroll: true });
  }
}

export function refreshPhoto(entry) { return refreshPhotos([entry]); }

export async function refreshPhotos(entries) {
  const riderId = state.id;
  const rideIds = entries.filter(h => h.rideId && h.garmin?.verification?.status === 'verified').map(h => h.rideId);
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
    const result = sending.has(key(riderId, id)) ? { status: 'sending' } : results[id];
    if (result?.status === 'ready' && unavailable.has(entries.find(h => h.rideId === id))) continue;
    show(riderId, id, result);
  }
}

export async function attachPhoto(el) {
  const { rider: riderId, photo: rideId } = el.closest('[data-photo]').dataset;
  const job = key(riderId, rideId);
  if (state.id !== riderId || sending.has(job)) return;
  sending.add(job);
  show(riderId, rideId, { status: 'sending' });
  const result = await invoke('attach_garmin_photo', { riderId, rideId }).catch(() => ({ status: 'failed' }));
  sending.delete(job);
  show(riderId, rideId, result);
}
