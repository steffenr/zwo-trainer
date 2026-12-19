// Markup for css/components/forms.css: pill choices.
import { html } from '../html.js';

/**
 * Native radios as a wrapping row of pills, in a fieldset whose legend names the group: one Tab stop,
 * arrow keys move, the form reads the value as usual. items: [[value, label]] (label escaped unless a
 * fragment). `hidden` hides the whole group; `cls` adds classes to the fieldset.
 */
export const pills = (name, legend, items, selected, { hidden = false, cls = '' } = {}) =>
  html`<fieldset class="pills ${cls}" ${hidden && 'hidden'}><legend>${legend}</legend><div class="pill-row">${items.map(([v, text]) =>
    html`<label><input type="radio" name="${name}" value="${v}" ${v === selected && 'checked'}>${text}</label>`)}</div></fieldset>`;
