# Workout builder implementation

The desktop app adapts the single-session generator and data from [SteffenR’s zwoWorkoutBuilder at `51ee12a`](https://github.com/steffenr/zwo-workout-builder/tree/51ee12aec96af3b9196113100bf8cd3af81a3757). The [MIT licence](https://github.com/steffenr/zwo-workout-builder/blob/51ee12aec96af3b9196113100bf8cd3af81a3757/LICENSE) and copyright notice are included in the release through `src-tauri/about.hbs`.

## Source and updates

- In `ui/js/builder/engine`, `single.js` combines the single-session generation and athlete model from `src/engine/plan.js` with the library/composition selection in `workout.js`.
- `naming.js` adapts the English series names and single-workout titles from `src/engine/naming.js`. The generator supplies the main-set description after fitting the intervals to the requested duration. Endurance and recovery titles also include total minutes. After dropping duplicate segment sequences, the builder resolves title collisions within a batch by choosing another series for the same category. The selected title becomes ordinary editable text.
- `library.js` detects efforts using the power threshold for each category. Repeats must match to the second and account for at least 60% of the work time. Other mixed sets show the exact total effort time.
- `blocks.js`, `rng.js`, `library.js` and `compose.js` are adapted from the corresponding engine files. Keep the short-session formats, sub-minute filler, explicit focus priority and opt-in endurance cadence changes when refreshing. `metrics.js` contains only timeline, effort detection and normalized power helpers from `src/core/zwo.js`. The Rust reader remains the only XML parser.
- `data.json` loads from the app origin on first generation. It contains numeric power structures, category information and work dose anchors. The generation logic does not need workout titles, descriptions, plan names or the source archive.

To refresh the data, run this from the trainer repo with the upstream checkout path as the last argument. Review schema changes and the tests before accepting an update.

```sh
node --input-type=module - /path/to/zwo-workout-builder <<'JS'
import fs from 'node:fs';
const get = key => JSON.parse(fs.readFileSync(process.argv[2] + '/data/' + key + '.json'));
const library = get('library')
  .filter(w => ['tempo','sweetspot','threshold','vo2max','anaerobic','sprint'].includes(w.primary))
  .map(({primary,level,flags,workMin,blocks}, id) => ({id,primary,level,flags,workMin:{[primary]:workMin[primary]},blocks}));
fs.writeFileSync('ui/js/builder/engine/data.json', JSON.stringify({library,rules:{workDoseMin:get('rules').workDoseMin}}) + '\n');
JS
node --test scripts/builder.test.mjs
```

## File format

Each document has a title and an ordered array of blocks. A block has a repeat count and one or more flat steps. A step uses the power fractions, duration in seconds, cadence and relative messages of a Rust segment. The UI expands repeats for the chart, including every recovery. The writer emits the expanded steps as standard ZWO elements and keeps the grouped document in a versioned XML comment. The optional generator recipe includes category, minutes, intensity, cadence option and seed. Rider information stays in the profile.

The scan checks the marker only. Editing an existing file requires a direct child of `My Workouts`, an identical re-encoding of the document and a matching content revision on save. A changed or unsupported file can still be imported via the Rust parser as a copy. The library cache is invalidated before the UI rescans.

All saves require hard-link support. The writer syncs a temporary file before publishing it with a hard link. For updates it first reserves a unique `.recovery` file in the same folder, moves the existing workout there and checks the exact bytes again. Both publication and restoration use hard links so a file that appears at the destination survives. If restoration fails, the dialog gives the recovery path.

An interruption can leave hidden `.tmp` and `.recovery` files in `My Workouts`. Show hidden files, copy the recovery file to an unused `.zwo` name and verify its contents before removing any leftovers. An interruption before the move can leave the pending edit in the recovery file and the original at its usual path.
