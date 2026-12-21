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

function show(riderId, rideId, photo) {
  if (state.id !== riderId || (ride && !ride.ending)) return;
  for (const host of document.querySelectorAll('[data-photo]')) {
    if (host.dataset.rider !== riderId || host.dataset.photo !== rideId || host.closest('dialog:not([open])')) continue;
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
    show(riderId, id, sending.has(key(riderId, id)) ? { status: 'sending' } : results[id]);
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
