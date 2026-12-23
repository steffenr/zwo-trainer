//! The MCP tools over the rider's data. Every tool returns compact JSON; a bad argument is a
//! tool error (`CallError::Failed`) an assistant can read, an unknown name is a protocol error.
//!
//! Reads go through `Context` (state.json + the workouts folder, the same files the app uses);
//! writes exist only while the rider allows them in Settings and are atomic and path-checked.

use serde_json::{json, Value};

use crate::library::{self, Library};
use crate::mcp::edit::{self, Change};
use crate::mcp::protocol::{CallError, Handler};
use crate::mcp::{Context, ACCESS_OFF};
use crate::state::McpAccess;
use crate::zwo;

/// Shown for a write tool while changes are off (a client may still list it from earlier).
const WRITES_OFF: &str = "Changes are off. Allow them in zwoTrainer: Settings → App → AI assistants.";
const EDITS_OFF: &str = "Changing existing plans is off. Allow it in zwoTrainer: Settings → App → AI assistants.";
const WRITE_TOOLS: [&str; 3] = ["add_workout", "set_next_workout", "create_plan"];
/// Longest plan create_plan writes, like the app's plan builder.
const MAX_PLAN_WEEKS: u32 = edit::MAX_WEEK;

/// Where the permissions come from.
pub enum Gate {
    /// The rider's choice in Settings, read again on every request, so turning access or changes
    /// off applies to an assistant that is already connected.
    Settings,
    /// Fixed for tests: access on, changes as given, changes to existing plans only with both.
    #[cfg_attr(not(test), allow(dead_code))]
    Fixed { write: bool, edit: bool },
}

pub struct Tools {
    ctx: Context,
    cache: library::Cache,
    gate: Gate,
}

impl Tools {
    pub fn new(ctx: Context, gate: Gate) -> Self {
        Self { ctx, cache: library::Cache::default(), gate }
    }

    fn access(&self) -> McpAccess {
        match self.gate {
            Gate::Settings => self.ctx.access(),
            Gate::Fixed { write, edit } => McpAccess { enabled: true, write, edit: write && edit },
        }
    }

    fn scan(&mut self) -> Result<Library, String> {
        let root = self.ctx.library_root()?;
        let lib = self.cache.read(&root);
        if !lib.exists {
            return Err(format!("Workouts folder not found: {}", lib.root));
        }
        Ok(lib)
    }

    /// The tools to offer now: the write tools only while changes are allowed.
    pub fn catalog(&self) -> Vec<Value> {
        self.catalog_for(self.access())
    }

    /// The tools `access` allows; a write tool's schema is looked up with writes on, so a call
    /// can say that changes are off instead of "unknown tool".
    fn catalog_for(&self, access: McpAccess) -> Vec<Value> {
        let mut tools = vec![
            tool(
                "list_workouts",
                "List the rider's workouts from the zwoTrainer library (plans, collections and loose files). \
                 Filters are optional; `duration` is in seconds. Mix of filters is ANDed.",
                &json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Case-insensitive text in the title, name or file path" },
                        "folder": { "type": "string", "description": "Plan or collection id (or name) to list only its workouts" },
                        "minMinutes": { "type": "integer", "minimum": 0, "description": "Shortest workout, in minutes" },
                        "maxMinutes": { "type": "integer", "minimum": 0, "description": "Longest workout, in minutes" },
                        "zone": { "type": "integer", "minimum": 1, "maximum": 5, "description": "Main training zone (1 recovery .. 5 VO2max)" },
                        "favoritesOnly": { "type": "boolean", "description": "Only the rider's favorite workouts" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 200, "description": "Maximum results (default 50)" }
                    }
                }),
            ),
            tool(
                "get_workout",
                "The full structure of one workout: segments with FTP-relative targets (p0/p1), \
                 duration, estimated TSS and seconds per zone. `file` is the library-relative path from list_workouts.",
                &json!({
                    "type": "object",
                    "properties": { "file": { "type": "string", "description": "Library-relative path, e.g. 'base-builder/Week01_Day01.zwo'" } },
                    "required": ["file"]
                }),
            ),
            tool(
                "list_plans",
                "All plans and collections in the library with the active rider's progress (done/skipped counts, started/finished).",
                &json!({ "type": "object", "properties": {} }),
            ),
            tool(
                "get_rider_profile",
                "The active rider: FTP, weight, W/kg, max heart rate, zone boundaries and their watts, \
                 personal bests, the last five FTP tests, the active plan and the queued next workout.",
                &json!({ "type": "object", "properties": {} }),
            ),
            tool(
                "list_rides",
                "Recent rides from the rider's history, newest first: duration ridden, average and normalised \
                 power, heart rate, cadence, TSS and completion. `doneDuration` is in seconds.",
                &json!({
                    "type": "object",
                    "properties": {
                        "limit": { "type": "integer", "minimum": 1, "maximum": 200, "description": "Maximum results (default 20)" },
                        "since": { "type": "string", "description": "Only rides at or after this ISO date, e.g. '2026-01-01'" },
                        "plan": { "type": "string", "description": "Only rides of this plan id" }
                    }
                }),
            ),
            tool(
                "get_ride_summary",
                "One ride from the history by its `at` timestamp (from list_rides), plus the planned workout's \
                 duration and TSS when it is still in the library, and the compliance (ridden TSS / planned TSS in %).",
                &json!({
                    "type": "object",
                    "properties": { "at": { "type": "string", "description": "ISO timestamp of the history entry" } },
                    "required": ["at"]
                }),
            ),
            tool(
                "get_plan_progress",
                "Progress of one plan: done/skipped/total, the next workout and every completed entry. Defaults to the active plan.",
                &json!({
                    "type": "object",
                    "properties": { "plan": { "type": "string", "description": "Plan id or name (default: the active plan)" } }
                }),
            ),
        ];
        if access.write {
            tools.push(tool(
                "add_workout",
                "Save a new ZWO workout into the workouts folder (default 'My Workouts'; pass a folder like \
                 'My Workouts/AI' to group them, not a plan's folder - use create_plan for a plan). The XML is validated with the \
                 app's parser and saved under a free file name - nothing is overwritten. The open app shows it within a second.",
                &json!({
                    "type": "object",
                    "properties": {
                        "xml": { "type": "string", "description": "The complete ZWO XML document" },
                        "folder": { "type": "string", "description": "Library-relative folder (default 'My Workouts')" }
                    },
                    "required": ["xml"]
                }),
            ));
            tools.push(tool(
                "set_next_workout",
                "Queue one workout for the next session (shown on Home) with `file`, or empty the queue with `clear`. \
                 Use it while the app is closed: a running app would overwrite the change.",
                &json!({
                    "type": "object",
                    "properties": {
                        "file": { "type": "string", "description": "Library-relative workout path" },
                        "clear": { "type": "boolean", "description": "true empties the queue; don't pass `file` then" }
                    }
                }),
            ));
            tools.push(tool(
                "create_plan",
                "Create a new training plan: one new top-level folder with every workout in it, named WeekNN_DayNN_<title>.zwo \
                 so the app lists it under Plans with week and day labels. Give at least two weeks, numbered from 1 without gaps, \
                 and at most one workout per week and day. Each XML is validated like add_workout. The plan appears complete or \
                 not at all, and an existing folder is never changed - choose a new name. The open app shows it within a second.",
                &json!({
                    "type": "object",
                    "properties": {
                        "name": { "type": "string", "description": "Plan and folder name, e.g. 'Marathon Prep 4wk' (up to 55 characters, no / \\ : * ? \" < > |)" },
                        "description": { "type": "string", "description": "Optional Markdown overview shown on the plan page (saved as README.md)" },
                        "workouts": {
                            "type": "array",
                            "description": "Every session of the plan",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "week": { "type": "integer", "minimum": 1, "maximum": MAX_PLAN_WEEKS },
                                    "day": { "type": "integer", "minimum": 1, "maximum": 7, "description": "Day of the week, 1 = first training day" },
                                    "xml": { "type": "string", "description": "The complete ZWO XML document" }
                                },
                                "required": ["week", "day", "xml"]
                            }
                        }
                    },
                    "required": ["name", "workouts"]
                }),
            ));
        }
        if access.edit {
            tools.push(tool(
                "edit_plan",
                "Change an existing training plan: move, replace, add or remove workouts, all in one call and all or nothing. \
                 Call it with `dryRun: true` first, show the rider the resulting schedule and ask before saving. Workouts a rider \
                 has completed, skipped, ridden, favorited or queued are locked, and progress is kept. Each moved or added workout \
                 needs a free day. Replaced and removed files go to the Trash. Don't save while the rider is riding.",
                &json!({
                    "type": "object",
                    "properties": {
                        "plan": { "type": "string", "description": "Plan id or name" },
                        "changes": {
                            "type": "array",
                            "description": "What to change, at most one change per workout. move: file, week, day. replace: file, xml. add: week, day, xml. remove: file.",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "action": { "type": "string", "enum": ["move", "replace", "add", "remove"] },
                                    "file": { "type": "string", "description": "The workout's path from list_workouts" },
                                    "week": { "type": "integer", "minimum": 0, "description": "New week; some plans start at 0" },
                                    "day": { "type": "integer", "minimum": 1, "maximum": 7 },
                                    "xml": { "type": "string", "description": "The complete ZWO XML document" }
                                },
                                "required": ["action"]
                            }
                        },
                        "dryRun": { "type": "boolean", "description": "true returns the resulting schedule without saving (default false)" }
                    },
                    "required": ["plan", "changes"]
                }),
            ));
        }
        tools
    }

    pub fn call(&mut self, name: &str, args: &Value) -> Result<Value, CallError> {
        let access = self.access();
        let all = self.catalog_for(McpAccess { enabled: true, write: true, edit: true });
        let Some(spec) = all.into_iter().find(|t| t["name"] == name) else { return Err(CallError::UnknownTool) };
        if !access.enabled {
            return Err(CallError::Failed(ACCESS_OFF.into()));
        }
        if !access.write && WRITE_TOOLS.contains(&name) {
            return Err(CallError::Failed(WRITES_OFF.into()));
        }
        if !access.edit && name == "edit_plan" {
            return Err(CallError::Failed(EDITS_OFF.into()));
        }
        known_args(&spec, args).map_err(CallError::Failed)?;
        let out = match name {
            "list_workouts" => self.list_workouts(args),
            "get_workout" => self.get_workout(args),
            "list_plans" => self.list_plans(args),
            "get_plan_progress" => self.get_plan_progress(args),
            "get_rider_profile" => self.get_rider_profile(args),
            "list_rides" => self.list_rides(args),
            "get_ride_summary" => self.get_ride_summary(args),
            "add_workout" => self.add_workout(args),
            "set_next_workout" => self.set_next_workout(args),
            "create_plan" => self.create_plan(args),
            "edit_plan" => self.edit_plan(args),
            _ => return Err(CallError::UnknownTool),
        };
        out.map_err(CallError::Failed)
    }

    fn list_workouts(&mut self, args: &Value) -> Result<Value, String> {
        let lib = self.scan()?;
        let profile = self.ctx.profile()?;
        let favorites: Vec<String> =
            profile["favorites"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
        let query = opt_str(args, "query")?.map(|s| s.to_lowercase());
        let folder = opt_str(args, "folder")?.map(|s| s.to_lowercase());
        let (min, max) = (opt_u32(args, "minMinutes")?, opt_u32(args, "maxMinutes")?);
        let zone = opt_u32(args, "zone")?;
        let favorites_only = opt_bool(args, "favoritesOnly")?.unwrap_or(false);
        let limit = opt_u32(args, "limit")?.map_or(50, |n| n.clamp(1, 200)) as usize;

        let mut entries: Vec<(&library::WorkoutInfo, Option<&library::Plan>)> = lib.singles.iter().map(|w| (w, None)).collect();
        entries.extend(lib.plans.iter().flat_map(|p| p.workouts.iter().map(move |w| (w, Some(p)))));

        let mut out = vec![];
        for (w, plan) in entries {
            if let Some(q) = &query {
                let hit = [&w.title, &w.name, &w.file].iter().any(|s| s.to_lowercase().contains(q));
                if !hit {
                    continue;
                }
            }
            if let Some(f) = &folder {
                let in_folder = plan.is_some_and(|p| p.id.to_lowercase() == *f || p.name.to_lowercase() == *f);
                if !in_folder {
                    continue;
                }
            }
            let minutes = w.duration / 60;
            if min.is_some_and(|m| minutes < m) || max.is_some_and(|m| minutes > m) {
                continue;
            }
            if zone.is_some_and(|z| u32::from(w.zone) != z) {
                continue;
            }
            let favorite = favorites.contains(&w.file);
            if favorites_only && !favorite {
                continue;
            }
            out.push(json!({
                "file": w.file, "title": w.title, "plan": plan.map(|p| p.name.clone()),
                "duration": w.duration, "tss": w.tss, "zone": w.zone, "favorite": favorite,
            }));
            if out.len() >= limit {
                break;
            }
        }
        Ok(json!({ "count": out.len(), "workouts": out }))
    }

    fn get_workout(&mut self, args: &Value) -> Result<Value, String> {
        let file = req_str(args, "file")?;
        let root = self.ctx.library_root()?;
        let plan = self.scan()?.plans.iter().find(|p| p.workouts.iter().any(|w| w.file == file)).map(|p| p.name.clone());
        let loaded = library::load(&root, &file)?;
        let profile = self.ctx.profile()?;
        let ftp = profile["settings"]["ftp"].as_f64().unwrap_or(250.0);
        Ok(json!({
            "file": loaded.file,
            "title": loaded.title,
            "plan": plan,
            "week": loaded.week,
            "day": loaded.day,
            "ftp": ftp,
            "tss": zwo::estimate_tss(&loaded.workout.segments),
            "zoneTime": zwo::zone_seconds(&loaded.workout.segments),
            "workout": serde_json::to_value(&loaded.workout).map_err(|e| e.to_string())?,
        }))
    }

    fn list_plans(&mut self, _args: &Value) -> Result<Value, String> {
        let lib = self.scan()?;
        let profile = self.ctx.profile()?;
        let plans: Vec<Value> = lib
            .plans
            .iter()
            .map(|p| {
                let ps = &profile["plans"][&p.id];
                let (mut done, mut skipped) = (0, 0);
                for w in &p.workouts {
                    match ps["entries"][&w.file]["status"].as_str() {
                        Some("done") => done += 1,
                        Some("skipped") => skipped += 1,
                        _ => {}
                    }
                }
                json!({
                    "id": p.id, "name": p.name, "kind": p.kind, "source": p.source, "weeks": p.weeks, "count": p.count,
                    "duration": p.duration, "started": ps["startedAt"], "finished": ps["finishedAt"],
                    "done": done, "skipped": skipped,
                })
            })
            .collect();
        Ok(json!({ "activePlan": profile["activePlan"], "plans": plans }))
    }

    fn get_rider_profile(&mut self, _args: &Value) -> Result<Value, String> {
        let p = self.ctx.profile()?;
        let ftp = p["settings"]["ftp"].as_f64().unwrap_or(250.0);
        let weight = p["settings"]["weight"].as_f64().unwrap_or(0.0);
        let zones: Vec<f64> = p["settings"]["zones"].as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()).unwrap_or_default();
        let active = match p["activePlan"].as_str() {
            Some(id) => {
                let name = self.scan().ok().and_then(|l| l.plans.into_iter().find(|pl| pl.id == id)).map(|pl| pl.name);
                json!({ "id": id, "name": name })
            }
            None => Value::Null,
        };
        let tests: Vec<Value> = p["tests"]
            .as_array()
            .map(|a| {
                // stored newest first
                a.iter()
                    .take(5)
                    .map(|t| {
                        json!({
                            "at": t["at"], "protocol": t["protocol"], "ftp": t["ftp"],
                            "prevFtp": t["prevFtp"], "vo2": t["vo2"], "accepted": t["accepted"],
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!({
            "name": p["name"],
            "ftp": ftp,
            "weightKg": p["settings"]["weight"],
            "wPerKg": if weight > 0.0 { json!((ftp / weight * 100.0).round() / 100.0) } else { Value::Null },
            "maxHr": p["settings"]["maxHr"],
            "zones": zones,
            "zoneWatts": zones.iter().map(|z| z * ftp / 100.0).collect::<Vec<f64>>(),
            "bests": p["settings"]["bests"],
            "tests": tests,
            "activePlan": active,
            "favorites": p["favorites"],
            "nextWorkout": if p["nextWorkout"]["file"].is_string() { p["nextWorkout"].clone() } else { Value::Null },
        }))
    }

    fn list_rides(&mut self, args: &Value) -> Result<Value, String> {
        let p = self.ctx.profile()?;
        let limit = opt_u32(args, "limit")?.map_or(20, |n| n.clamp(1, 200)) as usize;
        let since = opt_str(args, "since")?;
        let plan = opt_str(args, "plan")?;
        let rides: Vec<Value> = p["history"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter(|h| since.as_ref().is_none_or(|s| h["at"].as_str().is_some_and(|at| at >= s.as_str())))
                    .filter(|h| plan.as_ref().is_none_or(|pl| h["plan"].as_str() == Some(pl.as_str())))
                    .take(limit)
                    .map(|h| pick(h, &RIDE_FIELDS))
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!({ "count": rides.len(), "rides": rides }))
    }

    fn get_ride_summary(&mut self, args: &Value) -> Result<Value, String> {
        let at = req_str(args, "at")?;
        let p = self.ctx.profile()?;
        let history = p["history"].as_array().cloned().unwrap_or_default();
        let ride = history.iter().find(|h| h["at"].as_str() == Some(at.as_str())).ok_or_else(|| {
            let times: Vec<&str> = history.iter().filter_map(|h| h["at"].as_str()).take(10).collect();
            format!("Unknown ride: {at}. Available: {}", times.join(", "))
        })?;
        // The workout it rode, when it is still in the library, and how the TSS compares.
        let mut planned = Value::Null;
        let mut ratio = Value::Null;
        if let (Some(file), Ok(root)) = (ride["file"].as_str(), self.ctx.library_root()) {
            if let Ok(loaded) = library::load(&root, file) {
                let tss = zwo::estimate_tss(&loaded.workout.segments);
                planned = json!({ "duration": loaded.workout.duration, "tss": tss });
                ratio = compliance(ride["tss"].as_f64(), tss);
            }
        }
        let mut out = pick(ride, &RIDE_FIELDS);
        for k in ["file", "startedAt", "planDuration", "kj", "distanceKm"] {
            out[k] = ride[k].clone();
        }
        out["planned"] = planned;
        out["compliance"] = ratio;
        Ok(out)
    }

    /// Save a ZWO the assistant wrote: validated, atomically published, never overwritten.
    fn add_workout(&mut self, args: &Value) -> Result<Value, String> {
        let xml = req_str(args, "xml")?;
        let folder = opt_str(args, "folder")?.filter(|f| !f.is_empty()).unwrap_or_else(|| crate::builder::FOLDER.to_string());
        let workout = check_workout(&xml)?;
        let root = self.ctx.library_root()?;
        let dir = library::inside_root(&root, &folder)?;
        let folder = library::rel_string(std::path::Path::new(&folder));
        if folder.split('/').any(|part| part.starts_with('.')) {
            return Err("zwoTrainer doesn't show folders starting with a dot".into());
        }
        // Another workout in a plan would change its length and the rider's progress.
        let (lib, profile) = (self.scan()?, self.ctx.profile()?);
        let started = |id: &str| profile["activePlan"] == id || profile["plans"][id].is_object();
        if lib.plans.iter().any(|p| p.id.eq_ignore_ascii_case(&folder) && (p.kind == "plan" || started(&p.id))) {
            return Err(format!("`{folder}` is a plan. Use another folder, e.g. 'My Workouts/AI', or create_plan for a new plan."));
        }
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let name = crate::builder::filename(&workout.name);
        let base = if name.trim_matches('_').is_empty() { "ai-workout".to_string() } else { name };
        let stem = crate::free_stem(&dir, &base, &[".zwo"]);
        let final_path = dir.join(format!("{stem}.zwo"));
        // Per process: a second server adding the same title must not share (and truncate) it.
        let tmp = dir.join(format!(".{stem}.{}.zwo.tmp", std::process::id()));
        let staged = std::fs::File::create(&tmp).and_then(|mut f| {
            use std::io::Write;
            f.write_all(xml.as_bytes())?;
            f.sync_all()
        });
        if let Err(e) = staged {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("{}: {e}", tmp.display()));
        }
        if let Err(e) = crate::publish::publish_new(&tmp, &final_path) {
            let _ = std::fs::remove_file(&tmp);
            if !crate::publish::unsupported(&e) {
                return Err(format!("{}: {e}", final_path.display()));
            }
            // No exclusive rename on this filesystem: create the file exclusively instead.
            let written = std::fs::OpenOptions::new().write(true).create_new(true).open(&final_path).and_then(|mut f| {
                use std::io::Write;
                f.write_all(xml.as_bytes())?;
                f.sync_all()
            });
            written.map_err(|e| format!("{}: {e}", final_path.display()))?;
        }
        let rel = final_path.strip_prefix(&root).map_err(|e| e.to_string())?;
        Ok(json!({
            "file": library::rel_string(rel),
            "title": workout.name,
            "duration": workout.duration,
            "tss": zwo::estimate_tss(&workout.segments),
        }))
    }

    /// A new plan folder with every workout, published in one step like the app's plan builder
    /// (plan.rs): staged in a hidden folder, which the scanner and the folder watch ignore, then
    /// renamed into place without replacing anything. Adding to an existing folder is add_workout's
    /// job, and it refuses plans, so only edit_plan changes a plan under a rider's progress.
    fn create_plan(&mut self, args: &Value) -> Result<Value, String> {
        let name = req_str(args, "name")?;
        if !crate::plan::valid_name(&name) {
            return Err("Choose a plan name of up to 55 characters without / \\ : * ? \" < > |, e.g. 'Marathon Prep 4wk'.".into());
        }
        let description = opt_str(args, "description")?.filter(|d| !d.trim().is_empty());
        if description.as_ref().is_some_and(|d| d.len() > library::MAX_DESCRIPTION || d.contains('\0')) {
            return Err(format!("The description must be text of up to {} KB", library::MAX_DESCRIPTION / 1024));
        }
        let items = args.get("workouts").and_then(Value::as_array).ok_or("`workouts` must be a list of { week, day, xml }")?;
        let max = MAX_PLAN_WEEKS as usize * 7;
        if items.is_empty() || items.len() > max {
            return Err(format!("A plan has 1 to {max} workouts"));
        }
        let mut sessions = std::collections::BTreeMap::new();
        for (i, item) in items.iter().enumerate() {
            let at = |e: String| format!("Workout {}: {e}", i + 1);
            if let Some((k, _)) = item
                .as_object()
                .ok_or_else(|| at("must be an object { week, day, xml }".into()))?
                .iter()
                .find(|(k, _)| !["week", "day", "xml"].contains(&k.as_str()))
            {
                return Err(at(format!("unknown field `{k}`. Available: week, day, xml")));
            }
            let week = opt_u32(item, "week").map_err(at)?.ok_or_else(|| at("`week` is required".into()))?;
            let day = opt_u32(item, "day").map_err(at)?.ok_or_else(|| at("`day` is required".into()))?;
            if !(1..=MAX_PLAN_WEEKS).contains(&week) || !(1..=7).contains(&day) {
                return Err(at(format!("week must be 1 to {MAX_PLAN_WEEKS} and day 1 to 7")));
            }
            let xml = req_str(item, "xml").map_err(at)?;
            let workout = check_workout(&xml).map_err(at)?;
            if sessions.insert((week, day), (xml, workout)).is_some() {
                return Err(format!("Week {week} day {day} has two workouts. Give each day one workout."));
            }
        }
        let weeks: std::collections::BTreeSet<u32> = sessions.keys().map(|(w, _)| *w).collect();
        if weeks.len() < 2 {
            return Err("A plan spans at least two weeks. For single workouts use add_workout.".into());
        }
        if !weeks.iter().copied().eq(1..=weeks.len() as u32) {
            return Err("Number the weeks from 1 without gaps, so the plan's progress counts every week.".into());
        }
        let root = self.ctx.library_root()?;
        let lib = self.scan()?;
        let dest = library::inside_root(&root, &name)?;
        // Case-insensitive too: the folder may move to a case-insensitive disk, and riders read names, not bytes.
        if dest.symlink_metadata().is_ok() || lib.plans.iter().any(|p| p.id.eq_ignore_ascii_case(&name)) {
            return Err(format!("`{name}` already exists in the workouts folder. Choose another name."));
        }
        let staging = root.join(format!(".plan-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&staging).map_err(|e| format!("{}: {e}", staging.display()))?;
        let mut files = vec![];
        let staged = (|| -> std::io::Result<()> {
            // Marks the plan as AI-generated for the app's plan list (library::folder_source).
            write_new(&staging.join(library::FOLDER_META), "{\"source\":\"ai\"}\n")?;
            if let Some(d) = &description {
                write_new(&staging.join("README.md"), d)?;
            }
            for ((week, day), (xml, workout)) in &sessions {
                let file = edit::file_name(*week, *day, &edit::file_title(&workout.name));
                write_new(&staging.join(&file), xml)?;
                files.push(format!("{name}/{file}"));
            }
            crate::publish::publish_new(&staging, &dest)
        })();
        if let Err(e) = staged {
            let _ = std::fs::remove_dir_all(&staging);
            if dest.symlink_metadata().is_ok() {
                return Err(format!("`{name}` already exists in the workouts folder. Choose another name."));
            }
            return Err(format!("Couldn't save the plan in {}: {e}", root.display()));
        }
        let (duration, tss) = sessions.values().fold((0, 0), |(d, t), (_, w)| (d + w.duration, t + zwo::estimate_tss(&w.segments)));
        Ok(json!({ "plan": name, "weeks": weeks.len(), "workouts": files.len(), "duration": duration, "tss": tss, "files": files }))
    }

    /// Change the workouts of an existing plan (edit.rs). The riders' data is read again right
    /// before saving: the app may have stored a ride since.
    fn edit_plan(&mut self, args: &Value) -> Result<Value, String> {
        let sel = req_str(args, "plan")?;
        let items = args.get("changes").and_then(Value::as_array).ok_or("`changes` must be a list")?;
        let changes = items
            .iter()
            .enumerate()
            .map(|(i, item)| parse_change(item).map_err(|e| format!("Change {}: {e}", i + 1)))
            .collect::<Result<Vec<_>, _>>()?;
        let dry_run = opt_bool(args, "dryRun")?.unwrap_or(false);
        let root = self.ctx.library_root()?;
        let lib = self.scan()?;
        // An id is exact; plans in different folders can share a name.
        let named: Vec<&library::Plan> = lib.plans.iter().filter(|p| p.name.eq_ignore_ascii_case(&sel)).collect();
        let plan = match (lib.plans.iter().find(|p| p.id == sel), &named[..]) {
            (Some(p), _) => p,
            (None, [p]) => *p,
            (None, []) => return Err(format!("Unknown plan: {sel}")),
            (None, _) => {
                let ids: Vec<&str> = named.iter().map(|p| p.id.as_str()).collect();
                return Err(format!("Several plans are named {sel}. Pass one of these ids: {}", ids.join(", ")));
            }
        };
        let own = plan.id.split('/').next().is_some_and(|f| f.eq_ignore_ascii_case(crate::builder::FOLDER));
        if plan.kind != "plan" || own {
            return Err(format!("`{}` is not a plan. Only plans with at least two weeks can be edited.", plan.id));
        }
        let riders = self.ctx.profiles()?;
        if riders.iter().any(|p| p["plans"][&plan.id]["finishedAt"].is_string()) {
            return Err(format!("`{}` is finished and can't be changed.", plan.id));
        }
        let edit = edit::plan(plan, &changes, &edit::locked(&riders))?;
        if !dry_run {
            let recheck = || {
                let locked = edit::locked(&self.ctx.profiles()?);
                match edit.files().find(|f| locked.contains(f)) {
                    Some(f) => Err(format!("{f} was just completed, skipped, ridden, favorited or queued.")),
                    None => Ok(()),
                }
            };
            edit::apply(&root, &edit, recheck, to_trash)?;
        }
        Ok(json!({ "plan": plan.id, "saved": !dry_run, "changed": edit.changed, "schedule": edit.schedule }))
    }

    /// Queue (or clear) the workout for the next session in the active rider's profile.
    fn set_next_workout(&mut self, args: &Value) -> Result<Value, String> {
        let file = match (opt_str(args, "file")?, opt_bool(args, "clear")?.unwrap_or(false)) {
            (Some(f), false) => Some(f),
            (None, true) => None,
            _ => return Err("Pass either `file`, or `clear: true` to empty the queue".into()),
        };
        if let Some(f) = &file {
            let lib = self.scan()?;
            let known = lib.singles.iter().any(|w| &w.file == f) || lib.plans.iter().any(|p| p.workouts.iter().any(|w| &w.file == f));
            if !known {
                return Err(format!("Unknown workout: {f}"));
            }
        }
        // `updatedAt` stays: it would make every setting of this copy win the next sync. The queue
        // has its own time for that (sync::merge), also when it is emptied.
        let next = json!({ "file": file, "at": crate::state::now_iso() });
        self.ctx.update_profile(|p| p["nextWorkout"] = next.clone())?;
        Ok(json!({ "nextWorkout": if file.is_some() { next } else { Value::Null } }))
    }

    fn get_plan_progress(&mut self, args: &Value) -> Result<Value, String> {
        let profile = self.ctx.profile()?;
        let lib = self.scan()?;
        let sel = match opt_str(args, "plan")? {
            Some(p) => p,
            None => profile["activePlan"].as_str().ok_or("No active plan; pass `plan`")?.to_string(),
        };
        let plan =
            lib.plans.iter().find(|p| p.id == sel || p.name.eq_ignore_ascii_case(&sel)).ok_or_else(|| format!("Unknown plan: {sel}"))?;
        let ps = &profile["plans"][&plan.id];
        let (mut done, mut skipped) = (0, 0);
        let mut entries = vec![];
        let mut next = Value::Null;
        for w in &plan.workouts {
            let e = &ps["entries"][&w.file];
            if e.is_null() {
                if next.is_null() {
                    next = json!({ "file": w.file, "title": w.title });
                }
                continue;
            }
            match e["status"].as_str() {
                Some("done") => done += 1,
                Some("skipped") => skipped += 1,
                _ => {}
            }
            entries.push(json!({ "file": w.file, "title": w.title, "status": e["status"], "at": e["at"] }));
        }
        Ok(json!({
            "plan": { "id": plan.id, "name": plan.name },
            "startedAt": ps["startedAt"], "finishedAt": ps["finishedAt"],
            "done": done, "skipped": skipped, "total": plan.workouts.len(),
            "next": next, "entries": entries,
        }))
    }
}

impl Handler for Tools {
    fn tools(&mut self) -> Vec<Value> {
        self.catalog()
    }

    fn call(&mut self, name: &str, args: Value) -> Result<Value, CallError> {
        Tools::call(self, name, &args)
    }
}

/// What the assistant sees of a ride. History entries also hold local paths and upload records.
const RIDE_FIELDS: [&str; 12] =
    ["at", "title", "plan", "doneDuration", "avgPower", "np", "avgHr", "maxHr", "avgCadence", "tss", "status", "completed"];

/// Most power a step may ask for, as a fraction of FTP; the same limit as the builder's writer.
const MAX_POWER: f64 = 5.0;

/// A workout the app can show and ride: size and characters, the app's parser, at least one step
/// with a duration, power within the builder's limits. Shared by add_workout and create_plan.
fn check_workout(xml: &str) -> Result<zwo::Workout, String> {
    if xml.len() as u64 > library::MAX_ZWO_BYTES {
        return Err(format!("Workout is larger than {} MB", library::MAX_ZWO_BYTES / (1024 * 1024)));
    }
    if !crate::builder::valid_xml_text(xml) {
        return Err("Workout contains characters XML does not allow".into());
    }
    let workout = zwo::parse(xml)?;
    if workout.segments.is_empty() || workout.duration == 0 {
        return Err(
            "The workout has no steps with a duration, e.g. <workout><SteadyState Duration=\"600\" Power=\"0.7\"/></workout>".into()
        );
    }
    if workout.segments.iter().any(|s| [s.p0, s.p1].into_iter().flatten().any(|p| !(0.0..=MAX_POWER).contains(&p))) {
        return Err("Power must be between 0 and 5 (500 % of FTP), e.g. 0.9 for 90 %".into());
    }
    Ok(workout)
}

/// One entry of edit_plan's `changes`. A field the action doesn't use is an error, not ignored.
fn parse_change(item: &Value) -> Result<Change, String> {
    let fields = item.as_object().ok_or("must be an object with an `action`")?;
    let action = req_str(item, "action")?;
    let allowed: &[&str] = match action.as_str() {
        "move" => &["file", "week", "day"],
        "replace" => &["file", "xml"],
        "add" => &["week", "day", "xml"],
        "remove" => &["file"],
        _ => return Err("`action` must be move, replace, add or remove".into()),
    };
    if let Some(k) = fields.keys().find(|k| *k != "action" && !allowed.contains(&k.as_str())) {
        return Err(format!("{action} doesn't use `{k}`. It takes: {}", allowed.join(", ")));
    }
    let number = |key: &str| opt_u32(item, key)?.ok_or_else(|| format!("`{key}` is required"));
    let content = || {
        let xml = req_str(item, "xml")?;
        check_workout(&xml).map(|workout| (xml, workout))
    };
    Ok(match action.as_str() {
        "move" => Change::Move { file: req_str(item, "file")?, week: number("week")?, day: number("day")? },
        "replace" => {
            let (xml, workout) = content()?;
            Change::Replace { file: req_str(item, "file")?, xml, workout }
        }
        "add" => {
            let (xml, workout) = content()?;
            Change::Add { week: number("week")?, day: number("day")?, xml, workout }
        }
        _ => Change::Remove { file: req_str(item, "file")? },
    })
}

/// Move a folder to the Trash. On macOS not through the Finder, the crate's default: that would
/// ask for permission to control it, on behalf of the assistant that started this server.
#[cfg(not(test))]
fn to_trash(path: &std::path::Path) -> Result<(), String> {
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut ctx = trash::TrashContext::new();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx.delete(path).map_err(|e| format!("Could not move to Trash: {e}"))
}

/// Tests never fill the real Trash.
#[cfg(test)]
fn to_trash(path: &std::path::Path) -> Result<(), String> {
    std::fs::remove_dir_all(path).map_err(|e| e.to_string())
}

/// Write a file that must not exist yet, and flush it to disk.
pub(super) fn write_new(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create_new(path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()
}

fn pick(from: &Value, keys: &[&str]) -> Value {
    keys.iter().map(|k| ((*k).to_string(), from[*k].clone())).collect()
}

/// Reject argument names the tool doesn't have: ignoring a typo would run it with a default instead.
fn known_args(spec: &Value, args: &Value) -> Result<(), String> {
    let known = spec["inputSchema"]["properties"].as_object().expect("every tool has properties");
    match args.as_object().into_iter().flatten().find(|(k, _)| !known.contains_key(*k)) {
        Some((k, _)) => {
            let names: Vec<&str> = known.keys().map(String::as_str).collect();
            Err(format!("Unknown argument `{k}`. Available: {}", names.join(", ")))
        }
        None => Ok(()),
    }
}

fn tool(name: &str, description: &str, schema: &Value) -> Value {
    json!({ "name": name, "description": description, "inputSchema": schema })
}

/// Ridden TSS as a percentage of the planned TSS; null unless both are positive.
fn compliance(ridden: Option<f64>, planned: u32) -> Value {
    match ridden {
        Some(r) if r > 0.0 && planned > 0 => json!((r / f64::from(planned) * 100.0).round()),
        _ => Value::Null,
    }
}

// ---------------------------------------------------------------- arguments

fn opt_str(args: &Value, key: &str) -> Result<Option<String>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(format!("`{key}` must be a string")),
    }
}

fn req_str(args: &Value, key: &str) -> Result<String, String> {
    opt_str(args, key)?.ok_or_else(|| format!("`{key}` is required"))
}

fn opt_u32(args: &Value, key: &str) -> Result<Option<u32>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_u64().and_then(|n| u32::try_from(n).ok()).map(Some).ok_or_else(|| format!("`{key}` must be a whole number")),
    }
}

fn opt_bool(args: &Value, key: &str) -> Result<Option<bool>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(format!("`{key}` must be true or false")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const F_A: &str = "base-6wk/Week01_Day01_A.zwo";
    const F_B: &str = "base-6wk/Week01_Day02_B.zwo";
    const F_SOLO: &str = "Solo.zwo";

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("zt-mcp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    fn write_zwo(path: &std::path::Path, name: &str, secs: u32, power: f64) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            path,
            format!(
                r#"<workout_file><name>{name}</name><workout><SteadyState Duration="{secs}" Power="{power}"/></workout></workout_file>"#
            ),
        )
        .unwrap();
    }

    /// Temp data dir + library: rider Lena (ftp 250, weight 68, favorites [Solo.zwo]), the plan
    /// base-6wk with one done entry, no history yet. Returns (data dir, library dir).
    fn fixture(tag: &str) -> (PathBuf, PathBuf) {
        let data = tmp(&format!("{tag}-data"));
        let lib = tmp(&format!("{tag}-lib"));
        write_zwo(&lib.join(F_A), "Aerobic A", 1800, 0.7);
        write_zwo(&lib.join(F_B), "Threshold B", 3600, 0.95);
        write_zwo(&lib.join(F_SOLO), "Solo Endurance", 2700, 0.8);
        std::fs::create_dir_all(&data).unwrap();
        let state = format!(
            r#"{{"version":2,"activeProfile":"p_a","profiles":{{"p_a":{{"id":"p_a","name":"Lena","updatedAt":"2020-01-01T00:00:00Z",
            "settings":{{"ftp":250,"weight":68,"maxHr":188,"zones":[55,75,90,105],"zwoDir":{lib}}},
            "activePlan":"base-6wk",
            "plans":{{"base-6wk":{{"startedAt":"2026-01-01T00:00:00Z","entries":{{"{F_A}":{{"status":"done","at":"2026-01-02T00:00:00Z"}}}}}}}},
            "history":[
              {{"file":"{F_SOLO}","plan":null,"title":"Solo Endurance","at":"2026-01-05T10:00:00Z","doneDuration":2700,
                "avgPower":180,"np":185,"avgHr":135,"maxHr":150,"avgCadence":88,"tss":70,"status":"done","completed":true}},
              {{"file":"{F_A}","plan":"base-6wk","title":"Aerobic A","at":"2026-01-03T10:00:00Z","doneDuration":1800,
                "avgPower":190,"np":200,"avgHr":140,"maxHr":160,"avgCadence":90,"tss":62,"status":"done","completed":true}}
            ],
            "tests":[{{"at":"2026-01-01T10:00:00Z","protocol":"ramp","name":"Ramp Test","ftp":250,"prevFtp":240,"vo2":52.1,"accepted":true}}],
            "favorites":["{F_SOLO}"]}}}}}}"#,
            // A JSON string, escaped: Windows paths have backslashes (C:\Users\…).
            lib = serde_json::to_string(&lib).unwrap()
        );
        serde_json::from_str::<Value>(&state).expect("the fixture's state.json is valid JSON on every platform");
        std::fs::write(data.join("state.json"), state).unwrap();
        (data, lib)
    }

    fn tools(data: PathBuf) -> Tools {
        Tools::new(Context::new(data, None, None), Gate::Fixed { write: false, edit: false })
    }

    #[test]
    fn list_workouts_filters() {
        let (d, _l) = fixture("lw");
        let mut t = tools(d);
        let all = t.call("list_workouts", &json!({})).unwrap();
        assert_eq!(all["count"], 3);
        assert_eq!(t.call("list_workouts", &json!({ "query": "solo" })).unwrap()["count"], 1);
        assert_eq!(t.call("list_workouts", &json!({ "minMinutes": 40 })).unwrap()["count"], 2);
        assert_eq!(t.call("list_workouts", &json!({ "zone": 4 })).unwrap()["count"], 1);
        assert_eq!(t.call("list_workouts", &json!({ "folder": "base-6wk" })).unwrap()["count"], 2);
        assert_eq!(t.call("list_workouts", &json!({ "favoritesOnly": true })).unwrap()["count"], 1);
        assert_eq!(t.call("list_workouts", &json!({ "limit": 2 })).unwrap()["count"], 2);
        assert!(matches!(t.call("list_workouts", &json!({ "query": 5 })), Err(CallError::Failed(_))));
    }

    #[test]
    fn get_workout_has_segments_and_tss() {
        let (d, _l) = fixture("gw");
        let mut t = tools(d);
        let w = t.call("get_workout", &json!({ "file": F_A })).unwrap();
        assert_eq!(w["title"], "A");
        assert_eq!(w["workout"]["name"], "Aerobic A");
        assert_eq!(w["ftp"], 250.0);
        assert_eq!(w["workout"]["duration"], 1800);
        assert_eq!(w["workout"]["segments"].as_array().unwrap().len(), 1);
        assert!(w["tss"].as_u64().unwrap() > 0);
        assert_eq!(w["zoneTime"][1], 1800);
        assert!(matches!(t.call("get_workout", &json!({ "file": "missing.zwo" })), Err(CallError::Failed(_))));
        assert!(matches!(t.call("get_workout", &json!({})), Err(CallError::Failed(_))));
    }

    #[test]
    fn list_plans_reports_progress() {
        let (d, _l) = fixture("lp");
        let mut t = tools(d);
        let r = t.call("list_plans", &json!({})).unwrap();
        assert_eq!(r["activePlan"], "base-6wk");
        let p = &r["plans"][0];
        assert_eq!(p["id"], "base-6wk");
        assert_eq!(p["count"], 2);
        assert_eq!(p["done"], 1);
        assert_eq!(p["skipped"], 0);
        assert_eq!(p["started"], "2026-01-01T00:00:00Z");
    }

    #[test]
    fn get_plan_progress_next_and_entries() {
        let (d, _l) = fixture("gpp");
        let mut t = tools(d);
        let r = t.call("get_plan_progress", &json!({})).unwrap();
        assert_eq!(r["plan"]["id"], "base-6wk");
        assert_eq!(r["next"]["file"], F_B);
        assert_eq!(r["done"], 1);
        assert_eq!(r["total"], 2);
        assert_eq!(r["entries"].as_array().unwrap().len(), 1);
        assert_eq!(r["entries"][0]["file"], F_A);
        assert!(matches!(t.call("get_plan_progress", &json!({ "plan": "nope" })), Err(CallError::Failed(_))));
    }

    #[test]
    fn rider_profile_has_zones_and_wkg() {
        let (d, _l) = fixture("rp");
        let mut t = tools(d);
        let p = t.call("get_rider_profile", &json!({})).unwrap();
        assert_eq!(p["name"], "Lena");
        assert_eq!(p["ftp"], 250.0);
        assert_eq!(p["wPerKg"], 3.68);
        assert_eq!(p["zoneWatts"][0], 137.5);
        assert_eq!(p["tests"].as_array().unwrap().len(), 1);
        assert_eq!(p["activePlan"]["id"], "base-6wk");
        assert_eq!(p["activePlan"]["name"], "Base 6wk");
        assert_eq!(p["nextWorkout"], Value::Null);
    }

    #[test]
    fn rides_filter_and_summary() {
        let (d, _l) = fixture("rr");
        let mut t = tools(d);
        assert_eq!(t.call("list_rides", &json!({})).unwrap()["count"], 2);
        assert_eq!(t.call("list_rides", &json!({ "since": "2026-01-04" })).unwrap()["count"], 1);
        assert_eq!(t.call("list_rides", &json!({ "plan": "base-6wk" })).unwrap()["count"], 1);
        let one = t.call("list_rides", &json!({ "limit": 1 })).unwrap();
        assert_eq!(one["rides"][0]["title"], "Solo Endurance");

        let r = t.call("get_ride_summary", &json!({ "at": "2026-01-03T10:00:00Z" })).unwrap();
        assert_eq!(r["title"], "Aerobic A");
        assert_eq!(r["planned"]["duration"], 1800);
        assert!(r["planned"]["tss"].as_u64().unwrap() > 0);
        assert!(r["compliance"].is_number());
        let e = t.call("get_ride_summary", &json!({ "at": "2000-01-01T00:00:00Z" })).unwrap_err();
        assert!(matches!(e, CallError::Failed(ref m) if m.contains("2026-01-05T10:00:00Z")));
    }

    const MINI: &str = r#"<workout_file><name>AI Name</name><workout><SteadyState Duration="600" Power="0.7"/></workout></workout_file>"#;

    #[test]
    fn write_tools_need_permission() {
        let (d, _l) = fixture("wr1");
        let mut ro = Tools::new(Context::new(d.clone(), None, None), Gate::Fixed { write: false, edit: false });
        assert_eq!(ro.catalog().len(), 7);
        assert!(matches!(ro.call("add_workout", &json!({ "xml": MINI })), Err(CallError::Failed(m)) if m == WRITES_OFF));
        assert!(matches!(ro.call("nope", &json!({})), Err(CallError::UnknownTool)));
        let rw = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        assert_eq!(rw.catalog().len(), 10);
    }

    /// The Settings gate is read on every request: a connected assistant loses access or changes
    /// as soon as the rider turns them off, and gains changes without reconnecting.
    #[test]
    fn settings_gate_follows_the_rider() {
        let (d, _l) = fixture("gate");
        let store = crate::state::Store::new(&d);
        let mut t = Tools::new(Context::new(d.clone(), None, None), Gate::Settings);
        assert!(matches!(t.call("list_plans", &json!({})), Err(CallError::Failed(m)) if m == ACCESS_OFF));
        store.set_mcp_access(true, false, false).unwrap();
        assert!(t.call("list_plans", &json!({})).is_ok());
        assert_eq!(t.catalog().len(), 7);
        assert!(matches!(t.call("add_workout", &json!({ "xml": MINI })), Err(CallError::Failed(m)) if m == WRITES_OFF));
        store.set_mcp_access(true, true, false).unwrap();
        assert_eq!(t.catalog().len(), 10);
        assert!(t.call("add_workout", &json!({ "xml": MINI })).is_ok());
        assert_eq!(failed(t.call("edit_plan", &json!({}))), EDITS_OFF);
        store.set_mcp_access(true, true, true).unwrap();
        assert_eq!(t.catalog().len(), 11);
        assert_ne!(failed(t.call("edit_plan", &json!({}))), EDITS_OFF);
        store.set_mcp_access(false, false, false).unwrap();
        assert!(matches!(t.call("list_plans", &json!({})), Err(CallError::Failed(m)) if m == ACCESS_OFF));
    }

    #[test]
    fn add_workout_never_overwrites() {
        let (d, l) = fixture("wr2");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        let a = t.call("add_workout", &json!({ "xml": MINI, "folder": "My Workouts" })).unwrap();
        assert_eq!(a["file"], "My Workouts/AI Name.zwo");
        assert_eq!(a["duration"], 600);
        let b = t.call("add_workout", &json!({ "xml": MINI, "folder": "My Workouts" })).unwrap();
        assert_eq!(b["file"], "My Workouts/AI Name-2.zwo");
        assert_eq!(std::fs::read_to_string(l.join("My Workouts/AI Name.zwo")).unwrap(), MINI);
    }

    #[test]
    fn add_workout_rejects_bad_input() {
        let (d, _l) = fixture("wr3");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        assert!(matches!(t.call("add_workout", &json!({ "xml": "<nope" })), Err(CallError::Failed(_))));
        let big = format!("<workout_file><name>x</name>{}</workout_file>", " ".repeat(library::MAX_ZWO_BYTES as usize));
        assert!(matches!(t.call("add_workout", &json!({ "xml": big })), Err(CallError::Failed(ref m)) if m.contains("larger")));
        assert!(matches!(t.call("add_workout", &json!({ "xml": MINI, "folder": "../escape" })), Err(CallError::Failed(_))));
        assert!(t.call("add_workout", &json!({})).is_err());
    }

    #[test]
    fn set_next_workout_sets_and_clears() {
        let (d, _l) = fixture("wr4");
        let mut t = Tools::new(Context::new(d.clone(), None, None), Gate::Fixed { write: true, edit: false });
        let r = t.call("set_next_workout", &json!({ "file": F_A })).unwrap();
        assert_eq!(r["nextWorkout"]["file"], F_A);
        assert!(r["nextWorkout"]["at"].as_str().unwrap().len() > 10);
        let saved = crate::state::Store::new(&d).active_profile();
        assert_eq!(saved["nextWorkout"]["file"], F_A);
        let r = t.call("set_next_workout", &json!({ "clear": true })).unwrap();
        assert_eq!(r["nextWorkout"], Value::Null);
        assert_eq!(t.call("get_rider_profile", &json!({})).unwrap()["nextWorkout"], Value::Null);
        // The time of clearing stays, so sync doesn't bring the workout back.
        assert!(crate::state::Store::new(&d).active_profile()["nextWorkout"]["at"].is_string());
        assert!(
            matches!(t.call("set_next_workout", &json!({ "file": "nope.zwo" })), Err(CallError::Failed(ref m)) if m.contains("nope.zwo"))
        );
    }

    #[test]
    fn add_workout_names_an_unnamed_workout() {
        let (d, l) = fixture("wr5");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        let xml = r#"<workout_file><name></name><workout><SteadyState Duration="600" Power="0.7"/></workout></workout_file>"#;
        let r = t.call("add_workout", &json!({ "xml": xml })).unwrap();
        assert_eq!(r["file"], "My Workouts/ai-workout.zwo");
        assert!(l.join("My Workouts/ai-workout.zwo").is_file());
    }

    #[test]
    fn add_workout_does_not_touch_another_process_tmp() {
        let (d, l) = fixture("wr6");
        let foreign = l.join("My Workouts/.AI Name.zwo.tmp");
        std::fs::create_dir_all(foreign.parent().unwrap()).unwrap();
        std::fs::write(&foreign, "other process").unwrap();
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        t.call("add_workout", &json!({ "xml": MINI })).unwrap();
        assert_eq!(std::fs::read_to_string(&foreign).unwrap(), "other process");
        assert!(l.join("My Workouts/AI Name.zwo").is_file());
    }

    #[test]
    fn compliance_needs_positive_tss() {
        assert_eq!(compliance(None, 100), Value::Null);
        assert_eq!(compliance(Some(0.0), 100), Value::Null);
        assert_eq!(compliance(Some(50.0), 0), Value::Null);
        assert_eq!(compliance(Some(62.0), 100).as_f64(), Some(62.0));
    }

    fn failed(r: Result<Value, CallError>) -> String {
        match r {
            Err(CallError::Failed(m)) => m,
            other => panic!("expected a tool error, got {other:?}"),
        }
    }

    /// Change the fixture's rider in state.json.
    fn edit_rider(data: &std::path::Path, f: impl FnOnce(&mut Value)) {
        let path = data.join("state.json");
        let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        f(&mut doc["profiles"]["p_a"]);
        std::fs::write(path, doc.to_string()).unwrap();
    }

    fn names(dir: &std::path::Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        v.sort();
        v
    }

    #[test]
    fn rider_profile_has_the_latest_five_tests() {
        let (d, _l) = fixture("latest-tests");
        // Newest first, as the app stores them.
        edit_rider(&d, |p| {
            p["tests"] = (1..=7).rev().map(|n| json!({ "at": format!("2026-0{n}-01T00:00:00Z"), "ftp": 200 + n })).collect()
        });
        let p = tools(d).call("get_rider_profile", &json!({})).unwrap();
        let ftps: Vec<i64> = p["tests"].as_array().unwrap().iter().map(|t| t["ftp"].as_i64().unwrap()).collect();
        assert_eq!(ftps, [207, 206, 205, 204, 203]);
    }

    #[test]
    fn missing_data_is_an_error_and_creates_nothing() {
        let d = tmp("missing-data");
        failed(tools(d.clone()).call("get_rider_profile", &json!({})));
        failed(
            Tools::new(Context::new(d.clone(), None, None), Gate::Fixed { write: true, edit: false })
                .call("set_next_workout", &json!({ "clear": true })),
        );
        assert!(!d.exists());
    }

    #[test]
    fn damaged_data_is_an_error_and_stays_in_place() {
        let d = tmp("damaged-data");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("state.json"), "{ broken").unwrap();
        failed(tools(d.clone()).call("get_rider_profile", &json!({})));
        assert_eq!(names(&d), ["state.json"]);
        assert_eq!(std::fs::read_to_string(d.join("state.json")).unwrap(), "{ broken");
    }

    #[test]
    fn missing_workouts_folder_is_an_error() {
        let (d, l) = fixture("missing-lib");
        std::fs::remove_dir_all(&l).unwrap();
        let mut t = tools(d);
        assert!(failed(t.call("list_workouts", &json!({}))).contains("not found"));
        // The rider's numbers don't depend on the folder.
        assert_eq!(t.call("get_rider_profile", &json!({})).unwrap()["ftp"], 250.0);
    }

    #[test]
    fn listing_leaves_recovery_files_to_the_app() {
        let (d, l) = fixture("recovery");
        let dir = l.join("My Workouts");
        std::fs::create_dir_all(&dir).unwrap();
        // The app holds the original here while it saves an edit.
        let recovery = format!(".{}.recovery", uuid::Uuid::new_v4());
        std::fs::write(dir.join(&recovery), MINI).unwrap();
        tools(d).call("list_workouts", &json!({})).unwrap();
        assert_eq!(names(&dir), [recovery]);
    }

    #[test]
    fn ride_summary_leaves_out_paths_and_uploads() {
        let (d, _l) = fixture("ride-fields");
        edit_rider(&d, |p| {
            p["history"][0]["fitPath"] = json!("/Users/lena/activities/a.fit");
            p["history"][0]["garmin"] = json!({ "activityId": 1 });
            p["history"][0]["kj"] = json!(486);
        });
        let r = tools(d).call("get_ride_summary", &json!({ "at": "2026-01-05T10:00:00Z" })).unwrap();
        assert!(r.get("fitPath").is_none() && r.get("garmin").is_none(), "{r}");
        assert_eq!(r["file"], F_SOLO);
        assert_eq!(r["kj"], 486);
    }

    #[test]
    fn add_workout_rejects_workouts_nobody_can_ride() {
        let (d, l) = fixture("unrideable");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        for body in [
            "",
            "<workout></workout>",
            r#"<workout><Steady Duration="600" Power="0.7"/></workout>"#,
            r#"<workout><SteadyState Duration="0" Power="0.7"/></workout>"#,
            r#"<workout><SteadyState Duration="600" Power="900"/></workout>"#,
        ] {
            failed(t.call("add_workout", &json!({ "xml": format!("<workout_file><name>x</name>{body}</workout_file>") })));
        }
        assert!(!l.join("My Workouts").exists());
    }

    #[test]
    fn add_workout_rejects_hidden_folders() {
        let (d, l) = fixture("hidden");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        for folder in [".ai", "My Workouts/.drafts"] {
            failed(t.call("add_workout", &json!({ "xml": MINI, "folder": folder })));
        }
        assert!(!l.join(".ai").exists() && !l.join("My Workouts").exists());
    }

    #[test]
    fn add_workout_keeps_out_of_plans() {
        let (d, l) = fixture("into-plan");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        for folder in ["base-6wk", "base-6wk/"] {
            assert!(failed(t.call("add_workout", &json!({ "xml": MINI, "folder": folder }))).contains("plan"));
        }
        assert_eq!(names(&l.join("base-6wk")).len(), 2);
    }

    fn session(week: u32, day: u32, title: &str) -> Value {
        json!({ "week": week, "day": day, "xml": format!(r#"<workout_file><name>{title}</name><workout><SteadyState Duration="600" Power="0.7"/></workout></workout_file>"#) })
    }

    #[test]
    fn create_plan_publishes_a_plan_the_app_lists() {
        let (d, l) = fixture("plan-new");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        let out = t
            .call(
                "create_plan",
                &json!({
                    "name": "Marathon Prep 4wk",
                    "description": "# Marathon prep\nTwo weeks.",
                    "workouts": [session(2, 1, "Endurance 90"), session(1, 3, "Sweet Spot"), session(1, 1, "Endurance 75")],
                }),
            )
            .unwrap();
        assert_eq!((out["plan"].as_str(), out["weeks"].as_u64(), out["workouts"].as_u64()), (Some("Marathon Prep 4wk"), Some(2), Some(3)));
        assert_eq!(out["files"][0], "Marathon Prep 4wk/Week01_Day01_Endurance 75.zwo", "files come in week and day order");
        let dir = l.join("Marathon Prep 4wk");
        assert_eq!(
            names(&dir),
            [
                ".zwotrainer.json",
                "README.md",
                "Week01_Day01_Endurance 75.zwo",
                "Week01_Day03_Sweet Spot.zwo",
                "Week02_Day01_Endurance 90.zwo"
            ]
        );
        let lib = library::Cache::default().read(&l);
        let plan = lib.plans.iter().find(|p| p.id == "Marathon Prep 4wk").unwrap();
        assert_eq!((plan.kind, plan.count, plan.source), ("plan", 3, Some("ai")), "the scanner lists it as an AI-generated plan");
        assert!(lib.plans.iter().filter(|p| p.id != "Marathon Prep 4wk").all(|p| p.source.is_none()), "other folders have no source");
        assert!(names(&l).iter().all(|n| !n.starts_with(".plan-")), "no staging folder is left");
        // the new folder is a plan: add_workout keeps out of it
        assert!(failed(t.call("add_workout", &json!({ "xml": MINI, "folder": "Marathon Prep 4wk" }))).contains("plan"));
    }

    #[test]
    fn create_plan_writes_all_or_nothing_and_never_into_an_existing_folder() {
        let (d, l) = fixture("plan-bad");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        let two = [session(1, 1, "A"), session(2, 1, "B")];
        let mut bad = |args: Value| failed(t.call("create_plan", &args));
        assert!(bad(json!({ "name": "base-6wk", "workouts": two })).contains("already exists"));
        assert!(bad(json!({ "name": "BASE-6WK", "workouts": two })).contains("already exists"), "names clash regardless of case");
        assert!(bad(json!({ "name": "One", "workouts": [session(1, 1, "A"), session(1, 2, "B")] })).contains("two weeks"));
        assert!(bad(json!({ "name": "Gap", "workouts": [session(1, 1, "A"), session(3, 1, "B")] })).contains("without gaps"));
        assert!(bad(json!({ "name": "Twice", "workouts": [session(1, 1, "A"), session(1, 1, "B"), session(2, 1, "C")] }))
            .contains("two workouts"));
        assert!(bad(json!({ "name": "Days", "workouts": [session(1, 8, "A"), session(2, 1, "B")] })).contains("day 1 to 7"));
        assert!(bad(json!({ "name": "Field", "workouts": [{ "week": 1, "day": 1, "xml": MINI, "zone": 2 }, session(2, 1, "B")] }))
            .contains("`zone`"));
        let broken = json!({ "week": 2, "day": 1, "xml": "<workout_file><workout/></workout_file>" });
        assert!(bad(json!({ "name": "Broken", "workouts": [session(1, 1, "A"), broken] })).starts_with("Workout 2:"));
        for name in ["a/b", ".hidden", "", " padded", "My Workouts", "__proto__"] {
            assert!(bad(json!({ "name": name, "workouts": two })).contains("plan name"), "{name:?}");
        }
        let before = names(&l);
        assert!(
            !before.iter().any(|n| ["One", "Gap", "Twice", "Days", "Field", "Broken"].contains(&n.as_str()) || n.starts_with('.')),
            "{before:?}"
        );
        assert_eq!(names(&l.join("base-6wk")).len(), 2, "the existing plan is untouched");
    }

    fn editor(data: PathBuf) -> Tools {
        Tools::new(Context::new(data, None, None), Gate::Fixed { write: true, edit: true })
    }

    #[test]
    fn edit_plan_keeps_progress_and_changes_what_is_next() {
        let (d, l) = fixture("edit-progress");
        write_zwo(&l.join("base-6wk/Week02_Day01_C.zwo"), "C", 1800, 0.7);
        let mut t = editor(d);
        let mut args = json!({ "plan": "Base 6wk", "dryRun": true, "changes": [
            { "action": "move", "file": F_B, "week": 2, "day": 3 },
            { "action": "add", "week": 1, "day": 4, "xml": MINI },
        ] });
        let preview = t.call("edit_plan", &args).unwrap();
        assert_eq!(preview["saved"], false);
        assert_eq!(
            names(&l.join("base-6wk")),
            ["Week01_Day01_A.zwo", "Week01_Day02_B.zwo", "Week02_Day01_C.zwo"],
            "a preview saves nothing"
        );
        args["dryRun"] = json!(false);
        let out = t.call("edit_plan", &args).unwrap();
        assert_eq!((&out["saved"], &out["changed"], &out["schedule"]), (&json!(true), &preview["changed"], &preview["schedule"]));
        assert_eq!(out["schedule"][0]["workouts"][0]["locked"], true);
        assert_eq!(names(&l), ["Solo.zwo", "base-6wk"]);
        let p = t.call("get_plan_progress", &json!({})).unwrap();
        assert_eq!((p["done"].as_u64(), p["total"].as_u64()), (Some(1), Some(4)));
        assert_eq!(p["next"]["file"], "base-6wk/Week01_Day04_AI Name.zwo");
        // replaced and removed originals leave the plan
        t.call(
            "edit_plan",
            &json!({ "plan": "base-6wk", "changes": [
            { "action": "replace", "file": "base-6wk/Week02_Day01_C.zwo", "xml": MINI },
            { "action": "remove", "file": "base-6wk/Week02_Day03_B.zwo" },
        ] }),
        )
        .unwrap();
        assert_eq!(names(&l.join("base-6wk")), ["Week01_Day01_A.zwo", "Week01_Day04_AI Name.zwo", "Week02_Day01_AI Name.zwo"]);
    }

    #[test]
    fn edit_plan_refuses_what_it_must_not_touch() {
        let (d, l) = fixture("edit-refuse");
        write_zwo(&l.join("base-6wk/Week02_Day01_C.zwo"), "C", 1800, 0.7);
        for f in ["Intervals/Week01_Day01_A.zwo", "My Workouts/Week01_Day01_A.zwo", "My Workouts/Week02_Day01_B.zwo"] {
            write_zwo(&l.join(f), "X", 600, 0.7);
        }
        let mut t = editor(d.clone());
        let mut bad = |plan: &str, change: Value| failed(t.call("edit_plan", &json!({ "plan": plan, "changes": [change] })));
        let add = json!({ "action": "add", "week": 1, "day": 5, "xml": MINI });
        assert!(bad("nope", add.clone()).contains("Unknown plan"));
        assert!(bad("Intervals", add.clone()).contains("not a plan"));
        assert!(bad("My Workouts", add.clone()).contains("not a plan"));
        assert!(bad("base-6wk", json!({ "action": "remove", "file": F_A })).contains("can't be changed"));
        assert!(bad("base-6wk", json!({ "action": "swap", "file": F_B })).starts_with("Change 1: `action`"));
        assert!(bad("base-6wk", json!({ "action": "move", "file": F_B, "week": 1 })).contains("`day` is required"));
        assert!(bad("base-6wk", json!({ "action": "remove", "file": F_B, "day": 3 })).contains("`day`"));
        assert!(bad("base-6wk", json!({ "action": "replace", "file": F_B, "xml": "<workout_file/>" })).starts_with("Change 1:"));
        assert!(bad("base-6wk", json!("move")).starts_with("Change 1:"));
        edit_rider(&d, |p| p["plans"]["base-6wk"]["finishedAt"] = json!("2026-02-01T00:00:00Z"));
        assert!(bad("base-6wk", add).contains("finished"));
        assert_eq!(names(&l.join("base-6wk")).len(), 3);
    }

    #[test]
    fn edit_plan_finds_the_exact_plan() {
        let (d, l) = fixture("edit-lookup");
        for dir in ["2024/Base", "2025/Base", "Base"] {
            write_zwo(&l.join(dir).join("Week01_Day01_A.zwo"), "A", 600, 0.7);
            write_zwo(&l.join(dir).join("Week02_Day01_B.zwo"), "B", 600, 0.7);
        }
        let mut t = editor(d);
        let mut edit = |plan: &str| {
            t.call(
                "edit_plan",
                &json!({ "plan": plan, "dryRun": true, "changes": [{ "action": "add", "week": 1, "day": 2, "xml": MINI }] }),
            )
        };
        assert_eq!(edit("Base").unwrap()["plan"], "Base", "an id wins over a name");
        let e = failed(edit("base"));
        assert!(e.contains("2024/Base") && e.contains("2025/Base"), "{e}");
        assert_eq!(edit("Base 6wk").map_err(|_| ()), Err(()), "one week only");
    }

    /// Plan files are shared by the riders of this computer.
    #[test]
    fn edit_plan_respects_other_riders() {
        let (d, l) = fixture("edit-riders");
        let path = d.join("state.json");
        let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        doc["profiles"]["p_b"] =
            json!({ "id": "p_b", "name": "Tom", "settings": {}, "plans": { "base-6wk": { "entries": { F_B: { "status": "skipped" } } } } });
        std::fs::write(&path, doc.to_string()).unwrap();
        write_zwo(&l.join("base-6wk/Week02_Day01_C.zwo"), "C", 1800, 0.7);
        let change = json!({ "plan": "base-6wk", "changes": [{ "action": "move", "file": F_B, "week": 1, "day": 5 }] });
        assert!(failed(editor(d).call("edit_plan", &change)).contains("can't be changed"));
    }

    #[test]
    fn a_mistyped_call_keeps_the_queue() {
        let (d, _l) = fixture("mistyped");
        let mut t = Tools::new(Context::new(d, None, None), Gate::Fixed { write: true, edit: false });
        t.call("set_next_workout", &json!({ "file": F_A })).unwrap();
        for args in
            [json!({ "workout": F_B }), json!({}), json!({ "file": "" }), json!({ "file": F_B, "clear": true }), json!({ "clear": false })]
        {
            failed(t.call("set_next_workout", &args));
        }
        assert!(failed(t.call("list_workouts", &json!({ "text": "a" }))).contains("text"));
        assert_eq!(t.call("get_rider_profile", &json!({})).unwrap()["nextWorkout"]["file"], F_A);
    }

    #[test]
    fn queueing_does_not_make_the_whole_profile_newer() {
        let (d, _l) = fixture("queue-ts");
        let mut t = Tools::new(Context::new(d.clone(), None, None), Gate::Fixed { write: true, edit: false });
        t.call("set_next_workout", &json!({ "file": F_A })).unwrap();
        assert_eq!(crate::state::Store::new(&d).active_profile()["updatedAt"], "2020-01-01T00:00:00Z");
    }

    #[test]
    fn unknown_tool_is_unknown() {
        let (d, _l) = fixture("ut");
        let mut t = tools(d);
        assert!(matches!(t.call("nope", &json!({})), Err(CallError::UnknownTool)));
    }
}
