//! Watches the workouts folder so files changed outside the app (the MCP server, Finder, a sync
//! client) show up without a manual rescan. The watcher only signals; the UI then rescans through
//! `scan_library`, whose modification-time cache keeps that cheap even for large libraries.

use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

/// Quiet period after the last change before signalling, so copying many files or writing one
/// file in several steps sends a single signal.
const SETTLE: Duration = Duration::from_millis(400);

/// The watched library root and its watcher. Dropping the watcher ends its signal thread.
#[derive(Default)]
pub struct LibraryWatch(Mutex<Option<(PathBuf, RecommendedWatcher)>>);

impl LibraryWatch {
    /// Watch `root` and its subfolders, replacing the watch of a previous root, and call
    /// `on_change` once changes settle. Does nothing when `root` is already watched. A missing
    /// folder or a watcher error leaves nothing watched: the next scan tries again, and Rescan in
    /// Settings still works.
    pub fn ensure(&self, root: &Path, on_change: impl Fn() + Send + 'static) {
        let mut current = self.0.lock().expect("watch lock is never poisoned");
        if current.as_ref().is_some_and(|(watched, _)| watched == root) {
            return;
        }
        *current = None;
        if !root.is_dir() {
            return;
        }
        match start(root, on_change) {
            Ok(watcher) => *current = Some((root.to_path_buf(), watcher)),
            Err(e) => eprintln!("library watch on {}: {e}", root.display()),
        }
    }
}

fn start(root: &Path, on_change: impl Fn() + Send + 'static) -> notify::Result<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel::<()>();
    // Linked folders are not followed: a link can point back up the tree (see library.rs). Their
    // changes still show after Rescan or the next scan.
    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<Event>| {
            if res.is_ok_and(|e| relevant(&e)) {
                let _ = tx.send(());
            }
        },
        Config::default().with_follow_symlinks(false),
    )?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    std::thread::Builder::new().name("library-watch".into()).spawn(move || settle(&rx, SETTLE, &on_change)).map_err(notify::Error::io)?;
    Ok(watcher)
}

/// Call `on_change` once per burst of signals, after `quiet` without a new one. Returns when the
/// watcher is dropped, without signalling for a burst that was cut short.
fn settle(rx: &mpsc::Receiver<()>, quiet: Duration, on_change: &dyn Fn()) {
    while rx.recv().is_ok() {
        loop {
            match rx.recv_timeout(quiet) {
                Ok(()) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
        on_change();
    }
}

/// Reads never change the library, and hidden files (.DS_Store, editors' and sync clients' temp
/// files) are not workouts or descriptions.
fn relevant(event: &Event) -> bool {
    !matches!(event.kind, EventKind::Access(_)) && event.paths.iter().any(|p| !hidden(p))
}

fn hidden(path: &Path) -> bool {
    path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{AccessKind, CreateKind, ModifyKind};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Instant;

    fn event(kind: EventKind, path: &str) -> Event {
        Event::new(kind).add_path(PathBuf::from(path))
    }

    #[test]
    fn ignores_reads_and_hidden_files() {
        assert!(relevant(&event(EventKind::Create(CreateKind::File), "/lib/My Workouts/Race.zwo")));
        assert!(relevant(&event(EventKind::Modify(ModifyKind::Any), "/lib/plan/README.md")));
        assert!(relevant(&event(EventKind::Remove(notify::event::RemoveKind::Folder), "/lib/old-plan")));
        assert!(!relevant(&event(EventKind::Access(AccessKind::Any), "/lib/a.zwo")));
        assert!(!relevant(&event(EventKind::Create(CreateKind::File), "/lib/.DS_Store")));
        assert!(!relevant(&event(EventKind::Create(CreateKind::File), "/lib/plan/.a.zwo.tmp")));
    }

    #[test]
    fn signals_once_per_burst_and_stops_when_dropped() {
        let (tx, rx) = mpsc::channel();
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        let thread = std::thread::spawn(move || {
            settle(&rx, Duration::from_millis(50), &move || {
                seen.fetch_add(1, Ordering::SeqCst);
            })
        });
        for _ in 0..5 {
            tx.send(()).unwrap();
        }
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(calls.load(Ordering::SeqCst), 1, "a burst signals once");
        tx.send(()).unwrap();
        drop(tx);
        thread.join().unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1, "a burst cut short by dropping the watcher does not signal");
    }

    #[test]
    fn notices_a_new_workout_file() {
        let dir = std::env::temp_dir().join(format!("zt-watch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("My Workouts")).unwrap();
        let root = dir.canonicalize().unwrap();
        let watch = LibraryWatch::default();
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        watch.ensure(&root, move || {
            seen.fetch_add(1, Ordering::SeqCst);
        });
        // Some platforms report the folder's creation shortly after it happened: let that pass first.
        std::thread::sleep(Duration::from_millis(500));
        let before = calls.load(Ordering::SeqCst);
        std::fs::write(root.join("My Workouts/Race.zwo"), "<workout_file/>").unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while calls.load(Ordering::SeqCst) == before && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(calls.load(Ordering::SeqCst) > before, "a new file in a subfolder signals a change");
        watch.ensure(&root, || panic!("an already watched root keeps its first watcher"));
        drop(watch);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
