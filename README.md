<h1 align="center">
    <img width="250" alt="zwotrainer-logo-with-text" src="https://github.com/user-attachments/assets/1cc4ccb5-bf43-4cce-83c5-4fb7bd7a90dc" />
</h1>

# zwoTrainer

zwoTrainer rides Zwift `.zwo` workouts on a Bluetooth smart trainer in ERG mode and turns folders of workouts into training plans. Every ride is recorded as a FIT file and can be uploaded to Garmin Connect (and from there to Strava) and Intervals.icu. It runs on macOS, Windows and Linux. No subscription or account is required.

**[Documentation](https://steffenr.github.io/zwo-trainer/)** · **[Download](https://steffenr.github.io/zwo-trainer/download)** · **[Latest release](https://github.com/steffenr/zwo-trainer/releases/latest)** · **[MIT License](LICENSE)**

- **Plans and workouts:** ride a folder as a plan, or create plans and single workouts offline.
- **Workout images** show your power against the targets. Save a PNG offline. By default, zwoTrainer attaches it to the verified Garmin Connect activity. You can turn this off in Settings → Connections.
- **FTP tests:** Ramp, Ramp Lite, 20-minute, 8-minute and Power Profile, plus test workouts from your library.
- **Devices:** smart trainers (FTMS), power meters, heart-rate straps, Zwift Ride / Click / Play and OpenBikeControl controllers, with virtual shifting.
- **Riders:** profiles with their own FTP, zones, history and devices, optionally synced through a cloud folder.
- **English, German and French.**

## Get started

1. [Download](https://steffenr.github.io/zwo-trainer/download) the installer for your system. The installers are unsigned, so the system asks once on first launch; the [install guide](https://steffenr.github.io/zwo-trainer/getting-started/install) shows what to click.
2. Follow the [first ride](https://steffenr.github.io/zwo-trainer/getting-started/first-ride): point zwoTrainer at a folder of `.zwo` files, enter your FTP and connect your trainer. No hardware at hand? Every device dialog has **Use simulator**.

## Documentation

The full documentation is at **[steffenr.github.io/zwo-trainer](https://steffenr.github.io/zwo-trainer/)**; its source is in [`docs-site/`](docs-site/).

| | |
|---|---|
| [Guide](https://steffenr.github.io/zwo-trainer/guide/app-tour) | every screen, from plans and the builders to riding, history and settings |
| [How it works](https://steffenr.github.io/zwo-trainer/how-it-works/erg) | ERG, zones, FTP tests, virtual shifting, recording, sync, updates |
| [Devices & services](https://steffenr.github.io/zwo-trainer/connections/devices) | trainers, controllers, Garmin, Strava, Intervals.icu, COROS |
| [Reference](https://steffenr.github.io/zwo-trainer/reference/keyboard) | keyboard shortcuts, the `.zwo` format, where your data lives |
| [Help](https://steffenr.github.io/zwo-trainer/help/troubleshooting) | troubleshooting, FAQ, glossary |

## Contributing

Built with **Tauri 2**: a Rust core and a plain HTML/CSS/JS interface, with no Node and no bundler in the app.

- [Build from source](https://steffenr.github.io/zwo-trainer/development/), plus architecture, testing and releasing.
- Start with [AGENTS.md](AGENTS.md) to find project rules, topic guides and checks for your change.
- [DESIGN.md](DESIGN.md): the visual design system.

## Support

zwoTrainer is a spare-time project and stays free software. If it is useful to you:

<a href="https://buymeacoffee.com/steffenr"><img
  src="https://camo.githubusercontent.com/c28781810ec561314c0480f2a773391df0006ce9f6fc92c1e36dee408ab2869e/68747470733a2f2f63646e2e6275796d6561636f666665652e636f6d2f627574746f6e732f76322f64656661756c742d79656c6c6f772e706e67"
  alt="Buy Me a Coffee" width="150" height="42"></a>

## License

zwoTrainer is free and open source under the [MIT License](LICENSE) © 2026 SteffenR.

The offline generator adapts code and derived data from [zwoWorkoutBuilder](https://github.com/steffenr/zwo-workout-builder) under the MIT License (© 2026 SteffenR). See the [source revision and adaptations](docs-site/development/workout-builder.md).

The installers bundle open-source Rust crates under their own licences (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and others). Their notices are attached to every release as `THIRD-PARTY-NOTICES.html` and linked in the app under *Settings → App → About*. The countdown and end-of-workout sounds in `ui/sounds/` are under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) (public domain). Zwift, Garmin, Strava, Intervals.icu and COROS are trademarks of their owners; zwoTrainer isn't affiliated with them.
