# edit_plan over MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an AI assistant rebalance an existing plan, only when the rider allows it, without losing progress.

**Architecture:** `state.rs` gains a third permission and a read of all riders. A new `mcp/edit.rs` turns changes into a checked schedule and applies it as a file transaction. `tools.rs` only exposes it.

**Tech Stack:** Rust, serde_json, the existing `trash` crate, vanilla JavaScript.

**Spec:** [design](../specs/2026-12-23-mcp-edit-plan-design.md)

## Global Constraints

- No new dependencies. macOS, Windows and Linux. English, German and French.
- Never replace a file: publish through `publish::publish_new`.
- Tests never use the real Trash. Pass the trash step in as a function.
- Commit only with the rider's authorization, with explicit paths and `type(scope): summary` subjects.

## Review Focus

1. Two workouts with the same title and modification time swap weeks: the scan must show the new content, not the cached one (Task 2).
2. The app records a ride between the check and the write: the edit is refused (Task 2).
3. An imported plan with every workout on day 1 and a week 0: single workouts can still be moved (Task 2).
4. Changing only upper and lower case in a file name on macOS or Windows: works or fails cleanly, and never loses the file (Task 2).
5. Another rider completed a workout the active rider hasn't: it stays locked (Task 2).

---

### Task 1: Permission and Settings

**Files:** `src-tauri/src/state.rs`, `src-tauri/src/lib.rs`, `ui/js/views/settings.js`, `ui/js/i18n/{en,de,fr}.js`, `scripts/shots/mock.js`, `scripts/shots/settings-mcp.mjs`

**Produces:** `McpAccess { enabled, write, edit }`; `Store::set_mcp_access(enabled, write, edit)`; `mcp_prefs { enabled, write, edit }`; `edit` in `mcp_status`.

- [ ] Extend the state test: `(true, true, true)` keeps all three; `(true, false, true)` gives `edit: false`; `(false, true, true)` gives the default; an older `mcp` object without `edit` reads as `false`.
- [ ] Run `cargo test --locked mcp`. Expected: FAIL.
- [ ] Implement in `state.rs` and `lib.rs`; `edit` never holds without `write`. Update existing callers.
- [ ] Extend `settings-mcp.mjs`: `mcpEdit` is disabled until `mcpWrite` is ticked, is kept on reopening, and clears when either box above it is unticked.
- [ ] Add the checkbox, the three texts from the spec under `mcpEdit`, and the mock.
- [ ] Run `cargo test --locked mcp`, `node scripts/check-i18n.mjs` and `node scripts/shots/settings-mcp.mjs`. Expected: PASS.

### Task 2: Plan the edit and apply it

**Files:** Create `src-tauri/src/mcp/edit.rs`; modify `src-tauri/src/mcp/mod.rs`, `src-tauri/src/state.rs`

**Produces:**
- `Store::profiles(&self) -> Result<Vec<Value>, String>`, which reads like `Store::profile` and repairs nothing
- `edit::Change`, one variant per action, with parsed workouts for `replace` and `add`
- `edit::locked(profiles: &[Value]) -> HashSet<String>`
- `edit::plan(plan: &library::Plan, changes: &[Change], locked: &HashSet<String>) -> Result<Edit, String>`, which touches no files
- `edit::apply(root: &Path, edit: &Edit, recheck: impl FnOnce() -> Result<(), String>, trash: impl FnOnce(&Path) -> Result<(), String>) -> Result<(), String>`

- [ ] Write tests for `locked`: an entry, a ride in history, a favorite and a queued file each lock, for any rider.
- [ ] Write tests for `plan`: each action gives the expected file name; `Week03_Day01_Cruise_#2.zwo` moved to week 3 day 4 becomes `Week03_Day04_Cruise_#2.zwo`; two workouts can swap days; week 0 and shared untouched days are accepted.
- [ ] Write tests that `plan` refuses a locked or unknown file, a taken day, a week gap, fewer than two weeks, day 8, week 17 and two changes to one file. Each error names the file or the day.
- [ ] Write tests for `apply`: all four actions together; the trash step receives one folder with the replaced and removed originals; an error in `recheck`, in publishing or in the trash step leaves names and contents as before, with no hidden folder.
- [ ] Write tests for Review Focus 1 (scan with the same `Cache` before and after) and 4.
- [ ] Run `cargo test --locked mcp::edit`. Expected: FAIL.
- [ ] Implement. Stage in `.edit-<uuid>` in the library root. Park every affected original, call `recheck`, publish, then trash the parked folder. Undo in reverse order. Set a new modification time on a file that takes over a path another workout had.
- [ ] Run `cargo test --locked mcp::edit`. Expected: PASS.

### Task 3: The `edit_plan` tool

**Files:** `src-tauri/src/mcp/tools.rs`, `src-tauri/tests/mcp.rs`

**Consumes:** Tasks 1 and 2.

- [ ] Write tests: with writes only, the catalog has 10 tools and `edit_plan` fails with a message naming the setting; with edits, it has 11. `Gate::Fixed` gains `edit`.
- [ ] Write tests: a move keeps `done` and changes `next` in `get_plan_progress`; `dryRun` returns the schedule and leaves the folder as it was; unknown fields in a change are refused; collections, My Workouts, finished plans and linked files are refused.
- [ ] Add a stdio test in `tests/mcp.rs` with all three permissions on: 11 tools.
- [ ] Run `cargo test --locked mcp`. Expected: FAIL.
- [ ] Implement the schema, permission check and handler. Reuse `check_workout`. The description tells the assistant to preview with `dryRun`, ask the rider before saving, and not edit during a ride.
- [ ] Run `cargo test --locked`. Expected: PASS.

### Task 4: Docs and full checks

**Files:** `docs/knowledge/mcp.md`, `docs-site/connections/mcp.md`, `README.md` if its overview lists the tools

- [ ] Document the setting, tool, locked workouts and known limits. Correct the statements that `create_plan` is the only way to write a plan and that an existing plan is never changed.
- [ ] Run every command under Checks in `AGENTS.md`, and Clippy with `--all-features`. Expected: PASS.
- [ ] Try it over stdio on a temporary copy of a real plan folder: preview, save, scan again.
