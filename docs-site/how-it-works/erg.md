# ERG and trainer control

In ERG mode the trainer holds a power target whatever your cadence: pedal slower and it pushes harder, faster and it eases off. zwoTrainer's job is to send the right target at the right moment, and nothing it can't keep.

## Quick answers

| Symptom | Why |
|---|---|
| "Power only" in the ride header | The device in the trainer slot offers only Cycling Power, or its FTMS control point couldn't be written. No ERG. Close other apps and reconnect; see [Power meters](#power-meters). |
| A warning that another app controls the trainer | The trainer answered *control not permitted*. ERG stays on, because some firmware refuses and still follows targets. Close Zwift, the Zwift Companion app and other training apps (also on phones and tablets), then reconnect. |
| The target is lower than the workout says | It is above the trainer's own maximum, or the intensity isn't 100 %. |
| Resistance drops in a free-ride or all-out segment | On purpose: those release ERG. You ride with your gears or [virtual gears](/how-it-works/virtual-shifting). |
| After a dropout it reconnects by itself | Yes: up to 8 tries over about a minute, silently. |

## From workout to watts

```mermaid
flowchart TB
  W[".zwo segment<br/>p0 → p1 × FTP"] --> R["Ride loop<br/>every 250 ms"]
  I["intensity<br/>50–150 %"] --> R
  R -->|"target changed?"| J["dedupe in the UI"]
  J --> B["Rust: clamp to the<br/>trainer's power range"]
  B -->|"dedupe again"| T["FTMS control point<br/>Set Target Power"]
  T --> K(["Trainer holds<br/>the watts"])
```

1. **The workout** is a list of segments with a start and end power as a fraction of FTP. A steady block has the same value twice; a ramp interpolates second by second.
2. **The ride loop** ticks every 250 ms. It takes the power at the current second, multiplies it by your FTP and the [intensity](/guide/riding#during-the-ride), and asks the trainer for it. Only one function does this (`drive()`), so nothing else can send a stray target.
3. **Deduplication:** the same watts are never sent twice in a row, neither from the interface nor from the Bluetooth layer. A steady block sends one target; a ramp sends one per second of change.
4. **The trainer's range:** when it connects, zwoTrainer reads the trainer's *Supported Power Range* (FTMS characteristic 0x2AD8) and keeps every target inside it, snapped to the trainer's increment. A trainer that reports nothing sensible gets 0–2000 W. zwoTrainer never goes above 2000 W even if the trainer could.

Anything that changes the target (intensity, a skip, start or resume, a shift, a ramp cut short) sends it at once instead of waiting for the next tick, so the resistance follows your click.

## Taking control

```mermaid
sequenceDiagram
  participant Z as zwoTrainer
  participant T as Trainer (FTMS)
  Z->>T: Request control
  T-->>Z: Success / Not permitted / (silence)
  Z->>T: Start or resume
  T-->>Z: reply
  loop while riding
    Z->>T: Set target power (W)
  end
  Z->>T: Free ride (stop ERG) at the end
```

FTMS trainers need the app to *request control* before they accept targets. Real-world firmware is uneven, so zwoTrainer is tolerant:

- **No reply** is fine. Many trainers stay silent; later targets don't wait for replies.
- **"Control not permitted"** only raises a warning (shown once). Some firmware refuses yet follows targets. The warning clears when the trainer accepts a target. During a ride, a refused target asks for control once more.
- **Only a failed Bluetooth write** during the handshake means *power only*.
- A target write that fails is sent again on the next tick. A successful write alone is never taken as proof that ERG works.

## Segments without ERG

| Segment | What the trainer does |
|---|---|
| **Free ride** (`FreeRide`, no target) | flat-road simulation; you ride with real or virtual gears |
| **All-out effort** (`MaxEffort`, test efforts) | the same; a pacing target is shown but not enforced |
| **Virtual shifting on** | ERG again, with a target computed from cadence and gear every 900 ms at most |

At the end of a ride, and when you close it, zwoTrainer always releases ERG so the trainer isn't left holding 300 W.

## Reconnecting

A trainer, strap or controller that drops out is reconnected silently: up to 8 attempts, about a minute in all. If you connect a device by hand in the meantime, the automatic attempt steps aside, so you never end up with two connections. If the app started before your trainer woke up, **Retry auto-connect** in the Devices menu connects every saved device that is still off.

## Power meters

The trainer slot also accepts a Bluetooth **Cycling Power** device: a power meter, or a trainer without FTMS. It gives power and cadence only. Workouts still run with targets on screen and are recorded normally, but nothing controls the resistance: you hold the target with your gears. The ride header says *Power only*.

## Supported trainers

Any Bluetooth **FTMS** trainer: Zwift Hub, Wahoo KICKR, Tacx, Elite, Saris, JetBlack and others. See [Trainers, power, heart rate](/connections/devices).
