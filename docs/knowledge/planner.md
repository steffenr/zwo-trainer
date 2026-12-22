# Training plans

**Scope** — Offline plan setup, previews, swaps, scheduled FTP tests and publication.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Plan design](../../DESIGN.md#plan-builder) · [Generation rules](../../docs-site/development/workout-builder.md#offline-training-plans) · [Publication and recovery](../../docs-site/development/plan-builder.md#publication-and-recovery) · [Workout builder](builder.md)

## Rules and decisions

### Setup

Keep the [planner](../../ui/js/views/planner.js) lazy. Generate 4–16 weeks offline. Pass engine options to [shared controls](../../ui/js/views/parts.js) so rendering a normal workout screen never imports the generator.

Validate stored choices before rendering and forward jumps before changing steps. Retain the current and furthest visited steps. Compare only active answers when deciding whether a preview is stale.

- Rest days have zero minutes. Keep `lastMinutes` for switching back to riding and exclude it from comparison.
- Store range values as numbers. Compare derived weeks, excluding `lengthBy` and `eventDate` when they only determine the same length.
- Use [reservation](../../ui/js/builder/engine/plan.js) for indoor test time. Preserve real weekdays through review and publication.

### Preview and swaps

Separate editable `input` from `generated`, the answers for the last successful preview. Disable stale preview access. Replace the plan, generated answers, seed, swap count and undo state together on success. A failed generation must leave the previous result usable.

Confirm before replacing a swapped preview, including older drafts without a swap count. Preserve selected week, expanded weeks and focus across swaps. Pass expanded draft sessions and planning FTP to the shared preview. Leave saved-file resolution, progress checks and ride actions to the [library view](../../ui/js/views/library.js).

### Scheduled tests

Keep [plannedProtocol](../../ui/js/tests.js) and [complete_test](../../src-tauri/src/plan.rs) consistent. Validate the protocol tag and saved intervals independently of current rider FTP. Check every one-minute target against `sharedRampPower`. A ramp can still rise after a step is lost. Invalid tags fall back to ordinary test detection.

Use `sharedSession` for relative ramp exports and overview estimates. Reconstruct the current rider's protocol for both preview and ride. Carry the original file and plan identity through [FTP evaluation](ride.md#ftp-measurements) so progress lands on the correct entry.

## Pitfalls

Only indoor workouts and the overview belong in the published folder. Keep personal answers, seeds and review snapshots in [device-local drafts and recipes](../../ui/js/builder/plans.js). Store the recipe from the matching generated answers for the submitting rider and library. Clear only the submitted draft.

Keep Rust publication error prefixes aligned with localized recovery messages. A successful publication followed by a failed rescan needs a refresh. Repeating the write would create a duplicate plan.

## Verification

Run [generation tests](../../scripts/plan.test.mjs) and Rust plan tests. Exercise [draft isolation and recovery](../../scripts/shots/planner.mjs) and [scheduled rides](../../scripts/shots/plan-ride.mjs) using the [browser instructions](../../docs-site/development/testing.md#browser-tests).
