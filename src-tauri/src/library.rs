//! Workout library: every sub-folder of the ZWO root is a plan; loose files are single workouts.

use crate::{builder, zwo};
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

#[derive(Debug, Clone, Serialize)]
pub struct WorkoutInfo {
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub built: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub linked: bool,
    pub file: String,
    pub week: Option<u32>,
    pub day: Option<u32>,
    pub title: String,
    pub name: String,
    pub duration: u32,
    pub tss: u32,
    /// training intensity 1–5 (Z1 Recovery … Z5 VO2max), see zwo::main_zone
    pub zone: u8,
    /// seconds per zone Z1..Z5
    #[serde(rename = "zoneTime")]
    pub zone_time: [u32; 5],
    /// compact profile for previews: [duration, p0, p1] (p = null → free ride)
    pub profile: Vec<(u32, Option<f64>, Option<f64>)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Plan {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    pub count: usize,
    /// number of distinct weeks — only for real plans (see `kind`)
    pub weeks: Option<usize>,
    pub duration: u32,
    /// "plan" (workouts spread over ≥ 2 weeks) or "collection" (just a set of workouts, e.g.
    /// WhatsOnZwift collections exported as Week01_Day01…Day39). The UI lets riders override it.
    pub kind: &'static str,
    /// Markdown description from `<folder>.md` (or README.md / the only .md in the folder).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Who made the folder, from its `FOLDER_META` file: "ai" for a plan the MCP server's
    /// create_plan wrote. Unset for everything else, including the plan builder's own plans,
    /// whose recipes live in the UI.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<&'static str>,
    pub workouts: Vec<WorkoutInfo>,
}

/// Hidden file in a folder that records who made it, e.g. `{"source":"ai"}`. Hidden, so the
/// scan, the folder watch and most file managers skip it; it travels with the folder.
pub const FOLDER_META: &str = ".zwotrainer.json";

/// The folder's recorded maker, if `FOLDER_META` names a known one. Anything else reads as none.
fn folder_source(dir: &Path) -> Option<&'static str> {
    let text = read_capped(&dir.join(FOLDER_META), 4096)?;
    let meta: serde_json::Value = serde_json::from_str(&text).ok()?;
    (meta["source"] == "ai").then_some("ai")
}

/// Plan vs. collection: a schedule needs at least two different weeks.
pub fn folder_kind(workouts: &[WorkoutInfo]) -> &'static str {
    let weeks: BTreeSet<u32> = workouts.iter().filter_map(|w| w.week).collect();
    if weeks.len() >= 2 {
        "plan"
    } else {
        "collection"
    }
}

/// Pick the folder's description file: `<folder>.md`, else README.md, else the only .md.
fn description_file(folder_name: &str, md_files: &[String]) -> Option<String> {
    let lower = |s: &str| s.to_ascii_lowercase();
    md_files
        .iter()
        .find(|f| lower(f) == lower(&format!("{folder_name}.md")))
        .or_else(|| md_files.iter().find(|f| lower(f) == "readme.md"))
        .or_else(|| (md_files.len() == 1).then(|| &md_files[0]))
        .cloned()
}

/// Bytes read from a description file; the rest of a bigger file is never read.
pub(crate) const MAX_DESCRIPTION: usize = 64 * 1024;

/// Upper bound for a workout file that is read into memory. Real `.zwo` files are a few KB; a
/// multi-GB file in the folder (by accident or not) must not be loaded whole by the scan.
pub const MAX_ZWO_BYTES: u64 = 2 * 1024 * 1024;

/// The whole file as text, refusing anything above `MAX_ZWO_BYTES` before it is read.
pub(crate) fn read_workout(path: &Path) -> Result<String, String> {
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    check_size(len)?;
    read_xml(path, len)
}

fn check_size(len: u64) -> Result<(), String> {
    if len > MAX_ZWO_BYTES {
        return Err(format!("larger than {} MB", MAX_ZWO_BYTES / (1024 * 1024)));
    }
    Ok(())
}

fn read_xml(path: &Path, len: u64) -> Result<String, String> {
    use std::io::Read;
    // The file may grow between directory enumeration and opening it.
    let mut xml = String::with_capacity(len as usize);
    std::fs::File::open(path).and_then(|f| f.take(MAX_ZWO_BYTES + 1).read_to_string(&mut xml)).map_err(|e| e.to_string())?;
    check_size(xml.len() as u64)?;
    Ok(xml)
}

/// The first `max` bytes of a text file, cut back to the last whole UTF-8 character.
fn read_capped(path: &Path, max: usize) -> Option<String> {
    use std::io::Read;
    let mut buf = Vec::new();
    std::fs::File::open(path).ok()?.take(max as u64).read_to_end(&mut buf).ok()?;
    match String::from_utf8(buf) {
        Ok(s) => Some(s),
        Err(e) => {
            let ok = e.utf8_error().valid_up_to();
            let mut b = e.into_bytes();
            b.truncate(ok);
            String::from_utf8(b).ok()
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Library {
    pub root: String,
    pub exists: bool,
    pub plans: Vec<Plan>,
    pub singles: Vec<WorkoutInfo>,
}

#[derive(Serialize)]
pub struct LoadedWorkout {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub editor: Option<builder::Editor>,
    pub file: String,
    pub week: Option<u32>,
    pub day: Option<u32>,
    pub title: String,
    pub workout: zwo::Workout,
}

/// Parsed-file cache keyed by absolute path, invalidated by mtime or a change of library root.
#[derive(Default)]
pub struct Cache(Mutex<HashMap<PathBuf, (SystemTime, WorkoutInfo)>>);

// ---------------------------------------------------------------- helpers

/// Natural ("human") ordering: `Week2` < `Week10`, case-insensitive.
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut ai, mut bi) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(c) = ai.peek().copied().filter(char::is_ascii_digit) {
                    na.push(c);
                    ai.next();
                }
                let mut nb = String::new();
                while let Some(c) = bi.peek().copied().filter(char::is_ascii_digit) {
                    nb.push(c);
                    bi.next();
                }
                let (ta, tb) = (na.trim_start_matches('0'), nb.trim_start_matches('0'));
                let o = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if o != Ordering::Equal {
                    return o;
                }
            }
            (Some(x), Some(y)) => {
                let o = x.to_lowercase().cmp(y.to_lowercase());
                if o != Ordering::Equal {
                    return o;
                }
                ai.next();
                bi.next();
            }
        }
    }
}

const ACRONYMS: &[&str] = &["ftp", "prl", "tt", "gc", "gcn", "vo2", "vo2max", "hiit", "mtb", "ai", "cvr", "xc", "uci"];

pub fn pretty_folder(name: &str) -> String {
    name.split(['-', '_'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let lw = w.to_lowercase();
            if ACRONYMS.contains(&lw.as_str()) {
                lw.to_uppercase()
            } else if lw.ends_with("wk") && lw[..lw.len() - 2].chars().all(|c| c.is_ascii_digit()) && lw.len() > 2 {
                lw
            } else if lw == "plus" {
                "+".into()
            } else {
                let mut c = lw.chars();
                c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
        .replace(" +", "+")
}

/// `Week01_Day02_Some_Title.zwo` → (Some(1), Some(2), "Some Title")
pub fn parse_file_name(file: &str) -> (Option<u32>, Option<u32>, String) {
    let base = Path::new(file).file_stem().and_then(|s| s.to_str()).unwrap_or(file);
    let clean = |s: &str| s.replace('_', " ").trim().to_string();
    match split_schedule(base) {
        Some((week, day, title)) => (week, day, clean(title)),
        None => (None, None, clean(base)),
    }
}

/// The week, day and unchanged title of a file name without its extension, if it has a schedule.
pub(crate) fn split_schedule(base: &str) -> Option<(Option<u32>, Option<u32>, &str)> {
    let lower = base.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("week") {
        let rest = rest.trim_start();
        let wd: String = rest.chars().take_while(char::is_ascii_digit).collect();
        let after = rest[wd.len()..].trim_start_matches(['_', ' ', '-']);
        if !wd.is_empty() {
            if let Some(r2) = after.strip_prefix("day") {
                let r2 = r2.trim_start();
                let dd: String = r2.chars().take_while(char::is_ascii_digit).collect();
                if !dd.is_empty() {
                    // map back to original-case title via byte offset
                    let consumed = base.len() - r2[dd.len()..].len();
                    let title = base[consumed..].trim_start_matches(['_', ' ', '-']);
                    return Some((wd.parse().ok(), dd.parse().ok(), title));
                }
            }
        }
    }
    None
}

/// Resolve a library-relative path, refusing anything that escapes the root.
pub fn inside_root(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("invalid path".into());
    }
    Ok(root.join(p))
}

pub(crate) fn rel_string(p: &Path) -> String {
    p.components().filter_map(|c| c.as_os_str().to_str()).collect::<Vec<_>>().join("/")
}

// ---------------------------------------------------------------- scanning

/// What one walk over the workouts folder collects.
struct Walk<'a> {
    plans: Vec<Plan>,
    singles: Vec<WorkoutInfo>,
    /// Folders already walked (resolved), so a symlink back up the tree can't loop.
    seen: HashSet<PathBuf>,
    on_workout: &'a mut dyn FnMut(),
}

impl Cache {
    pub fn invalidate(&self, path: &Path) {
        self.0.lock().expect("cache lock is never poisoned").remove(path);
    }

    fn info(&self, abs: &Path, rel: &str, meta: &std::fs::Metadata, custom: bool) -> Result<WorkoutInfo, String> {
        check_size(meta.len())?;
        let mtime = meta.modified().map_err(|e| e.to_string())?;
        if let Some((t, info)) = self.0.lock().expect("cache lock is never poisoned").get(abs) {
            if *t == mtime && info.file == rel {
                return Ok(info.clone());
            }
        }
        let xml = read_xml(abs, meta.len())?;
        let w = zwo::parse(&xml)?;
        let (week, day, title) = parse_file_name(rel);
        let r3 = |v: Option<f64>| v.map(|x| (x * 1000.0).round() / 1000.0);
        let built = custom && builder::marked(&xml);
        let (week, day, title) = if built { (None, None, w.name.clone()) } else { (week, day, title) };
        let info = WorkoutInfo {
            built,
            linked: false,
            file: rel.to_string(),
            week,
            day,
            name: if w.name.is_empty() { title.clone() } else { w.name.clone() },
            title,
            duration: w.duration,
            tss: zwo::estimate_tss(&w.segments),
            zone: zwo::classify(&w.segments),
            zone_time: zwo::zone_seconds(&w.segments),
            profile: w.segments.iter().map(|s| (s.duration, r3(s.p0), r3(s.p1))).collect(),
        };
        self.0.lock().expect("cache lock is never poisoned").insert(abs.to_path_buf(), (mtime, info.clone()));
        Ok(info)
    }

    #[cfg(test)]
    pub fn scan(&self, root: &Path) -> Library {
        self.scan_reporting(root, &mut || {})
    }

    /// `scan` that calls `on_workout` for every workout file it has read, for the start screen.
    pub fn scan_reporting(&self, root: &Path, on_workout: &mut dyn FnMut()) -> Library {
        // An update that crashed can leave the original workout only as a hidden recovery file.
        if let Some(folder) = builder::local_folder(root) {
            for path in builder::sweep_recovery(&root.join(folder)) {
                if path.extension().and_then(|e| e.to_str()) == Some("recovery") {
                    eprintln!("recovery kept: {}", path.display());
                }
            }
        }
        self.walk_root(root, on_workout)
    }

    /// `scan` without restoring recovery files: another process may need them for a save in progress.
    pub fn read(&self, root: &Path) -> Library {
        self.walk_root(root, &mut || {})
    }

    fn walk_root(&self, root: &Path, on_workout: &mut dyn FnMut()) -> Library {
        let mut found = Walk { plans: vec![], singles: vec![], seen: HashSet::new(), on_workout };
        self.walk(root, Path::new(""), false, &mut found);
        let Walk { mut plans, singles, .. } = found;
        plans.sort_by(|a: &Plan, b| natural_cmp(&a.id, &b.id));
        Library { root: root.display().to_string(), exists: root.is_dir(), plans, singles }
    }

    fn walk(&self, abs: &Path, rel: &Path, custom: bool, found: &mut Walk) {
        if !found.seen.insert(abs.canonicalize().unwrap_or_else(|_| abs.to_path_buf())) {
            return;
        }
        let Ok(rd) = std::fs::read_dir(abs) else { return };
        let mut files = vec![];
        let mut md_files = vec![];
        let mut dirs = vec![];
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            // Windows provides metadata with directory entries. Follow symlinks explicitly.
            let Ok(ft) = e.file_type() else { continue };
            let linked = ft.is_symlink();
            let target = if linked {
                let Ok(meta) = std::fs::metadata(e.path()) else { continue };
                Some(meta)
            } else {
                None
            };
            let ft = target.as_ref().map_or(ft, std::fs::Metadata::file_type);
            if ft.is_dir() {
                dirs.push(name);
            } else if ft.is_file() && name.to_ascii_lowercase().ends_with(".zwo") {
                let Ok(meta) = target.map_or_else(|| e.metadata(), Ok) else { continue };
                files.push((name, meta, linked));
            } else if ft.is_file() && name.to_ascii_lowercase().ends_with(".md") {
                md_files.push(name);
            }
        }
        files.sort_by(|a, b| natural_cmp(&a.0, &b.0));
        dirs.sort_by(|a, b| natural_cmp(a, b));

        let rel_s = rel_string(rel);
        let linked_folder = custom && abs.parent().and_then(builder::local_folder).as_deref() != Some(&rel_s);
        let mut workouts = vec![];
        for (f, meta, linked) in &files {
            let r = rel_string(&rel.join(f));
            match self.info(&abs.join(f), &r, meta, custom) {
                Ok(mut i) => {
                    i.linked = linked_folder || *linked;
                    workouts.push(i);
                }
                Err(e) => eprintln!("skip {r}: {e}"),
            }
            (found.on_workout)();
        }
        let at_root = rel_s.is_empty();
        if at_root {
            found.singles.extend(workouts);
        } else if !workouts.is_empty() {
            let weeks: BTreeSet<u32> = workouts.iter().filter_map(|w| w.week).collect();
            let parent = rel.parent().map(rel_string).filter(|p| !p.is_empty());
            let folder_name = rel.file_name().and_then(|s| s.to_str()).unwrap_or(&rel_s).to_string();
            let kind = folder_kind(&workouts);
            let description = description_file(&folder_name, &md_files)
                .and_then(|f| read_capped(&abs.join(f), MAX_DESCRIPTION))
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty());
            found.plans.push(Plan {
                name: pretty_folder(&folder_name),
                id: rel_s,
                parent,
                count: workouts.len(),
                weeks: if kind == "plan" { Some(weeks.len()) } else { None },
                duration: workouts.iter().map(|w| w.duration).sum(),
                kind,
                description,
                source: folder_source(abs),
                workouts,
            });
        }
        // Scans follow links. Prefer the exact entry when multiple spellings coexist.
        let exact = at_root && dirs.iter().any(|d| d == builder::FOLDER);
        for d in dirs {
            let custom = at_root
                && (d == builder::FOLDER || (!exact && d.eq_ignore_ascii_case(builder::FOLDER) && abs.join(builder::FOLDER).is_dir()));
            self.walk(&abs.join(&d), &rel.join(&d), custom, found);
        }
    }
}

pub fn load(root: &Path, rel: &str) -> Result<LoadedWorkout, String> {
    if !rel.to_ascii_lowercase().ends_with(".zwo") {
        return Err("not a .zwo file".into());
    }
    let abs = inside_root(root, rel)?;
    let xml = read_workout(&abs).map_err(|e| format!("{rel}: {e}"))?;
    let (week, day, title) = parse_file_name(rel);
    Ok(LoadedWorkout { editor: builder::editor(root, rel, &xml), file: rel.to_string(), week, day, title, workout: zwo::parse(&xml)? })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wi(week: Option<u32>) -> WorkoutInfo {
        WorkoutInfo {
            built: false,
            linked: false,
            file: String::new(),
            week,
            day: Some(1),
            title: String::new(),
            name: String::new(),
            duration: 60,
            tss: 1,
            zone: 2,
            zone_time: [0; 5],
            profile: vec![],
        }
    }

    /// Screenshot fixture (scripts/shots/fixture/make.mjs): scan FIXTURE_DIR with the real code and
    /// write library.json + workouts.json (file → load()) to FIXTURE_OUT. Ignored; run only by that script.
    #[test]
    #[ignore]
    fn dump_fixture() {
        let (Ok(dir), Ok(out)) = (std::env::var("FIXTURE_DIR"), std::env::var("FIXTURE_OUT")) else { return };
        let root = Path::new(&dir);
        let lib = Cache::default().scan(root);
        let files = lib.plans.iter().flat_map(|p| p.workouts.iter()).chain(lib.singles.iter()).map(|w| w.file.clone());
        let loaded: serde_json::Map<String, serde_json::Value> =
            files.map(|f| (f.clone(), serde_json::to_value(load(root, &f).unwrap()).unwrap())).collect();
        let out = Path::new(&out);
        std::fs::write(out.join("library.json"), serde_json::to_string(&lib).unwrap()).unwrap();
        std::fs::write(out.join("workouts.json"), serde_json::to_string(&loaded).unwrap()).unwrap();
    }

    #[test]
    fn huge_workout_files_are_not_read() {
        let dir = std::env::temp_dir().join(format!("zt-huge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let big = dir.join("big.zwo");
        // a valid workout, padded past the cap: never read, so never parsed
        let xml = r#"<workout_file><name>W</name><workout><SteadyState Duration="600" Power="0.6"/></workout></workout_file>"#;
        std::fs::write(&big, xml).unwrap();
        let mtime = big.metadata().unwrap().modified().unwrap();
        let cache = Cache::default();
        assert_eq!(cache.scan(&dir).singles.len(), 1);
        std::fs::write(&big, format!("{xml}{}", " ".repeat(MAX_ZWO_BYTES as usize))).unwrap();
        std::fs::File::options().write(true).open(&big).unwrap().set_modified(mtime).unwrap();
        assert!(load(&dir, "big.zwo").is_err(), "load refuses it");
        assert!(cache.scan(&dir).singles.is_empty(), "scan skips oversized files even with a cached mtime");
        // a normal file next to it still loads
        std::fs::write(dir.join("ok.zwo"), xml).unwrap();
        assert!(load(&dir, "ok.zwo").is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn plan_or_collection() {
        assert_eq!(folder_kind(&[wi(Some(1)), wi(Some(2))]), "plan");
        assert_eq!(folder_kind(&[wi(Some(1)), wi(Some(1)), wi(Some(1))]), "collection");
        assert_eq!(folder_kind(&[wi(None), wi(None)]), "collection");
    }

    #[test]
    fn descriptions_are_capped_in_bytes() {
        let dir = std::env::temp_dir().join(format!("zt-desc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("big.md");
        // 3-byte characters, so the cap falls inside one
        std::fs::write(&f, "€".repeat(30_000)).unwrap();
        let t = read_capped(&f, MAX_DESCRIPTION).unwrap();
        assert!(t.len() <= MAX_DESCRIPTION && t.len() > MAX_DESCRIPTION - 3, "{}", t.len());
        assert!(t.chars().all(|c| c == '€'), "no broken character at the cut");
        std::fs::write(&f, "short").unwrap();
        assert_eq!(read_capped(&f, MAX_DESCRIPTION).unwrap(), "short");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_plans_are_scanned_once() {
        let base = std::env::temp_dir().join(format!("zt-links-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (root, elsewhere) = (base.join("lib"), base.join("elsewhere"));
        std::fs::create_dir_all(elsewhere.join("Base Plan")).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        let zwo = r#"<workout_file><name>W</name><workout><SteadyState Duration="600" Power="0.6"/></workout></workout_file>"#;
        std::fs::write(elsewhere.join("Base Plan/Week01_Day01.zwo"), zwo).unwrap();
        std::fs::write(elsewhere.join("single.zwo"), zwo).unwrap();
        std::os::unix::fs::symlink(elsewhere.join("Base Plan"), root.join("Base Plan")).unwrap();
        std::os::unix::fs::symlink(elsewhere.join("single.zwo"), root.join("single.zwo")).unwrap();
        // a link back up the tree must not loop
        std::os::unix::fs::symlink(&root, elsewhere.join("Base Plan/loop")).unwrap();
        let lib = Cache::default().scan(&root);
        assert_eq!(lib.plans.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), vec!["Base Plan"]);
        assert_eq!(lib.singles.len(), 1, "linked file");
        assert!(load(&root, "Base Plan/Week01_Day01.zwo").is_ok(), "loads through the link");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn folder_source_reads_only_a_known_maker() {
        let dir = std::env::temp_dir().join(format!("zt-source-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(folder_source(&dir), None, "no file");
        for (text, want) in [(r#"{"source":"ai"}"#, Some("ai")), (r#"{"source":"me"}"#, None), ("{broken", None), ("[]", None)] {
            std::fs::write(dir.join(FOLDER_META), text).unwrap();
            assert_eq!(folder_source(&dir), want, "{text}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_reports_each_workout_it_reads() {
        let dir = std::env::temp_dir().join(format!("zt-progress-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Plan")).unwrap();
        let zwo = r#"<workout_file><name>W</name><workout><SteadyState Duration="600" Power="0.6"/></workout></workout_file>"#;
        for f in ["a.zwo", "Plan/b.zwo", "Plan/c.zwo"] {
            std::fs::write(dir.join(f), zwo).unwrap();
        }
        let mut seen = 0;
        let lib = Cache::default().scan_reporting(&dir, &mut || seen += 1);
        assert_eq!((seen, lib.singles.len(), lib.plans[0].count), (3, 1, 2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn description_pick() {
        let md = |v: &[&str]| v.iter().map(std::string::ToString::to_string).collect::<Vec<_>>();
        assert_eq!(description_file("rec", &md(&["notes.md", "Rec.md"])).as_deref(), Some("Rec.md"));
        assert_eq!(description_file("rec", &md(&["README.md", "x.md"])).as_deref(), Some("README.md"));
        assert_eq!(description_file("rec", &md(&["only.md"])).as_deref(), Some("only.md"));
        assert_eq!(description_file("rec", &md(&["a.md", "b.md"])), None);
    }

    #[test]
    fn natural_sort() {
        let mut v = vec!["Week10_Day01", "Week2_Day01", "week01_Day02", "Week01_Day01"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(v, vec!["Week01_Day01", "week01_Day02", "Week2_Day01", "Week10_Day01"]);
    }

    #[test]
    fn file_names() {
        assert_eq!(parse_file_name("p/Week01_Day03_Tempo_into_Sprints.zwo"), (Some(1), Some(3), "Tempo into Sprints".into()));
        assert_eq!(parse_file_name("Week12_Day01_FTP_Test_[Standard].zwo"), (Some(12), Some(1), "FTP Test [Standard]".into()));
        assert_eq!(parse_file_name("Recovery_Spin.zwo"), (None, None, "Recovery Spin".into()));
    }

    #[test]
    fn folders() {
        assert_eq!(pretty_folder("4wk-ftp-booster"), "4wk FTP Booster");
        assert_eq!(pretty_folder("90plus-minutes-to-burn"), "90plus Minutes To Burn");
        assert_eq!(pretty_folder("gcn-zero-to-hero-plan"), "GCN Zero To Hero Plan");
    }

    #[test]
    fn rejects_escape() {
        assert!(inside_root(Path::new("/x"), "../etc/passwd.zwo").is_err());
        assert!(inside_root(Path::new("/x"), "/etc/passwd.zwo").is_err());
        assert!(inside_root(Path::new("/x"), "a/b.zwo").is_ok());
    }
}
