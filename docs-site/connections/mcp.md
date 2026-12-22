# AI assistants (MCP)

zwoTrainer has an optional [MCP](https://modelcontextprotocol.io) server, so an AI assistant can work with your real training data: the workout library, plans and progress, your rider profile and your ride history - and, only if you allow it, add a workout or queue the next session.

It is built into the app. Your assistant starts it in the background with `zwotrainer mcp` and talks to it over stdio, without a window. zwoTrainer itself does not need to be open.

## Turn it on

1. In zwoTrainer, open **Settings → App → AI assistants** and tick **Allow AI assistants to read my training data**.
2. To let the assistant add workouts and queue the next session, also tick **Also allow them to add workouts and queue the next one**.
3. Click **Copy setup** and paste it into your assistant's MCP configuration (for Claude Desktop: *Settings → Developer → Edit Config*). Restart the assistant once so it picks the server up.

Both boxes apply at once, without restarting zwoTrainer or the assistant: the server checks them on every request. Untick the first and a connected assistant loses access with its next request. Both are off on a new install, belong to this computer and aren't synced.

**Copy setup** fills in where zwoTrainer is installed. On macOS it looks like this:

```json
{
  "mcpServers": {
    "zwotrainer": {
      "command": "/Applications/zwoTrainer.app/Contents/MacOS/zwotrainer",
      "args": ["mcp"]
    }
  }
}
```

With Claude Code, add it from a terminal instead:

```sh
claude mcp add zwotrainer -- /Applications/zwoTrainer.app/Contents/MacOS/zwotrainer mcp
```

On Windows the command is `zwotrainer.exe` in the install folder; for the Linux AppImage it is the AppImage file. If the assistant reports that access is off, tick the first box in Settings.

Options, added after `mcp` in `args`:

| Option | Meaning |
|---|---|
| `--profile <id\|name>` | Rider to read (default: the active one) |
| `--workouts-dir <folder>` | Workouts folder (default: the rider's folder from Settings) |
| `--data-dir <folder>` | zwoTrainer data folder (default: the app's own data folder) |

`--allow-write` from earlier versions is still accepted but no longer needed: the second box in Settings decides.

## Tools

Read tools are always available:

| Tool | What it returns |
|---|---|
| `list_workouts` | The library with filters: text, folder, minutes, zone, favorites, limit |
| `get_workout` | One workout in full: segments, targets, duration, TSS, time per zone |
| `list_plans` | Plans and collections with your progress |
| `get_plan_progress` | Done / skipped / total, the next workout and all completed entries |
| `get_rider_profile` | FTP, weight, W/kg, max HR, zones, bests, recent FTP tests |
| `list_rides` | Recent rides: duration, average / normalized power, heart rate, TSS |
| `get_ride_summary` | One ride with the planned workout and your compliance |

With **Also allow them to add workouts…** ticked, three more tools appear:

| Tool | What it does |
|---|---|
| `add_workout` | Saves a ZWO the assistant wrote into the workouts folder (validated, never overwrites; `folder` defaults to *My Workouts*, e.g. `My Workouts/AI`; folders of plans are refused) |
| `set_next_workout` | Queues one workout for the next session (`file`), or empties the queue (`clear: true`) |
| `create_plan` | Saves a new training plan: one new folder with every workout, named `Week01_Day01_…` so it's listed under **Plans** (at least two weeks, numbered from 1; an optional `description` becomes the plan's overview). Its card on Home is marked **AI-generated**. The plan appears complete or not at all, and an existing folder is never changed |

A workout saved with `add_workout` or a plan saved with `create_plan` shows up in the open app within a second; there's no need to restart it or rescan. On Home, a plan from `create_plan` carries the **AI-generated** badge, and the plan filter can show only those:

<Shot name="home-ai" card alt="Plan cards on Home: Climb Prep 4wk with the AI-generated badge next to the active plan, and the plan filter with All plans selected" />

## Queued workout

The queued workout appears on Home above your plan:

<Shot name="home-queued" alt="Home with the queued workout card above the active plan" />

Start it from there, preview it, or remove it with ✕. Once its ride opens, the queue is empty, no matter where you started it.

## Privacy and limits

- The server only reads your local files and talks to the assistant you started. Nothing is sent anywhere else, and `secrets.json` is never read.
- The assistant sees your ride numbers, but not where ride files are stored or your upload records. If it runs in the cloud, what it reads is sent to its provider.
- Nothing is served until you allow it in Settings. `add_workout`, `set_next_workout` and `create_plan` only work while the second box is ticked; without it, the server changes nothing on your computer.
- Use `set_next_workout` while zwoTrainer is closed: the running app keeps the profile in memory and would overwrite the change. `add_workout` and `create_plan` are safe while the app runs - new workouts and plans show up within a second.
