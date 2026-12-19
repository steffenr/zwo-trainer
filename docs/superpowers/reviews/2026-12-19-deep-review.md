# Deep review: zwoTrainer

Full-app review of `review/full-app-review` against `develop`. The work is split by area; each area numbers its items (`A1-1`, `A2-1`, …) and later sections are appended by their own review.

Severity: **High** = wrong result, data loss or a security hole in normal use · **Medium** = wrong or unsafe behaviour in a reachable edge case · **Low** = polish, robustness or a papercut. A **lead** is a suspicion that needs a second look, not (yet) a defect.

## Triage

Ranked by the orchestrator (A5) after A1-A4, 2026-12-19. **Must-fix** = wrong result, data loss, safety or an abort on a reachable path; **should-fix** = a real defect or rule violation worth a small change; **consider** = polish or a decision for the owner. Every must-fix and should-fix has a Phase B task in the plan (Tasks 7 and 9-17; the plan's own Tasks 2, 3, 4, 8 and 1 cover Review Focus 1-5).

| Finding | Reviewer severity | Triage | Task |
|---|---|---|---|
| A3-1 sync panics on a malformed remote profile | Medium (aborts the app) | must-fix | 7 |
| A2-5 a measured FTP effort can be ridden twice | Medium (wrong test result) | must-fix | 10 |
| A2-6 `startRide` re-entrancy leaks a loop that keeps sending ERG | Medium (safety) | must-fix | 11 |
| A1-1 a crash can leave the workout only as `.recovery` | Low (silent data loss) | must-fix | 12 |
| A3-4 the manual import overwrites an existing export file | Low (user file lost) | must-fix | 13 |
| A3-7 auto-update preference is ignored after a restart | Medium | should-fix | 14 |
| A2-1 controller buttons drive the ride behind the end dialog | Low | should-fix | 15 |
| A2-3 `render()` still queries the DOM every tick | Low | should-fix | 15 |
| A3-2 remote profile files are read without a size cap | Low | should-fix | 9 |
| A3-8 sync copy failures are hidden; a truncated FIT can survive | Low | should-fix | 9 |
| A1-2 an imported cadence range cannot be shown or cleared in one step | Low | should-fix | 16 |
| A2-2 the FTP-check note builds its percentage with a plain space | Low | should-fix | 16 |
| A3-3 `garmin_copy_path` reads whole files to compare bytes | Low | should-fix | 13 |
| A3-5 the Garmin sign-in window stays open after a timeout | Low | should-fix | 13 |
| A4-1 event mode under 4 weeks can end after the event and says "0 weeks" | Low | should-fix | 17 |
| A4-2 `AGENTS.md` misses `css/views/planner.css` | Low | should-fix | 17 |
| A4-3 architecture.md omits `core:window:allow-start-dragging` | Low | should-fix | 17 |
| A4-4 the keyboard docs promise ↑/↓ reordering that does not exist | Low | should-fix | 17 |
| A1-3 weekly hours above 20 are clamped | Low (design) | consider: needs the owner's call on the cap | - |
| A2-4 summary and FIT disagree on avg / NP / TSS | Low (design) | consider: needs the owner's call on which number wins | - |
| A3-6 boolean parameters in internal signatures | Low | consider: Task 3 may take it while it is in the file | - |
| Leads in A1-A4 (not listed above) | - | stay leads, not defects yet; the docs ones go into Task 17 | 17 |

Owner note: the owner pre-approved continuing through Phase B while away (2026-12-19), so the triage was not sent back for approval first; it is part of the final result.

### Store cost (Task 4, Review Focus 2)

Measured 2026-12-20 on macOS with the release build (Rust 1.100.0) by the `#[ignore]`d test `store_calls_stay_fast_with_a_long_history` in `src-tauri/src/state.rs`:

```bash
cd src-tauri && cargo test --release store_calls_stay_fast -- --ignored --nocapture
```

The saved profile held 5,000 history entries of realistic size (every key a finished ride writes: file, plan, title, startedAt, at, status, planDuration, doneDuration, completed, avgPower, np, avgHr, maxHr, avgCadence, kj, tss, fitPath, distanceKm, garmin, services); `state.json` was 5,102,508 bytes (~5.1 MB). Median of 100 calls each:

| Call | Median |
|---|---|
| `active_id()` | 14.783 ms |
| `read(\|d\| d["activeProfile"].clone())` | 14.767 ms |
| `save_profile(profile.clone())` | 36.160 ms |

**Gate: not met.** `save_profile` is under 50 ms, but both reads are over 10 ms. Every call re-reads and re-parses the whole document (`Store::load` → `read_json_object`); a save adds the pretty serialisation, fsync and rename on top (~21 ms by the difference). The UI calls `save_profile` for every settings change, so a rider with a long history pays this on each one.

**Design note (not implemented: owner decision).** Cache the document in `Store`: `cache: Mutex<Option<Cached>>` beside the existing `lock`, with `Cached { stamp: (SystemTime, u64), doc: Value }`.

- `load()` stats `state.json` first. Same mtime and length as the stamp → return the cached document without reading the file. A different stamp (another process, a sync tool, a hand edit, or the quarantine rename of a damaged file) → read and parse again, then replace the cache.
- `read()` / `active_id()` / `app_state()` run their closure on the cached `&Value` instead of a clone, so a read costs a `stat` plus the closure.
- `update()` takes the document out of the cache under the lock (no 5 MB clone), applies the closure, writes it, and puts the new document back with the file's fresh stamp (write-through).
- The write half (~21 ms: pretty serialisation of 5 MB, fsync, rename) stays; only the read side drops. Caching the serialised bytes too would be the next step, at the price of harder file-versus-cache consistency rules.
- Known hole: mtime granularity (1 s on some file systems) can hide an external rewrite of the same length. A cheap fingerprint (inode + first block) would close it if that matters.
- Risks: the sync merge and the corrupt-file quarantine both treat the file as the single source of truth, and a test that writes `state.json` behind the Store's back within the same second would read stale data.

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

## A2 Ride loop, recording and compact view

Reviewed `ui/js/ride/{ride,summary,coach,end}.js`, `ui/js/compact.js`, `src-tauri/src/ride_window.rs` and `src-tauri/src/fit.rs`, plus `ui/js/views/parts.js` (`workoutRow`), `ui/js/core.js`'s modal helpers and `Trainer` in `ui/js/ble.js` where the rules below depend on them.

Checks, all passing:
- `node --test scripts/compact-ride.test.mjs scripts/ftp-tests.test.mjs scripts/ride-end.test.mjs scripts/vshift.test.mjs scripts/sound.test.mjs` → 74 pass, 0 fail.

The Rust suites were not run here (the brief lists only the node suites and this worktree has no compiled `target`): `ride_window.rs` and `fit.rs` carry 17 and 5 `#[test]` functions, run by `cd src-tauri && cargo test`.

Rules from AGENTS.md checked against the code, holding except where noted (A2-3):
- **Ride loop:** `drive()` (`ui/js/ride/ride.js:646-665`) is the only sender of trainer targets; the only other trainer calls are the resume handshake in `toggle()` (`:476`) and the ERG releases in `finishRide()` (`ui/js/ride/summary.js:170`) and `close()` (`ride.js:985`). It runs every tick (`:572`) and right after anything that changes the target (`adjust` `:415`, `shift` `:384`, `seek` `:442`, `toggle` `:479`, `chooseShifting` `:339`, `rampCooldown` `:595`). ERG targets are deduplicated in JS (`ui/js/ble.js:87-106`; a failed send forgets `lastSent` at `:105`). `render()` (`ride.js:701-714`) and every painter only read `trainer.connected` / `canErg`, never talk to the trainer; `renderPacing()` sets `paceFast` for `coach()` (`:823`). The `frame()` → painter order is as documented. One sentence is stale: the next-segment card is only mounted into the full view (`renderNext`, `:843-871`); the compact view has its own Current / Next cards (`:887-902`), so "the next-segment card is described once and mounted into the full and the compact view" should lose the compact half.
- **Recording:** the tick fills every second since `lastSec` (`ride.js:542-562`); `seek()` sets `lastSec = floor(t) - 1` (`:440`) so a jump records from where it lands, and `from = sec > lastSec ? lastSec + 1 : sec` (`:551`) closes the gap after a late tick. Wall times are 1 s apart ending at "now" (`:554-557`), and `fit.rs` clamps its per-sample delta to ≤ 5 s and saturates backward clock steps (`fit.rs:336`, `:365`; test `clock_stepping_back_is_survived`), so a late or reordered sample cannot create negative distance or lap times.
- **Ending a ride:** `ending` makes `finish()` run once (`summary.js:164-166`); while it is set, clicks (`ride.js:301`), keys (`:510`), controllers (`:349`), `toggle()` (`:471`) and new ERG targets (`:651`, `:661`) are ignored, and both `finish()` and `close()` release ERG. `close()`'s teardown runs even when the compact restore fails (the leave is caught, `:980-1001`).
- **Test ride rules:** auto-pause is skipped in measured segments (`ride.js:489-491`; `cs.ramp` is only set by the built-in ramp protocols and `prepareTestWorkout`, always together with `measure`). `go()` blocks a seek inside a measured block and snaps a jump that would land in one to its start (forward) or end (backward) (`:422-435`). A failed ramp is cut and followed by the 5-minute cool-down (`rampCooldown`, `:566-570`, `:578-596`), and Stop then finishes without the dialog (`:961`). `effAcc` is keyed by the measure tag (`:560`, `:814-817`).
- **Compact ride view:** `CompactView.set()` applies CSS only after the native resize and queues calls (`ui/js/compact.js:13-34`); `leave()` reports a failed restore but always applies the full view (`:36-56`). `ride_window.rs` keeps the bar at exactly 195 px high and ≥ 640 wide, the column 240–320 px wide (`bar_sizes`, `:22-29`; `COMPACT_MIN` `:11`), serializes transitions behind a mutex (`Pending::set`, `:215-242`), rolls back a failed entry/exit (`WindowState::set`, `:163-189`) and retries a failed restore on leave, resetting the minimum after two failures (`:194-206`). `Ride.close()` disconnects the observer and destroys the graph (`ride.js:986-987`), and `fitCompact()` sends the bar limits only when the layout changed and the native side is not busy (`:279-282`).
- **FIT:** the encoder carries the workout name and steps (≤ 100 steps, 63-byte name cut on a character boundary; `fit.rs:51-54`, `:287-317`), splits laps on segment changes (`:329-352`); per AGENTS.md the flavour and CRCs are validated against `fitdecode` by its unit tests. Nothing in the encoder looked wrong in this review.

### Splitting input for Task 8: tick, renderCompact, workoutRow

- **`Ride.tick`** (`ui/js/ride/ride.js:529-574`) is the 250 ms loop. Blocks: (1) clock (`realDt`, `dt = realDt * SPEED`, `this.last`); (2) `autoPause(realDt)`; (3) auto-start when pedalling (`autoStartCount`, `toggle()` after 8 ticks); (4) `if (this.running)`: advance `t` / `ridden`, the 1 Hz recording fill (`lastSec` → `from`, `nowWall`, one `samples.push` per second with the segment lookup and `effAcc`), finish at the workout's end, and the ramp-test end check (`lowCount` → `rampCooldown()`); (5) `drive()`; (6) `render(false)`. Natural seams: `advance(dt)` (time + recording), `checkRampEnd(dt)`, `autoStart()`. The tail must keep `drive()` before `render()`. What would catch a regression: no node test imports ride.js (it needs the DOM and the Tauri mock); the closest nets are `scripts/shots/plan-ride.mjs` (real rides at `?speed=40`, asserting the ERG target, saved history, plan entries, test evaluation and end-of-ride choices) and the deterministic ride shots in `scripts/shots/shots.mjs` + `run.mjs` (fake clock). `scripts/ftp-tests.test.mjs` only covers evaluating samples, not recording them. Verdict: **safe only as a behaviour-preserving extraction** (no state moves, the recording block stays one function); the seams are not unit-tested, so the Playwright ride script is the gate (not run here: this environment ran only the node suites).
- **`Ride.renderCompact`** (`ride.js:878-923`) paints the compact panels from the same frame as the full view. Blocks: (1) compact gauge and power; (2) the target line (`mult()`, `levelView`, `word`); (3) compact-only work gated by `this.compact.active` (graph position, Current / Next cards, their zone inks); (4) target ink; (5) HR and cadence; (6) copies (workout left from `#d-rem`; gears' hidden, label and number via `qsa`); (7) status, connection and dot; (8) the `fitKey` → `fitTexts` call. The pure text parts (`levelView`) already live in `compact.js`. What would catch a regression: `scripts/compact-ride.test.mjs` (levelView, compactMode, segmentPoints, `CompactView` lifecycle) and the real net `scripts/shots/compact-fit.mjs`, which walks every vertical and horizontal size × languages × themes × scenarios and asserts the layout attribute matches `compactMode()`, nothing overflows or is clipped, shrunk values stay above their `data-fit` floor and no text is null / NaN / undefined. Verdict: **safe** if the DOM writes stay in `Ride`, the `fitKey` stays next to the writes that feed it (every text `fitTexts` measures must be in the key) and new pure helpers go to `compact.js` where the node test covers them.
- **`workoutRow`** (`ui/js/views/parts.js:90-115`) builds one `.wrow` for plans, Workouts, Favorites and FTP Tests. Blocks: (1) the status icon (done / skipped / next / locked / ridden / empty, with the just-done pop); (2) the subtitle line (note, folder, week-day, last ridden) and its `<small>`; (3) `favMove`; (4) the trailing main action (start / skip next, unskip, ride free); (5) the row markup (title, mini profile, duration, zone / TSS, actions). Natural seams: `rowStatus(w, o)`, `rowSub(w, o)`, `rowMain(w, o)` returning `html` fragments, with the row template unchanged. What would catch a regression: no node test imports parts.js; the workout lists are covered by the screenshot shots (`run.mjs` library / plan shots) and `scripts/shots/builder-library.mjs` (Custom Workouts, mixed folders, plans, filters). Verdict: **safe as a pure extraction with byte-identical markup**; the status and action conditions have no unit test, so if they move they should become a pure function with a node test (or stay where they are).

### A2-1 Controller buttons still drive the ride while the end-of-ride dialog is open

**Severity:** Low
**Location:** `ui/js/ride/ride.js:347-363` (`button()`), `:954-971` (`stop()`), `ui/js/devices.js:84-89` (`onButton`)
**Rule:** AGENTS.md "Ending a ride": the rider decides how the ride ends while the dialog is open; the keyboard is already blocked then (`onKey` returns on `modal.open`, `ride.js:510`) and the dialog makes the page inert for clicks.
**Evidence:** `stop()` opens `choiceDialog(…)` (`ride.js:966`) with `ending` still false (it is only set in `finishRide`, `summary.js:166`). `Ride.button()` only checks `this.ending`, and `onButton()` forwards every controller press to it. While the dialog asks Resume / Discard / Save, a controller ▶ resumes the ride behind it (`toggle()`), ◀ / ▶ seek (`control` → `go` → `seek` → `drive()` sends the new ERG target) and shift / intensity change the target. The rider can then save a ride that moved on while they were deciding.
**Fix:** Return early in `button()` when `modal.open` (already imported in ride.js), or skip `ride.button()` in `onButton()` while a modal is open.

### A2-2 The FTP-check note builds its percentage with a plain space

**Severity:** Low
**Location:** `ui/js/ride/summary.js:32-39` (`ftpCheck`), the string at `:36`
**Rule:** AGENTS.md "Languages (English, German, French)": percentages built in code go through `pct(n)` from `js/i18n/index.js`, never `${n}%`; French typography uses a narrow no-break space before `%`.
**Evidence:** `const pct = \`${Math.round(Math.abs(d) * 100)} %\`;` hardcodes a normal space. `pct` is `'{n}%'` in English and `'{n} %'` with U+202F in French (`ui/js/i18n/{en,fr}.js`), so this note (the `ftpHigh` / `ftpLow` paragraph) renders "20 %" with a plain space in French - and "20 %" with a space in English, where the helper gives "20%". The local `const pct` also shadows the name of the helper it should use.
**Fix:** `import { t, pct } from '../i18n/index.js'` and use `pct(Math.round(Math.abs(d) * 100))`.

### A2-3 render() still does per-tick DOM queries, layout reads and unguarded writes

**Severity:** Low
**Location:** `ui/js/ride/ride.js:69-78` (`setBar`, called at `:744`, `:751`, `:759`, `:762`), `:802-804` (`renderSegment`), `:917-918` (`renderCompact`), `ui/js/ride/coach.js:77-78`
**Rule:** AGENTS.md "Ride loop": `render()` runs every tick, "never queries the DOM directly … cached elements, writes only on change"; `setAttr`'s doc: attributes are written only when the value changed.
**Evidence:** Per tick:
- `setBar()` re-queries `.fill`, `.mark` and `.band` inside each of the four bars (up to 12 `querySelector` calls) and writes `style.width` / `style.background` even when nothing changed.
- `renderSegment()` reads `innerWidth` / `innerHeight` only to build `segFitKey`; that is a layout-dependent read after the tick's writes (a forced layout 4×/s), and a resize could be tracked without it.
- `coach()` queries `el.querySelector('span')` every tick while a message is shown and assigns `el.className` unconditionally.
- `renderCompact()` writes `#cmp-state`'s `title` and `aria-label` with `setAttribute` every tick instead of `setAttr`, and repaints the compact panel even while it is hidden (the always-on full view).
**Fix:** Cache the inner elements on first use (`el._fill ??= el.querySelector('.fill')`), keep the window size in a field updated on resize, keep the coach span on `ride.cz`, and use `setAttr` for the state attributes.

### A2-4 The ride summary and the FIT file disagree on average power, NP and TSS

**Severity:** Low (design decision to confirm)
**Location:** `ui/js/ride/summary.js:146-159` (`stats`), `src-tauri/src/fit.rs:183-212` (`Agg`), `:224-240` (`normalized_power`), `:382-412` (session message)
**Rule:** A design question, not a documented rule (the severity says so): the same ride should read the same in the app's summary and in Garmin / Intervals, which consume the FIT session; where the numbers differ on purpose, it should be documented.
**Evidence:** `stats()` averages only samples with `p > 0` (`avg`, `summary.js:148`), while `Agg::add` includes `p == 0` samples (`fit.rs:187-191`), so a coast-heavy ride gets a much higher average in the summary (200 W vs 100 W when half of the samples are 0 W). `stats()` computes NP from the samples that have power at all, while `normalized_power` counts missing power as 0 W (`fit.rs:224-225`). TSS uses `ride.ridden` seconds in the summary but the number of recorded samples in the FIT (`fit.rs:383-386`); the two durations diverge on seeks (`seek()` moves `t` and `lastSec` but not `ridden`, `ride.js:438-443`) and by the sub-second remainder, while a pause advances neither. Garmin will show the FIT's numbers, not the summary's.
**Fix:** Share one aggregation rule between the two (a small helper both sides use), or document which number the rider should trust.

### A2-5 A measured FTP-test effort can be ridden twice, and its samples then count twice

**Severity:** Medium (a test result can be wrong: a 20-minute effort ridden as two halves counts as complete)
**Location:** `ui/js/ride/ride.js:422-435` (`go`), `ui/js/tests.js:44-48` (`effort`)
**Rule:** AGENTS.md "Test ride rules"; `go()`'s own doc: "efforts are always ridden in one piece and never counted twice".
**Evidence:** When a measured effort ends, the rider is in the next unmeasured recovery at `inSeg ≈ 0`. One `←` (`prev`, `:455-459`) targets the previous segment's start, and `go()` only blocks while the *current* segment is measured (`:425`), not when the target is a finished one; the target equals the segment start, so the snap (`:428-433`) does not move it. The chart's "jump here" button reaches the same place from any unmeasured segment. Every re-ridden second is pushed into `samples` again (`:555-561`), `effort()` counts all tagged samples (`ridden = samples.filter(...).length`) and `bestAvg()` runs over the concatenation, so a 20-minute effort ridden as two 10-minute halves counts as complete (`ridden >= 1140`) and its power can mix both halves.
**Fix:** Remember the measure tags already entered (or the last tagged sample index) and refuse a jump back into a completed measured block, or evaluate only the longest contiguous run per tag. Test: a case in `scripts/ftp-tests.test.mjs` with two tagged blocks for the same tag, asserting it is not `done`.

### A2-6 `startRide` has no re-entrancy guard: a second start before the first Ride exists leaks the first Ride's loop

**Severity:** Medium
**Location:** `ui/js/ride/ride.js:40-58` (loop at `:126`), `setRide` in `ui/js/core.js:139`
**Rule:** AGENTS.md "Ride loop" / "Ending a ride": one Ride owns the 250 ms loop, `close()` clears it.
**Evidence:** `startRide` awaits `api.workout(file)` (`:42`) before `setRide(new Ride(...))`, and the click handler is not serialized. Two clicks (double click, held Enter) that both land before the invoke resolves construct two Rides, each starting a `setInterval` (`:126`); the second overwrites `ride` in core, and `close()` clears only the current Ride's loop. The first Ride keeps ticking and `drive()` keeps sending its ERG target (`:572`, `:661-664`), alternating with the next ride's target every 250 ms until the app quits.
**Fix:** `if (ride) return;` plus a module-level `starting` flag (ride is still null during the await) at the top of `startRide`/`startTest`. Test: a Playwright case firing Start twice in one task, asserting one ride and no trainer target after close.

### Leads

- **`rampCooldown()` has no coverage.** It rewrites the workout, the full chart and the compact graph mid-ride (`ride.js:578-596`), and no test or Playwright script exercises it (the mock rider always holds the target).
- **`fitTexts()` is keyed by text lengths, so a same-length change can overflow.** `renderCompact()`'s `fitKey` (`ride.js:921`) stores lengths for the Current / Next cards, power, HR and cadence. With proportional digits "188" → "111" keeps the key and skips the re-fit; `compact-fit.mjs` only pins fixed values, so it would not catch it.
- **`saveFit` applies the final intensity multiplier to every workout step** (`summary.js:205`), so a ride with intensity changes stores wrong target watts in the FIT workout (metadata only).
- **A rejected compact transition is never recovered.** `CompactView.set()` / `leave()` chain onto `this.pending` (`ui/js/compact.js:15-34`, `:39-56`) with no `catch`: if `apply()` (which calls `Ride.render(true)`) ever throws, every later `set()` / `leave()` rejects without running. `Ride.stop()` then aborts with an unhandled rejection (`if (!await this.compact.set(false)) return;`, `ride.js:957`) and C / the expand button do nothing for the rest of the ride. Wrap the callback body so one failure cannot poison the queue.
- **`finishRide()` has no failure guard, and `markEntry()` re-renders the view in the middle of it.** After `ride.ending = true` (`summary.js:166`) the flow awaits `markEntry()` (`:191`), which calls `route()` (`ui/js/actions.js:273`) although `routeView()` is documented as "Never called during a ride" (`ui/js/app.js:227-228`) and the ride is still on screen. Anything that throws from there on (a view render, a summary builder) rejects `finishRide` and leaves the rider on a ride screen that ignores every input with no dialog left to dismiss. Consider a `try/finally` that at least opens the summary or closes the ride, and deferring the `route()`.
- **`fitTexts()` is keyed by text lengths, so a same-length value change can overflow.** `renderCompact()`'s `fitKey` (`ride.js:921`) stores lengths for the Current / Next cards, power, HR and cadence (only `targetText` is stored whole). With proportional digits, "188" → "111" or "80–260 W" → "70–270 W" keeps the key and skips the re-fit until the next length change; `compact-fit.mjs` only pins fixed values, so it would not catch it.

## A3 Rust protocol, sync and integration modules

Reviewed `src-tauri/src/{ble,shifter,obc,battery,sync,garmin,services,updater,lib,library,state}.rs` and `Cargo.toml` in the `rust-review` priority order (an application crate, not a library): soundness and reachable panics first, then error handling, API and ownership, idiom. The BeautifulRust rubric is not installed locally, so `skills/rust-review/SKILL.md` was fetched from GitHub.

Checks:
- `cargo clippy --all-targets -- -W clippy::pedantic` → 286 warnings for the lib (298 with the test target, 284 of them shared; 1 each for the bin and the build script). Grouped: 137 cast lints (`cast_lossless`, `cast_possible_truncation`, `cast_possible_wrap`, `cast_precision_loss`), nearly all deliberate (FIT / ZWO field encoding, sensor scaling); 48 `needless_pass_by_value`, 43 of them `#[tauri::command]` signatures in `lib.rs`, which Tauri passes by value (skipped; the rest are in `builder.rs` / `plan.rs` and `state::clean_avatar`); 43 `doc_markdown` (backticks in comments); 12 `redundant_closure_for_method_calls`; 16 `map_unwrap_or`; 8 `ignored_unit_patterns`; the rest are one-offs (`single_match_else`, `unnested_or_patterns`, `float_cmp`, `fn_params_excessive_bools`, `many_single_char_names`, `used_underscore_binding`, `match_wildcard_for_single_variants`, `needless_raw_string_hashes`, `ignore_without_reason`, `too_many_lines`, `maybe_infinite_iter`). None of them hides a defect beyond A3-1; the two infinite-iterator hits (`lib.rs:244`, `:252`) are false positives (the range is bounded by the files on disk).
- `cargo audit` → exit 0, 8 allowed warnings and no vulnerabilities: unmaintained `chrono`, `proc-macro-error`, `zbus_names`, `zvariant`, `zvariant_derive`; yanked `serde`, `serde_core`, `serde_derive` 1.0.229. `.cargo/audit.toml` additionally justifies RUSTSEC-2024-0429 (glib via gtk3 in tao/wry); the current macOS graph doesn't report it.
- `cargo tree --duplicates` → seven crates in more than one version: `base64` 0.21/0.23, `core-foundation` 0.9/0.10, `getrandom` 0.2/0.3/0.4, `hashbrown` 0.12/0.14/0.17, `indexmap` 1.9/2.14, `miniz_oxide` 0.8/0.9, `syn` 2/3 (plus same-version repeats from Tauri's feature split, e.g. `serde`, `time`, `tauri-utils`). All transitive through Tauri / btleplug; nothing to act on, and no new crates anyway.
- `cargo test` → 152 passed, 1 ignored (3 suites).

**Does malformed remote profile JSON reach a panic in `sync.rs`? Yes** (A3-1). Files that don't parse or aren't profile-shaped are only marked blocked (`read_remote`, `src-tauri/src/sync.rs:276-283`; test `unparseable_remote_is_not_overwritten`), deeply nested input stops at serde_json's recursion limit, and every *read* of remote fields goes through `Value` indexing, which yields `Null` instead of panicking. The panics come from *write* indexing (`IndexMut`) into remote values whose shape was never validated.

**Async hygiene in `ble.rs` (step 2):** nothing blocking runs on the async runtime (no `std::fs`, no blocking sleep; the file-heavy commands are in `spawn_blocking`, `src-tauri/src/lib.rs:121`, `:156`, `:162`, `:172`, `:182`), and no `std` lock is held across `.await` (the `Claims` guard never owns its mutex; `tokio::Mutex` guards are released before the next await or held on purpose to serialize trainer writes). Every FTMS control-point write goes through `Conn::command` and is wrapped in the 2 s `WRITE_TIMEOUT` (`ble.rs:235`, `:254-257`); connect, the power-range read and scanning have their own timeouts. The untimed btleplug calls are `discover_services`, `notifications` and `subscribe` in `setup` (`ble.rs:530`, `:541`, `:546-554`) and the controller handshake / App Information writes (`shifter.rs:402`, `:467`): a hang there would block a connect while it holds its claim, but btleplug offers no cancellation, so this is an observation, not a defect.

Rules from AGENTS.md checked against the code and holding:
- **FTMS control point (`ble.rs`):** every control-point write is bounded by `WRITE_TIMEOUT` (`:235`, `:254`); a reply never turns ERG off and `denied_after` (`:65-71`, test `:929-937`) only raises the warning; targets are clamped to `PowerRange` before the dedupe (`:627-672`, tests `:910-921`).
- **Reconnect (`ble.rs`):** the takeover decision (`:226-232`, tests `:939-951`) replaces only the dropped connection, re-checks after a slow `setup` (`:738-754`), and a manual connect keeps its link open (`connecting` claims, `:493-519`).
- **Controller connects (`shifter.rs`):** one link per id via `pending` claims that wait instead of doubling (`:312-332`), and a reconnect stops when `wanted` is cleared (`:519-547`).
- **OpenBikeControl (`obc.rs`):** the protocol comes from services / manufacturer data, never from a fallback (`shifter.rs:106-116`, test `:614-622`); one press yields two picks by priority (`obc.rs:45-48`, `:87-108`, test `:140-154`) and a held button times out after 2 s (`:83-104`, test `:168-177`).
- **Sync:** only `p_<hex>` names are read and iCloud placeholders are never pushed over (`sync.rs:246-249`, `:261-288`, tests `:562-587`, `:660-691`, `:714-720`); FIT files cross only with the `.FIT` tag and ≤ 100 MB (`:190-204`, test `:729-749`); the store lock is held only for the merge (`:290-292`, `:304-416`); one sync at a time (`:256`, `:294`); history is unioned, plan entries merged by `at`, bests by value, and an unseen applied test brings its FTP (`:143-172`, tests `:462-528`).
- **Secrets and paths:** `secrets.json` is owner-only from creation (`state.rs:473-510`; Windows ACL via `icacls` with an absolute path, tests `:670-689`); `inside_root` and `in_activities` keep paths inside the library / activities folder (`library.rs:217-223`, `lib.rs:277-293`, test `:858-874`); `open_url` / `open_link` use their allowlists (`lib.rs:381-399`); the Garmin window follows web pages only (`lib.rs:502-519`, test `:922-951`) and has no IPC capability.

### A3-1 Malformed remote profile JSON panics the sync (`IndexMut` on unvalidated shapes)

**Severity:** Medium (aborts the app: `panic = "abort"` in the release profile, `Cargo.toml:44`; in a dev build it poisons the store lock, so every later command panics)
**Location:** `src-tauri/src/sync.rs:74-85` (`keep_local`), reached from `:375` and `:147`; `:166-168` (the accepted-test loop in `merge`); accepted by `:276-283` (`read_remote`); `src-tauri/src/state.rs:94-105` (`merge_defaults`), `:107-111` (`normalize_profile`)
**Rule:** rust-review: panics on reachable paths, wherever input from outside can reach them. AGENTS.md: the sync folder is shared, so what other apps drop there must be handled safely.
**Evidence:** `read_remote` accepts any file named `p_<hex>.json` whose top-level `profile` is an object, without looking inside. `normalize_profile` fills defaults with `merge_defaults`, which leaves an existing non-object value alone (`state.rs:95-98`: for `settings: 5` it recurses into a number and does nothing). `keep_local` then writes `p["settings"]["devices"] = …` (`sync.rs:77`); serde_json's `IndexMut` panics for a key on a non-object, non-null value ("cannot access key \"devices\" in JSON number", serde_json `value/index.rs:102`). Reproduced with the pinned serde_json 1.0.157: a remote `{ "format": 1, "profile": { "settings": 5 } }` panics when its id is unknown locally (the push path, `sync.rs:375`); so does `{ "profile": { "tests": [5] } }` with a newer `updatedAt` that wins the merge (`sync.rs:147`) on a Mac whose own profile has an applied test (the loop assigns `t["accepted"]` on every element, `sync.rs:167`, and `5` is not an object). A same-id local profile with a newer timestamp would not fail. `"settings": null` is safe (null is treated as an empty object). A hand-written or third-party file, or a writer bug, is enough - no zwoTrainer save produces this shape.
**Fix:** Validate the shape where remote files are read (`read_remote`: require `profile.settings` to be an object and every `tests` / `history` element to be an object, else mark the id blocked), and keep the writes defensive: `if let Some(s) = p["settings"].as_object_mut() { … }` in `keep_local`, and skip non-object entries in the accepted-test loop. Pin it with a `sync.rs` test that writes `p_<hex>.json` = `{"format":1,"profile":{"settings":5}}` and asserts the id is blocked / skipped without a panic, plus one with `"tests": [5]` and a newer `updatedAt` against a local applied test.

### A3-2 Remote profile files are read without a size cap

**Severity:** Low
**Location:** `src-tauri/src/sync.rs:276` (`std::fs::read_to_string`)
**Rule:** AGENTS.md: the sync folder is shared, so files in it are untrusted - workouts are capped at 2 MB (`library::MAX_ZWO_BYTES`) and rides at 100 MB plus the `.FIT` tag (`sync.rs:190-204`).
**Evidence:** Every `p_<hex>.json` is read whole into memory and then parsed into a `Value`; there is no `metadata().len()` check like `is_fit_file`'s. A multi-GB file with a valid profile name (another app, a broken writer, a deliberate file) is loaded completely and the parse doubles it; an allocation failure aborts the app.
**Fix:** Treat files above a small cap (e.g. 8 MB) as blocked, like an unreadable one, before reading.

### A3-3 `garmin_copy_path` reads every candidate file whole just to compare bytes

**Severity:** Low
**Location:** `src-tauri/src/lib.rs:249-257` (`same_or_free`), called by `garmin_import` (`:351`)
**Rule:** rust-review: avoidable work; the Garmin folder defaults to Downloads, a shared place.
**Evidence:** For each existing `<base>.fit`, `<base>-2.fit`, … `std::fs::read(p)` loads the whole file only to compare it with the ride bytes, in a sync command (main thread). A large unrelated file that happens to share the name is read into memory.
**Fix:** Compare lengths first: `p.metadata().is_ok_and(|m| m.len() == bytes.len() as u64) && std::fs::read(p).is_ok_and(|b| b == bytes)`.

### A3-4 The manual import overwrites an existing file in the export folder

**Severity:** Low
**Location:** `src-tauri/src/services.rs:147-160` (`prepare_manual`, writes at `:153` and `:157`), called by `service_manual` (`lib.rs:478-492`)
**Rule:** AGENTS.md: the rider's data is theirs; activities are named uniquely and never overwrite an existing file (`free_stem`, `write_bytes`).
**Evidence:** `std::fs::write(&dst, …)` replaces whatever is at `<export folder>/<ride name>.fit` (or `.zip` for COROS). The folder is the Garmin folder or Downloads; re-importing the same ride is harmless, but any other file with that name is overwritten without a word. `name.replace(".fit", ".zip")` also replaces every occurrence, not just the extension.
**Fix:** Reuse the free-name logic (`garmin_copy_path`) for the manual files, or refuse when an existing file differs.

### A3-5 The Garmin sign-in window stays open after a timeout

**Severity:** Low
**Location:** `src-tauri/src/lib.rs:557-559`
**Rule:** rust-review: an error path cleans up what it created.
**Evidence:** On the 600 s timeout the `?` returns before `win.close()`; the "garmin-login" window stays open, but its ticket sender is gone with the dropped receiver, so a ticket entered afterwards is silently lost. The next Sign in replaces the window.
**Fix:** Close the window on every outcome (keep the result, close, then `?`).

### A3-6 Boolean parameters in two internal signatures

**Severity:** Low
**Location:** `src-tauri/src/ble.rs:437` (`emit_status`, three bools), `src-tauri/src/state.rs:473` (`write_json(..., private: bool)`)
**Rule:** clippy `fn_params_excessive_bools`; rust-review: boolean parameters in a signature.
**Evidence:** `emit_status(kind, connected, name, erg, reconnecting, denied)` and every `write_json(&path, &v, false|true)` call site read as a row of flags; swapping two of them still compiles.
**Fix:** A `Status { connected, erg, reconnecting, denied }` struct (or an enum for the common cases) and a `Visibility { Shared, OwnerOnly }` enum for `write_json`.

### A3-7 `update_status` always reports auto-updates as on

**Severity:** Medium (a saved preference is silently ignored after a restart)
**Location:** `src-tauri/src/lib.rs:92-95`, `src-tauri/src/state.rs:214-224`
**Rule:** AGENTS.md data model: `updates.auto` is machine-local root state; the UI seeds its preference from this call.
**Evidence:** `update_status` reads `app.store.app_state()["updates"]["auto"]`, but `app_state()` is `Store::summary` = `{activeProfile, profiles, profile, sync}`. `doc["updates"]` is always `null`, so `.as_bool().unwrap_or(true)` is always `true`; `ui/js/updates.js:23` seeds `updPrefs` from it, so turning auto-updates off only lasts until the next launch (`update_prefs` persists it correctly).
**Fix:** Read the root key directly under the lock (`doc["updates"]["auto"].as_bool()`), default true, and add a test that saves `updates.auto = false` and expects it back.

### A3-8 `sync_files` hides copy failures and can keep a truncated FIT

**Severity:** Low
**Location:** `src-tauri/src/sync.rs:207-230`
**Rule:** rust-review "error handling".
**Evidence:** `create_dir_all` and `copy` failures are only `is_ok()`-checked; `run` reports `filesUp`/`filesDown` with no error, so a full disk or permission problem looks like "nothing to copy". A non-atomic `std::fs::copy` that dies halfway leaves a truncated file with an intact 12-byte FIT header, which passes `is_fit_file` next time and is never copied again because the destination name already exists.
**Fix:** Count failures and report them, and copy through a dot-tmp file plus rename (as `write_bytes` in `lib.rs` does).

### Leads

- **The iCloud download nudge is macOS-only.** `brctl` is `#[cfg(target_os = "macos")]` (`sync.rs:239`), so on Windows/Linux an `.icloud` placeholder counts as pending and is never requested, while `docs-site/how-it-works/sync.md:14` says zwoTrainer asks for it; profile sync could stall there. Not reproduced off macOS.
- **A new `reqwest::Client` per Garmin request** (`garmin.rs:109-111`, called several times per sign-in / upload) loses connection pooling and repeats the TLS setup; a `OnceLock` client would do.
- **`shifter::Conn` has no `Drop` that aborts its notification task** (`shifter.rs:214-221`), unlike `ble::Conn` (`ble.rs:205-210`) and `battery::Watch` (`battery.rs:27-31`). Every drop site aborts explicitly today (`disconnect_all` `:549-558`, `reconnect` `:531-543`, `gone` `:511-517`), but a future drop path would silently detach the task, which keeps emitting `button` events for a controller the app thinks is gone.
- **`updatedAt` is compared as an unvalidated string.** `ts()` (`sync.rs:87-89`) feeds `>` in `merge` (`:144`) and `<=` for tombstones (`:349`); a malformed remote timestamp ("9999", "z", "") silently wins or loses the whole-profile merge. Same hardening as A3-1: validate it when a remote file is read.
- **A profile edited after its deletion elsewhere is never pushed again.** When the remote file is a tombstone but the local copy is newer, `sync.rs:346-363` keeps the local profile and `continue`s, so no write ever updates the remote file; the profile stays on this Mac only (the keep is shown in `deleted_riders_stay_deleted`, `:630-652`). Intended "never resurrect", but the edits never reach the other Macs either.
- **A disconnect during a connect can be undone.** `ble::connect` fills the trainer slot only after its setup (`ble.rs:508-512`) and `Controllers::connect` inserts into `wanted` only after `connect_once` succeeded (`shifter.rs:302-308`); a `disconnect` / `disconnect_all` in between is overwritten, so the device ends up connected after the rider disconnected it.
- **Unreadable library folders disappear silently.** `Cache::walk` returns without a message when `read_dir` fails (`library.rs:281`), unlike a file it cannot parse (`:320`); the rider sees fewer workouts and no reason why.

## A4 Security surface, cross-platform paths and docs

Reviewed the security invariants from AGENTS.md against `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `ui/js/{markdown,html}.js`, `scripts/check-html.mjs`, every `#[cfg(…)]` block in `src-tauri/src`, `.github/workflows/*.yml`, and the #74 docs (`docs-site/guide/*`, `docs-site/development/{workout-builder,plan-builder}.md`, `docs-site/how-it-works/*`, `docs-site/reference/keyboard.md`, `AGENTS.md`) against the UI of `6bf7513..62aa171`.

Checks:
- `node scripts/check-html.mjs` → `html ok: 1 direct markup writes left (all within the baseline)`; `node scripts/check-css.mjs` → 25 files in the layers; `node scripts/check-i18n.mjs` → 893 keys in en, de, fr; `node --check` on every `ui/js` module → ok; `node --test scripts/*.test.mjs` → 150 pass, 0 fail.
- Windows cross-target clippy: **not run**. `x86_64-pc-windows-msvc` is installed, but `cargo clippy --target x86_64-pc-windows-msvc --all-targets` fails in a dependency before this crate is checked: aws-lc-sys compiles C for jitterentropy and needs the MSVC headers (`fatal error: 'windows.h' file not found`). The `check (windows-latest)` job in `ci.yml` compiles and tests the crate on Windows, so the platform branches are covered there; here every cfg block was checked by reading it.
- The docs site was not rebuilt (`docs-site` has no installed dependencies here); `ci.yml`'s docs job builds it on every PR and fails on dead links.

Rules from AGENTS.md checked against the code and holding:
- **CSP unchanged:** `tauri.conf.json` still has exactly the documented policy (`default-src 'self'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data:`, `connect-src 'self' ipc: http://ipc.localhost`, and `object-src` / `frame-src` / `base-uri` / `form-action` all `'none'`) - the hardening from the security review, no inline script possible.
- **Only `main` has IPC:** `capabilities/default.json` lists the window `main` only (plus `core:window:allow-start-dragging`, see A4-3). The Garmin sign-in window (`garmin-login`, `lib.rs:533`) is in no capability, so it has no IPC, which is what `web_page` (`lib.rs:517-519`) relies on.
- **https-only URL allowlists:** `open_url` (`lib.rs:382-388`) matches complete `https://<host>/` prefixes, so `https://connect.garmin.com.evil` or `https://intervals.icu@evil` do not pass; `open_link` (`lib.rs:394-399`) accepts `https://` only. The UI sends only constants (`settings.js:362`) or stored service URLs (`history.js:23`, `:38`) through them.
- **Markdown:** `renderMarkdown` escapes the whole source first (`markdown.js:60`); `inline()` swaps code spans and finished links for `\u0000` / `\u0001` placeholders before `emphasis()` and restores them after (`:33-56`), so `_` / `*` in code or URLs stay literal. Adversarial inputs (`<img onerror>`, `[x](javascript:…)`, quotes in a URL, `<script>` in a blockquote, table cells) all came back escaped, and only `https:` becomes an anchor (`:39`).
- **Markup writes:** the only direct write is `mount()` in `html.js:73`, which is what the baseline's 1 allows; no `setHTMLUnsafe`, `createContextualFragment`, `document.write`, `insertAdjacentHTML` or bracket-notation `innerHTML` exists in `ui/js`.
- **Platform blocks have a fallback:** `builder.rs:230/243` (unix / not-unix), `state.rs:481/487` plus the Windows-only `owner_only` (`:432`, called under `cfg(windows)` only), `publish.rs` (`windows` MoveFileExW, `linux`+`macos` renameat2 / renamex_np, and a `not(any(…))` fallback returning Unsupported, which the callers already handle), `lib.rs:611-626` (caffeinate / systemd-inhibit / `let _ = on`). Blocks without an else are platform-only features that need none (`sync.rs:239` brctl; on macOS the menu at `lib.rs:773` and `WEBSITE` / `SOURCE` / `app_menu` at `:403`, `:405`, `:410`). The rest are in tests.

### A4-1 Event mode can end after the event for events under 4 weeks away, and can read "0 weeks away"

**Severity:** Low
**Location:** `ui/js/views/planner.js:45-67` (`eventWeeks`, `eventNote`), `docs-site/guide/plan-builder.md:19`, `ui/js/i18n/en.js:71` (`plEventSoon`)
**Rule:** The guide already says "An event less than 4 weeks away gets the 4-week minimum"; the note and the rest of that sentence should describe the plan it produces.
**Evidence:** `eventWeeks` keeps `start = next Monday` and clamps the count to at least 4. For an event 1-3 weeks away the plan therefore runs 4 weeks from next Monday and ends one to three weeks *after* the event (today Sat 2026-12-19, event 2026-12-27: raw 1, 4 weeks, Mon 2026-12-21 to Sun 2027-01-17) - which "so the last week is your event week" does not say. With the event before next Monday (tomorrow: days = -1) `raw` is 0 and `eventNote` interpolates `nWeeks` with 0: "Your event is 0 weeks away, so the plan uses the minimum of 4 weeks."
**Fix:** In `eventNote` use "this week" (or the days) instead of "0 weeks" when `raw` is 0; in the guide, say that under 4 weeks the minimum plan can end after the event.

### A4-2 AGENTS.md's `css/views/` list misses `planner.css`

**Severity:** Low
**Location:** `AGENTS.md:24`
**Rule:** AGENTS.md must list every module (the #74 task asks for exactly this check); `js/views/` is documented as mirroring `css/views/`.
**Evidence:** `ui/css/views/planner.css` exists and is imported by `ui/css/styles.css:32`, but the repository layout names only "topbar, home, library, builder, history, tests, dialogs, settings, ride, compact" for `css/views/` - while `js/views/planner.js` (and `plan-preview.js`) have their own entries.
**Fix:** Add `planner` to the `css/views/` list.

### A4-3 architecture.md says there is no permission beyond `core:default`, but the capability also grants `core:window:allow-start-dragging`

**Severity:** Low
**Location:** `docs-site/development/architecture.md:32` (and `:99`), `src-tauri/capabilities/default.json:10`
**Rule:** The docs must describe the real IPC surface, so a later minimal-permission check can trust them.
**Evidence:** The capability grants `core:default` and `core:window:allow-start-dragging`. The latter is not part of `core:default` (Tauri's `core:window:default` set does not contain it), and it is needed: `data-tauri-drag-region` on the top bar and the compact view (`ui/index.html:11`, `:18-19`, `ui/js/ride/ride.js:220-254`) calls `start_dragging`, which the permission allows. architecture.md line 32 says "There are no plugin JS permissions beyond `core:default`" and line 99 "grants `core:default` to the main window only".
**Fix:** Name the second permission and its reason in architecture.md (and in AGENTS.md's capability sentence).

### A4-4 The keyboard docs promise ↑ / ↓ block reordering that the editor does not implement

**Severity:** Low
**Location:** `docs-site/reference/keyboard.md:39`, `docs-site/guide/workout-builder.md:53`, `ui/js/builder/editor.js`
**Rule:** AGENTS.md "Keep them in sync with the code"; docs-site/development/docs.md "Check facts against the code" and "Name buttons exactly as the app does".
**Evidence:** keyboard.md:39 says "| ↑ / ↓ on a selected block | move it up / down the list |" and workout-builder.md:53 says "select it and press ↑ or ↓". In `editor.js` the only element keydown handler is `q('.b-axes').onkeydown = rovingKey` (line 401); the document handler `shortcut` (lines 726-752) returns unless Ctrl/Cmd is held (line 745). Reordering exists only as the click actions `up: () => move(i, i-1), down: () => move(i, i+1)` (line 426) on the tool buttons (line 321). `grep -n 'ArrowUp\|ArrowDown' ui/js/builder` has no match, and `git log -S 'ArrowUp' -- ui/js/builder/editor.js` is empty: the shortcut never existed.
**Fix:** Either add a keydown on the selected `.b-block` button (ArrowUp → `move(i, i-1)`, ArrowDown → `move(i, i+1)`, `preventDefault()`) or correct both docs pages. Pin it with a Playwright step in `scripts/shots/builder-reorder.mjs`.

### Leads

- **`check-html.mjs` only knows the dot-notation write.** The `WRITE` regex (`scripts/check-html.mjs:17`) misses `el['innerHTML'] = …` and `setHTMLUnsafe()`. Nothing in `ui/js` uses either today (checked), but a future module would pass the check; extend the regex when such an API appears.
- **Literal placeholder characters in a description.** A `\u0000` + digits + `\u0000` sequence in a plan description renders as `<code>undefined</code>` (`markdown.js:36`, `:55`), because the source is not stripped of the placeholder characters. Harmless (still text), but the text is lost.
- **`ctrl-raw` missing from architecture.md's event list.** `docs-site/development/architecture.md:27` lists `device-status, sensor, button, battery, update-progress` but omits `ctrl-raw` (emitted in `shifter.rs:430,494`, listed in AGENTS.md); the diagram is illustrative, so this is only incompleteness.
- **Dead `strava.com` entry in the `open_url` allowlist.** `src-tauri/src/lib.rs:383` allows `https://www.strava.com/` but nothing in `ui/` opens a Strava URL (the Strava page asks the rider to upload manually). Either a link is missing or the entry can go.
- **"You" vs "Rider" step name.** `docs-site/guide/plan-builder.md:11` calls the first step "You"; the app's step chip says "Rider" (`plRider`). Prose mismatch only.
- **"Self-created" badge described on the plan page.** `docs-site/guide/plans.md` says a self-created plan "is marked **Self-created**" in the plan-page section; the badge is rendered on the home plan cards (`ui/js/views/home.js:59`) and as a plan filter, not on the plan page.
