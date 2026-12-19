# Writing these docs

These docs are a [VitePress](https://vitepress.dev) site in `docs-site/`, published at [steffenr.github.io/zwo-trainer/docs/](https://steffenr.github.io/zwo-trainer/docs/) next to the website. They are the user documentation: the README keeps only a pitch, the install table and links here.

## Run locally

Needs Node 20 or newer. Node is only for building the docs; the app itself never uses it.

```bash
cd docs-site
npm ci                # once
npm run dev           # http://localhost:5173/zwo-trainer/docs/
npm run build         # fails on dead links
npm run preview       # the website and the built docs together, as GitHub Pages serves them
```

In `npm run dev`, screenshots are served from `../site/img` under the same address they have on GitHub Pages. `npm run preview` serves `site/` at `/zwo-trainer/` and the build at `/zwo-trainer/docs/` (port 4173), without copying anything into `site/`.

## Layout

| Path | Holds |
|---|---|
| `index.md` | the home page (custom layout) |
| `getting-started/` | install, first ride, the workouts folder |
| `guide/` | one page per screen or feature, in the order riders meet them |
| `how-it-works/` | the rules behind the numbers, checked against the code |
| `connections/` | devices, controllers, upload platforms |
| `reference/` | keyboard, ZWO format, data paths |
| `help/` | troubleshooting, FAQ, pitfalls, glossary |
| `development/` | this section |
| `.vitepress/config.mts` | navigation, sidebar, search, the dev image middleware |
| `.vitepress/theme/` | the zwoTrainer look (`custom.css`) and the components below |

A new page needs a sidebar entry in `config.mts`.

## Look

The docs share the app's and the website's design (see [DESIGN.md](https://github.com/steffenr/zwo-trainer/blob/develop/DESIGN.md)): pure white and pure black, one cyan accent (`#007690` light, `#1cc4e6` dark), Archivo and JetBrains Mono from `site/fonts/`, and the five zone colours used **only** for zones. Don't add other colours.

## Components

| Markup | Renders |
|---|---|
| `<Shot name="ride" alt="…" />` | the screenshot pair `site/img/ride-{dark,light}.webp` in a window frame; the page shows the one matching its theme. `card` for dialogs (narrower, no title bar), `wide` for wide cards, `caption="…"` below. |
| `<Z n="4" />` | a zone tag in the zone's colour; `n="free"` for free ride |
| `<Zones />` | the logo's stepped zone blocks |
| `<kbd>Space</kbd>` | a key |
| `::: tip` / `info` / `warning` / `danger` | callouts |
| ` ```mermaid ` | a diagram, drawn in the docs' colours in both themes |

Screenshots are never copied into `docs-site/`; they come from the scripted set. A missing view means a new shot in `scripts/shots/shots.mjs` (see [Screenshots](/development/screenshots)).

## Writing

- **Start with what the reader wants.** A short intro, then a **Quick answers** table where people arrive with a symptom or a question.
- **Check facts against the code**, not the README or memory. Numbers (thresholds, intervals, limits) come from the source, and the page names them.
- **Plain words, short sentences.** Name buttons exactly as the app does, in **bold**. Menus as **Settings → Riding**.
- **One place per fact.** Link to the page that explains something instead of repeating it.
- **Both themes.** Look at every changed page in light and dark.

## When the app changes

| Changed | Update |
|---|---|
| A screen, button or setting | the matching `guide/` page and, if it's a setting, `guide/settings.md` |
| A rule or number (ERG, zones, tests, sync, generators) | the matching `how-it-works/` page |
| A device or platform | `connections/` |
| A shortcut | `reference/keyboard.md` |
| ZWO support or limits | `reference/zwo-format.md` |
| A file, path or anything that leaves the computer | `reference/data.md` |
| A new symptom or error message | `help/troubleshooting.md` (and `faq.md` or `pitfalls.md` when it fits) |
| A headline feature | the docs home and `README.md` |

## Publishing

`pages.yml` builds the docs and copies them into `site/docs/` before deploying, as of the latest release tag. Docs for an unreleased feature go live with the release that ships it. CI (`ci.yml`) builds the docs on every push and pull request, so a dead link fails the pull request, and the Release workflow, which runs CI first, never tags a version whose docs do not build.
