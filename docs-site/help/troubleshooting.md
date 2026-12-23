# Troubleshooting

Find the symptom in the table, then the section for its area. Most Bluetooth problems have the same cause: **another app holds the connection.**

## Quick answers

| Symptom | Likely cause | Fix |
|---|---|---|
| Trainer or strap not found | Another app is connected, or the device is asleep | Close Zwift, TrainerRoad, the Zwift Companion app and other training apps (phones and tablets too); pedal or wet the strap. See [Bluetooth](#bluetooth). |
| "Power only" in the ride header | No ERG: a Cycling Power device, or the control point couldn't be written | Connect the trainer as **trainer** (FTMS); close other apps; reconnect. |
| Warning that another app controls the trainer | The trainer answered *control not permitted* | Close other apps, also on phones and tablets, then reconnect. ERG stays on meanwhile. |
| ERG doesn't react | Free-ride segment, or a power-only connection | Free-ride and all-out segments release ERG on purpose. Otherwise see the row above. |
| Zwift Ride buttons do nothing | The right controller is connected, or old firmware | Connect only the **left** controller; check the *button test*; update the firmware in Zwift Companion. |
| Zwift Click stops after about a minute | Click v2 is locked | [Unlock it once](/connections/controllers#zwift-click-v2-unlock-once) in the Zwift phone app. |
| A workout is missing | Not a readable `.zwo` in the folder | **Settings → App → Rescan**. Files over 2 MB or longer than 48 h are skipped. |
| A plan shows as a collection | It spans one week only | Folder **⋯ → Use as plan**. |
| The screens look unstyled | The system's web engine is too old | Update the system (Safari 17+, WebKitGTK 2.42+). |
| Garmin upload fails | Session expired, or Garmin changed something | Sign out and in again; use **Manual FIT import** meanwhile. |
| **Save PNG** fails | The name is taken, the folder is managed by the app or the drive doesn’t support safe copies | Choose a new `.png` name in Downloads. See [Workout images](/guide/history#workout-images). |
| Image missing or damaged | The local PNG changed or disappeared | If the preview is open, choose **Save PNG** again to save a copy. The FIT remains available. |
| **Photo unconfirmed. Check Garmin** | The upload may have reached Garmin before the connection failed | Inspect the activity and [check the photo before retrying](/connections/garmin#recover-a-photo-upload). Retrying can create a duplicate. |
| Intervals.icu says the key is wrong | Key incomplete or revoked | Create a new key under intervals.icu → Settings → Developer Settings; paste it without spaces. |
| COROS import fails | A `.fit` was picked | Pick the **.zip** zwoTrainer highlighted; processing can take minutes. |
| Sync says "waiting for iCloud downloads" | iCloud hasn't downloaded the files | Nothing: it is picked up on the next run. |
| Update fails, or *Check now* can't reach GitHub | No connection, or GitHub unreachable | Retry later, or install the newest release over the old one. |
| A test ended without an FTP | Less than 95 % of an effort ridden | Expected; see [How FTP is measured](/how-it-works/ftp-evaluation). |
| Space doesn't pause | A button has keyboard focus | You reached a button with <kbd>Tab</kbd>, so Space presses it. Click an empty part of the ride screen. See [Keyboard](/reference/keyboard#space-and-enter-on-buttons). |

## Bluetooth

1. **One connection only.** Most trainers and controllers accept a single app. Quit Zwift, TrainerRoad, Rouvy, MyWhoosh, the Zwift Companion app, and the trainer's own phone app, on every device in the room.
2. **Wake it up.** Trainers sleep when idle: pedal a few strokes. Heart-rate straps need skin contact; wet the electrodes.
3. **Permissions.**
   - **macOS:** System Settings → Privacy & Security → **Bluetooth** must allow zwoTrainer.
   - **Windows:** Bluetooth on in Settings. Don't pair the trainer in Windows: if it's paired there, remove it.
   - **Linux:** `systemctl status bluetooth` must show `bluetoothd` running; your user may need to be in the `bluetooth` group.
4. **Retry auto-connect** in the Devices menu, once everything is awake.
5. **Use simulator** to check the app itself works.

Dropouts during a ride reconnect by themselves within about a minute. If they happen often, move the computer closer to the trainer, and away from Wi-Fi routers and USB 3 hubs, which disturb 2.4 GHz.

## ERG feels wrong

| Feels like | Cause |
|---|---|
| Targets jump at every segment start | That's ERG: it changes at once. Lower your cadence before a hard interval and the trainer has less to catch up. |
| Very heavy at low cadence | ERG holds watts; slower pedalling means more force. Shift to a smaller gear (or ride ERG in the small chainring). |
| Lower power than the target | Intensity isn't 100 % (shown under the play button), or the target is above the trainer's maximum. |
| Power drops during a ramp test's end | That's the automatic cool-down after you couldn't hold the ramp. |

## Library and plans

- A file appears twice? It's in two folders, or linked twice. *All workouts* counts each file once.
- A description doesn't show: it must be `<folder>.md`, `README.md`, or the only `.md` in that folder. Only the first 64 KB are read.
- A link in a description does nothing: only `https://` links open.
- Plan progress looks reset after a rename: progress is stored per file name; renaming files starts them fresh.

## Workout and plan builder

- **Save fails:** check free space and write permissions, or choose another local workouts folder under **Settings → App**. Your draft stays.
- **"Saved, but missing from the list":** **Settings → App → Rescan**. Don't save again.
- **A message or title is flagged:** pasted invisible characters; retype that text.
- **A recovery file is mentioned:** the dialog shows its path. Show hidden files and copy it to an unused `.zwo` name in **My Workouts**.

## Uploads and sync

- **Automatic upload didn't happen:** the ride was shorter than 15 minutes (the summary asked), or the mode is *Manual*.
- **Strava shows "Morning Ride":** expected; see [Strava](/connections/strava).
- **A rider is missing on the other computer:** check both use the same sync folder, and that the cloud app has finished syncing. Press **Sync now**.
- **A deleted rider came back:** it can't through sync (tombstones prevent that). Check for a second, unsynced data folder.

## Still stuck?

[Open an issue](https://github.com/steffenr/zwo-trainer/issues) with your platform, zwoTrainer version (**Settings → App → About**), trainer model and what you did. On macOS, the system Console app shows zwoTrainer's log lines.
