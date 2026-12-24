//! Changing an existing plan, for edit_plan (mcp/tools.rs, issue #89) and rebalance.rs. `plan` turns the requested changes into a checked
//! schedule without touching a file; `apply` carries it out completely or not at all.
//!
//! File names hold the schedule and are the key for a rider's progress, history, favorites and
//! queue, so a workout any of those point to is locked.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::{
    library,
    publish::{publish_new, write_new},
    zwo,
};

/// Last week a workout can be moved to, like create_plan. A longer imported plan keeps its length.
pub const MAX_WEEK: u32 = 16;

// Rebalancing only moves workouts.
#[cfg_attr(not(any(test, feature = "mcp")), allow(dead_code))]
pub enum Change {
    Move { file: String, week: u32, day: u32 },
    Replace { file: String, xml: String, workout: zwo::Workout },
    Add { week: u32, day: u32, xml: String, workout: zwo::Workout },
    Remove { file: String },
}

/// Where a published file comes from.
#[derive(Debug)]
enum Source {
    /// An original under its old name.
    Original(String),
    Xml(String),
}

/// A checked edit, ready to apply. File names are relative to the plan folder.
#[derive(Debug)]
pub struct Edit {
    plan: String,
    /// Originals that get a new name.
    moved: Vec<String>,
    /// Originals that go to the Trash.
    dropped: Vec<String>,
    publish: Vec<(Source, String)>,
    pub changed: Vec<Value>,
    pub schedule: Vec<Value>,
}

impl Edit {
    /// The originals this edit touches and the names it gives, as library-relative paths. None may
    /// have data of a rider.
    pub fn files(&self) -> impl Iterator<Item = String> + '_ {
        self.moved.iter().chain(&self.dropped).chain(self.publish.iter().map(|(_, name)| name)).map(|f| format!("{}/{f}", self.plan))
    }

    /// Fails if a rider's data points to one of `files` by now.
    pub fn still_free(&self, profiles: &[Value]) -> Result<(), String> {
        let locked = locked(profiles);
        match self.files().find(|f| locked.contains(f)) {
            Some(f) => Err(format!("{f} was just completed, skipped, ridden, favorited or queued.")),
            None => Ok(()),
        }
    }
}

/// Workouts a rider's data points to by file name: progress, rides, favorites and the queue.
pub fn locked(profiles: &[Value]) -> HashSet<String> {
    let mut out = HashSet::new();
    for p in profiles {
        for plan in p["plans"].as_object().into_iter().flat_map(|m| m.values()) {
            out.extend(plan["entries"].as_object().into_iter().flat_map(|m| m.keys().cloned()));
        }
        let rides = p["history"].as_array().into_iter().flatten().map(|h| &h["file"]);
        let favorites = p["favorites"].as_array().into_iter().flatten();
        out.extend(rides.chain(favorites).chain([&p["nextWorkout"]["file"]]).filter_map(|f| f.as_str().map(str::to_string)));
    }
    out
}

/// One workout of the edited plan.
struct Slot {
    name: String,
    week: Option<u32>,
    day: Option<u32>,
    title: String,
    duration: u32,
    tss: u32,
    /// Moved or added here, so it needs a day of its own.
    placed: bool,
}

pub fn file_name(week: u32, day: u32, title: &str) -> String {
    format!("Week{week:02}_Day{day:02}_{title}.zwo")
}

/// File title for a new workout, as in create_plan.
pub fn file_title(name: &str) -> String {
    let title = crate::builder::filename(name);
    if title.trim_matches('_').is_empty() {
        "Workout".into()
    } else {
        title
    }
}

/// Weeks without a workout between the first and the last. An imported file name can hold any
/// number, so weeks beyond the longest sensible plan don't count.
fn gaps(slots: &[Slot]) -> BTreeSet<u32> {
    let weeks: BTreeSet<u32> = slots.iter().filter_map(|s| s.week).filter(|w| *w <= 1000).collect();
    match (weeks.first(), weeks.last()) {
        (Some(a), Some(b)) => (*a..=*b).filter(|w| !weeks.contains(w)).collect(),
        _ => BTreeSet::new(),
    }
}

/// Check `changes` against the plan and work out its new schedule. Touches no files.
pub fn plan(plan: &library::Plan, changes: &[Change], locked: &HashSet<String>) -> Result<Edit, String> {
    if changes.is_empty() {
        return Err("Pass at least one change".into());
    }
    let prefix = format!("{}/", plan.id);
    let mut slots: Vec<Slot> = plan
        .workouts
        .iter()
        .map(|w| Slot {
            name: w.file.strip_prefix(&prefix).unwrap_or(&w.file).to_string(),
            week: w.week,
            day: w.day,
            title: w.title.clone(),
            duration: w.duration,
            tss: w.tss,
            placed: false,
        })
        .collect();
    let gaps_before = gaps(&slots);
    let max_week = slots.iter().filter_map(|s| s.week).max().unwrap_or(0).max(MAX_WEEK);
    let check_day = |week: u32, day: u32| {
        if week > max_week || !(1..=7).contains(&day) {
            return Err(format!("Week {week} day {day}: week must be 0 to {max_week} and day 1 to 7"));
        }
        Ok(())
    };

    let mut edit = Edit { plan: plan.id.clone(), moved: vec![], dropped: vec![], publish: vec![], changed: vec![], schedule: vec![] };
    let mut used = HashSet::new();
    for change in changes {
        // The workout a change names: in this plan, changed once, free of any rider's data.
        let mut take = |file: &String| -> Result<Slot, String> {
            if !used.insert(file.clone()) {
                return Err(format!("{file} has two changes. Combine them into one."));
            }
            let info = plan.workouts.iter().find(|w| &w.file == file);
            let info = info.ok_or_else(|| format!("{file} is not in the plan {}. Use a `file` from list_workouts.", plan.id))?;
            if locked.contains(file) {
                return Err(format!("{file} can't be changed: a rider has completed, skipped, ridden, favorited or queued it."));
            }
            if info.linked {
                return Err(format!("{file} is a link to another file and can't be changed."));
            }
            let name = file.strip_prefix(&prefix).unwrap_or(file);
            let i = slots.iter().position(|s| s.name == name && !s.placed).expect("every workout has a slot");
            Ok(slots.remove(i))
        };
        let (action, from, slot) = match change {
            Change::Remove { file } => {
                edit.dropped.push(take(file)?.name);
                ("remove", Some(file), None)
            }
            Change::Move { file, week, day } => {
                check_day(*week, *day)?;
                let old = take(file)?;
                if (old.week, old.day) == (Some(*week), Some(*day)) {
                    return Err(format!("{file} is already on week {week} day {day}."));
                }
                let stem = Path::new(&old.name).file_stem().and_then(|s| s.to_str()).unwrap_or(&old.name);
                let title = library::split_schedule(stem).map_or(stem, |(_, _, title)| title);
                let name = file_name(*week, *day, if title.is_empty() { "Workout" } else { title });
                edit.publish.push((Source::Original(old.name.clone()), name.clone()));
                edit.moved.push(old.name.clone());
                (
                    "move",
                    Some(file),
                    Some(Slot { title: library::parse_file_name(&name).2, name, week: Some(*week), day: Some(*day), placed: true, ..old }),
                )
            }
            Change::Replace { file, xml, workout } => {
                let old = take(file)?;
                let title = file_title(&workout.name);
                let name = match (old.week, old.day) {
                    (Some(week), Some(day)) => file_name(week, day, &title),
                    _ => format!("{title}.zwo"),
                };
                edit.dropped.push(old.name);
                edit.publish.push((Source::Xml(xml.clone()), name.clone()));
                ("replace", Some(file), Some(new_slot(name, old.week, old.day, workout, false)))
            }
            Change::Add { week, day, xml, workout } => {
                check_day(*week, *day)?;
                let name = file_name(*week, *day, &file_title(&workout.name));
                edit.publish.push((Source::Xml(xml.clone()), name.clone()));
                ("add", None, Some(new_slot(name, Some(*week), Some(*day), workout, true)))
            }
        };
        edit.changed.push(json!({ "action": action, "from": from, "to": slot.as_ref().map(|s| format!("{prefix}{}", s.name)) }));
        if let Some(s) = &slot {
            // Progress and rides can outlive a deleted file; its name would hand them on.
            if locked.contains(&format!("{prefix}{}", s.name)) {
                return Err(format!("{} already has progress or a ride from an earlier workout. Use another day or name.", s.name));
            }
            if library::parse_file_name(&s.name).0 != s.week {
                return Err(format!("{} would change the week. Give the workout another name.", s.name));
            }
        }
        slots.extend(slot);
    }

    // Imported plans may put a whole week on day 1, so only a workout placed now needs its own day.
    let mut days: BTreeMap<(u32, u32), (usize, bool)> = BTreeMap::new();
    for s in &slots {
        if let (Some(w), Some(d)) = (s.week, s.day) {
            let e = days.entry((w, d)).or_default();
            *e = (e.0 + 1, e.1 || s.placed);
        }
    }
    if let Some(((w, d), _)) = days.iter().find(|(_, (n, placed))| *n > 1 && *placed) {
        return Err(format!("Week {w} day {d} would have two workouts. Give each moved or added workout a free day."));
    }
    let mut names = HashSet::new();
    if let Some(s) = slots.iter().find(|s| !names.insert(s.name.to_lowercase())) {
        return Err(format!("Two workouts would be named {}. Give one another day or name.", s.name));
    }
    if slots.iter().filter_map(|s| s.week).collect::<BTreeSet<_>>().len() < 2 {
        return Err("A plan needs workouts in at least two weeks.".into());
    }
    if let Some(w) = gaps(&slots).difference(&gaps_before).next() {
        return Err(format!("Week {w} would be empty. Keep at least one workout in every week."));
    }

    slots.sort_by(|a, b| library::natural_cmp(&a.name, &b.name));
    edit.schedule = schedule(&prefix, &slots, locked);
    Ok(edit)
}

fn new_slot(name: String, week: Option<u32>, day: Option<u32>, workout: &zwo::Workout, placed: bool) -> Slot {
    let title = library::parse_file_name(&name).2;
    Slot { name, week, day, title, duration: workout.duration, tss: zwo::estimate_tss(&workout.segments), placed }
}

/// The plan week by week; workouts without a week come first as `null`.
fn schedule(prefix: &str, slots: &[Slot], locked: &HashSet<String>) -> Vec<Value> {
    let mut weeks: BTreeMap<Option<u32>, Vec<&Slot>> = BTreeMap::new();
    for s in slots {
        weeks.entry(s.week).or_default().push(s);
    }
    weeks
        .into_iter()
        .map(|(week, slots)| {
            let workouts: Vec<Value> = slots
                .iter()
                .map(|s| {
                    let file = format!("{prefix}{}", s.name);
                    json!({ "day": s.day, "title": s.title, "tss": s.tss, "duration": s.duration, "locked": locked.contains(&file), "file": file })
                })
                .collect();
            json!({
                "week": week,
                "tss": slots.iter().map(|s| s.tss).sum::<u32>(),
                "duration": slots.iter().map(|s| s.duration).sum::<u32>(),
                "workouts": workouts,
            })
        })
        .collect()
}

/// The plan's folder, refusing one reached through a link: its files belong somewhere else.
fn plan_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let dir = library::inside_root(root, id)?;
    let mut at = root.to_path_buf();
    for part in Path::new(id) {
        at.push(part);
        if at.symlink_metadata().map_err(|e| format!("{}: {e}", at.display()))?.file_type().is_symlink() {
            return Err(format!("{id} is a linked folder and can't be changed."));
        }
    }
    Ok(dir)
}

/// Renames that can be taken back.
#[derive(Default)]
struct Renames(Vec<(PathBuf, PathBuf)>);

impl Renames {
    fn run(&mut self, from: PathBuf, to: PathBuf) -> Result<(), String> {
        publish_new(&from, &to).map_err(|e| format!("{}: {e}", to.display()))?;
        self.0.push((from, to));
        Ok(())
    }

    /// Undo all, latest first. False if a file couldn't go back.
    fn undo(self) -> bool {
        self.0.into_iter().rev().fold(true, |ok, (from, to)| publish_new(&to, &from).is_ok() && ok)
    }
}

/// Carry out `edit`. New files are staged and originals parked in a hidden folder, which the scan
/// skips; then everything is renamed into place without replacing a file. An error undoes it.
/// `recheck` runs once the originals are parked, `trash` last, on one folder with every replaced
/// or removed original.
pub fn apply(
    root: &Path,
    edit: &Edit,
    recheck: impl FnOnce() -> Result<(), String>,
    trash: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let dir = plan_dir(root, &edit.plan)?;
    let work = root.join(format!(".edit-{}", uuid::Uuid::new_v4()));
    let (new, moved) = (work.join("new"), work.join("moved"));
    // The rider sees this name in the Trash.
    let folder = dir.file_name().and_then(|n| n.to_str()).unwrap_or("Plan");
    let dropped = work.join(format!("{folder} (replaced workouts)"));

    let mut renames = Renames::default();
    let mut times = vec![];
    let result = (|| -> Result<(), String> {
        for d in [&work, &new, &moved, &dropped] {
            std::fs::create_dir(d).map_err(|e| format!("{}: {e}", d.display()))?;
        }
        for (i, (source, _)) in edit.publish.iter().enumerate() {
            if let Source::Xml(xml) = source {
                let path = new.join(format!("{i}.zwo"));
                write_new(&path, xml).map_err(|e| format!("{}: {e}", path.display()))?;
            }
        }
        for (files, to) in [(&edit.moved, &moved), (&edit.dropped, &dropped)] {
            for f in files {
                renames.run(dir.join(f), to.join(f))?;
            }
        }
        recheck()?;
        for (i, (source, name)) in edit.publish.iter().enumerate() {
            let from = match source {
                Source::Original(f) => {
                    let path = moved.join(f);
                    // The scan's cache compares path and time. Files unpacked together share a
                    // time, so one that takes over another's name would show the old workout.
                    let at = |e: std::io::Error| format!("{f}: {e}");
                    let file = std::fs::File::options().write(true).open(&path).map_err(at)?;
                    times.push((dir.join(f), file.metadata().and_then(|m| m.modified()).map_err(at)?));
                    file.set_modified(std::time::SystemTime::now()).map_err(at)?;
                    path
                }
                Source::Xml(_) => new.join(format!("{i}.zwo")),
            };
            renames.run(from, dir.join(name))?;
        }
        if edit.dropped.is_empty() {
            return Ok(());
        }
        trash(&dropped)?;
        // Never delete what the Trash didn't take.
        if dropped.symlink_metadata().is_ok() {
            return Err("The Trash didn't take the replaced workouts".into());
        }
        Ok(())
    })();
    // Not recursive where originals may be: a folder that isn't empty stays.
    let clean_up = || {
        let _ = std::fs::remove_dir_all(&new);
        for d in [&moved, &dropped, &work] {
            let _ = std::fs::remove_dir(d);
        }
    };
    if let Err(e) = result {
        if !renames.undo() {
            return Err(format!("{e}. Some workouts couldn't be put back; look in {}, {} and the Trash.", work.display(), dir.display()));
        }
        for (path, time) in times {
            let _ = std::fs::File::options().write(true).open(path).and_then(|f| f.set_modified(time));
        }
        clean_up();
        return Err(format!("The plan is unchanged. {e}"));
    }
    clean_up();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn xml(name: &str, secs: u32) -> String {
        format!(r#"<workout_file><name>{name}</name><workout><SteadyState Duration="{secs}" Power="0.7"/></workout></workout_file>"#)
    }

    /// A library with the plan "P": title "T<n>" unless given, one hour each.
    fn library(tag: &str, files: &[&str]) -> PathBuf {
        let root = std::env::temp_dir().join(format!("zt-edit-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("P")).unwrap();
        for f in files {
            std::fs::write(root.join("P").join(f), xml(f, 3600)).unwrap();
        }
        root
    }

    fn read(root: &Path) -> library::Plan {
        library::Cache::default().read(root).plans.into_iter().find(|p| p.id == "P").unwrap()
    }

    /// Every file under `root` with its content, hidden ones included.
    fn snapshot(root: &Path) -> BTreeMap<String, String> {
        let mut out = BTreeMap::new();
        let mut dirs = vec![root.to_path_buf()];
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                if e.path().is_dir() {
                    out.insert(e.path().display().to_string(), "folder".into());
                    dirs.push(e.path());
                } else {
                    out.insert(e.path().display().to_string(), std::fs::read_to_string(e.path()).unwrap());
                }
            }
        }
        out
    }

    fn mv(file: &str, week: u32, day: u32) -> Change {
        Change::Move { file: format!("P/{file}"), week, day }
    }
    fn rm(file: &str) -> Change {
        Change::Remove { file: format!("P/{file}") }
    }
    fn replace(file: &str, name: &str) -> Change {
        let xml = xml(name, 600);
        Change::Replace { file: format!("P/{file}"), workout: zwo::parse(&xml).unwrap(), xml }
    }
    fn add(week: u32, day: u32, name: &str) -> Change {
        let xml = xml(name, 600);
        Change::Add { week, day, workout: zwo::parse(&xml).unwrap(), xml }
    }
    fn drop_all(dir: &Path) -> Result<(), String> {
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())
    }
    fn names(p: &library::Plan) -> Vec<&str> {
        p.workouts.iter().map(|w| w.file.strip_prefix("P/").unwrap()).collect()
    }

    /// An imported plan: week 0 and a whole week on day 1.
    const IMPORTED: [&str; 5] = [
        "Week00_Day01_Easy.zwo",
        "Week01_Day01_Anaerobic.zwo",
        "Week01_Day01_Cruise_Intervals_#2.zwo",
        "Week01_Day01_Endurance.zwo",
        "Week02_Day01_Tempo.zwo",
    ];

    #[test]
    fn data_of_any_rider_locks_a_workout() {
        let riders = [
            json!({ "plans": { "P": { "entries": { "P/done.zwo": { "status": "done" }, "P/skipped.zwo": { "status": "skipped" } } } } }),
            json!({ "history": [{ "file": "P/ridden.zwo" }, { "file": null }], "favorites": ["P/fav.zwo"], "nextWorkout": { "file": "P/next.zwo" } }),
            json!({ "nextWorkout": { "file": null } }),
        ];
        let expected = ["P/done.zwo", "P/skipped.zwo", "P/ridden.zwo", "P/fav.zwo", "P/next.zwo"];
        assert_eq!(locked(&riders), expected.map(String::from).into());
    }

    #[test]
    fn moves_a_workout_out_of_a_shared_day() {
        let root = library("move", &IMPORTED);
        let e = plan(&read(&root), &[mv(IMPORTED[2], 1, 4)], &HashSet::new()).unwrap();
        assert_eq!(
            e.changed,
            [json!({ "action": "move", "from": "P/Week01_Day01_Cruise_Intervals_#2.zwo", "to": "P/Week01_Day04_Cruise_Intervals_#2.zwo" })]
        );
        assert_eq!(e.schedule[1]["week"], 1);
        assert_eq!(e.schedule[1]["duration"], 3 * 3600);
        assert_eq!(e.schedule[1]["workouts"][2]["title"], "Cruise Intervals #2");
        assert_eq!(e.files().collect::<Vec<_>>(), ["P/Week01_Day01_Cruise_Intervals_#2.zwo", "P/Week01_Day04_Cruise_Intervals_#2.zwo"]);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn refuses_changes_that_break_progress_or_the_schedule() {
        let root = library("refuse", &["Week01_Day01_A.zwo", "Week01_Day02_B.zwo", "Week02_Day01_C.zwo", "Week03_Day01_D.zwo"]);
        let p = read(&root);
        let lock = HashSet::from(["P/Week01_Day01_A.zwo".to_string()]);
        let err = |c: &[Change]| plan(&p, c, &lock).unwrap_err();
        assert!(err(&[]).contains("at least one"));
        for c in [mv("Week01_Day01_A.zwo", 1, 3), rm("Week01_Day01_A.zwo"), replace("Week01_Day01_A.zwo", "X")] {
            assert!(err(&[c]).starts_with("P/Week01_Day01_A.zwo can't be changed"));
        }
        assert!(err(&[rm("nope.zwo")]).contains("P/nope.zwo is not in the plan"));
        assert!(err(&[mv("Week01_Day02_B.zwo", 2, 1)]).contains("Week 2 day 1"));
        assert!(err(&[add(1, 1, "X")]).contains("Week 1 day 1"));
        assert!(err(&[mv("Week01_Day02_B.zwo", 1, 8)]).contains("day 1 to 7"));
        assert!(err(&[add(17, 1, "X")]).contains("0 to 16"));
        assert!(err(&[add(5, 1, "X")]).contains("Week 4 would be empty"));
        assert!(err(&[rm("Week02_Day01_C.zwo")]).contains("Week 2 would be empty"));
        assert!(err(&[rm("Week02_Day01_C.zwo"), rm("Week03_Day01_D.zwo")]).contains("two weeks"));
        assert!(err(&[mv("Week01_Day02_B.zwo", 1, 3), rm("Week01_Day02_B.zwo")]).contains("two changes"));
        assert!(err(&[mv("Week01_Day02_B.zwo", 1, 2)]).contains("already on"));
        assert!(plan(&p, &[rm("Week03_Day01_D.zwo")], &lock).is_ok(), "the last week may go");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn applies_every_kind_of_change_together() {
        let root = library("all", &IMPORTED);
        std::fs::write(root.join("P/README.md"), "About").unwrap();
        let changes = [mv(IMPORTED[2], 2, 3), replace(IMPORTED[3], "Recovery"), rm(IMPORTED[1]), add(3, 2, "FTP: Test")];
        let e = plan(&read(&root), &changes, &HashSet::new()).unwrap();
        let mut trashed = vec![];
        apply(
            &root,
            &e,
            || Ok(()),
            |d| {
                assert_eq!(d.file_name().unwrap(), "P (replaced workouts)");
                trashed = std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
                drop_all(d)
            },
        )
        .unwrap();
        trashed.sort();
        assert_eq!(trashed, [IMPORTED[1], IMPORTED[3]]);
        let p = read(&root);
        assert_eq!(
            names(&p),
            [
                "Week00_Day01_Easy.zwo",
                "Week01_Day01_Recovery.zwo",
                "Week02_Day01_Tempo.zwo",
                "Week02_Day03_Cruise_Intervals_#2.zwo",
                "Week03_Day02_FTP_ Test.zwo"
            ]
        );
        let planned: Vec<&Value> = e.schedule.iter().flat_map(|w| w["workouts"].as_array().unwrap()).collect();
        for (w, s) in p.workouts.iter().zip(&planned) {
            assert_eq!(
                (json!(w.file), json!(w.tss), json!(w.title)),
                (s["file"].clone(), s["tss"].clone(), s["title"].clone()),
                "the preview is what the scan finds"
            );
        }
        assert_eq!(p.description.as_deref(), Some("About"));
        assert!(std::fs::read_dir(&root).unwrap().count() == 1, "no hidden folder is left");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_failed_edit_changes_nothing() {
        let root = library("undo", &IMPORTED);
        // The scan skips a broken workout, so only publishing finds that its name is taken.
        std::fs::write(root.join("P/Week02_Day05_Taken.zwo"), "broken").unwrap();
        let before = snapshot(&root);
        let time = |f: &str| std::fs::metadata(root.join("P").join(f)).unwrap().modified().unwrap();
        let old_time = time(IMPORTED[2]);
        let base = || vec![mv(IMPORTED[2], 2, 3), replace(IMPORTED[3], "Recovery"), rm(IMPORTED[1])];
        let check = |changes: &[Change], recheck: Result<(), String>, trash: Result<(), String>, says: &str| {
            let e = plan(&read(&root), changes, &HashSet::new()).unwrap();
            let err = apply(&root, &e, || recheck, |_| trash).unwrap_err();
            assert!(err.contains("unchanged") && err.contains(says), "{err}");
            assert_eq!(snapshot(&root), before);
            assert_eq!(time(IMPORTED[2]), old_time);
        };
        check(&base(), Err("just ridden".into()), Ok(()), "just ridden");
        check(&base(), Ok(()), Err("no Trash".into()), "no Trash");
        let mut taken = base();
        taken.push(add(2, 5, "Taken"));
        check(&taken, Ok(()), Ok(()), "Week02_Day05_Taken.zwo");
        let _ = std::fs::remove_dir_all(root);
    }

    /// Deleting a workout in the app clears the active rider's entry only, so another rider's
    /// progress and every ride can outlive the file. A new workout must not inherit them.
    #[test]
    fn a_new_name_never_inherits_progress() {
        let root = library("inherit", &["Week01_Day01_A.zwo", "Week02_Day01_B.zwo"]);
        let p = read(&root);
        let lock = |f: &str| HashSet::from([format!("P/{f}")]);
        for (change, name) in [
            (add(2, 3, "X"), "Week02_Day03_X.zwo"),
            (mv("Week01_Day01_A.zwo", 1, 2), "Week01_Day02_A.zwo"),
            (replace("Week01_Day01_A.zwo", "X"), "Week01_Day01_X.zwo"),
        ] {
            let changes = [change];
            assert!(plan(&p, &changes, &lock(name)).unwrap_err().contains("already has progress"), "{name}");
            let e = plan(&p, &changes, &HashSet::new()).unwrap();
            assert!(e.files().any(|f| f == format!("P/{name}")), "checked again before saving");
        }
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_trash_that_does_nothing_loses_nothing() {
        let root = library("no-trash", &["Week01_Day01_A.zwo", "Week01_Day02_B.zwo", "Week02_Day01_C.zwo"]);
        let before = snapshot(&root);
        let e = plan(&read(&root), &[rm("Week01_Day02_B.zwo")], &HashSet::new()).unwrap();
        assert!(apply(&root, &e, || Ok(()), |_| Ok(())).unwrap_err().contains("Trash"));
        assert_eq!(snapshot(&root), before);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_workout_title_cannot_set_the_schedule() {
        let root = library("title", &["Bonus.zwo", "Week01_Day01_A.zwo", "Week02_Day01_B.zwo"]);
        let e = plan(&read(&root), &[replace("Bonus.zwo", "Week09_Day01_X")], &HashSet::new());
        assert!(e.unwrap_err().contains("another name"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_huge_week_number_is_no_problem() {
        let root = library("huge", &["Week01_Day01_A.zwo", "Week01_Day02_B.zwo", "Week4000000000_Day01_C.zwo"]);
        assert!(plan(&read(&root), &[mv("Week01_Day02_B.zwo", 1, 3)], &HashSet::new()).is_ok());
        let _ = std::fs::remove_dir_all(root);
    }

    /// Workouts unpacked from an archive share a modification time.
    #[test]
    fn swapped_workouts_with_one_title_and_time_are_scanned_again() {
        let files = ["Week01_Day01_Cruise.zwo", "Week02_Day01_Cruise.zwo"];
        let root = library("swap", &files);
        std::fs::write(root.join("P").join(files[1]), xml("Longer", 7200)).unwrap();
        let time = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        for f in files {
            std::fs::File::options().write(true).open(root.join("P").join(f)).unwrap().set_modified(time).unwrap();
        }
        let cache = library::Cache::default();
        let durations = || cache.read(&root).plans[0].workouts.iter().map(|w| w.duration).collect::<Vec<_>>();
        assert_eq!(durations(), [3600, 7200]);
        let e = plan(&read(&root), &[mv(files[0], 2, 1), mv(files[1], 1, 1)], &HashSet::new()).unwrap();
        apply(&root, &e, || Ok(()), drop_all).unwrap();
        assert_eq!(durations(), [7200, 3600]);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_new_name_may_differ_only_in_case() {
        let root = library("case", &["Week01_Day01_easy.zwo", "Week02_Day01_B.zwo"]);
        let e = plan(&read(&root), &[replace("Week01_Day01_easy.zwo", "Easy")], &HashSet::new()).unwrap();
        apply(&root, &e, || Ok(()), drop_all).unwrap();
        let p = read(&root);
        assert_eq!(names(&p), ["Week01_Day01_Easy.zwo", "Week02_Day01_B.zwo"]);
        assert_eq!(p.workouts[0].duration, 600);
        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn linked_files_and_folders_stay_untouched() {
        let root = library("link", &["Week01_Day01_A.zwo", "Week02_Day01_B.zwo"]);
        let other = library("link-target", &["Week01_Day01_A.zwo", "Week02_Day01_B.zwo"]);
        std::os::unix::fs::symlink(other.join("P/Week01_Day01_A.zwo"), root.join("P/Week01_Day02_L.zwo")).unwrap();
        let err = plan(&read(&root), &[mv("Week01_Day02_L.zwo", 1, 3)], &HashSet::new()).unwrap_err();
        assert!(err.contains("link"), "{err}");
        std::fs::remove_dir_all(root.join("P")).unwrap();
        std::os::unix::fs::symlink(other.join("P"), root.join("P")).unwrap();
        let before = snapshot(&other);
        let e = plan(&read(&root), &[mv("Week01_Day01_A.zwo", 1, 3)], &HashSet::new()).unwrap();
        assert!(apply(&root, &e, || Ok(()), drop_all).unwrap_err().contains("linked folder"));
        assert_eq!(snapshot(&other), before);
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(other);
    }
}
