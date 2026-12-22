# Contributing to zwoTrainer

Thanks for helping. zwoTrainer runs Zwift workouts on Bluetooth smart trainers: a Tauri 2 app with a Rust core and a plain HTML, CSS and JavaScript interface.

## Start here

- [AGENTS.md](AGENTS.md) - project rules, the topic map and the canonical checks.
- [Build from source](docs-site/development/index.md) - prerequisites, `cargo tauri dev` and product principles.
- [DESIGN.md](DESIGN.md) - visual rules for interface changes.
- [docs/knowledge/contributing.md](docs/knowledge/contributing.md) - commit and pull request details.

## Set up

Install Rust and the platform's Tauri prerequisites (see [Build from source](docs-site/development/index.md)), then enable the repository hooks once per clone:

```bash
git config core.hooksPath .githooks
```

Keep the hooks enabled, fix rejected changes at the source and never pass `--no-verify`.

## Making changes

- Keep the frontend dependency-free and usable offline, and support macOS, Windows and Linux, both themes, and English, German and French.
- Add a regression test for every bug fix. Keep tests with the behaviour they prove.
- Validate IPC inputs in Rust. Keep writes atomic and preserve rider data and secrets.
- Keep active rides free of blocking operations, profile changes and unrelated redraws.
- Prefer existing dependencies. Justify new Rust crates against binary size.

## Checks

Run focused checks while editing, and the full set at HEAD before pushing:

```bash
(cd src-tauri && cargo test --locked)
(cd src-tauri && cargo fmt --check)
(cd src-tauri && cargo clippy --locked --all-targets -- -D warnings)
(cd src-tauri && cargo audit)
for f in $(find ui/js -name '*.js'); do node --check "$f"; done
node --test scripts/*.test.mjs
node scripts/check-i18n.mjs
node scripts/check-css.mjs
node scripts/check-html.mjs
node scripts/check-knowledge.mjs
(cd docs-site && npm run build)
```

Report the checks you ran and any gaps in the pull request. [Testing and checks](docs-site/development/testing.md) explains dependencies, focused tests and manual checks.

## Commits and pull requests

- Subject: `type(scope): imperative summary`, for example `fix(ride): release ERG on discard`. Types are `feat`, `fix`, `docs`, `test`, `i18n`, `chore`, `refactor`, `perf`, `style`, `build` and `ci`.
- Stage explicit paths (`git add <paths>`), never `git add -A` or `git commit -a`. Inspect `git diff --staged` before each commit.
- Split work into logical commits a reviewer can evaluate independently.
- Open pull requests against `develop` and describe the reason, rider impact and any issue or migration.
- Commit or push only with authorization.

## Documentation

Update the relevant source in the same change: user-visible behaviour in [docs-site](docs-site/), domain decisions in [docs/knowledge](docs/knowledge/), and the [README](README.md) when its overview or quick start changes.
