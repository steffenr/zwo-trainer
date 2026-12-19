# Create a workout

The workout builder makes single sessions offline: generate suggestions from a few choices, start blank, or adapt a template or a library workout. You shape it on a chart you can drag, then save a standard `.zwo` into **My Workouts** and ride it.

<Shot name="builder" alt="Create workout: workout type, duration slider, intensity levels and three generated suggestions with profiles, TSS and IF" />

Open it with **Workouts → + Create workout**, or from an empty library. The template and blank buttons sit beside the title; with a draft, **Resume editing** appears just below them.

## Three ways to start

### Generate

Choose a **workout type** and one of **five intensity levels** (click, or use the arrow keys). Drag the slider or type a **duration from 30 to 180 minutes** in five-minute steps. Settings whose effect isn't obvious have an **ⓘ** button: select it to read what the setting changes. Under **Advanced**, pick a goal, rider type and structured-training experience, set your weekly hours (a 0–20 h slider in half-hour steps) and add cadence drills. Choose **Pick for me** as the type to set focus areas instead; each shows the zone colour of the work it adds. The weekly-hours estimate comes from your last six weeks; adjust it to include other riding.

**Show suggestions** compares up to three workouts: type, main set, profile, duration, TSS and intensity factor. **New suggestions** draws another set. Changing any setting clears the suggestions, even while they're loading. Select a card to edit it; from the keyboard, Tab from the generator button to the first card and press <kbd>Enter</kbd>.

Each card has an English series name above its main set: **Golden Zone: Sweet Spot 3x10min** is three ten-minute efforts; mixed sets show the total work, such as **Tempo 2 efforts, 19min45s**. Endurance and recovery titles include the ride time. The title is ordinary text; rename it in the editor. How suggestions are made: [How workouts are generated](/how-it-works/workout-generator).

<Shot name="builder-advanced" alt="Create workout with Advanced open: goal, rider type and structured-training pills with rider type explained, and the hours-per-week slider" />

### Start blank

Add warm-up, steady, interval, ramp, sawtooth, recovery, free ride and cool-down blocks.

### Use a template or edit a copy

**Use a template**, or **⋯ → Edit a copy** on any library workout. Only supported steps, cadence targets and messages carry over. The original and any plan progress stay untouched.

## The chart

The chart starts at zero and shows elapsed **Time**; choose **Blocks** above it to match the numbers in the block list (repetitions share a number). Bar width is always duration. Hover a bar to see its block and step type, duration, power and drag handles without selecting it.

Choose **% FTP** (default) or **Watts** for both the chart and the target fields. The dashed line is your FTP. Typing a target shows the other unit beside it. Both choices are remembered per rider and never change the workout.

::: info Targets are relative
Workouts store fractions of FTP. 275 W at an FTP of 250 W saves as 110 % and becomes 297 W when your FTP rises to 270 W.
:::

<Shot name="builder-editor" alt="Workout editor: the chart, the block list and a selected step with its cadence select" />

### Dragging

| Gesture | Effect |
|---|---|
| Drag a bar vertically | power ±5 percentage points (<kbd>Shift</kbd>: 1 point) |
| Drag a bar horizontally | duration ±30 seconds (<kbd>Shift</kbd>: 5 seconds) |
| Drag the left / right half of a ramp | its start / end power |
| Hold <kbd>Ctrl</kbd> (<kbd>⌘</kbd> on Mac) and drag | move the whole block, with its repetitions, cadence and messages |
| <kbd>Esc</kbd> while dragging | cancel |

While you drag, a translucent shape with a dashed outline marks the original, and the tooltip compares old and new duration and shows the target in % FTP and watts. Other controls pause until you release; the release is one undoable edit. Free rides only change in duration.

In the **block list**, drag a block by its handle, or select it and press ↑ or ↓. Hold a dragged block near the edge of the list to scroll.

## Blocks, groups and ramps

- **Exact values:** type power targets, minutes and seconds. Choose a cadence from 30 to 130 rpm in 5 rpm steps, or **No target**. A cadence from an imported workout that isn't in that list (such as 92 rpm) is kept and listed too.
- **Group:** check adjacent blocks and choose **Group** to repeat a sequence. Changes and messages then apply to every repetition; **Ungroup** to change one. Groups have one level. Increasing **Repetitions** on a checked block makes each repetition a step of its own. Changing the list, Undo or Redo clears the checks.
- **Sawtooth:** **+ Sawtooth** (beside **+ Ramp**) adds three one-minute ramps from 100 % to 150 % FTP, each restarting at 100 %. The duration fields apply to one ramp; the list shows the total. Set the end below the start for falling ramps. A repeated single **Ramp** also becomes a Sawtooth; Repetitions 1 turns it back. The saved file contains standard ramps that reopen as one block here.

## Messages

Select a step, choose **Add message** below the chart, type it and set **Show after** in minutes and seconds from the start of the step (00:00 shows it at once). **Add** confirms, **Cancel** or <kbd>Esc</kbd> discards; **Edit** and **Remove** sit beside each message.

A message must start before its step ends: in a three-minute step, 02:59 works and 03:00 doesn't. If you shorten a step, messages that fall outside are kept and flagged; move or remove them to save.

Pasted text can contain invisible characters a `.zwo` can't store. If a title or message is flagged, retype the affected text.

## The numbers

Duration, estimated TSS, intensity factor and average power sit above the chart. **Details**, beside your FTP at the bottom, adds normalized power, peak power, estimated energy and time in each zone. Ramps are split at your zone boundaries. Blocks without a target count as 60 % FTP. Formulas: [Zones, intensity and TSS](/how-it-works/zones#the-numbers-in-the-builder).

## Shortcuts

Outside text fields, hold <kbd>Ctrl</kbd> (<kbd>⌘</kbd> on Mac) with:

| Key | Action |
|---|---|
| <kbd>Z</kbd> | undo |
| <kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Y</kbd> | redo |
| <kbd>C</kbd> / <kbd>V</kbd> | copy / paste a block (the copy stays available) |
| <kbd>D</kbd> | duplicate a block |
| <kbd>S</kbd> | save (also inside fields, unless a message editor or dialog is open) |

Hover a button to see its shortcut.

## Drafts

Each rider has one draft on this computer. **Create workout → Resume editing** recovers title, blocks, groups and messages. Starting another workout asks before replacing it, even if the draft can't be read. Cancelling a folder picker or a failed save keeps the draft. Generator preferences follow the rider through [profile sync](/how-it-works/sync); drafts don't.

::: warning Local storage unavailable
You can still resume edits made in this session, but they are lost when the app closes. **Save before closing.**
:::

## Saving

**Save** writes a standard `.zwo` into a **My Workouts** folder inside your workouts folder and opens the **Custom Workouts** list. Riders using the same folder share the file.

- **Other apps** see repetitions as individual steps. zwoTrainer stores your groups in a comment in the file and restores them when you reopen it.
- **Titles** keep their full text and punctuation, even if the file name has to be shortened.
- **Duplicate titles:** the builder checks the whole library, plans and loose files included, and suggests a number, such as **Golden Zone: Sweet Spot 3x10min (2)**.
- **Never overwritten:** if another app takes the file name meanwhile, a new workout takes the next free number.
- **Case:** on a case-insensitive drive an existing `my workouts` folder is reused with its spelling.

**Save and ride** opens exactly the workout you saved, even if the library can't refresh. An ordinary ride never advances a plan.

## Editing a saved workout

**⋯ → Edit** on a builder workout updates it in place, or **Save a copy** keeps both. Changing the title in place keeps the file path, favourites and ride history. Workouts in plans always open as copies; built-in FTP tests stay separate.

The builder protects the original:

- If the file changed or disappeared since you opened it, you're offered to save your edits as a copy.
- After a restart, a different workouts folder, or if the original now belongs to a plan, a notice appears below the save buttons and **Save** creates a separate file.
- If a recovery file remains after a failed update, the dialog shows its path. To see that version, show hidden files and copy it to an unused `.zwo` name in **My Workouts**.

Implementation notes for these safety rules: [Workout builder internals](/development/workout-builder).
