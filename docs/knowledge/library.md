# Workout library and ZWO

**Scope** — Library discovery, folder classification, workout parsing and file-backed descriptions.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Builder saves](builder.md#saving) · [Scheduled tests](planner.md#scheduled-tests) · [Safe markup](ui.md#markup-and-actions)

## Rules and decisions

### Paths and scanning

Treat library files and paths as untrusted. Resolve UI paths through [library::inside_root](../../src-tauri/src/library.rs) before accessing files. Use `Path::join` for native paths and slash-separated relative IDs for stored references. Send user deletions to the Trash.

Preserve modification-time caching and check the 2 MiB ZWO limit before reading. The library may contain thousands of files. A linked directory can point back up the tree, so track resolved folders during traversal. A linked builder workout retains its `built` marker while `linked` restricts editing to a copy.

### Watching the folder

[watch.rs](../../src-tauri/src/watch.rs) watches the scanned root so files added by the MCP server, a file manager or a sync client appear without Rescan. Every `scan_library` call ensures the watch, so a new folder or rider is followed without separate wiring. The watcher only emits `library-changed` after 400 ms without changes; [the UI](../../ui/js/app.js) rescans through the mtime cache instead of the watcher passing file lists, so the scan stays the single source of truth. It ignores reads and hidden files and doesn't follow links, for the same loop reason as the scan.

The UI updates the library data at once but redraws only where that is safe. During a ride it waits until the ride screen closes. In the builder or planner it skips the redraw to keep unsaved state. While a text field in the view has focus it skips the redraw too, and the next search keystroke draws the new data. Keep Rescan in Settings as the fallback for links, network drives and a folder that appears after launch.

### Plans and collections

A folder needs multiple weeks for automatic plan classification. Some converters name every file with week one, even for unrelated workouts. Follow [isPlan](../../ui/js/views/parts.js) in the UI. Rider overrides take priority, followed by active or started plans, then the scanner's classification. Only show week and day labels where meaningful.

A folder may hold a hidden `.zwotrainer.json` naming who made it. The scanner reports `{"source":"ai"}` as the plan's `source` and ignores anything else ([folder_source](../../src-tauri/src/library.rs)); the MCP server's `create_plan` writes it. Keep the mark in the folder: the plan builder's *Self-created* recipes live in the browser's storage, which another process cannot reach and another computer cannot see.

[Sidebar groups](../../ui/js/views/library.js) start expanded. Keep collapsed state local to the session. Toggling a group preserves selection and results. Filter custom workouts by `built` independently of edit eligibility so mixed folders and plans stay visible.

### Rebalancing a plan

[rebalance.rs](../../src-tauri/src/rebalance.rs) proposes better days, and [plan_edit.rs](../../src-tauri/src/plan_edit.rs) checks and saves them under the same locks as the [MCP server's edit_plan](mcp.md#writing). It only moves workouts within their week, because a plan's content and progression are the coach's.

- Workouts that share a day count as undated: converters write day 1 when the source names no day. Dated workouts keep their day unless hard rides are crowded.
- Trading keeps the week's riding days and prefers rides of similar length, since a rider's short days are often short for a reason.
- An order or weekday in the titles is a decision by the coach, so those weeks never trade.
- Send the previewed moves back for saving instead of computing them again. The rider then gets exactly what they confirmed, or an error if files or progress changed since.

### ZWO parsing

[Rust](../../src-tauri/src/zwo.rs) owns parsing for scans, loads and fixtures. [JavaScript](../../ui/js/zwo.js) consumes parsed segments; don't add a JavaScript parser back. Keep TSS, zone limits and classification consistent across both implementations.

- `PowerLow` is the starting value and `PowerHigh` the ending value. Cooldowns descend.
- Expand `IntervalsT` into on/off segments with repetition metadata.
- Clamp element duration to 24 hours and repeats to 1,000. Reject workouts over 48 hours and skip them during scans. Match the limits in the [builder model](../../ui/js/builder/model.js), editor fields and Rust writer.

## Pitfalls

Choose the folder-named Markdown file first, then README.md, then a sole Markdown file. Cap reads at 64 KiB on a UTF-8 boundary. [Description rendering](../../ui/js/markdown.js) escapes untrusted HTML. Preserve code and links before processing emphasis so punctuation inside URLs stays literal. Enforce HTTPS in both the renderer and [open_link](../../src-tauri/src/lib.rs).

## Verification

Run the Rust library, rebalance and ZWO tests and the [Markdown](../../scripts/markdown.test.mjs), [zone band](../../scripts/zone-bands.test.mjs) [mixed folder](../../scripts/shots/builder-library.mjs) and [rebalance](../../scripts/shots/rebalance.mjs) checks as applicable. After changing parser or scan output, rebuild [screenshot fixtures](../../scripts/shots/fixture/make.mjs) with `node scripts/shots/fixture/make.mjs` and inspect the generated diff.
