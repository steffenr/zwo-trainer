// Markup for css/components/forms.css: pill choices and info toggletips.
import { html, tText } from '../html.js';
import { IC } from './icons.js';

let seq = 0;
/**
 * Info toggletip for a field whose meaning isn't obvious: a small ⓘ button (data-act="info", handled by
 * VIEW_ACTIONS) and its explanation, hidden until the button is pressed. The text opens in the flow below
 * the field's label, so it pushes the content down and never covers anything. `name`: the field's label
 * (plain text), `text`: the explanation (escaped unless a fragment). Put `button` next to the label and
 * `panel` right after it.
 */
export function info(name, text) {
  const id = `info-${++seq}`;
  const label = tText('infoAbout', { name });
  return {
    button: html`<button type="button" class="info-btn" data-act="info" aria-expanded="false" aria-controls="${id}"
      aria-label="${label}" title="${label}">${IC.info}</button>`,
    panel: html`<p class="info-text" id="${id}" hidden>${text}</p>`,
  };
}

/** The `info()` of a field from translation keys: its label key and its explanation key. */
export const infoFor = (labelKey, textKey) => info(tText(labelKey), tText(textKey));

/**
 * Native radios as a wrapping row of pills, in a fieldset whose legend names the group: one Tab stop,
 * arrow keys move, the form reads the value as usual. items: [[value, label]] (label escaped unless a
 * fragment). `hidden` hides the whole group; `cls` adds classes to the fieldset; `tip`: an `info()`.
 */
export const pills = (name, legend, items, selected, { hidden = false, cls = '', tip = null } = {}) =>
  html`<fieldset class="pills ${cls}" ${hidden && 'hidden'}><legend>${legend}${tip?.button}</legend>${tip?.panel}<div class="pill-row">${items.map(([v, text]) =>
    html`<label><input type="radio" name="${name}" value="${v}" ${v === selected && 'checked'}>${text}</label>`)}</div></fieldset>`;
