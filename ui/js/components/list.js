// Shared status markup for the history list and ride summary.
import { state } from '../core.js';
import { html, tHtml, tText } from '../html.js';
import { IC } from './icons.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const positiveId = (id) => Number.isSafeInteger(id) && id > 0;

/** Keep the FIT link intact, even when a later check resolves a different activity. */
export function garminVerification(h, i) {
  const { status, association } = h.garmin?.verification || {};
  if (!status) return null;
  if (status === 'verified' && association?.rideId === h.rideId && typeof h.rideId === 'string' && uuid.test(h.rideId)
      && positiveId(association.accountId) && positiveId(association.activityId) && ['direct', 'exact'].includes(association.basis)) {
    return null;
  }
  return html`<span class="garmin-check small muted">${tHtml(status === 'pending' ? 'garminPending' : 'garminUnresolved')}
    <button class="link" data-act="garmin-check" data-i="${i}">${tHtml('garminCheck')}</button></span>`;
}

export function garminPhoto(entry) {
  return entry.rideId && html`<span class="garmin-photo small" tabindex="-1" data-photo="${entry.rideId}" data-rider="${state.id}" role="status"></span>`;
}

export function photoContent(photo, missing, compact) {
  switch (photo?.status) {
    case 'ready': {
      if (missing) return null;
      if (!compact) return html`<button class="link small" data-act="garmin-photo">${tHtml('photoAttach')}</button>`;
      const label = tText('photoAttach');
      return html`<button class="link photo-icon" data-act="garmin-photo" title="${label}" aria-label="${label}">${IC.image}${IC.x}</button>`;
    }
    case 'checking': return html`<span class="spinner"></span> ${tHtml('photoChecking')}`;
    case 'sending': return html`<span class="spinner"></span> ${tHtml('photoSending')}`;
    case 'confirmed':
    case 'unknown': {
      const url = `https://connect.garmin.com/modern/activity/${photo.activityId}`;
      if (compact && photo.status === 'confirmed') {
        const label = tText('photoAttached');
        return html`<a href="#" class="link photo-icon" data-act="open-url" data-url="${url}" title="${label}" aria-label="${label}">${IC.image}${IC.check}</a>`;
      }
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
