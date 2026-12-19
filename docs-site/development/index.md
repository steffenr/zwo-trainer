# Build from source

zwoTrainer is a [Tauri 2](https://tauri.app) app: a Rust core and a plain HTML, CSS and JavaScript interface with no bundler, no framework and no Node at runtime. Building it needs Rust and the platform's Tauri prerequisites, nothing else.

Before changing code, read [AGENTS.md](https://github.com/steffenr/zwo-trainer/blob/develop/AGENTS.md) (architecture, conventions, the gotchas) and [DESIGN.md](https://github.com/steffenr/zwo-trainer/blob/develop/DESIGN.md) (the visual system). They are written for humans and coding agents alike.

## Prerequisites

Rust **1.90+** (`rustup`) and:

- **macOS 13+:** Xcode command-line tools (`xcode-select --install`).
- **Windows 10/11:** Microsoft C++ Build Tools and WebView2 (preinstalled on Windows 11).
- **Linux (Debian/Ubuntu):** `sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libdbus-1-dev pkg-config`

## Run and build

```bash
cargo install tauri-cli --version "^2" --locked   # once
cargo tauri dev          # run in development (from the repository root)
cargo tauri build        # release build for this platform
```

Installers end up in `src-tauri/target/release/bundle/`. On the first Bluetooth search macOS asks for access; if you declined, allow it under **System Settings → Privacy & Security → Bluetooth**.

### Development switches

| URL parameter | Effect |
|---|---|
| `?sim=1` | start simulated trainer, strap and controller |
| `?speed=N` | fast-forward time N× (recordings stay at 1 Hz) |
| `?profile=<id>` | skip "Who's riding?" |

## Product principles

Changes are measured against these; see [AGENTS.md](https://github.com/steffenr/zwo-trainer/blob/develop/AGENTS.md#what-this-is):

- **Lightweight and fast:** no bundler, no frontend framework, no runtime downloads (except the signed update and the Garmin consumer pair). Start-up and a scan of ~2,600 files stay well under a second.
- **Not in scope:** video courses, calendar scheduling, music, social features.
- **Calm UX:** few controls, destructive actions behind "⋯" and a confirmation, the same top bar everywhere.
- **The rider's data is theirs:** local JSON files, optional sync through a folder the user picks, no telemetry.

## Where to go next

| Page | For |
|---|---|
| [Architecture](/development/architecture) | how the Rust core and the UI fit together |
| [Testing and checks](/development/testing) | every test and check CI runs, and how to run them |
| [Screenshots and website](/development/screenshots) | the scripted screenshots and the static site |
| [Writing these docs](/development/docs) | this VitePress site |
| [Releasing](/development/releasing) | CI, releases, update signing |
| [Workout builder](/development/workout-builder) · [Plan builder](/development/plan-builder) | generator sources, safety rules, measurements |
