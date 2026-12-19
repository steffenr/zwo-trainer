# Virtual shifting

Virtual shifting gives you gears in free-ride segments and all-out efforts, even on a trainer without real shifting or on a bike that stays in one gear. zwoTrainer simulates a drivetrain and a flat road, and asks the trainer, in ERG, for the watts that road would cost.

## How a shift becomes watts

```mermaid
flowchart TB
  C["cadence<br/>(rpm)"] --> S["virtual speed<br/>= cadence × ratio × 2.105 m"]
  G["gear<br/>1 … 24"] -->|"ratio 0.75 … 5.0"| S
  S --> P["flat-road power<br/>rolling + air drag"]
  K["your weight<br/>+ 9 kg bike"] --> P
  D["difficulty<br/>× 0.8 / 1.0 / 1.25"] --> P
  P --> E(["ERG target<br/>30 … 1500 W"])
```

1. **Gears:** 24 ratios (chainring ÷ cog), spaced evenly on a log scale from **0.75 to 5.0** by default. You start in gear **16**.
2. **Virtual speed** = cadence ÷ 60 × ratio × wheel circumference (2.105 m, a 700×25c tyre).
3. **Flat-road power** at that speed: rolling resistance (Crr 0.004 on your weight plus a 9 kg bike) plus air drag (CdA 0.32 m², air 1.225 kg/m³), divided by 97 % drivetrain efficiency.
4. **Difficulty** scales the result: easy × 0.8, medium × 1.0, hard × 1.25.
5. The target is kept between **30 W** (so the flywheel never locks when you stop pedalling) and 1500 W.

Speed and distance in the FIT file follow the virtual speed.

### An example

At 90 rpm in a 3.0 ratio you roll at about 34 km/h. For a 75 kg rider that is roughly 205 W on medium, 165 W on easy and 255 W on hard. One gear up is about 9 % more speed at the same cadence, and because air drag grows with the cube of speed, about a quarter more power.

## Choosing it per ride

The Ready screen of a workout with free-ride or all-out segments asks **Real gears** or **Virtual gears easy / medium / hard**. The default (ask, or a fixed choice) is under **Settings → Riding → Virtual shifting**; the gear-ratio range and start gear are under *Advanced*.

## Shifting

| With | Shift |
|---|---|
| Zwift Ride, Click or Play | Shift + / − |
| OpenBikeControl | Shift Up / Down |
| Keyboard | <kbd>+</kbd> / <kbd>−</kbd>; in free-ride segments also <kbd>↑</kbd> / <kbd>↓</kbd> |
| Screen | the − / + gear buttons (also in compact view) |

In ERG segments the same controller buttons change the intensity by 1 % instead, so one set of buttons does the right thing everywhere.

## Why targets lag slightly

A new virtual-shifting target goes out at most every **900 ms**, a shift included; the next tick always sends the latest value. Sending on every cadence wobble would make most trainers hunt. In practice a shift is felt within a second.

::: tip Your weight matters
The physics uses your weight from **Settings → Rider**. A wrong weight makes every gear feel too heavy or too light.
:::
