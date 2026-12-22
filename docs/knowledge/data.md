# Rider data and integrations

**Scope** — Profile persistence, recovery, sync, activity files and uploads.

**Related knowledge** — [Entry point](../../AGENTS.md) · [State ownership](../../docs-site/development/architecture.md#state) · [Ride recording](ride.md#recording) · [Security boundaries](../../docs-site/development/architecture.md#security-surface)

## Rules and decisions

### Profiles and recovery

The UI edits the active profile and calls `api.saveState()`. Apply the fresh app summary after Rust changes profiles or syncs. Preserve unknown fields. For additive changes, supply defaults in [state.rs](../../src-tauri/src/state.rs) and tolerate missing keys in the UI. Breaking changes require a schema version bump and migration in `Store::build`, called by `Store::load`.

`Store::update` holds a lock file while it rewrites `state.json`, because the MCP server can write to it too. The app continues without the lock after two seconds so a stuck process cannot block saving a ride.

Use `write_json` for state and `write_bytes` for activity data. Sync the temporary file before renaming. Preserve a damaged JSON object as `<name>.corrupt-<unix>` before creating defaults. Refuse writes when the file cannot be read or moved aside.

Keep credentials per profile in `secrets.json`. Apply owner-only access before rename (0600 on Unix, best-effort Windows ACL via `icacls`). Never log or sync secrets.

### Sync

[Sync](../../src-tauri/src/sync.rs) serializes runs. Read the folder before taking the store lock, merge under the lock and perform file writes afterwards. Surface failed writes so the next run can retry. Keep devices, workout root, Garmin folder, update preferences and compact geometry local.

- Start with the newer profile. Merge plan entries by latest timestamp per workout and bests by higher power per duration. Retain deletion tombstones.
- Merge the queued workout by its own time, since [the MCP server](mcp.md#writing) sets it without changing the profile's `updatedAt`.
- Union history by time and file without a cap. Merge tests by timestamp. Carry FTP from a later applied test only if the newer profile has never seen it. Otherwise a manual FTP correction could be lost.
- Accept valid profile IDs only. Ignore cloud conflict filenames. Block unreadable, malformed, oversized and pending placeholder profiles from overwrite, deletion and tombstoning. On first sync with pending or blocked files, hold pristine profiles back and leave `lastSync` unset.

### FIT files

[Ride summaries](../../ui/js/ride/summary.js) store the workout, plan, timestamps, statistics, FIT path and upload outcomes in history. Relocate paths to the receiving machine. Only copy missing FIT files atomically. Check the 100 MiB limit and `.FIT` header at bytes 8–11 before importing from a shared folder. Validate activity paths in [Rust commands](../../src-tauri/src/lib.rs) before export or upload.

Preserve both [FIT encodings](../../src-tauri/src/fit.rs), CRC and local message definitions. The Garmin variant identifies as an Edge 500. Store the workout name within 63 bytes. Above 100 steps retain only the name. Power targets use watts plus 1,000.

### Integrations

[Garmin](../../src-tauri/src/garmin.rs) owns password and MFA entry. Read only the service ticket. Keep IPC restricted to the main window. Preserve the sign-in navigation scheme checks. Host pinning here would also block embedded identity and captcha frames because the handler cannot distinguish them.

The owner approved downloading the OAuth consumer pair once per sign-in (issue #40). Retain it for refreshes in the rider's secrets. Changing this exception requires an owner decision. Never copy, bundle or commit another application's client IDs or secrets.

[Services](../../src-tauri/src/services.rs) supports Intervals.icu with a personal API key and manual COROS Training Hub ZIP import. Preserve the decision to exclude partner-only integrations and a direct Strava API flow. Keep service modes in rider settings, credentials under `svc:<id>` in secrets and outcomes in `history[].services`.

## Pitfalls

FIT workout names do not reliably set imported activity titles. Use [rideMeta](../../ui/js/connections.js) for upload metadata. Rename the Garmin activity after upload, matching by start time if its ID is delayed. Partner sync to Strava can precede this rename. Choose a free filename for manual exports so existing files survive naming collisions.

## Verification

Run the Rust state, sync, FIT and service tests. Add a test for every merge rule. Exercise malformed remote data, interrupted copies, independent profile edits and path relocation using temporary folders. Use [history paging tests](../../scripts/history-page.test.mjs) when changing history presentation.
