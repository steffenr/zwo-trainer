# Testing and checks

Every rule that matters has a test or a check. CI runs them all on Linux, plus the Rust tests on macOS and Windows; run the relevant ones locally before you push.

## Rust

```bash
cd src-tauri && cargo test                    # all unit tests (must pass)
cd src-tauri && cargo clippy --all-targets    # keep warning-free
cd src-tauri && cargo audit                   # dependency advisories (cargo install cargo-audit)
ZWO_TEST_DIR=~/Downloads/zwo cargo test scan_real_library -- --nocapture   # parse a real library
```

Every parser, encoder, protocol decoder and merge rule has unit tests next to the code (`#[cfg(test)] mod tests`). Every bug fix adds one. The FIT encoder is validated against `fitdecode`.

Type-check Windows from macOS or Linux: `rustup target add x86_64-pc-windows-msvc && cargo clippy --target x86_64-pc-windows-msvc` (`ring` needs MSVC headers; the CI job is the easy way).

## UI unit tests

Plain `node --test`, no dependencies:

```bash
node --test scripts/*.test.mjs
```

| Test | Covers |
|---|---|
| `ftp-tests.test.mjs` | protocols; results only from tagged, ≥ 95 % ridden efforts; efforts without power; CP, W′, VO2max |
| `ride-end.test.mjs` | choices of the end-of-ride dialog (skip for plan entries, planned tests included) |
| `zone-bands.test.mjs` | one fill per zone a segment passes through |
| `vshift.test.mjs` | gear table, virtual speed, flat-road power |
| `compact-ride.test.mjs` | compact/full transitions, layout choice, graph geometry, fit sizing |
| `plan.test.mjs` · `builder.test.mjs` | plan lengths, goals, load, tests, swaps; generator, grouping, metrics, import |
| `html.test.mjs` · `markdown.test.mjs` | escaping, `raw`, `mount`; safe Markdown and links |
| `i18n.test.mjs` | plurals (French 0 is singular), placeholders, fallback |
| `battery.test.mjs` · `avatar.test.mjs` · `sound.test.mjs` · `updater-manifest.test.mjs` | the rest |

## Static checks

```bash
node --check ui/js/app.js          # syntax of an edited module
node scripts/check-i18n.mjs        # de/fr have exactly en's keys, plural shapes, placeholders; French spacing
node scripts/check-css.mjs         # layer order, every file imported once, braces, & nesting
node scripts/check-html.mjs        # no innerHTML outside mount()
```

## Browser tests

The `scripts/shots/` mock (a `window.__TAURI__` stub with a sample rider and library) drives the real UI in headless Chromium through Playwright, which comes via `npx`, not as a repo dependency:

```bash
npx -y playwright install chromium                          # once
npx -y -p playwright node scripts/shots/planner.mjs         # plan creation, recovery, layouts
npx -y -p playwright node scripts/shots/builder.mjs         # builder workflow in en/de/fr
npx -y -p playwright node scripts/shots/compact-fit.mjs     # compact view never overflows (~10 min for all)
```

The full list is in [AGENTS.md → Commands](https://github.com/steffenr/zwo-trainer/blob/develop/AGENTS.md#commands).

## By hand

UI changes are checked in the app (`cargo tauri dev`, or the browser mock) in **both themes**, at **1400 px and full screen**. Without hardware use `?sim=1` or *Use simulator*; controller buttons can be exercised from the console through the mock's `button` events.

## The docs

`cd docs-site && npm run build` fails on dead links. CI runs it on every push and pull request. See [Writing these docs](/development/docs).
