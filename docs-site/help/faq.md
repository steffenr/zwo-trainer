# FAQ

## General

### Is zwoTrainer really free?

Yes, and open source under the MIT License. There is no subscription, account or paid tier. If it's useful to you, you can [buy the author a coffee](https://buymeacoffee.com/steffenr).

### Do I need Zwift?

No. zwoTrainer only uses Zwift's workout file format, `.zwo`. There's no virtual world, avatars or courses, on purpose.

### Can I ride without a workout?

Make a single long **FreeRide** block in the [workout builder](/guide/workout-builder) and ride it with real or virtual gears. It's recorded like any other ride.

### Does it work offline?

Yes. Everything except uploads, sync through your cloud app and the update check works without internet, including the plan and workout generators.

### Which languages?

English, German and French. The app follows your system language until you pick one under **Settings → App**. The home page is also in [German](/de/) and [French](/fr/); the rest of these docs are English.

## Training

### Why is everything a percentage of FTP?

So that workouts and plans fit every rider. A file says "90 %", and zwoTrainer multiplies by **your** FTP when you ride. When your FTP changes, every future workout follows.

### Which FTP test should I take?

The **Ramp Test** is short and needs no pacing. The **20-minute test** is closer to the definition of FTP but needs experience to pace. Stick to one so results are comparable. See [FTP tests](/guide/ftp-tests).

### Why does a test end without a result?

Less than 95 % of the all-out effort was ridden. A shortened effort would give an FTP that's too low, and you'd train too easy for weeks. See [How FTP is measured](/how-it-works/ftp-evaluation).

### Why is a 60-minute workout tagged Z5 when most of it is easy?

The tag is the highest zone with at least 60 seconds and 8 % of the time, because that's what defines the session. See [Zones](/how-it-works/zones#a-workout-s-intensity-tag).

### Why is the TSS in the library different from my ride?

The library estimates TSS from the planned targets; the ride's TSS is calculated from your actual power. Free-ride time is assumed at 60 % FTP in the estimate.

### Does the plan builder adapt to missed workouts?

No. Plans have no calendar: weekdays guide the order, and the next workout waits for you. Skip what you missed, or ride it late.

## Devices

### Do I need a smart trainer?

For ERG, yes: a Bluetooth FTMS trainer. With a power meter on a classic trainer or rollers you can ride every workout with targets on screen, holding them with your gears.

### Can I use ANT+?

No, Bluetooth only.

### Can zwoTrainer and Zwift be connected at the same time?

No. Most trainers accept one connection, and two apps sending targets would fight. Close the other app.

### Does it work with Apple Watch heart rate?

If the watch broadcasts heart rate over Bluetooth (through a broadcasting app on Apple Watch, natively on many Garmin and other watches), yes.

## Uploads

### Why no direct Strava upload?

Strava requires a paid subscription from every API app's owner since 2026. Rides reach Strava through Garmin Connect. See [Strava](/connections/strava).

### Why not TrainingPeaks, Wahoo or Suunto?

They accept uploads only from approved partner apps. Link them in Garmin Connect instead; Garmin forwards your rides.

### Why does Garmin show my ride as from an Edge 500?

So Garmin computes Training Effect and VO2max and counts the ride for challenges. See [Recording](/how-it-works/recording#two-flavours).

### Is my Garmin password safe?

zwoTrainer never sees it. You sign in on Garmin's own page; only the resulting session token is stored, owner-only and never synced.

## Data

### Where is my data?

In plain files on your computer; see [Your data](/reference/data). Nothing is sent anywhere unless you enable it.

### How do I move to a new computer?

Easiest: turn on [profile sync](/how-it-works/sync) on both. Or copy the app data folder and your workouts folder, then sign in to Garmin and paste your Intervals.icu key again.

### Can my partner and I share one computer?

Yes: add a second [rider](/guide/riders). Each has their own FTP, plans, history and devices.
