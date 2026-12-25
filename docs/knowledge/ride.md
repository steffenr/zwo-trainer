# Rides and FTP tests

**Scope** — Ride lifetime, targets, recording, measurements, input and compact presentation.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Ride sequence](../../docs-site/development/architecture.md#a-ride-end-to-end) · [Devices](devices.md) · [FIT recording](data.md#fit-files) · [Scheduled tests](planner.md#scheduled-tests)

## Rules and decisions

### Lifecycle

Guard [startRide](../../ui/js/ride/ride.js) while loading and while a ride exists. A double start can leave an orphaned loop sending resistance after the visible ride closes. Defer sync, rider switching and updates for the entire ride.

[Finish](../../ui/js/ride/summary.js) once. While `ending` is set, ignore keys, controls, controller presses and new targets. Release ERG in both finish and close because Discard bypasses finish. Keep the skip option for every plan entry, including planned tests. Always tear down the loop, observers and wake locks, clear the shared ride and restore routing even if window restoration fails.

### Summary image

[Finish](../../ui/js/ride/summary.js) gives the ride a UUID before the FIT save. History retains `rideId` alongside the existing time and file key. Older entries get a [ride ID](../../ui/js/ride/id.js) on their first [Garmin upload](../../ui/js/connections.js). Save it before the upload so Rust can resolve the recording. Keep the rider ID, local start date, resolved theme, language, title, pre-test FTP and zones, power samples and displayed numbers together until rendering completes. Use the existing summary calculations so the card and history agree. Never put samples or image bytes in profile JSON.

[Render](../../ui/js/ride/summary-image.js) once for a saved recording with samples. The completion dialog opens and starts authorized uploads independently. Retry image encoding from the same captured data. Closing the dialog releases its thumbnail without cancelling work or letting a late result change the next ride. Check [both themes and all three languages](../../scripts/shots/summary-image.mjs) against the [layout](../../DESIGN.md#workout-summary-image).

[Photo permission](data.md#automatic-photo-permission) is separate from the short-ride decision. Below 900 rounded seconds, only include a photo if the question named it when the rider confirmed. Keep the remaining automatic destinations in the summary, removing a destination as soon as its manual action starts. This prevents a second transfer after a fast first upload. [Browser scenarios](../../scripts/shots/garmin-auto.mjs) cover both completion orders, immediate Done, Start next and the duration boundary.

[Preview](../../ui/js/components/summary-image.js) hides the summary inside the sticky dialog. Keep it mounted so pending FTP decisions and upload rows survive. Opening another modal ends the summary and releases its handlers. On Back or Escape restore the original scroll position, accessible name and trigger focus. On [history](../../ui/js/views/history.js), update only the affected service controls when an upload finishes. Rebuilding the list discards the original image button and paging.

[Photo controls](../../ui/js/garmin-photo.js) use batched file lengths for quick eligibility. A full read or export can detect a damaged PNG of the expected length. Suppress attachment and retries for that ride until a full read succeeds. Keep the validation result out of profile data. Preserve [confirmed and uncertain photo outcomes](../../scripts/shots/garmin-photo.mjs) and let the rider export a cached preview.

### Trainer control

`Ride.drive()` sends targets each time the target can change. Run it on ticks and immediately after intensity changes, seeks, starts, resumes, shifts and ramp shortening. Keep `render()` free of trainer calls. Cache elements through `q`, `qs` and `qsa` and write only changed values.

Free ride (`p0 === null`) and all-out efforts (`erg: false`) release ERG unless virtual shifting supplies a target. Rate-limit [virtual shifts](../../ui/js/vshift.js) to one target per 900 ms even on button presses. The next eligible tick sends the latest value. Preserve [FTMS clamping, deduplication and retries](devices.md#ftms-control).

### Recording

The loop ticks every 250 ms and records at 1 Hz. Keep as many samples as `ridden` rounds to, because the FIT timer and TSS count samples while history and the image show `ridden`. Recording both ends of a workout once made a 53 s ride count 54 s. Fill the seconds after `lastSec` when the webview throttles ticks. Use [recordingFill](../../ui/js/ride/recording.js) to keep sample timestamps one second apart even during fast-forward. Seeking resets `lastSec` to the landing second minus one so skipped time produces no samples.

Capture each second’s segment, measurement tag and unrounded target watts with [recordedStep](../../ui/js/ride/recording.js). Keep the timing of intensity changes until the next tick so it can fill earlier seconds at the previous intensity. A seek or pause discards that pending timing. Never rebuild targets at finish from the final workout and intensity. A shortened ramp can change the workout, and rounding watts can change the [zone](../../scripts/zone-bands.test.mjs). Virtual gears and all-out pacing supply no prescribed target. The target stays out of the FIT samples.

### FTP measurements

[Evaluation](../../ui/js/tests.js) uses tagged samples only. Require at least 95% of the measured effort and return an incomplete result otherwise. Using the best interval of the whole ride can include warm-up or recovery.

Skip auto-pause during measured segments. Route every seek through `go()`. Block skipping within measured efforts and snap jumps into a block to its start going forward or end going backward. Accumulate pacing per effort while recording. A failed ramp replaces the remaining steps with a five-minute cooldown. Stop during that cooldown goes directly to results.

### Compact view

Keep one Ride and one native window. [CompactView](../../ui/js/compact.js) serializes transitions. Change CSS only after successful native resize. Preserve the [window snapshot](../../src-tauri/src/ride_window.rs), restore maximization and keep compact geometry machine-local. Drop remembered positions off all connected displays. On leave, retry a failed restore once and recover a resizable full window even if that fails.

Follow [layout limits](../../DESIGN.md#layout). Bar and column sizes do not overlap. Switch limits before resizing and suppress intermediate layout constraints during transitions. Rebuilding the ride on resize would reset its state. Fit text with `fitTexts()` only when a value's length changes or on resize, shrinking to the `data-fit` floor; switch transitions off while measuring (`.fit-measuring`) so reduced motion cannot skew the measurement. Update the graph's position line separately and reuse actions across duplicate controls.

### Interaction

Give keyboard-focused controls, radios and tabs their native Space and Enter behaviour. Preserve play/pause after a pointer click. Track pointer focus explicitly because `:focus-visible` can change on keydown. Suppress shortcuts during dialogs and popovers. Keep Ctrl/Cmd+C available for copy.

[Coach cues](../../ui/js/ride/coach.js) prioritize workout messages, pacing, cadence and hard segments in that order. `settings.coachHints` turns automatic hints off. Keep hysteresis and the four-second minimum held on the ride in wall-clock time (`ride.cz`). Decode [sound cues](../../ui/js/sound.js) when the ride opens and fall back to the plain beep until decoding succeeds or fails. Detect note starts after decoding to account for MP3 decoder delay. Play one note per countdown tick so pausing or seeking cancels future cues. Play the end chime only after reaching the end of a non-test workout. Use MP3 assets that require no in-app attribution and record their source in the README.

## Pitfalls

A hidden webview can miss ticks even with background throttling disabled. Check recording independently of rendering. Use the actual target or free-ride state in compact mode. Estimated test FTP can differ from the live target.

## Verification

Run the [recording](../../scripts/ride-recording.test.mjs), [FTP](../../scripts/ftp-tests.test.mjs), [end choices](../../scripts/ride-end.test.mjs), [shifting](../../scripts/vshift.test.mjs) and [sound](../../scripts/sound.test.mjs) tests as relevant. For compact changes run [transition tests](../../scripts/compact-ride.test.mjs) and the [browser fit check](../../docs-site/development/testing.md#browser-tests), including text-only changes.
