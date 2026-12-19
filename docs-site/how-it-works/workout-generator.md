# How workouts are generated

**Show suggestions** in the [workout builder](/guide/workout-builder) creates up to three workouts from your choices. Like the plan builder it works offline, from a library of real interval structures rather than random numbers, so every suggestion is a session a coach would recognise.

## From choices to a workout

```mermaid
flowchart TB
  A["type · intensity 1–5<br/>minutes · advanced"] --> B["athlete model<br/>FTP · experience · hours"]
  B --> C["main set from the<br/>interval library"]
  C --> D["fit to the duration<br/>warm-up · fillers · cool-down"]
  D --> E["name<br/>series + main set"]
  E --> F(["three different<br/>suggestions"])
```

1. **Type and intensity.** The workout type picks the category of the main set (endurance, tempo, sweet spot, threshold, VO2max, anaerobic, sprint…). *Pick for me* chooses up to three types: your focus areas first, then the key sessions of your goal and training style. The five intensity levels and your level (from W/kg, weekly hours and structured-training experience) set the work dose. The goal and rider type add matching efforts: longer, lower-cadence climbs for climbers or the Climbing goal, surges for sprinters or Road racing, steady efforts for time triallists or Time trial.
2. **The main set** comes from a library of interval structures with known power and work time per category. It is scaled to the requested duration: short sessions get short-format sets and sub-minute fillers; long ones repeat or extend.
3. **Warm-up and cool-down** wrap the main set. Cadence drills are added only when you ask for them.
4. **Variety:** the three suggestions use different structures. Duplicates are dropped, and two suggestions never share a title.

The data loads the first time you generate, not at app start, so the app stays fast.

## How the name is built

Each card's title has a **series name** and the **main set**:

- **Golden Zone: Sweet Spot 3x10min**: repeats of the same length are counted when they make up at least 60 % of the work time.
- **Tempo 2 efforts, 19min45s**: mixed sets show the total effort time.
- **Endurance** and **recovery** titles carry the total ride time.

Efforts are detected by each category's power threshold, so a sweet-spot set isn't counted as tempo. If two suggestions would get the same title, the second takes another series name of its category. The name is ordinary text afterwards; rename it as you like. Titles are English for now.

## The numbers on each card

Duration, TSS and IF are the same as in the editor and the library: see [Zones, intensity and TSS](/how-it-works/zones#the-numbers-in-the-builder).

## What's saved

The saved `.zwo` is a standard file any app can ride. zwoTrainer adds a comment with your groups and the generator's recipe (category, minutes, intensity, cadence option and seed), so it can reopen the workout exactly as you left it. Your FTP and personal data are not in the file.

Source revision, attribution and data refresh: [Workout builder internals](/development/workout-builder).
