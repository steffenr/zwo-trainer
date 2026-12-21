// The checked default is independent of permission. Publish an explicit decision
// to the running app only after the profile write succeeds.
import { api } from './app.js';
import { state } from './core.js';
import { html, tHtml } from './html.js';

export const imageEnabled = () => state.settings.garmin?.autoImage !== false;
export const choicePending = () => imageEnabled() && state.settings.garmin?.imageNoticeSeen !== true;
export const imageApproved = () => imageEnabled() && !choicePending() && state.settings.garmin?.mode !== 'off';

export function imageNotice() {
  return html`<div class="photo-choice" role="group" aria-labelledby="photo-notice">
    <p class="small" id="photo-notice">${tHtml('photoNotice')}</p>
    <button class="btn ghost sm" data-act="photo-disable">${tHtml('photoDisable')}</button>
    <button class="btn primary sm" data-act="photo-keep">${tHtml('photoKeep')}</button>
  </div>`;
}

// Cancelling a pending follow-up is permanent for that FIT, even if the
// rider reconnects or turns the checkbox back on before encoding finishes.
let generation = 0;
const waiting = new Map();
export function cancelAutomaticPhotos() { generation++; waiting.clear(); }

// Retain only the decision for this upload while Garmin processes it. Nothing
// is queued on disk. A sync or restart cannot create or consume permission.
export function photoRequest(rideId, permission) {
  waiting.delete(rideId);
  const request = generation;
  const riderId = state.id;
  const choice = imageApproved() && state.settings.garmin?.imageChoiceAt;
  return at => {
    if (request !== generation || riderId !== state.id) return;
    waiting.set(rideId, { at, allowed: async () => await permission && request === generation && riderId === state.id
      && imageApproved() && (choice === false || choice === state.settings.garmin?.imageChoiceAt) });
  };
}

export function takePhotoPermission(rideId, at) {
  const request = waiting.get(rideId);
  waiting.delete(rideId);
  return request && request.at === at && request.allowed();
}

export async function saveImageChoice(autoImage) {
  if (!autoImage) cancelAutomaticPhotos();
  const { settings } = state;
  const imageChoiceAt = Math.max(Date.now(), (Number(settings.garmin?.imageChoiceAt) || 0) + 1);
  const choice = { autoImage, imageNoticeSeen: true, imageChoiceAt };
  const garmin = { ...settings.garmin, ...choice };
  if (!await api.saveState({ ...state, settings: { ...settings, garmin } }) || state.settings !== settings) return false;
  settings.garmin = { ...settings.garmin, ...choice };
  return true;
}
