# How plans are generated

The [plan builder](/guide/plan-builder) turns your answers into weeks of workouts without a server, an account or an AI service. Everything runs in the app, from a library of interval structures adapted from the [zwoWorkoutBuilder](https://github.com/steffenr/zwo-workout-builder) project. Same answers, same data and same app version give the same plan.

## The shape of a plan

```mermaid
flowchart TB
  A["your answers<br/>FTP · hours · goal · weekdays"] --> B["weekly load targets<br/>phases + recovery weeks"]
  B --> C["sessions per day<br/>indoor · outdoor · tests"]
  C --> D["workout per session<br/>from the interval library"]
  D --> E(["preview → Save plan"])
```

### Plan length

You choose **4 to 16 weeks**, or an **event date**. For an event, the plan starts next Monday and runs until the week that holds the event: weeks = whole weeks from that Monday to the event, plus one. Fewer than 4 become 4. More than 16 become a 16-week plan, and the planner names the later Monday to start it on so it still ends in the event week. Only the resulting number of weeks is used; the saved plan has no calendar dates.

### Phases

Progressive goals move through **base, build and peak**. *Maintenance* keeps the starting weekly target and the same difficulty across its load weeks instead.

### Recovery weeks

Every **fourth week** is a recovery week: its target is 55 % of the average of the three load weeks before it. With a closing FTP test, from six weeks on, the last week is lightened too (unless it already follows a recovery week), so you test fresh.

### Weekly load

Targets start from your **weekly hours**. The slider starts at your average of the last six weeks of ride history; you move it to include riding you don't record here. If the days you offer are far beyond what you've been doing, the planner limits the number of hard sessions. It trims aerobic rides first, then key rides, and can leave easy days free. A week with a full test, or with the minimum ride lengths, can end up slightly above its target.

## Days and sessions

- **Weekdays** are real: Monday is day 1, Sunday day 7. A day with zero minutes is a rest day.
- **Indoor rides** get a workout whose expanded blocks give the TSS and intensity factor you see in the preview, the same numbers as the [workout builder](/how-it-works/zones#the-numbers-in-the-builder).
- **Hard days** get an easy day between them where your week allows it, and none follows the long ride if there is another place. A third hard session is only planned when it fits that way; otherwise you get two and an easy ride instead.
- **Outdoor rides** keep the minutes you offered and are estimated at **55 TSS per hour**, a quarter less in recovery weeks. They appear in the overview, not as files.
- **FTP tests** take an indoor slot, rounded up to a quarter hour and including the five-minute ramp cool-down. Ramp needs at least 80 W of FTP and Ramp Lite 60 W for their targets to fit; the 20-minute test is always available.

## Choosing and swapping workouts

Each session has a category (endurance, tempo, sweet spot, threshold, VO2max…), a duration, a role in the week and a difficulty. The planner picks a structure from the library that fits.

**Swap** keeps the category, duration, role and difficulty, and tries up to twelve variants. It rejects anything identical to the current workout or with an intensity factor more than 0.05 away, and leaves the original in place (for Undo) if nothing fits.

## What leaves your computer

Nothing, unless you sync the workouts folder yourself. The saved folder contains:

- standard indoor `.zwo` files, targets as fractions of FTP,
- one Markdown overview with each week, including outdoor estimates.

Your planning FTP is never written into the files. Ramp tests in particular use a standard relative profile (40 % to 200 % FTP, Lite 32 % to 180 %), because a ramp that starts at a known wattage would reveal your FTP. The step count can still hint at a rough range. When you ride the test, zwoTrainer rebuilds it for the current rider.

Your answers, the private recipe and the seed stay in the draft on this computer and are not part of profile sync.

For maintainers: [Plan builder internals](/development/plan-builder) and the [generator source notes](/development/workout-builder#offline-training-plans).
