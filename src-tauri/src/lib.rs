// Tests may unwrap; production code may not (Cargo.toml enables the lint).
#![cfg_attr(test, allow(clippy::unwrap_used))]

mod activity_image;
mod battery;
mod ble;
mod builder;
mod fit;
mod garmin;
mod library;
#[cfg(feature = "mcp")]
pub mod mcp;
mod obc;
mod plan;
mod plan_edit;
mod publish;
mod rebalance;
mod ride_window;
mod services;
mod shifter;
mod state;
mod sync;
mod updater;
mod watch;
mod zwo;

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

struct App {
    store: Arc<state::Store>,
    cache: Arc<library::Cache>,
    watch: Arc<watch::LibraryWatch>,
    ble: Arc<ble::Ble>,
    shifters: Arc<shifter::Controllers>,
    awake: Mutex<Option<std::process::Child>>,
}

type Res<T> = Result<T, String>;

// ---------------------------------------------------------------- profiles & state

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn app_state(app: State<'_, App>) -> Value {
    app.store.app_state()
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn save_profile(app: State<'_, App>, profile: Value) -> Res<()> {
    app.store.save_profile(profile)
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn create_profile(app: State<'_, App>, name: String) -> Res<Value> {
    app.store.create_profile(&name)
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn rename_profile(app: State<'_, App>, id: String, name: String) -> Res<Value> {
    app.store.rename_profile(&id, &name)
}

/// Name and/or avatar ({ color, emoji }) of a rider.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn edit_profile(app: State<'_, App>, id: String, name: Option<String>, avatar: Option<Value>) -> Res<Value> {
    app.store.edit_profile(&id, name.as_deref(), avatar.as_ref())
}

// ---------------------------------------------------------------- app updates

/// Newer release? `{ version, current, notes }` or `null`. The UI never calls this during a ride.
#[tauri::command]
async fn update_check(handle: tauri::AppHandle) -> Res<Value> {
    updater::check(&handle).await
}

/// Download and install the update found by `update_check`, then restart the app.
#[tauri::command]
async fn update_install(handle: tauri::AppHandle) -> Res<()> {
    updater::install(handle).await
}

/// Machine-local update preferences ({ auto }); stays out of profile sync.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn update_prefs(handle: tauri::AppHandle, app: State<'_, App>, auto: bool) -> Res<Value> {
    let configured = updater::configured(&handle);
    app.store.update(|doc| {
        doc["updates"]["auto"] = json!(auto);
        let mut u = doc["updates"].clone();
        u["available"] = json!(configured);
        Ok(u)
    })
}

/// Update preferences plus whether this build can update itself at all.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn update_status(handle: tauri::AppHandle, app: State<'_, App>) -> Value {
    json!({ "auto": app.store.auto_update(), "available": updater::configured(&handle) })
}

// ---------------------------------------------------------------- AI assistants (MCP)

/// The program an MCP client starts: this executable, or the AppImage around it (the executable
/// itself lives in a temporary mount whose path changes on every start).
fn mcp_program() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE").map(PathBuf::from).or_else(|| std::env::current_exe().ok())
}

/// Access ({ enabled, write, edit }), whether this build serves MCP, and the client configuration to copy.
fn mcp_status_of(access: state::McpAccess) -> Value {
    let program = mcp_program().map(|p| p.display().to_string());
    let config = program.as_ref().map(|command| {
        let doc = json!({ "mcpServers": { "zwotrainer": { "command": command, "args": ["mcp"] } } });
        serde_json::to_string_pretty(&doc).unwrap_or_default()
    });
    json!({
        "available": cfg!(feature = "mcp") && program.is_some(),
        "enabled": access.enabled,
        "write": access.write,
        "edit": access.edit,
        "command": program,
        "config": config,
    })
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn mcp_status(app: State<'_, App>) -> Value {
    mcp_status_of(app.store.mcp_access())
}

/// Machine-local like the update preference; stays out of profile sync. The MCP server reads it
/// on every request, so a change applies without restarting anything.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn mcp_prefs(app: State<'_, App>, enabled: bool, write: bool, edit: bool) -> Res<Value> {
    Ok(mcp_status_of(app.store.set_mcp_access(enabled, write, edit)?))
}

// ---------------------------------------------------------------- profile sync

#[tauri::command]
fn sync_targets() -> Vec<Value> {
    sync::targets()
}

/// Choose the sync folder ({ provider, dir, auto }) or switch sync off (provider "off").
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn sync_config(app: State<'_, App>, provider: String, dir: Option<String>, auto: Option<bool>) -> Res<Value> {
    app.store.update(|doc| {
        if provider == "off" {
            doc["sync"] = json!({ "provider": "off" });
        } else {
            let dir = dir.filter(|d| !d.is_empty()).ok_or("Choose a folder")?;
            doc["sync"] = json!({ "provider": provider, "dir": dir, "auto": auto.unwrap_or(true) });
        }
        Ok(doc["sync"].clone())
    })
}

#[tauri::command]
async fn sync_now(app: State<'_, App>) -> Res<Value> {
    let store = app.store.clone();
    let r = tokio::task::spawn_blocking(move || sync::run(&store)).await.map_err(|e| e.to_string())?;
    if let Err(e) = &r {
        let msg = e.clone();
        let _ = app.store.update(|doc| {
            doc["sync"]["lastError"] = json!(msg);
            Ok(())
        });
    }
    r
}

#[tauri::command]
async fn pick_sync_dir(handle: tauri::AppHandle) -> Res<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    handle.dialog().file().set_title("Folder to sync zwoTrainer profiles through").pick_folder(move |p| {
        let _ = tx.send(p);
    });
    let Some(picked) = rx.await.map_err(|e| e.to_string())? else { return Ok(None) };
    Ok(Some(picked.into_path().map_err(|e| e.to_string())?.display().to_string()))
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn delete_profile(app: State<'_, App>, id: String) -> Res<Value> {
    app.store.delete_profile(&id)
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn switch_profile(app: State<'_, App>, id: String) -> Res<Value> {
    app.store.switch_profile(&id)
}

// ---------------------------------------------------------------- library

/// Scanning reads up to thousands of files: on a blocking thread, never on an async worker
/// (Bluetooth events and other commands run there). Every scan also makes sure the scanned folder
/// is watched (watch.rs), so a newly picked folder or rider is followed and outside changes emit
/// `library-changed`. Every 100th file emits `library-progress` with the count, for the start screen.
#[tauri::command]
async fn scan_library(handle: tauri::AppHandle, app: State<'_, App>) -> Res<library::Library> {
    let (root, cache, watch) = (app.store.zwo_dir(), app.cache.clone(), app.watch.clone());
    tokio::task::spawn_blocking(move || {
        let changed = handle.clone();
        watch.ensure(&root, move || {
            let _ = changed.emit("library-changed", ());
        });
        let mut read = 0_u32;
        cache.scan_reporting(&root, &mut || {
            read += 1;
            if read.is_multiple_of(100) {
                let _ = handle.emit("library-progress", read);
            }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn load_workout(app: State<'_, App>, file: String) -> Res<library::LoadedWorkout> {
    let root = app.store.zwo_dir();
    tokio::task::spawn_blocking(move || library::load(&root, &file)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_workout(
    app: State<'_, App>,
    root: String,
    document: builder::Document,
    source: Option<builder::Source>,
) -> Res<builder::Saved> {
    let dir = app.store.zwo_dir();
    if dir.display().to_string() != root || !dir.is_dir() {
        return Err("Workouts folder changed. Choose it again.".into());
    }
    let cache = app.cache.clone();
    tokio::task::spawn_blocking(move || {
        let saved = builder::save(&dir, &document, source)?;
        cache.invalidate(&dir.join(&saved.file));
        Ok(saved)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_plan(app: State<'_, App>, root: String, name: String, overview: String, weeks: Vec<Vec<plan::Session>>) -> Res<Value> {
    let store = app.store.clone();
    tokio::task::spawn_blocking(move || plan::save_selected(&store, &root, &name, &overview, &weeks)).await.map_err(|e| e.to_string())?
}

/// Better days for the workouts of a plan, for the rider to confirm. Changes nothing.
#[tauri::command]
async fn rebalance_preview(app: State<'_, App>, id: String) -> Res<Value> {
    let store = app.store.clone();
    tokio::task::spawn_blocking(move || rebalance::preview(&store, &id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rebalance_save(app: State<'_, App>, id: String, moves: Vec<rebalance::Move>) -> Res<()> {
    let store = app.store.clone();
    tokio::task::spawn_blocking(move || rebalance::save(&store, &id, moves)).await.map_err(|e| e.to_string())?
}

/// Native folder picker; stores the choice in the active profile (None if cancelled).
#[tauri::command]
async fn pick_zwo_dir(handle: tauri::AppHandle, app: State<'_, App>) -> Res<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dlg = handle.dialog().file().set_title("Choose your ZWO workouts folder");
    let current = app.store.zwo_dir();
    if current.is_dir() {
        dlg = dlg.set_directory(current);
    }
    dlg.pick_folder(move |p| {
        let _ = tx.send(p);
    });
    let Some(picked) = rx.await.map_err(|e| e.to_string())? else { return Ok(None) };
    let path: PathBuf = picked.into_path().map_err(|e| e.to_string())?;
    app.store.set_setting("zwoDir", json!(path.display().to_string()))?;
    Ok(Some(path.display().to_string()))
}

// ---------------------------------------------------------------- library admin

/// Show a workout file or plan folder (library-relative path, "" = root) in Finder.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn reveal_in_library(handle: tauri::AppHandle, app: State<'_, App>, rel: String) -> Res<()> {
    let root = app.store.zwo_dir();
    let abs = if rel.is_empty() { root } else { library::inside_root(&root, &rel)? };
    if !abs.exists() {
        return Err(format!("{} no longer exists", abs.display()));
    }
    handle.opener().reveal_item_in_dir(&abs).map_err(|e| e.to_string())
}

/// Move a workout file or a whole plan folder to the macOS Trash (recoverable).
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn trash_in_library(app: State<'_, App>, rel: String) -> Res<()> {
    if rel.trim().is_empty() {
        return Err("Refusing to delete the whole library".into());
    }
    let root = app.store.zwo_dir();
    let abs = library::inside_root(&root, &rel)?;
    let meta = std::fs::metadata(&abs).map_err(|e| format!("{rel}: {e}"))?;
    if meta.is_file() && !rel.to_ascii_lowercase().ends_with(".zwo") {
        return Err("Only .zwo files can be deleted here".into());
    }
    trash::delete(&abs).map_err(|e| format!("Could not move to Trash: {e}"))
}

// ---------------------------------------------------------------- activities

fn safe_name(s: &str) -> String {
    let n: String = s.chars().map(|c| if c.is_alphanumeric() || c == '-' { c } else { '_' }).collect();
    // Leave room under 255 bytes for the timestamp, a collision suffix and .garmin.fit.
    let mut name: String = n.trim_matches('_').chars().take(60).collect();
    while name.len() > 200 {
        name.pop();
    }
    name
}

const ACTIVITY_SUFFIXES: &[&str] = &[".fit", ".garmin.fit", ".png"];

/// First of `base`, `base-2`, `base-3`… for which no `dir/<stem><suffix>` exists yet.
fn free_stem(dir: &Path, base: &str, suffixes: &[&str]) -> String {
    let taken = |stem: &str| suffixes.iter().any(|x| dir.join(format!("{stem}{x}")).symlink_metadata().is_ok());
    if !taken(base) {
        return base.to_string();
    }
    (2..).map(|n| format!("{base}-{n}")).find(|s| !taken(s)).unwrap_or_default()
}

/// Where `garmin_import` puts its copy: the same name again when that file already is this
/// ride (imported twice), otherwise the first free `-2`, `-3`… name; never another ride's file.
fn garmin_copy_path(folder: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let base = name.strip_suffix(".fit").unwrap_or(name);
    // a length check first: a large unrelated file with that name is never read whole
    let same_or_free = |p: &PathBuf| {
        !p.exists() || (p.metadata().is_ok_and(|m| m.len() == bytes.len() as u64) && std::fs::read(p).is_ok_and(|b| b == bytes))
    };
    std::iter::once(base.to_string())
        .chain((2..).map(|n| format!("{base}-{n}")))
        .map(|s| folder.join(format!("{s}.fit")))
        .find(same_or_free)
        .unwrap_or_else(|| folder.join(name))
}

#[cfg(test)]
thread_local! {
    static AFTER_FILE_SYNC: std::cell::Cell<Option<Box<dyn FnOnce()>>> = const { std::cell::Cell::new(None) };
}

/// A synced temporary file awaiting an atomic rename. Drop cleans up failed or cancelled writes.
struct StagedFile {
    tmp: PathBuf,
    destination: PathBuf,
    published: bool,
}

impl StagedFile {
    fn new(path: &Path, bytes: &[u8]) -> Res<Self> {
        use std::io::Write;
        // A short, unique file in the same directory avoids following stale temp links.
        let tmp = path.with_file_name(format!(".{}.tmp", uuid::Uuid::new_v4()));
        let mut f = std::fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
        let staged = Self { tmp, destination: path.to_owned(), published: false };
        f.write_all(bytes).and_then(|_| f.sync_all()).map_err(|e| format!("{}: {e}", path.display()))?;
        drop(f);
        #[cfg(test)]
        if let Some(wait) = AFTER_FILE_SYNC.take() {
            wait();
        }
        Ok(staged)
    }

    fn publish(mut self) -> Res<()> {
        std::fs::rename(&self.tmp, &self.destination).map_err(|e| format!("{}: {e}", self.destination.display()))?;
        self.published = true;
        Ok(())
    }
}

impl Drop for StagedFile {
    fn drop(&mut self) {
        if !self.published {
            let _ = std::fs::remove_file(&self.tmp);
        }
    }
}

/// Write a file completely or not at all: tmp file, fsync, rename (like `state::write_json`).
fn write_bytes(path: &Path, bytes: &[u8]) -> Res<()> {
    StagedFile::new(path, bytes)?.publish()
}

/// The ride file a command got from the UI: a `.fit` directly inside the active rider's
/// activities folder (where `save_activity` and sync put them), so a compromised page can't
/// export or upload any other readable file.
fn ride_file(app: &App, path: &str) -> Res<PathBuf> {
    in_activities(&app.store.activities_dir(&app.store.active_id()), Path::new(path))
}

fn in_activities(dir: &Path, path: &Path) -> Res<PathBuf> {
    let outside = || "This ride file isn't in the rider's activities folder".to_string();
    if path.extension().and_then(|e| e.to_str()) != Some("fit") {
        return Err(outside());
    }
    // resolved, so `..` and symlinks can't lead out
    let file = path.canonicalize().map_err(|e| format!("{}: {e}", path.display()))?;
    let dir = dir.canonicalize().map_err(|_| outside())?;
    if file.parent() == Some(dir.as_path()) {
        Ok(file)
    } else {
        Err(outside())
    }
}

/// The power figures of a finished ride, as the FIT files get them. Separate from `save_activity`
/// so the summary and history still have them when saving fails.
#[tauri::command]
async fn ride_metrics(window: tauri::WebviewWindow, power: Vec<Option<f64>>, ftp: Option<u32>) -> Res<fit::PowerMetrics> {
    activity_image::main_window(window.label())?;
    Ok(fit::power_metrics(&power, ftp))
}

/// Encode a finished ride as FIT and store it with the profile: a generic file
/// (export) plus a Garmin-flavoured copy for Garmin Connect. Returns { path, garminPath, summary }.
#[tauri::command]
async fn save_activity(window: tauri::WebviewWindow, app: State<'_, App>, ride: fit::Ride) -> Res<Value> {
    activity_image::main_window(window.label())?;
    save_fit(&app.store, &ride)
}

fn save_fit(store: &state::Store, ride: &fit::Ride) -> Res<Value> {
    let (bytes, summary) = fit::encode(ride, fit::Flavor::Generic)?;
    let (garmin, _) = fit::encode(ride, fit::Flavor::Garmin)?;
    // Serialize stem allocation with concurrent recordings and profile deletion.
    store.read(|doc| {
        let profile = doc["activeProfile"].as_str().ok_or("Unknown rider")?;
        // Follow a folder that the rider moved and linked back: losing the recording is worse.
        // Images stay strict (`checked_activities_dir`).
        let dir = store.activities_dir(profile);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let start = state::iso_from_unix(ride.samples[0].wall / 1000);
        let base = format!("{}_{}", start[..16].replace([':', 'T'], "-"), safe_name(&ride.name));
        // two rides started in the same minute must not share (and overwrite) one file
        let stem = free_stem(&dir, &base, ACTIVITY_SUFFIXES);
        let path = dir.join(format!("{stem}.fit"));
        let gpath = dir.join(format!("{stem}.garmin.fit"));
        write_bytes(&path, &bytes)?;
        write_bytes(&gpath, &garmin)?;
        Ok(json!({ "path": path.display().to_string(), "garminPath": gpath.display().to_string(), "summary": summary }))
    })?
}

/// A ride ID is only useful together with the active profile and a local recording.
#[tauri::command]
async fn begin_activity_image(window: tauri::WebviewWindow, app: State<'_, App>, rider_id: String, ride_id: String) -> Res<String> {
    activity_image::main_window(window.label())?;
    activity_image::begin(&app.store, &rider_id, &ride_id)
}

fn decode_image(png: String) -> Res<Vec<u8>> {
    use base64::prelude::*;
    if png.len() > activity_image::MAX_PNG_BYTES.div_ceil(3) * 4 {
        return Err("Image too large".into());
    }
    BASE64_STANDARD.decode(png).map_err(|_| "Invalid image encoding".into())
}

#[tauri::command]
async fn save_activity_image(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    rider_id: String,
    ride_id: String,
    token: String,
    png: String,
) -> Res<()> {
    activity_image::main_window(window.label())?;
    let store = app.store.clone();
    tokio::task::spawn_blocking(move || {
        let bytes = decode_image(png)?;
        activity_image::save(&store, &rider_id, &ride_id, &token, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_activity_image(window: tauri::WebviewWindow, app: State<'_, App>, rider_id: String, ride_id: String) -> Res<String> {
    use base64::prelude::*;
    activity_image::main_window(window.label())?;
    let store = app.store.clone();
    tokio::task::spawn_blocking(move || activity_image::read(&store, &rider_id, &ride_id).map(|bytes| BASE64_STANDARD.encode(bytes)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn activity_images(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    rider_id: String,
    ride_ids: Vec<String>,
) -> Res<std::collections::HashMap<String, activity_image::Status>> {
    activity_image::main_window(window.label())?;
    activity_image::available(&app.store, &rider_id, &ride_ids)
}

#[tauri::command]
async fn export_activity_image(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    rider_id: String,
    ride_id: String,
    cached: Option<String>,
) -> Res<activity_image::Export> {
    activity_image::main_window(window.label())?;
    let store = app.store.clone();
    tokio::task::spawn_blocking(move || {
        let cached = cached.map(decode_image).transpose()?;
        activity_image::export(&store, &rider_id, &ride_id, cached, |name| {
            let mut dialog = window.dialog().file().set_parent(&window).set_file_name(name).add_filter("PNG", &["png"]);
            if let Some(dir) = dirs::download_dir() {
                dialog = dialog.set_directory(dir);
            }
            dialog.blocking_save_file()?.into_path().ok()
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Save a copy of a stored activity via the native save dialog.
#[tauri::command]
async fn export_activity(handle: tauri::AppHandle, app: State<'_, App>, path: String) -> Res<Option<String>> {
    let src = ride_file(&app, &path)?;
    let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("ride.fit").to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dlg = handle.dialog().file().set_file_name(&name).add_filter("FIT activity", &["fit"]);
    if let Some(d) = dirs::download_dir() {
        dlg = dlg.set_directory(d);
    }
    dlg.save_file(move |p| {
        let _ = tx.send(p);
    });
    let Some(p) = rx.await.map_err(|e| e.to_string())? else { return Ok(None) };
    let dst = p.into_path().map_err(|e| e.to_string())?;
    std::fs::copy(&src, &dst).map_err(|e| format!("{}: {e}", src.display()))?;
    Ok(Some(dst.display().to_string()))
}

/// Garmin Connect offers no upload API to individuals. Copy the Garmin-flavoured FIT into
/// the rider's Garmin folder
/// (default: Downloads), reveal it in Finder and open Garmin Connect's import page.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn garmin_import(handle: tauri::AppHandle, app: State<'_, App>, path: String) -> Res<String> {
    let src = ride_file(&app, &path)?;
    let gsrc = src.with_extension("garmin.fit");
    let src = if gsrc.exists() { gsrc } else { src };
    let folder = app.store.active_profile()["settings"]["garmin"]["folder"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(state::expand)
        .or_else(dirs::download_dir)
        .ok_or("No folder for Garmin files")?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("ride.fit").replace(".garmin.fit", ".fit");
    let bytes = std::fs::read(&src).map_err(|e| format!("{}: {e}", src.display()))?;
    let dst = garmin_copy_path(&folder, &name, &bytes);
    if !dst.exists() {
        write_bytes(&dst, &bytes)?;
    }
    let opener = handle.opener();
    let _ = opener.reveal_item_in_dir(&dst);
    opener.open_url("https://connect.garmin.com/modern/import-data", None::<&str>).map_err(|e| e.to_string())?;
    Ok(dst.display().to_string())
}

/// Folder picker for the Garmin FIT copies.
#[tauri::command]
async fn pick_garmin_dir(handle: tauri::AppHandle, app: State<'_, App>) -> Res<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    handle.dialog().file().set_title("Where should Garmin FIT files be saved?").pick_folder(move |p| {
        let _ = tx.send(p);
    });
    let Some(picked) = rx.await.map_err(|e| e.to_string())? else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?.display().to_string();
    let mut garmin = app.store.active_profile()["settings"]["garmin"].clone();
    if !garmin.is_object() {
        garmin = json!({});
    }
    garmin["folder"] = json!(path);
    app.store.set_setting("garmin", garmin)?;
    Ok(Some(path))
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn open_url(handle: tauri::AppHandle, url: String) -> Res<()> {
    const ALLOWED: &[&str] = &["https://connect.garmin.com/", "https://intervals.icu/", "https://t.coros.com/"];
    if !ALLOWED.iter().any(|p| url.starts_with(p)) {
        return Err("URL not allowed".into());
    }
    handle.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Open an https link from a plan description in the default browser. Plain `http` is refused:
/// descriptions come from downloaded workout folders, and a ride app has no reason to start a
/// plaintext web session.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn open_link(handle: tauri::AppHandle, url: String) -> Res<()> {
    if !url.starts_with("https://") {
        return Err("Only https links can be opened".into());
    }
    handle.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- macOS app menu

#[cfg(target_os = "macos")]
const WEBSITE: &str = "https://zwotrainer.cc/";
#[cfg(target_os = "macos")]
const SOURCE: &str = "https://github.com/steffenr/zwo-trainer";

/// Tauri's default macOS menu with the licence in "About zwoTrainer" and links to the
/// website and the source code in the Help menu.
#[cfg(target_os = "macos")]
fn app_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, HELP_SUBMENU_ID};
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        let pkg = app.package_info();
        let about = PredefinedMenuItem::about(
            app,
            None,
            Some(AboutMetadata {
                name: Some(pkg.name.clone()),
                version: Some(pkg.version.to_string()),
                copyright: app.config().bundle.copyright.clone(),
                credits: Some("MIT License".into()),
                ..Default::default()
            }),
        )?;
        app_menu.remove_at(0)?;
        app_menu.insert(&about, 0)?;
    }
    if let Some(MenuItemKind::Submenu(help)) = menu.get(HELP_SUBMENU_ID) {
        help.append(&MenuItem::with_id(app, "website", "zwoTrainer Website", true, None::<&str>)?)?;
        help.append(&MenuItem::with_id(app, "source", "Source Code on GitHub", true, None::<&str>)?)?;
    }
    Ok(menu)
}

// ---------------------------------------------------------------- other platforms

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn services_status(app: State<'_, App>) -> Vec<Value> {
    let profile = app.store.active_id();
    services::status(|k| app.store.secret(&profile, k))
}

/// Connect Intervals.icu with the rider's personal API key.
#[tauri::command]
async fn service_connect(app: State<'_, App>, id: String, api_key: Option<String>) -> Res<Vec<Value>> {
    let s = services::get(&id)?;
    let profile = app.store.active_id();
    let rec = match s.kind {
        services::Kind::ApiKey => services::intervals_connect(api_key.as_deref().unwrap_or("")).await?,
        services::Kind::Manual => return Err(format!("{} has no account connection — use the manual import", s.name)),
    };
    app.store.set_secret(&profile, &services::secret_key(&id), rec)?;
    Ok(services_status(app))
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn service_disconnect(app: State<'_, App>, id: String) -> Res<Vec<Value>> {
    services::get(&id)?;
    app.store.set_secret(&app.store.active_id(), &services::secret_key(&id), json!({}))?;
    Ok(services_status(app))
}

/// Upload a stored ride to a connected platform → { id, url }.
#[tauri::command]
async fn service_upload(app: State<'_, App>, id: String, path: String, name: String, description: String) -> Res<Value> {
    let s = services::get(&id)?;
    let profile = app.store.active_id();
    let rec = app.store.secret(&profile, &services::secret_key(&id));
    let file = ride_file(&app, &path)?;
    services::upload(s, &rec, &file, &name, &description).await
}

/// Manual route: put the FIT (COROS: a ZIP) into the export folder, show it in Finder and open
/// the platform's upload page for drag & drop.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn service_manual(handle: tauri::AppHandle, app: State<'_, App>, id: String, path: String) -> Res<String> {
    let s = services::get(&id)?;
    let url = s.manual_url.ok_or_else(|| format!("{} has no manual upload page", s.name))?;
    let folder = app.store.active_profile()["settings"]["garmin"]["folder"]
        .as_str()
        .filter(|f| !f.is_empty())
        .map(state::expand)
        .or_else(dirs::download_dir)
        .ok_or("No folder for ride files")?;
    let dst = services::prepare_manual(s, &ride_file(&app, &path)?, &folder)?;
    let opener = handle.opener();
    let _ = opener.reveal_item_in_dir(&dst);
    opener.open_url(url, None::<&str>).map_err(|e| e.to_string())?;
    Ok(dst.display().to_string())
}

// ---------------------------------------------------------------- garmin

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn garmin_status(app: State<'_, App>) -> Value {
    let s = app.store.secret(&app.store.active_id(), "garmin");
    json!({ "connected": s["oauth1"]["token"].is_string(), "name": s["displayName"] })
}

/// May the sign-in window follow `u`? Only what a web page navigates to: `http(s)`, `about:` and
/// `blob:`. A login window has no business opening `file:`, `data:`, `javascript:` or an app's
/// custom scheme (that would read local files or hand the URL to another app).
///
/// Hosts are deliberately **not** pinned to `garmin.com`: wry passes every navigation of the
/// webview to this handler on all three platforms (macOS `decidePolicyForNavigationAction`,
/// WebView2 `NavigationStarting`, WebKitGTK `decide-policy`) without saying which frame it comes
/// from, so a host allowlist would also cancel Garmin's embedded frames — the captcha and the
/// third-party identity providers its SSO page frames — and silently break the sign-in (and with
/// it every Garmin upload) for anyone who gets one. A cancelled navigation is unrecoverable inside
/// the window (it just stays blank), so nothing that could be part of the flow is blocked here;
/// `http` stays allowed for the same reason (WebKit reports the URL before HSTS upgrades it, and
/// Garmin's own `includeSubDomains` HSTS is what keeps it https). The window carries no IPC
/// permission (`capabilities/default.json` lists only `main`), which is what actually keeps it
/// harmless; the ticket sentinel is handled before this in `on_navigation`.
fn web_page(u: &tauri::Url) -> bool {
    matches!(u.scheme(), "http" | "https" | "about" | "blob")
}

/// "Sign in to Garmin": Garmin's own login page in an app window; the service ticket it
/// returns is exchanged for a long-lived token stored for this rider only.
#[tauri::command]
async fn garmin_connect(handle: tauri::AppHandle, app: State<'_, App>) -> Res<Value> {
    let profile = app.store.active_id();
    if let Some(w) = handle.get_webview_window("garmin-login") {
        let _ = w.close();
    }
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let tx = std::sync::Arc::new(Mutex::new(Some(tx)));
    let tx_nav = tx.clone();
    let url: tauri::Url = garmin::signin_url().parse().map_err(|e| format!("{e:?}"))?;
    let win = tauri::WebviewWindowBuilder::new(&handle, "garmin-login", tauri::WebviewUrl::External(url))
        .title("Sign in to Garmin Connect")
        .inner_size(480.0, 720.0)
        .resizable(true)
        .initialization_script(garmin::TICKET_SCRIPT)
        .on_navigation(move |u| {
            if let Some(t) = garmin::ticket_from_url(u.as_str()) {
                if let Some(s) = tx_nav.lock().expect("navigation lock is never poisoned").take() {
                    let _ = s.send(Some(t));
                }
                return false;
            }
            web_page(u)
        })
        .build()
        .map_err(|e| e.to_string())?;
    let tx_close = tx.clone();
    win.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) {
            if let Some(s) = tx_close.lock().expect("close lock is never poisoned").take() {
                let _ = s.send(None);
            }
        }
    });
    let ticket = tokio::time::timeout(Duration::from_secs(600), rx).await;
    let _ = win.close();
    let ticket = ticket.map_err(|_| "Garmin sign-in timed out".to_string())?.map_err(|e| e.to_string())?;
    let ticket = ticket.ok_or("Garmin sign-in was cancelled")?;
    let rec = garmin::login_with_ticket(&ticket, state::unix_now()).await?;
    app.store.set_secret(&profile, "garmin", rec)?;
    Ok(garmin_status(app))
}

#[tauri::command]
fn garmin_disconnect(app: State<'_, App>) -> Res<Value> {
    app.store.set_secret(&app.store.active_id(), "garmin", json!({}))?;
    Ok(garmin_status(app))
}

/// Upload the Garmin-flavoured FIT of a ride; returns { activityId, url } (id may be null while Garmin processes).
#[tauri::command]
async fn garmin_upload(
    app: State<'_, App>,
    ride_id: Option<String>,
    path: String,
    name: Option<String>,
    description: Option<String>,
    start: Option<i64>,
) -> Res<Value> {
    let profile = app.store.active_id();
    let token = garmin_token(&app.store, &profile).await?;
    garmin::Session::new(&token, profile)
        .upload(&app.store, ride_id.as_deref(), &path, name.as_deref().unwrap_or("").trim(), description.as_deref().unwrap_or(""), start)
        .await
}

#[tauri::command]
async fn garmin_check_activity(app: State<'_, App>, ride_id: String) -> Res<Value> {
    let profile = app.store.active_id();
    let token = garmin_token(&app.store, &profile).await?;
    garmin::Session::new(&token, profile).check_activity(&app.store, &ride_id).await
}

#[tauri::command]
async fn activity_photo_status(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    rider_id: String,
    ride_ids: Vec<String>,
) -> Res<std::collections::HashMap<String, Value>> {
    activity_image::main_window(window.label())?;
    garmin::photo_status(&app.store, &rider_id, &ride_ids)
}

#[tauri::command]
async fn attach_garmin_photo(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    rider_id: String,
    ride_id: String,
    automatic: Option<bool>,
) -> Res<Value> {
    let request = if automatic == Some(true) { garmin::PhotoRequest::Automatic } else { garmin::PhotoRequest::Manual };
    photo_action(&window, &app.store, &rider_id, &ride_id, Some(request)).await
}

#[tauri::command]
async fn check_garmin_photo(window: tauri::WebviewWindow, app: State<'_, App>, rider_id: String, ride_id: String) -> Res<Value> {
    photo_action(&window, &app.store, &rider_id, &ride_id, None).await
}

#[tauri::command]
async fn retry_garmin_photo(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    rider_id: String,
    ride_id: String,
    review: Option<String>,
) -> Res<Value> {
    photo_action(&window, &app.store, &rider_id, &ride_id, Some(garmin::PhotoRequest::Retry(review.as_deref()))).await
}

async fn photo_action(
    window: &tauri::WebviewWindow,
    store: &Arc<state::Store>,
    rider_id: &str,
    ride_id: &str,
    request: Option<garmin::PhotoRequest<'_>>,
) -> Res<Value> {
    activity_image::main_window(window.label())?;
    let prepared = request.map(|action| action.prepare(store, rider_id)).transpose()?;
    let status = garmin::photo_status(store, rider_id, &[ride_id.into()])?;
    let result = status.get(ride_id).ok_or("Cannot attach Garmin photo")?;
    let allowed = match request {
        Some(garmin::PhotoRequest::Retry(None)) => matches!(result["status"].as_str(), Some("failed" | "login" | "denied")),
        Some(garmin::PhotoRequest::Retry(Some(_))) | None => result["status"] == "unknown",
        _ => result["status"] == "ready",
    };
    if !allowed || result["blocked"] == true {
        return Ok(result.clone());
    }
    let token = garmin_token(store, rider_id).await?;
    let session = garmin::Session::for_photos(&token, rider_id.into());
    let outcome = session.photo_action(store, ride_id, prepared).await;
    // A replacement view can have missed the initiating promise. No authorization
    // tokens or image data travel with the notification.
    let _ = window.emit("garmin-photo-changed", json!({"riderId":rider_id,"rideId":ride_id}));
    outcome
}

async fn garmin_token(store: &state::Store, profile: &str) -> Res<String> {
    let before = store.secret(profile, "garmin");
    let mut rec = before.clone();
    let token = garmin::bearer(&mut rec, state::unix_now()).await?;
    if rec == before {
        return Ok(token);
    }
    save_garmin_token(store, profile, &before, &rec)
}

/// Save a refreshed bearer unless the rider signed out or in again meanwhile. Two requests can refresh the
/// same expired login at once: the later one takes the bearer already saved, so both match the stored login.
fn save_garmin_token(store: &state::Store, profile: &str, before: &Value, refreshed: &Value) -> Res<String> {
    store.update_secrets(|s| {
        let current = &mut s["profiles"][profile]["garmin"];
        if current.get("oauth1") != before.get("oauth1") {
            return Err("Garmin sign-in changed".into());
        }
        if current.get("oauth2") == before.get("oauth2") {
            for key in ["oauth2", "consumer"] {
                if let Some(value) = refreshed.get(key) {
                    current[key] = value.clone();
                }
            }
        }
        current["oauth2"]["accessToken"].as_str().map(str::to_string).ok_or_else(|| "Garmin is not connected".into())
    })
}

// ---------------------------------------------------------------- system

/// Keep the display awake during a ride, released on stop or exit: `caffeinate` on macOS,
/// `systemd-inhibit` on Linux. (Windows uses the web Screen Wake Lock API in the UI.)
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn keep_awake(app: State<'_, App>, on: bool) {
    let mut g = app.awake.lock().expect("wake lock is never poisoned");
    if let Some(mut c) = g.take() {
        let _ = c.kill();
        let _ = c.wait();
    }
    #[cfg(target_os = "macos")]
    if on {
        *g = std::process::Command::new("caffeinate").args(["-di", "-w", &std::process::id().to_string()]).spawn().ok();
    }
    #[cfg(target_os = "linux")]
    if on {
        *g = std::process::Command::new("systemd-inhibit")
            .args(["--what=idle:sleep", "--who=zwoTrainer", "--why=Workout in progress", "--mode=block", "sleep", "infinity"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .ok();
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    let _ = on;
}

// ---------------------------------------------------------------- bluetooth

#[tauri::command]
async fn ble_scan(app: State<'_, App>, kind: String, secs: Option<u64>) -> Res<Vec<ble::Found>> {
    app.ble.scan(ble::Kind::parse(&kind)?, secs.unwrap_or(4)).await
}

#[tauri::command]
async fn ble_connect(app: State<'_, App>, kind: String, id: String) -> Res<Value> {
    app.ble.connect(ble::Kind::parse(&kind)?, &id).await
}

#[tauri::command]
async fn ble_disconnect(app: State<'_, App>, kind: String) -> Res<()> {
    app.ble.disconnect(ble::Kind::parse(&kind)?).await;
    Ok(())
}

#[tauri::command]
async fn ble_current(app: State<'_, App>, kind: String) -> Res<Option<Value>> {
    Ok(app.ble.current(ble::Kind::parse(&kind)?).await)
}

#[tauri::command]
async fn trainer_set_power(app: State<'_, App>, watts: i32) -> Res<()> {
    app.ble.set_power(watts).await
}

#[tauri::command]
async fn trainer_free_ride(app: State<'_, App>) -> Res<()> {
    app.ble.free_ride().await
}

#[tauri::command]
async fn trainer_resume(app: State<'_, App>) -> Res<()> {
    app.ble.resume().await;
    Ok(())
}

// ---------------------------------------------------------------- compact ride window

#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn ride_window(
    window: tauri::WebviewWindow,
    app: State<'_, App>,
    pending: State<'_, ride_window::Pending>,
    compact: bool,
    leave: Option<bool>,
) -> Res<()> {
    let remembered =
        if compact { app.store.read(|doc| doc["compact"].clone()).ok().and_then(|v| ride_window::Bounds::from_json(&v)) } else { None };
    if let Some(bounds) = pending.set(&window, compact, leave.unwrap_or(false), remembered)? {
        remember_compact(&app.store, bounds);
    }
    Ok(())
}

/// The compact view's two layouts have their own window size limits: the wide bar (`bar`) is one fixed
/// height, the tall column 240–320 px wide. Entering or leaving the compact view resets this (`ride_window`).
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn ride_window_bar(window: tauri::WebviewWindow, bar: bool) -> Res<()> {
    let (min, max) = ride_window::bar_sizes(bar);
    window.set_min_size(Some(min)).and_then(|()| window.set_max_size(Some(max))).map_err(|_| "Cannot limit the window size.".to_string())
}

/// Resize the compact window (logical px), e.g. when the rider switches between the bar and the column.
#[tauri::command]
#[expect(clippy::needless_pass_by_value, reason = "Tauri commands receive owned arguments")]
fn ride_window_size(window: tauri::WebviewWindow, width: f64, height: f64) -> Res<()> {
    if !(width.is_finite() && height.is_finite() && width >= 1.0 && height >= 1.0) {
        return Err("Cannot resize the window.".into());
    }
    window.set_size(tauri::LogicalSize::new(width, height)).map_err(|_| "Cannot resize the window. Please try again.".to_string())
}

/// Remember the compact window geometry the rider used (machine-local, never synced).
fn remember_compact(store: &state::Store, bounds: ride_window::Bounds) {
    let _ = store.update(|doc| {
        doc["compact"] = bounds.to_json();
        Ok(())
    });
}

/// The app closes mid-ride in the compact view: remember the geometry without a toggle back.
fn save_compact_on_close(handle: &tauri::AppHandle) {
    let (Some(pending), Some(app), Some(window)) =
        (handle.try_state::<ride_window::Pending>(), handle.try_state::<App>(), handle.get_webview_window("main"))
    else {
        return;
    };
    if let Some(bounds) = pending.compact_geometry(&window) {
        remember_compact(&app.store, bounds);
    }
}

// ---------------------------------------------------------------- virtual shifting controllers

#[tauri::command]
async fn ctrl_scan(app: State<'_, App>, secs: Option<u64>) -> Res<Vec<ble::Found>> {
    app.shifters.scan(secs.unwrap_or(4)).await
}

#[tauri::command]
async fn ctrl_connect(app: State<'_, App>, id: String) -> Res<Value> {
    app.shifters.connect(&id).await
}

#[tauri::command]
async fn ctrl_disconnect(app: State<'_, App>) -> Res<()> {
    app.shifters.disconnect_all().await;
    Ok(())
}

#[tauri::command]
async fn ctrl_list(app: State<'_, App>) -> Res<Vec<Value>> {
    Ok(app.shifters.connected().await)
}

// ---------------------------------------------------------------- entry

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let ble = ble::Ble::new(app.handle().clone());
            app.manage(App {
                store: Arc::new(state::Store::new(&data_dir)),
                cache: Arc::new(library::Cache::default()),
                watch: Arc::new(watch::LibraryWatch::default()),
                shifters: shifter::Controllers::new(app.handle().clone(), ble.clone()),
                ble,
                awake: Mutex::new(None),
            });
            app.manage(updater::Pending::default());
            app.manage(ride_window::Pending::default());
            if let Some(window) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                        save_compact_on_close(&handle);
                    }
                });
            }
            #[cfg(target_os = "macos")]
            {
                app.set_menu(app_menu(app.handle())?)?;
                app.on_menu_event(|app, event| {
                    let url = match event.id().as_ref() {
                        "website" => WEBSITE,
                        "source" => SOURCE,
                        _ => return,
                    };
                    let _ = app.opener().open_url(url, None::<&str>);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_state,
            save_profile,
            create_profile,
            rename_profile,
            edit_profile,
            sync_targets,
            sync_config,
            sync_now,
            pick_sync_dir,
            delete_profile,
            switch_profile,
            scan_library,
            load_workout,
            save_workout,
            save_plan,
            rebalance_preview,
            rebalance_save,
            pick_zwo_dir,
            ride_metrics,
            save_activity,
            begin_activity_image,
            save_activity_image,
            read_activity_image,
            export_activity_image,
            activity_images,
            reveal_in_library,
            trash_in_library,
            export_activity,
            garmin_import,
            pick_garmin_dir,
            open_url,
            open_link,
            services_status,
            service_connect,
            service_disconnect,
            service_upload,
            service_manual,
            garmin_status,
            garmin_connect,
            garmin_disconnect,
            garmin_upload,
            garmin_check_activity,
            activity_photo_status,
            attach_garmin_photo,
            check_garmin_photo,
            retry_garmin_photo,
            keep_awake,
            ride_window,
            ride_window_bar,
            ride_window_size,
            ble_scan,
            ble_connect,
            ble_disconnect,
            ble_current,
            trainer_set_power,
            trainer_free_ride,
            trainer_resume,
            ctrl_scan,
            ctrl_connect,
            ctrl_disconnect,
            ctrl_list,
            update_check,
            update_install,
            update_prefs,
            update_status,
            mcp_status,
            mcp_prefs,
        ])
        .build(tauri::generate_context!())
        .expect("error while building zwoTrainer")
        .run(|handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(app) = handle.try_state::<App>() {
                    if let Some(mut c) = app.awake.lock().expect("wake lock is never poisoned").take() {
                        let _ = c.kill();
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The configuration to copy starts this executable with `mcp`, as valid JSON (Windows paths
    /// with backslashes included).
    #[test]
    fn mcp_setup_starts_this_program() {
        let s = mcp_status_of(state::McpAccess { enabled: true, write: false, edit: false });
        assert_eq!((s["available"].as_bool(), s["enabled"].as_bool(), s["write"].as_bool()), (Some(true), Some(true), Some(false)));
        let config: Value = serde_json::from_str(s["config"].as_str().unwrap()).unwrap();
        let server = &config["mcpServers"]["zwotrainer"];
        assert_eq!(server["args"], json!(["mcp"]));
        assert_eq!(server["command"], s["command"]);
        assert!(Path::new(server["command"].as_str().unwrap()).is_absolute());
    }

    #[test]
    fn ride_files_stay_in_the_activities_folder() {
        let root = std::env::temp_dir().join(format!("zt-ridefile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join("activities").join("p_1");
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        for f in [dir.join("ride.fit"), dir.join("notes.txt"), dir.join("sub/deep.fit"), root.join("other.fit")] {
            std::fs::write(f, b"x").unwrap();
        }
        assert_eq!(in_activities(&dir, &dir.join("ride.fit")).unwrap(), dir.join("ride.fit").canonicalize().unwrap());
        assert!(in_activities(&dir, &root.join("other.fit")).is_err(), "outside");
        assert!(in_activities(&dir, &dir.join("../../other.fit")).is_err(), "`..` out of the folder");
        assert!(in_activities(&dir, &dir.join("notes.txt")).is_err(), "not a FIT file");
        assert!(in_activities(&dir, &dir.join("sub/deep.fit")).is_err(), "only the folder itself");
        assert!(in_activities(&dir, &dir.join("missing.fit")).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn rides_are_saved_through_a_linked_activities_folder() {
        let root = std::env::temp_dir().join(format!("zt-linked-{}", uuid::Uuid::new_v4()));
        let store = state::Store::new(&root);
        let dir = store.activities_dir(&store.active_id());
        std::fs::create_dir_all(&dir).unwrap();
        let ride: fit::Ride = serde_json::from_value(json!({"name":"Hill","samples":[{"wall":1767225600000_i64}]})).unwrap();
        // Riders move the whole folder or one rider's folder to another drive and link it back.
        for link in [dir.clone(), root.join("activities")] {
            let moved = root.join("other-drive");
            std::fs::rename(&link, &moved).unwrap();
            std::os::unix::fs::symlink(&moved, &link).unwrap();
            let saved = save_fit(&store, &ride).unwrap();
            for key in ["path", "garminPath"] {
                let file = PathBuf::from(saved[key].as_str().unwrap());
                assert!(file.starts_with(&dir) && file.canonicalize().unwrap().starts_with(moved.canonicalize().unwrap()));
            }
            std::fs::remove_file(&link).unwrap();
            std::fs::rename(&moved, &link).unwrap();
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn concurrent_garmin_refreshes_share_the_first_saved_token() {
        let root = std::env::temp_dir().join(format!("zt-token-{}", uuid::Uuid::new_v4()));
        let store = state::Store::new(&root);
        let id = store.active_id();
        let login = |oauth1: &str, oauth2: &str| json!({"oauth1":{"token":oauth1},"oauth2":{"accessToken":oauth2,"expiresAt":1}});
        let save = |refreshed: &str| save_garmin_token(&store, &id, &login("a", "old"), &login("a", refreshed));
        let expired = login("a", "old");
        store.set_secret(&id, "garmin", expired.clone()).unwrap();
        assert_eq!(save("first").unwrap(), "first");
        // The second upload started from the same expired token. Both must use the one that is stored.
        assert_eq!(save("second").unwrap(), "first");
        assert_eq!(store.secret(&id, "garmin"), login("a", "first"));

        // The account ID can be cached during a refresh. Keep it with the new token.
        let mut cached = expired;
        cached["profileId"] = json!(99);
        store.set_secret(&id, "garmin", cached).unwrap();
        assert_eq!(save("third").unwrap(), "third");
        assert_eq!(store.secret(&id, "garmin")["profileId"], 99);

        // A sign-out or another login still wins over a late refresh.
        for changed in [json!({}), login("b", "other")] {
            store.set_secret(&id, "garmin", changed.clone()).unwrap();
            assert_eq!(save("late").unwrap_err(), "Garmin sign-in changed");
            assert_eq!(store.secret(&id, "garmin"), changed);
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn activity_names_never_collide() {
        let dir = std::env::temp_dir().join(format!("zt-names-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let sfx = [".fit", ".garmin.fit"];
        let base = "2026-11-19-10-00_Ride";
        assert_eq!(free_stem(&dir, base, &sfx), base);
        write_bytes(&dir.join(format!("{base}.fit")), b"one").unwrap();
        assert_eq!(free_stem(&dir, base, &sfx), format!("{base}-2"));
        // a lone Garmin copy blocks the name too
        write_bytes(&dir.join(format!("{base}-2.garmin.fit")), b"two").unwrap();
        assert_eq!(free_stem(&dir, base, &sfx), format!("{base}-3"));
        assert_eq!(std::fs::read(dir.join(format!("{base}.fit"))).unwrap(), b"one");
        assert!(std::fs::read_dir(&dir).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".tmp")));
        // Garmin folder: the same ride again reuses its file, a different ride gets a new name
        assert_eq!(garmin_copy_path(&dir, &format!("{base}.fit"), b"one"), dir.join(format!("{base}.fit")));
        assert_eq!(garmin_copy_path(&dir, &format!("{base}.fit"), b"other"), dir.join(format!("{base}-2.fit")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn same_or_free() {
        let dir = std::env::temp_dir().join(format!("zt-same-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let name = "ride.fit";
        assert_eq!(garmin_copy_path(&dir, name, b"abc"), dir.join(name));
        // the same ride imported again reuses its file
        std::fs::write(dir.join(name), b"abc").unwrap();
        assert_eq!(garmin_copy_path(&dir, name, b"abc"), dir.join(name));
        // a same-named file of a different length is not accepted
        std::fs::write(dir.join(name), b"much longer bytes").unwrap();
        assert_eq!(garmin_copy_path(&dir, name, b"abc"), dir.join("ride-2.fit"));
        assert_eq!(std::fs::read(dir.join(name)).unwrap(), b"much longer bytes");
        // nor one of the same length with other content
        std::fs::write(dir.join(name), b"abd").unwrap();
        assert_eq!(garmin_copy_path(&dir, name, b"abc"), dir.join("ride-2.fit"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Parse every .zwo below $ZWO_TEST_DIR (if set) — used to validate against a real library.
    #[test]
    fn scan_real_library() {
        let Ok(dir) = std::env::var("ZWO_TEST_DIR") else { return };
        let cache = library::Cache::default();
        let t = std::time::Instant::now();
        let lib = cache.scan(std::path::Path::new(&dir));
        let n: usize = lib.plans.iter().map(|p| p.count).sum::<usize>() + lib.singles.len();
        eprintln!("{} plans, {} workouts in {:?}", lib.plans.len(), n, t.elapsed());
        assert!(n > 0);
        for p in &lib.plans {
            for w in &p.workouts {
                assert!(w.duration > 0, "{} has zero duration", w.file);
            }
        }
        if let Ok(out) = std::env::var("ZWO_TEST_DUMP") {
            std::fs::write(out, serde_json::to_string(&lib).unwrap()).unwrap();
        }
    }

    #[test]
    fn safe_names() {
        assert_eq!(safe_name("HIT 80% FTP #1"), "HIT_80__FTP__1");
    }

    #[test]
    fn signin_window_follows_web_pages_only() {
        for ok in [
            "https://sso.garmin.com/sso/signin?id=gauth-widget",
            "https://sso.garmin.com/sso/embed",
            "https://connect.garmin.com/modern/import-data",
            // frames Garmin's page makes for itself, and the ones it may embed a captcha or an
            // identity provider in: never blocked (wry can't tell a frame from the top level)
            "about:blank",
            "about:srcdoc",
            "http://sso.garmin.com/sso/signin",
            "blob:https://sso.garmin.com/1234",
            "https://www.google.com/recaptcha/api2/anchor",
            "https://accounts.google.com/gsi/iframe/select",
            "https://appleid.apple.com/auth/authorize",
            "https://zwotrainer.invalid/garmin-ticket?ticket=ST-1",
        ] {
            assert!(web_page(&ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "file:///etc/passwd",
            "data:text/html,<b>x</b>",
            "javascript:alert(1)",
            "garmin-connect://activity/1",
            "mailto:a@b.c",
            "tel:+123",
        ] {
            assert!(!web_page(&bad.parse().unwrap()), "{bad}");
        }
    }
}
