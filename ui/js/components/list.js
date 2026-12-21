// Shared status markup for the history list and ride summary.
import { html, tHtml } from '../html.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const positiveId = (id) => Number.isSafeInteger(id) && id > 0;

/** Keep the FIT link intact, even when a later check resolves a different activity. */
export function garminVerification(h, i) {
  const { status, association } = h.garmin?.verification || {};
  if (!status) return null;
  if (status === 'verified' && association?.rideId === h.rideId && typeof h.rideId === 'string' && uuid.test(h.rideId)
      && positiveId(association.accountId) && positiveId(association.activityId) && ['direct', 'exact'].includes(association.basis)) {
    const url = `https://connect.garmin.com/modern/activity/${association.activityId}`;
    return html`<a href="#" class="link small" data-act="open-url" data-url="${url}">${tHtml('garminVerified')}</a>`;
  }
  return html`<span class="garmin-check small muted">${tHtml(status === 'pending' ? 'garminPending' : 'garminUnresolved')}
    <button class="link" data-act="garmin-check" data-i="${i}">${tHtml('garminCheck')}</button></span>`;
}
