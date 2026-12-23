// Publish checkbox changes only after the profile write succeeds.
// app.js imports these handlers through connections.js. Use api only after boot.
import { api } from './app.js';
import { state } from './core.js';

export const imageEnabled = () => [undefined, true].includes(state.settings.garmin?.autoImage);
export const imageApproved = () => imageEnabled() && state.settings.garmin?.mode !== 'off';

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
  const choice = state.settings.garmin?.imageChoiceAt;
  return at => {
    if (request !== generation || riderId !== state.id) return;
    waiting.set(rideId, { at, allowed: async () => await permission && request === generation && riderId === state.id
      && imageApproved() && choice === state.settings.garmin?.imageChoiceAt });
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
  // Older versions use imageNoticeSeen to distinguish a saved preference from the default during sync.
  const choice = { autoImage, imageNoticeSeen: true, imageChoiceAt };
  const garmin = { ...settings.garmin, ...choice };
  if (!await api.saveState({ ...state, settings: { ...settings, garmin } }) || state.settings !== settings) return false;
  settings.garmin = { ...settings.garmin, ...choice };
  return true;
}
