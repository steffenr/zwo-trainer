# How FTP is measured

A test is only useful if the number is honest. zwoTrainer measures only the efforts that the protocol defines, never "the best 20 minutes of the whole ride", and refuses to give an FTP when an effort wasn't ridden far enough.

## Quick answers

| Question | Answer |
|---|---|
| The test says *Not completed* | Less than 95 % of an all-out effort was ridden. A shortened effort would give a too-low FTP, so there is none and your FTP stays. |
| I stopped the ramp. Is that valid? | Yes. A ramp ends when you can't continue; your best minute of the ramp counts. |
| Why doesn't my warm-up count? | Results come only from the measured parts. A hard warm-up would make a ramp look better, a long recovery would pull a 20-minute effort down. |
| The number looks wrong | Above ±15 % against your current FTP, the summary warns before you apply it. |
| Do I need a weight? | For W/kg and VO2max only. |

## Measured efforts

Every protocol marks the seconds that count. While you ride, each recorded second carries that mark, and the evaluation reads only marked seconds.

| Test | Measured | Formula |
|---|---|---|
| Ramp Test | the ramp steps | FTP = 0.75 × best 60 s **of the ramp** |
| Ramp Test Lite | the ramp steps | FTP = 0.75 × best 60 s of the ramp |
| 20-Minute Test | the 20-minute effort (the 5-minute effort feeds your bests) | FTP = 0.95 × 20-minute average |
| 8-Minute Test | both 8-minute efforts | FTP = 0.90 × the better effort |
| Power Profile | 8 s, 1, 5 and 20 min efforts | FTP = 0.95 × 20-minute average; CP and W′ from 5 and 20 min |

### The 95 % rule

An all-out effort counts only when at least **95 %** of it was ridden. Seconds you skip are not recorded, and inside a measured effort auto-pause is off and skipping is blocked (a jump lands at the start or end of the effort), so a stop counts as 0 W rather than quietly shortening it.

### The end of a ramp

The ramp goes on until you can't hold it: **cadence below 30 rpm, or power below half the target, for 10 seconds**, from the second minute of the ramp on. The trainer then drops to an easy 5-minute cool-down by itself, and the result is already fixed. Pressing ⏹ ends the test at any time.

## Critical Power, W′ and VO2max

**Critical Power (CP)** is the power you could, in theory, hold for a long time; **W′** (W-prime) is the energy above CP you can spend before you fade. Two all-out efforts of different length give both:

```
CP = (P₂·t₂ − P₁·t₁) / (t₂ − t₁)        W′ = (P₁ − CP) · t₁
```

The Power Profile test uses its 5- and 20-minute efforts. The 8-minute test uses both 8-minute efforts and your best 5 and 20 minutes when it can.

**VO2max** needs your weight and is estimated from one of two formulas:

| Basis | Formula | Source |
|---|---|---|
| 8-minute (or ~5-minute) power | `VO2max = 10.8 · W/kg + 7` ml/kg/min | ACSM leg-cycling equation |
| Ramp peak power (best minute) | `VO2max = 0.01141 · W + 0.435` L/min | Hawley & Noakes (1992) |

Both are estimates for comparing yourself over time, not lab values.

## Applying the result

**Use X W as my FTP** sets FTP, recalculates zones in watts and raises your personal bests (5 s, 1, 5, 20 min) where the test beat them. The result is stored either way; an older one can be applied later. With [profile sync](/how-it-works/sync), an applied test reaches your other computers with its FTP, even if the other computer saved something else more recently.

## Tests from your library

Files whose title or name looks like a test (FTP Test, Ramp Test, Critical Power Test, Best effort, Benchmark, Verification test…) are treated as tests:

- **Efforts:** free-ride blocks of at least a minute are all-out efforts, by Zwift's convention, ridden off ERG. A block of ten minutes or more at ≥ 100 % FTP is treated as an effort too, because some exports write efforts that way.
- **Ramps:** a run of at least five rising steps of up to 3 minutes each is a ramp and stays in ERG. If you can't hold it, it ends in the same 5-minute cool-down.
- **The result** comes from the longest completed effort: ≥ 19 min × 0.95, 8–19 min × 0.90, else the ramp × 0.75.
- **A ramp file without a ramp** (a known WhatsOnZwift export problem) offers the built-in Ramp Test instead.

Workouts you built yourself are never treated as tests.

## Tests scheduled by the plan builder

Planned tests are saved with a protocol tag. When you open or ride one, zwoTrainer checks the tag against the file: every one-minute ramp step must follow the shared test's power progression, and the intervals must match. Then it rebuilds the protocol for **your** FTP. A missing step, an unknown or ambiguous tag, or a mismatch makes zwoTrainer ignore the tag and treat the file like any other library workout.
