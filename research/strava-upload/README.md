# Strava upload: reference material

Material for the discussion in [issue #100](https://github.com/steffenr/zwo-trainer/issues/100). This branch is for reading only and is not meant to be merged.

| File | Content |
|---|---|
| [strava-upload-analysis.md](strava-upload-analysis.md) | full report: all 171 apps, code comparison, Strava's rules, plan for zwoTrainer |
| [strava-phase1-manual-import.patch](strava-phase1-manual-import.patch) | prototype of the import button (option B, probably obsolete) |
| [strava-phase2-backend-prototype.patch](strava-phase2-backend-prototype.patch) | backend prototype for direct upload with the rider's own API app (option C) |

The patches are based on commit `65ba7a9` and are applied in this order. They pass the project's Rust tests, but were never used with a real Strava account. The second one has no settings screen yet.
