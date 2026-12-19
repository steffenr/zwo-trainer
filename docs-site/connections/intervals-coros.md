# Intervals.icu and COROS

Besides Garmin, zwoTrainer uploads to Intervals.icu automatically and prepares a manual import for COROS. Both are under **Settings → Connections → More platforms**.

| Platform | How | Set-up |
|---|---|---|
| **Intervals.icu** | **automatic upload** through its official API | Create an API key and paste it in |
| **COROS** | **manual import** into the Training Hub | Turn on *Show import button* |

## Intervals.icu

1. On intervals.icu open **Settings → Developer Settings** and create an API key.
2. Paste it into zwoTrainer (no spaces) and choose the upload mode: *Off*, *Manual* or *Automatic*.

Uploads carry the workout's name, like Garmin uploads. The key is stored in `secrets.json` on this computer and is never synced; enter it on each computer.

## COROS

The COROS Training Hub accepts only ZIP files and has no upload interface for apps like this one. With *Show import button* on, after a ride:

1. **Import…** saves the ride as a **ZIP**, shows it in Finder (Explorer, Files) and opens the Training Hub.
2. There, choose **Activity List → Import Data** and pick the ZIP zwoTrainer highlighted, not a `.fit`.

Processing in the Training Hub can take a few minutes.

## After a ride

The summary lists Garmin, Intervals.icu and COROS with *Upload* or *Import…*; automatic uploads start by themselves.

- **Short rides:** a ride under 15 minutes (a test spin, a stopped workout) isn't uploaded automatically. The summary asks: *Upload* sends it everywhere it would have gone; *Don't upload* keeps it on your computer.
- **Later:** in the [history](/guide/history), a ✓ marks where a ride went, and the row's **⋯** menu sends older rides to the others.

## Other platforms

Wahoo, TrainingPeaks and Suunto accept uploads only from approved partner apps, so zwoTrainer doesn't offer them. TrainingPeaks and many others can be linked in Garmin Connect, which then forwards your rides.
