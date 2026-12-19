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

## A2 Ride loop, recording and compact view

Reviewed `ui/js/ride/{ride,summary,coach,end}.js`, `ui/js/compact.js`, `src-tauri/src/ride_window.rs` and `src-tauri/src/fit.rs`, plus `ui/js/views/parts.js` (`workoutRow`), `ui/js/core.js`'s modal helpers and `Trainer` in `ui/js/ble.js` where the rules below depend on them.

Checks, all passing:
- `node --test scripts/compact-ride.test.mjs scripts/ftp-tests.test.mjs scripts/ride-end.test.mjs scripts/vshift.test.mjs scripts/sound.test.mjs` → 74 pass, 0 fail.

The Rust suites were not run here (the brief lists only the node suites and this worktree has no compiled `target`): `ride_window.rs` and `fit.rs` carry 19 and 5 unit tests, run by `cd src-tauri && cargo test`.

Rules from AGENTS.md checked against the code and holding:
- **Ride loop:** `drive()` (`ui/js/ride/ride.js:646-665`) is the only sender of trainer targets; the only other trainer calls are the resume handshake in `toggle()` (`:476`) and the ERG releases in `finishRide()` (`ui/js/ride/summary.js:170`) and `close()` (`ride.js:985`). It runs every tick (`:572`) and right after anything that changes the target (`adjust` `:415`, `shift` `:384`, `seek` `:442`, `toggle` `:479`, `chooseShifting` `:339`, `rampCooldown` `:595`). ERG targets are deduplicated in JS (`ui/js/ble.js:87-106`; a failed send forgets `lastSent` at `:105`). `render()` (`ride.js:701-714`) and every painter only read `trainer.connected` / `canErg`, never talk to the trainer; `renderPacing()` sets `paceFast` for `coach()` (`:823`). The `frame()` → painter order is as documented. One sentence is stale: the next-segment card is only mounted into the full view (`renderNext`, `:843-871`); the compact view has its own Current / Next cards (`:887-902`), so "the next-segment card is described once and mounted into the full and the compact view" should lose the compact half.
- **Recording:** the tick fills every second since `lastSec` (`ride.js:542-562`); `seek()` sets `lastSec = floor(t) - 1` (`:440`) so a jump records from where it lands, and `from = sec > lastSec ? lastSec + 1 : sec` (`:551`) closes the gap after a late tick. Wall times are 1 s apart ending at "now" (`:554-557`), and `fit.rs` clamps its per-sample delta to ≤ 5 s and saturates backward clock steps (`fit.rs:336`, `:365`; test `clock_stepping_back_is_survived`), so a late or reordered sample cannot create negative distance or lap times.
- **Ending a ride:** `ending` makes `finish()` run once (`summary.js:164-166`); while it is set, clicks (`ride.js:301`), keys (`:510`), controllers (`:349`), `toggle()` (`:471`) and new ERG targets (`:651`, `:661`) are ignored, and both `finish()` and `close()` release ERG. `close()`'s teardown runs even when the compact restore fails (the leave is caught, `:980-1001`).
- **Test ride rules:** auto-pause is skipped in measured segments (`ride.js:489-491`; `cs.ramp` is only set by the built-in ramp protocols and `prepareTestWorkout`, always together with `measure`). `go()` blocks a seek inside a measured block and snaps a jump that would land in one to its start (forward) or end (backward) (`:422-435`). A failed ramp is cut and followed by the 5-minute cool-down (`rampCooldown`, `:566-570`, `:578-596`), and Stop then finishes without the dialog (`:961`). `effAcc` is keyed by the measure tag (`:560`, `:814-817`).
- **Compact ride view:** `CompactView.set()` applies CSS only after the native resize and queues calls (`ui/js/compact.js:13-34`); `leave()` reports a failed restore but always applies the full view (`:36-56`). `ride_window.rs` keeps the bar at exactly 195 px high and ≥ 640 wide, the column 240–320 px wide (`bar_sizes`, `:22-29`; `COMPACT_MIN` `:11`), serializes transitions behind a mutex (`Pending::set`, `:215-242`), rolls back a failed entry/exit (`WindowState::set`, `:163-189`) and retries a failed restore on leave, resetting the minimum after two failures (`:194-206`). `Ride.close()` disconnects the observer and destroys the graph (`ride.js:986-987`), and `fitCompact()` sends the bar limits only when the layout changed and the native side is not busy (`:279-282`).
- **FIT:** the encoder carries the workout name and steps (≤ 100 steps, 63-byte name cut on a character boundary; `fit.rs:51-54`, `:287-317`), splits laps on segment changes (`:329-352`); per AGENTS.md the flavour and CRCs are validated against `fitdecode` by its unit tests. Nothing in the encoder looked wrong in this review.

### Splitting input for Task 8: tick, renderCompact, workoutRow

- **`Ride.tick`** (`ui/js/ride/ride.js:529-574`) is the 250 ms loop. Blocks: (1) clock (`realDt`, `dt = realDt * SPEED`, `this.last`); (2) `autoPause(realDt)`; (3) auto-start when pedalling (`autoStartCount`, `toggle()` after 8 ticks); (4) `if (this.running)`: advance `t` / `ridden`, the 1 Hz recording fill (`lastSec` → `from`, `nowWall`, one `samples.push` per second with the segment lookup and `effAcc`), finish at the workout's end, and the ramp-test end check (`lowCount` → `rampCooldown()`); (5) `drive()`; (6) `render(false)`. Natural seams: `advance(dt)` (time + recording), `checkRampEnd(dt)`, `autoStart()`. The tail must keep `drive()` before `render()`. What would catch a regression: no node test imports ride.js (it needs the DOM and the Tauri mock); the closest nets are `scripts/shots/plan-ride.mjs` (real rides at `?speed=40`, asserting the ERG target, saved history, plan entries, test evaluation and end-of-ride choices) and the deterministic ride shots in `scripts/shots/shots.mjs` + `run.mjs` (fake clock). `scripts/ftp-tests.test.mjs` only covers evaluating samples, not recording them. Verdict: **safe only as a behaviour-preserving extraction** (no state moves, the recording block stays one function); the seams are not unit-tested, so the Playwright ride script is the gate.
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
**Rule:** The same ride should read the same in the app's summary and in Garmin / Intervals, which consume the FIT session; where the numbers differ on purpose, it should be documented.
**Evidence:** `stats()` averages only samples with `p > 0` (`avg`, `summary.js:148`), while `Agg::add` includes `p == 0` samples (`fit.rs:187-191`), so a coast-heavy ride gets a much higher average in the summary (200 W vs 100 W when half of the samples are 0 W). `stats()` computes NP from the samples that have power at all, while `normalized_power` counts missing power as 0 W (`fit.rs:224-225`). TSS uses `ride.ridden` seconds in the summary but the number of recorded samples in the FIT (`fit.rs:383-386`), so pauses count differently. Garmin will show the FIT's numbers, not the summary's.
**Fix:** Share one aggregation rule between the two (a small helper both sides use), or document which number the rider should trust.

### Leads

- **A rejected compact transition is never recovered.** `CompactView.set()` / `leave()` chain onto `this.pending` (`ui/js/compact.js:15-34`, `:39-56`) with no `catch`: if `apply()` (which calls `Ride.render(true)`) ever throws, every later `set()` / `leave()` rejects without running. `Ride.stop()` then aborts with an unhandled rejection (`if (!await this.compact.set(false)) return;`, `ride.js:957`) and C / the expand button do nothing for the rest of the ride. Wrap the callback body so one failure cannot poison the queue.
- **`finishRide()` has no failure guard, and `markEntry()` re-renders the view in the middle of it.** After `ride.ending = true` (`summary.js:166`) the flow awaits `markEntry()` (`:191`), which calls `route()` (`ui/js/actions.js:273`) although `routeView()` is documented as "Never called during a ride" (`ui/js/app.js:227-228`) and the ride is still on screen. Anything that throws from there on (a view render, a summary builder) rejects `finishRide` and leaves the rider on a ride screen that ignores every input with no dialog left to dismiss. Consider a `try/finally` that at least opens the summary or closes the ride, and deferring the `route()`.
- **`fitTexts()` is keyed by text lengths, so a same-length value change can overflow.** `renderCompact()`'s `fitKey` (`ride.js:921`) stores lengths for the Current / Next cards, power, HR and cadence (only `targetText` is stored whole). With proportional digits, "188" → "111" or "80–260 W" → "70–270 W" keeps the key and skips the re-fit until the next length change; `compact-fit.mjs` only pins fixed values, so it would not catch it.
