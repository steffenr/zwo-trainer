# Releasing zwoTrainer

GitHub Actions builds and publishes the app and website. Use the Release workflow on `develop` for version bumps. Keep the version in `src-tauri/Cargo.toml` and its lockfile mirror. Tauri reads it from Cargo.

## Workflows

| Workflow | Runs | What it does |
|---|---|---|
| **CI** (`ci.yml`) | every push to `develop` and every PR | [Tests and checks](/development/testing), including knowledge links, the docs build and Rust tests on all three platforms. |
| **Release** (`release.yml`) | by hand: *Actions → Release → Run workflow* on `develop`, pick **patch / minor / major** | Runs the full CI first and stops if anything fails. Then bumps the version in `src-tauri/Cargo.toml` (the only place it lives) and `Cargo.lock`, commits `chore(release): X`, tags `vX` and pushes commit and tag together (atomically). One run at a time. Needs the repository secret `RELEASE_PAT` (a token with *Contents: read & write*), because pushes made with the default token don't start other workflows. |
| **Build** (`build-app.yml`) | every `v*` tag | Builds macOS Apple silicon + Intel, Windows x64 and Linux x64 in parallel, then publishes one GitHub release with all installers, notes generated from the commits since the previous tag and `THIRD-PARTY-NOTICES.html` (licences of zwoWorkoutBuilder and all bundled Rust crates, generated with [cargo-about](https://github.com/EmbarkStudios/cargo-about) from `src-tauri/about.toml` and `about.hbs`). A manual run is a test build: the installers are attached to the run. |
| **Website** (`pages.yml`) | last step of each release build, or by hand | Builds the site (`docs-site/`: home, features, download and the docs) and uploads it to the netcup webhosting behind zwotrainer.cc as of the latest release, with the current version filled into the download page. The optional `ref` (e.g. `develop`) deploys another branch for an urgent site fix. Site changes on `develop` go live with the next release. One-time setup: the three `NETCUP_*` secrets under *Settings → Secrets and variables → Actions*. |
| **Dependabot** (`.github/dependabot.yml`) | monthly | Pull requests against `develop`: all GitHub Actions in one, Rust minor and patch updates in one, each major crate update (e.g. `tauri`, `btleplug`) on its own. |

## In-app updates

With the secret `TAURI_SIGNING_PRIVATE_KEY` in the `release` environment (open to `v*` tags only), plus `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has one, *Build* also signs update files. `src-tauri/tauri.updater.conf.json` turns on `createUpdaterArtifacts`, and the release gets the macOS `.app.tar.gz` bundles and a `latest.json` (`scripts/updater-manifest.mjs`) that the apps read from `releases/latest/download/latest.json`. Without the secret, builds still work, just without update files.

One-time setup: `scripts/setup-updater-key.sh` creates the key in `~/.tauri/`, writes the public key into `tauri.conf.json`, creates the environment and sets both secrets with `gh`. Run it again with the existing key to only move the secrets. Back up the key and password: without them, installed apps can't be updated any more.

### Bundles and signatures

Native installers are unsigned. macOS uses ad-hoc signing to keep Bluetooth permissions stable. Linux packages depend on `bluez`. Update signatures are separate. The private key belongs only in the maintainer's protected backup and the tag-restricted release environment. Keep the public key in `plugins.updater.pubkey`. With the placeholder public key the app disables update checks.

Keep the architecture suffix on each macOS update archive so both fit in one release. [The manifest script](https://github.com/steffenr/zwo-trainer/blob/develop/scripts/updater-manifest.mjs) embeds signatures for both Mac architectures, Windows NSIS and MSI, and Linux AppImage, deb and rpm. Preserve bundle-specific keys and the default per-platform fallback. Partial signatures fail publication. With no signatures the workflow warns and skips the manifest. Drafts and prereleases do not reach the latest-release endpoint.

### Changing the key

Installed apps trust the public key they shipped with. Keep the old signing secrets available until the transition release is published.

1. Generate a new pair outside the repository. Back up the private key and password. Put only the new public key in `tauri.conf.json`.
2. Publish one release carrying the new public key **signed with the old private key**. Check that an installation using the old key can update.
3. Allow riders time to install that release. After several weeks, run `KEY=<new-key-path> scripts/setup-updater-key.sh` with the actual private key path to replace the environment secrets. Sign subsequent releases with the new key.

Riders who miss the transition need a manual install. If the old private key is unavailable both locally and in CI, existing installations also need a manual install.

### Runtime behaviour

[The UI](https://github.com/steffenr/zwo-trainer/blob/develop/ui/js/updates.js) schedules automatic checks eight seconds after startup and then every six hours when enabled. Defer checks, prompts and installation during rides. Closing a ride can surface a pending update. Choosing Later hides that version until restart.

Keep the plugin behind [Rust commands](https://github.com/steffenr/zwo-trainer/blob/develop/src-tauri/src/updater.rs). Installation takes the pending update, downloads and verifies it, installs it and restarts the app. Preserve the pending update on failure so the rider can retry. Run `node --test scripts/updater-manifest.test.mjs` when changing update packaging.

## By hand

```bash
node scripts/sync-version.mjs 1.2.0
git add src-tauri/Cargo.toml src-tauri/Cargo.lock
git diff --staged
git commit -m "chore(release): 1.2.0"
git tag -a v1.2.0 -m v1.2.0 && git push --atomic origin develop v1.2.0
```

Use an annotated tag. A plain `git tag` creates a lightweight tag, which `git push --follow-tags` doesn't push, so no build would start.

## If the build fails

Re-run *Build* for the existing tag (*Re-run failed jobs* on that run). Don't run *Release* again: it would bump to the next version.
