# Updates

zwoTrainer updates itself from GitHub releases. Updates are checked, downloaded and verified by the app, never during a ride, and only with your click to install.

## When it checks

- **8 seconds after launch**, then **every 6 hours** while it runs,
- only with **Settings → App → Updates → Check for updates automatically** on (the default),
- **never during a ride**. An update found earlier is offered when the ride closes.

**Check now** checks immediately. The setting belongs to this computer and isn't synced.

## The update card

A small card in the bottom-right corner offers:

- **Install & restart**: download, verify, install and restart,
- **Later**: hide it for this version until the next launch,
- **What's new**: the release notes.

While zwoTrainer checks again, **Install & restart** is briefly disabled. If a newer version is available, the card shows it before you can start the download.

If installing fails, the card stays so you can try again. As a fallback, download the newest installer from the [releases page](https://github.com/steffenr/zwo-trainer/releases/latest) and install it over the old version; your data is kept.

## How an update is trusted

```mermaid
flowchart LR
  A["latest.json<br/>(GitHub release)"] --> B["download the file<br/>for this install type"]
  B --> C{"signature matches<br/>the key built into the app?"}
  C -- yes --> D(["install & restart"])
  C -- no --> E(["refuse"])
```

Every update file is signed with the project's update key (a minisign signature, separate from code signing). The public half of that key is built into the app, and anything that doesn't match is refused. The app only reads the newest *published* release, so drafts and pre-releases are never offered.

## Per install type

| Installed as | Updated by |
|---|---|
| macOS `.app` (from the `.dmg`) | the app is replaced in place |
| Windows `.exe` or `.msi` | the same installer type runs; it closes the app first |
| Linux `.AppImage` | the AppImage is replaced |
| Linux `.deb` / `.rpm` | the package is installed; your system asks for your password |

## What the check sends

Only a download of the release manifest from GitHub. No identifier, no usage data. Switch it off and zwoTrainer contacts nothing on its own; see [Your data](/reference/data#what-leaves-your-computer).
