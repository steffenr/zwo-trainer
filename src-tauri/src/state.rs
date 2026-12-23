//! Persistent app state: rider profiles (settings, plan progress, history) as one JSON document,
//! plus a separate, owner-only `secrets.json` for third-party tokens.
//!
//! state.json (v2):
//! { "version": 2, "activeProfile": "p_…", "profiles": { "p_…": Profile } }
//! Profile: { id, name, createdAt, settings, activePlan, plans, history }
//! The profile schema is owned by the UI; Rust guarantees defaults, ids and atomic writes.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub fn default_zwo_dir() -> String {
    dirs::download_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join("Downloads")))
        .map_or_else(|| "zwo".into(), |d| d.join("zwo").display().to_string())
}

/// The app's data directory without a running app: Tauri's `app_data_dir()` is the platform data
/// dir plus the bundle identifier. Keep in sync with `identifier` in `tauri.conf.json`.
#[cfg_attr(not(feature = "mcp"), allow(dead_code))]
pub const APP_IDENTIFIER: &str = "dev.steffenr.zwotrainer";

#[cfg_attr(not(feature = "mcp"), allow(dead_code))]
pub fn default_data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join(APP_IDENTIFIER)
}

/// AI assistant (MCP) access, from the root `mcp` key of state.json. Machine-local like `updates`:
/// the server runs on this computer, so the choice isn't synced. Off until the rider turns it on.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct McpAccess {
    /// Assistants may read the library, plans, profile and history.
    pub enabled: bool,
    /// They may also add workouts and queue the next one (only with `enabled`).
    pub write: bool,
    /// They may also change existing plans (only with `write`).
    pub edit: bool,
}

impl McpAccess {
    pub fn from_doc(doc: &Value) -> Self {
        let enabled = doc["mcp"]["enabled"].as_bool().unwrap_or(false);
        let write = enabled && doc["mcp"]["write"].as_bool().unwrap_or(false);
        Self { enabled, write, edit: write && doc["mcp"]["edit"].as_bool().unwrap_or(false) }
    }
}

fn default_settings() -> Value {
    json!({
        "ftp": 250,
        "maxHr": 185,
        "weight": null,
        "zones": [55, 75, 90, 105],
        "beeps": true,
        "beepDirection": true,
        "endChime": true,
        "theme": "system",
        "mode": "plans",
        "zwoDir": default_zwo_dir(),
        "devices": {},
        "overlay": { "power": true, "cadence": false, "hr": true },
        "bests": {},
        "builder": { "powerUnit": "percent", "xAxis": "time" },
        "garmin": { "autoOpen": false, "autoImage": true, "imageNoticeSeen": false }
    })
}

fn default_profile(id: &str, name: &str) -> Value {
    json!({
        "id": id,
        "name": name,
        "avatar": { "color": null, "emoji": null },
        "createdAt": now_iso(),
        "updatedAt": now_iso(),
        "settings": default_settings(),
        "activePlan": null,
        "nextWorkout": null,
        "plans": {},
        "history": [],
        "tests": [],
        "favorites": []
    })
}

pub fn unix_now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// RFC 3339 UTC timestamp for a unix time (no external date crate).
pub fn iso_from_unix(secs: i64) -> String {
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let (h, m, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    // civil-from-days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if mo <= 2 { 1 } else { 0 };
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

pub fn now_iso() -> String {
    iso_from_unix(unix_now())
}

/// The shape `new_id` produces (`p_` + hex). Ids from outside (sync file names) must match it:
/// they become folder names under `activities/` and must never be `..` or a conflict copy.
pub fn is_profile_id(id: &str) -> bool {
    id.strip_prefix("p_").is_some_and(|h| (1..=40).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_hexdigit()))
}

fn new_id() -> String {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    format!("p_{:x}", n ^ ((std::process::id() as u128) << 64))
}

/// Deep-merge `d` (defaults) under `v` (values in `v` win).
fn merge_defaults(v: &mut Value, d: &Value) {
    if let (Some(vo), Some(dobj)) = (v.as_object_mut(), d.as_object()) {
        for (k, dv) in dobj {
            match vo.get_mut(k) {
                Some(existing) => merge_defaults(existing, dv),
                None => {
                    vo.insert(k.clone(), dv.clone());
                }
            }
        }
    }
}

pub(crate) fn normalize_profile(p: &mut Value, id: &str) {
    let name = p.get("name").and_then(Value::as_str).unwrap_or("Rider").to_string();
    merge_defaults(p, &default_profile(id, &name));
    p["id"] = json!(id);
}

pub struct Store {
    dir: PathBuf,
    lock: Mutex<()>,
}

impl Store {
    pub fn new(dir: &Path) -> Self {
        Self { dir: dir.to_path_buf(), lock: Mutex::new(()) }
    }

    fn state_path(&self) -> PathBuf {
        self.dir.join("state.json")
    }
    fn secrets_path(&self) -> PathBuf {
        self.dir.join("secrets.json")
    }
    pub fn activities_dir(&self, profile: &str) -> PathBuf {
        self.dir.join("activities").join(profile)
    }

    /// Both path components below the app's data root must be real directories.
    pub fn checked_activities_dir(&self, profile: &str) -> Result<PathBuf, String> {
        let dir = self.activities_dir(profile);
        if !is_profile_id(profile) || self.dir.join("activities").is_symlink() || dir.is_symlink() {
            return Err("Invalid activities folder".into());
        }
        Ok(dir)
    }

    /// Load (and migrate) the whole document: a valid v2 doc with ≥1 profile. A damaged state.json
    /// is moved aside first (`read_json_object`); if that isn't possible this fails, so no write
    /// can replace the rider's data with a fresh profile.
    fn load(&self) -> Result<Value, String> {
        let (doc, created) = Self::build(read_json_object(&self.state_path())?);
        if created {
            // persist new ids right away so every later read sees the same profile
            let _ = self.save(&doc);
        }
        Ok(doc)
    }

    /// For read-only callers: on a load error show a fresh, unsaved document (writes still fail).
    fn load_or_fresh(&self) -> Value {
        self.load().unwrap_or_else(|_| Self::build(json!({})).0)
    }

    /// Normalise a raw document into v2; `true` when ids were created and should be saved.
    fn build(raw: Value) -> (Value, bool) {
        let mut created = false;
        let mut doc = if raw.get("profiles").is_some_and(Value::is_object) {
            raw
        } else if raw.get("settings").is_some_and(Value::is_object) {
            // v1 → v2: the single-rider state becomes the first profile
            let id = new_id();
            let mut p = raw.clone();
            if let Some(o) = p.as_object_mut() {
                o.remove("version");
            }
            p["name"] = json!("Rider 1");
            created = true;
            let mut profiles = Map::new();
            profiles.insert(id.clone(), p);
            json!({ "version": 2, "activeProfile": id, "profiles": profiles })
        } else {
            json!({ "version": 2, "profiles": {} })
        };

        let profiles = doc["profiles"].as_object_mut().expect("profiles is an object");
        if profiles.is_empty() {
            let id = new_id();
            profiles.insert(id.clone(), default_profile(&id, "Rider 1"));
            created = true;
        }
        for (id, p) in profiles.iter_mut() {
            normalize_profile(p, id);
        }
        let active_ok = doc["activeProfile"].as_str().is_some_and(|a| doc["profiles"].get(a).is_some());
        if !active_ok {
            let first = doc["profiles"].as_object().expect("profiles is an object").keys().next().cloned().expect("profiles is not empty");
            doc["activeProfile"] = json!(first);
        }
        doc["version"] = json!(2);
        (doc, created)
    }

    fn save(&self, doc: &Value) -> Result<(), String> {
        write_json(&self.state_path(), doc, false)
    }

    /// Read from the document under the store lock, without writing it.
    pub(crate) fn read<T>(&self, f: impl FnOnce(&Value) -> T) -> Result<T, String> {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        Ok(f(&self.load()?))
    }

    /// The lock between processes: the app and the MCP server both rewrite the whole state.json.
    /// `None` after two seconds, or where the filesystem has no locks.
    fn process_lock(&self) -> Option<std::fs::File> {
        std::fs::create_dir_all(&self.dir).ok()?;
        let file = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(self.dir.join("state.lock")).ok()?;
        let give_up = Instant::now() + Duration::from_secs(2);
        loop {
            match file.try_lock() {
                Ok(()) => return Some(file),
                Err(std::fs::TryLockError::WouldBlock) if Instant::now() < give_up => std::thread::sleep(Duration::from_millis(5)),
                Err(_) => return None,
            }
        }
    }

    /// Run a read-modify-write on the document under the store lock.
    pub(crate) fn update<T>(&self, f: impl FnOnce(&mut Value) -> Result<T, String>) -> Result<T, String> {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        // Best effort: a stuck helper process must not keep the app from saving a ride.
        let _p = self.process_lock();
        let mut doc = self.load()?;
        let out = f(&mut doc)?;
        // An Off → Automatic round trip must invalidate in-flight requests,
        // even across app instances. Keep this marker local and outside UI saves.
        let mut revoked = doc["photoRevocations"].as_object().cloned().unwrap_or_default();
        revoked.retain(|id, _| !doc["profiles"][id].is_null());
        for (id, profile) in doc["profiles"].as_object().expect("profiles is an object") {
            if profile["settings"]["garmin"]["mode"] == "off" {
                revoked.insert(id.clone(), json!(uuid::Uuid::new_v4().to_string()));
            }
        }
        doc["photoRevocations"] = Value::Object(revoked);
        self.save(&doc)?;
        Ok(out)
    }

    /// What the UI needs on boot or after switching: the active profile + the profile list.
    pub fn app_state(&self) -> Value {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        Self::summary(&self.load_or_fresh())
    }

    pub(crate) fn summary(doc: &Value) -> Value {
        let active = doc["activeProfile"].as_str().unwrap_or_default();
        let mut list: Vec<Value> = doc["profiles"]
            .as_object()
            .expect("profiles is an object")
            .values()
            .map(|p| json!({ "id": p["id"], "name": p["name"], "avatar": p["avatar"], "createdAt": p["createdAt"] }))
            .collect();
        list.sort_by(|a, b| a["createdAt"].as_str().cmp(&b["createdAt"].as_str()));
        json!({ "activeProfile": active, "profiles": list, "profile": doc["profiles"][active], "sync": doc["sync"] })
    }

    pub fn active_profile(&self) -> Value {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        let doc = self.load_or_fresh();
        let a = doc["activeProfile"].as_str().unwrap_or_default().to_string();
        doc["profiles"][a].clone()
    }

    /// Load the document the app has saved, for the MCP server: missing or damaged data is an
    /// error. Unlike `load`, this never creates, moves or writes a file.
    #[cfg_attr(not(feature = "mcp"), allow(dead_code))]
    fn load_existing(&self) -> Result<Value, String> {
        let path = self.state_path();
        let bytes = std::fs::read(&path).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => {
                format!("No zwoTrainer data in {}. Start zwoTrainer once or check --data-dir.", self.dir.display())
            }
            _ => format!("Couldn't read {}: {e}", path.display()),
        })?;
        let raw: Value =
            serde_json::from_slice(&bytes).map_err(|_| format!("{} is damaged. Start zwoTrainer to repair it.", path.display()))?;
        if !raw["profiles"].as_object().is_some_and(|p| !p.is_empty()) && !raw["settings"].is_object() {
            return Err(format!("No rider in {}. Start zwoTrainer once.", path.display()));
        }
        Ok(Self::build(raw).0)
    }

    /// The id of a rider by id (exact) or name (case-insensitive, oldest rider first); `None` is
    /// the active rider.
    #[cfg_attr(not(feature = "mcp"), allow(dead_code))]
    fn find_profile(doc: &Value, id_or_name: Option<&str>) -> Result<String, String> {
        let Some(wanted) = id_or_name else { return Ok(doc["activeProfile"].as_str().unwrap_or_default().to_string()) };
        let profiles = doc["profiles"].as_object().expect("profiles is an object");
        if profiles.contains_key(wanted) {
            return Ok(wanted.to_string());
        }
        // Oldest first, so a name two riders share resolves to the same rider every time.
        let mut all: Vec<(&String, &Value)> = profiles.iter().collect();
        all.sort_by(|a, b| a.1["createdAt"].as_str().cmp(&b.1["createdAt"].as_str()));
        let lower = wanted.to_lowercase();
        all.iter().find(|(_, p)| p["name"].as_str().is_some_and(|n| n.to_lowercase() == lower)).map(|(id, _)| (*id).clone()).ok_or_else(
            || {
                let mut names: Vec<&str> = all.iter().filter_map(|(_, p)| p["name"].as_str()).collect();
                names.sort_unstable();
                format!("Unknown rider: {wanted}. Available: {}", names.join(", "))
            },
        )
    }

    /// A saved rider (see `find_profile`), read without writing anything.
    #[cfg_attr(not(feature = "mcp"), allow(dead_code))]
    pub fn profile(&self, id_or_name: Option<&str>) -> Result<Value, String> {
        let doc = self.load_existing()?;
        Ok(doc["profiles"][Self::find_profile(&doc, id_or_name)?].clone())
    }

    /// Every rider on this computer, read like `profile`: nothing is created or repaired.
    #[cfg_attr(not(feature = "mcp"), allow(dead_code))]
    pub fn profiles(&self) -> Result<Vec<Value>, String> {
        let doc = self.load_existing()?;
        Ok(doc["profiles"].as_object().into_iter().flat_map(|p| p.values().cloned()).collect())
    }

    /// Change a saved rider from another process than the app. Fails rather than write without
    /// the lock: the app may be saving a ride.
    #[cfg_attr(not(feature = "mcp"), allow(dead_code))]
    pub fn update_existing(&self, id_or_name: Option<&str>, f: impl FnOnce(&mut Value)) -> Result<(), String> {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        self.load_existing()?; // before the lock file creates the folder
        let _p = self.process_lock().ok_or("zwoTrainer's data is in use. Try again.")?;
        let mut doc = self.load_existing()?;
        let id = Self::find_profile(&doc, id_or_name)?;
        f(&mut doc["profiles"][&id]);
        self.save(&doc)
    }

    /// Automatic updates are on unless the rider turned them off: the root `updates` key is
    /// machine-local, so it is not part of the profile summary `app_state()` returns.
    pub fn auto_update(&self) -> bool {
        self.read(|doc| doc["updates"]["auto"].as_bool().unwrap_or(true)).unwrap_or(true)
    }

    /// What AI assistants may do (Settings → App). Read without writing, so the MCP server can call
    /// it; missing or unreadable data means no access.
    pub fn mcp_access(&self) -> McpAccess {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        self.load_existing().map(|doc| McpAccess::from_doc(&doc)).unwrap_or_default()
    }

    /// Change the AI assistant access; writes need access and changing plans needs
    /// writes, so turning one off also turns off those after it.
    pub fn set_mcp_access(&self, enabled: bool, write: bool, edit: bool) -> Result<McpAccess, String> {
        self.update(|doc| {
            let write = enabled && write;
            doc["mcp"] = json!({ "enabled": enabled, "write": write, "edit": write && edit });
            Ok(McpAccess::from_doc(doc))
        })
    }

    /// Id of the active rider, read without cloning the whole profile (history, plans, tests).
    pub fn active_id(&self) -> String {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        let doc = self.load_or_fresh();
        let a = doc["activeProfile"].as_str().unwrap_or_default();
        doc["profiles"][a]["id"].as_str().unwrap_or_default().to_string()
    }

    pub fn save_profile(&self, profile: Value) -> Result<(), String> {
        let id = profile.get("id").and_then(Value::as_str).ok_or("profile has no id")?.to_string();
        if !profile.get("settings").is_some_and(Value::is_object) {
            return Err("invalid profile".into());
        }
        self.update(|doc| {
            if doc["profiles"].get(&id).is_none() {
                return Err("unknown profile".into());
            }
            let mut p = profile;
            normalize_profile(&mut p, &id);
            crate::garmin::shared::preserve_image_choice(&mut p, &doc["profiles"][&id]);
            crate::garmin::shared::preserve_uploads(&mut p, &doc["profiles"][&id], Some(self));
            p["updatedAt"] = json!(now_iso());
            doc["profiles"][&id] = p;
            Ok(())
        })
    }

    /// New profile; device pairings, folder, theme and language are copied from the active
    /// profile (same computer), rider data starts from defaults. Becomes the active profile.
    pub fn create_profile(&self, name: &str) -> Result<Value, String> {
        let name = clean_name(name)?;
        self.update(|doc| {
            let id = new_id();
            let mut p = default_profile(&id, &name);
            let active = doc["activeProfile"].as_str().unwrap_or_default().to_string();
            for k in ["zwoDir", "theme", "language", "devices", "beeps", "beepDirection", "endChime"] {
                if let Some(v) = doc["profiles"][&active]["settings"].get(k) {
                    p["settings"][k] = v.clone();
                }
            }
            doc["profiles"][&id] = p;
            doc["activeProfile"] = json!(id);
            Ok(Self::summary(doc))
        })
    }

    pub fn rename_profile(&self, id: &str, name: &str) -> Result<Value, String> {
        self.edit_profile(id, Some(name), None)
    }

    /// Change a rider's name and/or avatar ({ color: "#rrggbb" | null, emoji: "🚴" | null }).
    pub fn edit_profile(&self, id: &str, name: Option<&str>, avatar: Option<&Value>) -> Result<Value, String> {
        let name = name.map(clean_name).transpose()?;
        let avatar = avatar.map(clean_avatar).transpose()?;
        self.update(|doc| {
            let p = doc["profiles"].get_mut(id).ok_or("unknown profile")?;
            if let Some(n) = name {
                p["name"] = json!(n);
            }
            if let Some(a) = avatar {
                p["avatar"] = a.clone();
            }
            p["updatedAt"] = json!(now_iso());
            Ok(Self::summary(doc))
        })
    }

    pub fn delete_profile(&self, id: &str) -> Result<Value, String> {
        let out = self.update(|doc| {
            let profiles = doc["profiles"].as_object_mut().expect("profiles is an object");
            if profiles.len() <= 1 {
                return Err("The last profile can't be deleted".into());
            }
            profiles.remove(id).ok_or("unknown profile")?;
            // remember the deletion so profile sync removes it on other Macs too
            if !doc["tombstones"].is_object() {
                doc["tombstones"] = json!({});
            }
            doc["tombstones"][id] = json!(now_iso());
            if doc["activeProfile"].as_str() == Some(id) {
                let first =
                    doc["profiles"].as_object().expect("profiles is an object").keys().next().cloned().expect("profiles is not empty");
                doc["activeProfile"] = json!(first);
            }
            Ok(Self::summary(doc))
        })?;
        let _ = self.update_secrets(|s| {
            if let Some(o) = s["profiles"].as_object_mut() {
                o.remove(id);
            }
            Ok(())
        });
        if let Ok(dir) = self.checked_activities_dir(id) {
            let _ = std::fs::remove_dir_all(dir);
        }
        Ok(out)
    }

    pub fn switch_profile(&self, id: &str) -> Result<Value, String> {
        self.update(|doc| {
            if doc["profiles"].get(id).is_none() {
                return Err("unknown profile".into());
            }
            doc["activeProfile"] = json!(id);
            Ok(Self::summary(doc))
        })
    }

    pub fn set_setting(&self, key: &str, value: Value) -> Result<(), String> {
        self.update(|doc| {
            let a = doc["activeProfile"].as_str().unwrap_or_default().to_string();
            doc["profiles"][&a]["settings"][key] = value;
            Ok(())
        })
    }

    pub fn zwo_dir(&self) -> PathBuf {
        Self::profile_library(&self.active_profile())
    }

    fn profile_library(p: &Value) -> PathBuf {
        let d = p["settings"]["zwoDir"].as_str().map_or_else(default_zwo_dir, str::to_string);
        expand(&d)
    }

    /// Progress is keyed by folder id, even after a folder has been removed.
    pub fn plan_target(&self) -> Result<(PathBuf, std::collections::HashSet<String>), String> {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        let doc = self.load()?;
        let profiles = &doc["profiles"];
        let root = Self::profile_library(&profiles[doc["activeProfile"].as_str().unwrap_or_default()]);
        let mut reserved = std::collections::HashSet::new();
        for profile in profiles.as_object().expect("profiles is an object").values() {
            if let Some(plans) = profile["plans"].as_object() {
                reserved.extend(plans.keys().cloned());
            }
            if let Some(kinds) = profile["settings"]["folderKinds"].as_object() {
                reserved.extend(kinds.iter().filter(|(_, kind)| *kind == "collection").map(|(id, _)| id.clone()));
            }
            if let Some(id) = profile["activePlan"].as_str() {
                reserved.insert(id.to_owned());
            }
        }
        Ok((root, reserved))
    }

    // ---------------------------------------------------------------- secrets

    /// Like `load`: a damaged secrets.json is moved aside, never silently overwritten.
    fn load_secrets(&self) -> Result<Value, String> {
        let mut v = read_json_object(&self.secrets_path())?;
        merge_defaults(&mut v, &json!({ "profiles": {} }));
        Ok(v)
    }

    /// Recheck sign-in and ride ownership under the same lock when authorizing a transfer.
    pub(crate) fn read_with_secret<T>(
        &self,
        profile: &str,
        service: &str,
        f: impl FnOnce(&Value, &Value) -> Result<T, String>,
    ) -> Result<T, String> {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        f(&self.load()?, &self.load_secrets()?["profiles"][profile][service])
    }

    pub fn secret(&self, profile: &str, service: &str) -> Value {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        self.load_secrets().map_or(Value::Null, |s| s["profiles"][profile][service].clone())
    }

    pub fn update_secrets<T>(&self, f: impl FnOnce(&mut Value) -> Result<T, String>) -> Result<T, String> {
        let _g = self.lock.lock().expect("store lock is never poisoned");
        let mut s = self.load_secrets()?;
        let out = f(&mut s)?;
        write_json(&self.secrets_path(), &s, true)?;
        Ok(out)
    }

    pub fn set_secret(&self, profile: &str, service: &str, value: Value) -> Result<(), String> {
        self.update_secrets(|s| {
            if s["profiles"].get(profile).is_none() {
                s["profiles"][profile] = json!({});
            }
            s["profiles"][profile][service] = value;
            Ok(())
        })
    }
}

fn clean_avatar(a: &Value) -> Result<Value, String> {
    let color = a["color"].as_str().filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit()));
    let emoji = a["emoji"].as_str().map(str::trim).filter(|e| !e.is_empty());
    if let Some(e) = emoji {
        if e.chars().count() > 8 {
            return Err("Use a single emoji".into());
        }
    }
    Ok(json!({ "color": color, "emoji": emoji }))
}

fn clean_name(name: &str) -> Result<String, String> {
    let n = name.trim();
    if n.is_empty() {
        return Err("Please enter a name".into());
    }
    Ok(n.chars().take(40).collect())
}

/// Windows has no `0600`. A private file gets an explicit ACL for its owner with inheritance
/// removed, applied to the tmp file so the rename carries it over (like the unix mode above).
/// Best effort: if `icacls` can't be run, the file still lives in the per-user app data folder,
/// and losing the Garmin session over a failed permission change would be worse.
#[cfg(windows)]
fn owner_only(path: &Path) {
    use std::process::{Command, Stdio};
    let Some(mut args) = owner_only_args(
        path,
        std::env::var("SystemRoot").ok().as_deref(),
        std::env::var("USERDOMAIN").ok().as_deref(),
        std::env::var("USERNAME").ok().as_deref(),
    ) else {
        return;
    };
    let exe = args.remove(0);
    let _ = Command::new(exe).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// The `icacls` command line that grants `account` full access to `path` and drops inherited
/// entries (`icacls <file> /inheritance:r /grant:r <account>:(F)`). `icacls.exe` is named with
/// its absolute path: Windows also searches the current directory for an executable.
#[cfg_attr(not(windows), allow(dead_code))]
fn owner_only_args(path: &Path, system_root: Option<&str>, domain: Option<&str>, user: Option<&str>) -> Option<Vec<std::ffi::OsString>> {
    let account = acl_account(domain, user)?;
    let root = system_root.filter(|r| !r.is_empty()).unwrap_or(r"C:\Windows");
    Some(vec![
        Path::new(root).join("System32").join("icacls.exe").into_os_string(),
        path.into(),
        "/inheritance:r".into(),
        "/grant:r".into(),
        format!("{account}:(F)").into(),
    ])
}

/// The account to grant: `DOMAIN\user` when both are known, else `user`, else none.
#[cfg_attr(not(windows), allow(dead_code))]
fn acl_account(domain: Option<&str>, user: Option<&str>) -> Option<String> {
    let user = user.filter(|u| !u.trim().is_empty())?;
    match domain.filter(|d| !d.trim().is_empty()) {
        Some(d) => Some(format!("{d}\\{user}")),
        None => Some(user.to_string()),
    }
}

pub(crate) fn write_json(path: &Path, v: &Value, private: bool) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Per process: the app and the MCP server must not write into each other's file.
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    let bytes = serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    if private {
        // owner-only from the start, not chmod'ed after the secrets are already on disk
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    #[cfg(not(unix))]
    let _ = private;
    let write = |opts: &std::fs::OpenOptions| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = opts.open(&tmp)?;
        #[cfg(unix)]
        if private {
            // an old tmp file may still carry other permissions
            use std::os::unix::fs::PermissionsExt;
            f.set_permissions(std::fs::Permissions::from_mode(0o600))?;
        }
        #[cfg(not(unix))]
        let _ = private;
        f.write_all(&bytes)?;
        // on disk before the rename, so a power cut leaves the old or the new file, never a truncated one
        f.sync_all()
    };
    write(&opts).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if private {
        owner_only(&tmp);
    }
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Read a file holding a JSON object. Missing → `{}`. Present but unreadable as a JSON object →
/// renamed to `<name>.corrupt-<unix time>` so it is kept for recovery, then `{}`. Fails when the
/// file can't be read or moved aside: callers then refuse to write instead of replacing it.
fn read_json_object(path: &Path) -> Result<Value, String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({})),
        Err(e) => return Err(format!("Couldn't read {}: {e}", path.display())),
    };
    if let Some(v) = serde_json::from_slice::<Value>(&bytes).ok().filter(Value::is_object) {
        return Ok(v);
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("state.json");
    let aside = path.with_file_name(format!("{name}.corrupt-{}", unix_now()));
    std::fs::rename(path, &aside).map(|_| json!({})).map_err(|e| format!("{} is damaged and couldn't be moved aside: {e}", path.display()))
}

pub fn expand(p: &str) -> PathBuf {
    match p.strip_prefix("~/") {
        Some(rest) => dirs::home_dir().map_or_else(|| PathBuf::from(p), |h| h.join(rest)),
        None => PathBuf::from(p),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("zt-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn fresh_store_has_one_profile() {
        let dir = tmp("fresh");
        let s = Store::new(&dir);
        let a = s.app_state();
        assert_eq!(a["profiles"].as_array().unwrap().len(), 1);
        assert_eq!(a["profile"]["settings"]["ftp"], 250);
        assert_eq!(a["profile"]["settings"]["mode"], "plans");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn update_waits_for_another_process() {
        let dir = tmp("two-processes");
        let app = Store::new(&dir);
        let id = app.active_id();
        // The other process: holds the lock, has read the document and saves a ride.
        let lock = std::fs::File::create(dir.join("state.lock")).unwrap();
        lock.lock().unwrap();
        let mut doc: Value = serde_json::from_slice(&std::fs::read(dir.join("state.json")).unwrap()).unwrap();
        let writer = std::thread::spawn(move || app.set_setting("ftp", json!(300)));
        std::thread::sleep(std::time::Duration::from_millis(200));
        doc["profiles"][&id]["history"] = json!([{ "at": "2026-01-01T00:00:00Z" }]);
        std::fs::write(dir.join("state.json"), doc.to_string()).unwrap();
        lock.unlock().unwrap();
        writer.join().unwrap().unwrap();

        let p = Store::new(&dir).active_profile();
        assert_eq!(p["settings"]["ftp"], 300, "our change");
        assert_eq!(p["history"].as_array().unwrap().len(), 1, "their ride");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn saving_leaves_another_process_tmp_alone() {
        let dir = tmp("foreign-tmp");
        let s = Store::new(&dir);
        s.app_state();
        std::fs::write(dir.join("state.json.tmp"), "half written").unwrap();
        s.set_setting("ftp", json!(300)).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("state.json.tmp")).unwrap(), "half written");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn data_dir_ends_with_identifier() {
        assert!(default_data_dir().ends_with(APP_IDENTIFIER));
    }

    #[test]
    fn profile_by_id_and_name() {
        let dir = tmp("profile-lookup");
        let s = Store::new(&dir);
        let a = s.app_state();
        let id = a["activeProfile"].as_str().unwrap().to_string();
        let name = a["profile"]["name"].as_str().unwrap().to_string();
        assert_eq!(s.profile(Some(&id)).unwrap()["id"], id.as_str());
        assert_eq!(s.profile(Some(&name)).unwrap()["id"], id.as_str());
        let err = s.profile(Some("nobody")).unwrap_err();
        assert!(err.contains("nobody"), "{err}");
        assert!(err.contains("Available: Rider 1"), "{err}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn duplicate_names_prefer_the_oldest_rider() {
        let dir = tmp("dup-names");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("state.json"),
            r#"{"version":2,"activeProfile":"p_a","profiles":{
                "p_a":{"id":"p_a","name":"Lena","createdAt":"2026-02-01T00:00:00Z","settings":{}},
                "p_b":{"id":"p_b","name":"Lena","createdAt":"2026-01-01T00:00:00Z","settings":{}}}}"#,
        )
        .unwrap();
        let s = Store::new(&dir);
        assert_eq!(s.profile(Some("Lena")).unwrap()["id"], "p_b");
        assert_eq!(s.profile(Some("p_a")).unwrap()["id"], "p_a");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn migrates_v1() {
        let dir = tmp("v1");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("state.json"),
            r#"{"version":1,"settings":{"ftp":281,"zones":[50,70,88,104]},"activePlan":"x","plans":{"x":{"entries":{"x/a.zwo":{"status":"done"}}}},"history":[{"file":"x/a.zwo"}]}"#,
        )
        .unwrap();
        let s = Store::new(&dir);
        let p = s.active_profile();
        assert_eq!(p["name"], "Rider 1");
        assert_eq!(p["settings"]["ftp"], 281);
        assert_eq!(p["settings"]["maxHr"], 185); // default filled in
        assert_eq!(p["activePlan"], "x");
        assert_eq!(p["history"].as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn garmin_image_choice_survives_stale_saves_and_sync() {
        let dir = tmp("image-choice");
        let s = Store::new(&dir);
        let before = s.active_profile();
        let mut choice = before.clone();
        choice["settings"]["garmin"] = json!({"autoImage":false,"imageNoticeSeen":true,"imageChoiceAt":1234});
        s.save_profile(choice).unwrap();
        s.save_profile(before.clone()).unwrap();
        let saved = s.active_profile();
        assert_eq!(saved["settings"]["garmin"]["autoImage"], false);

        let mut newer = before;
        newer["updatedAt"] = json!("2999-01-01T00:00:00Z");
        newer["settings"]["garmin"]["mode"] = json!("manual");
        for old in [
            json!({}),
            json!({"autoImage":true,"imageNoticeSeen":true,"imageChoiceAt":1233}),
            json!({"autoImage":true,"imageNoticeSeen":true,"imageChoiceAt":1234}),
        ] {
            for (key, value) in old.as_object().unwrap() {
                newer["settings"]["garmin"][key] = value.clone();
            }
            s.save_profile(newer.clone()).unwrap();
            for merged in [s.active_profile(), crate::sync::merge(&newer, &saved), crate::sync::merge(&saved, &newer)] {
                let settings = &merged["settings"]["garmin"];
                assert_eq!(settings["mode"], "manual");
                assert_eq!(settings["autoImage"], false);
                assert_eq!(settings["imageNoticeSeen"], true);
            }
        }
        let other = s.create_profile("Anna").unwrap();
        assert_eq!(other["profile"]["settings"]["garmin"]["autoImage"], true);
        assert_eq!(other["profile"]["settings"]["garmin"]["imageNoticeSeen"], false);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn profile_lifecycle() {
        let dir = tmp("life");
        let s = Store::new(&dir);
        let first = s.active_id();
        let mut p = s.active_profile();
        p["settings"]["ftp"] = json!(300);
        p["settings"]["zwoDir"] = json!("/w");
        p["settings"]["language"] = json!("de");
        s.save_profile(p).unwrap();

        let a = s.create_profile("  Anna ").unwrap();
        assert_eq!(a["profile"]["name"], "Anna");
        assert_eq!(a["profile"]["settings"]["ftp"], 250); // own rider data
        assert_eq!(a["profile"]["settings"]["zwoDir"], "/w"); // inherited machine setting
        assert_eq!(a["profile"]["settings"]["language"], "de"); // inherited UI language
        let anna = a["activeProfile"].as_str().unwrap().to_string();
        assert_ne!(anna, first);

        s.set_secret(&anna, "garmin", json!({"accessToken": "t"})).unwrap();
        assert_eq!(s.secret(&anna, "garmin")["accessToken"], "t");

        let a = s.switch_profile(&first).unwrap();
        assert_eq!(a["profile"]["settings"]["ftp"], 300);
        s.rename_profile(&anna, "Anna B").unwrap();
        let a = s.delete_profile(&anna).unwrap();
        assert_eq!(a["profiles"].as_array().unwrap().len(), 1);
        assert!(s.secret(&anna, "garmin").is_null());
        assert!(s.delete_profile(&first).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn active_id_follows_the_active_profile() {
        let dir = tmp("active-id");
        let s = Store::new(&dir);
        let first = s.active_id();
        assert!(!first.is_empty());
        let a = s.create_profile("Anna").unwrap();
        let anna = a["profile"]["id"].as_str().unwrap().to_string();
        assert_eq!(s.active_id(), anna, "a new profile becomes active");
        s.switch_profile(&first).unwrap();
        assert_eq!(s.active_id(), first, "switching back changes the id again");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn active_id_falls_back_when_active_profile_is_missing() {
        let dir = tmp("active-id-missing");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("state.json"),
            r#"{"version":2,"activeProfile":"p_missing","profiles":{"p_1":{"id":"p_1","name":"Lena"}}}"#,
        )
        .unwrap();
        let s = Store::new(&dir);
        let id = s.active_id();
        assert!(!id.is_empty(), "the repaired pointer names a real profile");
        let profiles = s.app_state()["profiles"].as_array().unwrap().clone();
        assert!(profiles.iter().any(|p| p["id"].as_str() == Some(id.as_str())), "{id} exists in profiles");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn active_id_is_empty_when_the_state_file_is_unreadable() {
        let dir = tmp("active-id-unreadable");
        let s = Store::new(&dir);
        let existing = s.active_id();
        assert!(!existing.is_empty());
        // a directory where the file should be: exists, but can't be read or parsed as a file
        std::fs::remove_file(dir.join("state.json")).unwrap();
        std::fs::create_dir_all(dir.join("state.json").join("x")).unwrap();
        let id = s.active_id(); // must not panic
        assert_ne!(id, existing, "nothing readable, so no stored id is reported");
        assert!(dir.join("state.json").is_dir(), "the unreadable data is left untouched");
        let _ = std::fs::remove_dir_all(dir);
    }

    fn corrupt_copies(dir: &Path, name: &str) -> Vec<String> {
        std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| n.starts_with(&format!("{name}.corrupt-")))
            .collect()
    }

    #[test]
    fn damaged_state_is_kept_not_overwritten() {
        let dir = tmp("corrupt");
        std::fs::create_dir_all(&dir).unwrap();
        // a file cut off mid-write
        let broken = r#"{"version":2,"activeProfile":"p_1","profiles":{"p_1":{"name":"Lena","hist"#;
        std::fs::write(dir.join("state.json"), broken).unwrap();
        let s = Store::new(&dir);
        assert_eq!(s.app_state()["profiles"].as_array().unwrap().len(), 1);
        let aside = corrupt_copies(&dir, "state.json");
        assert_eq!(aside.len(), 1, "the damaged file is moved aside");
        assert_eq!(std::fs::read_to_string(dir.join(&aside[0])).unwrap(), broken);
        // the fresh document is valid JSON again
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("state.json")).unwrap()).unwrap();
        assert!(v["profiles"].is_object());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn damaged_secrets_are_kept() {
        let dir = tmp("corrupt-secrets");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("secrets.json"), "{\"profiles\":{\"p_1\":").unwrap();
        let s = Store::new(&dir);
        assert!(s.secret("p_1", "garmin").is_null());
        s.set_secret("p_1", "garmin", json!({ "ok": true })).unwrap();
        assert_eq!(corrupt_copies(&dir, "secrets.json").len(), 1);
        assert_eq!(s.secret("p_1", "garmin")["ok"], true);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn unreadable_state_refuses_writes() {
        let dir = tmp("unreadable");
        // a directory where the file should be: exists, but can't be read or parsed as a file
        std::fs::create_dir_all(dir.join("state.json").join("x")).unwrap();
        let s = Store::new(&dir);
        assert!(s.load().is_err());
        assert!(s.save_profile(s.active_profile()).is_err(), "no write may replace unreadable data");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The root `updates.auto` key is machine-local and read back by `update_status`; a document
    /// without it (older state.json) means automatic updates are on.
    #[test]
    fn auto_update_preference_is_read_back() {
        let dir = tmp("update-pref");
        let s = Store::new(&dir);
        assert!(s.auto_update(), "missing key defaults to on");
        s.update(|doc| {
            doc["updates"]["auto"] = json!(false);
            Ok(())
        })
        .unwrap();
        assert!(!s.auto_update());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// AI assistant access is off without data or the key, and writes never outlive access.
    #[test]
    fn mcp_access_is_off_by_default_and_writes_need_access() {
        let dir = tmp("mcp-access");
        let s = Store::new(&dir);
        assert_eq!(s.mcp_access(), McpAccess::default(), "no state.json: no access");
        assert!(!dir.join("state.json").exists(), "reading access creates no data");
        s.save_profile(s.active_profile()).unwrap();
        assert_eq!(s.mcp_access(), McpAccess::default(), "older state.json without the key: no access");
        let all = McpAccess { enabled: true, write: true, edit: true };
        assert_eq!(s.set_mcp_access(true, true, true).unwrap(), all);
        assert_eq!(s.mcp_access(), all);
        let read = McpAccess { enabled: true, write: false, edit: false };
        assert_eq!(s.set_mcp_access(true, false, true).unwrap(), read, "changing plans needs writes");
        assert_eq!(s.set_mcp_access(false, true, true).unwrap(), McpAccess::default(), "turning access off turns the rest off");
        let raw = json!({ "mcp": { "enabled": false, "write": true, "edit": true } });
        assert_eq!(McpAccess::from_doc(&raw), McpAccess::default(), "hand-edited flags need access too");
        let older = json!({ "mcp": { "enabled": true, "write": true } });
        assert_eq!(
            McpAccess::from_doc(&older),
            McpAccess { enabled: true, write: true, edit: false },
            "an update doesn't allow plan changes"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn iso_time() {
        assert_eq!(iso_from_unix(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_from_unix(1_792_224_000), "2026-10-17T08:00:00Z");
        assert_eq!(iso_from_unix(951_782_400), "2000-02-29T00:00:00Z");
    }

    /// The Windows ACL call for `secrets.json`. Built and checked here (it only runs on Windows):
    /// the executable must be absolute, and the grant names the current user only.
    #[test]
    fn windows_owner_only_acl() {
        let file = Path::new(r"C:\Users\lena\AppData\Roaming\dev.steffenr.zwotrainer\secrets.json.tmp");
        let args = owner_only_args(file, Some(r"C:\Windows"), Some("LAPTOP"), Some("lena")).unwrap();
        let s: Vec<String> = args.iter().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args[0], Path::new(r"C:\Windows").join("System32").join("icacls.exe").into_os_string());
        #[cfg(windows)]
        assert!(Path::new(&args[0]).is_absolute(), "no current-directory lookup");
        assert_eq!(args[1], file.as_os_str(), "the tmp file, so the rename keeps the ACL");
        assert_eq!(&s[2..], ["/inheritance:r", "/grant:r", r"LAPTOP\lena:(F)"]);
        // no SystemRoot / no domain: still safe, still the default system path
        let args = owner_only_args(file, None, None, Some("lena")).unwrap();
        let s: Vec<String> = args.iter().map(|a| a.to_string_lossy().to_string()).collect();
        assert_eq!(args[0], Path::new(r"C:\Windows").join("System32").join("icacls.exe").into_os_string());
        assert_eq!(s[4], "lena:(F)");
        // unknown user: no ACL change at all rather than a wrong one
        assert!(owner_only_args(file, None, Some("LAPTOP"), None).is_none());
        assert!(owner_only_args(file, None, None, Some("  ")).is_none());
        assert_eq!(acl_account(Some("D"), Some("u")), Some(r"D\u".into()));
        assert_eq!(acl_account(Some(""), Some("u")), Some("u".into()));
    }

    /// One history entry of realistic size, based on finishRide in ui/js/ride/summary.js.
    fn history_entry(i: usize) -> Value {
        let at = iso_from_unix(1_700_000_000 + i as i64 * 86_400);
        let week = i % 12 + 1;
        let session = i % 7 + 1;
        json!({
            "file": format!("Build Me Up/Week {week}/Sweet Spot {session}.zwo"),
            "plan": format!("Build Me Up/Week {week}"),
            "title": format!("Sweet Spot {session}"),
            "startedAt": at.clone(),
            "at": at,
            "status": "done",
            "planDuration": 3600,
            "doneDuration": 3540 + i % 60,
            "completed": true,
            "avgPower": 180 + i % 40,
            "np": 190 + i % 40,
            "avgHr": 130 + i % 20,
            "maxHr": 160 + i % 20,
            "avgCadence": 85 + i % 10,
            "kj": 500 + i % 100,
            "tss": 60 + i % 30,
            "fitPath": format!("/Users/lena/Library/Application Support/dev.steffenr.zwotrainer/activities/p_1a2b3c/2026-12-19-ride-{i}.fit"),
            "distanceKm": 24.5,
            "garmin": { "activityId": 1_000_000_000 + i, "at": iso_from_unix(1_700_000_000 + i as i64 * 86_400) },
            "services": { "intervals": {
                "id": format!("i{}", 900_000 + i),
                "url": format!("https://intervals.icu/activities/i{}", 900_000 + i),
                "at": iso_from_unix(1_700_000_000 + i as i64 * 86_400)
            } }
        })
    }

    fn median_ms(mut times: Vec<f64>) -> f64 {
        times.sort_by(f64::total_cmp);
        let mid = times.len() / 2;
        if times.len().is_multiple_of(2) {
            (times[mid - 1] + times[mid]) / 2.0
        } else {
            times[mid]
        }
    }

    /// Per-call times in milliseconds of 100 calls.
    fn time_ms(mut f: impl FnMut()) -> Vec<f64> {
        (0..100)
            .map(|_| {
                let t = std::time::Instant::now();
                f();
                t.elapsed().as_secs_f64() * 1000.0
            })
            .collect()
    }

    /// Not a correctness test: measures what a long ride history costs per `Store` call, so a
    /// cache (see the review's "Store cost") is only designed with numbers. Kept out of normal
    /// runs; run it in release for usable numbers:
    /// `cargo test --release store_calls_stay_fast -- --ignored --nocapture`
    #[test]
    #[ignore = "timing only: run it explicitly in release with --ignored --nocapture"]
    fn store_calls_stay_fast_with_a_long_history() {
        let dir = tmp("store-cost");
        let s = Store::new(&dir);
        let mut profile = s.active_profile();
        profile["history"] = Value::Array((0..5000).map(history_entry).collect());
        s.save_profile(profile.clone()).unwrap();
        let size = std::fs::metadata(dir.join("state.json")).map_or(0, |m| m.len());

        let id_ms = median_ms(time_ms(|| {
            let _ = s.active_id();
        }));
        let read_ms = median_ms(time_ms(|| {
            let _ = s.read(|d| d["activeProfile"].clone());
        }));
        let save_ms = median_ms(time_ms(|| s.save_profile(profile.clone()).unwrap()));

        println!("state.json with 5,000 history entries: {size} bytes");
        println!("active_id()                         median {id_ms:8.3} ms");
        println!("read(|d| d[\"activeProfile\"].clone()) median {read_ms:8.3} ms");
        println!("save_profile(profile.clone())       median {save_ms:8.3} ms");
        println!("(100 calls each, release build)");
        let _ = std::fs::remove_dir_all(dir);
    }
}
