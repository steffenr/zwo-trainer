# MCP server

**Scope** — The MCP server in the app binary (`zwotrainer mcp`) that gives AI assistants access to workouts, plans and rides, and its Settings switch.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Library paths](library.md#paths-and-scanning) · [Watching the folder](library.md#watching-the-folder) · [Profiles and sync](data.md#sync) · [User guide](../../docs-site/connections/mcp.md)

## Rules and decisions

### Process and protocol

The server speaks stdio (issue #82). MCP clients start the servers they use, so it can't live inside the running app. [main.rs](../../src-tauri/src/main.rs) hands `zwotrainer mcp …` to [mcp::main](../../src-tauri/src/mcp/mod.rs) before Tauri starts, so releases ship it without a sidecar, extra signing or version drift. The `mcp` feature is on by default. The development binary `zwotrainer-mcp` calls the same function. The server adds no network access or permission. Send only protocol messages to stdout and diagnostics to stderr.

Release builds on Windows use the GUI subsystem. Clients connect pipes for stdin and stdout, which such a process can use, but `--help` typed in a console prints nothing there.

### Access

The rider allows access, changes and changes to existing plans in Settings → App ([settings.js](../../ui/js/views/settings.js)) through `mcp_status` / `mcp_prefs` in [lib.rs](../../src-tauri/src/lib.rs). The choice is the machine-local root key `mcp: { enabled, write, edit }` in `state.json`, like `updates`, and isn't synced: the server runs on this computer. All are off by default. `write` never holds without `enabled`, and `edit` never without `write` ([McpAccess](../../src-tauri/src/state.rs)).

The server refuses to start without access, so the client shows why. [Tools](../../src-tauri/src/mcp/tools.rs) read the setting again on every request: turning something off applies to a connected assistant, so no restart is involved anywhere. A write call while changes are off is a tool error naming the setting rather than an unknown tool, since a client may still list the tool from earlier. `--allow-write` is still parsed so older configurations keep working, but grants nothing.

`mcp_status` builds the configuration Copy setup puts on the clipboard. Use the running executable, or `$APPIMAGE` for an AppImage, whose executable sits in a mount that moves on every start.

[protocol.rs](../../src-tauri/src/mcp/protocol.rs) is written by hand to avoid a dependency. Keep it behind `serve()` and `Handler` so [the tools](../../src-tauri/src/mcp/tools.rs) stay independent of it. Report an unknown tool as a protocol error and a bad argument as a tool error the assistant can read. Reject unknown argument names, because ignoring a typo would run the tool with a default.

Keep `default-run` in [Cargo.toml](../../src-tauri/Cargo.toml). `cargo tauri dev` calls a bare `cargo run`, which cannot choose between two binaries.

### Reading

The server opens the app's own `state.json` and workouts folder, and the app may be running. Keep `APP_IDENTIFIER` in [state.rs](../../src-tauri/src/state.rs) in step with `tauri.conf.json`.

- Read riders through `Store::profile`. It never creates, moves or repairs a file. Missing or damaged data is an error, so an assistant never plans with a default rider's numbers.
- Scan with `Cache::read`. `Cache::scan` restores recovery files, which can break a workout save in progress in the app.
- List the ride fields an assistant receives. History entries also hold local paths and upload records.

### Writing

Offer write tools only while the rider allows changes.

- `add_workout` resolves its folder through `inside_root`, publishes a new file and never replaces one. Reject hidden folders and workouts without steps, since the app would not show or start them. Reject plan folders, since another file changes the plan's length and progress.
- `create_plan` is the only way to write a new plan. It stages every file in a hidden `.plan-<uuid>` folder, which the scanner skips, then publishes it with `publish_new`, like the app's [plan builder](../../src-tauri/src/plan.rs). So a plan appears whole or not at all, and an existing folder is never changed. Staging writes still wake the [folder watch](library.md#watching-the-folder), which filters by file name only; the rescan they cause finds nothing new. Refuse a name that matches an existing plan or collection in any case, since the library may move to a case-insensitive disk. Require at least two weeks numbered from 1 without gaps: fewer weeks scans as a collection, and a gap would count a missing week in progress. Names go through `plan::valid_name`, shared with the plan builder. Every plan gets the [AI-generated mark](library.md#plans-and-collections), so Home can tell it from the rider's own.
- `edit_plan` is the only tool that changes an existing plan ([plan_edit.rs](../../src-tauri/src/plan_edit.rs), issue #89). The app's [Rebalance plan](library.md#rebalancing-a-plan) shares its checks and renames. It has its own permission because riders who allowed new workouts did not agree to changes in a plan they follow.
  - File names hold the schedule and are the key for progress, history, favorites and the queue. Lock every workout that any rider on this computer has one of these for, since riders can share a folder, and read them again right before publishing. Refuse such a name for a new or moved workout too: deleting a file in the app clears only the active rider's entry, so progress can outlive it. Refuse finished plans, collections, My Workouts and links.
  - `plan` checks the whole edit without touching a file. `apply` parks the originals in a hidden `.edit-<uuid>` folder and renames everything into place with `publish_new`; an error takes the renames back. Replaced and removed originals go to the Trash last and as one folder, so that step can't half succeed. Check that the folder is gone before cleaning up, and never delete parked originals.
  - Require a free day only for moved and added workouts, and refuse only new gaps between weeks. Imported plans may put a whole week on day 1, start at week 0 or skip a week.
  - Give moved files a new modification time. The scan's cache compares path and time, and files unpacked together share one, so two swapped workouts would show each other's old content.
  - Use the `NsFileManager` method for the Trash on macOS. The crate's default controls the Finder, which asks for permission on behalf of the assistant.
- `set_next_workout` writes `nextWorkout: { file, at }` through `Store::update_existing`, which requires the lock file shared with the app. Leave `updatedAt` alone. Changing it would make old settings on this computer win the next sync.
- An emptied queue keeps its time as `{ file: null, at }`, so [sync](../../src-tauri/src/sync.rs) can tell it from a queue it has not seen.

The app clears the queue in `openRide` in [ride.js](../../ui/js/ride/ride.js), once the ride is on screen. Every way to start a ride passes through it.

## Pitfalls

A crash while `edit_plan` renames files can leave originals in the hidden `.edit-<uuid>` folder in the workouts folder. Nothing deletes them, but they have to be moved back by hand. The server also can't see a ride in progress or progress another computer hasn't synced yet. Sync merges progress by file name but doesn't carry workout files, so the user guide asks riders to copy an edited plan to their other computers.

A running app keeps the profile in memory and replaces a newly queued workout with its next save. Tell riders to close the app before queueing.

## Verification

Run `cargo test --locked`. [tests/mcp.rs](../../src-tauri/tests/mcp.rs) starts both binaries over stdio, with access off and on. Run Clippy with `--all-features` too. Run the [Settings check](../../scripts/shots/settings-mcp.mjs) after changing the switches, and the [queue check](../../scripts/shots/queued-ride.mjs) after changing how rides start, using the [browser instructions](../../docs-site/development/testing.md#browser-tests).
