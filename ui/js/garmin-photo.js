// Shared across history, preview and summary. Rust resolves the activity and owns the job.
import { invoke, listen } from './ble.js';
import { announce, ride, state } from './core.js';
import { t } from './i18n/index.js';
import { mount } from './html.js';
import { photoContent } from './components/list.js';

const sending = new Set();
const pending = new WeakMap();
const key = (rider, id) => rider + '/' + id;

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
  const row = host.closest('#h-list .hrow');
  if (row && photo?.status === 'confirmed') {
    host.replaceChildren();
    if (focused) {
      row.querySelector('[data-garmin-action] a')?.focus({ preventScroll: true });
      announce(t('photoAttached'));
    }
    return;
  }
  const missing = unavailable.has(key(host.dataset.rider, host.dataset.photo));
  mount(host, photoContent(photo, missing, !!host.closest('.summary')));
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

function photoAction(handler) {
  return el => {
    const host = el.closest('[data-photo]');
    if (!host) return;
    const { rider: riderId, photo: rideId } = host.dataset;
    return handler({ riderId, rideId }, host, el);
  };
}

export const photoActions = {
  'garmin-photo': photoAction(({ riderId, rideId }) => sendPhoto(riderId, rideId)),
  'photo-check': photoAction(args => runPhoto('check_garmin_photo', args)),
  'photo-absent': photoAction((_, host, el) => {
    host.querySelector('[data-act=photo-retry]').disabled = !el.checked;
  }),
  'photo-retry': photoAction((args, host, el) => {
    if (el.dataset.review && !host.querySelector('input:checked')) return;
    return runPhoto('retry_garmin_photo', { ...args, review: el.dataset.review || null });
  }),
};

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
    const query = { riderId, rideIds: [rideId] };
    result = (await invoke('activity_photo_status', query).catch(() => ({})))[rideId];
    if (!result) {
      // No status can also mean signed out or another rider. Blame the image only if it is really gone.
      const images = await invoke('activity_images', query).catch(() => null);
      if (images && images[rideId] !== 'ready') result = { status: 'unavailable' };
    }
    if (result?.status === 'ready') result = { status: 'failed', unreserved: true };
    if (result?.status === 'unknown') result.checkFailed = true;
  } finally {
    sending.delete(job);
  }
  if (result?.status === 'unavailable' || result?.unavailable) unavailable.add(job);
  show(riderId, rideId, result);
  return result;
}
