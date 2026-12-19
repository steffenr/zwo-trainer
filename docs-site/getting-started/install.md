# Install

zwoTrainer is a desktop app for macOS, Windows and Linux. Every release on GitHub has installers for all of them; the [download page](https://steffenr.github.io/zwo-trainer/download.html) always points at the newest one. There is no account to create and nothing to pay.

## Pick your file

| Platform | File | First launch |
|---|---|---|
| macOS 13+ (Apple silicon) | `zwoTrainer_<version>_aarch64.dmg` | Right-click the app → **Open** (or System Settings → Privacy & Security → **Open Anyway**), then allow Bluetooth. |
| macOS 13+ (Intel) | `zwoTrainer_<version>_x64.dmg` | as above |
| Windows 10/11 (x64) | `zwoTrainer_<version>_x64-setup.exe` or `.msi` | SmartScreen: **More info → Run anyway**. Turn Bluetooth on in Settings; no pairing needed. |
| Linux (x64) | `.deb`, `.rpm` or `.AppImage` | Needs BlueZ (`bluetoothd`) running; the `.deb` and `.rpm` pull it in. |

All files are on the [latest release](https://github.com/steffenr/zwo-trainer/releases/latest), together with `THIRD-PARTY-NOTICES.html` (the licences of everything bundled).

## Why the system warns you once

The installers are not code-signed with a paid Apple or Microsoft certificate, so macOS Gatekeeper and Windows SmartScreen don't know the publisher. That is the only reason for the prompt. After the first launch it doesn't appear again.

On macOS the app is signed ad hoc. That keeps the Bluetooth permission stable across updates: you allow Bluetooth once, not after every version.

::: tip Updates are signed, even though installers are not
The in-app updater checks a separate signature on every update file and refuses anything that doesn't match the project's key. See [Updates](/how-it-works/updates).
:::

## Keep the system's web engine current

The window is drawn by the system's own web engine, and the interface uses modern CSS (cascade layers and nesting). With an older engine the screens appear unstyled, and zwoTrainer shows a notice asking you to update the system.

| Platform | Engine | Needed |
|---|---|---|
| macOS | Safari's WebKit | Safari 17 or newer (comes with current macOS updates) |
| Windows | WebView2 | updates itself |
| Linux | WebKitGTK | 2.42 or newer |

## Platforms in practice

zwoTrainer is developed and ridden on macOS. The Windows and Linux builds use the same code and are tested in CI on every push, but get less real-world riding. If something behaves differently on your platform, [open an issue](https://github.com/steffenr/zwo-trainer/issues).

## Updates

zwoTrainer updates itself. A few seconds after launch, and every 6 hours while it runs, it looks for a newer release. If there is one, a small card in the bottom-right corner offers **Install & restart**, **Later** and **What's new**. It never interrupts a ride: an update found during one is offered when the ride ends.

Switch automatic checks off, or check by hand, under **Settings → App → Updates**. Details: [Updates](/how-it-works/updates).

## Build it yourself

Rust 1.90 and the Tauri CLI are enough; see [Build from source](/development/).

## Next

[Your first ride](/getting-started/first-ride): workouts folder, your numbers, devices, go.
