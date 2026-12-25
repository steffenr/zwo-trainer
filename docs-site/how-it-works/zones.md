# Zones, intensity and TSS

Colour in zwoTrainer always means training zone. This page explains the five zones, how a whole workout gets its Z-tag, how the bars are coloured and what the TSS and IF estimates count.

## The five zones

| Zone | Name | Default upper limit | Colour |
|---|---|---|---|
| <Z n="1" /> | Recovery | ≤ 55 % FTP | grey `#7F7F7F` |
| <Z n="2" /> | Base endurance | ≤ 75 % | blue `#338CFF` |
| <Z n="3" /> | Tempo | ≤ 90 % | green `#59BF59` |
| <Z n="4" /> | Threshold | ≤ 105 % | yellow `#FFCC3F` |
| <Z n="5" /> | VO2max and above | > 105 % | orange `#FF6639` |
| <Z n="free" /> | Free ride | no target | light grey `#B4BAC2` |

The colours follow the classic Zwift / WhatsOnZwift palette and are the same in light and dark mode. Text on a zone colour is always black.

**Your own limits:** **Settings → Rider → Zone limits** sets the upper limit of Z1 to Z4 per rider. They drive the colours and targets on the ride screen and in your profiles.

## A workout's intensity tag

The Z-tag in the library (and the intensity filter) answers "what kind of session is this?", not "what's the average?". It is calculated once when a file is read, with the **standard** limits above, so it is the same for every rider and every computer.

1. Every second of the workout is put in a zone by its target power. Ramps are split second by second. Free-ride time counts as <Z n="2" />.
2. The tag is the **highest zone that has at least 60 seconds and at least 8 % of the workout's time**.

So a VO2max session of 5 × 3 min at 115 % is <Z n="5" />, even though most of it is warm-up and recovery: 15 minutes in Z5 out of 60 is 25 %. One 30-second sprint at the end of an endurance ride doesn't make it Z5.

```mermaid
flowchart LR
  A["seconds per zone<br/>Z1…Z5"] --> B{"Z5 ≥ 60 s<br/>and ≥ 8 %?"}
  B -- yes --> Z5(["Z5"])
  B -- no --> C{"Z4 ≥ 60 s<br/>and ≥ 8 %?"}
  C -- yes --> Z4(["Z4"])
  C -- no --> D["… Z3, Z2"] --> Z1(["else Z1"])
```

## Coloured bars and zone bands

A bar in a workout profile takes the colour of every zone its power passes through. A steady block inside one zone is one colour. A block that changes zone (a warm-up from 45 % to 80 % FTP, a long mixed block) is drawn in **bands**, each changing exactly where its power crosses a zone limit. The library rows, the workout details, the home page, the ride chart and the compact view's graph all use the same bands. Finished segments are dimmed while you ride.

## TSS: what the library estimate counts

TSS (Training Stress Score) is a number for the load of a ride: one hour at exactly FTP is 100.

The estimate in the library comes from the **planned** targets:

- intensity factor IF = the fourth-power average of the target, like normalized power (`(mean p⁴)^¼`), as a fraction of FTP,
- TSS = IF² × hours × 100,
- free ride counts as 60 % FTP.

The **FIT file** and the ride summary contain the TSS of what you actually rode: NP from your real power, IF = NP / FTP, TSS = seconds × IF² / 3600 × 100. How zeros, dropouts and rounding count: [Power and training load](/how-it-works/recording#power-and-training-load).

## The numbers in the builder

The [workout builder](/guide/workout-builder) shows more, all from the planned blocks:

| Number | How |
|---|---|
| Duration | sum of every step, repetitions expanded |
| Average power | time-weighted mean of the targets |
| NP | normalized power from a **30-second rolling average** of the targets |
| IF | NP / FTP |
| TSS | the library estimate above, so the builder and the library always agree |
| Peak power | the highest target |
| Energy | average power × time, in kJ (≈ kcal burned for a typical efficiency) |
| Time in zones | ramps split at **your** zone limits |

Blocks without a target count as 60 % FTP for all of these.
