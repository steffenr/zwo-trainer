# zwoTrainer Deep Review and Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the deep review that a first pass only started, then land the resulting fixes and Rust optimizations in small, tested commits.

**Architecture:** Phase A is review only: it produces one findings file and changes no code. Phase B is implementation: the confirmed findings from Phase A plus the optimizations already identified in "Findings so far". Every change is test-first and one logical change per commit, as `AGENTS.md` requires.

**Tech Stack:** Rust (Tauri 2, btleplug, serde_json), vanilla ES modules in `ui/`, node `--test`, Playwright scripts in `scripts/shots/`.

**Spec:** This document is the spec. Rules come from `/AGENTS.md`. The Rust review rubric is BeautifulRust (https://github.com/morganlinton/BeautifulRust): `skills/rust-best-practices/SKILL.md` and `skills/rust-review/SKILL.md`. Read both before Task 1.

## Global Constraints

- Work on branch `review/full-app-review`. It already holds `80ad691`, "Read the active rider id without cloning the whole profile". Do not touch `develop`, and do not tag or release.
- No new crates. Keep the single dependency-free JS front end: no bundler, no framework, no `package.json` outside `docs-site/`.
- `cd src-tauri && cargo test` must pass (152 passed, 1 ignored at the start) and `cargo clippy --all-targets` must stay warning-free.
- Rust minimum version is 1.90. Builds must stay warning-free.
- UI changes must work in light and dark, and from 900 px up. The compact view supports 320 × 200.
- Add a test for every bug fix (`AGENTS.md`: "Add one for every bug fix").
- Update the docs in the same change as any behaviour change: `docs-site/`, `AGENTS.md`, `DESIGN.md`.
- Never delete or overwrite user data. Test with a scratch directory, never the real app data folder.
- Do not modify `/Users/steffen/Projects/AGENTS.md` or the sibling projects beside this repo.

## Review Focus

Failure modes that no existing test is known to cover. Each line is pinned by the test named in the owning task.

1. A `state.json` whose `activeProfile` points at a missing profile: `active_id()` must return the first profile's id or an empty string, never panic (Task 2).
2. A very long ride history (thousands of entries) makes every `Store::read` and `Store::update` slow (Task 4 measures this).
3. A malformed remote profile file in the sync folder (right shape, wrong types) must not abort the app through `unwrap()` in `sync::run` (Task 7).
4. Refactoring `Ride.tick`, `workoutRow` or `renderCompact` must not change recordings, ERG targets or compact-view fitting (Task 8).
5. `cargo fmt` over the whole crate must change formatting only, with the tests identical before and after (Task 1).

---

## Findings so far (first-pass review, 2026-12-19)

This is the evidence Phase A starts from. Treat it as verified for the items marked "verified" and as a lead for everything else.

### Tool results

| Check | Result |
|---|---|
| `cargo test` | 152 passed, 1 ignored (`scan_real_library`) |
| `cargo clippy --all-targets` | clean |
| `cargo clippy -- -W clippy::pedantic` | about 300 warnings, mostly noise (breakdown below) |
| `node --test scripts/*.test.mjs` | 150 passed |
| `node --check` on every `ui/js` file | clean |
| `check-i18n`, `check-css`, `check-html` | ok (893 keys in en, de and fr; 25 CSS files) |
| `cargo fmt --check` | **differences in 14 files** (see F1) |

Pedantic breakdown, by lint:
- `needless_pass_by_value`: 48 reported. By file: `lib.rs` about 29, `builder.rs` 2, `state.rs` 1, `plan.rs` 2. The totals may double count because clippy also reports the test target, so re-run before relying on them. Most are Tauri command signatures that must own `State` and `String`.
- Missing backticks in docs: 43.
- Float and integer casts (`u32` to `f64`, `f64` to `u32`, `f64` to `u16`, `usize` to `u8` and so on): about 100. They sit in rendering, FIT encoding and BLE decoding.
- Redundant closure: 12. `map(..).unwrap_or(..)` and `unwrap_or_else`: 15.
- Smaller items: `match` over `()` (8), case-sensitive file extension (3), `format!` in an iterator (2), unnested or-patterns (2), and "possible infinite iteration" (2). Check the last one, it is likely a false positive.

### F1. Formatting drift (verified)

There is no `rustfmt.toml`, and CI does not run `cargo fmt --check`. `cargo fmt --check` reports diffs in 14 files. Diff counts: `ble` 65, `lib` 54, `sync` 41, `shifter` 35, `library` 33, `state` 30, `zwo` 26, `garmin` 25, `fit` 17, `services` 17, `ride_window` 11, `obc` 10, `updater` 4, `battery` 2. The style is wide, with lines over 100 columns, so default rustfmt would rewrap most of the code.

### F2. `active_id()` cloned the whole profile (verified and fixed in `80ad691`)

`Store::active_id` called `active_profile()`, which clones the whole profile (history, plans, tests, favourites). It is used by about 10 commands in `lib.rs`: `save_activity`, the Garmin and service uploads, `ride_file` / `in_activities`, secrets and others. It now reads only the id. There is **no test yet** that pins the fallback behaviour (Task 2).

### F3. Every `Store::read`, `Store::update` and `active_profile` call re-reads and re-parses all of `state.json` (verified by code reading, not measured)

`Store::load()` runs `read_json_object` on each call and `build()` runs `normalize_profile` over every profile. `update()` then rewrites the file with `write_json` (tmp, fsync, rename). The UI calls `save_profile` for every settings change (`saveState()` is used 30 times in `ui/js`) and sends the whole profile each time. The cost grows with ride history. Impact is unmeasured, and the design is deliberate: the file is the single source of truth, which also makes it simple to sync. Task 4 measures before any change.

### F4. Production `unwrap` / `expect` / `panic!` (verified, mostly safe)

The release profile sets `panic = "abort"`, so any panic kills the app, possibly mid-ride. Safe by invariant:
- `state.rs` 171, 182, 296, 307, 358: `Store::build` guarantees `profiles` is an object with at least one entry.
- `Mutex::lock().unwrap()` everywhere: with `panic = "abort"` a mutex is never poisoned.
- `builder.rs` `write!(String, ..).unwrap()` (148 to 196): infallible.
- `zwo.rs:112` `xml[i..].chars().next().unwrap()`: `i` always sits on a char boundary because `&` is ASCII and the else branch advances by `len_utf8()`.
- `garmin.rs:98`, `garmin.rs:110`, `services.rs:62`: HMAC and HTTP client construction with fixed inputs.

To double check in Phase A:
- `sync.rs` 313 to 417: `doc["profiles"].as_object().unwrap()` runs inside `store.update`, so `doc` came from `load()` and is safe. Confirm that `remote` values (parsed from untrusted files in the cloud folder) never reach an `unwrap` unchecked. In particular `r.unwrap()["updatedAt"]` at line 347.
- `garmin.rs:219` `.mime_str("application/octet-stream").unwrap()`: fixed string, safe.
- `updater.rs:59`: read the context.
- `lib.rs:842` `.expect("error while building zwoTrainer")`: acceptable at startup.

### F5. Complexity hot spots (reported by lean-ctx code health)

`ui/js/ride/ride.js`: `tick` (cognitive complexity 38, line ~526) and `renderCompact` (30, line ~875). `ui/js/views/parts.js`: `workoutRow` (34, line ~63). `ride.js` is the largest JS file at 1011 lines.

### F6. What is already good (keep it that way)

- Atomic writes with fsync, corrupt-file quarantine and owner-only secrets.
- Path-traversal guards (`inside_root`, `ride_file`) and an exclusive-rename publication path.
- Clean CSP and a minimal capability set.
- Wide test coverage (152 Rust tests plus 150 node tests), i18n key checks, markup-only-through-`mount()` enforcement.
- BLE reconnect logic with serials and claims, and a full Rust unit-test set for the FIT encoder and sync merge rules.

### Not reviewed yet (Phase A must cover)

- The 13 commits since `develop` for issue #74 (56 files, about +1,000 and −230 lines): `ui/js/views/planner.js`, `ui/js/views/builder.js`, `ui/js/builder/*`, `src-tauri/src/builder.rs`, `plan.rs`, `publish.rs`, and the screenshot scripts.
- `ui/js/ride/ride.js`, `ride/summary.js`, `ride/coach.js`, `compact.js`: correctness of the recording, ERG and compact paths.
- `src-tauri/src/ble.rs` (1310 lines), `shifter.rs`, `obc.rs`, `sync.rs`, `garmin.rs`, `services.rs`: protocol and merge correctness, async blocking.
- Security surface: CSP, `capabilities/default.json`, `open_url` / `open_link` allowlists, the Garmin sign-in window.
- Cross-platform: Windows and Linux `cfg` paths (`keep_awake`, `owner_only`, `ride_window`).
- Documentation drift: `docs-site/` against the current UI.

---

# Phase A: deep review (no code changes)

Output of Phase A is exactly one file, `docs/superpowers/reviews/2026-12-19-deep-review.md`. The tasks in Phase A can run in parallel (one subagent each). Phase B does not start until Task A5 is done and the owner has read the triage.

Finding format (use for every finding, one heading each):

```markdown
### <ID> <one-line summary>
- Severity: must-fix | should-fix | consider
- Location: path:line
- Rule: <BeautifulRust rule id, clippy lint, or project rule from AGENTS.md>
- Evidence: <command output, or the exact input and state that triggers it>
- Fix: <smallest change, and the test that would pin it>
```

Only record a finding you reproduced or can trace line by line. Put anything weaker under "Leads". An empty section means checked and nothing found.

### Task A1: Review the #74 builder and planner work

**Files:**
- Read: `git diff develop...review/full-app-review` (56 files), plus `ui/js/views/planner.js`, `ui/js/views/builder.js`, `ui/js/builder/*.js`, `ui/js/views/plan-preview.js`, `src-tauri/src/builder.rs`, `plan.rs`, `publish.rs`
- Create: `docs/superpowers/reviews/2026-12-19-deep-review.md` (section "A1")

**Interfaces:**
- Produces: findings with IDs `A1-1`, `A1-2` and so on, in the format above.

- [ ] **Step 1: Run the scripted checks for this area and record the results**

Run: `node --test scripts/plan.test.mjs scripts/builder.test.mjs` and `npx -y -p playwright node scripts/shots/planner.mjs`, `builder.mjs`, `builder-chart.mjs`, `builder-reorder.mjs`, `builder-layout.mjs`, `builder-library.mjs`, `plan-ride.mjs`.
Expected: all pass. Any failure becomes a must-fix finding.

- [ ] **Step 2: Check each rule in the "Things that are easy to get wrong" section of `AGENTS.md` that mentions Builder, Planner, Drafts, Sawtooth or Ramps against the code**

Examples to verify: planner drafts keep editable `input` separate from `generated`; `invalidXml` in `model.js` matches `valid_xml_text` in `builder.rs`; `MAX_STEP_SECS` and the repeat limits match `zwo.rs`; Rust writer targets only direct children of My Workouts.

- [ ] **Step 3: Review `builder.rs` publication and rollback paths for data loss**

Look for: a state where the original file is gone and no recovery path is shown, a late external edit being overwritten, and the temporary-file cleanup on error.

- [ ] **Step 4: Write the findings into section "A1" and commit**

```bash
git add docs/superpowers/reviews/2026-12-19-deep-review.md
git commit -m "Record deep review findings for the builder and planner"
```

### Task A2: Review the ride loop, recording and compact view

**Files:**
- Read: `ui/js/ride/ride.js`, `ride/summary.js`, `ride/coach.js`, `ride/end.js`, `ui/js/compact.js`, `src-tauri/src/ride_window.rs`, `src-tauri/src/fit.rs`
- Modify: `docs/superpowers/reviews/2026-12-19-deep-review.md` (section "A2")

**Interfaces:**
- Produces: findings `A2-n`, including a one-paragraph description of what `tick`, `renderCompact` and `workoutRow` do, as input for Task 8.

- [ ] **Step 1: Run `node --test scripts/compact-ride.test.mjs scripts/ftp-tests.test.mjs scripts/ride-end.test.mjs scripts/vshift.test.mjs scripts/sound.test.mjs`**

Expected: all pass.

- [ ] **Step 2: Verify the invariants listed under "Ride loop", "Recording", "Ending a ride" and "Test ride rules" in `AGENTS.md`**

Check that `drive()` is the only sender of trainer targets, that `render()` never queries the DOM directly, that `ending` blocks input, and that `lastSec` fill leaves no gaps.

- [ ] **Step 3: Decide for `tick`, `renderCompact` and `workoutRow` whether splitting is safe**

Record for each the natural seams (named blocks) and the existing test or script that would catch a regression.

- [ ] **Step 4: Write findings into section "A2" and commit**

```bash
git add docs/superpowers/reviews/2026-12-19-deep-review.md
git commit -m "Record deep review findings for the ride loop and compact view"
```

### Task A3: Review Rust protocol, sync and integration modules

**Files:**
- Read: `src-tauri/src/ble.rs`, `shifter.rs`, `obc.rs`, `battery.rs`, `sync.rs`, `garmin.rs`, `services.rs`, `updater.rs`, `lib.rs`, `library.rs`, `state.rs`, `Cargo.toml`
- Modify: `docs/superpowers/reviews/2026-12-19-deep-review.md` (section "A3")

**Interfaces:**
- Produces: findings `A3-n`. Findings about `sync.rs` must say whether malformed remote profile JSON can reach a panic (feeds Task 7).

- [ ] **Step 1: Apply the `rust-review` priority order**

Order: soundness and reachable panics, then error handling (`map_err(|_| ..)` that loses information, `String` errors at module level), then API and ownership (`&String` / `&Vec` parameters, avoidable clones), then idiom. Use `cargo clippy --all-targets -- -W clippy::pedantic` as input and group repeats. The `lib.rs` by-value hits are mostly command signatures: skip those that Tauri requires.

- [ ] **Step 2: Check async hygiene in `ble.rs`**

Look for blocking calls on the async runtime that are not in `spawn_blocking`, locks held across `.await` where it matters, and writes without the 2 s timeout described in `AGENTS.md`.

- [ ] **Step 3: Run `cargo audit` and `cargo tree --duplicates`; record advisories and duplicate crates**

No new crates are to be added as part of this plan. Only record.

- [ ] **Step 4: Write findings into section "A3" and commit**

```bash
git add docs/superpowers/reviews/2026-12-19-deep-review.md
git commit -m "Record deep review findings for Rust modules"
```

### Task A4: Review the security surface, cross-platform paths and docs drift

**Files:**
- Read: `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `ui/js/markdown.js`, `ui/js/html.js`, `scripts/check-html.mjs`, `.github/workflows/*.yml`, `docs-site/**/*.md`
- Modify: `docs/superpowers/reviews/2026-12-19-deep-review.md` (section "A4")

**Interfaces:**
- Produces: findings `A4-n`.

- [ ] **Step 1: Re-verify the security rules in `AGENTS.md`**

Check: CSP unchanged, only `main` has IPC, `open_url` / `open_link` allowlists are https-only, markdown renders escaped text with placeholders before emphasis, and `check-html.mjs` baseline of "1 direct markup write" is still the justified one.

- [ ] **Step 2: Check each `#[cfg(target_os = ..)]` block has a fallback**

Run: `cd src-tauri && rustup target add x86_64-pc-windows-msvc && cargo clippy --target x86_64-pc-windows-msvc` if the toolchain allows it. Otherwise record "not run" and rely on CI.

- [ ] **Step 3: Compare the docs with the UI for the #74 changes**

Specifically `docs-site/guide/*`, `docs-site/development/workout-builder.md`, `plan-builder.md`, and whether `AGENTS.md` lists every new module (for example `plan-preview.js`, `builder/plans.js`).

- [ ] **Step 4: Write findings into section "A4" and commit**

```bash
git add docs/superpowers/reviews/2026-12-19-deep-review.md
git commit -m "Record deep review findings for security, platforms and docs"
```

### Task A5: Triage and Phase B task list

**Files:**
- Modify: `docs/superpowers/reviews/2026-12-19-deep-review.md` (add a "Triage" section at the top)
- Modify: this plan, appending tasks under "Phase B, from the review"

**Interfaces:**
- Consumes: the findings of A1 to A4.
- Produces: one Phase B task per must-fix and per should-fix finding, in the task template of this plan (Files, Interfaces, failing test first, implement, verify, commit). "Consider" findings are listed, not scheduled.

- [ ] **Step 1: Deduplicate and rank findings; mark each with the Phase B task that fixes it**

- [ ] **Step 2: Append Phase B tasks for must-fix and should-fix findings, each with its failing test written out**

- [ ] **Step 3: Stop and ask the owner to review the triage before any Phase B task is started**

---

# Phase B: implementation

Tasks 1 to 4 are known now and independent of Phase A, except Task 1, which should run last among the Rust edits so its mass reformat does not conflict with the others (see Task 1, Step 1).

### Task 2: Pin `active_id()` behaviour with tests

**Files:**
- Modify: `src-tauri/src/state.rs` (tests module near line 560 to 600)

**Interfaces:**
- Consumes: `Store::active_id(&self) -> String`, `Store::switch_profile`, `Store::create_profile`, the existing test helper that builds a `Store` in a temp dir (see tests around `state.rs:565`).
- Produces: nothing new. This task adds tests only.

- [ ] **Step 1: Write the failing tests**

Tests, with the assertions they need:
- `active_id_follows_the_active_profile`: create a store, create a second profile (it becomes active), assert `active_id()` equals the second profile's `["id"]`. Then switch back and assert the first.
- `active_id_falls_back_when_active_profile_is_missing`: write a `state.json` where `activeProfile` is `"p_missing"`; assert `active_id()` is a non-empty id that exists in `profiles` (`Store::build` repairs the pointer to the first profile).
- `active_id_is_empty_when_the_state_file_is_unreadable`: make `state.json` a directory or unreadable the way the existing "unreadable data" test at `state.rs:652` does; assert `active_id()` returns a string that is not an existing profile id and the call does not panic.

- [ ] **Step 2: Run them**

Run: `cd src-tauri && cargo test state::tests::active_id -- --nocapture`
Expected: the first two pass already because the code is correct. If either fails, that is a bug to fix before moving on. Note the result in the commit message.

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/state.rs
git commit -m "Test that the active rider id follows switches and survives damaged state"
```

### Task 3: Lints table and pedantic cleanups that are not command signatures

**Files:**
- Modify: `src-tauri/Cargo.toml`
- Modify: the Rust files that raise the warnings listed in Step 2

**Interfaces:**
- Produces: a `[lints]` table that later tasks must keep warning-free.

- [ ] **Step 1: Add the table**

Add to `src-tauri/Cargo.toml`:

```toml
[lints.clippy]
unwrap_used = "warn"
needless_pass_by_value = "warn"
```

Do not enable `pedantic` as a group.

- [ ] **Step 2: Run `cargo clippy --all-targets` and sort the output**

For `unwrap_used` outside tests: replace with `expect("reason")` where the invariant is real (see F4), or `?` / `ok_or` where it is reachable. Put `#![cfg_attr(test, allow(clippy::unwrap_used))]` at the crate root so tests stay as they are. For `needless_pass_by_value` on Tauri command signatures: add `#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]` once on each such function, or `#![allow]` the lint only in `lib.rs` with the same reason in a comment if there are more than ten. Fix the hits that are not command signatures (`builder.rs`, `state.rs`, `plan.rs` and any helper in `lib.rs`) by taking a reference.

- [ ] **Step 3: Apply the mechanical pedantic fixes that clippy can do safely**

Run: `cargo clippy --fix --allow-dirty --all-targets -- -W clippy::redundant_closure_for_method_calls -W clippy::map_unwrap_or`
Review the diff by hand. Revert any change that touches the casts in `fit.rs`, `render`-like code or BLE decoding.

- [ ] **Step 4: Verify**

Run: `cd src-tauri && cargo test && cargo clippy --all-targets`
Expected: 152 or more passed, no warnings.

- [ ] **Step 5: Commit**

```bash
git add src-tauri
git commit -m "Add a clippy lints table and fix the lints it enables"
```

### Task 4: Measure `Store` cost with a long history, then decide

**Files:**
- Create: `src-tauri/src/state.rs` test `store_calls_stay_fast_with_a_long_history` (ignored by default) or a `benches`-free timing test
- Modify: `docs/superpowers/reviews/2026-12-19-deep-review.md` (record the numbers)

**Interfaces:**
- Consumes: `Store::save_profile`, `Store::active_id`, `Store::read`.
- Produces: measured timings. A cache is added only if the gate in Step 3 is met.

- [ ] **Step 1: Write the timing test, `#[ignore]`d so it stays out of normal runs**

Build a profile with 5,000 history entries of realistic size (the keys listed under `history` in `AGENTS.md`), save it, then time 100 calls each of `active_id()`, `read(|d| d["activeProfile"].clone())` and `save_profile(profile.clone())`. Print the per-call median with `--nocapture`. No assertion on speed.

- [ ] **Step 2: Run it**

Run: `cd src-tauri && cargo test --release store_calls_stay_fast -- --ignored --nocapture`
Record the three medians in the review file.

- [ ] **Step 3: Gate**

If `save_profile` is under 50 ms and the reads are under 10 ms with 5,000 entries: stop, record "no change needed" and move on. If not: write a design note (a cached, mutex-guarded `Value` that is invalidated when the file's mtime or length changes, with write-through on update) in the review file and ask the owner before implementing. Do not implement it unprompted: it touches the sync merge and corrupt-file quarantine paths.

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/state.rs docs/superpowers/reviews/2026-12-19-deep-review.md
git commit -m "Measure Store call cost with a long ride history"
```

### Task 7: Harden `sync::run` against malformed remote files (if A3 confirms a reachable panic)

**Files:**
- Modify: `src-tauri/src/sync.rs` (around lines 313 to 417), test in the same file's tests module

**Interfaces:**
- Consumes: `read_remote(&Path) -> Result<(BTreeMap-like remote, blocked), String>` as it exists in `sync.rs`.

- [ ] **Step 1: Write the failing test `malformed_remote_profile_files_do_not_panic`**

Put in a sync folder, via the existing test helpers in `sync.rs`, a file `p_<hex>.json` containing: `{"format":1,"profile":"not an object"}`, `{"format":1,"deleted":true}` with no `updatedAt`, and `{"format":1,"profile":{"settings":5}}`. Assert `sync::run` returns `Ok` or `Err(String)` without panicking, and that the local profile list is unchanged.

- [ ] **Step 2: Run it and confirm it fails or passes**

Run: `cd src-tauri && cargo test sync::tests::malformed_remote`
If it passes, A3 found no reachable panic: keep the test, skip Step 3 and commit the test alone.

- [ ] **Step 3: Replace the offending `unwrap()` with a `blocked` entry** (the existing mechanism for unreadable remote files), so the id is skipped and reported, never pushed or tombstoned.

- [ ] **Step 4: Verify**

Run: `cd src-tauri && cargo test sync && cargo clippy --all-targets`
Expected: pass, no warnings.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/sync.rs
git commit -m "Skip malformed remote profile files during sync instead of panicking"
```

### Task 8: Split the three complex JS functions (only after A2 marks each safe)

**Files:**
- Modify: `ui/js/ride/ride.js` (`tick`, `renderCompact`), `ui/js/views/parts.js` (`workoutRow`)

**Interfaces:**
- Consumes: the seams recorded in Task A2.
- Produces: private helper methods or functions in the same module. No change to the exported API, to the order of painters in `render()`, or to when `drive()` is called.

- [ ] **Step 1: Capture a baseline**

Run: `node --test scripts/compact-ride.test.mjs` and `npx -y -p playwright node scripts/shots/compact-fit.mjs --lang en --theme dark --scenario <the scenario names the script lists>` (about 10 minutes for everything; run all languages and themes only at the end), and `npx -y -p playwright node scripts/shots/run.mjs --out $SCRATCH/before`. Save the output.

- [ ] **Step 2: Extract one function per commit, no behaviour change**

For each of `tick`, `renderCompact`, `workoutRow`: extract named helpers along the seams from A2 and keep the original function as the thin caller. Each helper keeps `this.q()` / `setText()` use as in `AGENTS.md` ("render() never queries the DOM directly").

- [ ] **Step 3: Verify after each extraction**

Run: `node --check` on the file, `node --test scripts/*.test.mjs`, `node scripts/check-html.mjs`, `node scripts/check-i18n.mjs`, then `scripts/shots/run.mjs --out $SCRATCH/after`.
Expected: every image reports `unchanged` against `before` (the shots are deterministic), tests pass. Any pixel change is a regression: revert that extraction.

- [ ] **Step 4: Run the full `compact-fit.mjs` once at the end**

Expected: no overflow at any size, language, theme or scenario.

- [ ] **Step 5: Commit one extraction at a time**

```bash
git add ui/js/ride/ride.js
git commit -m "Split Ride.tick into named steps"
```

(Repeat the message pattern for `renderCompact` and `workoutRow`.)

### Task 1: Formatting (last Rust edit)

**Files:**
- Create: `src-tauri/rustfmt.toml`
- Modify: every Rust file `cargo fmt` touches; `.github/workflows/ci.yml`; `AGENTS.md` (Commands section)

**Interfaces:**
- Produces: a stable formatting baseline that CI enforces.

- [ ] **Step 1: Pick the config that changes the least**

Try `max_width` of 100 (default), 120 and 140 with `use_small_heuristics = "Max"` on a scratch copy, and count the diff lines with `cargo fmt --check | wc -l`. Pick the lowest. Write it to `src-tauri/rustfmt.toml`. Ask the owner before reformatting if the lowest still touches more than a third of the lines.

- [ ] **Step 2: Reformat in one commit that changes nothing else**

Run: `cd src-tauri && cargo fmt && cargo test && cargo clippy --all-targets`
Expected: the test counts are identical to before (Review Focus item 5).

- [ ] **Step 3: Enforce in CI and document**

Add `cargo fmt --check` to the Linux job in `.github/workflows/ci.yml` before the clippy step, and add the command to the Commands block of `AGENTS.md`.

- [ ] **Step 4: Commit in two commits**

```bash
git add src-tauri
git commit -m "Format the Rust crate with rustfmt"
git add .github/workflows/ci.yml AGENTS.md
git commit -m "Check Rust formatting in CI"
```

---

# Phase B, from the review

Appended by Task A5 from the triage (see `docs/superpowers/reviews/2026-12-19-deep-review.md`). The owner pre-approved continuing while away, so do not wait for a reply; the triage is in the final result for review.

### Task 9: Harden the sync folder's file handling (A3-2, A3-8)

**Files:**
- Modify: `src-tauri/src/sync.rs` (read around line 276, copy around 207-230) and its tests

**Interfaces:**
- Consumes: `read_remote` and `sync_files` in `sync.rs`, and `run`'s blocked / skipped reporting.
- Produces: an 8 MB limit for remote profile files and an atomic FIT copy; copy failures show up in the sync summary.

- [ ] **Step 1: Failing tests**
  - `remote_profile_over_the_size_cap_is_blocked`: a `p_<hex>.json` larger than the cap (write e.g. 9 MB of padding) is reported as blocked / skipped, not parsed.
  - `synced_fit_copy_is_all_or_nothing`: after a copy the destination equals the source and no `.*.tmp` is left behind (simulate a failure, e.g. a read-only destination dir where the platform allows it; otherwise assert the tmp+rename path and skip the failure case with a reason).
- [ ] **Step 2: Implement.** Check `metadata().len()` before `read_to_string` (cap 8 MB) and treat an oversized file like an unreadable one (`blocked`). Copy FIT files through a dot-tmp file, fsync and rename; count `create_dir_all` / copy failures into the returned summary instead of `is_ok()`.
- [ ] **Step 3: Verify.** `cd src-tauri && cargo test sync && cargo clippy --all-targets`
- [ ] **Step 4: Commit.** `git commit -m "Cap remote profiles and copy synced FIT files atomically"`

### Task 10: Count a measured FTP effort only once (A2-5)

**Files:**
- Modify: `ui/js/ride/ride.js` (`go`, `prev`/`next`), `ui/js/tests.js` (`effort`) if the rule lives there
- Modify: `scripts/ftp-tests.test.mjs`

**Interfaces:**
- Consumes: `effort()` and the `measure` tags in `ui/js/tests.js`, `go()` and the 1 Hz sample recording in `ui/js/ride/ride.js`.
- Produces: no API change; one counted effort per tag.

- [ ] **Step 1: Failing test.** Feed `effort()` two tagged blocks for the same tag (e.g. two 10-minute blocks of `20`) and assert the effort is not `done`; today the concatenation reaches `ridden >= 1140`.
- [ ] **Step 2: Implement.** Refuse a jump back into a completed measured block (track entered measure tags on the Ride) or evaluate only the longest contiguous run per tag; keep forward seeks inside a measured block working as `go()` documents.
- [ ] **Step 3: Verify.** `node --test scripts/*.test.mjs`
- [ ] **Step 4: Commit.** `git commit -m "Count a measured FTP effort only once"`

### Task 11: Guard `startRide` against a second start (A2-6)

**Files:**
- Modify: `ui/js/ride/ride.js` (`startRide` / `startTest` around lines 40-58)
- Modify: `scripts/shots/plan-ride.mjs`

**Interfaces:**
- Consumes: `startRide` / `startTest` and `setRide` in `core.js`.
- Produces: no API change; a second start while one is pending or running is ignored.

- [ ] **Step 1: Failing test.** In `scripts/shots/plan-ride.mjs`: set `window.__shots.loadDelay = 100`, fire Start twice in one task (two clicks before the first `load_workout` resolves), discard the ride, then assert that no `trainer_set_power` arrives in the next 500 ms (`window.__shots.calls` records every invoke). Today the first Ride's leaked 250 ms loop keeps sending its target.
- [ ] **Step 2: Implement.** A module-level `starting` flag (set before `await api.workout`, cleared in `finally`) plus `if (ride || starting) return;`.
- [ ] **Step 3: Verify.** The new `plan-ride.mjs` case plus `node --check ui/js/ride/ride.js`.
- [ ] **Step 4: Commit.** `git commit -m "Guard startRide against a second start"`

### Task 12: Restore orphaned recovery files (A1-1)

**Files:**
- Modify: `src-tauri/src/builder.rs` (sweep near the publication code, tests in the same file)

**Interfaces:**
- Consumes: the `.{uuid}.recovery` naming and `recovery_path()` in `builder.rs`, and the library scan (`Cache::walk`).
- Produces: `sweep_recovery(dir)` returning the paths it restored or left in place, called from the scan.

- [ ] **Step 1: Failing test.** In a temp `My Workouts`, create `.{uuid}.recovery` with no target file and assert the sweep restores `<name>.zwo`; with the target present assert nothing is overwritten.
- [ ] **Step 2: Implement.** A `sweep_recovery(dir)` that runs on the library scan (or at app start): parse the original name from the recovery file, restore it when the target is missing, otherwise leave it and report the path (do not delete user bytes).
- [ ] **Step 3: Verify.** `cd src-tauri && cargo test builder && cargo clippy --all-targets`
- [ ] **Step 4: Commit.** `git commit -m "Restore orphaned workout recovery files on scan"`

### Task 13: Never overwrite an export and close the Garmin window (A3-3, A3-4, A3-5)

**Files:**
- Modify: `src-tauri/src/services.rs` (`prepare_manual`), `src-tauri/src/lib.rs` (`same_or_free`, the sign-in window timeout), tests where they exist

**Interfaces:**
- Consumes: `prepare_manual`, `garmin_copy_path` / `same_or_free`, and the sign-in loop in `lib.rs`.
- Produces: unique manual export names, a length-first `same_or_free`, and a sign-in window that always closes.

- [ ] **Step 1: Failing tests.**
  - `manual_prepare` (`services.rs` tests): with `<ride name>.fit` already in the export folder holding other bytes, `prepare_manual` writes a free name (`<ride name>-2.fit`) and the existing file keeps its bytes; today it is overwritten.
  - `same_or_free` (`lib.rs` tests): a same-named file of a different length is not accepted, so the next free name is chosen.
  - Garmin timeout: no automated test (it needs a real window); the timeout branch must close the window, checked by reading the final code.
- [ ] **Step 2: Implement.** Reuse the free-name logic for the manual import (and replace only the extension, not `name.replace(".fit", ".zip")`); compare file lengths first in `same_or_free`; keep the timeout result, close the sign-in window, then return the error.
- [ ] **Step 3: Verify.** `cd src-tauri && cargo test && cargo clippy --all-targets`
- [ ] **Step 4: Commit.** `git commit -m "Never overwrite an export file and close the Garmin window on timeout"`

### Task 14: Report the saved auto-update preference (A3-7)

**Files:**
- Modify: `src-tauri/src/lib.rs` (`update_status`, around 92-95), `src-tauri/src/state.rs` if a helper is added

**Interfaces:**
- Consumes: `Store::app_state()` (the summary) and the root `updates` key; `updPrefs` in `ui/js/updates.js`.
- Produces: `update_status` reports the persisted `updates.auto`.

- [ ] **Step 1: Failing test.** In `state.rs`: `auto_update_preference_is_read_back` - save the root `updates.auto = false` through `Store::update`, then the helper `update_status` uses returns `false`; a store without the key returns `true`.
- [ ] **Step 2: Implement.** Read the root key under the lock (`doc["updates"]["auto"].as_bool()`), default `true`.
- [ ] **Step 3: Verify.** `cd src-tauri && cargo test && cargo clippy --all-targets`
- [ ] **Step 4: Commit.** `git commit -m "Report the saved auto-update preference"`

### Task 15: Block ride input behind the end dialog and cache per-tick DOM lookups (A2-1, A2-3)

**Files:**
- Modify: `ui/js/ride/ride.js`, `ui/js/ride/coach.js`
- Modify: `scripts/shots/plan-ride.mjs`

**Interfaces:**
- Consumes: `Ride.button()`, `modal.open`, `setBar`, `renderSegment`, `renderCompact` and `coach()`.
- Produces: no API change.

- [ ] **Step 1: Baseline and failing checks.**
  - `node --test scripts/compact-ride.test.mjs` and `npx -y -p playwright node scripts/shots/run.mjs ride --out <scratch>` (deterministic shots).
  - Controller behind the dialog (`scripts/shots/plan-ride.mjs`): open the end-of-ride dialog, `window.__shots.emit('button', { button: 'a', device: 'c1' })`, then assert the elapsed clock (`#d-el`) does not advance over the next 500 ms. Today it resumes.
  - Per-tick lookups (same script): count `Element.prototype.querySelector` calls for `.fill`, `.mark`, `.band` and the coach `span` over 1 s of riding and assert 0 after the first paint. Today the bars alone do 48 a second.
- [ ] **Step 2: Implement.** Return early in `Ride.button()` while `modal.open`; cache the `.fill` / `.mark` / `.band` children of each bar and the coach span; track the window size on resize instead of reading `innerWidth` / `innerHeight` per tick; use `setAttr` for the compact state attributes.
- [ ] **Step 3: Verify.** The tests, the shots (`unchanged`), `node scripts/check-html.mjs`.
- [ ] **Step 4: Commit.** `git commit -m "Block ride input behind the end dialog and cache per-tick DOM lookups"`

### Task 16: Show the cadence range and use `pct()` in the FTP note (A1-2, A2-2)

**Files:**
- Modify: `ui/js/builder/editor.js` (`cadenceField`), `ui/js/ride/summary.js` (`ftpCheck`)
- Modify: `scripts/shots/builder.mjs`, `scripts/shots/plan-ride.mjs`

**Interfaces:**
- Consumes: `cadenceField` in `ui/js/builder/editor.js`, `ftpCheck` in `ui/js/ride/summary.js`, `pct()` from `ui/js/i18n/index.js`.
- Produces: no API change.

- [ ] **Step 1: Failing tests.** In `scripts/shots/builder.mjs`: load a workout with `CadenceLow` / `CadenceHigh`, assert the cadence select shows the range, choose **No target**, save, and assert the saved ZWO has neither element. In `scripts/shots/plan-ride.mjs` with the French rider (`checkRide(..., 'light', 'fr')`): the FTP-check note after a test ride matches `/\d+\u202f%/` (U+202F), not a plain space.
- [ ] **Step 2: Implement.** Derive the select's current option from `cadenceLow`/`cadenceHigh` when `cadence` is null, and clear both when "No target" is chosen; import `pct` from i18n in `summary.js` and drop the local shadowing constant.
- [ ] **Step 3: Verify.** `node --test scripts/*.test.mjs && node scripts/check-i18n.mjs`
- [ ] **Step 4: Commit.** `git commit -m "Show an imported cadence range and format the FTP note percentage"`

### Task 17: Docs truth pass and the event-week note (A4-1 to A4-4, docs leads)

**Files:**
- Modify: `docs-site/reference/keyboard.md`, `docs-site/guide/{workout-builder,plans,plan-builder}.md`, `docs-site/development/architecture.md`, `AGENTS.md`, `ui/js/views/planner.js` (`eventNote`)
- Modify: `scripts/shots/planner.mjs` (and `scripts/shots/builder-reorder.mjs` if the ↑/↓ shortcut is added)

**Interfaces:**
- Consumes: `eventNote` in `ui/js/views/planner.js`, the docs pages, and the builder's block reorder action.
- Produces: docs that match the app; a note that says "this week" instead of "0 weeks".

- [ ] **Step 1: Failing checks.** In `scripts/shots/planner.mjs`: with an event date before next Monday, `#pl-event-note` must not contain `0 weeks` (it should say this week); with an event 2 weeks away, the note and the slider show the 4-week minimum. If ↑/↓ reordering is added, a `builder-reorder.mjs` step presses ArrowUp on a selected block and asserts the new order.
- [ ] **Step 2: Implement.**
  - Keyboard: either add ↑/↓ reordering to the selected builder block (`editor.js`) or remove the promise from both pages; prefer adding it with a Playwright step in `builder-reorder.mjs`.
  - `AGENTS.md`: add `planner` to the `css/views/` list.
  - architecture.md: name `core:window:allow-start-dragging` and its reason; add `ctrl-raw` to the event list.
  - `plans.md` / `plan-builder.md`: where the Self-created badge is, "Rider" instead of "You".
  - Event note: use "this week" (or the days) instead of "0 weeks", and say in the guide that an event under 4 weeks away gets the minimum plan, which can end after it.
  - Remove the dead `strava.com` allowlist entry, or document the missing link.
- [ ] **Step 3: Verify.** `node --test scripts/*.test.mjs`, the three `check-*.mjs`, and `cd docs-site && npm ci && npm run build` if dependencies can be installed.
- [ ] **Step 4: Commit.** `git commit -m "Correct the docs and the event-week note"`

# Finish

- [ ] Run the full verification from `AGENTS.md` ("Testing changes"): `cd src-tauri && cargo test && cargo clippy --all-targets`, all `node --test scripts/*.test.mjs`, the three `check-*.mjs` scripts, and `cd docs-site && npm run build` if docs changed.
- [ ] Use superpowers:verification-before-completion, then superpowers:finishing-a-development-branch. Open the pull request against `develop`. Do not merge it and do not release.

## Self-review notes

- Coverage: every item in "Findings so far" has a task (F1 → Task 1, F2 → Task 2, F3 → Task 4, F4 → Tasks 3 and 7, F5 → Task 8). Pedantic noise is covered by Task 3. The unreviewed areas are covered by A1 to A4.
- The Phase B tasks are numbered out of order on purpose: Task 1 runs last so the mass reformat does not conflict with the others.
- Known open question for the owner: whether Task 4 is allowed to lead to a state cache (design change), and which rustfmt width to adopt.
