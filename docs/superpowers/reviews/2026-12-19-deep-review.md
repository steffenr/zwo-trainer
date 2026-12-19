# Deep review: zwoTrainer

Full-app review of `review/full-app-review` against `develop`. The work is split by area; each area numbers its items (`A1-1`, `A2-1`, …) and later sections are appended by their own review.

Severity: **High** = wrong result, data loss or a security hole in normal use · **Medium** = wrong or unsafe behaviour in a reachable edge case · **Low** = polish, robustness or a papercut. A **lead** is a suspicion that needs a second look, not (yet) a defect.

## A1 Builder and planner (#74)

Reviewed the #74 diff for the builder and planner (`ui/js/views/{planner,builder,plan-preview,parts}.js`, `ui/js/builder/*.js`, `ui/js/components/forms.js`, `ui/js/actions.js`, `src-tauri/src/{builder,publish,state}.rs`), plus `src-tauri/src/plan.rs`, the matching CSS and docs.

Checks, all passing:
- `node --test scripts/plan.test.mjs scripts/builder.test.mjs` → 21 pass, 0 fail; `node --test scripts/*.test.mjs` → 150 pass.
- `node scripts/check-i18n.mjs` (893 keys in en/de/fr), `check-css.mjs`, `check-html.mjs` → ok.
- `cargo test` in `src-tauri` → 152 passed, 1 ignored.
- Playwright workflows `scripts/shots/{planner,builder,builder-chart,builder-reorder,builder-layout,builder-library,plan-ride}.mjs` → all pass.

Rules from AGENTS.md checked against the code and holding:
- **Planner drafts:** editable `input` stays separate from `generated`; a preview, seed, swap count and Undo are replaced together only after `buildPlan` succeeds; the private recipe is saved from `generated`; an older preview without a swap count still asks before being replaced (`ui/js/views/planner.js:378-391`, `:393-435`).
- **Plan setup:** forward jumps validate the form, Preview is disabled while stale; Rest days keep `lastMinutes` and the key excludes it; `reservation` sizes test slots; `weeks`/`hours` are range inputs stored as numbers; `lengthBy`/`eventDate` only derive `weeks` and are excluded from the answer comparison (`ui/js/views/planner.js:25-28`, `:69-77`, `:323-347`).
- **Builder:** only direct children of `My Workouts` are written (`source_path` in `src-tauri/src/builder.rs:250-257`, `local_folder` `:222-248`); the source revision is checked before and after capturing the original; imports are copy-only; drafts are per profile (`ui/js/builder/drafts.js`).
- **Builder text:** `invalidXml` (`ui/js/builder/model.js:57`) matches `valid_xml_text` (`src-tauri/src/builder.rs:107-111`) exactly, and the editor comment now escapes U+FFFE/U+FFFF (`:92-105`, test `:888-908`).
- **Drafts:** only the document and the `editing` flag are persisted, an unreadable draft still asks before replacement, a stored source is ignored after restart, the source is detached when the folder changes (even with the builder closed), and the file route is consumed once (`ui/js/builder/drafts.js`, `ui/js/views/builder.js:101-109`, `:282-286`).
- **Workout generator:** minutes drive `durMin`, only valid entries move the slider, any input (also a pending engine load) invalidates suggestions, focus areas show only for the automatic type (`ui/js/views/builder.js:213-227`, `:232-254`).
- **Builder axes:** `powerUnit`/`xAxis` are merged into settings, and an axis change redraws chart and fields without touching drafts or history (`ui/js/views/builder.js:111-114`, `ui/js/builder/editor.js:402-420`).
- **Builder chart:** the gesture is chosen at pointer down, edits preview on a separate document with the original outline and pointer scale, and only a valid release commits to history and draft (`ui/js/builder/editor.js:646-724`).
- **Builder messages:** the form holds edits until confirmation, line breaks are kept when only the delay changes, `invalidCue` blocks saving, and both sides require a non-blank message with `0 ≤ t < duration` (`ui/js/builder/editor.js:201-255`, `:264`, `src-tauri/src/builder.rs:172-197`).
- **Ramps:** `PowerLow` is the start and `PowerHigh` the end on both sides (`src-tauri/src/zwo.rs:194-197`, `src-tauri/src/builder.rs:149-163`).
- **Sawtooth:** one repeated standard `ramp`, the list label comes from the block structure, and the block survives via the editor comment (`ui/js/builder/model.js:16-27`, `ui/js/builder/editor.js:56-59`, `src-tauri/src/builder.rs:943-968`).
- **Builder grouping:** checks are indices into the current order and reset on structural changes, Undo and Redo; Group flattens each repetition into its own step (`ui/js/builder/editor.js:327-365`, `:436-444`).
- **ZWO limits:** `MAX_STEP_SECS` 86400, repeat 1–1000 and `MAX_WORKOUT_SECS` 172800 match `zwo.rs:67-69`, and the editor fields stay inside them (`ui/js/builder/model.js:14`, `:71-94`, `ui/js/builder/editor.js:93-94`, `:334-336`).
- **Symlinks:** a linked builder workout stays editable only as a copy while the scan keeps `built` and `linked` (`src-tauri/src/builder.rs:1144-1198`).
- **Scheduled tests:** `plannedProtocol` (`ui/js/tests.js:248-268`) matches `complete_test` (`src-tauri/src/plan.rs:175-210`): same fixed 20-minute structure, same ramp formula, limits and 1e-6 tolerance.
- **Publication:** the recipe stays for the submitting rider and library, only the submitted draft is cleared, and a rescan failure never writes again (`ui/js/views/planner.js:393-435`).

### A1-1 A crash during an update can leave the workout only as a hidden `.recovery` file

**Severity:** Low (rare, but silent: the rider's workout disappears from the app)
**Location:** `src-tauri/src/builder.rs:381-392` (capture), `:406-419` (failure and cleanup paths)
**Rule:** Brief step 3: "a state where the original file is gone and no recovery path is shown"; AGENTS.md: "Show the path if a recovery file remains after failed rollback, a late external edit or failed cleanup."
**Evidence:** For an update the writer first moves the original to `.{uuid}.recovery` and only then publishes the new file to the original path. Every in-process outcome is handled: a failed publication rolls the original back, and a successful one removes the recovery file or reports its path (`:416-419`). If the process dies between those two steps (crash, power loss, force quit), `My Workouts/<name>.zwo` is gone and the bytes live only in `.{uuid}.recovery`. `Cache::walk` skips every entry starting with `.` (`src-tauri/src/library.rs:285-289`), and nothing at startup looks for recovery files, so the rider sees the workout vanish, and a retried save creates a new file while the original stays orphaned. The same happens to the `.tmp` file when `fs::remove_file` fails in `publish_file` (`src-tauri/src/builder.rs:360-367`).
**Fix:** Sweep `My Workouts` for `.*.recovery` (and stale `.*.tmp`) on startup or on scan: if the target is missing, restore it; otherwise surface it in the UI. Alternatively write a small journal entry that is checked on launch.

### A1-2 The cadence select shows "No target" for an imported cadence range, which cannot be cleared in one step

**Severity:** Low
**Location:** `ui/js/builder/editor.js:96-104` (`cadenceField`), `:477-479` (input handler)
**Rule:** Docs (`docs-site/guide/workout-builder.md`): "Choose a cadence from 30 to 130 rpm in 5 rpm steps, or **No target**"; the field should show the cadence that is stored, and **No target** should clear it.
**Evidence:** A ZWO with `CadenceLow`/`CadenceHigh` loads with `cadenceLow`/`cadenceHigh` set and `cadence` null. The label then reads "80–100 rpm", but the select only knows `s.cadence`, so it shows and selects "No target", while the range is what the writer saves (`src-tauri/src/builder.rs:164-171`). Because that option is already selected, choosing it again fires no event: clearing the range takes two changes (pick any number, then No target), and picking a number silently drops the range.
**Fix:** Show the range as the current option (e.g. a selected "80–100" entry, or derive `cur` from `cadenceLow`) and clear `cadenceLow`/`cadenceHigh` when "No target" is chosen.

### A1-3 Weekly hours above 20 are silently clamped and written back

**Severity:** Low (design decision to confirm)
**Location:** `ui/js/builder/model.js:110-111` (`halfHours`), `ui/js/views/builder.js:31-32`, `:236-239`, `ui/js/views/planner.js:72`, `:223-224`
**Rule:** AGENTS.md "Plan setup": range inputs store their value as a number; the value a rider set must not be changed silently. The engine itself accepts 0–168 h (`ui/js/builder/engine/plan.js:220`).
**Evidence:** The new sliders are 0–20 h in half-hour steps and `halfHours` clamps to that. A stored `settings.builder.hours` (or planner draft) of 25 h, or a six-week history averaging over 20 h/week, opens at 20 h; on the next generate the builder saves 20 back into `settings.builder.hours`, and the planner persists the clamped draft value on the next input. The rider cannot express more than 20 h and is not told.
**Fix:** Let the maximum follow the stored value (e.g. `max(20, stored, usual)`), keep a number field for larger values, or raise the cap to the engine's limit.

### Leads

- **Planner trusts stored `protocol` / `style` / `tests` / `years`.** `preferences()` (`ui/js/views/planner.js:30-40`) validates goal, intensity, rider type, weaknesses, cadence, length and event date, but `readPlanDraft` (`ui/js/builder/plans.js:17-31`) only checks days, step and plan length. A draft from a version that dropped a protocol id (or a hand-edited one) throws on `protocolById(p.protocol).about` (`ui/js/views/planner.js:198-199`) or `.name` in the summary (`:115`), and an unknown style/test prints "undefined". Extend `preferences()` to validate these four like the others.
- **Swap in the session dialog disables every action on failure.** `run()` (`ui/js/views/plan-preview.js:65-76`) disables all `.modal-actions .btn` (Close included) before `await swap.run(undo)`; if `swapSession` or a first `engineData()` load rejects (e.g. a restored preview when `data.json` cannot be read), the exception escapes the click handler and the buttons stay disabled until Esc. Re-enable in a `finally`.
- **"Original workout kept at …" can name a file that no longer holds the original.** After a successful publication, `kept = recovery_path()` (`src-tauri/src/builder.rs:416-419`) also runs when `!unchanged()` because another app wrote through an open handle into the recovery file; the dialog (`bSavedBoth`, `bRecoverAt`) then promises the original at a path that holds the other app's version. Say "another version is at …" or re-check the content first.
- **`weekWord()` builds the bar's accessible name by removing the number from `weekN`** (`ui/js/views/plan-preview.js:24`). It works for en/de/fr ("Week 1" → "Week"), but a translation that formats the number ("1re semaine") or omits it would give a wrong or doubled name. A separate `weekWord` key (or `t('weekN', {n: '{n}'})`) would be sturdier.
- **A step can carry both `cadence` and `cadenceLow`/`cadenceHigh`.** `expand()` accepts it, the select shows `cadence`, and the writer prefers the range (`src-tauri/src/builder.rs:164-171`), so the displayed cadence is not what is saved. The parser can produce both from a hand-made ZWO.
