//! Publish a generated training plan as an ordinary library folder.
use crate::publish::publish_new;
use crate::{builder, library, zwo, Res};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Write};
use std::path::Path;

#[derive(Deserialize)]
pub struct Session {
    day: u8,
    protocol: Option<String>,
    name: String,
    blocks: Vec<builder::Block>,
}

// Keep a stable translation key before the native diagnostic on the string IPC boundary.
fn save_error(e: &io::Error) -> String {
    use io::ErrorKind::*;
    match e.kind() {
        PermissionDenied | ReadOnlyFilesystem => {
            format!("plDenied Check folder permissions and try again. {e}")
        }
        StorageFull | QuotaExceeded => format!("plFull Free up space and try again. {e}"),
        _ => format!(
            "plUnsafe Try again. If saving still fails, choose a local workouts folder. {e}"
        ),
    }
}

fn write(path: &Path, data: &str) -> Res<()> {
    let mut file = fs::File::create_new(path).map_err(|e| save_error(&e))?;
    file.write_all(data.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|e| save_error(&e))
}

fn suggestion(root: &Path, name: &str, reserved: &HashSet<String>) -> Res<Value> {
    for n in 2..=9999 {
        let suffix = format!(" ({n})");
        let base: String = name
            .chars()
            .take(builder::MAX_STEM - suffix.len())
            .collect();
        let candidate = format!("{}{suffix}", base.trim_end());
        if !reserved.contains(&candidate)
            && root
                .join(&candidate)
                .symlink_metadata()
                .is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
        {
            return Ok(json!({"suggestion":candidate}));
        }
    }
    Err("Choose another plan name.".into())
}

pub fn save_selected(
    store: &crate::state::Store,
    selected: &str,
    name: &str,
    overview: &str,
    weeks: &[Vec<Session>],
) -> Res<Value> {
    let (dir, reserved) = store.plan_target()?;
    let changed = "Workouts folder changed. Choose a local folder again.";
    if dir.display().to_string() != selected || !dir.is_absolute() {
        return Err(changed.into());
    }
    match dir.symlink_metadata() {
        Ok(m) if m.is_dir() => {}
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(save_error(&e)),
        _ => return Err(changed.into()),
    }
    let root = dir.canonicalize().map_err(|e| save_error(&e))?;
    save(&root, name, overview, weeks, &reserved, publish_new)
}

fn save(
    root: &Path,
    name: &str,
    overview: &str,
    weeks: &[Vec<Session>],
    reserved: &HashSet<String>,
    publish: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> Res<Value> {
    // The folder id also becomes a property of the UI's plain progress object.
    if builder::filename(name) != name
        || name.trim() != name
        || name.eq_ignore_ascii_case(builder::FOLDER)
        || library::pretty_folder(name).trim().is_empty()
        || matches!(
            name,
            "__proto__"
                | "constructor"
                | "toString"
                | "toLocaleString"
                | "valueOf"
                | "hasOwnProperty"
                | "isPrototypeOf"
                | "propertyIsEnumerable"
                | "__defineGetter__"
                | "__defineSetter__"
                | "__lookupGetter__"
                | "__lookupSetter__"
        )
    {
        return Err("Choose a portable plan name of up to 55 characters.".into());
    }
    if !(4..=16).contains(&weeks.len())
        || overview.trim().is_empty()
        || overview.len() > library::MAX_DESCRIPTION
        || overview.contains('\0')
    {
        return Err("Check the plan length and overview.".into());
    }
    let dest = library::inside_root(root, name)?;
    if reserved.contains(name) || dest.symlink_metadata().is_ok() {
        return suggestion(root, name, reserved);
    }
    // The scanner skips dot folders, including staging left by a process or power failure.
    let dir = root.join(format!(".plan-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).map_err(|e| save_error(&e))?;
    let result = stage(&dir, overview, weeks).and_then(|_| publish(&dir, &dest).map_err(|e| save_error(&e)));
    if let Err(e) = result {
        let _ = fs::remove_dir_all(&dir);
        if dest.symlink_metadata().is_ok() {
            return suggestion(root, name, reserved);
        }
        return Err(e);
    }
    Ok(json!({"id":name}))
}

fn stage(dir: &Path, overview: &str, weeks: &[Vec<Session>]) -> Res<()> {
    write(&dir.join("README.md"), overview)?;
    for (i, week) in weeks.iter().enumerate() {
        if !(1..=7).contains(&week.len()) {
            return Err("Plan one to seven indoor sessions per week.".into());
        }
        let mut previous = 0;
        for session in week {
            if !(1..=7).contains(&session.day) || session.day <= previous {
                return Err("Check weekday order and duplicate sessions.".into());
            }
            previous = session.day;
            let header = match session.protocol.as_deref() {
                None => "<workout_file>".to_owned(),
                Some(id @ ("ramp" | "ramp-lite" | "20min")) => {
                    format!("<workout_file>\n  <tags><tag name=\"zwoTrainer:test:{id}\"/></tags>")
                }
                _ => return Err("Check the FTP test protocol.".into()),
            };
            let xml = builder::encode_xml(&session.name, &session.blocks, &header)?;
            let workout = zwo::parse(&xml)?;
            if workout.duration > 300 * 60 {
                return Err("Indoor sessions must fit within five hours.".into());
            }
            if let Some(id) = &session.protocol {
                if !complete_test(id, &workout.segments) {
                    return Err("Regenerate the incomplete FTP test.".into());
                }
            }
            let title = builder::filename(&session.name);
            let file = format!("Week{:02}_Day{:02}_{title}.zwo", i + 1, session.day);
            write(&dir.join(file), &xml)?;
        }
    }
    Ok(())
}

fn complete_test(id: &str, segments: &[zwo::Segment]) -> bool {
    let [warm, steps @ .., cool] = segments else {
        return false;
    };
    if warm.kind != "warmup" || cool.kind != "cooldown" {
        return false;
    }
    if id == "20min" {
        return warm.duration == 1200
            && cool.duration == 600
            && steps
                .iter()
                .map(|s| s.duration)
                .eq([60, 60, 60, 60, 60, 300, 300, 600, 1200])
            && steps.iter().enumerate().all(|(i, s)| match i {
                6 | 8 => s.kind == "maxeffort",
                _ => s.kind == "steady",
            });
    }
    // Match tests.js sharedRampPower even when a missing minute leaves a rising sequence.
    let (min_steps, easy, top) = match id {
        "ramp" => (15, 0.4, 2.0),
        "ramp-lite" => (22, 0.32, 1.8),
        _ => return false,
    };
    warm.duration == 300
        && cool.duration == 300
        && steps.len() >= min_steps
        && warm.p0 == Some(easy)
        && steps.iter().enumerate().all(|(i, s)| {
            let expected = easy + (top - easy) * ((i + 1) as f64 / steps.len() as f64);
            s.kind == "steady"
                && s.duration == 60
                && s.p0.is_some_and(|p| (p - expected).abs() <= 1e-6)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::PathBuf};

    fn temp_root() -> PathBuf {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        root
    }

    const OVERVIEW: &str = "# Aufbau\n\nSamstag draußen · 90 min";

    fn sample() -> Value {
        let ride = json!({"day":2, "name":"Hills & flats", "blocks":[{"repeat":2,"steps":[
            {"type":"steady","duration":900,"p0":0.65,"p1":0.65,"texts":[]}
        ]}], "generator":{"seed":12345}, "rider":"Private"});
        let mut sunday = ride.clone();
        sunday["day"] = json!(7);
        json!([[ride, sunday], [ride], [ride], [ride]])
    }

    fn publish(root: &Path, name: &str, weeks: Value) -> Res<Value> {
        let weeks: Vec<Vec<Session>> = serde_json::from_value(weeks).unwrap();
        save(root, name, OVERVIEW, &weeks, &HashSet::new(), publish_new)
    }

    #[test]
    fn existing_links_and_interrupted_staging_are_left_alone() {
        let root = temp_root();
        let outside = temp_root();
        let untouched = outside.join("original.zwo");
        fs::write(&untouched, "original").unwrap();
        fs::hard_link(&untouched, root.join("Taken")).unwrap();
        let staging = root.join(".plan-aborted");
        fs::create_dir(&staging).unwrap();
        fs::write(staging.join("Week01_Day02_Example.zwo"), "<workout_file/>").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("Taken (2)")).unwrap();
        #[cfg(windows)]
        if std::os::windows::fs::symlink_dir(&outside, root.join("Taken (2)")).is_err() {
            // Windows without developer mode requires elevation to create symlinks.
            fs::hard_link(&untouched, root.join("Taken (2)")).unwrap();
        }
        #[cfg(not(any(windows, unix)))]
        fs::hard_link(&untouched, root.join("Taken (2)")).unwrap();
        assert_eq!(
            publish(&root, "Taken", sample()).unwrap(),
            json!({"suggestion":"Taken (3)"})
        );
        assert!(library::Cache::default().scan(&root).plans.is_empty());
        assert_eq!(fs::read_to_string(untouched).unwrap(), "original");
        assert_eq!(fs::read_dir(outside.as_path()).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn refuses_a_changed_library_and_preserves_progress_for_missing_folders() {
        let home = temp_root();
        let root = temp_root();
        let store = crate::state::Store::new(&home);
        let mut p = store.active_profile();
        p["plans"] = json!({"Base":{"entries":{"old.zwo":{"status":"done"}}}, "Base (2)":{}});
        p["activePlan"] = json!("Base");
        p["settings"]["folderKinds"] = json!({"Base (3)":"collection"});
        p["settings"]["zwoDir"] = json!(root);
        store.save_profile(p).unwrap();
        let before = store.active_profile();
        let request = |dir: &Path| {
            save_selected(
                &store,
                &dir.display().to_string(),
                "Base",
                OVERVIEW,
                &serde_json::from_value::<Vec<Vec<Session>>>(sample()).unwrap(),
            )
        };
        let changed = request(&home).unwrap_err();
        assert!(changed.starts_with("Workouts folder changed"));
        assert_eq!(request(&root).unwrap(), json!({"suggestion":"Base (4)"}));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        assert_eq!(store.active_profile(), before);
        fs::remove_dir(&root).unwrap();
        assert_eq!(request(&root).unwrap_err(), changed);
        let unreadable = root.join("invalid\0path");
        store.set_setting("zwoDir", json!(unreadable)).unwrap();
        assert!(request(&unreadable).unwrap_err().starts_with("plUnsafe "));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn scheduled_ramp_keeps_the_protocol_tag_and_the_full_cool_down() {
        let root = temp_root();
        let mut weeks = sample();
        let mut steps = vec![json!({"type":"warmup","duration":300,"p0":0.4,"p1":0.4,"texts":[]})];
        for watts in (120..=500).step_by(20) {
            let p = f64::from(watts) / 250.;
            steps.push(json!({"type":"steady","duration":60,"p0":p,"p1":p,"texts":[]}));
        }
        steps.push(json!({"type":"cooldown","duration":300,"p0":0.4,"p1":0.32,"texts":[]}));
        weeks[0][0] = json!({"day":2,"name":"Ramp Test","protocol":"ramp","blocks":[{"repeat":1,"steps":steps}]});
        publish(&root, "Assess", weeks.clone()).unwrap();
        let file = library::load(&root, "Assess/Week01_Day02_Ramp Test.zwo").unwrap();
        assert_eq!(file.workout.tags, ["zwoTrainer:test:ramp"]);
        assert_eq!(file.workout.duration, 1800);
        weeks[0][0]["blocks"][0]["steps"]
            .as_array_mut()
            .unwrap()
            .pop();
        assert!(publish(&root, "Truncated", weeks).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_swapped_and_incomplete_shared_ramps() {
        let root = temp_root();
        for (id, other, easy, top) in [
            ("ramp", "ramp-lite", 0.4, 2.0),
            ("ramp-lite", "ramp", 0.32, 1.8),
        ] {
            let mut weeks = sample();
            let mut steps =
                vec![json!({"type":"warmup","duration":300,"p0":easy,"p1":easy,"texts":[]})];
            for i in 1..=25 {
                let p = easy + (top - easy) * (f64::from(i) / 25.);
                steps.push(json!({"type":"steady","duration":60,"p0":p,"p1":p,"texts":[]}));
            }
            steps
                .push(json!({"type":"cooldown","duration":300,"p0":easy,"p1":easy*0.8,"texts":[]}));
            weeks[0][0]["blocks"] = json!([{"repeat":1,"steps":steps}]);
            weeks[0][0]["protocol"] = json!(id);
            publish(&root, id, weeks.clone()).unwrap();
            weeks[0][0]["protocol"] = json!(other);
            assert!(publish(&root, "Swapped", weeks.clone()).is_err());
            weeks[0][0]["protocol"] = json!(id);
            weeks[0][0]["blocks"][0]["steps"]
                .as_array_mut()
                .unwrap()
                .remove(5);
            assert_eq!(
                publish(&root, "Missing", weeks).unwrap_err(),
                "Regenerate the incomplete FTP test."
            );
            assert!(!root.join("Missing").exists());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn scheduled_twenty_minutes_requires_steady_recovery_between_efforts() {
        let root = temp_root();
        let mut weeks = sample();
        let steady =
            |duration| json!({"type":"steady","duration":duration,"p0":0.65,"p1":0.65,"texts":[]});
        let effort = |duration| json!({"type":"maxeffort","duration":duration,"texts":[]});
        weeks[0][0]["protocol"] = json!("20min");
        weeks[0][0]["blocks"] = json!([{"repeat":1,"steps":[
            {"type":"warmup","duration":1200,"p0":0.65,"p1":0.65,"texts":[]},
            steady(60), steady(60), steady(60), steady(60), steady(60),
            steady(300), effort(300), steady(600), effort(1200),
            {"type":"cooldown","duration":600,"p0":0.6,"p1":0.45,"texts":[]}
        ]}]);
        publish(&root, "Complete", weeks.clone()).unwrap();
        weeks[0][0]["blocks"][0]["steps"][8] = effort(600);
        assert!(publish(&root, "Extra effort", weeks).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_unsafe_or_reserved_names_and_invalid_weeks_without_publication() {
        let root = temp_root();
        for name in [
            ".hidden",
            "../escape",
            "a/b",
            r"a\b",
            "C:drive",
            "A.",
            "A ",
            "CON.txt",
            "My Workouts",
            "__proto__",
            "constructor",
            &"ü".repeat(56),
        ] {
            assert!(publish(&root, name, sample()).is_err(), "{name}");
        }
        let mut bad = sample();
        bad[0][1]["day"] = json!(2);
        assert!(publish(&root, "Duplicate", bad).is_err());
        for (key, value) in [
            ("day", json!(0)),
            ("day", json!(8)),
            ("protocol", json!("unknown")),
        ] {
            let mut bad = sample();
            bad[0][0][key] = value;
            assert!(publish(&root, "Invalid", bad).is_err());
        }
        let mut bad = sample();
        bad[2] = json!([]);
        assert!(publish(&root, "Empty week", bad).is_err());
        let mut bad = sample();
        bad[2][0]["blocks"][0]["steps"][0]["duration"] = json!(9001);
        assert!(publish(&root, "Too long", bad).is_err());
        for n in [3, 17] {
            assert!(publish(&root, "Length", json!(vec![sample()[0].clone(); n])).is_err());
        }
        assert!(save(
            &root,
            "Huge",
            &"x".repeat(65537),
            &serde_json::from_value::<Vec<Vec<Session>>>(sample()).unwrap(),
            &HashSet::new(),
            publish_new,
        )
        .is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    fn publish_club(
        root: &Path,
        publish: impl FnOnce(&Path, &Path) -> io::Result<()>,
    ) -> Res<Value> {
        save(
            root,
            "Club",
            OVERVIEW,
            &serde_json::from_value::<Vec<Vec<Session>>>(sample()).unwrap(),
            &HashSet::new(),
            publish,
        )
    }

    #[test]
    fn failed_publication_explains_recovery_cleans_up_and_allows_retry() {
        use io::ErrorKind::*;
        let root = temp_root();
        for (failure, code) in [
            (InvalidInput.into(), "plUnsafe"),
            (Unsupported.into(), "plUnsafe"),
            #[cfg(windows)]
            (io::Error::from_raw_os_error(50), "plUnsafe"), // ERROR_NOT_SUPPORTED
            #[cfg(target_os = "macos")]
            (io::Error::from_raw_os_error(45), "plUnsafe"), // ENOTSUP
            (PermissionDenied.into(), "plDenied"),
            (StorageFull.into(), "plFull"),
            (Other.into(), "plUnsafe"),
        ] {
            let error = publish_club(&root, |_, _| Err(failure)).unwrap_err();
            assert_eq!(error.split_once(' ').unwrap().0, code);
            assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        }
        assert_eq!(
            publish_club(&root, publish_new).unwrap(),
            json!({"id":"Club"})
        );
        assert_eq!(library::Cache::default().scan(&root).plans[0].count, 5);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_file_or_empty_directory_created_during_staging_survives_retry() {
        for directory in [false, true] {
            let root = temp_root();
            let result = publish_club(&root, |from, to| {
                if directory {
                    fs::create_dir(to)?;
                } else {
                    fs::write(to, "another app")?;
                }
                publish_new(from, to)
            })
            .unwrap();
            assert_eq!(result, json!({"suggestion":"Club (2)"}));
            assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
            assert_eq!(
                publish(&root, "Club (2)", sample()).unwrap(),
                json!({"id":"Club (2)"})
            );
            let original = root.join("Club");
            if directory {
                assert_eq!(fs::read_dir(original).unwrap().count(), 0);
            } else {
                assert_eq!(fs::read_to_string(original).unwrap(), "another app");
            }
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn simultaneous_publications_offer_a_free_name_without_replacing_files_or_empty_directories() {
        let root = temp_root();
        fs::write(root.join("Club (2)"), "another app").unwrap();
        fs::create_dir(root.join("Club (3)")).unwrap();
        let race = std::sync::Barrier::new(2);
        let save_club = || {
            race.wait();
            publish(&root, "Club", sample()).unwrap()
        };
        let results = std::thread::scope(|s| {
            let other = s.spawn(save_club);
            [save_club(), other.join().unwrap()]
        });
        assert!(results.contains(&json!({"id":"Club"})));
        assert!(results.contains(&json!({"suggestion":"Club (4)"})));
        assert_eq!(
            fs::read_to_string(root.join("Club (2)")).unwrap(),
            "another app"
        );
        assert!(publish(&root, "Club (3)", sample())
            .unwrap()
            .get("suggestion")
            .is_some());
        assert_eq!(fs::read_dir(root.join("Club (3)")).unwrap().count(), 0);
        assert_eq!(fs::read_dir(&root).unwrap().count(), 3);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_save_leaves_no_partial_plan_and_can_be_retried() {
        let root = temp_root();
        let mut bad = sample();
        bad[3][0]["blocks"][0]["steps"][0]["duration"] = json!(0);
        assert!(publish(&root, "Retry", bad).is_err());
        assert!(library::Cache::default().scan(&root).plans.is_empty());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        assert_eq!(
            publish(&root, "Retry", sample()).unwrap(),
            json!({"id":"Retry"})
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn plan_round_trips_as_ordered_copy_only_workouts_and_one_overview() {
        let root = temp_root();
        assert_eq!(
            publish(&root, "Climbing", sample()).unwrap(),
            json!({"id":"Climbing"})
        );
        let library = library::Cache::default().scan(&root);
        let plan = &library.plans[0];
        assert_eq!(plan.id, "Climbing");
        assert_eq!((plan.kind, plan.weeks, plan.count), ("plan", Some(4), 5));
        assert_eq!(plan.description.as_deref(), Some(OVERVIEW));
        assert_eq!(fs::read_dir(root.join(&plan.id)).unwrap().count(), 6);
        let order: Vec<_> = plan
            .workouts
            .iter()
            .map(|w| (w.week.unwrap(), w.day.unwrap()))
            .collect();
        assert_eq!(order, [(1, 2), (1, 7), (2, 2), (3, 2), (4, 2)]);
        let file = &plan.workouts[0].file;
        assert_eq!(file, "Climbing/Week01_Day02_Hills & flats.zwo");
        let loaded = library::load(&root, file).unwrap();
        assert!(loaded.editor.is_none());
        assert_eq!(loaded.workout.name, "Hills & flats");
        assert_eq!(loaded.workout.duration, 1800);
        assert_eq!(loaded.workout.segments[0].p0, Some(0.65));
        let xml = fs::read_to_string(root.join(file)).unwrap();
        for secret in ["<!--", "seed", "12345", "Private"] {
            assert!(!xml.contains(secret));
        }
        fs::remove_dir_all(root).unwrap();
    }
}
