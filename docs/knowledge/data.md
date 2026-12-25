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

### Garmin results across computers

[Shared Garmin results](../../src-tauri/src/garmin/shared.rs) supplement the whole-row history merge and stale profile saves. Keep a verified FIT association and a matching `history[].garmin.photo` receipt by profile, ride UUID, account and activity. Keep a verified upload over an offline error or a stale copy of the same timestamped import. Keep a confirmed photo with its original destination even if a later FIT import fails verification. A profile save cannot supply new proof. Require the local upload record for a changed target. Write the confirmed photo to the original profile after the local receipt, without advancing the timestamp that decides unrelated settings. Recover an interrupted profile write when reading local photo status.

Validate associations and confirmed receipts on both sides of sync. Keep PNG paths, job records and failures local. Discard signed links. A shared association can support a manual attachment on the recording computer after checking the signed-in account and activity owner. Match the [activity detail](https://github.com/matin/garth/blob/f99159a15c4c9463ce215a60ba9f7cb21f94a3b7/tests/data/cassettes/test_activity_get.yaml#L127-L159) against the original local FIT stem, UTC first record, timer seconds and cycling type. When two unconfirmed destinations disagree, sync a random conflict UUID in the verification record. Only a native recheck of that conflict on the uploading computer can resolve it. Save the verified result with the same UUID so another sync can distinguish it from both stale copies. [Two-device tests](../../src-tauri/src/garmin/sync_tests.rs) cover stale saves, Windows paths, rejected metadata, and the FIT and photo request counts.

### FIT files

[Ride summaries](../../ui/js/ride/summary.js) store the workout, plan, timestamps, statistics, FIT path and upload outcomes in history. Relocate paths to the receiving machine. Only copy missing FIT files atomically. Check the 100 MiB limit and `.FIT` header at bytes 8–11 before importing from a shared folder. Validate activity paths in [Rust commands](../../src-tauri/src/lib.rs) before export or upload. Save and upload FIT files through an activities folder that the rider moved and linked back, because a rejected save loses the recording. Workout images and Garmin photo records reject linked folders.

Calculate a ride's power figures only in [`power_metrics`](../../src-tauri/src/fit.rs); the UI gets them through `ride_metrics`, apart from the save so that a failed FIT write keeps them. A second calculation in JavaScript once disagreed with the files ([#93](https://github.com/steffenr/zwo-trainer/issues/93)). The [rules](../../docs-site/how-it-works/recording.md#power-and-training-load) keep 0 W (coasting) apart from a missing reading (dropout).

Preserve both [FIT encodings](../../src-tauri/src/fit.rs), CRC and local message definitions. The Garmin variant identifies as an Edge 500. Store the workout name within 63 bytes. Above 100 steps retain only the name. Power targets use watts plus 1,000.

### Local workout images

[Image storage](../../src-tauri/src/activity_image.rs) resolves a unique history row by rider and ride UUID. Keep its ownership record in `activities/<rider>/<ride UUID>.image.json` on the recording computer. The PNG and the two FIT files share the first free stem across all three extensions. A FIT failure uses the ride UUID with a collision suffix if needed. Validate the FIT path and save checksums of both FIT variants when reserving the stem. For local uploads compare the bytes actually sent against those checksums. For a synced association, verify the local FIT checksum before comparing its recorded times to Garmin. Afterward resolve only the local record by rider and ride UUID because a profile edit on another OS can change the history path.

Begin while the original rider is active. The pending record authorizes one late save by token after the rider leaves the dialog. Stage the PNG and record writes outside the profile lock. Check the original token and destination again under the lock before renaming. Publish the checksum with the token before the PNG, then retire the token. If interrupted, the same token can retry only while the PNG is missing. A completed file stays readable by checksum. Keep the token, failure state, PNG and samples out of profile JSON.

Sync copies only FIT files. A synced deletion checks the original local record and checksum before removing an internal image. Process committed local tombstones outside the profile lock. Keep the record on a read or deletion error so the next sync can retry after restart. Return the updated app state with `sync.lastError` set to `imageCleanupFailed` so [Settings](../../ui/js/views/settings.js) shows the error in the current language and the deleted profile stays gone.

Check up to 50 local records and file lengths per history request. Verify the checksum and decode the image on open. The 32 MiB local limit accommodates a 2160 × 2160 RGBA image even with poor compression. Linking the already locked `png` decoder into the app may increase binary size, but it checks compressed data and chunk integrity without a custom parser or another image framework.

The [native export](../../src-tauri/src/activity_image.rs) suggests a bounded UTF-8 name from the recorded `startDate` and title. Treat synced values as untrusted. Recheck the active rider and image after Save As returns. If the file vanished during preview, only accept the open PNG on an explicit retry and match its checksum to the local record. Export never recreates internal files. Publish a synced temporary file with a hard link in the destination directory to prevent overwrite races. On unsupported volumes report a save failure and let the rider choose another folder.

### Integrations

[Garmin](../../src-tauri/src/garmin.rs) owns password and MFA entry. Read only the service ticket. Keep IPC restricted to the main window. Preserve the sign-in navigation scheme checks. Host pinning here would also block embedded identity and captcha frames because the handler cannot distinguish them.

The owner approved downloading the OAuth consumer pair once per sign-in (issue #40). Retain it for refreshes in the rider's secrets. Changing this exception requires an owner decision. Never copy, bundle or commit another application's client IDs or secrets.

[Services](../../src-tauri/src/services.rs) supports Intervals.icu with a personal API key and manual COROS Training Hub ZIP import. Preserve the decision to exclude partner-only integrations and a direct Strava API flow. Keep service modes in rider settings, credentials under `svc:<id>` in secrets and outcomes in `history[].services`.

### Garmin activity verification

[Garmin uploads](../../src-tauri/src/garmin.rs) keep the original FIT result, link and optional approximate rename target separate from `history[].garmin.verification`. A verified association records ride UUID, account ID, activity ID and basis (`direct` or `exact`). The native upload record in `activities/<rider>/<ride UUID>.garmin.json` stays local. A profile, browser import or duplicate alone cannot prove who uploaded a ride. Rechecking uses the active rider's history and local upload record. The UI supplies only the ride UUID. Keep a pending receipt with FIT timing or a confirmed receipt with an activity and basis. Record a duplicate only if it matches the confirmed account and activity. An unavailable profile lookup can be retried. A contradictory account or missing import owner invalidates the receipt, so switching accounts cannot restore it.

- Garth's [profile](https://github.com/matin/garth/blob/f99159a15c4c9463ce215a60ba9f7cb21f94a3b7/tests/cassettes/test_user_profile.yaml#L19-L22), [upload](https://github.com/matin/garth/blob/f99159a15c4c9463ce215a60ba9f7cb21f94a3b7/tests/cassettes/test_upload.yaml#L117-L124) and [search](https://github.com/matin/garth/blob/f99159a15c4c9463ce215a60ba9f7cb21f94a3b7/tests/data/cassettes/test_activity_list.yaml#L16-L46) fixtures relate numeric `profileId`, `detailedImportResult.owner` and `ownerId`. Require agreement. For a single [successful import](https://github.com/cpfair/tapiriik/blob/ee0153818981863e19750d59727d77363e5a37fe/tapiriik/services/GarminConnect/garminconnect.py#L555-L573), use `internalId`. A [duplicate](https://github.com/La0/garmin-uploader/blob/138461df6f45d5960395b8294725766360fc6f6a/garmin_uploader/api.py#L175-L193) must match the original account and confirmed activity.
- With empty success and failure arrays, compare the [uploaded FIT](../../src-tauri/src/fit.rs) first record's UTC second and record count against `startTimeGMT` and [timer duration](https://github.com/cpfair/tapiriik/blob/ee0153818981863e19750d59727d77363e5a37fe/tapiriik/services/GarminConnect/garminconnect.py#L398-L407). Require a unique exact match with [cycling or indoor cycling](https://github.com/pe-st/garmin-connect-export/blob/7bb17ab2d99a6c0942f00071983ab4742d17cc2c/json/activityTypes.json#L11-L13). Check up to six times during upload and once per explicit recheck. The local date range spans the UTC date and both adjacent days to cover time zones. Reject a full page because another page might contain a match.
- [Synthetic requests](../../src-tauri/src/garmin/verification_tests.rs) and the [browser scenario](../../scripts/shots/garmin-activity.mjs) cover these contracts. The unofficial interface still needs an authorized live check of stable account identifiers, ownership fields, delayed processing, pause handling, time precision and sport mapping for both FIT variants. Keep exact comparisons. Identical metadata alone cannot rule out every unrelated import.

Requests can refresh the same expired login at once. [Save the first bearer](../../src-tauri/src/lib.rs) and let later requests use it. Reject a late refresh only if the OAuth1 login changed.

### Automatic photo permission

[Automatic photos](../../ui/js/garmin-choice.js) start with the first verified FIT for new and existing riders. Treat a missing `autoImage` as enabled. Save checkbox changes with `autoImage` and `imageChoiceAt` (milliseconds since the epoch) in one profile write. Keep `imageNoticeSeen` as the sync marker for explicit choices, including on older installations. It no longer gates uploads. Keep [the latest decision](../../src-tauri/src/garmin/shared.rs) across stale writes and sync, preferring disabled on ties. A different setting can change on another machine after a rider disables photos.

[Connections](../../ui/js/connections.js) may initiate a photo only for the specific authorized FIT. Check the preference at upload time and wait for both the saved PNG and verified result. A later preference change, activity recheck or sync cannot grant permission to an earlier upload. Only an in-memory request for that same pending import can continue after an explicit activity recheck or a successful image retry. Save the FIT result natively against its original rider and ride even if a profile refresh replaced the UI history objects. Invalidate pending requests on sign-out, Off or disable. [Rust](../../src-tauri/src/garmin/photo.rs) rechecks the account, local upload and same saved choice before retrying. [Recovery tests](../../src-tauri/src/garmin/recovery_tests.rs) cover disabling and re-enabling during a retry delay. A local per-rider revocation UUID in state.json invalidates native jobs when Garmin is switched Off, even if it is switched back before the delay ends.

### Garmin activity photos

[Photo uploads](../../src-tauri/src/garmin/photo.rs) resolve the original PNG and the verified FIT association by active rider and ride UUID. Require the FIT path from the original image record even for a local upload because sync can change the history path before upload. Cache the signed-in social profile ID with the Garmin login for offline eligibility checks. For an older login without a cached ID, manual attachment to a synced activity can obtain it before reserving a send. Check it again over the network and require the activity detail's numeric `userProfileId` and `activityId` to match before posting. See the [public detail fixture](https://github.com/matin/garth/blob/f99159a15c4c9463ce215a60ba9f7cb21f94a3b7/tests/data/cassettes/test_activity_get.yaml#L127-L159).

The [reference client](https://github.com/cyberjunky/python-garminconnect/blob/453af06231796c7b8c170a34d85a36e5d77f6b14/garminconnect/api/activities.py#L636-L700) sends multipart `file` to the unofficial `POST /activity-service/activity/{activityId}/image` endpoint. Use `image/png`, a generic filename and at most 10,000,000 bytes. Keep the [32-digit hexadecimal image ID](https://github.com/cyberjunky/python-garminconnect/blob/453af06231796c7b8c170a34d85a36e5d77f6b14/docs/API_ENDPOINTS.md#L287-L288). Never persist or log the signed URLs.

Garmin provides no known idempotency guarantee. Disable redirects and transport retries for the photo session, including its identity checks. Leave the existing FIT transport unchanged. Reserve `activities/<rider>/<ride UUID>.photo.json` atomically before sending. A hard link publishes a fully written record only if the destination is free. If the file system lacks hard links, fail before sending. A missing receipt after the POST may mean the upload succeeded. Preserve the local attempt even if the response or receipt write fails, so a restart cannot repeat it. The [loopback tests](../../src-tauri/src/garmin/verification_tests.rs) use synthetic requests. The [reference report](https://github.com/cyberjunky/python-garminconnect/pull/482) covers a live PNG upload in another client. zwoTrainer still needs separate authorized verification.

### Photo recovery

Hold an OS file lock on the stable `.photo.lock` neighbour while checking, replacing a reservation or sending. A crash releases the lock and leaves the reservation for inspection. Use the same originating rider and ride after a profile switch. Check the current photo setting, login, account, activity and any synced receipt before each subsequent POST. Never start a new job on behalf of an inactive profile.

Only a connection failure before transmission or HTTP 429 permits an automatic retry. Wait 2 then 5 seconds, honouring a longer numeric Retry-After. Stop automatic retries for an unsupported value or a delay over five minutes. Treat an ambiguous timeout, lost response, server error, missing success ID or interrupted publication as unknown.

On an explicit check, compare an exact candidate ID against `metadataDTO.activityImages[].imageId` on the verified activity. An empty list or new ID proves nothing. An inconclusive check issues one review token for the current attempt. The rider must inspect Garmin and confirm absence before retrying. Replace the reservation before sending, invalidating that token. Carry the candidate ID into the replacement reservation. Reconcile it before the manual retry and after every retry delay to catch late confirmations. Incorrect manual confirmation can still create a duplicate.

[Loopback recovery tests](../../src-tauri/src/garmin/recovery_tests.rs) count synthetic requests through retries, interruption, deletion and restart. The [browser scenario](../../scripts/shots/garmin-recovery.mjs) covers keyboard confirmation, Start next and late status changes.

## Pitfalls

FIT workout names do not reliably set imported activity titles. Use [rideMeta](../../ui/js/connections.js) for upload metadata. Rename the Garmin activity after upload, matching by start time if its ID is delayed. Partner sync to Strava can precede this rename. Choose a free filename for manual exports so existing files survive naming collisions.

## Verification

Run the Rust state, sync, FIT and service tests. Add a test for every merge rule. Exercise malformed remote data, interrupted copies, independent profile edits and path relocation using temporary folders. Use [history paging tests](../../scripts/history-page.test.mjs) when changing history presentation.
