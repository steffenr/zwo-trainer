# Architecture

The Rust core owns files, Bluetooth and network access. The plain JavaScript interface owns the screens and the ride loop. [AGENTS.md](https://github.com/steffenr/zwo-trainer/blob/develop/AGENTS.md) links to implementation guidance by task.

## The big picture

```mermaid
flowchart TB
  subgraph UI["ui/ — static files, vanilla ES modules"]
    direction LR
    V["views/<br/>the screens"]
    R["ride/<br/>Ride loop, 250 ms"]
    BLD["builder/, planner<br/>offline generators"]
    C["core.js<br/>shared state"]
    V ~~~ R ~~~ BLD ~~~ C
  end
  L["lib.rs — #[tauri::command]<br/>the only IPC surface"]
  subgraph RS["src-tauri/src — Rust"]
    direction LR
    ST["state · sync<br/>JSON files"]
    LB["library · zwo<br/>builder · plan<br/>scan, parse, write"]
    BLE["ble · shifter<br/>obc · battery<br/>Bluetooth"]
    NET["fit · activity_image · garmin<br/>services · updater<br/>files, network"]
    ST ~~~ LB ~~~ BLE ~~~ NET
  end
  UI -- "invoke(cmd, args)" --> L
  L -. "events: device-status, sensor,<br/>button, battery, ctrl-raw, update-progress,<br/>garmin-photo-changed" .-> UI
  L --> RS
```

- **The UI** is served from `ui/` as static files (`frontendDist = ../ui`). No build step: what's in the folder is what runs.
- **IPC** is `window.__TAURI__.core.invoke` and `event.listen`. Every capability is a `#[tauri::command]` in `lib.rs`, registered in `generate_handler!`. The only JS permissions are `core:default` and `core:window:allow-start-dragging`: the top bar and the compact view carry `data-tauri-drag-region`, which calls `start_dragging`.
- **Rust** validates everything it gets: library paths stay inside the workouts folder (`library::inside_root`), ride files inside the rider's activities folder (`ride_file`), URLs pass allowlists.

## A ride, end to end

```mermaid
sequenceDiagram
  participant U as Ride (ride.js)
  participant J as ble.js
  participant R as ble.rs
  participant T as Trainer
  T-->>R: Indoor Bike Data / Cycling Power / HR notifications
  R-->>J: event "sensor" {power, cadence, speed, hr}
  loop every 250 ms
    U->>U: tick(): record 1 Hz samples, auto-pause, countdown, controllers
    U->>J: drive(): trainer.setTargetPower(w) — deduped
    J->>R: invoke trainer_set_power
    R->>T: FTMS control point (clamped to power range, deduped)
    U->>U: render(): paint only changed values
  end
  U->>R: finish → invoke ride_metrics (power figures)
  R-->>U: {avgPower, np, intensity, tss, kj}
  U->>R: invoke save_activity (FIT ×2)
  R-->>U: {path, garminPath, summary}
  U->>R: garmin_upload / service_upload
  R-->>U: FIT result and separate Garmin activity status
  opt Rider checks a pending Garmin activity
    U->>R: garmin_check_activity (rideId)
    R-->>U: verified association, pending or unresolved
  end
  U->>R: activity_photo_status (riderId, rideIds)
  R-->>U: local eligibility or photo outcomes
  opt Manual attachment or automatic photo following this verified FIT
    U->>R: attach_garmin_photo (riderId, rideId, automatic)
    R-->>U: photo outcome independent of the FIT result
  end
  opt Unknown outcome
    U->>R: check_garmin_photo (riderId, rideId)
    R-->>U: confirmed receipt or a review token
    opt Rider confirms absence on Garmin
      U->>R: retry_garmin_photo (riderId, rideId, review)
    end
  end
```

- `drive()` is the **only** place that sends trainer targets; `render()` only paints and never talks to the trainer.
- `render()` runs every tick, so it never queries the DOM directly; it uses cached elements and writes only changed values.
- `finish()` runs once (`ride.ending`); while it's set, buttons, keys, controllers and new targets are ignored.

For a saved recording, the main window calls `begin_activity_image` after saving history. Rust binds the rider and ride UUID to a local record. The summary encodes the PNG and calls `save_activity_image` independently of uploads. History calls `activity_images` once per page and `read_activity_image` for the chosen ride. Rust resolves all image paths. The shared preview uses `export_activity_image` to open a native Save As dialog. Rust rechecks the recording before publishing an independent copy. The frontend can supply a still-open PNG on retry only if it matches the local record.

## State

```mermaid
flowchart LR
  UI["UI mutates state<br/>(the active rider)"] -- "save_profile" --> S["state.rs<br/>defaults · ids · updatedAt<br/>atomic write"]
  S --> J[("state.json")]
  S --> K[("secrets.json<br/>owner-only")]
  RS["Rust-side changes<br/>(switch, create, delete, sync)"] -- "fresh app_state" --> UI
  J <-. "sync.rs merge" .-> CF[("cloud folder<br/>zwoTrainer/profiles")]
```

- The **profile schema belongs to the UI**. `state.rs` guarantees defaults, ids, `updatedAt` and atomic writes, and never drops unknown keys.
- Additive schema changes need no migration: add defaults in `default_settings()` / `default_profile()` and handle missing keys in the UI with `?.` and `??`.
- **Garmin photos** use local image and job records. Rust preserves verified FIT associations and confirmed photo receipts across profile saves and [sync](/how-it-works/sync#upload-a-ride-and-its-photo-from-different-computers). The recording computer rechecks remote activity details against its original FIT on manual attachment.
- **Machine-local** settings (devices, workouts folder, Garmin folder, updates, compact geometry) never sync.

## UI modules

| Module | Role |
|---|---|
| `app.js` | entry and wiring only: boot, app state from Rust, theme and language, routing |
| `core.js` | shared state (`state`, `profiles`, `library`, `ride`, changed only via setters), DOM helpers, dialogs, toasts |
| `actions.js` | `data-act` click delegation, menus, favourites, plan actions |
| `views/*.js` | one module per screen, mirroring `css/views/` |
| `ride/ride.js` · `coach.js` · `summary.js` | the Ride class, the coach line, the end of a ride |
| `garmin-choice.js` | Stores the per-rider photo preference, enabled by default. The summary and history pass the image availability for one FIT to `connections.js`. Automatic photos wait for both the saved PNG and a verified FIT result. Rust rechecks the account, upload evidence and preference before sending. |
| `garmin-photo.js` | Shared photo status and recovery actions. On `garmin-photo-changed`, recheck the matching rider and ride outside active workouts. Opening any view also reads native status. |
| `components/summary-image.js` | Shared preview, keyboard navigation and offline export from the completion dialog and history |
| `ride/summary-image.js` | Offline Canvas rendering and asynchronous PNG encoding from the ride snapshot taken by `summary.js` |
| `compact.js` | compact-view layout logic (pure, node-tested) and transitions |
| `render.js` | zones, colours, zone bands, charts, gauges |
| `html.js` | the ``html`…` `` tagged template: escapes every value; `mount()` is the only `innerHTML` writer |
| `i18n/` | `t()`, plurals, en / de / fr dictionaries |

Several modules import each other (for example `app.js` ↔ `actions.js`). That is safe only because no module calls into another at evaluation time; each module's header names its cycles. Keep top-level module code free of calls into other UI modules.

- Reassigned shared bindings (`state`, `profiles`, `library`, `ride`, `justDone`, `pointerFocused`) are live exports from `core.js`; change them only through `setState()`, `setProfiles()`, `setLibrary()`, `setRide()`, `setJustDone()` and `setPointerFocused()`. Module-owned state uses the same setter pattern.
- Keep `views/parts.js` depending only on `core.js` and leaf modules so any view can import it. Code moved out of the `Ride` class takes the ride as its first argument instead of patching the class prototype.

## CSS

Plain CSS in cascade layers, no build step: `tokens` → `base` → `components` → `views` → `utilities`. A component file never names a view; a view adapts a component in its own file. Details: [DESIGN.md](https://github.com/steffenr/zwo-trainer/blob/develop/DESIGN.md#css-structure).

## Security surface

- CSP `default-src 'self'` (no inline script, no eval), `object-src`, `frame-src`, `base-uri` and `form-action` all `'none'`. `style-src 'unsafe-inline'` is required for the inline SVG styles.
- `capabilities/default.json` grants `core:default` and `core:window:allow-start-dragging` (dragging the window by the top bar or the compact view) to the `main` window only. The Garmin sign-in window has no IPC at all.
- Markup reaches the DOM only through `mount()` in `html.js`; `scripts/check-html.mjs` enforces it. Workout names come from files and are always escaped.
- Descriptions are rendered by a tiny Markdown renderer that escapes everything and links `https://` only.
- Send user-managed workout files and folders to the system Trash (`trash` crate). Rider deletion permanently removes generated files inside the profile. For synced deletions, verify local image ownership and the PNG checksum before removal. Preserve exported copies.

## Commands and events

Check `generate_handler!` and the corresponding command signatures in [lib.rs](https://github.com/steffenr/zwo-trainer/blob/develop/src-tauri/src/lib.rs) for the current IPC surface. Register each new command there. Keep `Result<T, String>` errors short and actionable because the UI displays them directly.

Match event producers to the listeners in [ble.js](https://github.com/steffenr/zwo-trainer/blob/develop/ui/js/ble.js), [garmin-photo.js](https://github.com/steffenr/zwo-trainer/blob/develop/ui/js/garmin-photo.js) and [updates.js](https://github.com/steffenr/zwo-trainer/blob/develop/ui/js/updates.js).

| Event | Payload |
|---|---|
| `device-status` | Device kind, connection and reconnect state, name, ERG availability and denial warning, or controller count and IDs |
| `sensor` | Partial readings for power, cadence, speed and heart rate |
| `battery` | Device kind, ID and level (0–100) |
| `button` | Button, device and optional alternative action for ERG |
| `ctrl-raw` | Device and hexadecimal payload |
| `garmin-photo-changed` | Rider and ride IDs (`riderId`, `rideId`) for a completed photo operation. The main window queries the current result. |
| `update-progress` | Downloaded and total bytes, emitted on percentage changes |
