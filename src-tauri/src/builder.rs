//! Only files that round-trip through this writer can be edited in place.
use crate::publish::{publish_new, unsupported};
use crate::{library, zwo};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::fmt::Write as _;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub(crate) const FOLDER: &str = "My Workouts";
pub(crate) const MAX_STEM: usize = 55;
const MARK: &str = "<workout_file>\n  <!-- zwoTrainer:1 ";
const CHANGED: &str = "Workout changed. Save a copy.";
const INVALID: &str = "Check workout blocks and duration.";

#[derive(Deserialize, Serialize)]
pub struct Document {
    name: String,
    blocks: Vec<Block>,
    // No rider information belongs in a shared workout.
    generator: Option<Recipe>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Recipe {
    category: String,
    dur_min: u32,
    intensity: u8,
    cadence: bool,
    seed: u32,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Block {
    repeat: u32,
    steps: Vec<Step>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    #[serde(rename = "type")]
    kind: String,
    duration: u32,
    p0: Option<f64>,
    p1: Option<f64>,
    cadence: Option<u32>,
    cadence_low: Option<u32>,
    cadence_high: Option<u32>,
    texts: Vec<Cue>,
}

#[derive(Deserialize, Serialize)]
struct Cue {
    t: f64,
    msg: String,
}

#[derive(Deserialize, Serialize)]
pub struct Source {
    file: String,
    revision: String,
}

#[derive(Serialize)]
pub struct Editor {
    document: Document,
    source: Source,
}

#[derive(Debug, Serialize)]
pub struct Saved {
    pub file: String,
    pub workout: zwo::Workout,
    #[serde(skip_serializing_if = "Option::is_none")]
    recovery: Option<String>,
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\n', "&#10;")
        .replace('\r', "&#13;")
        .replace('\t', "&#9;")
}

fn encode(doc: &Document) -> Result<String, String> {
    let meta = serde_json::to_string(doc)
        .map_err(|e| e.to_string())?
        .replace("--", "\\u002d\\u002d")
        .replace('<', "\\u003c")
        // serde_json already escapes control characters; U+FFFE and U+FFFF are the only other
        // characters XML 1.0 forbids (in a free-text field such as the recipe's category).
        .replace('\u{fffe}', "\\ufffe")
        .replace('\u{ffff}', "\\uffff");
    if meta.len() > library::MAX_ZWO_BYTES as usize {
        return Err(INVALID.into());
    }
    encode_xml(&doc.name, &doc.blocks, &format!("{MARK}{meta} -->"))
}

fn valid_xml_text(text: &str) -> bool {
    // Rust chars already exclude surrogates.
    text.chars()
        .all(|c| matches!(c, '\t' | '\n' | '\r' | ' '..='\u{fffd}' | '\u{10000}'..))
}

pub(crate) fn encode_xml(name: &str, blocks: &[Block], header: &str) -> Result<String, String> {
    let limit = library::MAX_ZWO_BYTES as usize;
    if !valid_xml_text(name) {
        return Err("Remove unsupported characters from the workout title.".into());
    }
    if name.trim().is_empty() || name.len() > 400 || blocks.is_empty() {
        return Err(INVALID.into());
    }
    let mut xml = format!(
        "{header}\n  <name>{}</name>\n  <sportType>bike</sportType>\n  <workout>\n",
        escape(name)
    );
    let mut total = 0u32;
    for (i, block) in blocks.iter().enumerate() {
        if block.steps.is_empty() || !(1..=zwo::MAX_REPS).contains(&block.repeat) {
            return Err(INVALID.into());
        }
        let mut group = String::new();
        for (j, step) in block.steps.iter().enumerate() {
            if !(1..=zwo::MAX_ELEMENT_SECS).contains(&step.duration) {
                return Err(INVALID.into());
            }
            total = total.saturating_add(step.duration * block.repeat);
            if total > zwo::MAX_WORKOUT_SECS {
                return Err(INVALID.into());
            }
            let tag = match step.kind.as_str() {
                "steady" | "recovery" => "SteadyState",
                "warmup" => "Warmup",
                "ramp" => "Ramp",
                "cooldown" => "Cooldown",
                "freeride" => "FreeRide",
                "maxeffort" => "MaxEffort",
                _ => return Err(INVALID.into()),
            };
            write!(group, "    <{tag} Duration=\"{}\"", step.duration)
                .expect("writing to a String cannot fail");
            match (tag, step.p0, step.p1) {
                ("FreeRide" | "MaxEffort", None, None) => (),
                ("FreeRide" | "MaxEffort", _, _) => return Err(INVALID.into()),
                (_, Some(a), Some(b)) if (0.0..=5.0).contains(&a) && (0.0..=5.0).contains(&b) => {
                    if tag == "SteadyState" {
                        if a != b {
                            return Err(INVALID.into());
                        }
                        write!(group, " Power=\"{a}\"")
                            .expect("writing to a String cannot fail");
                    } else {
                        write!(group, " PowerLow=\"{a}\" PowerHigh=\"{b}\"")
                            .expect("writing to a String cannot fail");
                    }
                }
                _ => return Err(INVALID.into()),
            }
            match (step.cadence_low, step.cadence_high, step.cadence) {
                (Some(l), Some(h), _) if l > 0 && l <= h && h <= 300 => {
                    write!(group, " CadenceLow=\"{l}\" CadenceHigh=\"{h}\"")
                        .expect("writing to a String cannot fail")
                }
                (None, None, Some(c @ 1..=300)) => write!(group, " Cadence=\"{c}\"")
                    .expect("writing to a String cannot fail"),
                (None, None, None) => (),
                _ => return Err(INVALID.into()),
            }
            if step.texts.is_empty() {
                group.push_str("/>\n");
            } else {
                group.push_str(">\n");
                for (k, cue) in step.texts.iter().enumerate() {
                    if !valid_xml_text(&cue.msg) {
                        return Err(format!(
                            "Remove unsupported characters from message {} in block {}, step {}.",
                            k + 1,
                            i + 1,
                            j + 1
                        ));
                    }
                    if !(0.0..step.duration as f64).contains(&cue.t) || cue.msg.trim().is_empty() {
                        return Err(INVALID.into());
                    }
                    writeln!(
                        group,
                        "      <textevent timeoffset=\"{}\" message=\"{}\"/>",
                        cue.t,
                        escape(&cue.msg)
                    )
                    .expect("writing to a String cannot fail");
                }
                writeln!(group, "    </{tag}>").expect("writing to a String cannot fail");
            }
        }
        if group.len() > (limit - xml.len().min(limit)) / block.repeat as usize {
            return Err(INVALID.into());
        }
        for _ in 0..block.repeat {
            xml.push_str(&group);
        }
    }
    xml.push_str("  </workout>\n</workout_file>\n");
    if xml.len() > limit {
        return Err(INVALID.into());
    }
    Ok(xml)
}

fn revision(xml: &str) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(Sha1::digest(xml.as_bytes()))
}

pub fn marked(xml: &str) -> bool {
    xml.starts_with(MARK)
}

/// Use the spelling from the directory entry, only if FOLDER itself resolves there.
pub fn local_folder(root: &Path) -> Option<String> {
    let dir = root.join(FOLDER);
    let meta = dir.symlink_metadata().ok()?;
    let path = dir.canonicalize().ok()?;
    if !meta.is_dir() || path.parent()? != root.canonicalize().ok()? {
        return None;
    }
    #[cfg(unix)]
    {
        // realpath can preserve the requested spelling on case-insensitive mounts.
        use std::os::unix::fs::MetadataExt;
        fs::read_dir(root).ok()?.flatten().find_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            if !name.eq_ignore_ascii_case(FOLDER) {
                return None;
            }
            let m = entry.metadata().ok()?;
            (m.dev() == meta.dev() && m.ino() == meta.ino()).then_some(name)
        })
    }
    #[cfg(not(unix))]
    {
        let name = path.file_name()?.to_str()?;
        name.eq_ignore_ascii_case(FOLDER).then(|| name.to_owned())
    }
}

/// Serializes publication with the recovery sweep, so a sweep never touches the recovery file
/// of an update that is still running.
static WRITER: Mutex<()> = Mutex::new(());

/// A crash during an update can leave the original workout only in a hidden `.{uuid}.recovery`
/// file: it is moved aside before the new file is published. Restore such a file under the name
/// its title gives when that name is free, otherwise keep it (never overwrite or delete the
/// rider's bytes). A file that cannot be read as a workout is kept as well.
/// Returns the paths that now hold the bytes: the restored workout, or the kept recovery file.
pub fn sweep_recovery(dir: &Path) -> Vec<PathBuf> {
    let mut swept = vec![];
    let Ok(_lock) = WRITER.lock() else { return swept };
    let Ok(entries) = fs::read_dir(dir) else { return swept };
    let mut recoveries: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
                n.strip_prefix('.')
                    .and_then(|n| n.strip_suffix(".recovery"))
                    .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
            })
        })
        .collect();
    recoveries.sort();
    for recovery in recoveries {
        let target = library::read_workout(&recovery)
            .ok()
            .and_then(|xml| zwo::parse(&xml).ok())
            .map(|workout| filename(&workout.name))
            .filter(|name| !name.is_empty())
            .map(|name| dir.join(format!("{name}.zwo")));
        let Some(target) = target else {
            swept.push(recovery);
            continue;
        };
        // Another process may create the target between the check and the publication.
        if fs::symlink_metadata(&target).is_ok() || publish_new(&recovery, &target).is_err() {
            swept.push(recovery);
        } else {
            swept.push(target);
        }
    }
    swept
}

fn source_path(root: &Path, file: &str) -> Option<PathBuf> {
    let (folder, leaf) = file.split_once('/')?;
    if leaf.contains(['/', '\\', ':']) || !leaf.ends_with(".zwo") || folder != local_folder(root)? {
        return None;
    }
    let path = library::inside_root(root, file).ok()?;
    path.symlink_metadata().ok()?.is_file().then_some(path)
}

fn decode(xml: &str) -> Option<Document> {
    let meta = xml.strip_prefix(MARK)?.split_once(" -->")?.0;
    let document = serde_json::from_str(meta).ok()?;
    (encode(&document).ok()? == xml).then_some(document)
}

pub fn editor(root: &Path, file: &str, xml: &str) -> Option<Editor> {
    let document = decode(xml)?;
    source_path(root, file)?;
    Some(Editor {
        document,
        source: Source {
            file: file.into(),
            revision: revision(xml),
        },
    })
}

pub(crate) fn filename(name: &str) -> String {
    let mut stem: String = name
        .chars()
        .take(MAX_STEM)
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    stem = stem.trim_matches([' ', '.']).to_owned();
    let base = stem.split('.').next().unwrap_or("").trim().to_uppercase();
    if matches!(base.as_str(), "" | "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|p| {
            base.strip_prefix(p)
                .is_some_and(|s| s.len() == 1 && s.as_bytes()[0].is_ascii_digit())
        })
    {
        stem.insert(0, '_');
    }
    stem
}

pub fn save(root: &Path, doc: &Document, source: Option<Source>) -> Result<Saved, String> {
    save_with(
        root,
        doc,
        source,
        Write::write_all,
        |from, to| fs::hard_link(from, to),
        publish_new,
    )
}

fn publish_error(e: &io::Error) -> String {
    if unsupported(e) {
        "Cannot publish workout safely.".into()
    } else {
        e.to_string()
    }
}

/// Last-resort publication of a new workout: create the final name exclusively (never replacing
/// anything), write and sync it, and remove it again if that fails. Unlike link or rename, a crash
/// mid-write can leave a truncated file; it is new, so nothing of the rider's is lost, and the
/// library scan skips a .zwo that doesn't parse.
fn write_new(to: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut f = fs::File::create_new(to)?;
    let result = f.write_all(bytes).and_then(|_| f.sync_all());
    drop(f);
    if result.is_err() {
        let _ = fs::remove_file(to);
    }
    result
}

fn save_with(
    root: &Path,
    doc: &Document,
    source: Option<Source>,
    write: impl FnOnce(&mut fs::File, &[u8]) -> io::Result<()>,
    link: impl Fn(&Path, &Path) -> io::Result<()>,
    rename: impl Fn(&Path, &Path) -> io::Result<()>,
) -> Result<Saved, String> {
    let xml = encode(doc)?;
    roxmltree::Document::parse(&xml).map_err(|_| INVALID)?;
    let workout = zwo::parse(&xml)?;
    let _lock = WRITER.lock().map_err(|_| "Cannot save workout.")?;
    let dir = library::inside_root(root, FOLDER)?;
    if let Err(e) = fs::create_dir(&dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(e.to_string());
        }
    }
    let folder = local_folder(root).ok_or("Choose a local My Workouts folder without links.")?;
    let dir = root.join(&folder);
    let tmp = dir.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let mut f = fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
    // Unix filesystems without hard links can return EPERM.
    let no_links = |e: &io::Error| unsupported(e) || cfg!(unix) && e.raw_os_error() == Some(1);
    let publish_file = |from: &Path, to: &Path| match link(from, to) {
        Ok(()) => {
            let _ = fs::remove_file(from);
            Ok(())
        }
        Err(e) if no_links(&e) => rename(from, to),
        Err(e) => Err(e),
    };
    let mut kept = None;
    let publish = || -> Result<String, String> {
        write(&mut f, xml.as_bytes())
            .and_then(|_| f.sync_all())
            .map_err(|e| e.to_string())?;
        drop(f);
        if let Some(old) = source {
            let path = source_path(root, &old.file).ok_or(CHANGED)?;
            let current = library::read_workout(&path).map_err(|_| CHANGED)?;
            if revision(&current) != old.revision || decode(&current).is_none() {
                return Err(CHANGED.into());
            }
            // Only replace our own reservation. Otherwise move the original exclusively.
            let recovery = tmp.with_extension("recovery");
            match link(&tmp, &recovery) {
                Ok(()) => fs::rename(&path, &recovery).inspect_err(|_| {
                    let _ = fs::remove_file(&recovery);
                }),
                Err(e) if no_links(&e) => rename(&path, &recovery),
                Err(e) => Err(e),
            }
            .map_err(|e| match e.kind() {
                io::ErrorKind::NotFound => CHANGED.into(),
                _ => publish_error(&e),
            })?;
            // Check what we actually moved. Neither publication nor rollback may replace a newcomer.
            let regular = || recovery.symlink_metadata().is_ok_and(|m| m.is_file());
            let recovery_path = || match recovery.symlink_metadata() {
                Err(e) if e.kind() == io::ErrorKind::NotFound => None,
                _ => Some(recovery.display().to_string()),
            };
            let unchanged =
                || regular() && library::read_workout(&recovery).is_ok_and(|xml| xml == current);
            let result = if unchanged() {
                publish_file(&tmp, &path).map_err(|e| publish_error(&e))
            } else {
                Err(CHANGED.into())
            };
            if let Err(error) = result {
                if !regular() || publish_file(&recovery, &path).is_err() {
                    return Err(match recovery_path() {
                        Some(path) => format!("Original workout kept at {path}"),
                        None => CHANGED.into(),
                    });
                }
                return Err(error);
            }
            // An open handle can still write to the original during publication.
            if !unchanged() || fs::remove_file(&recovery).is_err() {
                kept = recovery_path();
            }
            return Ok(old.file);
        }
        // Publish without replacing a file another process created while we were writing.
        let stem = filename(&doc.name);
        for n in 1.. {
            let leaf = if n == 1 {
                format!("{stem}.zwo")
            } else {
                format!("{stem} ({n}).zwo")
            };
            let to = dir.join(&leaf);
            let published = match publish_file(&tmp, &to) {
                // Neither hard links nor exclusive rename (some exFAT, SMB or cloud mounts): create
                // the new file exclusively under its final name. Only for new files, never updates.
                Err(e) if unsupported(&e) => write_new(&to, xml.as_bytes()).inspect(|_| {
                    let _ = fs::remove_file(&tmp);
                }),
                other => other,
            };
            match published {
                Ok(()) => return Ok(format!("{folder}/{leaf}")),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(publish_error(&e)),
            }
        }
        unreachable!()
    };
    let result = publish();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map(|file| Saved {
        file,
        workout,
        recovery: kept,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn hard_link(from: &Path, to: &Path) -> io::Result<()> {
        fs::hard_link(from, to)
    }

    fn no_links(_: &Path, _: &Path) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    fn save_with_link(
        root: &Path,
        doc: &Document,
        source: Option<Source>,
        link: impl Fn(&Path, &Path) -> io::Result<()>,
    ) -> Result<Saved, String> {
        save_with(root, doc, source, Write::write_all, link, publish_new)
    }

    fn temp_root() -> PathBuf {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        root
    }

    #[test]
    fn update_without_hard_links_keeps_the_path_and_checks_the_revision() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
        let stale = library::load(&root, &file).unwrap().editor.unwrap().source;
        edit.document.name = "Renamed".into();
        let saved = save_with_link(&root, &edit.document, Some(edit.source), no_links).unwrap();
        assert_eq!(saved.file, file);
        let loaded = library::load(&root, &file).unwrap();
        assert_eq!(loaded.workout.name, "Renamed");
        assert_eq!(json!(loaded.workout), json!(saved.workout));
        assert_eq!(loaded.editor.unwrap().source.file, file);
        let bytes = fs::read(root.join(&file)).unwrap();
        assert_eq!(
            save_with_link(&root, &sample(), Some(stale), no_links).unwrap_err(),
            CHANGED
        );
        assert_eq!(fs::read(root.join(&file)).unwrap(), bytes);
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    /// The state a crash during an update leaves behind: the original was moved aside to
    /// `.{uuid}.recovery`, and the new file was never published under the original name.
    fn orphaned_update(root: &Path) -> (PathBuf, PathBuf, Vec<u8>) {
        let path = root.join(save(root, &sample(), None).unwrap().file);
        let bytes = fs::read(&path).unwrap();
        let recovery = root
            .join(FOLDER)
            .join(format!(".{}.recovery", uuid::Uuid::new_v4()));
        fs::rename(&path, &recovery).unwrap();
        (path, recovery, bytes)
    }

    #[test]
    fn scan_restores_an_orphaned_recovery_file() {
        let root = temp_root();
        let (path, recovery, bytes) = orphaned_update(&root);
        let scan = library::Cache::default().scan(&root);
        assert_eq!(scan.plans.iter().map(|p| p.count).sum::<usize>(), 1);
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert!(!recovery.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sweep_restores_an_orphaned_recovery_under_the_workout_title() {
        let root = temp_root();
        let (path, recovery, bytes) = orphaned_update(&root);
        assert_eq!(sweep_recovery(&root.join(FOLDER)), vec![path.clone()]);
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert!(!recovery.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sweep_never_overwrites_an_existing_workout() {
        let root = temp_root();
        let (path, recovery, _) = orphaned_update(&root);
        fs::write(&path, b"Another app").unwrap();
        assert_eq!(sweep_recovery(&root.join(FOLDER)), vec![recovery.clone()]);
        assert_eq!(fs::read(&path).unwrap(), b"Another app");
        assert!(recovery.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sweep_leaves_a_recovery_file_it_cannot_read_as_a_workout() {
        let root = temp_root();
        let dir = root.join(FOLDER);
        fs::create_dir_all(&dir).unwrap();
        let recovery = dir.join(format!(".{}.recovery", uuid::Uuid::new_v4()));
        fs::write(&recovery, b"not a workout").unwrap();
        assert_eq!(sweep_recovery(&dir), vec![recovery.clone()]);
        assert_eq!(fs::read(&recovery).unwrap(), b"not a workout");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn update_offers_a_copy_when_the_source_disappears_during_publication() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let path = root.join(&file);
        let source = library::load(&root, &file).unwrap().editor.unwrap().source;
        let error = save_with_link(&root, &sample(), Some(source), |_, _| {
            fs::remove_file(&path)?;
            Err(io::ErrorKind::Unsupported.into())
        })
        .unwrap_err();
        assert_eq!(error, CHANGED);
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn update_does_not_report_a_recovery_file_removed_during_publication() {
        for succeeds in [true, false] {
            let root = temp_root();
            let file = save(&root, &sample(), None).unwrap().file;
            let path = root.join(&file);
            let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
            edit.document.name = "Revised".into();
            let result = save_with_link(&root, &edit.document, Some(edit.source), |from, to| {
                if to == path {
                    fs::remove_file(from.with_extension("recovery"))?;
                    if !succeeds {
                        return Err(io::ErrorKind::PermissionDenied.into());
                    }
                }
                Err(io::ErrorKind::Unsupported.into())
            });
            if succeeds {
                assert!(result.unwrap().recovery.is_none());
                assert_eq!(library::load(&root, &file).unwrap().workout.name, "Revised");
            } else {
                assert_eq!(result.unwrap_err(), CHANGED);
                assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 0);
            }
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[cfg(windows)]
    #[test]
    fn update_reports_the_original_when_cleanup_is_blocked() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let path = root.join(&file);
        let original = fs::read(&path).unwrap();
        let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
        edit.document.name = "Revised".into();
        let lock = std::cell::OnceCell::new();
        let saved = save_with_link(&root, &edit.document, Some(edit.source), |from, to| {
            if to == path {
                let handle = fs::OpenOptions::new()
                    .read(true)
                    .share_mode(1) // Allow reads but block deletion.
                    .open(from.with_extension("recovery"))?;
                lock.set(handle).unwrap();
            }
            Err(io::ErrorKind::Unsupported.into())
        })
        .unwrap();
        drop(lock);
        assert_eq!(library::load(&root, &file).unwrap().workout.name, "Revised");
        assert_eq!(fs::read(saved.recovery.unwrap()).unwrap(), original);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn update_keeps_changes_written_through_an_open_handle_during_replacement() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let path = root.join(&file);
        let handle = fs::OpenOptions::new().write(true).open(&path).unwrap();
        let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
        edit.document.name = "Revised".into();
        let saved = save_with_link(&root, &edit.document, Some(edit.source), |_, to| {
            if to == path {
                handle.set_len(0)?;
                (&handle).write_all(b"Another app")?;
            }
            Err(io::ErrorKind::Unsupported.into())
        })
        .unwrap();
        drop(handle);
        assert_eq!(library::load(&root, &file).unwrap().workout.name, "Revised");
        let response = json!(saved);
        let recovery = response["recovery"].as_str().expect("recovery path");
        assert_eq!(fs::read(recovery).unwrap(), b"Another app");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn update_without_links_preserves_the_original_on_rename_failures() {
        for (fail, expected) in [
            ("capture", Some("Cannot publish workout safely.")),
            ("publish", Some("Denied")),
            ("rollback", None),
        ] {
            let root = temp_root();
            let file = save(&root, &sample(), None).unwrap().file;
            let path = root.join(&file);
            let original = fs::read(&path).unwrap();
            let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
            edit.document.name = "Revised".into();
            let error = save_with(
                &root,
                &edit.document,
                Some(edit.source),
                Write::write_all,
                no_links,
                |from, to| {
                    if fail == "capture" {
                        return Err(io::ErrorKind::Unsupported.into());
                    }
                    if to == path && (fail == "rollback" || from.extension().unwrap() == "tmp") {
                        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "Denied"));
                    }
                    publish_new(from, to)
                },
            )
            .unwrap_err();
            if let Some(message) = expected {
                assert_eq!(error, message);
                assert_eq!(fs::read(path).unwrap(), original);
            } else {
                let recovery = error.strip_prefix("Original workout kept at ").unwrap();
                assert_eq!(fs::read(recovery).unwrap(), original);
            }
            assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn update_never_overwrites_a_concurrent_creation() {
        for link in [hard_link, no_links] {
            let root = temp_root();
            let file = save(&root, &sample(), None).unwrap().file;
            let path = root.join(&file);
            let original = fs::read(&path).unwrap();
            let source = library::load(&root, &file).unwrap().editor.unwrap().source;
            let error = save_with_link(&root, &sample(), Some(source), |from, to| {
                if to == path && from.extension().unwrap() == "tmp" {
                    fs::File::create_new(to)?.write_all(b"Another app")?;
                }
                link(from, to)
            })
            .unwrap_err();
            assert_eq!(fs::read(&path).unwrap(), b"Another app");
            let dir = root.join(FOLDER);
            let recovery = fs::read_dir(&dir)
                .unwrap()
                .map(|e| e.unwrap().path())
                .find(|p| p != &path)
                .unwrap();
            assert!(error.contains(recovery.to_str().unwrap()));
            assert_eq!(fs::read(recovery).unwrap(), original);
            assert_eq!(fs::read_dir(dir).unwrap().count(), 2);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn update_restores_a_file_changed_just_before_publication() {
        for link in [hard_link, no_links] {
            let root = temp_root();
            let file = save(&root, &sample(), None).unwrap().file;
            let path = root.join(&file);
            let source = library::load(&root, &file).unwrap().editor.unwrap().source;
            let error = save_with_link(&root, &sample(), Some(source), |from, to| {
                if to != path {
                    fs::write(&path, b"Another app")?;
                }
                link(from, to)
            })
            .unwrap_err();
            assert_eq!(error, CHANGED);
            assert_eq!(fs::read(path).unwrap(), b"Another app");
            assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn new_workouts_and_copies_publish_exclusively_without_hard_links() {
        let root = temp_root();
        let saved = save_with_link(&root, &sample(), None, no_links).unwrap();
        let original = fs::read(root.join(&saved.file)).unwrap();
        let competitor = root.join("My Workouts/A -- _B_ & C (2).zwo");
        let copy = save_with_link(&root, &sample(), None, |from, to| {
            if to == competitor {
                fs::File::create_new(to)?.write_all(b"Another app")?;
            }
            no_links(from, to)
        })
        .unwrap();
        assert_eq!(copy.file, "My Workouts/A -- _B_ & C (3).zwo");
        assert_eq!(fs::read(competitor).unwrap(), b"Another app");
        assert_eq!(fs::read(root.join(&saved.file)).unwrap(), original);
        for result in [saved, copy] {
            let loaded = library::load(&root, &result.file).unwrap();
            assert_eq!(json!(loaded.editor.unwrap().document), json!(sample()));
            assert_eq!(json!(loaded.workout), json!(result.workout));
            let step = &loaded.workout.segments[2];
            assert_eq!((step.p0, step.p1), (Some(0.5), Some(0.9)));
            assert_eq!(step.texts[0].msg, "A--B \"<&>");
        }
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 3);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn exclusive_rename_preserves_a_file_created_at_the_vacated_staging_path() {
        let root = temp_root();
        save_with(
            &root,
            &sample(),
            None,
            Write::write_all,
            no_links,
            |from, to| {
                publish_new(from, to)?;
                fs::File::create_new(from)?.write_all(b"Another app")
            },
        )
        .unwrap();
        assert!(fs::read_dir(root.join(FOLDER))
            .unwrap()
            .any(|entry| fs::read(entry.unwrap().path()).unwrap() == b"Another app"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn publication_errors_distinguish_unsupported_from_storage_and_permissions() {
        let root = temp_root();
        let unavailable = "Cannot publish workout safely.";
        let check = |failure: fn() -> io::Error, expected: &str| {
            let result = save_with(&root, &sample(), None, Write::write_all, no_links, |_, _| {
                Err(failure())
            });
            assert_eq!(result.unwrap_err(), expected);
            assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 0);
        };
        // An unsupported filesystem publishes a new workout in place (write_new) ...
        let raw_codes: &[i32] = if cfg!(windows) {
            &[1, 50]
        } else if cfg!(target_os = "macos") {
            &[45]
        } else {
            &[]
        };
        let unsupported = std::iter::once(io::Error::from(io::ErrorKind::Unsupported))
            .chain(raw_codes.iter().map(|&c| io::Error::from_raw_os_error(c)));
        for failure in unsupported {
            let kind = failure.kind();
            let raw = failure.raw_os_error();
            let saved = save_with(&root, &sample(), None, Write::write_all, no_links, |_, _| {
                Err(raw.map_or(kind.into(), io::Error::from_raw_os_error))
            })
            .unwrap();
            let names = fs::read_dir(root.join(FOLDER))
                .unwrap()
                .map(|e| e.unwrap().file_name())
                .collect::<Vec<_>>();
            assert_eq!(names.len(), 1, "no temporary file is left: {names:?}");
            assert_eq!(
                library::load(&root, &saved.file).unwrap().workout.name,
                sample().name
            );
            fs::remove_file(root.join(&saved.file)).unwrap();
        }
        // ... but never replaces a workout in place: updates still refuse.
        let file = save(&root, &sample(), None).unwrap().file;
        let original = fs::read(root.join(&file)).unwrap();
        let edit = library::load(&root, &file).unwrap().editor.unwrap();
        let result = save_with(
            &root,
            &edit.document,
            Some(edit.source),
            Write::write_all,
            no_links,
            no_links,
        );
        assert_eq!(result.unwrap_err(), unavailable);
        assert_eq!(fs::read(root.join(&file)).unwrap(), original);
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);
        fs::remove_file(root.join(&file)).unwrap();
        // publish_new turns renameat2's EINVAL into Unsupported; any other invalid input
        // (a NUL byte in a path) is a real error, not an unsupported filesystem.
        check(
            || io::Error::new(io::ErrorKind::InvalidInput, "Bad path"),
            "Bad path",
        );
        check(
            || io::Error::new(io::ErrorKind::PermissionDenied, "Denied"),
            "Denied",
        );
        check(
            || io::Error::new(io::ErrorKind::StorageFull, "Full"),
            "Full",
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_write_leaves_no_workout_and_can_be_retried() {
        let root = temp_root();
        let error = save_with(
            &root,
            &sample(),
            None,
            |file, bytes| {
                file.write_all(&bytes[..8])?;
                Err(io::ErrorKind::StorageFull.into())
            },
            hard_link,
            publish_new,
        )
        .unwrap_err();
        assert_eq!(
            error,
            io::Error::from(io::ErrorKind::StorageFull).to_string()
        );
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 0);
        let saved = save(&root, &sample(), None).unwrap();
        let loaded = library::load(&root, &saved.file).unwrap();
        assert_eq!(json!(loaded.workout), json!(saved.workout));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_links_preserve_the_original_and_clean_up_staging_files() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let path = root.join(&file);
        let original = fs::read(&path).unwrap();
        for update in [false, true] {
            let source = library::load(&root, &file).unwrap().editor.unwrap().source;
            let error = save_with_link(&root, &sample(), update.then_some(source), |from, to| {
                if update && (to != path || from.extension().unwrap() == "recovery") {
                    return fs::hard_link(from, to);
                }
                Err(io::Error::new(io::ErrorKind::PermissionDenied, "Denied"))
            })
            .unwrap_err();
            assert_eq!(error, "Denied");
            assert_eq!(fs::read(&path).unwrap(), original);
            assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);
        }
        fs::remove_dir_all(root).unwrap();
    }

    fn sample() -> Document {
        serde_json::from_value(json!({"name":"A -- <B> & C", "blocks":[{"repeat":2,"steps":[
            {"type":"warmup","p0":0.5,"p1":0.9,"duration":60,"cadence":90,"texts":[{"t":5,"msg":"A--B \"<&>"}]},
            {"type":"freeride","duration":30,"texts":[]}
        ]}]}))
        .unwrap()
    }

    #[test]
    fn forbidden_title_characters_prevent_publication() {
        let root = temp_root();
        for ch in ['\u{b}', '\0', '\u{1f}', '\u{fffe}', '\u{ffff}'] {
            let mut doc = sample();
            doc.name.push(ch);
            assert_eq!(
                save(&root, &doc, None).unwrap_err(),
                "Remove unsupported characters from the workout title."
            );
            assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn recipe_category_with_xml_forbidden_characters_roundtrips() {
        let root = temp_root();
        let category = "sweet\u{fffe}spot\u{ffff} -- <x> \u{b}";
        let mut doc = sample();
        doc.generator = Some(Recipe {
            category: category.into(),
            dur_min: 60,
            intensity: 3,
            cadence: true,
            seed: 7,
        });
        let expected = json!(doc);
        let file = save(&root, &doc, None).unwrap().file;
        let xml = fs::read_to_string(root.join(&file)).unwrap();
        assert!(roxmltree::Document::parse(&xml).is_ok());
        assert!(!xml.contains(['\u{fffe}', '\u{ffff}']));
        let loaded = library::load(&root, &file).unwrap();
        assert_eq!(json!(loaded.editor.unwrap().document), expected);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn forbidden_message_keeps_original_until_corrected() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let original = fs::read(root.join(&file)).unwrap();
        let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
        edit.document.blocks[0].steps[1].texts.push(Cue {
            t: 12.5,
            msg: "\u{b}Go!".into(),
        });
        assert_eq!(
            save(&root, &edit.document, Some(edit.source)).unwrap_err(),
            "Remove unsupported characters from message 1 in block 1, step 2."
        );
        assert_eq!(fs::read(root.join(&file)).unwrap(), original);
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);

        let text = "Café 🚲\t<&> --\n\"Go!\"\r用力";
        let mut edit = library::load(&root, &file).unwrap().editor.unwrap();
        edit.document.name = text.into();
        edit.document.blocks[0].steps[1].texts.push(Cue {
            t: 12.5,
            msg: text.into(),
        });
        let expected = json!(edit.document);
        save(&root, &edit.document, Some(edit.source)).unwrap();
        let loaded = library::load(&root, &file).unwrap();
        assert_eq!(json!(loaded.editor.unwrap().document), expected);
        assert_eq!(loaded.workout.name, text);
        assert_eq!(loaded.workout.segments[1].texts[0].msg, text);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sawtooth_roundtrips_as_consecutive_ramps_and_one_editor_block() {
        let root = temp_root();
        let doc: Document = serde_json::from_value(json!({
            "name": "Climbs", "blocks": [{"repeat": 3, "steps": [{
                "type": "ramp", "duration": 60, "p0": 1.0, "p1": 1.5, "cadence": 90,
                "texts": [{"t": 10, "msg": "Climb!"}]
            }]}]
        }))
        .unwrap();
        let expected = json!(doc);
        let saved = save(&root, &doc, None).unwrap();
        let xml = fs::read_to_string(root.join(&saved.file)).unwrap();
        assert_eq!(xml.matches("<Ramp ").count(), 3);
        let loaded = library::load(&root, &saved.file).unwrap();
        assert_eq!(json!(loaded.editor.unwrap().document), expected);
        assert_eq!(loaded.workout.duration, 180);
        assert_eq!(loaded.workout.segments.len(), 3);
        for (s, start) in loaded.workout.segments.iter().zip([0, 60, 120]) {
            assert_eq!((s.kind, s.start, s.duration), ("ramp", start, 60));
            assert_eq!((s.p0, s.p1, s.cadence), (Some(1.0), Some(1.5), Some(90)));
            assert_eq!(s.texts[0].t, 10.0);
            assert_eq!(s.texts[0].msg, "Climb!");
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saves_and_reopens_under_the_folder_spelling_reported_by_the_library() {
        for variant in ["my workouts", "MY WORKOUTS"] {
            let root = temp_root();
            fs::create_dir(root.join(variant)).unwrap();
            let shared = root.join(FOLDER).is_dir();
            let destination = if shared { variant } else { FOLDER };
            let mut doc = sample();
            doc.name = "Original".into();
            let file = save(&root, &doc, None).unwrap().file;
            assert_eq!(file, format!("{destination}/Original.zwo"));
            if !shared {
                let other = format!("{variant}/Original.zwo");
                fs::copy(root.join(&file), root.join(&other)).unwrap();
                assert!(library::load(&root, &other).unwrap().editor.is_none());
                let mut source = library::load(&root, &file).unwrap().editor.unwrap().source;
                source.file = other;
                assert_eq!(save(&root, &sample(), Some(source)).unwrap_err(), CHANGED);
            }
            let cache = library::Cache::default();
            let scan = cache.scan(&root);
            assert_eq!(scan.plans.len(), if shared { 1 } else { 2 });
            let built: Vec<_> = scan
                .plans
                .iter()
                .flat_map(|p| &p.workouts)
                .filter(|w| w.built)
                .collect();
            assert_eq!(built.len(), 1);
            assert_eq!(built[0].file, file);
            assert!(!built[0].linked);
            let mut edit = library::load(&root, &built[0].file)
                .unwrap()
                .editor
                .unwrap();
            assert_eq!(edit.source.file, file);
            edit.document.name = "Revised".into();
            assert_eq!(
                save(&root, &edit.document, Some(edit.source)).unwrap().file,
                file
            );
            cache.invalidate(&root.join(&file));
            let scan = cache.scan(&root);
            let folder = scan.plans.iter().find(|p| p.id == destination).unwrap();
            assert_eq!(folder.count, 1);
            assert_eq!(folder.workouts[0].title, "Revised");
            let loaded = library::load(&root, &file).unwrap();
            assert_eq!(loaded.workout.name, "Revised");
            assert_eq!(loaded.editor.unwrap().source.file, file);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn changing_library_root_reclassifies_the_same_workout() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let cache = library::Cache::default();
        let folder = root.join(FOLDER);
        assert!(!cache.scan(&folder).singles[0].built);
        let scan = cache.scan(&root);
        let workout = &scan.plans[0].workouts[0];
        assert_eq!(workout.file, file);
        assert!(workout.built);
        let scan = cache.scan(&folder);
        assert_eq!(scan.singles[0].file, file.split_once('/').unwrap().1);
        assert!(!scan.singles[0].built);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn roundtrip_copy_and_conflict() {
        let root = temp_root();
        let saved = save(&root, &sample(), None).unwrap();
        let file = saved.file;
        assert_ne!(file, save(&root, &sample(), None).unwrap().file);
        let w = library::load(&root, &file).unwrap();
        assert_eq!(json!(saved.workout), json!(w.workout));
        assert_eq!(w.workout.name, "A -- <B> & C");
        assert_eq!(w.workout.segments.len(), 4);
        assert_eq!(w.workout.duration, 180);
        assert_eq!(w.workout.segments[2].p1, Some(0.9));
        assert_eq!(w.workout.segments[2].cadence, Some(90));
        assert_eq!(w.workout.segments[2].texts[0].t, 5.0);
        assert_eq!(w.workout.segments[2].texts[0].msg, "A--B \"<&>");
        let edit = w.editor.unwrap();
        assert_eq!(json!(edit.document), json!(sample()));
        let mut d = edit.document;
        d.name = "Updated".into();
        assert_eq!(save(&root, &d, Some(edit.source)).unwrap().file, file);
        let old = library::load(&root, &file).unwrap().editor.unwrap();
        assert_eq!(old.document.name, "Updated");
        let path = root.join(&file);
        let modified = fs::read_to_string(&path)
            .unwrap()
            .replace("Duration=\"60", "Duration=\"61");
        fs::write(&path, &modified).unwrap();
        assert!(library::load(&root, &file).unwrap().editor.is_none());
        assert_eq!(
            save(&root, &sample(), Some(old.source)).unwrap_err(),
            CHANGED
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), modified);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn colliding_filenames_preserve_the_original_and_full_title() {
        let root = temp_root();
        let dir = root.join(FOLDER);
        fs::create_dir_all(&dir).unwrap();
        let stem = format!("Café_{}", "🚲".repeat(50));
        let original = dir.join(format!("{stem}.zwo"));
        fs::write(&original, b"Another app's file").unwrap();
        let mut doc = sample();
        let title = format!("Café:{} / <fast> & \"slow\"", "🚲".repeat(50));
        doc.name = title.clone();
        let saved = save(&root, &doc, None).unwrap();
        assert_eq!(saved.file, format!("My Workouts/{stem} (2).zwo"));
        assert_eq!(
            library::load(&root, &saved.file).unwrap().workout.name,
            title
        );
        assert_eq!(fs::read(original).unwrap(), b"Another app's file");
        assert_eq!(fs::read_dir(dir).unwrap().count(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn precise_watt_targets_reopen_in_the_editor() {
        let root = temp_root();
        let mut doc = sample();
        doc.blocks[0].steps[0].p0 = Some(5.0 / 265.0);
        let saved = save(&root, &doc, None).unwrap();
        let edit = library::load(&root, &saved.file).unwrap().editor.unwrap();
        assert_eq!(edit.document.blocks[0].steps[0].p0, Some(5.0 / 265.0));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reject_invalid_steps_and_paths() {
        let mut doc = sample();
        doc.blocks[0].steps[0].duration = 5;
        assert!(encode(&doc).is_err());
        doc.blocks[0].steps[0].duration = 86400;
        assert!(encode(&doc).is_err());
        assert!(!filename("../escape:\\bad").contains(['/', '\\', ':']));
        assert_eq!(filename("CON"), "_CON");
    }

    #[test]
    fn only_a_current_builder_file_can_be_replaced() {
        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let mut source = library::load(&root, &file).unwrap().editor.unwrap().source;
        let xml = fs::read_to_string(root.join(&file)).unwrap();
        fs::write(root.join("original.zwo"), &xml).unwrap();
        let nested = r"My Workouts/sub\original.zwo";
        fs::create_dir(root.join(FOLDER).join("sub")).unwrap();
        fs::write(root.join(nested), &xml).unwrap();
        assert!(library::load(&root, nested).unwrap().editor.is_none());
        source.file = "My Workouts/../original.zwo".into();
        assert_eq!(save(&root, &sample(), Some(source)).unwrap_err(), CHANGED);
        let source = library::load(&root, &file).unwrap().editor.unwrap().source;
        let mut changed = sample();
        changed.name = "Another rider".into();
        let updated = encode(&changed).unwrap();
        fs::write(root.join(&file), &updated).unwrap();
        assert_eq!(save(&root, &sample(), Some(source)).unwrap_err(), CHANGED);
        assert_eq!(fs::read_to_string(root.join(file)).unwrap(), updated);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn linked_workout_is_copy_only_even_when_the_bytes_match() {
        #[cfg(unix)]
        use std::os::unix::fs::symlink;
        #[cfg(windows)]
        use std::os::windows::fs::symlink_file as symlink;

        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let source = library::load(&root, &file).unwrap().editor.unwrap().source;
        let original = root.join("original.zwo");
        fs::rename(root.join(&file), &original).unwrap();
        let xml = fs::read(&original).unwrap();
        let link = symlink(&original, root.join(&file));
        #[cfg(windows)]
        if link.as_ref().is_err_and(|e| e.raw_os_error() == Some(1314)) {
            fs::remove_dir_all(root).unwrap();
            return; // Windows without permission to create symlinks.
        }
        link.unwrap();
        let scan = library::Cache::default().scan(&root);
        let workout = &scan.plans[0].workouts[0];
        assert!(workout.built && workout.linked);
        assert!(library::load(&root, &file).unwrap().editor.is_none());
        assert_eq!(save(&root, &sample(), Some(source)).unwrap_err(), CHANGED);
        assert!(root.join(&file).is_symlink());
        assert_eq!(fs::read(original).unwrap(), xml);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn linked_folder_is_read_only() {
        #[cfg(unix)]
        use std::os::unix::fs::symlink;
        #[cfg(windows)]
        use std::os::windows::fs::symlink_dir as symlink;

        let root = temp_root();
        let file = save(&root, &sample(), None).unwrap().file;
        let original = root.join(".original");
        fs::rename(root.join(FOLDER), &original).unwrap();
        let link = symlink(&original, root.join(FOLDER));
        #[cfg(windows)]
        if link.as_ref().is_err_and(|e| e.raw_os_error() == Some(1314)) {
            fs::remove_dir_all(root).unwrap();
            return; // Windows without permission to create symlinks.
        }
        link.unwrap();
        let scan = library::Cache::default().scan(&root);
        let workout = &scan.plans[0].workouts[0];
        assert!(workout.built && workout.linked);
        assert_eq!(workout.title, sample().name);
        assert!(library::load(&root, &file).unwrap().editor.is_none());
        assert!(save(&root, &sample(), None).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
