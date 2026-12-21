// Shared first-use notice for Settings and the ride summary.
import { html, tHtml } from '../html.js';

export function imageNotice() {
  return html`<div class="photo-choice" role="group" aria-labelledby="photo-notice">
    <p class="small" id="photo-notice">${tHtml('photoNotice')}</p>
    <button class="btn ghost sm" data-act="photo-disable">${tHtml('photoDisable')}</button>
    <button class="btn sm" data-act="photo-keep">${tHtml('photoKeep')}</button>
  </div>`;
}
