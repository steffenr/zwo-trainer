# Edit existing plans over MCP (issue #89)

## Intent

An assistant can read a plan and the rider's progress (issue #82) but can't improve a plan under
way: `add_workout` refuses plans and `create_plan` only writes new ones. Let it rebalance a plan,
for example to spread hard days or add a recovery week, without losing progress.

## Goals

- One tool, `edit_plan`, that moves, replaces, adds and removes workouts in one call.
- Its own opt-in in Settings, following the existing two.
- Completed work and progress are never affected. A failed edit changes nothing.

## Non-goals

- No plan editor in the app's interface, and no renaming or deleting of whole plans.
- No change to progress, history, favorites or the queue.
- No undo command. Removed and replaced files go to the Trash.

## Approaches

1. **One batch tool with its own checkbox (chosen).** The whole edit is checked and applied together.
2. The same tool under the existing "add workouts" checkbox. Less work, but riders who ticked it
   would allow plan edits without being asked.
3. Separate move, add and remove tools. Simpler alone, but a rebalance takes many calls and can stop
   halfway.

## Setting

Third checkbox in Settings → App → AI assistants, stored as `mcp.edit` in `state.json`. Off by
default, machine-local, and only effective with `enabled` and `write`. Read on every request.

| Language | Text |
|---|---|
| en | Also allow them to change existing plans |
| de | Auch bestehende Pläne ändern lassen |
| fr | Les autoriser aussi à modifier les plans existants |

## Tool

`edit_plan { plan, changes: [...], dryRun? }`. `plan` is an id or name. Each change has an `action`:

| Action | Fields |
|---|---|
| `move` | `file`, `week`, `day` |
| `replace` | `file`, `xml` |
| `add` | `week`, `day`, `xml` |
| `remove` | `file` |

The result lists `changed` (from, to) and the plan's `schedule`: per week the TSS, duration and
workouts with file, day, title, TSS and whether they are locked. `dryRun` returns the same result
and writes nothing.

`move` keeps the rest of the file name. `replace` and `add` name the file after the new workout.

## Rules

- **Locked workouts.** File names are the key for progress, so refuse to change a workout that any
  rider on this computer has an entry or a ride for, has as a favorite, or has queued. Read this
  again right before writing, since the app may have just saved a ride.
- **Finished plans** are refused.
- **Plans only.** Refuse collections, My Workouts and linked folders or files.
- **Schedule.** Weeks 0–16 (some imported plans start at 0), days 1–7. A moved or added workout
  needs a day of its own. Days shared by untouched workouts are fine, since imported plans have
  them. At least two weeks, and no new gaps between
  the first and last; a gap the imported plan already had may stay. Plans longer than 16 weeks keep
  their length.
- **One change per file**, and at least one change per call.
- **All or nothing.** Check everything, stage new files and park the originals in a hidden folder,
  then publish without replacing anything. Any error puts the originals back. Replaced and removed
  originals go to the Trash together as one last step; if that fails, the edit is rolled back.

## Known limits

- A crash or power cut during the renames can leave originals in the hidden folder. The files are
  kept, but must be moved back by hand.
- Progress on another computer is only known after sync.
- The server can't see a ride in progress, so the tool description says not to edit during one.
