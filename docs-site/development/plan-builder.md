# Offline plan builder

The [engine notes](/development/workout-builder) cover the pinned source, attribution, data refresh, test reservations, load and alternatives. The rider guide, [Create a plan](/guide/plan-builder), covers the workflow; [How plans are generated](/how-it-works/plan-generator) explains it for riders.

## Design references

These were public views and guides. Signed-in planners were unavailable.

| Reference | Observation | Choice for zwoTrainer |
| --- | --- | --- |
| [zwoWorkoutBuilder](https://github.com/steffenr/zwo-workout-builder) | The documented wizard separates rider inputs, goals and availability. Its hosted interactive demo was inaccessible during review. | Give the weekly schedule a dedicated step and retain entries on Back. |
| [TrainerRoad Plan Builder](https://support.trainerroad.com/hc/trainerroad-support/articles/36185898667291-how-to-edit-your-training-plan-schedule) | The weekly schedule guide shows workout type and volume controls followed by review. | Keep type and time together under each weekday. Use native radio groups and day-specific adjustment buttons. |
| [Zwift Training Plans](https://www.zwift.com/eu-de/news/20036-zwift-training-plans) | The public walkthrough explains plan length and highlights the upcoming workout. | Keep Up next and the app’s existing sequence. Weekdays serve as guidance. |
| [Intervals.icu](https://forum.intervals.icu/t/annual-training-plan-builder/122085) | The illustrated timeline opens a selected week below the load chart. | Give each bar a week number, a visible TSS value and a button that focuses the matching disclosure. |
| [TrainingPeaks plan previews](https://help.trainingpeaks.com/hc/en-us/articles/204072494-How-to-sell-your-Training-Plans-in-the-TrainingPeaks-Store) | Public previews combine a description, weekly chart and example workouts. | Put totals above the chart and open the first week initially. Open the interactive workout preview for each indoor ride and list its targets under **All segments**. |

## Publication and recovery

The native command accepts the selected root, proposed folder name, public overview and ordered indoor documents only. Each week has one to seven sessions. The writer reuses the builder’s validation and the Rust parser. It omits editor metadata and adds a protocol tag to generated tests. Only files in My Workouts can be updated by the editor.

The writer stages under a hidden `.plan-…` directory in the same library. Native exclusive rename publishes the directory in one operation. A competing file or directory stays untouched, even if the directory is empty. The rider can confirm a free name or cancel. On failure the writer attempts to remove the staging directory. The scanner ignores hidden directories left by an interruption.

The preview shows how to retry after a write error. Permission and storage failures have separate messages. Other I/O failures, including an unsupported exclusive rename, prompt the rider to retry and switch to a local workouts folder if the problem persists. After successful publication, a failed refresh calls for a rescan only.

For #35, all seven baseline native plan tests passed in 20 runs on Windows NTFS at `6e60be6`. The reported invalid-argument failure did not reproduce on that volume. The temporary-library test injects `InvalidInput` and unsupported-operation errors (including Windows error 50 and macOS error 45 on their respective platforms) at the rename step to check recovery. The retry and the file and empty-directory collision tests use the real exclusive rename.

## Measurements

Windows 10.0.26300, Intel Core i9-14900KS, Node 24.22.2, Chromium via Playwright. Raise FTP, 12 weeks, 250 W, five hours per week, automatic style, Tuesday 60 minutes and Thursday 45 indoors, Saturday 120 outdoors, tests off.

| Operation | Measured time | Scope |
| --- | --- | --- |
| Open Create plan | 162 ms | Playwright click through visible FTP field |
| Generate | 94 ms | Enter through visible Save plan, including first data load and rendering |
| Swap | 23 ms | Enter through visible Undo |
| Build / swap without UI | 4.63 ms / 0.19 ms | Median over 31 seeds with data loaded, 75 kg, experience 2. First run 50.42 ms / 0.31 ms |
| Save / save with rescan | 33.31 ms / 38.25 ms | Median of ten release-mode Rust module runs with a temporary library, 24 generated indoor ZWOs, sample Markdown and JSON decoding |
| UI startup | 251–352 ms | Five fresh browser contexts from navigation to last visible card, mock scan response with 144 plans and 2,592 workouts |
| Cold / cached native scan before tuning | 723–1,461 ms / 147–314 ms | 108 copies of a generated 24-workout plan, before removing redundant metadata reads |
| Cold / cached native scan after tuning | 966.89 and 968.29 ms / 64.8–70.55 ms | Two cold scans of 2,592 workouts left little margin under one second |

Run `scripts/shots/planner.mjs` for the first three measurements. The browser test uses the app’s mocked native boundary and a controlled clock, with elapsed times taken on the Node side. Native timings exclude the webview and IPC. These measurements do not measure packaged desktop launch. Cold scans varied above the one-second target under load. A transient Windows sharing error during repeated publication led to bounded retries of the same exclusive operation.
