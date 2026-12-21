// Both entry points keep the originating controls mounted while the rider looks at the PNG.
import { $, modal, openModal, onDialogEnd, closeModal } from '../core.js';
import { bindActions } from '../actions.js';
import { dialogHead } from './dialog.js';
import { html, mount, tHtml, tText } from '../html.js';

export function thumbnail(row, img) {
  mount(row, html`<button class="image-thumb" data-act="image-preview" title="${tText('plPreview')}"></button>
    <div><b>${tHtml('workoutImage')}</b>
      <div class="image-actions"><button class="btn ghost sm" data-act="image-preview">${tHtml('plPreview')}</button></div>
    </div>`);
  $('.image-thumb', row).append(img);
}

function panelMarkup() {
  return html`<div class="image-panel">${dialogHead(tHtml('workoutImage'))}
    <div class="image-preview"></div>
    <div class="modal-actions"><button class="btn ghost" data-act="close">${tHtml('back')}</button></div></div>`;
}

function preview(panel, img, back) {
  $('.image-preview', panel).append(img);
  bindActions(panel, { close: back });
  $('.modal-actions button', panel).focus();
}

export function previewHistory(img, opener) {
  openModal(panelMarkup());
  onDialogEnd(() => {
    img.remove();
    if (!modal.open && opener.isConnected) opener.focus({ preventScroll: true });
  });
  preview($('.image-panel', modal), img, closeModal);
}

// openModal() ends the previous dialog. Switch panels inside the sticky summary instead.
export function summaryPreview(summary) {
  let panel, opener, scroll;
  const back = () => {
    if (!panel) return;
    panel.remove();
    panel = null;
    summary.hidden = false;
    modal.classList.add('small');
    modal.setAttribute('aria-labelledby', $('h2', summary).id);
    modal.scrollTop = scroll;
    opener.focus({ preventScroll: true });
  };
  modal.addEventListener('cancel', back);
  onDialogEnd(() => modal.removeEventListener('cancel', back));
  return (el) => {
    opener = el;
    scroll = modal.scrollTop;
    summary.hidden = true;
    modal.classList.remove('small');
    panel = mount(document.createElement('div'), panelMarkup());
    summary.after(panel);
    $('h2', panel).id = 'image-title';
    modal.setAttribute('aria-labelledby', 'image-title');
    preview(panel, $('.image-thumb img', summary).cloneNode(), back);
    modal.scrollTop = 0;
  };
}
