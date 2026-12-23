# MCP server for AI assistant integration (issue #82)

## Intent

Riders already ask AI assistants about training, but the assistant cannot see
what is in zwoTrainer. An optional, local MCP server gives it the real library,
plans, rider profile and ride history - and, when explicitly allowed, lets it
add workouts and queue the next session - so no data has to be copied by hand.
The GUI does not need to be running.

## Goals

- A stdio MCP server over the rider's real data, read-only by default:
  `list_workouts`, `get_workout`, `list_plans`, `get_plan_progress`,
  `get_rider_profile`, `list_rides`, `get_ride_summary`.
- Two write tools, only with an explicit opt-in (`--allow-write`):
  `add_workout` (save an AI-generated ZWO into the workouts folder) and
  `set_next_workout` (queue one workout for the next session, shown on Home).
- Reuse the existing Rust code: `zwo.rs` (the only parser), `library.rs`
  (scan, load, path guard), `state.rs` (state.json, library root, app data dir),
  `builder.rs` validation and `publish.rs`-style exclusive writes.
- No new crate: the MCP subset we need is small, so the protocol is hand-rolled
  and isolated in one module.
- The app build stays unchanged: the MCP server is a separate binary target.

## Non-goals

- No HTTP transport, no listener, no resources/prompts, no auth.
- No sidecar bundling in this change (the docs explain how to build it).
- No new Tauri commands, no new plugin permissions, no changes to
  `capabilities/`.
- The only GUI change is the queued-workout card on Home (needed by
  `set_next_workout`).

## Decisions

### Where the server lives: stdio binary in the existing crate

`src-tauri/src/bin/zwotrainer-mcp.rs` (thin `main`) plus `src-tauri/src/mcp/`
in the library, behind `#[cfg(feature = "mcp")]`.

Alternatives considered: a separate workspace crate (more structure, needs a
workspace and path dependencies for one binary) and an MCP listener inside the
running Tauri app (needs the app running, a port, new permissions; contradicts
the issue and the security model). The same-crate binary reuses the parser and
store with no restructuring.

### Protocol: hand-rolled JSON-RPC 2.0 over stdio

The server implements the tools-only subset: newline-delimited JSON framing,
the legacy `initialize` lifecycle (every MCP client speaks it; 2026-07-28
clients fall back to it from `server/discover`), `notifications/initialized`,
`ping`, `tools/list` and `tools/call`, with the standard JSON-RPC error codes.

Why not the official `rmcp` crate: it is the right tool for the full protocol
matrix, but this server only ever exposes tools over stdio. A minimal rmcp stdio
server measured 1.36 MB against 344 KB for a no-tokio probe (same release
profile, macOS arm64), and it would add rmcp, tokio-util and schemars to the
dependency graph of the app's crate for one binary. The repo's "no new crates
without a strong reason" rule wins while the scope stays local stdio tools.

The protocol lives in `mcp/protocol.rs` behind
`dispatch(method, params) -> Result<Value, RpcError>`, so swapping in rmcp
later (if HTTP transport, auth, resources/prompts or tasks are ever wanted)
touches one file and no tool. Adding more tools - write tools included - never
changes this calculus.

### Data source: state.json and the workouts folder, read directly

The server opens the same files the app uses:

- data dir: Tauri's app data dir, `dirs::data_dir()/dev.steffenr.zwotrainer`
  (`state::default_data_dir()`, the identifier kept in sync with
  `tauri.conf.json`), overridable with `--data-dir`.
- profile: the active rider from `state.json`, overridable with
  `--profile <id|name>`.
- library root: the rider's `settings.zwoDir`, overridable with
  `--workouts-dir`.

Reads are safe next to a running app: state writes are atomic renames and the
library cache invalidates by mtime; every call reloads state.json.
`secrets.json` is never read.

### Writes: opt-in, atomic, never overwriting

- `--allow-write` registers `add_workout` and `set_next_workout`; without it
  they are not listed at all and calls are rejected. The default stays
  read-only.
- `add_workout` validates the XML (`MAX_ZWO_BYTES`, XML 1.0 characters,
  `zwo::parse` - the same parser the library scan uses), then writes it into
  the library root with an exclusive, atomic write (tmp + fsync + rename) and a
  never-reused file name (`free_stem`). Optional `folder` (default
  `My Workouts`, e.g. `My Workouts/AI` for an AI collection), path-checked with
  `inside_root`. A new file is safe while the app runs: the next scan picks it
  up.
- `set_next_workout` writes `nextWorkout: { file, at }` into the active
  profile with `Store::update` (locked, atomic). The app keeps its profile in
  memory and saves it back on its next change, so this write can be lost while
  the app is running: the tool description and docs say to use it with the app
  closed (or restart afterwards). Removing the queue is the same tool without a
  file.

### Queued workout on Home

`state.nextWorkout` is a profile field (`null` by default). Home shows a queued
card above the plan hero when the file still exists in the library: title,
duration, TSS, Start, Details and a clear button. Starting it clears the queue
and starts the ride (with the active plan id when the workout belongs to the
active plan, so progress is marked as usual).

## Tools

All tools return compact JSON as text content. A bad argument is a tool error
(`isError: true`) with a plain message; an unknown tool is a JSON-RPC
invalid-params error.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_workouts` | `query?`, `folder?`, `minMinutes?`, `maxMinutes?`, `zone?` (1–5), `favoritesOnly?`, `limit?` (default 50, max 200) | `{ count, workouts: [{ file, title, plan, duration, tss, zone, favorite }] }` |
| `get_workout` | `file` (required) | `{ file, title, plan, week, day, ftp, tss, zoneTime, workout }` from `library::load` + `zwo::estimate_tss` |
| `list_plans` | – | `{ activePlan, plans: [{ id, name, kind, weeks, count, duration, started, finished, done, skipped }] }` |
| `get_plan_progress` | `plan?` (default active) | `{ plan, startedAt, finishedAt, done, skipped, total, next, entries: [{ file, title, status, at }] }` |
| `get_rider_profile` | – | `{ name, ftp, weightKg, wPerKg, maxHr, zones, zoneWatts, bests, tests, activePlan, favorites, nextWorkout }` |
| `list_rides` | `limit?` (default 20, max 200), `since?` (ISO date), `plan?` | `{ count, rides: [{ at, title, plan, doneDuration, avgPower, np, avgHr, maxHr, avgCadence, tss, status, completed }] }` |
| `get_ride_summary` | `at` (ISO timestamp of the history entry) | one history entry + planned workout meta (duration, tss) + compliance (`tss` ratio) when the file is still in the library |
| `add_workout` (write) | `xml` (required), `folder?` | `{ file, title, duration, tss }` |
| `set_next_workout` (write) | `file?` (omit to clear) | `{ nextWorkout: { file, at } | null }` |

`get_ride_summary` keys on `at`, the only stable identifier a history entry
has. A missing entry is a tool error listing the available timestamps.

## Architecture

```
src-tauri/
  Cargo.toml                 [features] mcp = []; [[bin]] zwotrainer-mcp (required-features)
  src/lib.rs                 #[cfg(feature = "mcp")] pub mod mcp;
  src/state.rs               + default_data_dir(), profile(id_or_name)
  src/mcp/mod.rs             Context (data dir, workouts override, profile filter), run_stdio()
  src/mcp/protocol.rs        framing, message parsing, lifecycle, dispatch -> RpcError
  src/mcp/tools.rs           the nine handlers: (Tools, Value args) -> Result<Value, String>
  src/bin/zwotrainer-mcp.rs   main: --data-dir / --workouts-dir / --profile / --allow-write / --help / --version
ui/
  js/views/home.js           queued-workout card
  js/actions.js              start-queued / clear-queued
  js/core.js                 queuedWorkout() helper
  js/i18n/{en,de,fr}.js       queuedNext, queuedClear
  css/views/home.css         queued card tweaks (reuses .upnext)
```

The `main` only parses arguments and calls `zwotrainer_lib::mcp::run_stdio`.
Everything else is in the library, so `cargo test --features mcp` covers it.

## Security

- No network, no secrets; stdio only, and protocol messages are the only
  stdout output (logs go to stderr).
- `inside_root` guards every path that comes from a tool argument.
- Writes are opt-in (`--allow-write`), atomic, and never overwrite an existing
  file.
- The rider's data goes to the assistant process they started, nothing else.

## Testing

- Unit tests per tool in `src/mcp/tools.rs` against a temporary data dir
  (`Store::new`) and a temporary library (small `.zwo` fixtures written in the
  test): filtering, limits, missing files, unknown plan, empty history, profile
  by id and name, write gating, invalid XML, path escape, no overwrite, queue
  set / clear.
- End-to-end tests in `src/mcp/protocol.rs` over a `Cursor`/`Vec<u8>` pair:
  `initialize` → `initialized` → `tools/list` → `tools/call` → error paths
  (unknown method, unknown tool, malformed line).
- UI: the queued card in both themes via the screenshot runner; the existing
  Home shot must be unchanged without a queue.
- Gates: `cargo test --features mcp`, `cargo clippy --all-targets
  --all-features`, `cargo fmt --check`, `node scripts/check-i18n.mjs`, the docs
  build.

## CI and docs

- `.github/workflows/ci.yml`: one extra step running
  `cargo test --locked --features mcp` and clippy with `--all-features` in the
  Linux job.
- New page `docs-site/connections/mcp.md` (setup, tools, read-only default,
  write opt-in, the closed-app caveat) plus the sidebar entry; `AGENTS.md`
  gets the module in the layout, the commands and a short architecture note.

## Implementation plan

See `docs/superpowers/plans/2026-12-21-mcp-server.md`.
