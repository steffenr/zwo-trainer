# Workout builder implementation

## File format

Each document has a title and an ordered array of blocks. A block has a repeat count and one or more flat steps. A step uses the power fractions, duration in seconds, cadence and relative messages of a Rust segment. The UI expands repeats for the chart, including every recovery. The writer emits the expanded steps as standard ZWO elements and keeps the grouped document in a versioned XML comment. The optional generator recipe includes category, minutes, intensity, cadence option and seed. Rider information stays in the profile.

The scan checks the marker only. Editing an existing file requires a direct child of `My Workouts`, an identical re-encoding of the document and a matching content revision on save. A changed or unsupported file can still be imported via the Rust parser as a copy. The library cache is invalidated before the UI rescans.

All saves require hard-link support. The writer syncs a temporary file before publishing it with a hard link. For updates it first reserves a unique `.recovery` file in the same folder, moves the existing workout there and checks the exact bytes again. Both publication and restoration use hard links so a file that appears at the destination survives. If restoration fails, the dialog gives the recovery path.

An interruption can leave hidden `.tmp` and `.recovery` files in `My Workouts`. Show hidden files, copy the recovery file to an unused `.zwo` name and verify its contents before removing any leftovers. An interruption before the move can leave the pending edit in the recovery file and the original at its usual path.
