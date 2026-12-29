# Testing and checks

Run focused checks while editing. Before pushing, run the Rust and Node suites, static checks and docs build at HEAD. CI repeats these checks on Linux and the Rust tests on macOS and Windows. Run the relevant browser scenarios separately for UI changes.

## Rust

```bash
cd src-tauri
cargo test --locked                           # includes the MCP server (default feature) and tests/mcp.rs
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo clippy --locked --all-targets --all-features -- -D warnings
cargo audit                                   # dependency advisories (cargo install cargo-audit)
ZWO_TEST_DIR=~/Downloads/zwo cargo test scan_real_library -- --nocapture   # parse a real library
```

Every parser, encoder, protocol decoder and merge rule has unit tests next to the code (`#[cfg(test)] mod tests`). Every bug fix adds one. The FIT encoder is validated against `fitdecode`.

Type-check Windows from macOS or Linux: `rustup target add x86_64-pc-windows-msvc && cargo clippy --target x86_64-pc-windows-msvc` (`ring` needs MSVC headers; the CI job is the easy way).

## Node unit tests

Plain `node --test`, no dependencies:

```bash
node --test scripts/*.test.mjs
```

| Test | Covers |
|---|---|
| `ftp-tests.test.mjs` | protocols; results only from tagged, ≥ 95 % ridden efforts; efforts without power; CP, W′, VO2max |
| `ride-end.test.mjs` | choices of the end-of-ride dialog (skip for plan entries, planned tests included) |
| `ride-recording.test.mjs` | sample timing and delayed ticks |
| `zone-bands.test.mjs` | one fill per zone a segment passes through; ramp slopes in mini profiles |
| `vshift.test.mjs` | gear table, virtual speed, flat-road power |
| `compact-ride.test.mjs` | compact/full transitions, layout choice, graph geometry, fit sizing |
| `plan.test.mjs` · `builder.test.mjs` | plan lengths, goals, load, tests, swaps; generator, grouping, metrics, import |
| `html.test.mjs` · `markdown.test.mjs` | escaping, `raw`, `mount`; safe Markdown and links |
| `i18n.test.mjs` | plurals (French 0 is singular), placeholders, fallback |
| `battery.test.mjs` · `avatar.test.mjs` · `sound.test.mjs` | device badges, avatar contrast and countdown timing |
| `workout-row.test.mjs` · `history-page.test.mjs` | workout rows and history pagination |
| `cargo-manifest.test.mjs` | `cargo tauri dev` starts the app, not the MCP server |
| `updates.test.mjs` | update card and download version when checks and clicks overlap |
| `updater-manifest.test.mjs` · `check-knowledge.test.mjs` | release signatures and knowledge navigation |

## Static checks

```bash
node --check ui/js/app.js          # syntax of an edited module
node scripts/check-i18n.mjs        # de/fr have exactly en's keys, plural shapes, placeholders; French spacing
node scripts/check-css.mjs         # layer order, every file imported once, braces, & nesting
node scripts/check-html.mjs        # no innerHTML outside mount()
node scripts/check-knowledge.mjs   # relative links, heading anchors and reachable knowledge pages
```

The knowledge check starts at `AGENTS.md` and follows links between Markdown files under `docs/knowledge/`. Use inline relative links and simple `#` headings. The check reports missing or outside targets (including headings in linked handbooks), malformed URL encoding and unreachable pages. It skips external URLs and leaves the published site's own links to VitePress.

## Browser tests

The `scripts/shots/` mock (a `window.__TAURI__` stub with a sample rider and library) drives the real UI in headless Chromium through Playwright, which comes via `npx`, not as a repo dependency:

```bash
npx -y playwright install chromium                          # once
npx -y -p playwright node scripts/shots/garmin-auto.mjs     # first use, 899/900 seconds, history and revocation
npx -y -p playwright node scripts/shots/garmin-recovery.mjs # Start next, restart, inspection and photo-only retry
npx -y -p playwright node scripts/shots/garmin-photo.mjs    # manual attachment, status and lost response
npx -y -p playwright node scripts/shots/garmin-activity.mjs # FIT status and activity recheck
npx -y -p playwright node scripts/shots/planner.mjs         # plan creation, recovery, layouts
npx -y -p playwright node scripts/shots/history-image.mjs   # offline preview, export, retry, restart and history paging
npx -y -p playwright node scripts/shots/summary-image.mjs   # completion and phone-size cards (SHOTS_DIR to save previews)
npx -y -p playwright node scripts/shots/rebalance.mjs       # better days for a plan: preview, save, cancel, layouts
npx -y -p playwright node scripts/shots/plan-ride.mjs       # scheduled tests, progress, trainer targets
npx -y -p playwright node scripts/shots/queued-ride.mjs     # queued workout: started, not startable, removed
npx -y -p playwright node scripts/shots/ride-chart.mjs      # finished segments stay dimmed under the pointer
npx -y -p playwright node scripts/shots/builder.mjs         # builder workflow in en/de/fr
npx -y -p playwright node scripts/shots/builder-chart.mjs   # gestures and history
npx -y -p playwright node scripts/shots/builder-reorder.mjs # block ordering and keyboard focus
npx -y -p playwright node scripts/shots/builder-layout.mjs  # layouts and stale suggestions
npx -y -p playwright node scripts/shots/builder-library.mjs # mixed folders, plans and removal
npx -y -p playwright node scripts/shots/compact-fit.mjs     # compact view never overflows (~10 min for all)
npx -y -p playwright node scripts/shots/library-watch.mjs   # outside library changes: redraw, builder, rides
npx -y -p playwright node scripts/shots/settings-mcp.mjs    # AI assistant switches and Copy setup
npx -y -p playwright node scripts/shots/home-ai.mjs         # AI-generated badge and plan filter on Home
```

## By hand

UI changes are checked in the app (`cargo tauri dev`, or the browser mock) in **both themes**, at **1400 px and full screen**. Without hardware use `?sim=1` or *Use simulator*; controller buttons can be exercised from the console through the mock's `button` events.

## The docs

`cd docs-site && npm run build` fails on dead links. CI runs it on every push and pull request. See [Writing these docs](/development/docs).
