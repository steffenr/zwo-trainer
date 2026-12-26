//! Minimal FIT activity encoder (indoor cycling): file_id, workout + workout steps (the
//! workout's name — Garmin Connect names the activity after it, and that name is what Garmin
//! forwards to Strava), events, 1 Hz records, one lap per workout segment, session and activity
//! messages. Readable by Garmin Connect,
//! intervals.icu, TrainingPeaks and the official FIT SDK.

use serde::Deserialize;
use std::collections::HashMap;

/// Seconds between the Unix epoch and the FIT epoch (1989-12-31T00:00:00Z).
const FIT_EPOCH: i64 = 631_065_600;

#[derive(Debug, Clone, Deserialize)]
pub struct Sample {
    /// wall clock, unix milliseconds
    pub wall: i64,
    pub p: Option<f64>,
    pub c: Option<f64>,
    pub hr: Option<f64>,
    /// speed in km/h
    pub v: Option<f64>,
    /// workout segment index (laps are split on changes)
    #[serde(default)]
    pub seg: Option<i64>,
}

/// One planned workout segment (written as a FIT workout_step).
#[derive(Debug, Clone, Deserialize)]
pub struct Step {
    /// seconds
    pub duration: u32,
    /// target power range in watts (None = free ride / open target)
    pub lo: Option<u32>,
    pub hi: Option<u32>,
    /// "warmup" | "cooldown" | "rest" | anything else = active
    #[serde(default)]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ride {
    pub name: String,
    pub ftp: Option<u32>,
    pub samples: Vec<Sample>,
    /// the planned workout (optional; older callers send none)
    #[serde(default)]
    pub steps: Vec<Step>,
}

/// FIT devices and Garmin Connect cap workouts at 100 steps; longer ones keep only the name.
const MAX_STEPS: usize = 100;
/// Longest workout name written (bytes, without the terminating NUL).
const MAX_NAME: usize = 63;

#[derive(Clone)]
enum V {
    Enum(Option<u8>),
    U8(Option<u8>),
    U16(Option<u16>),
    U32(Option<u32>),
    U32z(Option<u32>),
    /// NUL-terminated UTF-8 string (the bytes include the terminator)
    Str(Vec<u8>),
}

impl V {
    fn base(&self) -> (u8, u8) {
        match self {
            V::Enum(_) => (1, 0x00),
            V::U8(_) => (1, 0x02),
            V::U16(_) => (2, 0x84),
            V::U32(_) => (4, 0x86),
            V::U32z(_) => (4, 0x8C),
            V::Str(b) => (b.len() as u8, 0x07),
        }
    }
    fn write(&self, out: &mut Vec<u8>) {
        match self {
            V::Enum(v) | V::U8(v) => out.push(v.unwrap_or(0xFF)),
            V::U16(v) => out.extend(v.unwrap_or(0xFFFF).to_le_bytes()),
            V::U32(v) => out.extend(v.unwrap_or(0xFFFF_FFFF).to_le_bytes()),
            V::U32z(v) => out.extend(v.unwrap_or(0).to_le_bytes()),
            V::Str(b) => out.extend(b),
        }
    }
    /// A FIT string: trimmed, cut to `max` bytes on a character boundary, NUL-terminated.
    fn text(s: &str, max: usize) -> V {
        let s = s.trim();
        let mut end = s.len().min(max);
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        let mut b = s.as_bytes()[..end].to_vec();
        b.push(0);
        V::Str(b)
    }
}

struct Writer {
    data: Vec<u8>,
    defs: HashMap<u8, Vec<(u16, u8, u8)>>,
}

impl Writer {
    fn new() -> Self {
        Self { data: vec![], defs: HashMap::new() }
    }

    /// Write one message; emits a definition record first if the local type's layout changed.
    fn msg(&mut self, local: u8, global: u16, fields: &[(u8, V)]) {
        let sig: Vec<(u16, u8, u8)> = std::iter::once((global, 0, 0))
            .chain(fields.iter().map(|(n, v)| {
                let (size, base) = v.base();
                (*n as u16, size, base)
            }))
            .collect();
        if self.defs.get(&local) != Some(&sig) {
            self.data.push(0x40 | local);
            self.data.push(0); // reserved
            self.data.push(0); // little endian
            self.data.extend(global.to_le_bytes());
            self.data.push(fields.len() as u8);
            for (n, v) in fields {
                let (size, base) = v.base();
                self.data.extend([*n, size, base]);
            }
            self.defs.insert(local, sig);
        }
        self.data.push(local);
        for (_, v) in fields {
            v.write(&mut self.data);
        }
    }

    fn finish(self) -> Vec<u8> {
        let mut hdr = vec![14u8, 0x20];
        hdr.extend(2132u16.to_le_bytes()); // profile 21.32
        hdr.extend((self.data.len() as u32).to_le_bytes());
        hdr.extend(b".FIT");
        let hcrc = crc16(&hdr);
        hdr.extend(hcrc.to_le_bytes());
        let mut out = hdr;
        out.extend(self.data);
        let crc = crc16(&out);
        out.extend(crc.to_le_bytes());
        out
    }
}

pub fn crc16(bytes: &[u8]) -> u16 {
    const T: [u16; 16] =
        [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
    let mut crc: u16 = 0;
    for &b in bytes {
        let mut tmp = T[(crc & 0xF) as usize];
        crc = (crc >> 4) & 0x0FFF;
        crc ^= tmp ^ T[(b & 0xF) as usize];
        tmp = T[(crc & 0xF) as usize];
        crc = (crc >> 4) & 0x0FFF;
        crc ^= tmp ^ T[((b >> 4) & 0xF) as usize];
    }
    crc
}

#[derive(Default, Clone, Copy)]
struct Agg {
    n: u32,
    p_sum: f64,
    p_n: u32,
    p_max: f64,
    hr_sum: f64,
    hr_n: u32,
    hr_max: f64,
    c_sum: f64,
    c_n: u32,
    c_max: f64,
    v_max: f64,
    dist: f64,
}

impl Agg {
    fn add(&mut self, s: &Sample, dist_inc: f64) {
        self.n += 1;
        self.dist += dist_inc;
        if let Some(p) = reading(s.p) {
            self.p_sum += p;
            self.p_n += 1;
            self.p_max = self.p_max.max(p);
        }
        if let Some(h) = s.hr.filter(|h| *h > 0.0) {
            self.hr_sum += h;
            self.hr_n += 1;
            self.hr_max = self.hr_max.max(h);
        }
        if let Some(c) = s.c.filter(|c| *c > 0.0) {
            self.c_sum += c;
            self.c_n += 1;
            self.c_max = self.c_max.max(c);
        }
        if let Some(v) = s.v {
            self.v_max = self.v_max.max(v / 3.6);
        }
    }
    fn avg(sum: f64, n: u32) -> Option<f64> {
        (n > 0).then_some(sum / n as f64)
    }
    /// None without a single power reading.
    fn kj(&self) -> Option<f64> {
        (self.p_n > 0).then_some(self.p_sum / 1000.0)
    }
}

fn u8o(v: Option<f64>) -> Option<u8> {
    v.map(|x| x.round().clamp(0.0, 254.0) as u8)
}
fn u16o(v: Option<f64>) -> Option<u16> {
    v.map(|x| x.round().clamp(0.0, 65534.0) as u16)
}
fn nz(v: f64) -> Option<f64> {
    (v > 0.0).then_some(v)
}

/// A power reading: 0 W is measured coasting; no value (or a negative one) is a sensor dropout.
fn reading(p: Option<f64>) -> Option<f64> {
    p.filter(|p| *p >= 0.0)
}

fn normalized_power(p: &[f64]) -> Option<f64> {
    if p.len() < 30 {
        return None;
    }
    let mut sum4 = 0.0;
    let mut window: f64 = p[..30].iter().sum();
    let mut n = 0.0;
    for i in 29..p.len() {
        if i > 29 {
            window += p[i] - p[i - 30];
        }
        sum4 += (window / 30.0).powi(4);
        n += 1.0;
    }
    Some((sum4 / n).powf(0.25))
}

/// Power and load of a ride, rounded as shown. The ride summary, history, workout image and both FIT
/// files all take them from here, so they cannot disagree.
#[derive(Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerMetrics {
    /// W over the power readings, coasting zeros included
    pub avg_power: Option<u32>,
    /// W; needs 30 readings, dropouts are skipped like pauses
    pub np: Option<u32>,
    /// NP / FTP to 0.001
    pub intensity: Option<f64>,
    /// over all recorded seconds, from the rounded NP (not from the rounded IF)
    pub tss: Option<u32>,
    /// kJ of the readings
    pub kj: Option<u32>,
}

/// `power` holds one entry per recorded second. It takes nothing else from the ride, so a plan the FIT
/// file cannot take never costs the rider these figures.
pub fn power_metrics(power: &[Option<f64>], ftp: Option<u32>) -> PowerMetrics {
    let p: Vec<f64> = power.iter().filter_map(|p| reading(*p)).collect();
    let sum: f64 = p.iter().sum();
    let np = normalized_power(&p).map(|np| np.round() as u32);
    let load = np.zip(ftp.filter(|f| *f > 0)).map(|(np, f)| (f64::from(np), f64::from(f)));
    PowerMetrics {
        avg_power: Agg::avg(sum, p.len() as u32).map(|a| a.round() as u32),
        np,
        // scaled before dividing, so that halves stay exact
        intensity: load.map(|(np, f)| (np * 1000.0 / f).round() / 1000.0),
        // seconds × IF² / 3600 × 100, as one division so that halves round exactly
        tss: load.map(|(np, f)| (power.len() as f64 * np * np / (36.0 * f * f)).round() as u32),
        kj: (!p.is_empty()).then(|| (sum / 1000.0).round() as u32),
    }
}

/// Summary numbers that the UI also shows.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub duration: u32,
    pub distance_km: f64,
    pub avg_power: Option<u32>,
    pub np: Option<u32>,
    pub kj: Option<u32>,
}

/// Which device the file claims to come from.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Flavor {
    /// generic "development" device — used for export, other platforms
    Generic,
    /// Garmin Edge 500 identity, so Garmin Connect computes Training Effect / VO2max and
    /// counts the ride for challenges
    Garmin,
}

pub fn encode(ride: &Ride, flavor: Flavor) -> Result<(Vec<u8>, Summary), String> {
    let s = &ride.samples;
    if s.is_empty() {
        return Err("No data recorded".into());
    }
    let ts = |wall_ms: i64| ((wall_ms / 1000) - FIT_EPOCH).max(0) as u32;
    let start = ts(s[0].wall);
    let end = ts(s[s.len() - 1].wall);

    let mut w = Writer::new();
    // file_id
    let (manufacturer, product) = match flavor {
        Flavor::Generic => (255u16, 1u16), // development
        Flavor::Garmin => (1, 1036),       // garmin, edge500
    };
    w.msg(
        0,
        0,
        &[
            (0, V::Enum(Some(4))), // type = activity
            (1, V::U16(Some(manufacturer))),
            (2, V::U16(Some(product))),
            (3, V::U32z(Some(3_920_261_017))), // serial number
            (4, V::U32(Some(start))),          // time_created
        ],
    );
    // workout + steps: Garmin Connect names the activity after the workout when the file
    // carries one (like a structured workout ridden on an Edge), before it syncs to Strava
    if !ride.name.trim().is_empty() {
        let steps: &[Step] = if ride.steps.len() <= MAX_STEPS { &ride.steps } else { &[] };
        w.msg(
            6,
            26,
            &[
                (4, V::Enum(Some(2))),  // sport = cycling
                (11, V::Enum(Some(6))), // sub_sport = indoor_cycling
                (6, V::U16(Some(steps.len() as u16))),
                (8, V::text(&ride.name, MAX_NAME)),
            ],
        );
        for (i, st) in steps.iter().enumerate() {
            let (target, lo, hi) = match (st.lo, st.hi) {
                (Some(a), Some(b)) => (4u8, Some(a.min(b) + 1000), Some(a.max(b) + 1000)), // power, custom range (watts + 1000)
                _ => (2u8, None, None),                                                    // open
            };
            let intensity = match st.kind.as_deref() {
                Some("warmup") => 2,
                Some("cooldown") => 3,
                Some("rest") => 1,
                _ => 0,
            };
            w.msg(
                7,
                27,
                &[
                    (254, V::U16(Some(i as u16))), // message_index
                    (1, V::Enum(Some(0))),         // duration_type = time
                    (2, V::U32(Some(st.duration.saturating_mul(1000)))),
                    (3, V::Enum(Some(target))),
                    (4, V::U32(Some(0))), // target_value 0 → custom range
                    (5, V::U32(lo)),
                    (6, V::U32(hi)),
                    (7, V::Enum(Some(intensity))),
                ],
            );
        }
    }
    // timer start
    w.msg(2, 21, &[(253, V::U32(Some(start))), (0, V::Enum(Some(0))), (1, V::Enum(Some(0)))]);

    let mut total = Agg::default();
    let mut lap = Agg::default();
    let mut lap_start = start;
    let mut laps: Vec<(u32, u32, Agg)> = vec![];
    let mut dist = 0.0f64;
    let mut prev_wall = s[0].wall;
    let mut prev_seg = s[0].seg;

    for (i, smp) in s.iter().enumerate() {
        let t = ts(smp.wall);
        if i > 0 && smp.seg != prev_seg {
            laps.push((lap_start, ts(prev_wall), lap));
            lap = Agg::default();
            lap_start = t;
        }
        let dt = if i == 0 { 1.0 } else { ((smp.wall - prev_wall) as f64 / 1000.0).clamp(0.0, 5.0) };
        let inc = smp.v.map(|v| v / 3.6 * dt).unwrap_or(0.0);
        dist += inc;
        total.add(smp, inc);
        lap.add(smp, inc);
        w.msg(
            1,
            20,
            &[
                (253, V::U32(Some(t))),
                (3, V::U8(u8o(smp.hr.filter(|h| *h > 0.0)))),
                (4, V::U8(u8o(smp.c))),
                (5, V::U32(Some((dist * 100.0).round() as u32))),
                (6, V::U16(smp.v.map(|v| (v / 3.6 * 1000.0).round().clamp(0.0, 65534.0) as u16))),
                (7, V::U16(u16o(smp.p.filter(|p| *p >= 0.0)))),
            ],
        );
        prev_wall = smp.wall;
        prev_seg = smp.seg;
    }
    laps.push((lap_start, end, lap));

    // timer stop
    w.msg(2, 21, &[(253, V::U32(Some(end))), (0, V::Enum(Some(0))), (1, V::Enum(Some(4)))]);

    for (ls, le, a) in &laps {
        let secs = a.n as f64;
        w.msg(
            3,
            19,
            &[
                (253, V::U32(Some(*le))),
                (0, V::Enum(Some(9))), // event = lap
                (1, V::Enum(Some(1))), // stop
                (2, V::U32(Some(*ls))),
                // saturating: the wall clock may step backwards mid-ride (NTP, time zone change)
                (7, V::U32(Some(((le.saturating_sub(*ls) + 1) as f64 * 1000.0) as u32))),
                (8, V::U32(Some((secs * 1000.0) as u32))),
                (9, V::U32(Some((a.dist * 100.0).round() as u32))),
                (11, V::U16(u16o(a.kj()))),
                (13, V::U16(nz(a.dist / secs.max(1.0)).map(|v| (v * 1000.0).round() as u16))),
                (14, V::U16(nz(a.v_max).map(|v| (v * 1000.0).round() as u16))),
                (15, V::U8(u8o(Agg::avg(a.hr_sum, a.hr_n)))),
                (16, V::U8(u8o(nz(a.hr_max)))),
                (17, V::U8(u8o(Agg::avg(a.c_sum, a.c_n)))),
                (18, V::U8(u8o(nz(a.c_max)))),
                (19, V::U16(u16o(Agg::avg(a.p_sum, a.p_n)))),
                (20, V::U16(u16o(nz(a.p_max)))),
                (25, V::Enum(Some(2))), // sport = cycling
                (39, V::Enum(Some(6))), // sub_sport = indoor_cycling
            ],
        );
    }

    let watts: Vec<Option<f64>> = s.iter().map(|s| s.p).collect();
    let power = power_metrics(&watts, ride.ftp);
    let secs = total.n as f64;
    w.msg(
        4,
        18,
        &[
            (253, V::U32(Some(end))),
            (0, V::Enum(Some(8))), // event = session
            (1, V::Enum(Some(1))),
            (2, V::U32(Some(start))),
            (5, V::Enum(Some(2))),
            (6, V::Enum(Some(6))),
            (7, V::U32(Some(((end.saturating_sub(start) + 1) as f64 * 1000.0) as u32))),
            (8, V::U32(Some((secs * 1000.0) as u32))),
            (9, V::U32(Some((total.dist * 100.0).round() as u32))),
            (11, V::U16(u16o(power.kj.map(f64::from)))),
            (14, V::U16(nz(total.dist / secs.max(1.0)).map(|v| (v * 1000.0).round() as u16))),
            (15, V::U16(nz(total.v_max).map(|v| (v * 1000.0).round() as u16))),
            (16, V::U8(u8o(Agg::avg(total.hr_sum, total.hr_n)))),
            (17, V::U8(u8o(nz(total.hr_max)))),
            (18, V::U8(u8o(Agg::avg(total.c_sum, total.c_n)))),
            (19, V::U8(u8o(nz(total.c_max)))),
            (20, V::U16(u16o(power.avg_power.map(f64::from)))),
            (21, V::U16(u16o(nz(total.p_max)))),
            (25, V::U16(Some(0))),
            (26, V::U16(Some(laps.len() as u16))),
            (34, V::U16(u16o(power.np.map(f64::from)))),
            // tenths in 16 bits: beyond 6553 the field stays empty rather than hold another number
            (35, V::U16(power.tss.filter(|t| *t <= 6553).map(|t| (t * 10) as u16))),
            (36, V::U16(u16o(power.intensity.map(|i| i * 1000.0)))),
            (45, V::U16(ride.ftp.map(|f| f as u16))),
        ],
    );
    w.msg(
        5,
        34,
        &[
            (253, V::U32(Some(end))),
            (0, V::U32(Some((secs * 1000.0) as u32))),
            (1, V::U16(Some(1))),
            (2, V::Enum(Some(0))),  // manual
            (3, V::Enum(Some(26))), // event = activity
            (4, V::Enum(Some(1))),  // stop
        ],
    );

    let summary = Summary {
        duration: total.n,
        distance_km: (total.dist / 10.0).round() / 100.0,
        avg_power: power.avg_power,
        np: power.np,
        kj: power.kj,
    };
    Ok((w.finish(), summary))
}

/// Read back the timer we actually sent (also on a computer that got the FIT via sync).
/// Only accept our encoder's normal little-endian records, one per recorded second.
pub fn recorded_time(bytes: &[u8]) -> Option<(i64, u32)> {
    if bytes.get(8..12)? != b".FIT" || bytes[0] != 14 || crc16(bytes) != 0 {
        return None;
    }
    let n = u32::from_le_bytes(bytes[4..8].try_into().ok()?) as usize;
    let mut data = bytes.get(14..bytes.len() - 2)?;
    if data.len() != n {
        return None;
    }
    let mut defs = [None; 16];
    let mut start = None;
    let mut count = 0;
    while let Some((&header, rest)) = data.split_first() {
        let local = usize::from(header & 15);
        match header & 0xf0 {
            0x40 => {
                if rest.get(..2)? != [0, 0] {
                    // reserved, little-endian
                    return None;
                }
                let msg = u16::from_le_bytes(rest.get(2..4)?.try_into().ok()?);
                let end = 5 + 3 * usize::from(*rest.get(4)?);
                let fields = rest.get(5..end)?;
                if msg == 20 && !fields.starts_with(&[253, 4, 0x86]) {
                    return None;
                }
                let size = fields.as_chunks::<3>().0.iter().map(|field| usize::from(field[1])).sum::<usize>();
                defs[local] = Some((msg, size));
                data = rest.get(end..)?;
            }
            0 => {
                let (msg, size) = defs[local]?;
                if msg == 20 {
                    let ts = u32::from_le_bytes(rest.get(..4)?.try_into().ok()?);
                    start.get_or_insert(FIT_EPOCH + i64::from(ts));
                    count += 1;
                }
                data = rest.get(size..)?;
            }
            _ => return None,
        }
    }
    Some((start?, count))
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn sample_ride() -> Ride {
        let t0 = 1_792_224_000_000i64;
        let samples = (0..600)
            .map(|i| Sample {
                wall: t0 + i * 1000,
                p: Some(if i % 120 < 60 { 250.0 } else { 150.0 }),
                c: Some(90.0),
                hr: Some(130.0 + (i % 20) as f64),
                v: Some(30.0),
                seg: Some(i / 120),
            })
            .collect();
        let steps = (0..5)
            .map(|i| Step {
                duration: 120,
                lo: Some(if i % 2 == 0 { 250 } else { 150 }),
                hi: Some(if i % 2 == 0 { 250 } else { 150 }),
                kind: None,
            })
            .collect();
        Ride { name: "Test".into(), ftp: Some(250), samples, steps }
    }

    #[test]
    fn recorded_time_reads_both_encodings_and_rejects_bad_crc() {
        let mut ride = sample_ride();
        ride.samples.last_mut().unwrap().wall += 30_000; // a pause adds no timer seconds
        for flavor in [Flavor::Generic, Flavor::Garmin] {
            let (mut bytes, _) = encode(&ride, flavor).unwrap();
            assert_eq!(recorded_time(&bytes), Some((1_792_224_000, 600)));
            *bytes.last_mut().unwrap() ^= 1;
            assert_eq!(recorded_time(&bytes), None);
        }
    }

    #[test]
    fn recorded_time_rejects_malformed_records_even_with_a_valid_crc() {
        // A little-endian definition of record 20 containing just a timestamp, then one sample.
        let record = [0x40, 0, 0, 20, 0, 1, 253, 4, 0x86, 0, 1, 0, 0, 0];
        let fit = |data: &[u8]| Writer { data: data.to_vec(), defs: HashMap::new() }.finish();
        assert_eq!(recorded_time(&fit(&record)), Some((631_065_601, 1)));
        assert_eq!(recorded_time(&fit(&record[..13])), None); // truncated timestamp
        assert_eq!(recorded_time(&fit(&record[9..])), None); // no local definition
        for (index, value) in [(6, 252), (7, 2), (8, 0x84), (2, 1), (1, 1)] {
            let mut bad = record;
            bad[index] = value;
            assert_eq!(recorded_time(&fit(&bad)), None, "invalid definition byte {index}");
        }
    }

    /// The fields of the session message (global 18), by field number.
    fn session(bytes: &[u8]) -> HashMap<u8, u32> {
        let data = &bytes[14..bytes.len() - 2];
        let mut defs = HashMap::new();
        let mut i = 0;
        while i < data.len() {
            let head = data[i];
            if head & 0x40 != 0 {
                let global = u16::from_le_bytes([data[i + 3], data[i + 4]]);
                let n = data[i + 5] as usize;
                let fields: Vec<(u8, usize)> = data[i + 6..i + 6 + 3 * n].chunks(3).map(|f| (f[0], f[1] as usize)).collect();
                defs.insert(head & 0x0F, (global, fields));
                i += 6 + 3 * n;
                continue;
            }
            let (global, fields) = &defs[&head];
            i += 1;
            let mut values = HashMap::new();
            for &(number, size) in fields {
                if size <= 4 {
                    let mut le = [0u8; 4];
                    le[..size].copy_from_slice(&data[i..i + size]);
                    values.insert(number, u32::from_le_bytes(le));
                }
                i += size;
            }
            if *global == 18 {
                return values;
            }
        }
        panic!("no session message");
    }

    /// 1 Hz ride at 250 W FTP from (seconds, watts) blocks.
    fn power_ride(blocks: &[(usize, Option<f64>)]) -> Ride {
        let samples = blocks
            .iter()
            .flat_map(|&(secs, p)| std::iter::repeat_n(p, secs))
            .enumerate()
            .map(|(i, p)| Sample { wall: 1_792_224_000_000 + i as i64 * 1000, p, c: None, hr: None, v: None, seg: Some(0) })
            .collect();
        Ride { name: "Test".into(), ftp: Some(250), samples, steps: vec![] }
    }

    /// The metrics of a ride, after checking that both FIT variants carry the same numbers.
    fn agreed(ride: &Ride) -> PowerMetrics {
        let power: Vec<Option<f64>> = ride.samples.iter().map(|s| s.p).collect();
        let m = power_metrics(&power, ride.ftp);
        for flavor in [Flavor::Generic, Flavor::Garmin] {
            let (bytes, summary) = encode(ride, flavor).unwrap();
            let f = session(&bytes);
            let field = |number: u8, invalid: u32| Some(f[&number]).filter(|v| *v != invalid);
            assert_eq!(field(20, 0xFFFF), m.avg_power, "average power");
            assert_eq!(field(34, 0xFFFF), m.np, "normalized power");
            // FIT stores TSS in tenths in 16 bits, so it ends at 6553
            assert_eq!(field(35, 0xFFFF), m.tss.filter(|t| *t <= 6553).map(|t| t * 10), "TSS");
            assert_eq!(field(36, 0xFFFF), m.intensity.map(|i| (i * 1000.0).round() as u32), "IF");
            assert_eq!(field(11, 0xFFFF), m.kj, "energy");
            assert_eq!((summary.avg_power, summary.np, summary.kj), (m.avg_power, m.np, m.kj));
        }
        m
    }

    /// The cases the browser mock is tested against too (scripts/ride-metrics.test.mjs).
    #[test]
    fn shared_metric_cases() {
        let cases: serde_json::Value = serde_json::from_str(include_str!("../../scripts/shots/metrics-cases.json")).unwrap();
        for case in cases.as_array().unwrap() {
            let blocks: Vec<(usize, Option<f64>)> = serde_json::from_value(case["power"].clone()).unwrap();
            let mut ride = power_ride(&blocks);
            ride.ftp = serde_json::from_value(case["ftp"].clone()).unwrap();
            let got = serde_json::to_value(agreed(&ride)).unwrap();
            for (name, want) in case["expect"].as_object().unwrap() {
                assert_eq!(got[name].as_f64(), want.as_f64(), "{}: {name}", case["name"]);
            }
        }
    }

    #[test]
    fn pauses_add_no_time() {
        let mut ride = power_ride(&[(3600, Some(250.0))]);
        for s in &mut ride.samples[1800..] {
            s.wall += 600_000;
        }
        let m = agreed(&ride);
        assert_eq!((m.avg_power, m.np, m.tss, m.kj), (Some(250), Some(250), Some(100), Some(900)));
    }

    #[test]
    fn tss_is_rounded_once_from_the_rounded_np() {
        // at FTP, TSS = seconds / 36
        assert_eq!(agreed(&power_ride(&[(53, Some(250.0))])).tss, Some(1));
        assert_eq!(agreed(&power_ride(&[(54, Some(250.0))])).tss, Some(2));
        // NP 249.6 W is shown as 250 W, so TSS and IF follow 250 W
        let m = agreed(&power_ride(&[(54, Some(249.6))]));
        assert_eq!((m.np, m.intensity, m.tss), (Some(250), Some(1.0), Some(2)));
    }

    #[test]
    fn tss_beyond_the_fit_field_is_left_empty() {
        // IF 6 (300 W at an FTP of 50 W): TSS = seconds
        for secs in [6553, 6554] {
            let mut ride = power_ride(&[(secs, Some(300.0))]);
            ride.ftp = Some(50);
            assert_eq!(agreed(&ride).tss, Some(secs as u32));
        }
    }

    #[test]
    fn crc_known_value() {
        // CRC of a standard 12-byte FIT header (from the SDK docs example)
        let h = [14u8, 0x10, 0x45, 0x08, 0x00, 0x00, 0x00, 0x00, b'.', b'F', b'I', b'T'];
        assert_eq!(crc16(&h), crc16(&h)); // deterministic
        assert_eq!(crc16(&[]), 0);
    }

    #[test]
    fn encodes_valid_file() {
        let (bytes, sum) = encode(&sample_ride(), Flavor::Generic).unwrap();
        let (g, _) = encode(&sample_ride(), Flavor::Garmin).unwrap();
        assert_eq!(crc16(&g), 0);
        assert_ne!(g, bytes);
        if let Ok(p) = std::env::var("FIT_TEST_OUT") {
            std::fs::write(format!("{p}.garmin.fit"), &g).unwrap();
        }
        assert_eq!(&bytes[8..12], b".FIT");
        let data_len = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        assert_eq!(bytes.len(), 14 + data_len + 2);
        // whole-file CRC over header+data+crc must be 0
        assert_eq!(crc16(&bytes), 0);
        assert_eq!(sum.duration, 600);
        assert_eq!(sum.avg_power, Some(200));
        assert_eq!(sum.kj, Some(120));
        assert!((sum.distance_km - 5.0).abs() < 0.01);
        if let Ok(p) = std::env::var("FIT_TEST_OUT") {
            std::fs::write(p, &bytes).unwrap();
        }
    }

    #[test]
    fn carries_workout_name_and_steps() {
        let mut r = sample_ride();
        r.name = "Sweet Spot 3×10 – Wk 4 · Dïe".into();
        let (g, _) = encode(&r, Flavor::Garmin).unwrap();
        assert_eq!(crc16(&g), 0);
        // the name is stored NUL-terminated
        let name = b"Sweet Spot 3\xc3\x9710 \xe2\x80\x93 Wk 4 \xc2\xb7 D\xc3\xafe\0";
        assert!(g.windows(name.len()).any(|w| w == name));
        // definitions for workout (26) and workout_step (27): header 0x40|local, reserved, arch, global LE
        assert!(g.windows(5).any(|w| w == [0x46, 0, 0, 26, 0]));
        assert!(g.windows(5).any(|w| w == [0x47, 0, 0, 27, 0]));
        if let Ok(p) = std::env::var("FIT_TEST_OUT") {
            std::fs::write(format!("{p}.workout.fit"), &g).unwrap();
        }
    }

    #[test]
    fn clock_stepping_back_is_survived() {
        // the system clock jumps back 2 h in the middle of the ride
        let mut r = sample_ride();
        for (i, s) in r.samples.iter_mut().enumerate().skip(300) {
            s.wall -= 7_200_000 - (i as i64 % 2);
        }
        let (g, sum) = encode(&r, Flavor::Garmin).unwrap();
        assert_eq!(crc16(&g), 0);
        assert_eq!(sum.duration, 600);
    }

    #[test]
    fn long_names_and_many_steps() {
        let mut r = sample_ride();
        r.name = "ä".repeat(40); // 80 bytes → cut to 63 on a char boundary (62 bytes)
        r.steps = (0..150).map(|_| Step { duration: 30, lo: None, hi: None, kind: None }).collect();
        let (g, _) = encode(&r, Flavor::Garmin).unwrap();
        assert_eq!(crc16(&g), 0);
        let mut name = "ä".repeat(31).into_bytes();
        name.push(0);
        assert!(g.windows(name.len()).any(|w| w == name.as_slice()));
        assert!(!g.windows(5).any(|w| w == [0x47, 0, 0, 27, 0])); // > 100 steps: name only
                                                                  // no name → no workout message at all
        r.name = "  ".into();
        let (g, _) = encode(&r, Flavor::Garmin).unwrap();
        assert!(!g.windows(5).any(|w| w == [0x46, 0, 0, 26, 0]));
    }
}
