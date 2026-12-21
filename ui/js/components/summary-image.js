// The original full-size PNG. Closing never reruns ride completion or rebuilds history.
import { modal, openModal, onDialogEnd } from '../core.js';
import { html, tHtml } from '../html.js';
import { dialogHead } from './dialog.js';
import { bindActions } from '../actions.js';

export function previewImage(img, opener) {
  openModal(html`${dialogHead(tHtml('workoutImage'))}
    <div class="image-preview"></div>
    <div class="modal-actions"><button class="btn ghost" data-act="close">${tHtml('back')}</button></div>`);
  onDialogEnd(() => {
    img.remove();
    if (!modal.open && opener.isConnected) opener.focus({ preventScroll: true });
  });
  modal.querySelector('.image-preview').append(img);
  bindActions(modal, {});
}
