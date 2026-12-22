# Contributing

**Scope** — Preparing changes, commits and pull requests.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Testing](../../docs-site/development/testing.md) · [Release process](../../docs-site/development/releasing.md)

## Rules and decisions

- Inspect `git status` and the relevant diff first. Preserve unrelated work. Keep generated output, personal data, credentials and local settings out of commits.
- Enable the [repository hooks](../../.githooks/) once per clone with `git config core.hooksPath .githooks`. Keep them enabled, fix rejected changes at the source and never pass `--no-verify`.
- Prefer existing dependencies and the standard library. Justify new Rust crates against binary size. Gate OS-specific code with `cfg` and provide fallbacks for other targets.
- When authorized to commit, split features into logical changes a reviewer can evaluate independently. Keep tests with the behaviour they prove or immediately after it. Separate unrelated formatting. Documentation spanning several commits may have its own commit.
- Stage explicit paths with `git add <paths>`; never `git add -A` or `git commit -a`. Inspect `git diff --staged` before each commit. When using a commit-splitting tool, show subjects and paths for approval before committing. Obtain separate authorization to push or rewrite history.

### Commit subjects

Use `type(scope): imperative summary`, for example `fix(ride): release ERG on discard`. Aim for 72 characters with a hard limit of 100. Use `feat`, `fix`, `docs`, `test`, `i18n`, `chore`, `refactor`, `perf`, `style`, `build` or `ci`. Explain the reason, rider impact and relevant issue or migration in the body.

## Pitfalls

Broad staging can include unrelated changes, `src-tauri/target/`, `src-tauri/gen/` or live rider files. The [pre-commit hook](../../.githooks/pre-commit) only catches known patterns. The [subject hook](../../.githooks/commit-msg) rejects placeholders such as `wip` and `fix review`.

For workflow changes use major tags for GitHub's own actions. Pin third-party actions to a commit SHA with the version in a comment. Keep the Tauri CLI version pinned in the build workflow because it runs alongside signing secrets.

When adding a knowledge page, link it from the entry point or a reachable topic. Include scope, related guidance, rules with reasons, pitfalls and verification where relevant. Use relative links to the implementation and tests. A backlink alone leaves the new page unreachable.

## Verification

Run focused checks during development. Before pushing, run the [full checks](../../docs-site/development/testing.md) at HEAD and report results and gaps in the PR. Keep builds warning-free. Platform-sensitive Rust changes require successful [CI](../../.github/workflows/ci.yml) on Linux, macOS and Windows before merge.
