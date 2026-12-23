# Riding a workout

The ride screen is built to be read from a metre or two away, sweating. Three panels sit above the workout chart; the controls are below it.

<Shot name="ride" alt="Ride screen mid-workout: Live panel with gauge, Current segment ring with target, Next segment and the workout chart with live traces" />

## What you see

| Panel | Shows |
|---|---|
| **Live** (left quarter) | The watt gauge with target and actual power, then power, cadence, speed and heart rate with small bars. |
| **Current segment** (middle) | The target in watts in the ring with % FTP below, target power and cadence, segment time with a progress bar, time remaining, and the coach line. |
| **Next segment** (right quarter) | Watts in the colour of the coming zone (the stripe beside it too), % FTP, duration and, if set, target cadence. |

**The chart** has a watt axis, dims finished segments and draws your live power, cadence and heart rate (each can be switched off with the legend; remembered per rider). Every bar is coloured by the zones it passes through: a warm-up from 45 % to 80 % FTP is drawn in grey, blue and green bands that change exactly where its power crosses a zone limit. See [Zones](/how-it-works/zones).

In full screen the clock and readouts grow with the window.

## Starting

The ride opens on **Ready**. It starts after about **2 seconds of pedalling** (power or cadence above 20), or press <kbd>Space</kbd> or ▶. When a workout has free-ride or all-out segments, the Ready screen also asks for **Real gears** or **Virtual gears easy / medium / hard**.

## During the ride

- **ERG** follows every target second by second, ramps included. Targets stay inside the power range your trainer reports, so it never rejects one. Details: [ERG and trainer control](/how-it-works/erg).
- **Intensity:** **−** / **+** next to play, or <kbd>↑</kbd> / <kbd>↓</kbd> for ±1 % (<kbd>Shift</kbd> ±10 %), scales every target between 50 % and 150 %.
- **Free-ride and all-out segments** release ERG; you ride with your gears or [virtual gears](/how-it-works/virtual-shifting).
- **Cadence targets:** the Live panel shows `86 / 90 rpm` and the bar turns **green** on target, **amber** 5–10 rpm off and **red** beyond 10 rpm. The next segment's cadence shows in its panel so you can prepare.
- **Skipping:** <kbd>←</kbd> / <kbd>→</kbd> or ⏮ ⏭ jump to the previous or next segment; ↺ and ↻ jump back or forward one minute. Skipped seconds are never recorded.
- **Auto-pause:** after 3 seconds without power or cadence the workout pauses, and it resumes as soon as you pedal (1 second). Switch it off under **Settings → Riding**.
- **Coach line:** one short message at a time under the current-segment values. The workout's own text messages come first, then pacing warnings, cadence off target for 5 seconds, and cues in hard segments (<Z n="4" /> and up). Switch the automatic hints off under **Settings → Riding → Coach hints**.
- **Sounds:** a countdown in the last 3 seconds before each target change. Three rising notes mean power goes up, three falling notes down, a plain beep about the same (within 3 % FTP). A chime plays when a workout is ridden to the end (not after FTP tests). Each can be switched off under **Settings → Riding**.
- **Feedback:** every button press shows a short confirmation. The display stays awake, and on macOS App Nap is disabled so ERG keeps updating in the background.

Keyboard: [Keyboard shortcuts](/reference/keyboard). Controller buttons: [Controllers](/connections/controllers).

::: tip Watching something on the side?
**Compact view** (<kbd>C</kbd>) shrinks the ride to a 960 × 195 bar you can put above a video. See [Compact view](/guide/compact-view).
:::

## Finishing

Ride to the end, or press ⏹ and choose what to do with a partial ride. In a plan, ending early offers **Save as done**, **Count as skipped** or **Discard**.

<Shot name="summary-card" card alt="Tempo Surges ride summary with a thumbnail beside the statistics and a photo icon marked × beside the Garmin upload" />

The summary shows time, average power, NP, average heart rate, cadence and energy, then the upload status for each connected platform (or a manual import) and **Save .fit**. In a plan, the next workout is offered with **Start next now**.

Look for the photo icon to the left of Garmin’s **Uploaded ✓**. Select the icon marked **×** to attach the image. A **✓** on the icon means the photo is attached. With [automatic photos](/connections/garmin#attach-a-workout-photo) enabled, zwoTrainer attaches the image when both the PNG and verified activity are ready. If verification is pending, **Check activity again** [checks the activity and account](/connections/garmin#check-a-garmin-activity) without uploading the FIT again.

When you save a recorded workout, a thumbnail appears beside the numbers. It shows the workout title and planned time, local start date and power profile, with duration, average power, NP, TSS, IF and energy when available. For a plan ride, the plan name appears beside the time. Long names shrink to fit.

The chart follows the seconds you rode, including repeats and intensity changes. It leaves out pauses and skipped sections and ends where you stopped. The colours show the target zones. In free rides and all-out efforts they show your measured power, even with virtual shifting. FTP tests keep the zones you started with when you accept a new FTP.

The line shows your average power over the last three seconds. It drops to the baseline when you coast at zero watts and breaks when readings are missing. If no power was recorded, you’ll see your targets with **No power data** or just the title, date and duration if there were no targets either. Even a single recorded second gets an image. A short ride may have no TSS yet. A calculated TSS of zero still appears.

Select the thumbnail to open the preview. Choose **Save PNG** to [save a copy](/guide/history#workout-images) without a Garmin account or internet access. **Back** or <kbd>Esc</kbd> returns to the thumbnail. You can still decide whether to accept a new FTP or upload a short ride. Uploads already in progress continue while you look at the image.

The app saves the image offline. You can choose **Done** or start the next workout while it finishes. Reopen the original from [Ride history](/guide/history#workout-images) on this computer. If you see **Retry** beside an image error, try again before leaving the summary. This won’t repeat the FIT upload. If automatic photos were on for this upload, the photo can follow once the image is saved.

For rides **under 15 minutes** after rounding to the nearest second, the summary asks once about all automatic destinations. **Garmin Connect with photo** means that choosing **Upload** includes the workout image. To send only the FIT, turn off automatic photos in [Settings](/guide/settings#connections) before the ride.

**Don’t upload** or leaving the summary skips the remaining automatic transfers. You can still upload individually. Starting one service yourself removes it from the question.

**Discard** skips the FIT file, image and history entry.

What goes into the file: [Recording and FIT files](/how-it-works/recording).
