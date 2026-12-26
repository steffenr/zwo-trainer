# Recording and FIT files

Every ride is recorded at one sample per second and saved as a FIT file, the format Garmin, Intervals.icu, TrainingPeaks, Strava and most training tools read. The file is yours: it stays in the app data folder, and you can export or upload it any time.

## One sample per second, no gaps

The file holds as many seconds as the ride timer shows, so duration and TSS count the same time.

The ride loop ticks four times a second; once per second it records power, cadence, heart rate, speed and the segment you're in.

- **Hidden or minimised window:** the system may slow the app down. Each tick fills in every second since the last recorded one, so a late tick never leaves a gap in the file or makes a test effort look short. (On macOS 14+ background throttling is also switched off.)
- **Skipping** to another segment or minute never records the skipped seconds; recording carries on from where the jump lands.
- **Pauses** record nothing, so the file holds only the time you were riding.

## What's in the file

| FIT message | Contents |
|---|---|
| file_id | an indoor cycling activity (see [two flavours](#two-flavours)) |
| workout + workout steps | the workout's name, and up to 100 steps with their power targets |
| record | one per second: power, cadence, heart rate, speed, distance |
| event | timer start and stop |
| lap | **one lap per workout segment**, with its own averages |
| session / activity | totals: time, distance, average and max power, NP, IF, TSS, heart rate, cadence, energy |

Speed and distance come from the trainer, or from [virtual shifting](/how-it-works/virtual-shifting) when it's on.

**Workouts longer than 100 steps** keep only their name in the file, because FIT devices and Garmin Connect cap workouts at 100 steps. The ride itself is complete.

## Power and training load

The ride summary, history, workout image and both FIT files use the same calculation, so they show the same numbers.

- **Coasting** is a measured 0 W. It counts in average power and NP.
- **A sensor dropout** has no reading. A negative reading, as some sensors send while backpedalling, counts as one too. Average power, NP, energy and the workout image leave that second out.
- **Average power** is rounded to whole watts.
- **NP** is the fourth-power average of a 30-second rolling average, rounded to whole watts. It needs 30 power readings.
- **IF** = NP ÷ FTP, with your FTP at the time, rounded to 0.001 in the FIT file and to 0.01 on the workout image.
- **TSS** = seconds × IF² ÷ 3600 × 100, rounded to a whole number. It divides the rounded NP by your FTP and uses that ratio before IF is rounded. Every recorded second counts, dropouts included. Pauses aren't recorded, so they add nothing.

With no power reading at all, these figures stay empty. A ride spent entirely at 0 W shows zeros. A FIT file can hold a TSS of up to 6553. A higher one, which takes an FTP set far too low, is left empty in the file; history and the workout image still show it. Rides saved before this change keep the numbers they were saved with.

## Two flavours

Each ride is saved twice, next to each other:

| File | Identifies as | Used for |
|---|---|---|
| `…_<workout>.fit` | a development device | **FIT** export, Intervals.icu, COROS |
| `…_<workout>.garmin.fit` | a Garmin Edge 500 | Garmin Connect uploads and the manual Garmin import |

[Profile sync](/how-it-works/sync) copies both. Garmin Connect computes Training Effect and VO2max and counts the ride for challenges only for files from Garmin devices, hence the Edge identity for Garmin uploads.

## The activity's name

FIT has no field for an activity title. zwoTrainer writes the workout's name into the file's workout message, which some readers (such as Strautomator) use. After a Garmin upload it also **renames the activity** through Garmin's interface: the workout's name as the title (e.g. *5x6 Sweet Spot 1B*), plan, week and day in the description. Intervals.icu uploads get the same name. Strava is a special case; see [Strava](/connections/strava).

## File names

`YYYY-MM-DD-HH-MM_<workout>.fit` from the ride's start. Two rides started in the same minute get separate files (`…-2.fit`). An existing ride file is never replaced. Paths: [Your data](/reference/data).
