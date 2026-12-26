# Writing these docs

These pages are a [VitePress](https://vitepress.dev) site in `docs-site/`, and they are the whole website at [zwotrainer.cc](https://zwotrainer.cc/): the home page, features, download and the documentation. The README keeps only a short pitch and links here.

## Run locally

Needs Node 20 or newer. Node is only for building the docs; the app itself never uses it.

```bash
cd docs-site
npm ci                # once
npm run dev           # http://localhost:5173/
npm run build         # fails on dead links
npm run preview       # serve the built site (port 4173)
```

Screenshots live in `docs-site/public/img/` (written by the screenshot script, see [Screenshots](/development/screenshots)) and the fonts in `.vitepress/theme/fonts/`. Nothing is loaded from another host.

## Layout

| Path | Holds |
|---|---|
| `index.md`, `features.md`, `download.md` | the home page, the features overview and the download page (custom layout). `index.md`, `de/index.md` and `fr/index.md` are one line each: `<HomePage lang="…" />` |
| `legal-notice.md`, `privacy.md`, `terms.md`, `de/impressum.md`, `de/datenschutz.md`, `de/nutzungsbedingungen.md` | the legal pages; the German ones are binding (see `docs/superpowers/specs/2026-12-23-legal-pages-design.md`) |
| `getting-started/` | install, first ride, the workouts folder |
| `guide/` | one page per screen or feature, in the order riders meet them |
| `how-it-works/` | the rules behind the numbers, checked against the code |
| `connections/` | devices, controllers, upload platforms |
| `reference/` | keyboard, ZWO format, data paths |
| `help/` | troubleshooting, FAQ, pitfalls, glossary |
| `development/` | this section |
| `.vitepress/config.mts` | base path, navigation, sidebar, search |
| `.vitepress/theme/` | the zwoTrainer look (`custom.css`), the home page's own styles (`home.css`, classes `zh-*`) and the components below |

A new page needs a sidebar entry in `config.mts`.

## Look

The site shares the app's design (see [DESIGN.md](https://github.com/steffenr/zwo-trainer/blob/develop/DESIGN.md)): pure white and pure black, one cyan accent (`#007690` light, `#1cc4e6` dark), Archivo and JetBrains Mono from `.vitepress/theme/fonts/`, and the five zone colours used **only** for zones. Don't add other colours.

## Components

| Markup | Renders |
|---|---|
| `<Shot name="ride" alt="…" />` | the screenshot pair `public/img/ride-{dark,light}.webp` in a window frame; the page shows the one matching its theme. `card` for dialogs (narrower, no title bar), `wide` for wide cards, `caption="…"` below. |
| `<Z n="4" />` | a zone tag in the zone's colour; `n="free"` for free ride |
| `<Zones />` | the logo's stepped zone blocks |
| `<HomePage lang="en" />` | the whole home page. Text comes from `.vitepress/theme/home-i18n/{en,de,fr}.json` (same keys everywhere; `` `code` `` and `**bold**` are the only marks); layout and links live once in `components/HomePage.vue`. It contains `<WorkoutHero />`, the animated workout profile: five example workouts (two normal, three hard), each with a simulated heart-rate line that is revealed in step with the playhead (same 24 s loop in `home.css`), one picked at random in the browser on each load, bar height is % of FTP, zones by the app's limits. Nothing is stored for the pick. `<Shot :bar="false" />` drops the title bar |
| `<kbd>Space</kbd>` | a key |
| `::: tip` / `info` / `warning` / `danger` | callouts |
| ` ```mermaid ` | a diagram, drawn in the docs' colours in both themes; click it (or press Enter) to open it full screen with zoom and pan |

Screenshots are scripted, never taken by hand. A missing view means a new shot in `scripts/shots/shots.mjs` (see [Screenshots](/development/screenshots)).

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
| A headline feature | `features.md`, the home page and `README.md` |

## Publishing

`pages.yml` builds this site and uploads it over SSH to the netcup webhosting behind zwotrainer.cc, as of the latest release tag (secrets `NETCUP_SSH_KEY`, `NETCUP_USER`, `NETCUP_KNOWN_HOSTS`; `public/.htaccess` provides HTTPS and the clean URLs). The new version is unpacked beside the live folder and swapped in at the end. The build fills the app version from `src-tauri/Cargo.toml` into the `<version>` placeholders of the download and install pages. What changed on `develop` goes live with the release that ships it. CI (`ci.yml`) builds the site on every push and pull request, so a dead link or a leftover `<version>` placeholder fails the pull request, and the Release workflow, which runs CI first, never tags a version whose site does not build.
