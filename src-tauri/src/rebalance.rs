//! "Rebalance plan…" on the plan page: a better day for the workouts of a week, as moves the rider
//! sees before anything is saved. It never adds, replaces or removes a workout and never changes
//! its week. plan_edit.rs checks and carries out the moves.
//!
//! Two problems are fixed. Imported plans often put a whole week on day 1, because the source names
//! no day; those workouts are spread out. And hard rides can sit side by side; those trade places
//! with easier ones on the days the week already uses.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::Path;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::library::{self, Plan, WorkoutInfo};
use crate::plan_edit::{self, Change};
use crate::state::Store;

/// Riding days by number of workouts (1 = Monday), leaving rest days between.
const RIDING_DAYS: [&[u32]; 7] = [&[2], &[2, 5], &[2, 4, 7], &[2, 3, 5, 7], &[1, 2, 4, 5, 7], &[1, 2, 3, 4, 5, 7], &[1, 2, 3, 4, 5, 6, 7]];
/// Which day gets the hardest workout first; the easiest end up on 3 and 1.
const HARDEST_FIRST: [u32; 7] = [2, 4, 5, 6, 3, 1, 7];

/// A move the rider confirmed.
#[derive(Deserialize)]
pub struct Move {
    file: String,
    week: u32,
    day: u32,
}

/// Weekdays named in a title. Abbreviations count only in capitals, so "Midnight Sun" is no Sunday.
fn named_days(title: &str) -> Vec<u32> {
    const FULL: [&str; 7] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    const SHORT: [&[&str]; 7] = [&["MON"], &["TUE", "TUES"], &["WED"], &["THU", "THUR", "THURS"], &["FRI"], &["SAT"], &["SUN"]];
    title
        .split(|c: char| !c.is_alphanumeric())
        .filter_map(|word| (0..7).find(|&i| word.eq_ignore_ascii_case(FULL[i]) || SHORT[i].contains(&word)))
        .map(|i| i as u32 + 1)
        .collect()
}

/// The workouts in the order their titles state ("1. …", "Day 2 …", "#04 …", "A) …"), unnumbered
/// ones last, or `None` without one. All but "1." may be just a name, so they need a second one to count.
fn stated_order<'a>(rides: &[&'a WorkoutInfo]) -> Option<Vec<&'a WorkoutInfo>> {
    fn digits(s: &str) -> Option<(u32, &str)> {
        let end = s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
        Some((s[..end].parse().ok()?, &s[end..]))
    }
    fn dotted(s: &str) -> Option<u32> {
        let (n, rest) = digits(s)?;
        (rest.strip_prefix('.')?.chars().next().is_none_or(|c| !c.is_ascii_digit())).then_some(n)
    }
    fn day(s: &str) -> Option<u32> {
        s.get(..4).filter(|p| p.eq_ignore_ascii_case("day "))?;
        Some(digits(&s[4..])?.0)
    }
    fn hashed(s: &str) -> Option<u32> {
        Some(digits(s.strip_prefix('#')?)?.0)
    }
    fn lettered(s: &str) -> Option<u32> {
        let mut c = s.chars();
        let letter = c.next().filter(char::is_ascii_uppercase)?;
        matches!(c.next(), Some(')' | ' ')).then_some(letter as u32)
    }
    for (read, needed) in [(dotted as fn(&str) -> Option<u32>, 1), (day, 2), (hashed, 2), (lettered, 2)] {
        if rides.iter().filter_map(|w| read(&w.title)).collect::<BTreeSet<_>>().len() >= needed {
            let mut out = rides.to_vec();
            out.sort_by_key(|w| read(&w.title).unwrap_or(u32::MAX));
            return Some(out);
        }
    }
    None
}

/// Days for `undated` workouts of a week with `total`, around the days already `taken`. A weekday in
/// the title wins, then the order the titles state, then the load: the longest goes last and the
/// lightest next to a hard day.
fn spread<'a>(undated: &[&'a WorkoutInfo], total: usize, mut taken: BTreeSet<u32>) -> Vec<(&'a WorkoutInfo, u32)> {
    let mut out = vec![];
    let mut rest = vec![];
    // Last title and latest day first, so two "SAT or SUN" workouts share the weekend in order.
    for w in stated_order(undated).unwrap_or_else(|| undated.to_vec()).into_iter().rev() {
        match named_days(&w.title).into_iter().filter(|d| !taken.contains(d)).max() {
            Some(day) => {
                taken.insert(day);
                out.push((w, day));
            }
            None => rest.insert(0, w),
        }
    }
    let mut days: Vec<u32> = RIDING_DAYS[total - 1].iter().copied().filter(|d| !taken.contains(d)).collect();
    let spare: Vec<u32> = (1..=7).filter(|d| !taken.contains(d) && !days.contains(d)).collect();
    days.extend(spare.into_iter().take(rest.len().saturating_sub(days.len())));
    days.sort_unstable();
    let mut days = days.split_off(days.len() - rest.len());

    if let Some(ordered) = stated_order(&rest) {
        out.extend(ordered.into_iter().zip(days));
    } else if let Some(longest) = rest.iter().copied().max_by_key(|w| (w.duration, w.tss)) {
        out.extend(days.pop().map(|day| (longest, day)));
        days.sort_by_key(|d| HARDEST_FIRST.iter().position(|h| h == d));
        rest.retain(|w| w.file != longest.file);
        rest.sort_by_key(|w| std::cmp::Reverse((w.tss, w.duration)));
        out.extend(rest.into_iter().zip(days));
    }
    out
}

/// Tempo and above for a good part of the ride: 60 TSS an hour is about 77 % of FTP throughout.
fn hard(w: &WorkoutInfo) -> bool {
    w.zone >= 4 || w.tss * 60 >= w.duration
}

/// The longest ride of a week, the later one of equals.
fn longest(week: &[(&WorkoutInfo, u32)]) -> Option<String> {
    week.iter().max_by_key(|(w, day)| (w.duration, *day)).map(|(w, _)| w.file.clone())
}

/// Hard rides right after another hard one or the week's long ride. `tired`: the Sunday before was one.
fn crowded(week: &[(&WorkoutInfo, u32)], long: &str, tired: bool) -> usize {
    let hard_on = |day: u32| week.iter().any(|(w, d)| *d == day && hard(w));
    week.iter().filter(|(w, day)| (hard(w) || w.file == long) && hard_on(day + 1)).count() + usize::from(tired && hard_on(1))
}

/// Trade days within the week so fewer hard rides follow each other. The riding days stay, and so
/// does the longest ride; among equally good weeks the one closest to the current lengths wins,
/// since a rider's shorter days are often short for a reason.
fn trade<'a>(week: &[(&'a WorkoutInfo, u32)], tired: bool, locked: &HashSet<String>) -> Option<Vec<(&'a WorkoutInfo, u32)>> {
    let long = longest(week)?;
    let now = crowded(week, &long, tired);
    if now == 0 {
        return None;
    }
    let free: Vec<usize> = (0..week.len()).filter(|&i| !fixed(week[i].0, locked) && week[i].0.file != long).collect();
    let mut best = ((now, 0, 0), None);
    permute(&mut free.clone(), 0, &mut |order| {
        let mut new = week.to_vec();
        for (&slot, &from) in free.iter().zip(order) {
            new[slot].0 = week[from].0;
        }
        let stretch: u32 = new.iter().zip(week).map(|((a, _), (b, _))| a.duration.abs_diff(b.duration)).sum();
        let moved = new.iter().zip(week).filter(|((a, _), (b, _))| a.file != b.file).count();
        let score = (crowded(&new, &long, tired), stretch, moved);
        if score.0 < now && (best.1.is_none() || score < best.0) {
            best = (score, Some(new));
        }
    });
    best.1
}

/// Every order of `items`, at most 7! for a week.
fn permute(items: &mut [usize], at: usize, visit: &mut impl FnMut(&[usize])) {
    if at == items.len() {
        return visit(items);
    }
    for i in at..items.len() {
        items.swap(at, i);
        permute(items, at + 1, visit);
        items.swap(at, i);
    }
}

fn fixed(w: &WorkoutInfo, locked: &HashSet<String>) -> bool {
    w.linked || locked.contains(&w.file)
}

/// The better days for one week, or nothing if it is fine or not ours to judge: more workouts than
/// days, or days outside Monday to Sunday.
fn week_days<'a>(rides: &[&'a WorkoutInfo], tired: bool, locked: &HashSet<String>) -> Vec<(&'a WorkoutInfo, u32)> {
    let mut week: Vec<(&WorkoutInfo, u32)> = rides.iter().filter_map(|w| Some((*w, w.day.filter(|d| (1..=7).contains(d))?))).collect();
    if week.len() != rides.len() || rides.is_empty() || rides.len() > 7 {
        return vec![];
    }
    let shared = |day: u32| rides.iter().filter(|w| w.day == Some(day)).count() > 1;
    let (undated, dated): (Vec<_>, Vec<_>) = week.iter().copied().partition(|(w, day)| shared(*day) && !fixed(w, locked));
    if !undated.is_empty() {
        let undated: Vec<&WorkoutInfo> = undated.into_iter().map(|(w, _)| w).collect();
        let taken = dated.iter().map(|(_, day)| *day).collect();
        week = dated;
        week.extend(spread(&undated, rides.len(), taken));
    }
    // An order or weekday in the titles is the coach's choice, hard days in a row included.
    if stated_order(rides).is_none() && rides.iter().all(|w| named_days(&w.title).is_empty()) {
        if let Some(better) = trade(&week, tired, locked) {
            week = better;
        }
    }
    week
}

/// The moves that balance `plan`. None of them touches a workout in `locked`.
pub fn moves(plan: &Plan, locked: &HashSet<String>) -> Vec<Change> {
    let mut weeks: BTreeMap<u32, Vec<&WorkoutInfo>> = BTreeMap::new();
    for w in &plan.workouts {
        if let Some(week) = w.week {
            weeks.entry(week).or_default().push(w);
        }
    }
    let mut out = vec![];
    let mut tired_after = None; // the last week whose Sunday was hard or long
    for (week, rides) in weeks {
        let tired = week > 0 && tired_after == Some(week - 1);
        let mut days = week_days(&rides, tired, locked);
        let long = longest(&days);
        if days.iter().any(|(w, day)| *day == 7 && (hard(w) || Some(&w.file) == long.as_ref())) {
            tired_after = Some(week);
        }
        days.sort_by_key(|(_, day)| *day);
        out.extend(days.into_iter().filter(|(w, day)| w.day != Some(*day)).map(|(w, day)| Change::Move {
            file: w.file.clone(),
            week,
            day,
        }));
    }
    out
}

/// The plan as the rider may change it, with the files their data and other riders' data lock.
fn open(store: &Store, root: &Path, id: &str) -> Result<(Plan, HashSet<String>), String> {
    let lib = library::Cache::default().read(root);
    let plan = lib.plans.into_iter().find(|p| p.id == id).ok_or("The plan is no longer in the workouts folder.")?;
    let riders = store.profiles()?;
    if riders.iter().any(|p| p["plans"][id]["finishedAt"].is_string()) {
        return Err("A finished plan can't be changed.".into());
    }
    Ok((plan, plan_edit::locked(&riders)))
}

/// What rebalancing would do: the moves and every changed week as it would look. Saves nothing.
pub fn preview(store: &Store, id: &str) -> Result<Value, String> {
    let (plan, locked) = open(store, &store.zwo_dir(), id)?;
    let changes = moves(&plan, &locked);
    if changes.is_empty() {
        return Ok(json!({ "moves": [], "weeks": [] }));
    }
    plan_edit::plan(&plan, &changes, &locked)?;
    let target: BTreeMap<&str, u32> =
        changes.iter().filter_map(|c| if let Change::Move { file, day, .. } = c { Some((file.as_str(), *day)) } else { None }).collect();
    let mut weeks: BTreeMap<u32, Vec<(u32, Value)>> = BTreeMap::new();
    for w in &plan.workouts {
        let (Some(week), Some(from)) = (w.week, w.day) else { continue };
        let day = target.get(w.file.as_str()).copied().unwrap_or(from);
        let row = json!({ "file": w.file, "title": w.title, "duration": w.duration, "tss": w.tss, "from": from, "day": day });
        weeks.entry(week).or_default().push((day, row));
    }
    weeks.retain(|_, rides| rides.iter().any(|(_, r)| r["from"] != r["day"]));
    let weeks: Vec<Value> = weeks
        .into_iter()
        .map(|(week, mut rides)| {
            rides.sort_by_key(|(day, _)| *day);
            json!({ "week": week, "workouts": rides.into_iter().map(|(_, r)| r).collect::<Vec<_>>() })
        })
        .collect();
    let moves: Vec<Value> = changes
        .iter()
        .filter_map(
            |c| if let Change::Move { file, week, day } = c { Some(json!({ "file": file, "week": week, "day": day })) } else { None },
        )
        .collect();
    Ok(json!({ "moves": moves, "weeks": weeks }))
}

/// Save exactly the moves the rider saw. Everything is checked again: files and progress may have
/// changed since, and the riders' data is read once more right before the files get their names.
pub fn save(store: &Store, id: &str, moves: Vec<Move>) -> Result<(), String> {
    let root = store.zwo_dir();
    let (plan, locked) = open(store, &root, id)?;
    let changes: Vec<Change> = moves.into_iter().map(|m| Change::Move { file: m.file, week: m.week, day: m.day }).collect();
    let edit = plan_edit::plan(&plan, &changes, &locked)?;
    let recheck = || edit.still_free(&store.profiles()?);
    plan_edit::apply(&root, &edit, recheck, |_| Err("Rebalancing removes nothing".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// (day, title, minutes, TSS); the file names follow from them.
    type Ride = (u32, &'static str, u32, u32);

    fn plan_of(weeks: &[&[Ride]]) -> Plan {
        let workouts = weeks
            .iter()
            .enumerate()
            .flat_map(|(i, rides)| rides.iter().map(move |r| (i as u32 + 1, r)))
            .map(|(week, &(day, title, minutes, tss))| WorkoutInfo {
                built: false,
                linked: false,
                file: format!("P/Week{week:02}_Day{day:02}_{}.zwo", title.replace(' ', "_")),
                week: Some(week),
                day: Some(day),
                title: title.into(),
                name: title.into(),
                duration: minutes * 60,
                tss,
                zone: 2,
                zone_time: [0; 5],
                profile: vec![],
            })
            .collect::<Vec<_>>();
        Plan {
            id: "P".into(),
            name: "P".into(),
            parent: None,
            count: workouts.len(),
            weeks: None,
            duration: 0,
            kind: "plan",
            description: None,
            source: None,
            workouts,
        }
    }

    /// Week 1 after rebalancing, in day order; the result needs no second round.
    fn balanced(rides: &[Ride], locked: &[&str]) -> Vec<(u32, String)> {
        let mut plan = plan_of(&[rides, &[(2, "Other", 60, 40)]]);
        let locked = plan.workouts.iter().filter(|w| locked.contains(&w.title.as_str())).map(|w| w.file.clone()).collect();
        let changes = moves(&plan, &locked);
        if !changes.is_empty() {
            plan_edit::plan(&plan, &changes, &locked).expect("the edit accepts every proposal");
        }
        for c in &changes {
            let Change::Move { file, week, day } = c else { panic!("only moves") };
            let w = plan.workouts.iter_mut().find(|w| w.file == *file).unwrap();
            assert_eq!(w.week, Some(*week), "a workout stays in its week");
            w.day = Some(*day);
        }
        assert!(moves(&plan, &locked).is_empty(), "a balanced plan stays as it is");
        let mut out: Vec<_> = plan.workouts.iter().filter(|w| w.week == Some(1)).map(|w| (w.day.unwrap(), w.title.clone())).collect();
        out.sort();
        out
    }

    fn days(out: &[(u32, String)]) -> Vec<(u32, &str)> {
        out.iter().map(|(d, t)| (*d, t.as_str())).collect()
    }

    #[test]
    fn a_week_on_day_one_is_spread_by_load() {
        let week = [(1, "Easy", 30, 20), (1, "Hard", 60, 90), (1, "Long", 120, 85), (1, "Medium", 60, 65)];
        assert_eq!(days(&balanced(&week, &[])), [(2, "Hard"), (3, "Easy"), (5, "Medium"), (7, "Long")]);
    }

    #[test]
    fn the_order_in_the_titles_is_kept() {
        let week = [(1, "1. Long", 120, 120), (1, "2. Easy", 30, 20), (1, "3. Hard", 60, 90)];
        assert_eq!(days(&balanced(&week, &[])), [(2, "1. Long"), (4, "2. Easy"), (7, "3. Hard")]);
        let week = [(1, "#100-DPC B", 60, 90), (1, "#99-DPC A", 60, 90)];
        assert_eq!(days(&balanced(&week, &[])), [(2, "#99-DPC A"), (5, "#100-DPC B")]);
        // "#8" and "15.9" are names
        let week = [(1, "#8", 120, 90), (1, "15.9", 60, 50)];
        assert_eq!(days(&balanced(&week, &[])), [(2, "15.9"), (5, "#8")]);
    }

    #[test]
    fn weekdays_in_titles_are_used() {
        let week =
            [(1, "2. TUE Test", 60, 60), (1, "4. THU Tempo", 60, 60), (1, "6. SAT or SUN Race", 60, 60), (1, "7. SAT or SUN Free", 60, 60)];
        let out = balanced(&week, &[]);
        assert_eq!(days(&out), [(2, "2. TUE Test"), (4, "4. THU Tempo"), (6, "6. SAT or SUN Race"), (7, "7. SAT or SUN Free")]);
        assert!(named_days("Midnight Sun").is_empty());
        assert_eq!(named_days("LONG) SATURDAY OR SUNDAY"), [6, 7]);
    }

    #[test]
    fn hard_rides_trade_places_with_easy_ones() {
        // The shorter easy ride next to it moves; the long ride and the riding days stay.
        let week = [(1, "Easy", 45, 30), (2, "Threshold", 90, 110), (3, "VO2", 90, 115), (4, "Spin", 45, 25), (7, "Long", 150, 110)];
        assert_eq!(days(&balanced(&week, &[])), [(1, "Easy"), (2, "Threshold"), (3, "Spin"), (4, "VO2"), (7, "Long")]);
    }

    #[test]
    fn a_hard_monday_waits_after_a_long_sunday() {
        let week: &[Ride] = &[(1, "Hard", 60, 80), (3, "Easy", 60, 45), (7, "Long", 120, 90)];
        let plan = plan_of(&[week, week]);
        // Week 1 follows nothing, so only week 2 changes.
        let changed: Vec<(String, u32, u32)> = moves(&plan, &HashSet::new())
            .into_iter()
            .map(|c| if let Change::Move { file, week, day } = c { (file, week, day) } else { panic!("only moves") })
            .collect();
        assert_eq!(changed, [("P/Week02_Day03_Easy.zwo".into(), 2, 1), ("P/Week02_Day01_Hard.zwo".into(), 2, 3)]);
    }

    #[test]
    fn a_week_that_cannot_improve_or_is_the_coachs_choice_stays() {
        for week in [
            &[(2, "Hard", 60, 80), (3, "Harder", 60, 90), (7, "Long", 120, 90)][..],
            &[(2, "1. Hard", 60, 80), (3, "2. Harder", 60, 90), (5, "3. Easy", 60, 40), (7, "4. Long", 120, 90)],
            &[(2, "Day 1", 60, 80), (3, "Day 2", 60, 90), (5, "Day 3", 60, 40), (7, "Day 4", 120, 90)],
            &[(2, "Hard", 60, 80), (4, "Easy", 60, 40), (7, "Long", 120, 90)],
        ] {
            assert_eq!(days(&balanced(week, &[])), week.iter().map(|r| (r.0, r.1)).collect::<Vec<_>>());
        }
    }

    #[test]
    fn ridden_workouts_stay_and_the_rest_moves_around_them() {
        let week = [(1, "Easy", 30, 20), (1, "Hard", 60, 90), (1, "Long", 120, 85), (1, "Medium", 60, 65)];
        assert_eq!(days(&balanced(&week, &["Hard"])), [(1, "Hard"), (3, "Easy"), (5, "Medium"), (7, "Long")]);
        let week = [(2, "Threshold", 60, 80), (3, "VO2", 60, 85), (5, "Easy", 60, 40), (7, "Long", 120, 90)];
        assert_eq!(days(&balanced(&week, &["Threshold", "VO2"])), [(2, "Threshold"), (3, "VO2"), (5, "Easy"), (7, "Long")]);
        assert_eq!(days(&balanced(&week, &["Threshold"])), [(2, "Threshold"), (3, "Easy"), (5, "VO2"), (7, "Long")]);
    }

    #[test]
    fn weeks_that_do_not_fit_a_week_are_left_alone() {
        let nine: Vec<Ride> = ["A1", "B1", "C1", "D1", "E1", "F1", "G1", "H1", "I1"].map(|t| (1, t, 60, 80)).to_vec();
        let long_week = [(8, "A1", 60, 80), (8, "B1", 60, 80)];
        for week in [&nine[..], &long_week] {
            assert!(moves(&plan_of(&[week]), &HashSet::new()).is_empty());
        }
    }

    #[test]
    fn preview_and_save_use_the_riders_library_and_progress() {
        let base = std::env::temp_dir().join(format!("zt-rebalance-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (data, lib) = (base.join("data"), base.join("lib"));
        std::fs::create_dir_all(lib.join("P")).unwrap();
        for (file, secs) in
            [("Week01_Day01_A.zwo", 1800), ("Week01_Day01_B.zwo", 3600), ("Week01_Day01_C.zwo", 7200), ("Week02_Day01_D.zwo", 3600)]
        {
            let xml = format!(
                r#"<workout_file><name>{file}</name><workout><SteadyState Duration="{secs}" Power="0.7"/></workout></workout_file>"#
            );
            std::fs::write(lib.join("P").join(file), xml).unwrap();
        }
        let store = Store::new(&data);
        store.set_setting("zwoDir", json!(lib.display().to_string())).unwrap();
        let mut rider = store.active_profile();
        rider["plans"] =
            json!({ "P": { "startedAt": "2026-01-01T00:00:00Z", "entries": { "P/Week01_Day01_A.zwo": { "status": "done" } } } });
        store.save_profile(rider.clone()).unwrap();
        let names = || {
            let mut n: Vec<_> = std::fs::read_dir(lib.join("P")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
            n.sort();
            n
        };

        let shown = preview(&store, "P").unwrap();
        assert_eq!(names()[1], "Week01_Day01_B.zwo", "a preview saves nothing");
        assert_eq!(shown["weeks"].as_array().unwrap().len(), 1, "only changed weeks");
        assert_eq!(shown["weeks"][0]["workouts"][0]["title"], "A");
        let confirmed = || -> Vec<Move> { serde_json::from_value(shown["moves"].clone()).unwrap() };

        // B is ridden while the dialog is open: nothing changes
        let before = rider.clone();
        rider["plans"]["P"]["entries"]["P/Week01_Day01_B.zwo"] = json!({ "status": "done" });
        store.save_profile(rider.clone()).unwrap();
        assert!(save(&store, "P", confirmed()).unwrap_err().contains("can't be changed"));
        assert_eq!(names()[1], "Week01_Day01_B.zwo");

        store.save_profile(before).unwrap();
        save(&store, "P", confirmed()).unwrap();
        assert_eq!(names(), ["Week01_Day01_A.zwo", "Week01_Day04_B.zwo", "Week01_Day07_C.zwo", "Week02_Day01_D.zwo"]);
        assert_eq!(preview(&store, "P").unwrap()["moves"], json!([]));

        rider["plans"]["P"]["finishedAt"] = json!("2026-02-01T00:00:00Z");
        store.save_profile(rider).unwrap();
        assert!(preview(&store, "P").unwrap_err().contains("finished"));
        assert!(preview(&store, "../P").is_err());
        let _ = std::fs::remove_dir_all(base);
    }
}
