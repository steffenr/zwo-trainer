<h1 align="center">
    <img width="250" alt="zwotrainer-logo-with-text" src="https://github.com/user-attachments/assets/1cc4ccb5-bf43-4cce-83c5-4fb7bd7a90dc" />
</h1>

# zwoTrainer

zwoTrainer rides Zwift `.zwo` workouts on a Bluetooth smart trainer in ERG mode and turns folders of workouts into training plans. Every ride is recorded as a FIT file and uploaded to Garmin Connect (and from there to Strava) and Intervals.icu. It runs on macOS, Windows and Linux.

Build single workouts offline and ride them directly from your own library. No subscription or account is required.

**Website:** [steffenr.github.io/zwo-trainer](https://steffenr.github.io/zwo-trainer/) · **Download:** [latest release](https://github.com/steffenr/zwo-trainer/releases/latest) · **License:** [MIT](LICENSE)

- **Plans:** every folder with a weekly schedule is a plan, or create a 4 to 16 week plan offline around your week. Ride the workouts in order; done and skipped ones are tracked and the next is always suggested.
- **Workouts:** create, edit and ride individual workouts, with search, length and intensity filters, TSS and favorites.
- **FTP tests:** Ramp, Ramp Lite, 20-minute, 8-minute and Power Profile, plus test workouts from your library. One click applies the new FTP.
- **Riders:** profiles with their own FTP, zones, plan progress, history and devices, optionally synced through iCloud Drive, Dropbox or Nextcloud.
- **Devices:** smart trainers (FTMS), power meters, heart-rate straps, Zwift Ride / Click / Play and OpenBikeControl controllers, with virtual shifting.
- **Languages:** English, German and French. zwoTrainer follows your system language until you pick one under Settings → App.

Built with **Tauri 2**: a Rust core and a plain HTML/CSS/JS interface, with no Node and no bundler. Zone colours follow the classic Zwift / WhatsOnZwift palette.

## Support

zwoTrainer is a spare-time project and stays free software. If it is useful to you:

<a href="https://buymeacoffee.com/steffenr"><img
  src="https://camo.githubusercontent.com/c28781810ec561314c0480f2a773391df0006ce9f6fc92c1e36dee408ab2869e/68747470733a2f2f63646e2e6275796d6561636f666665652e636f6d2f627574746f6e732f76322f64656661756c742d79656c6c6f772e706e67"
  alt="Buy Me a Coffee" width="150" height="42"></a>

**Documentation:** [steffenr.github.io/zwo-trainer/docs](https://steffenr.github.io/zwo-trainer/docs/): how to use every screen, how ERG, zones, FTP tests, virtual shifting, recording and sync work underneath, devices and services, troubleshooting, and the developer guide.

---

## Install

Every release on the GitHub **Releases** page has installers for all platforms. They are unsigned, so the system asks once:

| Platform | File | First launch |
|---|---|---|
| macOS 13+ (Apple silicon) | `zwoTrainer_<version>_aarch64.dmg` | Right-click the app → **Open** (or System Settings → Privacy & Security → **Open Anyway**), then allow Bluetooth. |
| macOS 13+ (Intel) | `zwoTrainer_<version>_x64.dmg` | as above |
| Windows 10/11 (x64) | `zwoTrainer_<version>_x64-setup.exe` or `.msi` | SmartScreen: **More info → Run anyway**. Turn Bluetooth on in Settings; no pairing needed. |
| Linux (x64) | `.deb`, `.rpm` or `.AppImage` | Needs BlueZ (`bluetoothd`) running; the `.deb` and `.rpm` pull it in. |

The interface uses modern CSS, so keep the system's web engine current: Safari 17+ on macOS, WebView2 on Windows (updates itself), WebKitGTK 2.42+ on Linux. zwoTrainer then updates itself: it checks GitHub a few seconds after launch and every 6 hours, never interrupts a ride, and installs only files signed with the project's update key. More in [Install](https://steffenr.github.io/zwo-trainer/docs/getting-started/install) and [Updates](https://steffenr.github.io/zwo-trainer/docs/how-it-works/updates).

zwoTrainer is developed and used on macOS. The Windows and Linux builds use the same code and are tested in CI on every push, but get less real-world riding.

## Quick start

1. **Workouts folder.** zwoTrainer reads `~/Downloads/zwo` by default; change it under **Settings → App → Workouts folder**. Sub-folders with a weekly schedule are plans, other sub-folders are collections, and loose `.zwo` files in the root are single workouts.
2. **Your numbers.** Under **Settings → Rider** enter FTP, max heart rate and weight. Weight is needed for W/kg, VO2max and virtual shifting.
3. **Devices.** Click the **Bluetooth** button in the top bar and connect your trainer, heart-rate strap and, optionally, a Zwift controller. They reconnect automatically next time.
4. **Ride.** Pick a plan and press **Start plan**, or switch to **Workouts** and ride anything. The workout starts when you pedal, or press **Space**.

No hardware at hand? Each device dialog has **Use simulator**. The [first ride](https://steffenr.github.io/zwo-trainer/docs/getting-started/first-ride) walks through it step by step.

## Documentation

| Section | What's in it |
|---|---|
| [Get started](https://steffenr.github.io/zwo-trainer/docs/getting-started/install) | Install, first ride, setting up your workout library |
| [Guide](https://steffenr.github.io/zwo-trainer/docs/guide/app-tour) | Every screen: plans, the plan and workout builders, FTP tests, riding, compact view, history, riders, settings |
| [How it works](https://steffenr.github.io/zwo-trainer/docs/how-it-works/erg) | ERG control, zones and TSS, FTP evaluation, virtual shifting, FIT recording, the generators, sync, updates |
| [Devices & services](https://steffenr.github.io/zwo-trainer/docs/connections/devices) | Trainers, power meters, heart rate, controllers, Garmin Connect, Strava, Intervals.icu, COROS |
| [Reference](https://steffenr.github.io/zwo-trainer/docs/reference/keyboard) | Keyboard shortcuts, the `.zwo` format, where your data lives |
| [Help](https://steffenr.github.io/zwo-trainer/docs/help/troubleshooting) | Troubleshooting, FAQ, common pitfalls, glossary |

The docs live in [`docs-site/`](docs-site/) and are published with every release.

## For developers

- **[Development docs](https://steffenr.github.io/zwo-trainer/docs/development/)** ([source](docs-site/development/)): build from source, architecture, testing, screenshots, releasing, and the workout and plan generator internals.
- **[AGENTS.md](AGENTS.md):** architecture, conventions and how to test. Read it before changing code.
- **[DESIGN.md](DESIGN.md):** the visual design system: tokens, typography, components, icons and layout rules.

## License

zwoTrainer is free and open source under the [MIT License](LICENSE) © 2026 SteffenR.

The offline generator adapts code and derived data from [zwoWorkoutBuilder](https://github.com/steffenr/zwo-workout-builder) under the MIT License (© 2026 SteffenR). See the [source revision and adaptations](docs-site/development/workout-builder.md).

The installers bundle open-source Rust crates under their own licences (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and others). Their notices are attached to every release as `THIRD-PARTY-NOTICES.html` and linked in the app under *Settings → App → About*. The countdown and end-of-workout sounds in `ui/sounds/` are under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) (public domain). Zwift, Garmin, Strava, Intervals.icu and COROS are trademarks of their owners; zwoTrainer isn't affiliated with them.
