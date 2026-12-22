// Both entry points keep the originating controls mounted while the rider looks at the PNG.
// actions.js imports the history view, which imports this preview. Bind only after boot.
import { garminPhoto } from './list.js';
import { setPhotoImageAvailable, refreshPhoto } from '../garmin-photo.js';
import { invoke } from '../ble.js';
import { $, state, modal, openModal, onDialogEnd, closeModal } from '../core.js';
import { bindActions } from '../actions.js';
import { dialogHead } from './dialog.js';
import { html, mount, tHtml, tText } from '../html.js';

const saveButton = (style) => html`<button class="btn ${style}" data-act="image-save">${tHtml('savePng')}</button>`;
const status = () => html`<div class="image-status small" role="status"></div>`;

export async function exportImage(button, entry) {
  if (button.hasAttribute('aria-disabled')) return;
  const panel = button.closest('.summary-image, .image-panel');
  const message = $('.image-status', panel);
  const img = $('img', panel);
  const cached = img.dataset.missing ? img.src.split(',')[1] : null;
  message.replaceChildren();
  button.setAttribute('aria-disabled', 'true');
  try {
    const result = await invoke('export_activity_image', { riderId: state.id, rideId: entry.rideId, cached });
    if (result === 'unavailable') {
      img.dataset.missing = 'true';
      setPhotoImageAvailable(entry, false);
      mount(message, html`<span class="danger-text">${tHtml('imageUnavailable')} ${tHtml('pngRetry')}</span>`);
    }
    if (result === 'extension') mount(message, html`<span class="danger-text">${tHtml('pngExtension')}</span>`);
    if (result === 'exists') mount(message, html`<span class="danger-text">${tHtml('pngExists')}</span>`);
    if (result === 'saved') mount(message, tHtml('pngSaved'));
  } catch {
    mount(message, html`<span class="danger-text">${tHtml('pngSaveFailed')}</span>`);
  } finally {
    button.removeAttribute('aria-disabled');
  }
}

export function thumbnail(row, img) {
  mount(row, html`<button class="image-thumb" data-act="image-preview" title="${tText('plPreview')}"></button>
    <div><b>${tHtml('workoutImage')}</b>
      <div class="image-actions"><button class="btn ghost sm" data-act="image-preview">${tHtml('plPreview')}</button>${saveButton('ghost sm')}</div>
      ${status()}
    </div>`);
  $('.image-thumb', row).append(img);
}

function panelMarkup(entry) {
  return html`<div class="image-panel">${dialogHead(tHtml('workoutImage'))}
    <div class="image-preview"></div>
    ${garminPhoto(entry)}
    ${status()}
    <div class="modal-actions"><button class="btn ghost" data-act="close">${tHtml('back')}</button>${saveButton('primary')}</div></div>`;
}

function preview(panel, img, entry, back) {
  $('.image-preview', panel).append(img);
  refreshPhoto(entry);
  bindActions(panel, { close: back, 'image-save': el => exportImage(el, entry) });
  $('.modal-actions button', panel).focus();
}

export function previewHistory(img, opener, entry, unavailable) {
  openModal(panelMarkup(entry));
  const panel = $('.image-panel', modal);
  onDialogEnd(() => {
    panel.remove();
    if (!modal.open && opener.isConnected) {
      if (img.dataset.missing) unavailable(opener, true);
      else opener.focus({ preventScroll: true });
    }
  });
  preview(panel, img, entry, closeModal);
}

// openModal() ends the previous dialog. Switch panels inside the sticky summary instead.
export function summaryPreview(summary, entry) {
  let panel, opener, scroll;
  const back = () => {
    if (!panel) return;
    if ($('.image-preview img', panel).dataset.missing) $('.image-thumb img', summary).dataset.missing = 'true';
    panel.remove();
    panel = null;
    summary.hidden = false;
    modal.classList.add('small');
    modal.setAttribute('aria-labelledby', $('h2', summary).id);
    modal.scrollTop = scroll;
    opener.focus({ preventScroll: true });
  };
  // Chromium can send a non-cancellable cancel after repeated Esc presses. Handle the key first.
  const key = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    back();
  };
  modal.addEventListener('keydown', key);
  modal.addEventListener('cancel', back);
  onDialogEnd(() => {
    panel?.remove();
    modal.removeEventListener('keydown', key);
    modal.removeEventListener('cancel', back);
  });
  return (el) => {
    opener = el;
    scroll = modal.scrollTop;
    summary.hidden = true;
    modal.classList.remove('small');
    panel = mount(document.createElement('div'), panelMarkup(entry));
    summary.after(panel);
    $('h2', panel).id = 'image-title';
    modal.setAttribute('aria-labelledby', 'image-title');
    preview(panel, $('.image-thumb img', summary).cloneNode(), entry, back);
    modal.scrollTop = 0;
  };
}
