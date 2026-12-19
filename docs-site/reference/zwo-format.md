# ZWO files

A `.zwo` file is Zwift's XML workout format. zwoTrainer reads every file with one parser (in the app's Rust core) and writes standard files any Zwift-compatible app can ride.

## A small example

```xml
<workout_file>
  <author>You</author>
  <name>Sweet Spot 3x12</name>
  <description>Three blocks just below threshold.</description>
  <tags><tag name="SST"/></tags>
  <sportType>bike</sportType>
  <workout>
    <Warmup Duration="600" PowerLow="0.45" PowerHigh="0.75"/>
    <IntervalsT Repeat="3" OnDuration="720" OffDuration="300"
                OnPower="0.90" OffPower="0.55" Cadence="90" CadenceResting="85">
      <textevent timeoffset="10" message="Settle in, 90 rpm"/>
    </IntervalsT>
    <FreeRide Duration="300"/>
    <Cooldown Duration="600" PowerLow="0.65" PowerHigh="0.40"/>
  </workout>
</workout_file>
```

Power is a **fraction of FTP** (0.90 = 90 %), durations are seconds.

## Elements

| Element | Read as | Power attributes |
|---|---|---|
| `SteadyState`, `SolidState` | one steady block | `Power` (or `PowerLow`) |
| `Warmup`, `Cooldown`, `Ramp` | a ramp from start to end | `PowerLow` = start, `PowerHigh` = end |
| `IntervalsT` | `Repeat` × (on + off) | `OnPower` / `OffPower` (or `PowerOnHigh`/`Low`, `PowerOffHigh`/`Low`), `OnDuration`, `OffDuration` |
| `FreeRide` | no target, ERG released | — |
| `MaxEffort` | an all-out effort, ERG released | — |
| `textevent` | a message at `timeoffset` seconds | inside an element: relative to it; at workout level: absolute |

**Ramps follow Zwift's rule:** `PowerLow` is the start value and `PowerHigh` the end value, so a cool-down from 65 % to 40 % is `PowerLow="0.65" PowerHigh="0.40"`.

**Cadence:** `Cadence` (a target) or `CadenceLow` / `CadenceHigh` (a range) on any element; `CadenceResting` for the off part of `IntervalsT`.

**Text events inside `IntervalsT`** count from the start of the whole block and are spread over the right repetition.

Element and attribute names are matched without regard to case. Unknown elements are ignored.

## Metadata

`name`, `author`, `description` and `tags` are read. The description shows in the workout details. Tags help recognise tests; planned tests carry a protocol tag written by the plan builder.

## Limits

| Limit | Value | Why |
|---|---|---|
| File size | 2 MB | checked before reading, so a huge file can't stall the scan |
| One element | 24 hours (longer durations are clamped) | |
| Repeats | 1000 | |
| Whole workout | 48 hours; longer files are skipped | |

## What zwoTrainer writes

The [workout builder](/guide/workout-builder) and [plan builder](/guide/plan-builder) write the same standard elements, so other apps can ride the files.

- **Repetitions** are expanded into individual steps, because not every app supports every grouping.
- **A comment** at the end keeps zwoTrainer's own structure: your groups, sawtooth blocks and, for generated workouts, the recipe. Other apps ignore it; zwoTrainer restores the editor from it. If the file was changed elsewhere so that the comment no longer matches, the builder opens it as a copy instead.
- **All-out segments** of planned tests are written as `MaxEffort`.
- **Titles and messages** must be valid XML 1.0 text; the builder flags invisible characters that can't be stored.
