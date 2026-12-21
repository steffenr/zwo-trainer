# User interface

**Scope** — Screens, safe markup, dialogs, keyboard interaction and translations.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Design system](../../DESIGN.md) · [Module ownership](../../docs-site/development/architecture.md#ui-modules) · [Ride shortcuts](ride.md#interaction)

## Rules and decisions

### Markup and actions

Use [html.js](../../ui/js/html.js) to escape interpolated values, including rider and workout names. Build fragments with `html`, insert them with `mount()` and empty elements with `replaceChildren()`. Reserve `raw()` for trusted generated markup, such as our icons. A zero renders as text, so guard optional fragments with a boolean.

Keep single-screen markup in its view and shared screen pieces in [parts.js](../../ui/js/views/parts.js). Delegate `data-act` through [bindActions](../../ui/js/actions.js). Screen and dialog handlers take precedence over shared actions. The ride has its own dispatcher. Keep the full-size top bar consistent across screens. Put new options in Settings or a menu.

### Languages

Add every visible string to [English](../../ui/js/i18n/en.js), [German](../../ui/js/i18n/de.js) and [French](../../ui/js/i18n/fr.js). Match keys, placeholders and plural forms. Use `{ one, other }` with `n` for counts. French zero takes the singular.

- Use `tHtml()` for element content and `tText()` for attributes. Keep plain text for `t()` consumers such as toasts and confirmations. Rust command errors stay short, actionable and in English.
- Use German “du” and French “vous”. In French use U+202F before question marks, exclamation marks, semicolons and colons, inside guillemets and before percent signs. Use `pct()` and `fmtLocale()` from [i18n](../../ui/js/i18n/index.js).
- Follow the rider's language, falling back to system language and then English. Resolve zone and protocol labels at render time so switching language works. Use `PLAT` from [core.js](../../ui/js/core.js) for platform wording. Keep brand and hardware names intact.

Run `node scripts/check-i18n.mjs` and `node --test scripts/i18n.test.mjs`. Check long labels in the affected screens.

### Dialogs and settings

Give every dialog an `h2` for its accessible name. Call `onDialogEnd()` immediately after `openModal()` to handle Escape, backdrop and replacement. Resolve button choices before `closeModal()`. Use `announce()` for transient feedback so the active live region receives it.

[Settings](../../ui/js/views/settings.js) saves valid changes immediately. Validate numeric fields on change, including increasing zone boundaries. Show inline errors with `aria-invalid`. Done and the close button focus invalid fields. Escape and backdrop still dismiss. Redraw dirty views once when the dialog ends.

## Pitfalls

- A delayed close event can belong to an earlier dialog. Direct listeners on the shared modal can resolve the wrong operation.
- Use `popoverOpen()` for focus return, arrow keys and `aria-expanded`. Preserve the shared focus ring and suppress ride shortcuts inside popovers.
- Keep workout action columns sized by the parent grid. Translated labels can double in width. Rows use subgrid and other children span all columns.
- Follow [CSS layers and nesting](../../DESIGN.md#css-structure). Reserve the traffic-light gap for macOS.

## Verification

Run [static checks](../../docs-site/development/testing.md#static-checks), [markup tests](../../scripts/html.test.mjs) and [workout row tests](../../scripts/workout-row.test.mjs) as applicable. Follow the [visual checklist](../../DESIGN.md#checklist-for-ui-changes) and test keyboard focus through open, replace and dismiss.
