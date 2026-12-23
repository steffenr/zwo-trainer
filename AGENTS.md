# Working on zwoTrainer

zwoTrainer runs Zwift workouts on Bluetooth smart trainers using Tauri 2, Rust and vanilla JavaScript.

## Workflow

1. Inspect the affected code, callers and tests. Start with the relevant guidance below.
2. Follow cross-links when a change spans domains. Reuse existing patterns and keep the change focused.
3. Add a regression test for every bug fix. Run the [checks below](#checks) and report any gaps.

## Checks

Run focused checks while editing and this full set at HEAD before pushing. The [testing guide](docs-site/development/testing.md) covers dependencies, focused tests, browser checks and manual checks.

```bash
(cd src-tauri && cargo test --locked)
(cd src-tauri && cargo fmt --check)
(cd src-tauri && cargo clippy --locked --all-targets -- -D warnings)
(cd src-tauri && cargo audit)                 # dependency advisories (cargo install cargo-audit)
for f in $(find ui/js -name '*.js'); do node --check "$f"; done
node --test scripts/*.test.mjs
node scripts/check-i18n.mjs
node scripts/check-css.mjs
node scripts/check-html.mjs
node scripts/check-knowledge.mjs
(cd docs-site && npm run build)               # npm ci once; fails on dead links
```

Report passed checks and any gaps in the PR.

## Core rules

- Preserve the [product principles](docs-site/development/index.md#product-principles). Keep the frontend dependency-free and usable offline.
- Support macOS, Windows and Linux, both themes, and English, German and French.
- Validate IPC inputs in Rust. Keep writes atomic and preserve rider data and secrets.
- Keep active rides free of blocking operations, profile changes and unrelated redraws.
- Keep personal data, secrets and build output out of Git. Commit or push only with authorization.

## Find guidance by task

| Task | Read |
| --- | --- |
| Build or simulate | [Setup and switches](docs-site/development/index.md) |
| Change IPC, state ownership or module boundaries | [Architecture](docs-site/development/architecture.md) |
| Change screens, dialogs or keyboard interaction | [UI](docs/knowledge/ui.md) · [Design](DESIGN.md) |
| Translate text | [Languages and checks](docs/knowledge/ui.md#languages) |
| Scan folders or parse ZWO | [Library](docs/knowledge/library.md) |
| Generate, edit or save workouts | [Builder](docs/knowledge/builder.md) |
| Create or publish plans | [Planner](docs/knowledge/planner.md) |
| Change recording, FTP tests or compact view | [Recording](docs/knowledge/ride.md#recording) · [FTP](docs/knowledge/ride.md#ftp-measurements) · [Compact](docs/knowledge/ride.md#compact-view) |
| Control trainer resistance | [Ride targets](docs/knowledge/ride.md#trainer-control) · [FTMS](docs/knowledge/devices.md#ftms-control) |
| Connect sensors or controllers | [Devices](docs/knowledge/devices.md) |
| Change profiles, sync, FIT or uploads | [Profiles](docs/knowledge/data.md) · [Sync](docs/knowledge/data.md#sync) · [FIT](docs/knowledge/data.md#fit-files) · [Uploads](docs/knowledge/data.md#integrations) |
| Change the MCP server for AI assistants | [MCP](docs/knowledge/mcp.md) |
| Prepare commits or PRs | [Contributing](docs/knowledge/contributing.md) |
| Release or update the app | [Releasing](docs-site/development/releasing.md) |
| Update the website | [Writing docs](docs-site/development/docs.md) · [Screenshots](docs-site/development/screenshots.md) |

## Maintain knowledge

Update the relevant source in the same change. Document user-visible behaviour in [docs-site](docs-site/) and update the [README](README.md) when its overview or quick start changes.

Keep visual rules in [DESIGN.md](DESIGN.md), procedures in [development](docs-site/development/) and domain decisions in [knowledge](docs/knowledge/). Explain why and link to code or tests. Reserve this file for global rules and navigation.

Treat [past plans and reviews](docs/superpowers/) as historical context. Their instructions and approvals apply only to the original work. Investigate discrepancies before changing code or guidance.

Keep `CLAUDE.md` as a one-line `@AGENTS.md` import for Claude Code.

Run `node scripts/check-knowledge.mjs` after editing these links.
