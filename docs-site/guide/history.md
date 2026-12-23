# Ride history

Open **Ride history** with the calendar icon in the top bar to see your rides, uploads and available files.

<Shot name="history-card" card wide alt="Ride history with Garmin and Intervals.icu check marks and FIT and Image buttons for Tempo Surges" />

## What a row shows

Date, workout and plan, duration, average power and average heart rate. A ✓ marks each platform the ride went to. Click it to open the activity there.

The newest ride is at the top. Long histories are paged: the list starts with the newest 50 rides and **Show more** adds the next 50.

## What you can do

| Action | Where |
|---|---|
| Upload to Garmin Connect | the **Garmin** button in the row (with Garmin set to *Manual* or after a failure) |
| Attach a workout photo | [**Attach photo to Garmin**](/connections/garmin#attach-a-workout-photo) below a verified activity on the recording computer |
| Recover a photo upload | [**Check photos** or **Retry photo**](/connections/garmin#recover-a-photo-upload) below the ride details. The FIT stays uploaded. |
| Check a Garmin activity | **Check activity again** under the workout title [checks the account and activity](/connections/garmin#check-a-garmin-activity) without repeating the FIT upload |
| Upload to the other platforms | the row's **⋯** menu |
| Export the FIT file | **FIT**: saves a copy wherever you choose |
| Reopen the original workout image | **Image** opens the PNG on the computer where you rode. **Back** or <kbd>Esc</kbd> returns to the same row. |
| Apply an older FTP test result | on [FTP Tests](/guide/ftp-tests), in the test history |

Choosing **Garmin** starts the FIT upload. With [automatic photos](/connections/garmin#attach-a-workout-photo) enabled, the original image follows once Garmin verifies the activity. If asked, choose **Keep enabled** to include the image or press <kbd>Esc</kbd> to skip it this time. The FIT can upload even when the image is missing on this computer.

If you close the summary during a Garmin upload, the row shows progress and any actions you need to take. Once the activity is verified and the photo is attached, only **Garmin ✓** remains for Garmin. Open **Image** to see the photo confirmation.

Rides shorter than 15 minutes aren't uploaded automatically. The summary asks first; you can still upload them later from here.

## Workout images

**Image** appears beside **FIT**, or on its own if the FIT save failed. You can close the summary while the image is being created. If creation fails, use **Retry** before leaving the summary. History keeps the original PNG, so changing your FTP, workout, language or theme won't change the image.

Choose **Save PNG** in the preview or ride summary to save an identical copy offline. The system’s **Save As** dialog starts in Downloads when available. The suggested name uses the ride’s local start date, even if you finished after midnight, and a shortened, filename-safe title. For example, `2026-12-20_Threshold-Steps.png`. Keep the `.png` extension and choose an unused name outside the app’s managed activities folder. Cancelling leaves your files untouched.

If zwoTrainer detects a missing or damaged original, it hides **Attach photo to Garmin** and **Retry photo**. If the image is still open, choose **Save PNG** again to copy the image on screen. Once you close it, history can’t recreate a missing image. If saving fails, try another folder. Some drives, including FAT and exFAT, don’t support the file links used to protect existing copies. Save to your computer first and copy the exported PNG to the drive.

Images stay on the recording computer for the life of the rider profile. Older rides and rides synced from another computer have no image button. Removing or damaging a PNG leaves the ride and its FIT files intact. Deleting the rider permanently removes internal images. Copies saved elsewhere and photos on other services stay in place. If a synced deletion cannot remove an image, **Settings → Connections** shows an error. The next sync tries again.

## Where the files are

Each rider's rides live in `activities/<rider id>/` in the app data folder, as `YYYY-MM-DD-HH-MM_<workout>.fit` plus a `.garmin.fit` twin for Garmin Connect. Two rides started in the same minute get separate files (`…-2.fit`); nothing ever replaces an existing ride file. See [Your data](/reference/data) for the exact paths and [Recording and FIT files](/how-it-works/recording) for what's inside.

With [profile sync](/how-it-works/sync) on, ride history and the FIT files travel to your other computers too.
