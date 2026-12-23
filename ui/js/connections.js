// Other platforms and ride files: the connection state of Intervals.icu and COROS (svcCache, reloaded by
// refreshServices(), replaced through setSvcCache()), upload modes, uploads to a connected platform and
// COROS's manual import; FIT export, the Garmin import folder and Garmin Connect uploads with the ride's
// name and description. Used by the history view, the ride summary and Settings → Connections.
//
// Import cycle with app.js (api.saveState). Safe because nothing from app.js is used while this module is
// evaluated, only inside functions that run after boot.
import { photoRequest, takePhotoPermission } from './garmin-choice.js';
import { refreshPhoto, sendPhoto } from './garmin-photo.js';
import { newRideId } from './ride/id.js';
import { invoke } from './ble.js';
import { garminVerification } from './components/list.js';
import { mount } from './html.js';
import { t } from './i18n/index.js';
import { $, ride, state, planById, workoutInfo, toast, announce } from './core.js';
import { api } from './app.js';
import { showWeekDay } from './views/parts.js';

export {
  svcCache, setSvcCache, SVC_LOGO, refreshServices, svcMode, svcRoute, syncMode, uploadToService, manualImport,
  exportFit, garminImport, uploadToGarmin, garminUploading, checkGarminActivity,
};

// ------------------------------------------------------------------ other platforms (Intervals.icu automatic, COROS manual import)
let svcCache = [];
const setSvcCache = (c) => { svcCache = c; };
const SVC_LOGO = { intervals: 'i', coros: 'C' };
/** Reload the connection state of Intervals.icu / COROS for the Connections tab. */
async function refreshServices() { svcCache = await invoke('services_status').catch(() => []); return svcCache; }
/** Upload mode per platform: 'off' | 'manual' | 'auto' (auto only for connected platforms). */
function svcMode(sv) {
  const m = state.settings.services?.[sv.id]?.mode;
  if (sv.connected) return m || 'auto';
  if (sv.manualUrl) return m === 'auto' ? 'manual' : (m || 'off');
  return 'off';
}
/** Can this platform take a ride right now, and how? → 'api' | 'manual' | null */
const svcRoute = (sv) => (sv.connected ? 'api' : sv.manualUrl ? 'manual' : null);
/** Upload mode selector: “Off / manual / auto”. */
function syncMode(svc) {
  return (state.settings[svc] || {}).mode || 'auto';
}

/** Upload one saved ride (FIT) to a connected service and store the result in history[].services. */
async function uploadToService(h, id) {
  const sv = svcCache.find((x) => x.id === id);
  const { name, description } = rideMeta(h);
  try {
    const r = await invoke('service_upload', { id, path: h.fitPath, name, description });
    (h.services ||= {})[id] = { id: r.id ?? null, url: r.url ?? null, at: new Date().toISOString() };
    await api.saveState();
    return r;
  } catch (e) {
    (h.services ||= {})[id] = { error: String(e) };
    await api.saveState();
    throw new Error(`${sv?.name || id}: ${e}`);
  }
}

/** Manual import for services without automatic upload (COROS Training Hub): prepare the file and open the import page. */
async function manualImport(id, path) {
  const sv = svcCache.find((x) => x.id === id);
  try {
    const p = await invoke('service_manual', { id, path });
    toast(t('dragInto', { file: p.split(/[\\/]/).pop(), name: `${sv?.name || id}${sv?.manualZip ? ' (Import Data)' : ''}` }));
  } catch (e) { toast(String(e)); }
}

// ------------------------------------------------------------------ activities & sync
async function exportFit(path) {
  try { const p = await invoke('export_activity', { path }); if (p) toast(t('savedFile', { file: p.split(/[\\/]/).pop() })); }
  catch (e) { toast(t('exportFailed', { e })); }
}

async function garminImport(path) {
  try { const p = await invoke('garmin_import', { path }); toast(t('savedDragGarmin', { file: p.split(/[\\/]/).pop() })); }
  catch (e) { toast(`Garmin: ${e}`); }
}

/** Activity title + description for uploads: the workout's name as shown in zwoTrainer, and
 *  plan · week/day as context. */
function rideMeta(h) {
  const plan = h.plan ? planById(h.plan) : null;
  const info = workoutInfo(h.file);
  const wd = plan && info?.week && showWeekDay(info) ? `W${info.week} D${info.day}` : null;
  return {
    name: h.title || info?.title || t('zwoWorkout'),
    description: [[plan?.name, wd].filter(Boolean).join(' · ') || null, t('riddenWith')].filter(Boolean).join(' — '),
  };
}

/** Ride start (unix seconds) — lets Garmin uploads find the activity while it's processing. */
const rideStart = (h) => Math.round((h.startedAt ? Date.parse(h.startedAt) : Date.parse(h.at) - (h.doneDuration || 0) * 1000) / 1000);

// Uploads outlive the summary. A second request for the same ride shares the first result.
const garminUploads = new Map();
const uploadKey = (h) => `${state.id}/${h.rideId}`;
const garminUploading = (h) => garminUploads.has(uploadKey(h));

async function uploadToGarmin(h, photoPermission) {
  const legacy = !h.rideId;
  if (legacy) h.rideId = newRideId();
  const key = uploadKey(h);
  if (!garminUploads.has(key)) {
    garminUploads.set(key, sendGarminFit(h, legacy, photoPermission).finally(() => garminUploads.delete(key)));
  }
  return garminUploads.get(key);
}

// A sync may replace all history objects while a transfer is running.
function currentRide(riderId, rideId) {
  return state.id === riderId && state.history.find(h => h.rideId === rideId);
}

async function followGarminFit(riderId, rideId, at) {
  if (!await takePhotoPermission(rideId, at)) return;
  const current = currentRide(riderId, rideId)?.garmin;
  if (current?.at === at && current?.verification?.status === 'verified') await sendPhoto(riderId, rideId, true);
}

async function sendGarminFit(h, legacy, photoPermission) {
  const riderId = state.id;
  const { rideId } = h;
  const rememberRequest = photoRequest(rideId, photoPermission);
  try {
    // Rust resolves uploads against saved history, including rides recorded before UUIDs.
    if (legacy && !await api.saveState()) throw Error(t('uploadFailed'));
    const result = await invoke('garmin_upload', { rideId, path: h.fitPath, ...rideMeta(h), start: rideStart(h) });
    h.garmin = { at: new Date().toISOString(), ...result };
    return result;
  } catch (e) {
    if (!h.garmin?.url) h.garmin = { error: String(e) };
    throw e;
  } finally {
    const current = currentRide(riderId, rideId);
    if (current && (current === h || !current.garmin?.url || current.garmin.at === h.garmin.at)) {
      current.garmin = h.garmin;
      const saved = await api.saveState();
      const status = h.garmin.verification?.status;
      if (saved && (status === 'verified' || status === 'pending')) {
        rememberRequest(h.garmin.at);
        if (status === 'verified') followGarminFit(riderId, rideId, h.garmin.at);
      }
      if (state.id === riderId) refreshPhoto(current);
    }
  }
}

async function checkGarminActivity(el, h) {
  if (el.getAttribute('aria-disabled') === 'true') return;
  el.setAttribute('aria-disabled', 'true');
  el.textContent = t('garminChecking');
  const riderId = state.id, { rideId } = h, { at } = h.garmin;
  let verification;
  try {
    verification = await invoke('garmin_check_activity', { rideId });
  } catch {
    verification = { status: 'unresolved' };
  }
  h = currentRide(riderId, rideId);
  if (!h?.garmin || h.garmin.at !== at) return;
  h.garmin.verification = verification;
  if (await api.saveState() && verification.status === 'verified' && state.id === riderId) {
    followGarminFit(riderId, rideId, at);
  }
  const i = state.history.indexOf(h);
  if (i < 0 || (ride && !ride.ending)) return;
  refreshPhoto(h);
  // The summary may have closed or the rider may have reopened History during the check.
  const host = ride ? el.closest('dialog[open] [data-garmin-verification]') : $(`#h-list [data-garmin-verification="${i}"]`);
  if (!host) return;
  const focused = host.contains(document.activeElement);
  mount(host, garminVerification(h, ride ? undefined : i));
  if (focused) (host.querySelector('button') || host.closest('.sl-row, .hrow')?.querySelector('#garmin-state a, [data-garmin-action] a'))?.focus({ preventScroll: true });
  if (!ride || !host.childElementCount) announce(host.textContent.trim() || t('garminVerified'));
}
