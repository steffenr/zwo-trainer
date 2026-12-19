# Controllers

Handlebar controllers let you shift virtual gears, change intensity, skip segments and pause without reaching for the keyboard. zwoTrainer supports Zwift's controllers and the open OpenBikeControl standard.

## Supported

| Controller | Notes |
|---|---|
| **Zwift Ride** | connect only the **left** controller; it relays the right one's buttons |
| **Zwift Click v1 / v2** | v2 must be unlocked once in the Zwift app, see below |
| **Zwift Play** | each side is its own controller; connect the ones you use |
| **OpenBikeControl** | controllers that advertise the open [OpenBikeControl](https://github.com/OpenBikeControl/openbikecontrol-protocol) service, and bridge apps such as BikeControl that relay other controllers |

Connect them under **Devices → Shifter**. The Shifter dialog has a **button test**: every press, and the action it triggers.

## Zwift buttons

| Button | Action |
|---|---|
| Shift + / − | free-ride segments: virtual gear; ERG segments: intensity ±1 % |
| ▲ / ▼ | intensity ±1 % |
| ▶ / ◀ | next / previous segment |
| A, Y, Power-up | start / pause |
| Z | switch the display between watts and % FTP |

## OpenBikeControl buttons

| Button | Works like |
|---|---|
| Shift Up / Down | Shift + / − |
| Increase / Decrease Difficulty, Up / Down | ▲ / ▼ |
| Skip / Previous Interval, Right / Left | ▶ / ◀ |
| Select | A |

zwoTrainer tells the device which buttons it uses after connecting.

**One action per press.** Some controllers send several buttons at once (for example Shift Up + Increase Difficulty + Select). zwoTrainer picks one: the shift in free-ride segments, the difficulty in ERG segments, otherwise interval skip or navigation. A button held longer than two seconds counts as released, so a lost release message can't block it.

## Zwift Click v2: unlock once

Out of the box a Click v2 stops talking to other apps after about a minute. Unlock it once:

1. Open the Zwift phone app and connect the Click.
2. Wait about 90 seconds.
3. Close Zwift completely, then connect in zwoTrainer.

## Zwift Ride notes

- Connect **only the left** controller. The right one talks to the left, not to the computer.
- Buttons don't react? Check the button test, then update the Ride firmware in the Zwift Companion app.

## Reconnects

A controller that drops (often because it fell asleep) is reconnected silently: up to 8 tries over about a minute. Two connects to the same controller never stack, so a press never acts twice.
