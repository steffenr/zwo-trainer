# Profile sync

Profile sync keeps your riders the same on several computers, through a folder your cloud app already syncs. There is no zwoTrainer server, account or API key: zwoTrainer reads and writes plain files in that folder, and iCloud Drive, Dropbox or Nextcloud move them.

Set it up under **Settings → Connections → Profile sync**.

## Quick answers

| Question | Answer |
|---|---|
| What's synced? | All riders: avatar, FTP and zones, weight, settings, plan progress, favourites, ride history, FTP tests and the FIT files. |
| What isn't? | Workout images, paired devices, the workouts folder, the Garmin FIT folder, sign-ins and API keys, update settings, compact-window size, builder and planner drafts. |
| Does it sync the workouts? | No. Put your workouts folder in a synced folder yourself if you want that. |
| It says "waiting for iCloud downloads" | iCloud hasn't downloaded some files yet. zwoTrainer asks it to and tries again next time; those riders are left alone until then. |
| When does it run? | At launch, about 4 s after a change, on window focus (if the last sync is over a minute old), every 5 minutes, and with **Sync now**. Never during a ride. |

## Where the files go

| Option | Folder used |
|---|---|
| iCloud Drive | `~/Library/Mobile Documents/com~apple~CloudDocs` (macOS) or `~\iCloudDrive` (iCloud for Windows) |
| Dropbox | `~/Library/CloudStorage/Dropbox…` or `~/Dropbox` |
| Nextcloud | `~/Library/CloudStorage/Nextcloud…` or `~/Nextcloud` (desktop client) |
| Other folder… | any folder another app keeps in sync (Syncthing, OneDrive, a network share…) |

Inside it:

```
zwoTrainer/
├── profiles/
│   └── p_<id>.json     one file per rider (or a tombstone)
└── activities/
    └── p_<id>/*.fit    that rider's ride files
```

Only rider files and real FIT files are picked up. Conflict copies such as `p_… (1).json`, and anything else left in the folder, are ignored, so nothing unexpected ends up in your ride history or gets uploaded.

## Upload a ride and its photo from different computers

1. Save your ride on the recording computer. Sync both computers so the ride and its FIT files appear in [History](/guide/history) on the other computer. The image stays on the recording computer.
2. On the other computer, sign in to [Garmin Connect](/connections/garmin) and select **Garmin** beside the ride. Wait for **Garmin ✓**. If **Check activity again** appears, use it on this computer until the warning clears.
3. Sync back to the recording computer. Sign in to the same Garmin account and select **Attach photo to Garmin** in History. zwoTrainer checks the account, activity owner, sport, start time and recorded duration before sending the photo. The FIT only needs one upload.
4. Open **Image** on the recording computer to see **Garmin photo attached**. The next sync shares the confirmation with the other computer.

Sync shares the ride and account IDs, the verified Garmin activity ID, how it was verified and the successful photo receipt (image ID and time). The PNG, failed or pending attempts and temporary photo links stay out of the sync folder. Sync never starts an upload.

## How conflicts are resolved

```mermaid
flowchart LR
  L["this computer's rider"] --> M{"merge"}
  R["rider file in the cloud folder"] --> M
  M --> N["newer copy wins:<br/>name, avatar, settings, favourites"]
  M --> U["union:<br/>ride history, FTP tests"]
  M --> P["per workout, later wins:<br/>plan progress"]
  M --> B["per duration, higher wins:<br/>personal bests"]
  M --> F["newest applied test:<br/>its FTP wins"]
```

The rules are predictable and never bring back what you deleted:

- **The newer copy of a rider wins** for what it owns: name, avatar, settings and favourites.
- **Ride history and FTP tests** are merged from both sides; nothing ridden is lost.
- **Automatic Garmin photos** follow your most recent explicit choice, even if a different setting changed later. If two choices have the same timestamp, disabling wins.
- **Garmin confirmations** survive newer edits to the same ride. If the computers disagree about the account or activity before you attach a photo, syncing again cannot resolve the conflict. On the computer that uploaded the FIT, sign in to the original Garmin account and choose **Check activity again**. Sync both computers after verification.
- **Plan progress** merges per workout; the later mark wins. Unmarking a workout on one computer can therefore come back from the other; losing a ridden workout would be worse.
- **Personal bests** merge per duration; the higher one wins.
- **An applied FTP test** that the other side hasn't seen brings its FTP along, even if the other computer saved something unrelated later.
- **Deleting a rider** leaves a tombstone, so it disappears from every computer instead of coming back.
- **Ride file paths** are pointed at each computer's own activities folder.

## Careful with partial downloads

Cloud apps sometimes keep a placeholder instead of the real file (iCloud's `.p_….json.icloud`). zwoTrainer never pushes, tombstones or deletes a rider whose cloud file is a placeholder or can't be read; it reports it as skipped and tries again later.

On a brand-new computer, the default "Rider 1" is uploaded only once every rider file has arrived, so a fresh install can't overwrite your real riders.

## What's never synced

Secrets (the Garmin session and the Intervals.icu key) stay in `secrets.json` on each computer. Sign in once per computer. See [Your data](/reference/data).
