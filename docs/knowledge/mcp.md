# MCP server

**Scope** — The optional `zwotrainer-mcp` binary that gives AI assistants access to workouts, plans and rides.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Library paths](library.md#paths-and-scanning) · [Profiles and sync](data.md#sync) · [User guide](../../docs-site/connections/mcp.md)

## Rules and decisions

### Process and protocol

The server is a separate stdio binary behind the `mcp` Cargo feature (issue #82). It adds no network access, Tauri command or permission. Send only protocol messages to stdout and diagnostics to stderr.

[protocol.rs](../../src-tauri/src/mcp/protocol.rs) is written by hand to avoid a dependency. Keep it behind `serve()` and `Handler` so [the tools](../../src-tauri/src/mcp/tools.rs) stay independent of it. Report an unknown tool as a protocol error and a bad argument as a tool error the assistant can read. Reject unknown argument names, because ignoring a typo would run the tool with a default.

Keep `default-run` in [Cargo.toml](../../src-tauri/Cargo.toml). `cargo tauri dev` calls a bare `cargo run`, which cannot choose between two binaries.

### Reading

The server opens the app's own `state.json` and workouts folder, and the app may be running. Keep `APP_IDENTIFIER` in [state.rs](../../src-tauri/src/state.rs) in step with `tauri.conf.json`.

- Read riders through `Store::profile`. It never creates, moves or repairs a file. Missing or damaged data is an error, so an assistant never plans with a default rider's numbers.
- Scan with `Cache::read`. `Cache::scan` restores recovery files, which can break a workout save in progress in the app.
- List the ride fields an assistant receives. History entries also hold local paths and upload records.

### Writing

Offer write tools only with `--allow-write`.

- `add_workout` resolves its folder through `inside_root`, publishes a new file and never replaces one. Reject hidden folders and workouts without steps, since the app would not show or start them. Reject plan folders, since another file changes the plan's length and progress.
- `set_next_workout` writes `nextWorkout: { file, at }` through `Store::update_existing`, which requires the lock file shared with the app. Leave `updatedAt` alone. Changing it would make old settings on this computer win the next sync.
- An emptied queue keeps its time as `{ file: null, at }`, so [sync](../../src-tauri/src/sync.rs) can tell it from a queue it has not seen.

The app clears the queue in `openRide` in [ride.js](../../ui/js/ride/ride.js), once the ride is on screen. Every way to start a ride passes through it.

## Pitfalls

A running app keeps the profile in memory and replaces a newly queued workout with its next save. Tell riders to close the app before queueing.

## Verification

Run `cargo test --locked --features mcp` and Clippy with `--all-features`. A default build compiles neither the server nor its tests. Run the [queue check](../../scripts/shots/queued-ride.mjs) after changing how rides start, using the [browser instructions](../../docs-site/development/testing.md#browser-tests).
