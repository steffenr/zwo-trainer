# FTP tests

FTP (functional threshold power) is the power you can hold for about an hour. Every target in zwoTrainer is a percentage of it, so a good FTP makes every workout feel right. **FTP Tests** offers five protocols; one click applies the result and recalculates your zones.

<Shot name="tests" alt="FTP Tests page: current FTP, FTP trend, the five test protocols and earlier results" />

## Which test?

| Test | Protocol | Result | Good for |
|---|---|---|---|
| **Ramp Test** | 5 min at 100 W, then +20 W per minute in ERG until you can't hold it, then an automatic 5-minute cool-down | 75 % of the best 1-minute power | the quickest test (about 20–30 min), little pacing skill needed |
| **Ramp Test Lite** | the same with +10 W per minute | 75 % of the best 1-minute power | beginners and lighter riders |
| **20-Minute Test** | Allen & Coggan: warm-up with spin-ups, 5 min all-out, recovery, 20 min all-out | 95 % of the 20-minute average | experienced riders who can pace |
| **8-Minute Test** | 2 × 8 min all-out with 10 min recovery (CTS) | 90 % of the better effort | a shorter all-out test |
| **Power Profile Test** | 8 s sprint, then 1, 5 and 20 min maximal efforts | FTP, 5 s / 1 / 5 / 20 min bests, Critical Power and W′ | a full picture of your strengths |

Ramp results tend to overestimate FTP for riders with a strong sprint and underestimate it for diesel types; a long all-out test is closer to the definition. Pick one and stick to it, so changes are comparable.

## During a test

<Shot name="test-20min" alt="The 20-minute FTP test during the all-out effort: pacing target, running average and a flat-road trainer" />

- **All-out efforts are ridden off ERG.** The trainer simulates a flat road and you set the power with your gears, or with [virtual gears](/how-it-works/virtual-shifting). A pacing target is still shown.
- **Pacing:** in efforts of five minutes or longer, the Current segment panel shows your running average and warns *too fast · ease off* when you're more than 10 % above the target.
- **End of the ramp:** when you can't hold the target any more (cadence below 30 rpm, or power below half the target, for 10 seconds), the trainer switches to an easy 5-minute cool-down by itself. Press ⏹ any time to see your result.
- **Measured parts are protected:** auto-pause is off and skipping is blocked inside them, so stopping counts as 0 W rather than shortening the effort.

<Shot name="test-20min-vs" alt="The same test on virtual gears: gear 19 of 24 shown on the ride screen" caption="The same effort on virtual gears: the Ready screen asks Real gears or Virtual gears." />

## The result

The summary shows the new FTP and how it was calculated.

- **Use X W as my FTP** applies it: zones in watts are recalculated and your personal bests updated. An older result can still be applied later from the history.
- **Plausibility:** if the new FTP differs from the old one by more than 15 %, a note appears before you apply it.
- **Not completed:** if less than 95 % of the measured effort was ridden, there is no FTP. Your FTP stays unchanged and the history marks the test *Not completed*. A shortened effort would give a too-low number.
- **No power data:** if the effort was ridden but no power arrived (the trainer or power meter lost its connection), there is no FTP either. The summary says so, your FTP stays unchanged and the test is marked *Not completed*.
- **W/kg and VO2max** appear when your weight is set.

Every result stays in the test history with its change against the previous FTP. The exact rules: [How FTP is measured](/how-it-works/ftp-evaluation).

## Tests in plans and in your library

- **Planned tests:** the [plan builder](/guide/plan-builder) can schedule a Ramp, Ramp Lite or 20-minute test at the start and end of a plan. They are rebuilt for the current rider when you ride them.
- **Library tests:** test-themed `.zwo` files are recognised by their name and evaluated the same way: their free-ride blocks are the all-out efforts. Ramp files that lack the actual ramp (a known WhatsOnZwift export problem) offer the built-in Ramp Test instead.
