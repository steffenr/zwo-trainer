# MCP server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local stdio MCP server that lets an AI assistant read the rider's library, plans, profile and ride history - and, with `--allow-write`, add workouts and queue the next session.

**Architecture:** A thin binary (`src/bin/zwotrainer-mcp.rs`) over `src/mcp/` in the library: `protocol.rs` (newline-delimited JSON-RPC, legacy `initialize` lifecycle, `tools/list`, `tools/call`), `tools.rs` (nine handlers over `state`, `library`, `zwo`), `mod.rs` (`Context`, arguments, `run_stdio`). Everything is behind the `mcp` feature; no new crate. The queued workout is a profile field shown on Home.

**Tech Stack:** Rust 2021 (MSRV 1.90), `serde_json`, `roxmltree` via the existing ZWO parser, vanilla ES modules for the one UI change.

**Spec:** `docs/superpowers/specs/2026-12-21-mcp-server-design.md`

## Global Constraints

- No new crates: std plus `serde`, `serde_json`, `roxmltree`, `dirs` already in the graph. `[features] mcp = []` has no dependencies.
- The MCP server is feature-gated: `cargo test` without the feature must stay green, `cargo tauri build` is untouched.
- stdio only: no network, no listener, no new Tauri command, no new plugin permission. stdout carries protocol messages only; diagnostics go to stderr.
- Read-only by default. `add_workout` and `set_next_workout` exist only with `--allow-write`.
- Every path from a tool argument passes `library::inside_root`.
- Writes are atomic (tmp + fsync + rename) and never overwrite (unique stem + exclusive publish).
- User-visible UI strings go through `t()` and exist in `en.js`, `de.js` and `fr.js` (`node scripts/check-i18n.mjs` must pass).
- Formatting: `cargo fmt --check` (`src-tauri/rustfmt.toml`, max_width 140).
- Commit style `type(scope): summary`; one concern per commit; stage by path.

## Review Focus

1. A client sends a malformed, empty or very long line → the server answers `-32700` / ignores it and stays alive; it never panics and never reads a line into memory without a bound.
2. The workouts folder is missing, empty or unset → list tools return empty results, single-workout tools return a clear tool error; no panic.
3. `--profile` names a rider that does not exist → a clear error naming the available riders, never silently the active one.
4. `file` or `folder` arguments contain `..` or an absolute path → rejected by `inside_root`; nothing outside the library is read or written.
5. Two `add_workout` calls with the same title → the second gets `-2`, the first file is untouched.

---

### Task 1: Data directory and rider lookup in state.rs

**Files:**
- Modify: `src-tauri/src/state.rs` (const and functions near `default_zwo_dir`, tests in `mod tests` at the end)

**Interfaces:**
- Produces:
  - `pub const APP_IDENTIFIER: &str = "dev.steffenr.zwotrainer";` (comment: keep in sync with `tauri.conf.json` `identifier`)
  - `pub fn default_data_dir() -> PathBuf`
  - `impl Store { pub fn profile(&self, id_or_name: &str) -> Result<Value, String> }` - by exact id first, then case-insensitive name (first match in `createdAt` order), else `Err("Unknown rider: <arg>")`.

- [ ] **Step 1: Write the failing tests** in `mod tests` (follow the existing `tmp(name)` helper):

```rust
#[test]
fn data_dir_ends_with_identifier() {
    assert!(default_data_dir().ends_with(APP_IDENTIFIER));
}

#[test]
fn profile_by_id_and_name() {
    let dir = tmp("profile-lookup");
    let s = Store::new(&dir);
    let a = s.app_state();
    let id = a["activeProfile"].as_str().unwrap().to_string();
    let name = a["profile"]["name"].as_str().unwrap().to_string();
    assert_eq!(s.profile(&id).unwrap()["id"], id.as_str());
    assert_eq!(s.profile(&name).unwrap()["id"], id.as_str());
    assert!(s.profile("nobody").unwrap_err().contains("nobody"));
    let _ = std::fs::remove_dir_all(dir);
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test data_dir_ends_with_identifier profile_by_id_and_name`
Expected: compile error, `default_data_dir` / `profile` not found.

- [ ] **Step 3: Implement** in `state.rs`:

```rust
pub const APP_IDENTIFIER: &str = "dev.steffenr.zwotrainer";

pub fn default_data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join(APP_IDENTIFIER)
}
```

`Store::profile`: `self.load()?`, then over `doc["profiles"]` values match `id == arg` first; a second pass matches `name` case-insensitively; return the matched object or the error.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test data_dir_ends_with_identifier profile_by_id_and_name`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/state.rs
git commit -m "feat(state): add the default data dir and rider lookup by id or name"
```

---

### Task 2: MCP skeleton - Context and arguments

**Files:**
- Create: `src-tauri/src/mcp/mod.rs`
- Modify: `src-tauri/Cargo.toml` (add `[features] mcp = []`), `src-tauri/src/lib.rs` (add `#[cfg(feature = "mcp")] pub mod mcp;` with the other modules)

**Interfaces:**
- Consumes: `state::{default_data_dir, Store}`, `state::expand`.
- Produces:
  - `pub struct Context { /* data_dir: PathBuf, workouts: Option<PathBuf>, profile: Option<String> */ }`
  - `Context::new(data_dir: PathBuf, workouts: Option<PathBuf>, profile: Option<String>) -> Self`
  - `Context::store(&self) -> state::Store`
  - `Context::profile(&self) -> Result<Value, String>` - the override via `Store::profile`, otherwise the active profile.
  - `Context::library_root(&self) -> Result<PathBuf, String>` - the override, otherwise `settings.zwoDir` of the resolved profile via `state::expand`, otherwise `state::default_zwo_dir()`.
  - `pub struct Args { pub data_dir: PathBuf, pub workouts: Option<PathBuf>, pub profile: Option<String>, pub allow_write: bool }`
  - `pub enum Invocation { Help, Version, Run(Args) }`
  - `pub fn parse_args(args: &[String]) -> Result<Invocation, String>`
  - `pub fn usage() -> String` (the `--help` text: usage line plus one line per flag)

**Argument rules:** `--data-dir <p>`, `--workouts-dir <p>`, `--profile <id|name>`, `--allow-write`, `--help`, `--version`; defaults `data_dir = state::default_data_dir()`, `workouts = None`, `profile = None`, `allow_write = false`. A missing value or an unknown flag is `Err` naming the flag.

- [ ] **Step 1: Write the failing tests** in `mcp/mod.rs`:

```rust
#[test]
fn parses_flags_and_defaults() {
    let d = parse_args(&[]).ok().unwrap();
    assert!(matches!(d, Invocation::Run(Args { workouts: None, profile: None, allow_write: false, .. })));
    let v = vec!["--profile", "Lena", "--workouts-dir", "/w", "--allow-write", "--data-dir", "/d"].map(String::from);
    assert!(matches!(parse_args(&v).ok().unwrap(),
        Invocation::Run(Args { data_dir, workouts: Some(w), profile: Some(p), allow_write: true })
            if data_dir == PathBuf::from("/d") && w == PathBuf::from("/w") && p == "Lena"));
    assert!(matches!(parse_args(&["--help".into()]).ok().unwrap(), Invocation::Help));
    assert!(matches!(parse_args(&["--version".into()]).ok().unwrap(), Invocation::Version));
    assert!(parse_args(&["--nope".into()]).unwrap_err().contains("--nope"));
    assert!(parse_args(&["--profile".into()]).unwrap_err().contains("--profile"));
}

#[test]
fn context_resolves_profile_and_library() {
    let dir = tmp_dir("ctx");           // helper: fresh temp dir, removed by the test
    let s = state::Store::new(&dir);
    s.set_settings_for_test(&json!({ "zwoDir": "/tmp/x" })); // or write state.json directly and read it
    let ctx = Context::new(dir.clone(), None, None);
    assert_eq!(ctx.library_root().unwrap(), PathBuf::from("/tmp/x"));
    let ctx = Context::new(dir.clone(), Some(PathBuf::from("/w")), None);
    assert_eq!(ctx.library_root().unwrap(), PathBuf::from("/w"));
    assert!(Context::new(dir, None, Some("nobody".into())).profile().unwrap_err().contains("nobody"));
}
```

If `Store` has no test helper for settings, write a `state.json` with `settings.zwoDir` into the temp dir first (as `migrates_v1` does), then build the `Context`.

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --features mcp parses_flags_and_defaults context_resolves_profile_and_library`
Expected: compile error, module `mcp` / items not found.

- [ ] **Step 3: Implement** `Cargo.toml` (`[features] mcp = []`), the gated module in `lib.rs`, and `mcp/mod.rs` with `Context`, `Args`, `Invocation`, `parse_args` (loop over the slice) and `usage`.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test --features mcp parses_flags_and_defaults context_resolves_profile_and_library`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/src/lib.rs src-tauri/src/mcp/mod.rs
git commit -m "feat(mcp): add the mcp feature, server context and argument parsing"
```

---

### Task 3: Protocol - framing, lifecycle, tools dispatch

**Files:**
- Create: `src-tauri/src/mcp/protocol.rs`
- Modify: `src-tauri/src/mcp/mod.rs` (`mod protocol;`)

**Interfaces:**
- Produces:
  - `pub const LATEST_PROTOCOL: &str = "2025-11-25";`
  - `pub struct RpcError { pub code: i64, pub message: String }` with `RpcError::method_not_found(&str)`, `RpcError::invalid_params(String)`
  - `pub enum CallError { UnknownTool, Failed(String) }`
  - `pub trait Handler { fn tools(&mut self) -> Vec<Value>; fn call(&mut self, name: &str, args: Value) -> Result<Value, CallError>; }`
  - `pub fn serve<R: BufRead, W: Write>(input: R, output: W, handler: &mut dyn Handler) -> io::Result<()>`

**Behaviour:**
- One JSON value per line (trimmed); empty lines are ignored; a line that is not JSON gets `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}`.
- Read with `BufRead::take(MAX_MESSAGE)` (`pub const MAX_MESSAGE: u64 = 8 * 1024 * 1024`): a line that hits the cap without a newline is drained to the next newline and answered with `-32600` `"Request too large"`, then the server continues.
- A message with `method` and a non-null `id` is a request; without `id` it is a notification (never answered; `notifications/initialized` and `notifications/cancelled` are no-ops, others ignored).
- `initialize`: result `{ "protocolVersion": echo, "capabilities": { "tools": {} }, "serverInfo": { "name": "zwotrainer-mcp", "version": env!("CARGO_PKG_VERSION") } }` where `echo` is the requested `protocolVersion` when it is a non-empty string matching `dddd-dd-dd`, else `LATEST_PROTOCOL`.
- `ping`: `{}`.
- `tools/list`: `{ "tools": handler.tools() }`.
- `tools/call`: `params.name` (string, required) and `params.arguments` (object, default `{}`); `Ok(v)` → `{ "content": [{ "type": "text", "text": v.to_string() }] }`; `CallError::Failed(m)` → the same with `"isError": true` and `text: m`; `CallError::UnknownTool` → error `-32602` `"Unknown tool: <name>"`.
- Unknown method → `-32601` `"Method not found: <method>"`; a non-object line → `-32600`.
- Every response carries the request's `id` and `"jsonrpc":"2.0"`; responses are written as one line each and flushed.

- [ ] **Step 1: Write the failing tests** with a fake handler:

```rust
struct Fake;
impl Handler for Fake {
    fn tools(&mut self) -> Vec<Value> { vec![json!({ "name": "echo" })] }
    fn call(&mut self, name: &str, args: Value) -> Result<Value, CallError> {
        match name {
            "echo" => Ok(args),
            "boom" => Err(CallError::Failed("it broke".into())),
            _ => Err(CallError::UnknownTool),
        }
    }
}
fn run(input: &str) -> Vec<Value> { let mut out = Vec::new(); serve(input.as_bytes(), &mut out, &mut Fake).unwrap(); ... lines parsed ... }
```

Tests (one function each): `initialize_echoes_known_version`, `initialize_falls_back_to_latest` (missing / `"nope"`), `ping_returns_empty`, `tools_list_returns_catalog`, `tools_call_returns_text`, `tools_call_failure_is_tool_error` (`isError == true`, text "it broke"), `unknown_tool_is_invalid_params` (code -32602), `unknown_method_is_method_not_found` (-32601), `malformed_line_is_parse_error` (id null, -32700), `notification_gets_no_response` (input `{"jsonrpc":"2.0","method":"notifications/initialized"}` → output empty), `empty_lines_are_ignored`, `oversized_line_is_rejected` (a line of `MAX_MESSAGE + 1` spaces followed by a valid `ping` → one -32600 error, then the ping's `{}`).

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --features mcp protocol::`
Expected: compile error, `serve` not found.

- [ ] **Step 3: Implement** `protocol.rs`: `serve` loops `read_line` into a `String` (reused buffer, `clear()` each round), parses with `serde_json::from_str`, matches requests by method, and writes responses through a small `reply` / `error` helper. Keep it a plain synchronous `BufRead`/`Write` loop - no async, no tokio.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test --features mcp protocol::`
Expected: all protocol tests pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/mcp/mod.rs src-tauri/src/mcp/protocol.rs
git commit -m "feat(mcp): add the hand-rolled JSON-RPC stdio protocol"
```

---

### Task 4: Read tools - library and plans

**Files:**
- Create: `src-tauri/src/mcp/tools.rs`
- Modify: `src-tauri/src/mcp/mod.rs` (`mod tools;`), `src-tauri/src/library.rs` (`fn rel_string` → `pub(crate) fn rel_string`)

**Interfaces:**
- Consumes: `Context`, `protocol::{CallError, Handler}`.
- Produces:
  - `pub struct Tools { /* ctx: Context, cache: library::Cache, allow_write: bool */ }`
  - `Tools::new(ctx: Context, allow_write: bool) -> Self`
  - `Tools::catalog(&self) -> Vec<Value>` - entries `{ "name", "description", "inputSchema" }` (JSON Schema 2020-12, `"type": "object"`).
  - `Tools::call(&mut self, name: &str, args: &Value) -> Result<Value, CallError>` and `impl protocol::Handler for Tools`.
  - Argument helpers (private): `opt_str`, `req_str`, `opt_u32`, `opt_bool`, `limit(args, default, max)` - a wrong JSON type is `Err("`<key>` must be a string/number/boolean")`.

**Tool behaviour:**
- `list_workouts`: scan the root; one entry per workout of `plans` (with the plan name) and `singles` (plan `null`); filters `query` (case-insensitive in title, name, file), `folder` (plan id or name, case-insensitive; singles drop out), `minMinutes` / `maxMinutes` (on `duration / 60`), `zone` (1-5, equals), `favoritesOnly` (profile `favorites` contains the file); `limit` default 50, max 200. Returns `{ "count", "workouts": [{ "file", "title", "plan", "duration", "tss", "zone", "favorite" }] }` - `duration` in seconds (the tool description says so).
- `get_workout`: `file` required; find the plan name in a scan (null when loose), `library::load(root, file)`; returns `{ "file", "title", "plan", "week", "day", "ftp", "tss", "zoneTime", "workout" }` with `ftp` from settings, `tss = zwo::estimate_tss(&w.segments)`, `zoneTime = zwo::zone_seconds(&w.segments)`, `workout` = `serde_json::to_value(loaded.workout)`.
- `list_plans`: `{ "activePlan", "plans": [{ "id", "name", "kind", "weeks", "count", "duration", "started", "finished", "done", "skipped" }] }` - progress from the profile: `plans[id].entries[file].status == "done" | "skipped"`, `started` / `finished` from `plans[id].startedAt` / `finishedAt`.
- `get_plan_progress`: `plan` optional (id or name, default `activePlan`, error when neither); `{ "plan", "startedAt", "finishedAt", "done", "skipped", "total", "next": { "file", "title" } | null, "entries": [{ "file", "title", "status", "at" }] }` - `next` is the first workout without an entry, `entries` only workouts that have one, in plan order.

- [ ] **Step 1: Write the failing tests** in `tools.rs` with a fixture helper:

```rust
/// Temp data dir with one rider (ftp 250, favorites [F2], a started plan with one done entry)
/// and a temp library: plan "Base 6" (Week01_Day01 A.zwo 30 min zone 2, Week01_Day02 B.zwo 60 min zone 4)
/// plus loose "Solo.zwo" 45 min zone 3. Returns (data dir, library dir).
fn fixture(tag: &str) -> (PathBuf, PathBuf)
```

Write `state.json` directly (as `migrates_v1` in `state.rs` does) with `settings.zwoDir` set to the library dir, and the `.zwo` files with a small valid ZWO document (copy one from `zwo.rs`'s tests and vary `<name>`, durations and powers).

```rust
#[test]
fn list_workouts_filters() {
    let (d, _l) = fixture("lw");
    let mut t = Tools::new(Context::new(d, None, None), false);
    let all = t.call("list_workouts", &json!({})).unwrap();
    assert_eq!(all["count"], 3);
    assert_eq!(t.call("list_workouts", &json!({ "query": "solo" })).unwrap()["count"], 1);
    assert_eq!(t.call("list_workouts", &json!({ "minMinutes": 40 })).unwrap()["count"], 2);
    assert_eq!(t.call("list_workouts", &json!({ "zone": 4 })).unwrap()["count"], 1);
    assert_eq!(t.call("list_workouts", &json!({ "folder": "Base 6" })).unwrap()["count"], 2);
    assert_eq!(t.call("list_workouts", &json!({ "favoritesOnly": true })).unwrap()["count"], 1);
    assert_eq!(t.call("list_workouts", &json!({ "limit": 2 })).unwrap()["count"], 2);
    assert!(matches!(t.call("list_workouts", &json!({ "query": 5 })), Err(CallError::Failed(_))));
}
```

Plus `get_workout_has_segments_and_tss`, `get_workout_unknown_file_is_tool_error`, `list_plans_reports_progress`, `get_plan_progress_next_and_entries`, `unknown_tool_is_unknown` (`Tools::call("nope")` → `CallError::UnknownTool`).

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --features mcp tools::`
Expected: compile error, `Tools` not found.

- [ ] **Step 3: Implement** `Tools` with the four handlers, the catalog entries (descriptions: what the tool returns, that durations are seconds, that the library root is the rider's), `impl Handler for Tools`, and `pub(crate) fn rel_string` in `library.rs`.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test --features mcp tools::`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/mcp/mod.rs src-tauri/src/mcp/tools.rs src-tauri/src/library.rs
git commit -m "feat(mcp): add the workout and plan read tools"
```

---

### Task 5: Read tools - rider profile and rides

**Files:**
- Modify: `src-tauri/src/mcp/tools.rs` (handlers, catalog, tests)

**Interfaces:**
- Consumes: `Tools` from Task 4.
- Produces: three more handlers in the same `Tools::call` match.

**Tool behaviour:**
- `get_rider_profile`: `{ "name", "ftp", "weightKg", "wPerKg", "maxHr", "zones", "zoneWatts", "bests", "tests", "activePlan", "favorites", "nextWorkout" }` - `wPerKg = ftp / weight` (null without a positive weight, rounded to 2), `zoneWatts` = each `settings.zones` boundary × ftp / 100, `tests` = the last five with `at`, `protocol`, `ftp`, `prevFtp`, `vo2`, `accepted`, `activePlan` = `{ "id", "name" } | null`.
- `list_rides`: `{ "count", "rides": [...] }` newest first; `limit` default 20, max 200; `since` (string, keep entries with `at >= since`, ISO compares lexicographically); `plan` (id); each ride `{ "at", "title", "plan", "doneDuration", "avgPower", "np", "avgHr", "maxHr", "avgCadence", "tss", "status", "completed" }` (missing numbers stay null).
- `get_ride_summary`: `at` required; the full history entry plus `{ "planned": { "duration", "tss" } | null, "compliance": number | null }` - planned from the library when `file` still exists (`duration`, `estimate_tss`), compliance = `round(tss / planned.tss * 100)` when both are positive. Unknown `at` → `Err` listing up to 10 available timestamps.

- [ ] **Step 1: Write the failing tests** extending the Task 4 fixture (add `history` with two entries and `tests` with one):

```rust
#[test]
fn rider_profile_has_zones_and_wkg() {
    let (d, _l) = fixture("rp");
    let mut t = Tools::new(Context::new(d, None, None), false);
    let p = t.call("get_rider_profile", &json!({})).unwrap();
    assert_eq!(p["ftp"], 250);
    assert_eq!(p["wPerKg"], 3.68);            // 250 / 68
    assert_eq!(p["zoneWatts"][0], 137.5);     // 55 % of 250
    assert_eq!(p["tests"].as_array().unwrap().len(), 1);
}

#[test]
fn rides_filter_and_summary() {
    // list_rides: count 2; since keeps 1; plan filter keeps 1; limit 1 keeps the newest
    // get_ride_summary: planned.tss is the library estimate and compliance is a number
    // get_ride_summary with "at": "2000-01-01T00:00:00Z" -> Err containing an available timestamp
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --features mcp tools::rider_profile_has_zones_and_wkg`
Expected: FAIL, the tool is unknown.

- [ ] **Step 3: Implement** the three handlers, their catalog entries, and update `rider_profile_has_zones_and_wkg`'s expected `wPerKg` / zone values if the fixture rider differs.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test --features mcp tools::`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/mcp/tools.rs
git commit -m "feat(mcp): add the rider profile and ride history tools"
```

---

### Task 6: Write tools - add_workout and set_next_workout

**Files:**
- Modify: `src-tauri/src/mcp/tools.rs`, `src-tauri/src/builder.rs` (`fn valid_xml_text` → `pub(crate) fn valid_xml_text`), `src-tauri/src/state.rs` (`default_profile`: add `"nextWorkout": null`)

**Interfaces:**
- Consumes: `crate::{free_stem, safe_name, write_bytes}`, `crate::publish::publish_new`, `crate::builder::valid_xml_text`, `library::{inside_root, rel_string, MAX_ZWO_BYTES}`, `state::{now_iso, Store::update}`.
- Produces: `add_workout` and `set_next_workout` in `Tools::call`, listed in `catalog()` only when `self.allow_write`.

**Tool behaviour:**
- `add_workout`: `xml` (string, required), `folder` (string, default `My Workouts`). Checks, in order: `xml.len() <= MAX_ZWO_BYTES`, `valid_xml_text(&xml)`, `zwo::parse(&xml)`; `inside_root(root, folder)` then `create_dir_all`; stem = `safe_name(&workout.name)` (empty → `ai-workout`), `free_stem(dir, &stem, &[".zwo"])`; write the bytes to `dir/.<stem>.zwo.tmp` (`File::create`, `write_all`, `sync_all`), then `publish_new(tmp, final)` and remove the tmp on any failure (fall back to `OpenOptions::create_new` on the final path when `publish::unsupported`); returns `{ "file", "title", "duration", "tss" }`.
- `set_next_workout`: `file` optional. With a file: it must exist in the scan (else tool error `Unknown workout: <file>`); `store.update` sets `profiles[id]["nextWorkout"] = { "file", "at": now_iso() }`. Without: set it to `null`. Returns `{ "nextWorkout": <value> }`. The tool description says the app must be closed (it keeps the profile in memory and would overwrite the change).
- Without `--allow-write`: the catalog has seven tools and calling either returns `CallError::UnknownTool`.

- [ ] **Step 1: Write the failing tests:**

```rust
#[test]
fn write_tools_need_the_flag() {
    let (d, _l) = fixture("wr1");
    let mut ro = Tools::new(Context::new(d.clone(), None, None), false);
    assert_eq!(ro.catalog().len(), 7);
    assert!(matches!(ro.call("add_workout", &json!({ "xml": MINI })), Err(CallError::UnknownTool)));
    let mut rw = Tools::new(Context::new(d, None, None), true);
    assert_eq!(rw.catalog().len(), 9);
}

#[test]
fn add_workout_never_overwrites() {
    // two calls with the same <name> -> "My Workouts/AI Name.zwo" and "My Workouts/AI Name-2.zwo"
    // the first file content is unchanged after the second call
}

#[test]
fn add_workout_rejects_bad_input() {
    // invalid XML -> Err (Failed) containing the parser message
    // xml of MAX_ZWO_BYTES + 1 chars -> Err containing "larger"
    // "folder": "../escape" -> Err containing "escape" or "outside"
}

#[test]
fn set_next_workout_sets_and_clears() {
    // call with a library file -> state.json's profile nextWorkout.file == it, at non-empty
    // call with {} -> nextWorkout is null
    // call with "nope.zwo" -> Err containing "nope.zwo"
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --features mcp tools::write_tools_need_the_flag`
Expected: FAIL (`add_workout` is unknown even with the flag).

- [ ] **Step 3: Implement** the two handlers, the gating in `catalog` / `call`, the `pub(crate)` visibility changes and the `nextWorkout` default.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test --features mcp tools::`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/mcp/tools.rs src-tauri/src/builder.rs src-tauri/src/state.rs
git commit -m "feat(mcp): add opt-in add_workout and set_next_workout write tools"
```

---

### Task 7: The binary - main, run_stdio, end-to-end test

**Files:**
- Create: `src-tauri/src/bin/zwotrainer-mcp.rs`, `src-tauri/tests/mcp.rs`
- Modify: `src-tauri/Cargo.toml` (the `[[bin]]` entry), `src-tauri/src/mcp/mod.rs` (`pub fn run_stdio(args: Args) -> Result<(), String>`)

**Interfaces:**
- Consumes: `parse_args`, `Context`, `Tools`, `protocol::serve`.
- Produces: `run_stdio` = build `Context`, `Tools::new(ctx, args.allow_write)`, `serve(std::io::stdin().lock(), std::io::stdout().lock(), &mut tools)` mapped to `Err`.

**`[[bin]]` entry:**

```toml
[[bin]]
name = "zwotrainer-mcp"
path = "src/bin/zwotrainer-mcp.rs"
required-features = ["mcp"]
```

**`main`:** `--help` → `usage()` on stdout, exit 0; `--version` → `zwotrainer-mcp <version>`; `Err(msg)` → stderr and exit 2; `Run(args)` → `run_stdio`, error to stderr exit 1.

- [ ] **Step 1: Write the failing end-to-end test** `src-tauri/tests/mcp.rs` (top: `#![cfg(feature = "mcp")]`):

```rust
#[test]
fn serves_tools_over_stdio() {
    let dir = std::env::temp_dir().join(format!("zt-mcp-e2e-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_zwotrainer-mcp"))
        .args(["--data-dir", dir.to_str().unwrap()])
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped())
        .spawn().unwrap();
    // write: initialize (id 1), initialized, tools/list (id 2); then close stdin
    // read stdout lines: id 1 has capabilities.tools, id 2 has 7 tools
    let _ = std::fs::remove_dir_all(dir);
}
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd src-tauri && cargo test --features mcp --test mcp`
Expected: fails to build the binary / `run_stdio` missing.

- [ ] **Step 3: Implement** `run_stdio`, the `[[bin]]` entry and `main`.

- [ ] **Step 4: Run to verify it passes**

Run: `cd src-tauri && cargo test --features mcp --test mcp`
Expected: 1 passed.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/src/mcp/mod.rs src-tauri/src/bin/zwotrainer-mcp.rs src-tauri/tests/mcp.rs
git commit -m "feat(mcp): add the zwotrainer-mcp binary"
```

---

### Task 8: Queued workout on Home

**Files:**
- Modify: `ui/js/core.js` (export `queuedWorkout`), `ui/js/views/home.js`, `ui/js/actions.js`, `ui/js/i18n/en.js`, `ui/js/i18n/de.js`, `ui/js/i18n/fr.js`, `css/views/home.css` (only if spacing needs it), `scripts/shots/shots.mjs`
- Generated: `docs-site/public/img/home-queued-{dark,light}.webp`

**Interfaces:**
- `queuedWorkout() -> { file, at, info } | null` - `info` is `workoutInfo(file)`; null when there is no queue or the file left the library.
- Actions: `start-queued` (`data-file`) clears `state.nextWorkout`, saves, then `startRide(file, planId)` where `planId` is the plan containing the file when it is the active plan, else `null`; `clear-queued` deletes it, saves and `route()`s.
- i18n keys: `queuedNext` ("Queued for the next session"), `queuedClear` ("Remove from the queue") - German and French in the same style as their neighbours.

- [ ] **Step 1: Add the helper and the card**

`core.js` next to `workoutInfo` (and in the export list):

```js
const queuedWorkout = () => {
  const q = state?.nextWorkout;
  const info = q?.file && workoutInfo(q.file);
  return info ? { ...q, info } : null;
};
```

`home.js`, in `renderHome`, before the hero (reuse the `.upnext` block):

```js
const q = queuedWorkout();
const queued = q && html`<section class="hero card queued">
  <div class="upnext">
    <div class="upnext-info">
      <div class="eyebrow">${tHtml('queuedNext')}</div>
      <h2>${q.info.title}</h2>
      <div class="meta">${fmtDur(q.info.duration)} · TSS ~${q.info.tss}</div>
    </div>
    <div class="upnext-profile">${raw(miniProfile(q.info.profile, bounds(), { width: 420, height: 64 }))}</div>
    <div class="upnext-actions">
      <button class="btn primary big" data-act="start-queued" data-file="${q.file}">${tHtml('startWorkout')}</button>
      <button class="btn ghost" data-act="preview" data-file="${q.file}">${tHtml('details')}</button>
      <button class="btn ghost" data-act="clear-queued" aria-label="${tText('queuedClear')}" title="${tText('queuedClear')}">✕</button>
    </div>
  </div>
</section>`;
```

and interpolate `${queued}` before `${hero}` in the `mount(v, …)` template.

- [ ] **Step 2: Add the actions** in `VIEW_ACTIONS` (`actions.js`, import `library` from `core.js`):

```js
'start-queued': (el) => {
  const file = el.dataset.file;
  const plan = library.plans.find((p) => p.workouts.some((w) => w.file === file));
  delete state.nextWorkout;
  api.saveState();
  startRide(file, plan && plan.id === state.activePlan ? plan.id : null);
},
'clear-queued': async () => { delete state.nextWorkout; await api.saveState(); route(); },
```

- [ ] **Step 3: Add the translations** to `en.js`, `de.js` and `fr.js`, then run:

Run: `node scripts/check-i18n.mjs`
Expected: no output, exit 0.

- [ ] **Step 4: Add the screenshot** to `shots.mjs` after `home` (import or reuse the existing file constants):

```js
{ name: 'home-queued', about: 'Home with a queued workout', rider: (p) => { p.nextWorkout = { file: SSS, at: NOW }; }, async run(s) { await s.open(); } },
```

(`NOW` from `rider.mjs` if not already imported; `SSS` is defined at the top of `shots.mjs`.)

- [ ] **Step 5: Run the screenshot check**

Run: `npx -y -p playwright node scripts/shots/run.mjs home home-queued`
Expected: `home` unchanged; `home-queued` written. Look at the contact sheet in both themes: the queued card sits above the hero, buttons aligned, nothing clipped at 1600 × 1000.

- [ ] **Step 6: Commit** (UI and its strings together; the images with the shot)

```bash
git add ui/js/core.js ui/js/views/home.js ui/js/actions.js ui/js/i18n/en.js ui/js/i18n/de.js ui/js/i18n/fr.js css/views/home.css scripts/shots/shots.mjs docs-site/public/img/home-queued-dark.webp docs-site/public/img/home-queued-light.webp
git commit -m "feat(home): show the queued workout with start and clear actions"
```

---

### Task 9: Docs, sidebar, AGENTS.md and CI

**Files:**
- Create: `docs-site/connections/mcp.md`
- Modify: `docs-site/.vitepress/config.mts` (sidebar under Connections), `AGENTS.md`, `.github/workflows/ci.yml`

**Content of `mcp.md`:** what it is (local stdio MCP server for AI assistants, read-only by default), requirements (the app's data, the binary), building it (`cargo build --features mcp --bin zwotrainer-mcp`), a client config example (`"command": "<path>/zwotrainer-mcp"`, `"args": []`, and with `--allow-write`), the nine tools in a table, where it reads from (`state.json`, workouts folder, active rider, `--profile` / `--workouts-dir` overrides), privacy (no network, no secrets, data only goes to the assistant the rider runs), and the caveat: close the app before `set_next_workout` (or restart after), plus a note that `add_workout` works while the app runs. Use `<Shot name="home-queued" … />` for the queued card.

- [ ] **Step 1: Write the page and the sidebar entry**

`config.mts`, in the Connections sidebar items: `{ text: 'AI assistants (MCP)', link: '/connections/mcp' }`.

- [ ] **Step 2: Update AGENTS.md**
  - Layout: `src/mcp/` (protocol, tools, context), `src/bin/zwotrainer-mcp.rs`, and `ui` notes for `queuedWorkout` / the Home card.
  - Commands: `cd src-tauri && cargo build --features mcp --bin zwotrainer-mcp`, `cd src-tauri && cargo test --features mcp`.
  - Gotchas: one short bullet under "Things that are easy to get wrong" - stdout is protocol only, writes are opt-in and atomic, the app overwrites `nextWorkout` while running.

- [ ] **Step 3: Add the CI step** to the Linux job, after the Tests step:

```yaml
      - name: MCP server (feature-gated)
        working-directory: src-tauri
        run: cargo test --locked --features mcp && cargo clippy --locked --all-targets --all-features -- -D warnings
```

- [ ] **Step 4: Verify**

Run: `cd docs-site && npm run build`
Expected: build succeeds, no dead links.

- [ ] **Step 5: Commit**

```bash
git add docs-site/connections/mcp.md docs-site/.vitepress/config.mts AGENTS.md .github/workflows/ci.yml
git commit -m "docs(mcp): document the MCP server and run its tests in CI"
```

---

### Task 10: Full verification

- [ ] **Step 1: Gates**

```bash
cd src-tauri && cargo fmt --check
cd src-tauri && cargo test
cd src-tauri && cargo test --features mcp
cd src-tauri && cargo clippy --all-targets --all-features -- -D warnings
node scripts/check-i18n.mjs && node scripts/check-css.mjs && node scripts/check-html.mjs && node --test scripts/*.test.mjs
cd docs-site && npm run build
```

Expected: all green. `cargo test` (no feature) does not compile the MCP code.

- [ ] **Step 2: Screenshots**

Run: `npx -y -p playwright node scripts/shots/run.mjs`
Expected: only `home-queued` differs from the previous run; everything else `unchanged`.

- [ ] **Step 3: Push and open the PR** (after the owner approves the plan)

The checkout's remotes point at forks, so confirm the push remote first; then:

```bash
git push -u <remote> feature/mcp-server
gh pr create --repo steffenr/zwo-trainer --base develop --title "MCP server for AI assistant integration" --body "Closes #82. ..."
```
