# Bluetooth devices

**Scope** — Trainer control, sensor connections, controllers and battery state.

**Related knowledge** — [Entry point](../../AGENTS.md) · [Ride targets](ride.md#trainer-control) · [Input handling](ride.md#interaction) · [IPC events](../../docs-site/development/architecture.md#commands-and-events)

## Rules and decisions

### FTMS control

In [ble.rs](../../src-tauri/src/ble.rs), read Supported Power Range (0x2AD8) before the control handshake. Clamp and snap watts to the reported increment before deduplication. Fall back to 0–2000 W for absent or invalid ranges and retain the app's upper limit. Keep control point encoding in `Target::bytes()`.

Route control point notifications to `Conn::command` and match replies by opcode. A successful write proves delivery to the BLE stack. Firmware may still deny control, or follow targets while reporting denial.

- During handshake, a failed write falls back to power-only operation. A denial sets `ergDenied` and leaves ERG enabled. Show the warning once and clear the flag after an accepted target.
- Tolerate silent trainers. Use `acks` to avoid waiting on every subsequent target if the trainer does not acknowledge commands.
- On a denied ride target, request control once. If granted, send Start and retry the target once. Cache the final refusal so later ticks cannot loop on it. Time out control-point writes after 2 s. Propagate write failures and timeouts so [Trainer.send](../../ui/js/ble.js) can clear the matching `lastSent` and retry on the next tick.

### Reconnect

Identify the dropped connection by serial. After asynchronous setup, check again that the same serial owns the slot. A manual disconnect or replacement can occur during setup. Close the obsolete link unless a current or pending connection needs that device. Drop its notification task so stale readings stop. Keep blocking work off the async runtime.

### Controllers

[Controller connections](../../src-tauri/src/shifter.rs) share one link per ID. Serialize pending attempts, close failed setups and clear `wanted` before disconnecting all. Otherwise simultaneous manual and automatic retries can duplicate presses or undo a disconnect.

Select the protocol by advertised service when scanning and by discovered services when connecting. OpenBikeControl takes priority over Zwift data. For Zwift Ride, connecting the left controller suffices; its sync-RX characteristic accepts write-without-response only. Choose the write type from characteristic properties. A cleared bit means pressed.

[OpenBikeControl](../../src-tauri/src/obc.rs) may send several button IDs per message. Pick one action from newly pressed IDs. Prefer shifting in free ride and difficulty in ERG. Rust supplies both choices and [onButton](../../ui/js/devices.js) selects using `ride.freeLike`. Expire held buttons after two seconds to tolerate a lost release.

## Pitfalls

A missing [battery reading](../../src-tauri/src/battery.rs) means unknown. Clear readings on disconnect, show the weakest available controller level and keep badges in the devices popover. Avoid interpreting a missing value as an empty battery.

## Verification

Run Rust tests for BLE, shifter, OpenBikeControl and battery changes, plus [battery](../../scripts/battery.test.mjs) and [shifting](../../scripts/vshift.test.mjs) tests. Use the [simulator](../../docs-site/development/index.md#development-switches) for UI flows. For handshake or reconnect changes, distinguish simulated checks from real trainer testing in the report.
