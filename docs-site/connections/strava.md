# Strava

zwoTrainer has no direct Strava connection. Since 2026, Strava requires a paid subscription from the owner of every API app, which doesn't fit a free project. Rides reach Strava through Garmin Connect instead.

## Set it up once

1. Connect [Garmin Connect](/connections/garmin) in zwoTrainer, with upload mode *Automatic* or *Manual*.
2. In Garmin Connect: **Settings → Connected Apps → Strava**, and allow the link.

Every ride uploaded to Garmin now goes on to Strava, usually within a minute.

## What Strava shows

| Field | On Strava |
|---|---|
| Type | **Indoor Cycling**, correctly |
| Power, heart rate, cadence | all of it |
| Name | Strava's default, e.g. *Morning Ride* |
| Bike | your default bike |

Garmin passes each ride to Strava right after the upload and ignores the name inside the FIT file. zwoTrainer renames the activity on Garmin a moment later, but Strava already has its copy. There is no known way around this without Strava's API.

Rename it by hand, or with a service such as Strautomator (its Garmin integration is a paid feature).

## Without Garmin

Use **FIT** in the [ride history](/guide/history) and drop the file on [strava.com/upload](https://www.strava.com/upload/select).
