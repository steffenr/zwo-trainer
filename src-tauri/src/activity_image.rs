//! Original summary PNGs and their local ownership records. Only FITs participate in file sync.
use crate::{state::Store, Res, StagedFile};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::{
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub const MAX_PNG_BYTES: usize = 32 * 1024 * 1024;

fn validate(bytes: &[u8]) -> Res<()> {
    let invalid = "Invalid workout image";
    if bytes.len() > MAX_PNG_BYTES || !bytes.ends_with(b"\0\0\0\0IEND\xae\x42\x60\x82") {
        return Err(invalid.into());
    }
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    let mut reader = decoder.read_info().map_err(|_| invalid)?;
    if reader.info().size() != (2160, 2160) || reader.info().animation_control.is_some() {
        return Err(invalid.into());
    }
    // Check IDAT and the end marker without allocating the whole decoded image.
    while reader.next_row().map_err(|_| invalid)?.is_some() {}
    reader.finish().map_err(|_| invalid.to_string())
}

#[derive(Serialize, Deserialize)]
struct Record {
    rider: String,
    ride: String,
    stem: String,
    #[serde(default)]
    fit_checksums: Vec<[u8; 20]>,
    state: ImageState,
}

#[derive(Serialize, Deserialize)]
enum ImageState {
    Pending { token: String },
    Publishing { token: String, length: u64, checksum: [u8; 20] },
    Saved { length: u64, checksum: [u8; 20] },
}

impl ImageState {
    fn checksum(&self) -> Option<[u8; 20]> {
        match self {
            Self::Pending { .. } => None,
            Self::Publishing { checksum, .. } | Self::Saved { checksum, .. } => Some(*checksum),
        }
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ready,
    Failed,
}

struct Recording<'a> {
    rider: &'a str,
    ride: &'a str,
    record: PathBuf,
}

fn active_profile<'a>(doc: &'a Value, rider: &str) -> Res<&'a Value> {
    if doc["activeProfile"] != rider {
        return Err("Rider changed".into());
    }
    Ok(&doc["profiles"][rider])
}

fn valid_ride(ride: &str) -> bool {
    Uuid::try_parse(ride).is_ok_and(|id| id.to_string() == ride)
}

fn valid_stem(stem: &str) -> bool {
    !stem.is_empty() && stem.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
}

impl<'a> Recording<'a> {
    fn new(store: &Store, rider: &'a str, ride: &'a str) -> Res<Self> {
        if !valid_ride(ride) {
            return Err("Invalid ride".into());
        }
        let dir = store.checked_activities_dir(rider)?;
        Ok(Self { rider, ride, record: dir.join(format!("{ride}.image.json")) })
    }

    fn from_history<'p>(store: &Store, profile: &'p Value, rider: &'a str, ride: &'a str) -> Res<(Self, &'p Value)> {
        let history = profile["history"].as_array().ok_or("Unknown rider")?;
        let mut rows = history.iter().filter(|h| h["rideId"] == ride);
        let row = rows.next().ok_or("Unknown ride")?;
        if rows.next().is_some() {
            return Err("Ambiguous ride".into());
        }
        Ok((Self::new(store, rider, ride)?, row))
    }

    fn load(&self) -> Res<(Record, PathBuf)> {
        let record: Record = serde_json::from_slice(&bounded_read(&self.record, 4096)?).map_err(|e| e.to_string())?;
        if record.ride != self.ride || record.rider != self.rider || !valid_stem(&record.stem) {
            return Err("Invalid recording".into());
        }
        let png = self.record.with_file_name(format!("{}.png", record.stem));
        Ok((record, png))
    }
}

// Only the first reservation uses the local FIT path. A later sync can replace it.
fn initial_stem(dir: &Path, ride: &str, row: &Value) -> Res<String> {
    if row["fitPath"].is_null() {
        return Ok(crate::free_stem(dir, ride, crate::ACTIVITY_SUFFIXES));
    }
    let path = Path::new(row["fitPath"].as_str().ok_or("Invalid FIT name")?);
    let stem = path.file_stem().and_then(|s| s.to_str()).ok_or("Invalid FIT name")?;
    if path != dir.join(format!("{stem}.fit")) || !valid_stem(stem) {
        return Err("Invalid FIT path".into());
    }
    Ok(stem.into())
}

fn bounded_read(path: &Path, max: usize) -> Res<Vec<u8>> {
    use std::io::Read;
    if !path.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() <= max as u64) {
        return Err("File unavailable".into());
    }
    let mut buf = vec![];
    fs::File::open(path).and_then(|f| f.take(max as u64 + 1).read_to_end(&mut buf)).map_err(|e| e.to_string())?;
    if buf.len() > max {
        return Err("File too large".into());
    }
    Ok(buf)
}

// Only the active rider can start. The opaque token authorizes this one late write
// even if the rider has left the summary and switched profiles during encoding.
pub fn begin(store: &Store, rider: &str, ride: &str) -> Res<String> {
    let resolve = |doc: &Value| -> Res<_> {
        let (paths, row) = Recording::from_history(store, active_profile(doc, rider)?, rider, ride)?;
        let stem = initial_stem(&store.activities_dir(rider), ride, row)?;
        Ok((paths, stem, row["fitPath"].as_str().map(PathBuf::from)))
    };
    // Fingerprint both variants outside the store lock. Missing FIT files never
    // prevent local image use, but cannot supply proof for a later upload.
    let (_, _, source) = store.read(resolve)??;
    let fit_checksums = source
        .iter()
        .flat_map(|fit| [fit.clone(), fit.with_extension("garmin.fit")])
        .filter_map(|path| bounded_read(&path, crate::sync::MAX_FIT_BYTES as usize).ok().map(|bytes| Sha1::digest(bytes).into()))
        .collect();
    store.read(|doc| {
        let (paths, stem, current) = resolve(doc)?;
        if current != source {
            return Err("Ride changed".into());
        }
        let dir = store.activities_dir(rider);
        if !missing(&paths.record) || !missing(&dir.join(format!("{stem}.png"))) {
            return Err("Image already exists".into());
        }
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let token = Uuid::new_v4().to_string();
        let record =
            Record { rider: rider.into(), ride: ride.into(), stem, fit_checksums, state: ImageState::Pending { token: token.clone() } };
        stage_record(&paths, &record)?.publish()?;
        Ok(token)
    })?
}

fn stage_record(paths: &Recording, record: &Record) -> Res<StagedFile> {
    StagedFile::new(&paths.record, &serde_json::to_vec(record).map_err(|e| e.to_string())?)
}

pub fn save(store: &Store, rider: &str, ride: &str, token: &str, bytes: &[u8]) -> Res<()> {
    validate(bytes)?;
    // Detect accidental replacement by another valid PNG, including a reused FIT stem.
    let checksum = Sha1::digest(bytes).into();
    let authorize = |doc: &Value| -> Res<_> {
        let (paths, _) = Recording::from_history(store, &doc["profiles"][rider], rider, ride)?;
        let (record, png) = paths.load()?;
        let authorized = match &record.state {
            ImageState::Pending { token: expected } | ImageState::Publishing { token: expected, .. } => expected == token,
            ImageState::Saved { .. } => false,
        };
        if !authorized || !missing(&png) {
            return Err("Invalid image write".into());
        }
        Ok((paths, record, png))
    };

    // The next ride can start while these files are being written and synced.
    let (paths, mut record, png) = store.read(authorize)??;
    let image = StagedFile::new(&png, bytes)?;
    let length = bytes.len() as u64;
    record.state = ImageState::Publishing { token: token.into(), length, checksum };
    let publishing = stage_record(&paths, &record)?;
    record.state = ImageState::Saved { length, checksum };
    let saved = stage_record(&paths, &record)?;

    store.read(|doc| {
        let (_, _, current) = authorize(doc)?;
        if current != png {
            return Err("Image destination changed".into());
        }
        // Keep the token until the PNG exists. A completed PNG can be read by
        // checksum even if the final rename fails, and cannot be overwritten.
        publishing.publish()?;
        image.publish()?;
        let _ = saved.publish();
        Ok(())
    })?
}

/// A shared history path must never select the ride used to authorize a photo.
pub(crate) fn recorded_fit(store: &Store, rider: &str, ride: &str) -> Option<(PathBuf, Vec<[u8; 20]>)> {
    let (record, png) = Recording::new(store, rider, ride).ok()?.load().ok()?;
    record.state.checksum()?;
    Some((png.with_extension("fit"), record.fit_checksums))
}

/// Resolve the same FIT variant as the uploader, using the original local image stem.
pub(crate) fn recorded_time(store: &Store, rider: &str, ride: &str, source: &Path) -> Option<(i64, u32)> {
    let (fit, checksums) = recorded_fit(store, rider, ride).filter(|(path, _)| path == source)?;
    let twin = fit.with_extension("garmin.fit");
    let path = match twin.symlink_metadata() {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => fit,
        _ => twin,
    };
    let bytes = bounded_read(&path, crate::sync::MAX_FIT_BYTES as usize).ok()?;
    if !checksums.contains(&Sha1::digest(&bytes).into()) {
        return None;
    }
    crate::fit::recorded_time(&bytes)
}

pub fn read(store: &Store, rider: &str, ride: &str) -> Res<Vec<u8>> {
    original(store, rider, ride, None)
}

// When the file disappears during preview, the still-open PNG can supply the original bytes.
// The same local ownership, integrity and format checks apply to both sources.
fn original(store: &Store, rider: &str, ride: &str, cached: Option<Vec<u8>>) -> Res<Vec<u8>> {
    let (path, checksum) = store.read(|doc| -> Res<_> {
        let profile = active_profile(doc, rider)?;
        let (paths, _) = Recording::from_history(store, profile, rider, ride)?;
        let (record, png) = paths.load()?;
        let checksum = record.state.checksum().ok_or("Image unavailable")?;
        Ok((png, checksum))
    })??;
    let bytes = match cached {
        Some(bytes) => bytes,
        None => bounded_read(&path, MAX_PNG_BYTES)?,
    };
    if Sha1::digest(&bytes)[..] != checksum {
        return Err("Image changed".into());
    }
    validate(&bytes)?;
    Ok(bytes)
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Export {
    Saved,
    Cancelled,
    Exists,
    Extension,
    Unavailable,
}

/// Only the native picker supplies the destination. Never hold the profile lock while it is open.
pub fn export(
    store: &Store,
    rider: &str,
    ride: &str,
    cached: Option<Vec<u8>>,
    choose: impl FnOnce(&str) -> Option<PathBuf>,
) -> Res<Export> {
    let name = store.read(|doc| -> Res<_> {
        let (paths, row) = Recording::from_history(store, active_profile(doc, rider)?, rider, ride)?;
        paths.load()?;
        let title = crate::safe_name(row["title"].as_str().unwrap_or_default()).replace('_', "-");
        let date = row["startDate"].as_str().filter(|s| {
            s.len() == 10 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 4 | 7) { b == b'-' } else { b.is_ascii_digit() })
        });
        let title = if title.is_empty() { "zwoTrainer" } else { &title };
        Ok(match date {
            Some(date) => format!("{date}_{title}.png"),
            None => format!("zwoTrainer_{title}.png"),
        })
    })??;
    let Some(dst) = choose(&name) else { return Ok(Export::Cancelled) };
    if !dst.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("png")) {
        return Ok(Export::Extension);
    }
    // A cached preview must never recreate an internal PNG. Anchor both
    // staging and publication to the chosen directory after resolving aliases.
    let folder = dst.parent().ok_or("Missing destination")?.canonicalize().map_err(|e| e.to_string())?;
    let managed = store.activities_dir("").canonicalize().map_err(|e| e.to_string())?;
    if folder.starts_with(managed) {
        return Err("Choose a folder outside the managed activities directory".into());
    }
    let dst = folder.join(dst.file_name().ok_or("Missing destination")?);
    let Ok(bytes) = original(store, rider, ride, cached) else { return Ok(Export::Unavailable) };
    let staged = StagedFile::new(&dst, &bytes)?;
    // An atomic link never overwrites a file, even one created while writing the temporary copy.
    // Drop removes the temporary name on success and on error.
    match fs::hard_link(&staged.tmp, &dst) {
        Ok(()) => Ok(Export::Saved),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(Export::Exists),
        Err(e) => Err(e.to_string()),
    }
}

// One profile read per page. Opening a preview does the full PNG and checksum validation.
pub fn available(store: &Store, rider: &str, rides: &[String]) -> Res<HashMap<String, Status>> {
    if rides.len() > 50 {
        return Err("Too many rides".into());
    }
    store.read(|doc| {
        let profile = active_profile(doc, rider)?;
        let status = |ride: &String| {
            let result = if local_size(store, profile, rider, ride)? == 0 { Status::Failed } else { Status::Ready };
            Some((ride.clone(), result))
        };
        Ok(rides.iter().filter_map(status).collect())
    })?
}

/// A pending record has no bytes yet. Only use lengths for display and preflight,
/// never to skip checksum and PNG validation before sending.
pub(crate) fn local_size(store: &Store, profile: &Value, rider: &str, ride: &str) -> Option<u64> {
    let (paths, _) = Recording::from_history(store, profile, rider, ride).ok()?;
    let (record, png) = paths.load().ok()?;
    match record.state {
        ImageState::Pending { .. } => Some(0),
        ImageState::Publishing { .. } if !png.is_file() => Some(0),
        ImageState::Publishing { length, .. } | ImageState::Saved { length, .. } => {
            let meta = png.symlink_metadata().ok()?;
            (meta.is_file() && meta.len() == length && length <= MAX_PNG_BYTES as u64).then_some(length)
        }
    }
}

pub fn main_window(label: &str) -> Res<()> {
    if label != "main" {
        return Err("Only available in the main window".into());
    }
    Ok(())
}

fn missing(path: &Path) -> bool {
    path.symlink_metadata().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

/// Only locally created ownership records name PNGs. The synced tombstone
/// cannot supply paths. Failed records stay in place for the next run.
pub fn remove_deleted(store: &Store, rider: &str) -> Res<()> {
    let dir = store.checked_activities_dir(rider)?;
    if missing(&dir) {
        return Ok(());
    }
    let mut result = Ok(());
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let name = entry.map_err(|e| e.to_string())?.file_name();
        let Some(ride) = name.to_str().and_then(|s| s.strip_suffix(".image.json")).filter(|s| valid_ride(s)) else { continue };
        let paths = Recording::new(store, rider, ride)?;
        if let Err(e) = remove_owned(&paths) {
            result = Err(e);
        }
    }
    result
}

fn remove_owned(paths: &Recording) -> Res<()> {
    let (record, png) = paths.load()?;
    if let Some(checksum) = record.state.checksum() {
        if !missing(&png) && Sha1::digest(bounded_read(&png, MAX_PNG_BYTES)?)[..] == checksum {
            fs::remove_file(png).map_err(|e| e.to_string())?;
        }
    }
    fs::remove_file(&paths.record).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit;
    use serde_json::json;
    use std::sync::OnceLock;

    const RIDE: &str = "c7171926-5936-4355-862f-4571ef4e6d10";

    #[test]
    fn fit_saves_reserve_orphan_images_and_both_fit_variants() {
        let root = std::env::temp_dir().join(format!("zt-image-{}", Uuid::new_v4()));
        let store = Store::new(&root);
        let id = store.active_id();
        let dir = store.activities_dir(&id);
        fs::create_dir_all(&dir).unwrap();
        let ride: fit::Ride = serde_json::from_value(json!({"name":"Hill","samples":[{"wall":1767225600000_i64}]})).unwrap();
        let orphan = dir.join("2026-01-01-00-00_Hill.png");
        fs::write(&orphan, b"keep").unwrap();
        for n in [2, 3] {
            let fit = crate::save_fit(&store, &ride).unwrap();
            let stem = format!("2026-01-01-00-00_Hill-{n}");
            assert_eq!(PathBuf::from(fit["path"].as_str().unwrap()), dir.join(format!("{stem}.fit")));
            assert!(dir.join(format!("{stem}.garmin.fit")).is_file());
        }
        assert_eq!(fs::read(orphan).unwrap(), b"keep");
        fs::remove_dir_all(root).unwrap();
    }

    fn png() -> &'static [u8] {
        static PNG: OnceLock<Vec<u8>> = OnceLock::new();
        PNG.get_or_init(|| {
            let mut out = vec![];
            let encoder = png::Encoder::new(&mut out, 2160, 2160);
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(&vec![128; 2160 * 2160]).unwrap();
            writer.finish().unwrap();
            out
        })
    }

    fn recording(fit: bool) -> (PathBuf, Store, String) {
        let root = std::env::temp_dir().join(format!("zt-image-{}", Uuid::new_v4()));
        let store = Store::new(&root);
        let id = store.active_id();
        let mut p = store.active_profile();
        let path = fit.then(|| {
            let ride: fit::Ride = serde_json::from_value(json!({"name":"Hill","samples":[{"wall":1767225600000_i64}]})).unwrap();
            crate::save_fit(&store, &ride).unwrap()["path"].clone()
        });
        p["history"] = json!([{"rideId":RIDE, "fitPath":path, "at":"2026-01-01T00:01:00Z"}]);
        store.save_profile(p).unwrap();
        (root, store, id)
    }

    #[test]
    fn native_export_offers_the_local_start_date_and_saves_the_original_after_restart() {
        let (root, store, id) = recording(false);
        let mut p = store.active_profile();
        let row = &mut p["history"][0];
        row["startDate"] = json!("2025-12-31");
        row["startedAt"] = json!("2026-01-01T00:00:00Z");
        row["title"] = json!("../Threshold Steps?");
        store.save_profile(p).unwrap();
        let token = begin(&store, &id, RIDE).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();

        let restarted = Store::new(&root);
        let dst = root.join("copy.png");
        let result = export(&restarted, &id, RIDE, None, |name| {
            assert_eq!(name, "2025-12-31_Threshold-Steps.png");
            Some(dst.clone())
        })
        .unwrap();
        assert_eq!(result, Export::Saved);
        assert_eq!(fs::read(&dst).unwrap(), png());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn native_export_handles_cancel_write_failures_and_racing_copies_without_overwriting() {
        let (root, store, id) = recording(true);
        let mut p = store.active_profile();
        p["history"][0]["startDate"] = json!("2025-12-31");
        p["history"][0]["title"] = json!("../Étapes 練習 🚲 <> ".repeat(100));
        store.save_profile(p).unwrap();
        let token = begin(&store, &id, RIDE).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();

        let cancelled = export(&store, &id, RIDE, None, |name| {
            assert!(name.starts_with("2025-12-31_Étapes-練習"));
            assert!(name.ends_with(".png") && name.len() <= 255);
            assert!(!name.contains(['/', '<', '>']));
            None
        })
        .unwrap();
        assert_eq!(cancelled, Export::Cancelled);
        let dir = root.join("downloads");
        let dst = dir.join("copy.png");
        let write = || export(&store, &id, RIDE, None, |_| Some(dst.clone()));
        assert!(write().is_err());
        fs::create_dir(&dir).unwrap();
        let other_format = dir.join("copy.fit");
        assert_eq!(export(&store, &id, RIDE, None, |_| Some(other_format.clone())).unwrap(), Export::Extension);
        assert!(!other_format.exists());
        let other = dst.clone();
        crate::AFTER_FILE_SYNC.set(Some(Box::new(move || fs::write(other, b"other").unwrap())));
        assert_eq!(write().unwrap(), Export::Exists);
        assert_eq!(fs::read(&dst).unwrap(), b"other");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_file(&dst).unwrap();
        assert_eq!(write().unwrap(), Export::Saved);
        assert_eq!(fs::read(&dst).unwrap(), png());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn native_export_recovers_a_vanished_file_only_from_the_original_open_image() {
        let (root, store, id) = recording(false);
        let token = begin(&store, &id, RIDE).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();
        let dst = root.join("copy.png");
        let vanished = export(&store, &id, RIDE, None, |_| {
            fs::remove_file(store.activities_dir(&id).join(format!("{RIDE}.png"))).unwrap();
            Some(dst.clone())
        })
        .unwrap();
        assert_eq!(vanished, Export::Unavailable);
        assert!(!dst.exists());

        let managed = store.activities_dir(&id);
        let reject = |path: PathBuf| {
            assert!(export(&store, &id, RIDE, Some(png().to_vec()), |_| Some(path.clone())).is_err());
            assert!(!path.exists());
        };
        reject(managed.join(format!("{RIDE}.png")));
        reject(managed.join("copy.png"));
        #[cfg(unix)]
        {
            let alias = root.join("alias");
            std::os::unix::fs::symlink(managed, &alias).unwrap();
            reject(alias.join("copy.png"));
        }

        let retry = |data| export(&store, &id, RIDE, Some(data), |_| Some(dst.clone()));
        let mut other = vec![];
        png::Encoder::new(&mut other, 2160, 2160).write_header().unwrap().write_image_data(&vec![0; 2160 * 2160]).unwrap();
        assert_eq!(retry(other).unwrap(), Export::Unavailable);
        assert!(!dst.exists());
        assert_eq!(retry(png().to_vec()).unwrap(), Export::Saved);
        assert_eq!(fs::read(&dst).unwrap(), png());
        assert!(available(&store, &id, &[RIDE.into()]).unwrap().is_empty());
        fs::remove_file(&dst).unwrap();
        store.create_profile("Someone else").unwrap();
        assert!(retry(png().to_vec()).is_err());
        assert!(!dst.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn original_bytes_reopen_after_restart_with_or_without_fit() {
        for fit in [true, false] {
            let (root, store, id) = recording(fit);
            let before = store.active_profile();
            let token = begin(&store, &id, RIDE).unwrap();
            save(&store, &id, RIDE, &token, png()).unwrap();
            let restarted = Store::new(&root);
            assert_eq!(read(&restarted, &id, RIDE).unwrap(), png());
            if fit {
                assert_eq!(fs::read(store.activities_dir(&id).join("2026-01-01-00-00_Hill.png")).unwrap(), png());
            }
            assert_eq!(restarted.active_profile(), before);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn rejects_damaged_oversize_or_wrong_size_png_and_preserves_a_successful_retry() {
        let (root, store, id) = recording(true);
        let token = begin(&store, &id, RIDE).unwrap();
        let mut tiny = vec![];
        png::Encoder::new(&mut tiny, 1, 1).write_header().unwrap().write_image_data(&[128]).unwrap();
        let mut corrupt = png().to_vec();
        let mid = corrupt.len() / 2;
        corrupt[mid] ^= 0xff;
        for bad in [&b"not a png"[..], &tiny, &corrupt, &png()[..png().len() - 8], &vec![0; 32 * 1024 * 1024 + 1]] {
            assert!(save(&store, &id, RIDE, &token, bad).is_err());
        }
        save(&store, &id, RIDE, &token, png()).unwrap();
        assert!(save(&store, &id, RIDE, &token, png()).is_err());
        let path = store.activities_dir(&id).join("2026-01-01-00-00_Hill.png");
        fs::write(&path, corrupt).unwrap();
        assert!(read(&store, &id, RIDE).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_publication_preserves_a_complete_png_or_allows_retry() {
        for complete in [false, true] {
            let (root, store, id) = recording(false);
            let dir = store.activities_dir(&id);
            let token = begin(&store, &id, RIDE).unwrap();
            // The process stopped after publishing the checksum, before confirming success.
            let record = json!({
                "rider": id, "ride": RIDE, "stem": RIDE,
                "state": {"Publishing": {"token": token, "length": png().len(), "checksum": Sha1::digest(png()).to_vec()}}
            });
            fs::write(dir.join(format!("{RIDE}.image.json")), record.to_string()).unwrap();
            if complete {
                fs::write(dir.join(format!("{RIDE}.png")), png()).unwrap();
            }
            let restarted = Store::new(&root);
            let status = available(&restarted, &id, &[RIDE.into()]).unwrap();
            if complete {
                assert_eq!(status.get(RIDE), Some(&Status::Ready));
                assert!(save(&restarted, &id, RIDE, &token, png()).is_err());
            } else {
                assert_eq!(status.get(RIDE), Some(&Status::Failed));
                assert!(save(&restarted, &id, RIDE, "wrong", png()).is_err());
                save(&restarted, &id, RIDE, &token, png()).unwrap();
            }
            assert_eq!(read(&restarted, &id, RIDE).unwrap(), png());
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn slow_image_write_does_not_block_the_next_profile_save_or_undo_deletion() {
        use std::{sync::mpsc, time::Duration};
        let (root, store, id) = recording(false);
        let token = begin(&store, &id, RIDE).unwrap();
        store.create_profile("Other rider").unwrap();
        let (staging, started) = mpsc::channel();
        let (resume, paused) = mpsc::channel();
        let (progress, finished) = mpsc::channel();
        std::thread::scope(|scope| {
            let (store, id) = (&store, &id);
            let image = scope.spawn(move || {
                crate::AFTER_FILE_SYNC.set(Some(Box::new(move || {
                    staging.send(()).unwrap();
                    paused.recv().unwrap();
                })));
                save(store, id, RIDE, &token, png())
            });
            started.recv_timeout(Duration::from_secs(5)).unwrap();
            scope.spawn(move || {
                store.save_profile(store.active_profile()).unwrap();
                store.delete_profile(id).unwrap();
                progress.send(()).unwrap();
            });
            let saved = finished.recv_timeout(Duration::from_secs(2));
            resume.send(()).unwrap();
            saved.expect("profile commands blocked on image storage");
            assert!(image.join().unwrap().is_err());
        });
        assert!(!store.activities_dir(&id).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_ambiguous_or_untrusted_history() {
        let (root, store, id) = recording(true);
        let mut p = store.active_profile();
        let row = p["history"][0].clone();
        for history in
            [json!([row, row]), json!([{"rideId":RIDE, "fitPath":"../../other.fit"}]), json!([{"rideId":"../escape", "fitPath":null}])]
        {
            p["history"] = history.clone();
            store.save_profile(p.clone()).unwrap();
            assert!(begin(&store, &id, history[0]["rideId"].as_str().unwrap()).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_in_activity_paths_and_local_records() {
        use std::os::unix::fs::symlink;
        let (root, store, id) = recording(true);
        let dir = store.activities_dir(&id);
        let token = begin(&store, &id, RIDE).unwrap();
        let outside = root.join("outside.png");
        fs::write(&outside, png()).unwrap();
        let path = dir.join("2026-01-01-00-00_Hill.png");
        symlink(&outside, &path).unwrap();
        assert!(read(&store, &id, RIDE).is_err());
        assert!(save(&store, &id, RIDE, &token, png()).is_err());
        fs::remove_file(&path).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();
        for path in [dir.join(format!("{RIDE}.image.json")), dir, root.join("activities")] {
            let target = root.join("redirect");
            fs::rename(&path, &target).unwrap();
            symlink(&target, &path).unwrap();
            assert!(read(&store, &id, RIDE).is_err());
            fs::remove_file(&path).unwrap();
            fs::rename(target, path).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn distinguishes_local_failure_from_missing_files_and_rejects_replaced_images() {
        let (root, store, id) = recording(true);
        let path = store.activities_dir(&id).join("2026-01-01-00-00_Hill.png");
        let status = || available(&store, &id, &[RIDE.into(), "invalid".into()]).unwrap().remove(RIDE);
        assert_eq!(status(), None);
        let token = begin(&store, &id, RIDE).unwrap();
        assert_eq!(status(), Some(Status::Failed));
        fs::create_dir(&path).unwrap();
        assert!(save(&store, &id, RIDE, &token, png()).is_err());
        assert_eq!(status(), Some(Status::Failed));
        fs::remove_dir(&path).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();
        assert_eq!(status(), Some(Status::Ready));
        fs::remove_file(&path).unwrap();
        assert_eq!(status(), None);
        assert!(read(&store, &id, RIDE).is_err());
        let mut other = vec![];
        png::Encoder::new(&mut other, 2160, 2160).write_header().unwrap().write_image_data(&vec![0; 2160 * 2160]).unwrap();
        fs::write(&path, other).unwrap();
        assert!(read(&store, &id, RIDE).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_a_main_window_recording_can_finish_after_a_profile_switch() {
        let (root, store, id) = recording(false);
        assert!(main_window("login").is_err());
        main_window("main").unwrap();
        let token = begin(&store, &id, RIDE).unwrap();
        let other = store.create_profile("Other rider").unwrap()["activeProfile"].as_str().unwrap().to_string();
        let mut p = store.active_profile();
        p["history"] = json!([{"rideId":RIDE, "fitPath":null}]);
        store.save_profile(p).unwrap();
        assert!(begin(&store, &id, RIDE).is_err());
        assert!(save(&store, &id, RIDE, "wrong token", png()).is_err());
        assert!(save(&store, &other, RIDE, &token, png()).is_err());
        save(&store, &id, RIDE, &token, png()).unwrap();
        assert!(read(&store, &id, RIDE).is_err());
        assert!(read(&store, &other, RIDE).is_err());
        assert!(available(&store, &other, &[RIDE.into()]).unwrap().is_empty());
        let exported = root.join("copy.png");
        fs::copy(store.activities_dir(&id).join(format!("{RIDE}.png")), &exported).unwrap();
        store.delete_profile(&id).unwrap();
        assert!(save(&store, &id, RIDE, &token, png()).is_err());
        assert!(!store.activities_dir(&id).exists());
        assert_eq!(fs::read(exported).unwrap(), png());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn concurrent_recordings_with_long_unicode_names_keep_distinct_files() {
        let root = std::env::temp_dir().join(format!("zt-image-{}", Uuid::new_v4()));
        let store = Store::new(&root);
        let ride: fit::Ride = serde_json::from_value(json!({"name":"𐐒".repeat(60),"samples":[{"wall":1767225600000_i64}]})).unwrap();
        let save = || crate::save_fit(&store, &ride).unwrap();
        std::thread::scope(|scope| {
            let one = scope.spawn(save);
            let two = scope.spawn(save);
            let (a, b) = (one.join().unwrap(), two.join().unwrap());
            assert_ne!(a["path"], b["path"]);
            assert_ne!(a["garminPath"], b["garminPath"]);
        });
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_fit_syncs_and_remote_deletion_removes_owned_images_only() {
        let (root, store, id) = recording(true);
        let token = begin(&store, &id, RIDE).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();
        let other = Store::new(&root.join("other"));
        let cloud = root.join("cloud");
        fs::create_dir_all(&cloud).unwrap();
        for computer in [&store, &other] {
            computer
                .update(|doc| {
                    doc["sync"] = json!({"dir": cloud});
                    Ok(())
                })
                .unwrap();
        }
        let dir = store.activities_dir(&id);
        let path = dir.join("2026-01-01-00-00_Hill.png");
        let copy = dir.join("other.png");
        fs::copy(&path, &copy).unwrap();
        store
            .update(|doc| {
                doc["profiles"][&id]["updatedAt"] = json!("2026-01-01T01:00:00Z");
                Ok(())
            })
            .unwrap();
        store.create_profile("Second rider").unwrap();
        assert_eq!(crate::sync::run(&store).unwrap()["filesUp"], 2);
        crate::sync::run(&other).unwrap();
        other.switch_profile(&id).unwrap();
        assert!(available(&other, &id, &[RIDE.into()]).unwrap().is_empty());
        assert_eq!(fs::read_dir(other.activities_dir(&id)).unwrap().count(), 2);
        assert!(other.activities_dir(&id).join("2026-01-01-00-00_Hill.fit").is_file());
        // A newer profile edited on Windows returns a different FIT path.
        let remote = cloud.join("zwoTrainer/profiles").join(format!("{id}.json"));
        let mut edited: Value = serde_json::from_slice(&fs::read(&remote).unwrap()).unwrap();
        edited["profile"]["updatedAt"] = json!("2026-01-02T01:00:00Z");
        edited["profile"]["history"][0]["fitPath"] = json!(r"C:\rides\2026-01-01-00-00_Hill.fit");
        fs::write(remote, edited.to_string()).unwrap();
        crate::sync::run(&store).unwrap();
        store.switch_profile(&id).unwrap();
        assert_eq!(store.active_profile()["updatedAt"], "2026-01-02T01:00:00Z");
        assert_eq!(available(&store, &id, &[RIDE.into()]).unwrap()[RIDE], Status::Ready);
        assert_eq!(read(&store, &id, RIDE).unwrap(), png());
        other.delete_profile(&id).unwrap();
        crate::sync::run(&other).unwrap();
        crate::sync::run(&store).unwrap();
        assert!(!path.exists());
        assert!(!dir.join(format!("{RIDE}.image.json")).exists());
        assert!(path.with_extension("fit").exists());
        assert_eq!(fs::read(copy).unwrap(), png());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn synced_deletion_reports_unreadable_images_and_retries_after_restart() {
        let (root, store, id) = recording(false);
        let token = begin(&store, &id, RIDE).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();
        let dir = store.activities_dir(&id);
        let path = dir.join(format!("{RIDE}.png"));
        let record = dir.join(format!("{RIDE}.image.json"));
        let copy = dir.join("other.png");
        fs::rename(&path, &copy).unwrap();
        fs::create_dir(&path).unwrap(); // temporarily unavailable, including for privileged test users
        let cloud = root.join("cloud");
        let remote = cloud.join("zwoTrainer/profiles");
        fs::create_dir_all(&remote).unwrap();
        fs::write(remote.join(format!("{id}.json")), r#"{"updatedAt":"2099-01-01","deleted":true}"#).unwrap();
        store.create_profile("Second rider").unwrap();
        store
            .update(|doc| {
                doc["sync"] = json!({"dir": cloud});
                Ok(())
            })
            .unwrap();
        let result = crate::sync::run(&store).unwrap();
        assert_eq!(result["app"]["profiles"].as_array().unwrap().len(), 1);
        assert_eq!(result["app"]["sync"]["lastError"], "imageCleanupFailed");
        assert!(record.is_file());
        fs::remove_dir(&path).unwrap();
        fs::copy(&copy, &path).unwrap();
        let restarted = Store::new(&root);
        let result = crate::sync::run(&restarted).unwrap();
        assert!(result["app"]["sync"]["lastError"].is_null());
        assert!(!path.exists());
        assert!(!record.exists());
        assert_eq!(fs::read(copy).unwrap(), png());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn fit_failure_chooses_a_free_name_without_claiming_an_orphan() {
        let (root, store, id) = recording(false);
        let dir = store.activities_dir(&id);
        fs::create_dir_all(&dir).unwrap();
        let orphan = dir.join(format!("{RIDE}.png"));
        fs::write(&orphan, b"keep me").unwrap();
        fs::write(dir.join(format!("{RIDE}-2.garmin.fit")), b"other").unwrap();
        let token = begin(&store, &id, RIDE).unwrap();
        save(&store, &id, RIDE, &token, png()).unwrap();
        assert_eq!(fs::read(orphan).unwrap(), b"keep me");
        assert_eq!(fs::read(dir.join(format!("{RIDE}-3.png"))).unwrap(), png());
        assert_eq!(read(&store, &id, RIDE).unwrap(), png());
        fs::remove_dir_all(root).unwrap();
    }
}
