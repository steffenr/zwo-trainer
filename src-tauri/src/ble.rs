//! Bluetooth LE sensors via btleplug.
//! Trainer: FTMS (ERG control + power/cadence/speed) with Cycling Power fallback (read-only).
//! Heart rate: standard Heart Rate service.
//!
//! Events emitted to the UI:
//!   "sensor"        { power?, cadence?, speed?, hr? }
//!   "device-status" { kind, connected, name, erg, reconnecting }
//!   "battery"       { kind, id, level }   (see battery.rs)

use btleplug::api::{
    bleuuid::uuid_from_u16, Central, CentralEvent, CharPropFlags, Characteristic, Manager as _, Peripheral as _, ScanFilter, WriteType,
};
use btleplug::platform::{Adapter, Manager, Peripheral};
use futures::StreamExt;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::{broadcast, mpsc, Mutex, OnceCell};
use uuid::Uuid;

const FTMS: Uuid = uuid_from_u16(0x1826);
const INDOOR_BIKE_DATA: Uuid = uuid_from_u16(0x2ad2);
const FTMS_CONTROL: Uuid = uuid_from_u16(0x2ad9);
const SUPPORTED_POWER_RANGE: Uuid = uuid_from_u16(0x2ad8);
const CPS: Uuid = uuid_from_u16(0x1818);
const CP_MEASUREMENT: Uuid = uuid_from_u16(0x2a63);
const HRS: Uuid = uuid_from_u16(0x180d);
const HR_MEASUREMENT: Uuid = uuid_from_u16(0x2a37);

// FTMS control point op codes and result codes (FTMS spec 4.16).
const OP_REQUEST_CONTROL: u8 = 0x00;
const OP_START: u8 = 0x07;
const OP_RESPONSE: u8 = 0x80;
/// Wait for the control point's reply while connecting (some trainers are slow right after connecting).
const REPLY_CONNECT: Duration = Duration::from_millis(1500);
/// Wait for the reply to a target during a ride. Only used for trainers that answered while connecting.
const REPLY_RIDE: Duration = Duration::from_millis(600);

/// What the trainer answered on the control point.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Reply {
    Success,
    /// "Control not permitted": another app controls the trainer, or control was never granted.
    Denied,
    /// Any other result code (op code not supported, invalid parameter, operation failed).
    Failed(u8),
    /// No reply in time; many trainers never send one, so this is not an error.
    Silent,
}

impl Reply {
    fn from_result(code: u8) -> Self {
        match code {
            0x01 => Reply::Success,
            0x05 => Reply::Denied,
            c => Reply::Failed(c),
        }
    }
}

/// Whether to warn "another app may control the trainer" after a reply to a target:
/// a refusal raises it, an accepted target clears it, anything else leaves it as it was.
/// The warning never turns ERG off (some firmware refuses yet follows targets).
fn denied_after(denied: bool, reply: Reply) -> bool {
    match reply {
        Reply::Denied => true,
        Reply::Success => false,
        Reply::Failed(_) | Reply::Silent => denied,
    }
}

/// Our own limit for ERG targets; a trainer's Supported Power Range can only narrow it.
const MAX_TARGET: i32 = 2000;

/// Power targets the trainer accepts (FTMS Supported Power Range, 0x2AD8), in watts.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct PowerRange {
    min: i32,
    max: i32,
    step: i32,
}

impl Default for PowerRange {
    fn default() -> Self {
        PowerRange { min: 0, max: MAX_TARGET, step: 1 }
    }
}

impl PowerRange {
    /// `[min: sint16, max: sint16, increment: uint16]`, little endian. `None` for a missing or
    /// nonsensical range, so a bad value from the trainer never narrows ERG to something unusable.
    pub fn parse(v: &[u8]) -> Option<Self> {
        let min = i32::from(i16le(v, 0)?).max(0);
        let max = i32::from(i16le(v, 2)?).min(MAX_TARGET);
        let step = i32::from(u16le(v, 4)?).max(1);
        (max > min && step <= max - min).then_some(PowerRange { min, max, step })
    }

    /// Keep a target inside the range, on the trainer's increment (counted from `min`).
    pub fn clamp(self, watts: i32) -> i32 {
        let w = watts.clamp(self.min, self.max);
        let snapped = self.min + ((w - self.min) as f64 / self.step as f64).round() as i32 * self.step;
        // rounding up may pass a max that isn't on the grid: take the last step below it
        if snapped > self.max {
            snapped - self.step
        } else {
            snapped
        }
    }
}

/// FTMS Control Point response indication: `[0x80, request op code, result code, …]`.
pub fn parse_cp_response(v: &[u8]) -> Option<(u8, u8)> {
    match v {
        [OP_RESPONSE, op, result, ..] => Some((*op, *result)),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Trainer,
    Hr,
}

impl Kind {
    pub fn parse(s: &str) -> Result<Self, String> {
        match s {
            "trainer" => Ok(Kind::Trainer),
            "hr" => Ok(Kind::Hr),
            _ => Err(format!("unknown device kind {s}")),
        }
    }
    fn as_str(self) -> &'static str {
        match self {
            Kind::Trainer => "trainer",
            Kind::Hr => "hr",
        }
    }
    fn services(self) -> Vec<Uuid> {
        match self {
            Kind::Trainer => vec![FTMS, CPS],
            Kind::Hr => vec![HRS],
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Target {
    Watts(i32),
    Free,
}

impl Target {
    /// Control point command for this target.
    fn bytes(self) -> Vec<u8> {
        match self {
            // Set Target Power: sint16 watts
            Target::Watts(w) => {
                let b = (w.clamp(0, MAX_TARGET) as i16).to_le_bytes();
                vec![0x05, b[0], b[1]]
            }
            // Indoor Bike Simulation, flat road: wind 0, grade 0 %, crr 0.004, cw 0.51
            Target::Free => vec![0x11, 0, 0, 0, 0, 40, 51],
        }
    }
}

/// Read the trainer's Supported Power Range, if it has a readable one (2 s at most).
async fn read_power_range(periph: &Peripheral, ch: Option<Characteristic>) -> Option<PowerRange> {
    let ch = ch.filter(|c| c.properties.contains(CharPropFlags::READ))?;
    let v = tokio::time::timeout(Duration::from_secs(2), periph.read(&ch)).await.ok()?.ok()?;
    PowerRange::parse(&v)
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    Ftms,
    Cps,
    Hr,
}

struct Conn {
    periph: Peripheral,
    id: String,
    name: String,
    mode: Mode,
    control: Option<Characteristic>,
    last_target: Option<Target>,
    /// Unique per connection: a reconnect only replaces the very connection that dropped.
    serial: u64,
    /// A reconnect task is already running for this connection.
    reconnecting: bool,
    /// Notification task (sensor events, control point replies); aborted when the `Conn` is dropped.
    task: tokio::task::JoinHandle<()>,
    /// Control point replies `(op code, result)`, forwarded by the notification task.
    replies: mpsc::UnboundedReceiver<(u8, u8)>,
    /// The trainer answered "request control" while connecting, so later replies are worth waiting for.
    acks: bool,
    /// The trainer refused control ("control not permitted"): ERG stays on, the UI warns.
    denied: bool,
    /// ERG targets are kept inside this range (the trainer's own, else 0–2000 W).
    range: PowerRange,
    /// Battery polling; stops when the connection is dropped.
    _battery: Option<crate::battery::Watch>,
}

impl Drop for Conn {
    /// A replaced or dropped connection must stop emitting `sensor` events (two trainers' power would mix).
    fn drop(&mut self) {
        self.task.abort();
    }
}

static NEXT_SERIAL: AtomicU64 = AtomicU64::new(1);

/// What a reconnect does once it is done, given what the slot holds now (`(serial, id)` of its `Conn`)
/// and whether a manual connect of the same device is running (`connecting`).
#[derive(PartialEq, Debug)]
enum Takeover {
    /// The slot still holds the connection that dropped: replace it (or, after giving up, clear it).
    Mine,
    /// The user disconnected or connected another device meanwhile: leave the slot alone and close
    /// our own link, unless the slot now holds the same device or the user is connecting it by hand
    /// (closing it would cut that connection).
    Superseded { close_link: bool },
}

fn takeover(slot: Option<(u64, &str)>, connecting: bool, serial: u64, id: &str) -> Takeover {
    match slot {
        Some((s, _)) if s == serial => Takeover::Mine,
        Some((_, other)) => Takeover::Superseded { close_link: other != id },
        None => Takeover::Superseded { close_link: !connecting },
    }
}

/// A control point write may hang (e.g. a link dropping mid-write) while the trainer lock is held.
const WRITE_TIMEOUT: Duration = Duration::from_secs(2);

impl Conn {
    fn token(&self) -> (u64, &str) {
        (self.serial, &self.id)
    }

    fn erg(&self) -> bool {
        self.mode == Mode::Ftms && self.control.is_some()
    }

    fn info(&self) -> Value {
        json!({ "id": self.id, "name": self.name, "erg": self.erg(), "ergDenied": self.denied })
    }

    /// Write a control point command and, when `wait` is set, wait for the trainer's reply to it.
    async fn command(&mut self, cp: &Characteristic, bytes: &[u8], wait: Option<Duration>) -> Result<Reply, String> {
        while self.replies.try_recv().is_ok() {} // drop stale replies
                                                 // a write that doesn't complete counts as failed (it may not have reached the trainer)
        tokio::time::timeout(WRITE_TIMEOUT, self.periph.write(cp, bytes, WriteType::WithResponse))
            .await
            .map_err(|_| "Trainer didn't confirm the write".to_string())?
            .map_err(|e| e.to_string())?;
        let Some(wait) = wait else { return Ok(Reply::Silent) };
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            match tokio::time::timeout_at(deadline, self.replies.recv()).await {
                Ok(Some((op, result))) if op == bytes[0] => return Ok(Reply::from_result(result)),
                Ok(Some(_)) => {} // reply to an earlier command
                Ok(None) | Err(_) => return Ok(Reply::Silent),
            }
        }
    }

    /// Take control of the trainer: request control, then start / resume.
    async fn take_control(&mut self, cp: Characteristic) {
        // indications must be enabled before writing to the control point
        if self.periph.subscribe(&cp).await.is_err() {
            eprintln!("FTMS control point unavailable — power only");
            return;
        }
        // Any answer keeps ERG: a refusal only raises the `denied` warning, because some firmware
        // answers "not permitted" and follows targets anyway. Only a failed write means power only.
        match self.command(&cp, &[OP_REQUEST_CONTROL], Some(REPLY_CONNECT)).await {
            Ok(Reply::Denied) => {
                eprintln!("FTMS control not permitted — another app may control the trainer; trying ERG anyway");
                self.denied = true;
                self.acks = true;
            }
            Ok(Reply::Failed(code)) => {
                eprintln!("FTMS request control answered {code:#04x} — trying ERG anyway");
                self.acks = true;
            }
            Ok(reply) => self.acks = reply == Reply::Success,
            Err(e) => {
                eprintln!("FTMS request control failed: {e} — power only");
                return;
            }
        }
        let wait = self.acks.then_some(REPLY_CONNECT);
        match self.command(&cp, &[OP_START], wait).await {
            Ok(reply) => {
                if reply == Reply::Denied {
                    eprintln!("FTMS start not permitted — trying ERG anyway");
                    self.denied = true;
                }
                // some trainers reject "start" (not supported) but follow targets anyway
                self.control = Some(cp);
            }
            Err(e) => eprintln!("FTMS start failed: {e} — power only"),
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub rssi: Option<i16>,
    pub kind: &'static str,
}

pub struct Ble {
    app: AppHandle,
    adapter: OnceCell<Adapter>,
    trainer: Mutex<Option<Conn>>,
    hr: Mutex<Option<Conn>>,
    /// One scan at a time: every scan ends with `stop_scan()` and a new `start_scan()` replaces the
    /// previous filter, so concurrent scans (trainer + HR + controllers at app start) cancel each other.
    pub(crate) scan_gate: Mutex<()>,
    /// Ids of peripherals the adapter reported as disconnected. Controllers listen to this because
    /// their notification stream doesn't end when the device is switched off (e.g. on macOS).
    dropped: broadcast::Sender<String>,
    /// Ids a manual `connect()` is setting up right now. Its slot is empty meanwhile, so a running
    /// reconnect of the same device must not take that for "the user disconnected" and close the link.
    connecting: Claims,
}

/// A set of device ids with work in progress; a `Claim` holds one id and frees it when dropped.
#[derive(Default)]
pub(crate) struct Claims(std::sync::Mutex<std::collections::HashSet<String>>);

pub(crate) struct Claim<'a> {
    set: &'a Claims,
    id: String,
}

impl Claims {
    /// `None` while another claim holds `id`.
    pub(crate) fn claim(&self, id: &str) -> Option<Claim<'_>> {
        let fresh = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(id.to_string());
        fresh.then(|| Claim { set: self, id: id.to_string() })
    }

    pub(crate) fn contains(&self, id: &str) -> bool {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).contains(id)
    }
}

impl Drop for Claim<'_> {
    fn drop(&mut self) {
        self.set.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&self.id);
    }
}

/// Wait until the adapter reports `id` as disconnected (never returns if the channel stays quiet).
/// A lagged receiver may have missed exactly that report, so it then asks `alive()` instead.
pub(crate) async fn wait_dropped<F, Fut>(rx: &mut broadcast::Receiver<String>, id: &str, alive: F)
where
    F: Fn() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    loop {
        match rx.recv().await {
            Ok(got) if got == id => return,
            Err(broadcast::error::RecvError::Closed) => return,
            Err(broadcast::error::RecvError::Lagged(_)) if !alive().await => return,
            _ => {}
        }
    }
}

/// `alive` for `wait_dropped`: whether the link of `p` is still up.
pub(crate) fn link_up(p: &Peripheral) -> impl Fn() -> std::pin::Pin<Box<dyn std::future::Future<Output = bool> + Send>> {
    let p = p.clone();
    move || {
        let p = p.clone();
        Box::pin(async move { p.is_connected().await.unwrap_or(false) })
    }
}

impl Ble {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            app,
            adapter: OnceCell::new(),
            trainer: Mutex::new(None),
            hr: Mutex::new(None),
            scan_gate: Mutex::new(()),
            dropped: broadcast::channel(16).0,
            connecting: Claims::default(),
        })
    }

    /// Subscribe before starting to watch a device, so a disconnect right after connecting isn't missed.
    pub(crate) fn subscribe_dropped(&self) -> broadcast::Receiver<String> {
        self.dropped.subscribe()
    }

    fn slot(&self, kind: Kind) -> &Mutex<Option<Conn>> {
        match kind {
            Kind::Trainer => &self.trainer,
            Kind::Hr => &self.hr,
        }
    }

    pub(crate) async fn adapter(self: &Arc<Self>) -> Result<&Adapter, String> {
        self.adapter
            .get_or_try_init(|| async {
                let manager = Manager::new().await.map_err(|e| format!("Bluetooth unavailable: {e}"))?;
                let adapter = manager
                    .adapters()
                    .await
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .next()
                    .ok_or_else(|| "No Bluetooth adapter found".to_string())?;
                self.clone().watch_events(adapter.clone());
                Ok::<_, String>(adapter)
            })
            .await
    }

    fn status(&self, kind: Kind, connected: bool, name: &str, erg: bool, reconnecting: bool) {
        self.emit_status(kind, connected, name, erg, reconnecting, false);
    }

    /// Status of a live connection (includes `ergDenied`).
    fn conn_status(&self, kind: Kind, c: &Conn) {
        self.emit_status(kind, true, &c.name, c.erg(), false, c.denied);
    }

    fn emit_status(&self, kind: Kind, connected: bool, name: &str, erg: bool, reconnecting: bool, denied: bool) {
        let _ = self.app.emit(
            "device-status",
            json!({ "kind": kind.as_str(), "connected": connected, "name": name, "erg": erg, "reconnecting": reconnecting, "ergDenied": denied }),
        );
    }

    /// Scan for `secs` seconds and return matching devices, strongest signal first.
    pub async fn scan(self: &Arc<Self>, kind: Kind, secs: u64) -> Result<Vec<Found>, String> {
        let adapter = self.adapter().await?;
        let services = kind.services();
        let _gate = self.scan_gate.lock().await;
        adapter.start_scan(ScanFilter { services: services.clone() }).await.map_err(|e| e.to_string())?;
        tokio::time::sleep(Duration::from_secs(secs.clamp(1, 15))).await;
        let _ = adapter.stop_scan().await;
        let mut out = vec![];
        for p in adapter.peripherals().await.map_err(|e| e.to_string())? {
            let Ok(Some(props)) = p.properties().await else { continue };
            if !props.services.iter().any(|s| services.contains(s)) {
                continue;
            }
            let name = props.local_name.or(props.advertisement_name).unwrap_or_else(|| "Unnamed device".into());
            out.push(Found { id: p.id().to_string(), name, rssi: props.rssi, kind: kind.as_str() });
        }
        out.sort_by_key(|f| -(f.rssi.unwrap_or(-127) as i32));
        Ok(out)
    }

    async fn find(self: &Arc<Self>, kind: Kind, id: &str, wait: Duration) -> Result<Peripheral, String> {
        let adapter = self.adapter().await?;
        let lookup = || async { adapter.peripherals().await.ok().and_then(|ps| ps.into_iter().find(|p| p.id().to_string() == id)) };
        if let Some(p) = lookup().await {
            return Ok(p);
        }
        // wait for other scans to finish; they may already have discovered this device
        let _gate = self.scan_gate.lock().await;
        if let Some(p) = lookup().await {
            return Ok(p);
        }
        adapter.start_scan(ScanFilter { services: kind.services() }).await.map_err(|e| e.to_string())?;
        let deadline = tokio::time::Instant::now() + wait;
        let found = loop {
            if let Some(p) = lookup().await {
                break Some(p);
            }
            if tokio::time::Instant::now() > deadline {
                break None;
            }
            tokio::time::sleep(Duration::from_millis(400)).await;
        };
        let _ = adapter.stop_scan().await;
        found.ok_or_else(|| "Device not found — is it awake and not connected to another app?".into())
    }

    pub async fn connect(self: &Arc<Self>, kind: Kind, id: &str) -> Result<Value, String> {
        // held until the slot is filled: a reconnect of this device then leaves the link open
        let _claim = self.connecting.claim(id);
        // drop an existing connection of the same kind first
        self.disconnect(kind).await;
        let periph = self.find(kind, id, Duration::from_secs(12)).await?;
        let conn = match self.setup(kind, periph.clone(), id.to_string()).await {
            Ok(conn) => conn,
            Err(e) => {
                // don't leave a half set-up link open
                let _ = periph.disconnect().await;
                return Err(e);
            }
        };
        let info = conn.info();
        let old = {
            let mut slot = self.slot(kind).lock().await;
            self.conn_status(kind, &conn);
            slot.replace(conn)
        };
        // another connect (or a reconnect) filled the slot meanwhile: dropping it stops its events,
        // and its link is closed unless it is the device we just connected
        if let Some(old) = old {
            if old.id != id {
                let _ = old.periph.disconnect().await;
            }
        }
        Ok(info)
    }

    async fn setup(self: &Arc<Self>, kind: Kind, periph: Peripheral, id: String) -> Result<Conn, String> {
        if !periph.is_connected().await.unwrap_or(false) {
            tokio::time::timeout(Duration::from_secs(15), periph.connect())
                .await
                .map_err(|_| "Connection timed out".to_string())?
                .map_err(|e| e.to_string())?;
        }
        periph.discover_services().await.map_err(|e| e.to_string())?;
        let name = periph.properties().await.ok().flatten().and_then(|p| p.local_name.or(p.advertisement_name)).unwrap_or_else(|| {
            if kind == Kind::Trainer {
                "Trainer".into()
            } else {
                "Heart rate".into()
            }
        });

        let chars = periph.characteristics();
        let ch = |u: Uuid| chars.iter().find(|c| c.uuid == u).cloned();
        let mut stream = periph.notifications().await.map_err(|e| e.to_string())?;

        let (mode, control) = match kind {
            Kind::Hr => {
                let hr = ch(HR_MEASUREMENT).ok_or("Heart rate characteristic missing")?;
                periph.subscribe(&hr).await.map_err(|e| e.to_string())?;
                (Mode::Hr, None)
            }
            Kind::Trainer => {
                if let Some(data) = ch(INDOOR_BIKE_DATA) {
                    periph.subscribe(&data).await.map_err(|e| e.to_string())?;
                    (Mode::Ftms, ch(FTMS_CONTROL))
                } else if let Some(m) = ch(CP_MEASUREMENT) {
                    periph.subscribe(&m).await.map_err(|e| e.to_string())?;
                    (Mode::Cps, None)
                } else {
                    return Err("Device offers neither FTMS nor Cycling Power".into());
                }
            }
        };

        let app = self.app.clone();
        let (reply_tx, replies) = mpsc::unbounded_channel();
        // started before taking control, so the control point's replies are already forwarded
        let task = tokio::spawn(async move {
            let mut crank: Option<CrankState> = None;
            while let Some(n) = stream.next().await {
                if n.uuid == FTMS_CONTROL {
                    if let Some(r) = parse_cp_response(&n.value) {
                        let _ = reply_tx.send(r);
                    }
                    continue;
                }
                let out = match n.uuid {
                    u if u == INDOOR_BIKE_DATA => parse_bike_data(&n.value),
                    u if u == CP_MEASUREMENT => parse_power(&n.value, &mut crank),
                    u if u == HR_MEASUREMENT => parse_hr(&n.value),
                    _ => None,
                };
                if let Some(o) = out {
                    if !o.is_empty() {
                        let _ = app.emit("sensor", Value::Object(o));
                    }
                }
            }
        });

        let mut conn = Conn {
            periph: periph.clone(),
            id: id.clone(),
            name,
            mode,
            control: None,
            last_target: None,
            serial: NEXT_SERIAL.fetch_add(1, Ordering::Relaxed),
            reconnecting: false,
            task,
            replies,
            acks: false,
            denied: false,
            range: PowerRange::default(),
            _battery: None,
        };
        if let Some(cp) = control {
            // read before taking control: no control point command is in flight yet
            if let Some(range) = read_power_range(&periph, ch(SUPPORTED_POWER_RANGE)).await {
                eprintln!("FTMS supported power range {}–{} W (step {})", range.min, range.max, range.step);
                conn.range = range;
            }
            conn.take_control(cp).await;
        }
        // after taking control, so the first battery read doesn't collide with the handshake
        conn._battery = crate::battery::watch(self.app.clone(), periph, kind.as_str(), id);
        Ok(conn)
    }

    pub async fn disconnect(&self, kind: Kind) {
        // an empty slot also tells a running reconnect to stop
        let conn = self.slot(kind).lock().await.take();
        if let Some(c) = conn {
            let _ = c.periph.disconnect().await;
            self.status(kind, false, &c.name, false, false);
        }
    }

    /// Send a target. An `Err` means it didn't reach the trainer and the UI should send it again.
    async fn write_control(&self, target: Target) -> Result<(), String> {
        let mut slot = self.trainer.lock().await;
        let Some(c) = slot.as_mut() else { return Ok(()) };
        let Some(cp) = c.control.clone() else { return Ok(()) };
        // inside the trainer's range, so it isn't rejected as an invalid parameter
        let target = match target {
            Target::Watts(w) => Target::Watts(c.range.clamp(w)),
            t => t,
        };
        if c.last_target == Some(target) {
            return Ok(());
        }
        let bytes = target.bytes();
        let bytes = bytes.as_slice();
        let wait = c.acks.then_some(REPLY_RIDE);
        let mut reply = c.command(&cp, bytes, wait).await;
        if reply == Ok(Reply::Denied) {
            // the trainer lost or handed over control (reset, another app): ask once more, then resend
            if c.command(&cp, &[OP_REQUEST_CONTROL], wait).await == Ok(Reply::Success) {
                let _ = c.command(&cp, &[OP_START], wait).await;
                reply = c.command(&cp, bytes, wait).await;
            }
        }
        match reply {
            Ok(reply) => {
                match reply {
                    Reply::Denied => eprintln!("FTMS target not permitted — another app may control the trainer"),
                    // invalid parameter / not supported: resending the same bytes won't help
                    Reply::Failed(code) => eprintln!("FTMS target rejected (result {code:#04x})"),
                    _ => {}
                }
                // ERG stays on either way; a refusal is not resent for the same target
                c.last_target = Some(target);
                let denied = denied_after(c.denied, reply);
                if denied != c.denied {
                    c.denied = denied;
                    self.conn_status(Kind::Trainer, c);
                }
                Ok(())
            }
            Err(e) => {
                eprintln!("FTMS write failed: {e}");
                Err(format!("Trainer target not sent: {e}"))
            }
        }
    }

    /// ERG target in watts (kept inside the trainer's supported power range).
    pub async fn set_power(&self, watts: i32) -> Result<(), String> {
        self.write_control(Target::Watts(watts)).await
    }

    /// Free ride: leave ERG and simulate a flat road.
    pub async fn free_ride(&self) -> Result<(), String> {
        self.write_control(Target::Free).await
    }

    /// Re-send start/resume and force the next target to be re-sent.
    pub async fn resume(&self) {
        let mut slot = self.trainer.lock().await;
        if let Some(c) = slot.as_mut() {
            if let Some(cp) = c.control.clone() {
                let wait = c.acks.then_some(REPLY_RIDE);
                let _ = c.command(&cp, &[OP_START], wait).await;
            }
            c.last_target = None;
        }
    }

    pub async fn current(&self, kind: Kind) -> Option<Value> {
        self.slot(kind).lock().await.as_ref().map(Conn::info)
    }

    /// Watch adapter events and transparently reconnect dropped devices.
    fn watch_events(self: Arc<Self>, adapter: Adapter) {
        tauri::async_runtime::spawn(async move {
            let Ok(mut events) = adapter.events().await else { return };
            while let Some(ev) = events.next().await {
                if let CentralEvent::DeviceDisconnected(pid) = ev {
                    let pid = pid.to_string();
                    let _ = self.dropped.send(pid.clone());
                    for kind in [Kind::Trainer, Kind::Hr] {
                        // one reconnect per dropped connection, even if the adapter reports it twice
                        let dropped = {
                            let mut slot = self.slot(kind).lock().await;
                            slot.as_mut().filter(|c| c.id == pid && !c.reconnecting).map(|c| {
                                c.reconnecting = true;
                                (c.serial, c.name.clone(), c.periph.clone())
                            })
                        };
                        if let Some((serial, name, periph)) = dropped {
                            let me = self.clone();
                            let id = pid.clone();
                            tauri::async_runtime::spawn(async move { me.reconnect(kind, serial, id, name, periph).await });
                        }
                    }
                }
            }
        });
    }

    /// Reconnect the dropped connection `serial`. It stops as soon as the slot no longer holds that
    /// connection (the user disconnected or connected another device), also after a slow `setup()`.
    async fn reconnect(self: Arc<Self>, kind: Kind, serial: u64, id: String, name: String, periph: Peripheral) {
        self.status(kind, false, &name, false, true);
        let mine = |slot: &Option<Conn>| takeover(slot.as_ref().map(Conn::token), self.connecting.contains(&id), serial, &id);
        for attempt in 1..=8u64 {
            tokio::time::sleep(Duration::from_millis(1500 * attempt.min(4))).await;
            if mine(&*self.slot(kind).lock().await) != Takeover::Mine {
                return;
            }
            let Ok(conn) = self.setup(kind, periph.clone(), id.clone()).await else { continue };
            // setup can take a while: check again before replacing anything
            let mut slot = self.slot(kind).lock().await;
            match mine(&slot) {
                Takeover::Mine => {
                    self.conn_status(kind, &conn);
                    *slot = Some(conn); // drops the dead connection
                }
                Takeover::Superseded { close_link } => {
                    drop(slot);
                    drop(conn); // stops its notification task and battery polling
                    if close_link {
                        let _ = periph.disconnect().await;
                    }
                }
            }
            return;
        }
        let mut slot = self.slot(kind).lock().await;
        let outcome = mine(&slot);
        if outcome == Takeover::Mine {
            slot.take();
        }
        drop(slot);
        if outcome != (Takeover::Superseded { close_link: false }) {
            // the last attempt may have left a half set-up link open
            let _ = periph.disconnect().await;
        }
        if outcome == Takeover::Mine {
            self.status(kind, false, &name, false, false);
        }
    }
}

// ---------------------------------------------------------------- parsers

fn u16le(v: &[u8], o: usize) -> Option<u16> {
    v.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]))
}
fn i16le(v: &[u8], o: usize) -> Option<i16> {
    v.get(o..o + 2).map(|b| i16::from_le_bytes([b[0], b[1]]))
}

/// FTMS Indoor Bike Data (0x2AD2).
pub fn parse_bike_data(v: &[u8]) -> Option<Map<String, Value>> {
    let flags = u16le(v, 0)?;
    let mut o = 2;
    let mut out = Map::new();
    if flags & 0x0001 == 0 {
        out.insert("speed".into(), json!((u16le(v, o)? as f64) / 100.0));
        o += 2;
    }
    if flags & 0x0002 != 0 {
        o += 2;
    }
    if flags & 0x0004 != 0 {
        out.insert("cadence".into(), json!((u16le(v, o)? as f64) / 2.0));
        o += 2;
    }
    if flags & 0x0008 != 0 {
        o += 2;
    }
    if flags & 0x0010 != 0 {
        o += 3;
    }
    if flags & 0x0020 != 0 {
        o += 2;
    }
    if flags & 0x0040 != 0 {
        out.insert("power".into(), json!(i16le(v, o)?));
        o += 2;
    }
    if flags & 0x0080 != 0 {
        o += 2;
    }
    if flags & 0x0100 != 0 {
        o += 5;
    }
    if flags & 0x0200 != 0 {
        if let Some(hr) = v.get(o) {
            if *hr > 0 {
                out.insert("hr".into(), json!(*hr));
            }
        }
    }
    Some(out)
}

pub struct CrankState {
    revs: u16,
    time: u16,
    last_change: std::time::Instant,
}

/// Cycling Power Measurement (0x2A63), cadence derived from crank revolution data.
pub fn parse_power(v: &[u8], crank: &mut Option<CrankState>) -> Option<Map<String, Value>> {
    parse_power_at(v, crank, std::time::Instant::now())
}

/// `parse_power` with the arrival time passed in, so tests can control the zero-cadence timeout.
fn parse_power_at(v: &[u8], crank: &mut Option<CrankState>, now: std::time::Instant) -> Option<Map<String, Value>> {
    let flags = u16le(v, 0)?;
    let mut out = Map::new();
    out.insert("power".into(), json!(i16le(v, 2)?));
    let mut o = 4;
    if flags & 0x01 != 0 {
        o += 1;
    }
    if flags & 0x04 != 0 {
        o += 2;
    }
    if flags & 0x10 != 0 {
        o += 6;
    }
    if flags & 0x20 != 0 {
        let (revs, time) = (u16le(v, o)?, u16le(v, o + 2)?);
        match crank {
            Some(c) => {
                let dr = revs.wrapping_sub(c.revs);
                let dt = time.wrapping_sub(c.time) as f64 / 1024.0;
                if dt > 0.0 && dr < 20 {
                    out.insert("cadence".into(), json!(((dr as f64 / dt) * 60.0).round()));
                    c.last_change = now;
                } else if now.duration_since(c.last_change) > Duration::from_secs(3) {
                    out.insert("cadence".into(), json!(0));
                }
                c.revs = revs;
                c.time = time;
            }
            None => *crank = Some(CrankState { revs, time, last_change: now }),
        }
    }
    Some(out)
}

/// Heart Rate Measurement (0x2A37). 0 bpm (no skin contact) is left out, like in Indoor Bike
/// Data, so the UI lets the last value go stale instead of recording zeros.
pub fn parse_hr(v: &[u8]) -> Option<Map<String, Value>> {
    let flags = *v.first()?;
    let hr = if flags & 1 != 0 { u16le(v, 1)? } else { *v.get(1)? as u16 };
    let mut out = Map::new();
    if hr > 0 {
        out.insert("hr".into(), json!(hr));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn control_point_response() {
        // request control → success
        assert_eq!(parse_cp_response(&[0x80, 0x00, 0x01]), Some((0x00, 0x01)));
        // set target power → control not permitted (another app holds control)
        assert_eq!(parse_cp_response(&[0x80, 0x05, 0x05]), Some((0x05, 0x05)));
        // extra response parameters are ignored
        assert_eq!(parse_cp_response(&[0x80, 0x11, 0x01, 0xaa]), Some((0x11, 0x01)));
        // not a response, or too short
        assert_eq!(parse_cp_response(&[0x05, 0x64, 0x00]), None);
        assert_eq!(parse_cp_response(&[0x80, 0x00]), None);
        assert_eq!(parse_cp_response(&[]), None);
    }

    #[test]
    fn control_point_result_codes() {
        assert_eq!(Reply::from_result(0x01), Reply::Success);
        assert_eq!(Reply::from_result(0x05), Reply::Denied);
        assert_eq!(Reply::from_result(0x02), Reply::Failed(0x02)); // op code not supported
        assert_eq!(Reply::from_result(0x03), Reply::Failed(0x03)); // invalid parameter
        assert_eq!(Reply::from_result(0x04), Reply::Failed(0x04)); // operation failed
    }

    #[test]
    fn supported_power_range() {
        // 0–1500 W, 1 W steps
        let r = PowerRange::parse(&[0x00, 0x00, 0xdc, 0x05, 0x01, 0x00]).unwrap();
        assert_eq!(r, PowerRange { min: 0, max: 1500, step: 1 });
        // 25–2500 W, 5 W steps: the maximum is capped at our own 2000 W
        let r = PowerRange::parse(&[0x19, 0x00, 0xc4, 0x09, 0x05, 0x00]).unwrap();
        assert_eq!(r, PowerRange { min: 25, max: 2000, step: 5 });
        // nonsense is ignored: max ≤ min, short value, step wider than the range
        assert_eq!(PowerRange::parse(&[0x64, 0x00, 0x64, 0x00, 0x01, 0x00]), None);
        assert_eq!(PowerRange::parse(&[0x00, 0x00, 0xdc]), None);
        assert_eq!(PowerRange::parse(&[0x00, 0x00, 0x0a, 0x00, 0x64, 0x00]), None);
        // a negative minimum counts as 0; a zero step as 1
        assert_eq!(PowerRange::parse(&[0xf6, 0xff, 0xe8, 0x03, 0x00, 0x00]), Some(PowerRange { min: 0, max: 1000, step: 1 }));
    }

    #[test]
    fn targets_stay_inside_the_power_range() {
        let r = PowerRange { min: 25, max: 1500, step: 5 };
        assert_eq!(r.clamp(10), 25, "below the minimum");
        assert_eq!(r.clamp(1800), 1500, "above the maximum");
        assert_eq!(r.clamp(152), 150, "rounded to the step, counted from min");
        assert_eq!(r.clamp(153), 155);
        assert_eq!(PowerRange { min: 0, max: 1003, step: 5 }.clamp(1003), 1000, "never above max after snapping");
        assert_eq!(PowerRange::default().clamp(-20), 0);
        assert_eq!(PowerRange::default().clamp(2500), 2000);
        assert_eq!(PowerRange::default().clamp(173), 173);
    }

    #[test]
    fn target_bytes() {
        assert_eq!(Target::Watts(200).bytes(), vec![0x05, 0xc8, 0x00]);
        assert_eq!(Target::Free.bytes(), vec![0x11, 0, 0, 0, 0, 40, 51]);
    }

    #[test]
    fn denied_warning_never_depends_on_silence() {
        assert!(denied_after(false, Reply::Denied), "a refusal raises the warning");
        assert!(!denied_after(true, Reply::Success), "an accepted target clears it");
        assert!(denied_after(true, Reply::Silent), "no reply keeps it");
        assert!(!denied_after(false, Reply::Silent));
        assert!(denied_after(true, Reply::Failed(0x03)), "other errors keep it");
        assert!(!denied_after(false, Reply::Failed(0x03)));
    }

    #[test]
    fn reconnect_takeover() {
        // still the connection that dropped
        assert_eq!(takeover(Some((7, "A")), false, 7, "A"), Takeover::Mine);
        // user disconnected meanwhile: slot empty, close our link
        assert_eq!(takeover(None, false, 7, "A"), Takeover::Superseded { close_link: true });
        // slot empty because the user is connecting A by hand right now: don't cut that link
        assert_eq!(takeover(None, true, 7, "A"), Takeover::Superseded { close_link: false });
        // user connected trainer B meanwhile: keep B, close A
        assert_eq!(takeover(Some((9, "B")), false, 7, "A"), Takeover::Superseded { close_link: true });
        // user reconnected A by hand meanwhile: keep theirs, don't cut the shared link
        assert_eq!(takeover(Some((9, "A")), false, 7, "A"), Takeover::Superseded { close_link: false });
    }

    #[test]
    fn claims() {
        let set = Claims::default();
        let a = set.claim("A").expect("free");
        assert!(set.claim("A").is_none(), "held");
        assert!(set.contains("A") && !set.contains("B"));
        let _b = set.claim("B").expect("other ids are independent");
        drop(a);
        assert!(!set.contains("A") && set.claim("A").is_some(), "freed on drop");
    }

    #[tokio::test]
    async fn wait_dropped_ignores_other_devices_and_returns_for_its_own() {
        let (tx, mut rx) = broadcast::channel(16);
        tx.send("other".to_string()).unwrap();
        tx.send("mine".to_string()).unwrap();
        let up = || async { true };
        tokio::time::timeout(Duration::from_secs(1), wait_dropped(&mut rx, "mine", up)).await.expect("returns once its id is reported");

        let (tx2, mut rx2) = broadcast::channel(16);
        tx2.send("other".to_string()).unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(100), wait_dropped(&mut rx2, "mine", up)).await.is_err(),
            "other ids don't end the watch"
        );
    }

    #[tokio::test]
    async fn wait_dropped_checks_the_link_after_lagging() {
        // more reports than the channel holds: our own may be among the lost ones
        let lagged = || {
            let (tx, rx) = broadcast::channel(2);
            for i in 0..5 {
                tx.send(format!("other{i}")).unwrap();
            }
            (tx, rx)
        };
        let (_tx, mut rx) = lagged();
        tokio::time::timeout(Duration::from_secs(1), wait_dropped(&mut rx, "mine", || async { false })).await.expect("link down → returns");
        let (_tx, mut rx) = lagged();
        assert!(
            tokio::time::timeout(Duration::from_millis(100), wait_dropped(&mut rx, "mine", || async { true })).await.is_err(),
            "link up → keeps watching"
        );
    }

    #[test]
    fn bike_data() {
        // flags: cadence + power present, speed present (bit0 = 0)
        let flags: u16 = 0x0004 | 0x0040;
        let mut v = flags.to_le_bytes().to_vec();
        v.extend(2850u16.to_le_bytes()); // 28.50 km/h
        v.extend(180u16.to_le_bytes()); // 90 rpm
        v.extend(215i16.to_le_bytes()); // 215 W
        let o = parse_bike_data(&v).unwrap();
        assert_eq!(o["speed"], json!(28.5));
        assert_eq!(o["cadence"], json!(90.0));
        assert_eq!(o["power"], json!(215));
    }

    /// Indoor Bike Data fields in packet order: (flag bit, size, key we read or None if skipped).
    /// Speed is present when bit 0 ("more data") is *clear*.
    const BIKE_FIELDS: [(u16, usize, Option<&str>); 10] = [
        (0x0001, 2, Some("speed")),
        (0x0002, 2, None), // average speed
        (0x0004, 2, Some("cadence")),
        (0x0008, 2, None), // average cadence
        (0x0010, 3, None), // total distance (uint24)
        (0x0020, 2, None), // resistance level
        (0x0040, 2, Some("power")),
        (0x0080, 2, None), // average power
        (0x0100, 5, None), // expended energy: total (2), per hour (2), per minute (1)
        (0x0200, 1, Some("hr")),
    ];

    fn bike_field_present(flags: u16, bit: u16) -> bool {
        if bit == 0x0001 {
            flags & bit == 0
        } else {
            flags & bit != 0
        }
    }

    /// A packet for `flags` with distinct values in the fields we read and 0xEE filler in the
    /// skipped ones (so a wrong offset reads garbage), plus the expected result.
    fn bike_packet(flags: u16) -> (Vec<u8>, Map<String, Value>) {
        let mut v = flags.to_le_bytes().to_vec();
        let mut want = Map::new();
        for (bit, size, key) in BIKE_FIELDS {
            if !bike_field_present(flags, bit) {
                continue;
            }
            match key {
                Some("speed") => {
                    v.extend(2850u16.to_le_bytes());
                    want.insert("speed".into(), json!(28.5));
                }
                Some("cadence") => {
                    v.extend(181u16.to_le_bytes());
                    want.insert("cadence".into(), json!(90.5));
                }
                Some("power") => {
                    v.extend(215i16.to_le_bytes());
                    want.insert("power".into(), json!(215));
                }
                Some("hr") => {
                    v.push(142);
                    want.insert("hr".into(), json!(142));
                }
                _ => v.extend(std::iter::repeat_n(0xEE, size)),
            }
        }
        (v, want)
    }

    /// What `parse_bike_data` promises for the first `n` bytes of `bike_packet(flags)`: None when
    /// the flags or a field we read (speed, cadence, power) is cut; a cut heart rate is left out.
    fn bike_expected(flags: u16, n: usize, full: &Map<String, Value>) -> Option<Map<String, Value>> {
        if n < 2 {
            return None;
        }
        let mut o = 2;
        let mut want = Map::new();
        for (bit, size, key) in BIKE_FIELDS {
            if !bike_field_present(flags, bit) {
                continue;
            }
            match key {
                Some("hr") => {
                    if o < n {
                        want.insert("hr".into(), full["hr"].clone());
                    }
                }
                Some(k) => {
                    if o + size > n {
                        return None;
                    }
                    want.insert(k.into(), full[k].clone());
                }
                None => {}
            }
            o += size;
        }
        Some(want)
    }

    #[test]
    fn bike_data_every_flag_combination() {
        for flags in 0..0x0400u16 {
            let (v, want) = bike_packet(flags);
            assert_eq!(parse_bike_data(&v).as_ref(), Some(&want), "flags {flags:#06x}");
            // reserved bits above the heart rate don't change anything
            let mut hi = v.clone();
            hi[1] |= 0xFC;
            assert_eq!(parse_bike_data(&hi).as_ref(), Some(&want), "flags {flags:#06x} + reserved bits");
        }
    }

    #[test]
    fn bike_data_truncated_at_every_byte() {
        for flags in 0..0x0400u16 {
            let (v, want) = bike_packet(flags);
            for n in 0..v.len() {
                assert_eq!(parse_bike_data(&v[..n]), bike_expected(flags, n, &want), "flags {flags:#06x}, {n} of {} bytes", v.len());
            }
        }
    }

    #[test]
    fn bike_data_examples() {
        // no speed (bit 0), everything else: avg speed, cadence, avg cadence, distance, resistance,
        // power, avg power, energy, heart rate
        let mut v = 0x03FFu16.to_le_bytes().to_vec();
        v.extend([0x10, 0x27]); // avg speed
        v.extend(170u16.to_le_bytes()); // 85 rpm
        v.extend([0x00, 0x01]); // avg cadence
        v.extend([0x01, 0x02, 0x03]); // distance
        v.extend([0x05, 0x00]); // resistance
        v.extend((-12i16).to_le_bytes()); // backpedalling: negative power is kept
        v.extend([0xc8, 0x00]); // avg power
        v.extend([1, 2, 3, 4, 5]); // energy
        v.push(155);
        let o = parse_bike_data(&v).unwrap();
        assert_eq!(Value::Object(o), json!({ "cadence": 85.0, "power": -12, "hr": 155 }));

        // only the flags: speed is expected but missing
        assert_eq!(parse_bike_data(&[0x00, 0x00]), None);
        // "more data" set and nothing else: a valid, empty packet
        assert_eq!(parse_bike_data(&[0x01, 0x00]), Some(Map::new()));
        assert_eq!(parse_bike_data(&[0x01]), None);
        assert_eq!(parse_bike_data(&[]), None);

        // heart rate 0 (no strap contact) is ignored, the rest stays
        let o = parse_bike_data(&[0x41, 0x02, 0x64, 0x00, 0x00]).unwrap();
        assert_eq!(Value::Object(o), json!({ "power": 100 }));
    }

    #[test]
    fn heart_rate() {
        assert_eq!(parse_hr(&[0x00, 142]).unwrap()["hr"], json!(142));
        assert_eq!(parse_hr(&[0x01, 0x2c, 0x01]).unwrap()["hr"], json!(300));
        // poor strap contact: no value rather than 0 bpm (same as Indoor Bike Data)
        assert!(parse_hr(&[0x00, 0]).unwrap().is_empty());
        assert!(parse_hr(&[0x01, 0, 0]).unwrap().is_empty());
    }

    #[test]
    fn heart_rate_optional_fields_follow_the_value() {
        // sensor contact supported + detected (bits 1–2), 8-bit
        assert_eq!(Value::Object(parse_hr(&[0x06, 72]).unwrap()), json!({ "hr": 72 }));
        // contact supported but not detected: the strap still reports its value as it is
        assert_eq!(parse_hr(&[0x04, 72]).unwrap()["hr"], json!(72));
        assert!(parse_hr(&[0x04, 0]).unwrap().is_empty());
        // energy expended (bit 3) and RR intervals (bit 4) come after the value
        assert_eq!(parse_hr(&[0x18, 128, 0x34, 0x12, 0x00, 0x04, 0x10, 0x04]).unwrap()["hr"], json!(128));
        // 16-bit value with everything: 0x1f
        assert_eq!(Value::Object(parse_hr(&[0x1f, 0xb4, 0x00, 0x34, 0x12, 0x00, 0x04]).unwrap()), json!({ "hr": 180 }));
        // energy / RR flags set but their data missing: the value is still read
        assert_eq!(parse_hr(&[0x18, 128]).unwrap()["hr"], json!(128));
        assert_eq!(parse_hr(&[0x19, 0x80, 0x00]).unwrap()["hr"], json!(128));
        // reserved bits are ignored
        assert_eq!(parse_hr(&[0xe0, 60]).unwrap()["hr"], json!(60));
        // the 16-bit high byte counts
        assert_eq!(parse_hr(&[0x01, 0xff, 0xff]).unwrap()["hr"], json!(65535));
    }

    #[test]
    fn heart_rate_truncated() {
        assert_eq!(parse_hr(&[]), None);
        assert_eq!(parse_hr(&[0x00]), None);
        assert_eq!(parse_hr(&[0x06]), None);
        assert_eq!(parse_hr(&[0x01]), None);
        assert_eq!(parse_hr(&[0x01, 0x48]), None, "16-bit value cut after one byte");
        assert_eq!(parse_hr(&[0x1f, 0x48]), None);
    }

    #[test]
    fn power_with_crank() {
        let mut st = None;
        let mk = |revs: u16, t: u16| {
            let mut v = 0x20u16.to_le_bytes().to_vec();
            v.extend(250i16.to_le_bytes());
            v.extend(revs.to_le_bytes());
            v.extend(t.to_le_bytes());
            v
        };
        parse_power(&mk(10, 0), &mut st).unwrap();
        let o = parse_power(&mk(11, 683), &mut st).unwrap(); // 1 rev in 0.667 s ≈ 90 rpm
        assert_eq!(o["power"], json!(250));
        assert_eq!(o["cadence"], json!(90.0));
    }

    /// Cycling Power Measurement with `flags`, 250 W, 0xEE filler in the optional fields before
    /// the crank data (pedal balance 1, accumulated torque 2, wheel revolutions 6) and, with
    /// 0x20, the crank revolutions and last event time.
    fn cp_packet(flags: u16, revs: u16, time: u16) -> Vec<u8> {
        let mut v = flags.to_le_bytes().to_vec();
        v.extend(250i16.to_le_bytes());
        for (bit, size) in [(0x01, 1), (0x04, 2), (0x10, 6)] {
            if flags & bit != 0 {
                v.extend(std::iter::repeat_n(0xEE, size));
            }
        }
        if flags & 0x20 != 0 {
            v.extend(revs.to_le_bytes());
            v.extend(time.to_le_bytes());
        }
        v
    }

    #[test]
    fn power_offsets_before_crank_data() {
        // every combination of the fields before the crank data; 0x02 (balance reference) and
        // 0x08 (torque source) are plain flags without data and must not move anything
        for extra in 0..0x20u16 {
            let flags = extra | 0x20;
            let mut st = None;
            let t0 = std::time::Instant::now();
            let first = parse_power_at(&cp_packet(flags, 100, 1000), &mut st, t0).unwrap();
            assert_eq!(Value::Object(first), json!({ "power": 250 }), "flags {flags:#04x}: first crank reading only sets the state");
            let o = parse_power_at(&cp_packet(flags, 101, 1683), &mut st, t0).unwrap();
            assert_eq!(Value::Object(o), json!({ "power": 250, "cadence": 90.0 }), "flags {flags:#04x}");
            // without crank data: power only, the state stays
            let o = parse_power_at(&cp_packet(extra, 0, 0), &mut st, t0).unwrap();
            assert_eq!(Value::Object(o), json!({ "power": 250 }), "flags {extra:#04x}");
            let c = st.as_ref().unwrap();
            assert_eq!((c.revs, c.time), (101, 1683));
        }
        // trailing extra fields (extreme force/torque, angles, …) after the crank data are ignored
        let mut v = cp_packet(0x20 | 0x40 | 0x80, 5, 0);
        v.extend([1, 2, 3, 4, 5, 6]);
        let mut st = None;
        assert!(parse_power(&v, &mut st).is_some() && st.is_some());
        // negative power is passed on as it is
        let o = parse_power(&[0x00, 0x00, 0xf6, 0xff], &mut None).unwrap();
        assert_eq!(o["power"], json!(-10));
    }

    #[test]
    fn power_crank_wraps_at_u16() {
        let t0 = std::time::Instant::now();
        let mut st = None;
        parse_power_at(&cp_packet(0x20, 65535, 65000), &mut st, t0).unwrap();
        // revolutions 65535 → 0 and event time 65000 → 147 (683 ticks = 0.667 s): still 90 rpm
        let o = parse_power_at(&cp_packet(0x20, 0, 147), &mut st, t0).unwrap();
        assert_eq!(o["cadence"], json!(90.0));
        // both wrap again in later packets: 2 revs in 1366 ticks
        let o = parse_power_at(&cp_packet(0x20, 2, 1513), &mut st, t0).unwrap();
        assert_eq!(o["cadence"], json!(90.0));
        // only the time wraps
        let mut st = None;
        parse_power_at(&cp_packet(0x20, 500, 65535), &mut st, t0).unwrap();
        let o = parse_power_at(&cp_packet(0x20, 501, 682), &mut st, t0).unwrap();
        assert_eq!(o["cadence"], json!(90.0));
    }

    #[test]
    fn power_rejects_implausible_crank_jumps() {
        let t0 = std::time::Instant::now();
        let mut st = None;
        parse_power_at(&cp_packet(0x20, 10, 0), &mut st, t0).unwrap();
        // 20 revolutions at once (a reset or a counter jump): no cadence, but the state moves on
        let o = parse_power_at(&cp_packet(0x20, 30, 1024), &mut st, t0).unwrap();
        assert!(!o.contains_key("cadence"), "{o:?}");
        assert_eq!(st.as_ref().map(|c| (c.revs, c.time)), Some((30, 1024)));
        // so the next normal packet is measured from there
        let o = parse_power_at(&cp_packet(0x20, 31, 1707), &mut st, t0).unwrap();
        assert_eq!(o["cadence"], json!(90.0));
        // a counter going backwards wraps to a huge difference: rejected the same way
        let o = parse_power_at(&cp_packet(0x20, 25, 2390), &mut st, t0).unwrap();
        assert!(!o.contains_key("cadence"), "{o:?}");
        // 19 is still accepted
        let o = parse_power_at(&cp_packet(0x20, 44, 3414), &mut st, t0).unwrap();
        assert_eq!(o["cadence"], json!(1140.0));
    }

    #[test]
    fn power_cadence_drops_to_zero_after_three_seconds() {
        let t0 = std::time::Instant::now();
        let at = |ms: u64| t0 + Duration::from_millis(ms);
        let mut st = None;
        parse_power_at(&cp_packet(0x20, 10, 0), &mut st, at(0)).unwrap();
        assert_eq!(parse_power_at(&cp_packet(0x20, 11, 683), &mut st, at(700)).unwrap()["cadence"], json!(90.0));
        // the rider stops pedalling: the same crank event is repeated
        for ms in [1000, 2500, 3600] {
            let o = parse_power_at(&cp_packet(0x20, 11, 683), &mut st, at(ms)).unwrap();
            assert!(!o.contains_key("cadence"), "{ms} ms: no value yet, the last one stays");
        }
        // exactly 3 s after the last change is not "more than 3 s"
        assert!(!parse_power_at(&cp_packet(0x20, 11, 683), &mut st, at(3700)).unwrap().contains_key("cadence"));
        let o = parse_power_at(&cp_packet(0x20, 11, 683), &mut st, at(3701)).unwrap();
        assert_eq!(o["cadence"], json!(0));
        // and stays 0 while nothing changes
        assert_eq!(parse_power_at(&cp_packet(0x20, 11, 683), &mut st, at(9000)).unwrap()["cadence"], json!(0));
        // pedalling again gives a cadence at once, and resets the timeout
        assert_eq!(parse_power_at(&cp_packet(0x20, 12, 1366), &mut st, at(9500)).unwrap()["cadence"], json!(90.0));
        assert!(!parse_power_at(&cp_packet(0x20, 12, 1366), &mut st, at(12_000)).unwrap().contains_key("cadence"));
        // rejected jumps don't count as a change either
        parse_power_at(&cp_packet(0x20, 100, 2000), &mut st, at(12_400)).unwrap();
        assert_eq!(parse_power_at(&cp_packet(0x20, 100, 2000), &mut st, at(12_600)).unwrap()["cadence"], json!(0));
    }

    #[test]
    fn power_truncated() {
        assert_eq!(parse_power(&[], &mut None), None);
        assert_eq!(parse_power(&[0x00, 0x00, 0xfa], &mut None), None, "power cut");
        for flags in [0x20u16, 0x21, 0x25, 0x35, 0x3f] {
            let v = cp_packet(flags, 7, 99);
            for n in 0..v.len() {
                let mut st = Some(CrankState { revs: 1, time: 2, last_change: std::time::Instant::now() });
                assert_eq!(parse_power(&v[..n], &mut st), None, "flags {flags:#04x}, {n} of {} bytes", v.len());
                assert_eq!(st.as_ref().map(|c| (c.revs, c.time)), Some((1, 2)), "a cut packet leaves the state alone");
            }
            let mut st = None;
            assert!(parse_power(&v, &mut st).is_some());
        }
        // without the crank flag the optional fields are never read: a short packet still gives power
        assert_eq!(Value::Object(parse_power(&[0x15, 0x00, 0x64, 0x00], &mut None).unwrap()), json!({ "power": 100 }));
    }
}
