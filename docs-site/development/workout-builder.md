# Workout builder implementation

The desktop app adapts the single-session and training plan generators and data from [SteffenR’s zwoWorkoutBuilder at `51ee12a`](https://github.com/steffenr/zwo-workout-builder/tree/51ee12aec96af3b9196113100bf8cd3af81a3757). The [MIT licence](https://github.com/steffenr/zwo-workout-builder/blob/51ee12aec96af3b9196113100bf8cd3af81a3757/LICENSE) and copyright notice are included in the release through `src-tauri/about.hbs`.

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
node --test scripts/builder.test.mjs scripts/plan.test.mjs
npx -y -p playwright node scripts/shots/builder.mjs
```

## Offline training plans

The lazy planner uses `engine/plan.js`, adapted from the same pinned [weekly planner](https://github.com/steffenr/zwo-workout-builder/blob/51ee12aec96af3b9196113100bf8cd3af81a3757/src/engine/plan.js). It reuses the single-workout athlete model, goal definitions, style selection, composition, library and naming. Training weeks use actual weekday numbers, Monday 1 through Sunday 7. A zero-minute day is rest.

- Progressive plans move through base, build and peak. Maintenance keeps the initial weekly target and a constant difficulty setting across load weeks. Every fourth week targets 55% of the mean of the last three load targets. A closing FTP test also lightens the last week from six weeks onwards unless it follows recovery.
- Weekly targets start from recent hours. The planner limits key rides for riders whose availability greatly exceeds their recent training. It trims aerobic rides first, then key rides, and can leave easy days free. Spacing hard days outweighs a longer slot. A third hard day, counting a test, is dropped if it would touch another one or follow the long ride. Full tests and the minimum ride lengths can take a week above target.
- Outdoor rides keep the offered minutes. Their estimated load is 55 TSS per hour, reduced by a quarter for recovery weeks. Indoor sessions use the editor’s expanded blocks, TSS and intensity factor. Test estimates cover the complete scheduled protocol, even if a rider ends a ramp early.
- Test slots round up to a quarter hour. The planner uses the built-in protocols and includes five minutes of ramp cool-down. Targets above the preview’s 500% FTP limit rule out Ramp below 80 W and Ramp Lite below 60 W. The 20-minute test remains available. Saved blocks omit personal messages and use MaxEffort for all-out segments.
- Dividing a known warm-up wattage by the exported power fraction would reveal the planning FTP. Shared ramp files keep the scheduled step count, interpolate from 40% to 200% FTP (Lite 32% to 180%) and include a five-minute cool-down. Overview TSS uses the same relative blocks. The step count can still indicate an approximate FTP range. The library detail view and ride both rebuild the tagged protocol for the current rider.
- A seed fixes workout selection for the same settings, data and code revision. Keep the reviewed blocks in the local draft. Swapping reuses the category, duration, role and original difficulty parameter. It tries up to twelve variants, rejecting identical blocks or a change in IF greater than 0.05. It returns a replacement or `null` and leaves the original plan intact for Undo.

## Single-workout file format

Each document has a title and an ordered array of blocks. A block has a repeat count and one or more flat steps. A step uses the power fractions, duration in seconds, cadence and relative messages of a Rust segment. The UI expands repeats for the chart, including every recovery. The writer emits the expanded steps as standard ZWO elements and keeps the grouped document in a versioned XML comment. The optional generator recipe includes category, minutes, intensity, cadence option and seed. Rider information stays in the profile.

The scan checks the marker only. Editing an existing file requires a direct child of `My Workouts`, an identical re-encoding of the document and a matching content revision on save. A changed or unsupported file can still be imported via the Rust parser as a copy. The editor checks for a plan again when resuming and before updating. The library cache is invalidated before the UI rescans.

The writer syncs a temporary file before publishing it with a hard link. Unavailable hard links trigger the same exclusive rename used for plans. A competing filename advances the number for new workouts and copies. If neither operation is available (some exFAT, SMB or cloud mounts), a new workout or copy is created exclusively under its final name, written and synced, and removed again if writing fails; only a crash mid-write could leave a truncated file, which the scan skips. Updates never take that path: they keep the original and the draft stays available for retry in another folder. A failed library refresh after publication still lets Save and ride use the returned workout and file.

For updates, the writer moves the original to a unique `.recovery` file in the same folder, using a reserved hard link or an exclusive rename. It verifies the captured bytes before publishing. If the original has changed or disappeared, the editor offers to save the rider’s edits as a copy. Both publication and rollback protect a file that appears at the destination. If rollback fails and the recovery file remains, the dialog gives its path and prompts the rider to save a copy.

After publication, the writer checks the original one last time before cleanup. If that check detects a change, including a write through an open handle, the two versions are already separate. The editor confirms the save and shows the recovery path. It also shows the path if verification or cleanup fails and the file remains. The writer cannot guarantee preservation of writes made after the last check.

An interruption can leave hidden `.tmp` and `.recovery` files in `My Workouts`. Show hidden files, copy the recovery file to an unused `.zwo` name and verify its contents before removing any leftovers. An interruption before the move can leave the pending edit in the recovery file and the original at its usual path.

## Create Workout layout references

The comparison uses public views. The screenshots show specific versions of the editors. Signed-in desktop sessions were unavailable.

| Reference | What the view shows | Decision for zwoTrainer |
| --- | --- | --- |
| [Zwift Workout Editor](https://zwiftinsider.com/creating-custom-workouts/) · [blank editor](https://zwiftinsider.com/wp-content/uploads/2018/10/workout-blank.jpg) and [Zwift's creation guide](https://support.zwift.com/en_us/custom-workouts-ryGOTVEPs) | The title sits above the workspace. Duration and stress sit at the foot of the chart. The guide distinguishes creating a new workout from copying one. | Group blank and template actions beside the heading. Keep the primary action in the generator. |
| [TrainerRoad Workout Creator](https://support.trainerroad.com/hc/trainerroad-support/articles/201377834-creating-a-custom-workout) | Six equal snippet tiles put short labels over blue profiles. The common baseline makes the interval shapes easy to compare, but text overlaps some peaks. | Give names and structures their own space above the profiles, with room for wrapping. |
| [Intervals.icu workout builder](https://forum.intervals.icu/t/workout-builder/1163/1) · [calendar editor](https://forum.intervals.icu/uploads/default/original/2X/5/5dcf211bf1af0ff13940d78ed2b19ee90743fafb.png) | Duration and load share a row. The step text and zone breakdown sit above a full-width power profile. | Align related inputs and show comparable workload numbers together on each card. |
| [zwoWorkoutBuilder design guide](https://github.com/steffenr/zwo-workout-builder/blob/51ee12aec96af3b9196113100bf8cd3af81a3757/DESIGN.md) | The documented single-workout card stacks an option number and zone, title, 64 px profile, metrics and download actions. The [live demo](https://steffenr.github.io/zwo-workout-builder/) was unavailable for visual inspection. | Keep that reading order, use the app's zone colours and give each suggestion a single keyboard-accessible action to open the editor. |
