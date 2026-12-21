# Your data

zwoTrainer keeps everything in plain files on your computer. There is no account, no telemetry and no zwoTrainer server. This page lists every file, what leaves your computer and when.

## Where things live

The app data folder:

| Platform | Path |
|---|---|
| macOS | `~/Library/Application Support/dev.steffenr.zwotrainer/` |
| Windows | `%APPDATA%\dev.steffenr.zwotrainer\` |
| Linux | `~/.local/share/dev.steffenr.zwotrainer/` |

Inside it:

| File | Holds |
|---|---|
| `state.json` | all riders: settings, plan progress, favourites, ride history, FTP tests; plus the sync, update and compact-window settings of this computer |
| `secrets.json` | Garmin session tokens (with the OAuth consumer pair, downloaded once per Garmin sign-in) and Intervals.icu API keys, per rider. Owner-only: mode `0600` on macOS/Linux, an owner-only ACL on Windows. Never synced. |
| `activities/<rider id>/*.fit` | ride files: `*.fit` and `*.garmin.fit` |
| `activities/<rider id>/*.png` and `*.image.json` | Original workout images and their local records. Keep both when backing up. Profile sync skips these files. |

Local `*.garmin.json` and `*.photo.json` records in the rider's activities folder track Garmin uploads and interrupted attempts. Each `*.photo.lock` file lets only one app instance check or send that photo at a time. The lock releases automatically when the app exits. The file stays in place. [Profile sync](/how-it-works/sync#upload-a-ride-and-its-photo-from-different-computers) shares verified activity details and successful photo receipts through history.

Your **workouts** stay in your workouts folder. The builder writes to a **My Workouts** subfolder there; plans go into new folders next to it.

Builder and planner **drafts** live in the app's local storage on this computer, per rider.

## Safe writes

- Every save writes a temporary file, flushes it to disk and then renames it over the old one, so a crash or power cut never leaves half a file.
- A `state.json` or `secrets.json` that can't be read as JSON is kept as `state.json.corrupt-<number>` and zwoTrainer starts fresh. If it can't even be moved aside, zwoTrainer refuses to write rather than replace it.
- Ride files are never overwritten; a second ride in the same minute gets `…-2.fit`.
- Deleting workouts, folders and plans goes to the system Trash.

## Backing up

Copy the app data folder and your workouts folder. To restore, quit zwoTrainer and put them back. `secrets.json` contains sign-ins; keep backups private, or leave it out and sign in again.

[Profile sync](/how-it-works/sync) is not a backup, but it does keep a second copy of riders and FIT files in your cloud folder.

## What leaves your computer

Only what you switch on:

| What | Goes to | When |
|---|---|---|
| Update check | GitHub (the release manifest, then the update file) | at launch and every 6 h, unless switched off |
| [Workout photos](/connections/garmin#attach-a-workout-photo) | Garmin Connect receives the original PNG with the workout title, date, power profile and ride metrics | when you attach a photo yourself or confirm automatic photos for verified FIT uploads |
| Garmin sign-in and uploads | Garmin; once per sign-in, the OAuth consumer pair from the *garth* project | when you sign in, and per ride (automatic or manual) |
| Intervals.icu uploads | intervals.icu | per ride (automatic or manual) |
| Profile sync | the folder you chose; your cloud app does the rest | after changes, every 5 min |
| Description links | your browser | when you click an `https://` link |

COROS imports are files you upload yourself. Bluetooth stays between your computer and your devices.

## Deleting your data

- **A rider:** avatar → **Riders** → **Delete** next to the rider (there must be at least one other rider). With sync on, it disappears from your other computers too.
- **Everything:** quit zwoTrainer and delete the app data folder. Your workouts folder is untouched.
