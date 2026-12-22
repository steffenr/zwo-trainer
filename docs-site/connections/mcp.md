# AI assistants (MCP)

zwoTrainer has an optional [MCP](https://modelcontextprotocol.io) server, so an AI assistant can work with your real training data: the workout library, plans and progress, your rider profile and your ride history - and, only if you allow it, add a workout or queue the next session.

It is a small local program (`zwotrainer-mcp`) that talks to the assistant over stdio. zwoTrainer itself does not need to be running.

## Build it

The binary is not part of the app bundle yet; build it from the source, starting in the repository root:

```sh
cd src-tauri
cargo build --release --features mcp --bin zwotrainer-mcp
```

The binary is `src-tauri/target/release/zwotrainer-mcp`. Start zwoTrainer once before you connect an assistant: the server reads the data the app has saved and never creates any itself.

## Connect an assistant

Add it to your MCP client's configuration, for example:

```json
{
  "mcpServers": {
    "zwotrainer": {
      "command": "/path/to/zwotrainer-mcp",
      "args": []
    }
  }
}
```

Options:

| Option | Meaning |
|---|---|
| `--profile <id\|name>` | Rider to read (default: the active one) |
| `--workouts-dir <folder>` | Workouts folder (default: the rider's folder from Settings) |
| `--data-dir <folder>` | zwoTrainer data folder (default: the app's own data folder) |
| `--allow-write` | Also offer `add_workout` and `set_next_workout` |

To let the assistant add workouts and queue the next session, add `--allow-write`:

```json
{
  "mcpServers": {
    "zwotrainer": {
      "command": "/path/to/zwotrainer-mcp",
      "args": ["--allow-write"]
    }
  }
}
```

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

With `--allow-write` two more tools appear:

| Tool | What it does |
|---|---|
| `add_workout` | Saves a ZWO the assistant wrote into the workouts folder (validated, never overwrites; `folder` defaults to *My Workouts*, e.g. `My Workouts/AI`; folders of plans are refused) |
| `set_next_workout` | Queues one workout for the next session (`file`), or empties the queue (`clear: true`) |

A workout saved with `add_workout` shows up in the open app within a second; there's no need to restart it or rescan.

## Queued workout

The queued workout appears on Home above your plan:

<Shot name="home-queued" alt="Home with the queued workout card above the active plan" />

Start it from there, preview it, or remove it with ✕. Once its ride opens, the queue is empty, no matter where you started it.

## Privacy and limits

- The server only reads your local files and talks to the assistant you started. Nothing is sent anywhere else, and `secrets.json` is never read.
- The assistant sees your ride numbers, but not where ride files are stored or your upload records. If it runs in the cloud, what it reads is sent to its provider.
- `add_workout` and `set_next_workout` only exist with `--allow-write`. Without it, the server changes nothing on your computer.
- Use `set_next_workout` while zwoTrainer is closed: the running app keeps the profile in memory and would overwrite the change. `add_workout` is safe while the app runs - the library picks the new file up on its next scan.
