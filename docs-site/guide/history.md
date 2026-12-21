# Ride history

Every finished ride is saved as a FIT file and listed under **Ride history** (the calendar icon in the top bar), with where it was uploaded and a button to export it.

<Shot name="history-card" card wide alt="Ride history table: date, workout, duration, power and TSS, with Garmin upload marks" />

## What a row shows

Date, workout and plan, duration, average power, NP and TSS. A ✓ marks each platform the ride went to; click it to open the activity there.

The newest ride is at the top. Long histories are paged: the list starts with the newest 50 rides and **Show more** adds the next 50.

## What you can do

| Action | Where |
|---|---|
| Upload to Garmin Connect | the **Garmin** button in the row (with Garmin set to *Manual* or after a failure) |
| Check a Garmin activity | **Check activity again** under the workout title [checks the account and activity](/connections/garmin#check-a-garmin-activity) without repeating the FIT upload |
| Upload to the other platforms | the row's **⋯** menu |
| Export the FIT file | **FIT**: saves a copy wherever you choose |
| Apply an older FTP test result | on [FTP Tests](/guide/ftp-tests), in the test history |

If you close the summary during a Garmin upload, the row shows the upload in progress and updates when Garmin responds.

Rides shorter than 15 minutes aren't uploaded automatically. The summary asks first; you can still upload them later from here.

## Where the files are

Each rider's rides live in `activities/<rider id>/` in the app data folder, as `YYYY-MM-DD-HH-MM_<workout>.fit` plus a `.garmin.fit` twin for Garmin Connect. Two rides started in the same minute get separate files (`…-2.fit`); nothing ever replaces an existing ride file. See [Your data](/reference/data) for the exact paths and [Recording and FIT files](/how-it-works/recording) for what's inside.

With [profile sync](/how-it-works/sync) on, ride history and the FIT files travel to your other computers too.
