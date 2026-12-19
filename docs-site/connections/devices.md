# Trainers, power and heart rate

zwoTrainer talks to your devices directly over Bluetooth Low Energy. No ANT+ stick, no phone bridge and no pairing in the system settings: connect from the **Devices** menu in the top bar.

## What works

| Device | Supported |
|---|---|
| Smart trainer | Bluetooth **FTMS** (Zwift Hub, Wahoo KICKR, Tacx, Elite, Saris, JetBlack, …), with ERG and flat-road simulation |
| Power meter | Bluetooth **Cycling Power**, power and cadence only (no ERG) |
| Heart rate | any Bluetooth strap or watch broadcasting heart rate |
| Controllers | Zwift Ride, Click (v1/v2), Play and OpenBikeControl; see [Controllers](/connections/controllers) |

ANT+ isn't supported. Most trainers sold since about 2020 speak FTMS; older Wahoo and Tacx models may need a firmware update for it.

## Connecting

<Shot name="devices-card" card alt="Devices menu with trainer, heart-rate strap and controller, connected, with battery levels" />

1. Close Zwift, TrainerRoad, the Zwift Companion app and any other training app, also on phones and tablets. **Most trainers and controllers accept one connection only.**
2. Wake the device: pedal the trainer, wet the strap.
3. **Devices → Connect** next to the device type, and pick it from the list.

The three dots on the Devices button show trainer, heart rate and shifter: **green** connected, **amber** connecting, **grey** off.

## Automatic reconnect

Devices are remembered per rider and on this computer.

- **At launch**, saved devices connect by themselves.
- **After a dropout** a trainer, strap or controller reconnects silently, with up to 8 attempts over about a minute (a controller that fell asleep comes back the same way).
- **Retry auto-connect** appears in the Devices menu when a saved device is still off and nothing is trying: useful if the app started before your trainer woke up. It connects only what's off.

## Battery levels

Devices that report a battery (most heart-rate straps and controllers, a few trainers) show it in the Devices menu: **green** from 40 %, **amber** 16–39 %, **red** at 15 % or less. With several controllers, the lowest level shows. Levels are read every two minutes.

## Trainer status in a ride

The ride header shows the ERG state:

| Shows | Means |
|---|---|
| ERG | targets are being held |
| ERG, with a warning | the trainer said *control not permitted*; ERG stays on, but another app may be connected |
| Power only | no ERG: a Cycling Power device, or the control point couldn't be written |

Why, and what zwoTrainer sends: [ERG and trainer control](/how-it-works/erg).

## No hardware

**Use simulator** in each device dialog starts a virtual trainer, strap or controller. The virtual trainer holds every ERG target, so you can try the whole app, tests included, at your desk.

## Platform notes

| Platform | Bluetooth needs |
|---|---|
| macOS | Allow Bluetooth when asked the first time; later under **System Settings → Privacy & Security → Bluetooth**. |
| Windows | Bluetooth on in Settings. Don't pair the trainer in Windows; zwoTrainer connects itself. |
| Linux | BlueZ: `bluetoothd` must be running (the `.deb` and `.rpm` depend on `bluez`). |
