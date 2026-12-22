# The workouts folder

zwoTrainer has no built-in catalogue. Your library is a plain folder of Zwift `.zwo` files that you own, can back up, sync with any cloud app and edit with other tools. The app reads it, sorts it and turns it into plans and collections.

## Quick answers

| Question | Answer |
|---|---|
| Where is it? | `~/Downloads/zwo` by default; **Settings → App → Workouts folder** to change it. It belongs to this computer and isn't synced. |
| A new file doesn't show | New, changed and deleted files show up within a second. Inside a linked folder, on some network drives, or if the folder was missing at launch, use **Settings → App → Rescan**. |
| A file is skipped | Unreadable XML, larger than 2 MB, or longer than 48 hours. |
| My folder is a plan but shows as a collection | It spans only one week. Use the folder's **⋯ → Use as plan**. |
| Can several riders share it? | Yes. Each rider keeps their own progress, favourites and history. |

## How a folder is read

```
zwo/                          ← the workouts folder
├── Sweet Spot 3x12.zwo        single workout (loose file in the root)
├── Base Builder 6wk/          plan: files span at least two weeks
│   ├── Base Builder 6wk.md    description shown on the plan page
│   ├── Week01_Day01_Endurance.zwo
│   ├── Week01_Day03_Tempo.zwo
│   └── Week02_Day01_….zwo
├── VO2 Favourites/            collection: no week numbering, or one week only
│   └── …
└── My Workouts/               what you save in the workout builder
```

### Changes from other apps

zwoTrainer watches the folder while it runs. Copy files in with Finder or Explorer, let a cloud app sync them, or let an AI assistant save one, and the library updates in place. The screen you're on stays where it is. During a ride nothing changes on screen; the library catches up when the ride ends. The workout builder and the plan builder keep your unsaved work, and their lists update the next time you open them.

### Plan or collection

A sub-folder whose files span **at least two weeks** (`Week01_…`, `Week02_…`) is a **plan**. Everything else is a **collection**: one week only, or no week numbering at all. Collections appear under **Workouts** without week and day labels.

Why the two-week rule? Converters often name collections `Week01_Day01…Day39`. Calling that a one-week plan would show 39 "days" in week 1. A folder you have started as a plan stays a plan.

You can override the decision per folder: **⋯ → Use as plan** or **Show as collection**. The choice is stored per rider and synced.

### Order

Files are sorted naturally by name, so `Week01_Day02` comes before `Week01_Day10`, and `Week02_Day01` follows the last day of week 1. Name your files so that this order is the order you want to ride them.

### Descriptions

A Markdown file in the folder is shown on the plan page and in the **Workouts** folder header. zwoTrainer takes `<folder name>.md`, else `README.md`, else the only `.md` in the folder. Headings, emphasis, links, lists, quotes and tables work; long texts start as a short preview with **Show more**.

For safety only the first 64 KB are read, HTML in the file is shown as text, and only `https://` links work. They open in your browser.

### Symbolic links

A linked folder or `.zwo` counts as what it points to. A link that points back up the tree is followed once, so it can't loop.

## Where to get workouts

- **Create them here.** [Create a workout](/guide/workout-builder) generates or builds single sessions; [Create a plan](/guide/plan-builder) writes a whole plan folder.
- **zwoWorkoutBuilder**, the sister project, builds Zwift plans and workouts in the browser: [steffenr.github.io/zwo-workout-builder](https://steffenr.github.io/zwo-workout-builder/).
- **Your Zwift folder.** Zwift keeps custom workouts as `.zwo` files in `Documents/Zwift/Workouts/<id>/`. Copy or link them.
- **Collections from the web.** Sites such as WhatsOnZwift offer downloads of Zwift's plans as `.zwo` folders.

Which elements zwoTrainer understands, and the limits it enforces: [ZWO files](/reference/zwo-format).

## Deleting

Every **⋯ → Move … to Trash** moves files to the system Trash (Recycle Bin on Windows), so they can be restored. Favourites and plan progress that point to deleted files are cleaned up; ride history stays.
