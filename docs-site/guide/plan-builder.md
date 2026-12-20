# Create a plan

The plan builder writes a 4 to 16 week plan around the days you can actually ride. It runs offline in four steps, shows you every workout before anything is saved, and saves an ordinary plan folder: standard `.zwo` files and a Markdown overview.

<Shot name="planner" alt="Plan preview with weekly TSS bars for indoor and outdoor load, recovery weeks and workout profiles" />

Open it with **Plans → + Create plan** (also offered in an empty library).

## The four steps

### 1. Rider

Check your **FTP**, optional **weight**, structured-training **experience** and **weekly hours** (a 0–35 h slider in half-hour steps). The hours estimate comes from the last six weeks of your ride history; add time you train elsewhere (outdoor rides, other apps). With a weight, the summary also shows your W/kg. Changes here apply only to this plan, not to your rider settings. Select **ⓘ** next to a setting to read what it changes.

<Shot name="planner-rider" alt="Step 1: FTP and weight fields, the hours-per-week slider with its explanation open, and structured-training pills" />

### 2. Goal

Compare nine goals: the coloured bar under each shows which zones its key sessions focus on. Set the plan length by **Number of weeks** (drag the slider or use the arrow keys, **4–16 weeks**, 12 by default) or **Until an event**: pick the event date and the planner counts the weeks from next Monday so the last week is your event week. An event less than 4 weeks away gets the 4-week minimum, so the plan can end after the event; one more than 16 weeks away gets a 16-week plan and the Monday to start it. Plans still have no calendar dates: you choose when to start. *Maintenance* keeps a steady workload between recovery weeks instead of building. Under **Advanced** choose a style, intensity, rider type, focus areas (each with the zone it trains) and cadence drills.

<Shot name="planner-goal" alt="Step 2: goal cards, plan length set to Until an event with the event date and the weeks it gives, and the Advanced settings with training style explained and rider type pills" />

### 3. Training week

Choose **Rest** or **Ride** for each weekday. Switch each ride between **Indoor** and **Outdoor** and set **30–300 minutes** with **−** and **+** (15-minute steps). Switching a day to Rest and back keeps its duration.

<Shot name="planner-week" alt="Training week step: seven day tiles, each with Rest or Ride, Indoor or Outdoor and the ride time with minus and plus buttons" />

The summary compares the time you offer with your usual week: its bar shows indoor and outdoor time, with a mark at your usual hours, and turns amber at more than twice that. The planner may shorten rides or leave days free for recovery and workload limits. You need at least one indoor day, and enough indoor time for any FTP test you add. Warnings about volume and rest are advice; you can ignore them.

Optional **FTP tests** replace an indoor ride at the beginning, the end or both; the **test protocol** choice appears once you add a test. At 250 W, allow 30 minutes for the Ramp Test, 60 for Ramp Test Lite or 75 for the 20-minute test (ramp tests include a five-minute cool-down).

### 4. Preview

Indoor, estimated outdoor and combined totals per week. Select a week's TSS bar to highlight it and open it beside the others. Open an indoor session to see its power zones: click a bar, or Tab to the chart and use the arrow keys, to read targets at your planning FTP. **All segments** lists durations, power, cadence and zones. **Swap for another** replaces it right there (see below). **Close**, ✕ or <kbd>Esc</kbd> returns to the same session.

**Regenerate** draws a new sequence and keeps your plan name.

## Swap and Undo

On an indoor workout, **Swap** (in the row) or **Swap for another** (in its details) looks for a different workout of the same kind and duration with similar difficulty. The chart and totals update in place; **Undo**, in the row or the details, restores the most recently swapped workout. If nothing fits, the row says so and the workout stays. Outdoor estimates and FTP tests are fixed.

<Shot name="planner-session" card alt="A workout's details after Swap for another: chart, zones and the Undo, Swap for another and Close buttons" />

## Changing your answers

Use **Back**, or select a completed step, to review. Changing an answer marks the preview out of date. Change it back, or choose **Restore previous answers**, to return to the same workouts, swaps and Undo. To use the new answers, choose **Regenerate** on Training week; the app asks before replacing swapped workouts. If you cancel or generation fails, the draft keeps both your edits and the previous preview.

## Saving

**Save plan** writes the indoor workouts and a weekly Markdown overview into a new folder in your library, then opens it. Choose **Start plan** when you're ready.

- Day 1 is Monday and day 7 Sunday. Weekdays guide the order; there are no calendar deadlines.
- Only indoor files count towards progress. The overview lists outdoor rides with their estimates, in the language selected when you saved.
- If a file or folder already uses the name, accept the suggested number or cancel and type another name. zwoTrainer never replaces an existing folder.

::: warning If saving fails
Your preview stays. Follow the message beside **Save plan**: check write permissions or free space, then try again. If it still can't be saved safely, choose a writable local workouts folder in **Settings → App**, return to **Create plan** and save again. If the app says the plan was saved but it isn't in the list, use **Settings → App → Rescan**; don't save twice.
:::

## Privacy of the shared files

The saved files contain no personal numbers. Targets are fractions of FTP, and ramp tests use a standard relative profile, because a ramp starting at a known wattage would reveal your FTP. Other riders can use the same folder with their own FTP and progress. Your answers, the recipe and the seed stay on this computer and are not synced.

When you ride a scheduled test, zwoTrainer rebuilds it from its tag for the current rider, so targets and duration can differ from the shared file.

## Drafts

Your draft resumes on this computer under **Create plan**, separately from the workout builder's draft. **Start over…** asks before replacing it. Saving clears the published draft and keeps any newer edits.

How the planner chooses phases, recovery weeks and workouts: [How plans are generated](/how-it-works/plan-generator).
