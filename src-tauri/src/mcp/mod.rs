//! MCP server for AI assistants (issue #82): a local stdio server over the rider's data.
//!
//! `protocol.rs` speaks the tools-only subset of MCP (newline-delimited JSON-RPC, the legacy
//! `initialize` lifecycle), `tools.rs` implements the tools over `state` / `library` / `zwo`.
//! The app binary (`zwotrainer mcp`) and the development binary (`zwotrainer-mcp`) both call
//! [`main`]. The rider controls access in Settings → App ([`state::McpAccess`]): the server
//! refuses to start without it and checks it again on every call.

use std::path::PathBuf;

use serde_json::Value;

use crate::state;

mod edit;
pub mod protocol;
pub mod tools;

/// Where the tools read from: the app's data dir, an optional workouts folder override and an
/// optional rider (id or name) instead of the active one.
pub struct Context {
    data_dir: PathBuf,
    workouts: Option<PathBuf>,
    profile: Option<String>,
}

impl Context {
    pub fn new(data_dir: PathBuf, workouts: Option<PathBuf>, profile: Option<String>) -> Self {
        Self { data_dir, workouts, profile }
    }

    fn store(&self) -> state::Store {
        state::Store::new(&self.data_dir)
    }

    /// What the rider allows assistants to do right now (Settings → App).
    pub fn access(&self) -> state::McpAccess {
        self.store().mcp_access()
    }

    /// The rider chosen with `--profile`, otherwise the active one.
    pub fn profile(&self) -> Result<Value, String> {
        self.store().profile(self.profile.as_deref())
    }

    /// Every rider on this computer: a plan folder can be shared by several.
    pub fn profiles(&self) -> Result<Vec<Value>, String> {
        self.store().profiles()
    }

    /// Change the same rider's profile.
    pub fn update_profile(&self, f: impl FnOnce(&mut Value)) -> Result<(), String> {
        self.store().update_existing(self.profile.as_deref(), f)
    }

    /// `--workouts-dir`, else the rider's `settings.zwoDir`, else the default folder.
    pub fn library_root(&self) -> Result<PathBuf, String> {
        if let Some(w) = &self.workouts {
            return Ok(w.clone());
        }
        let p = self.profile()?;
        Ok(match p["settings"]["zwoDir"].as_str().filter(|d| !d.is_empty()) {
            Some(d) => state::expand(d),
            None => PathBuf::from(state::default_zwo_dir()),
        })
    }
}

/// Shown when access is off, at start and on calls after the rider turned it off.
pub const ACCESS_OFF: &str = "AI assistant access is off. Turn it on in zwoTrainer: Settings → App → AI assistants.";

/// Command-line options of `zwotrainer mcp` / `zwotrainer-mcp`.
#[derive(Debug)]
pub struct Args {
    pub data_dir: PathBuf,
    pub workouts: Option<PathBuf>,
    pub profile: Option<String>,
}

#[derive(Debug)]
pub enum Invocation {
    Help,
    Version,
    Run(Args),
}

pub fn parse_args(args: &[String]) -> Result<Invocation, String> {
    let mut out = Args { data_dir: state::default_data_dir(), workouts: None, profile: None };
    let mut it = args.iter();
    // MCP clients start the server without a shell, so `~` arrives as it is.
    let folder = |v: Option<&String>, flag: &str| v.map(|d| state::expand(d)).ok_or(format!("{flag} needs a folder"));
    while let Some(a) = it.next() {
        match a.as_str() {
            "--help" | "-h" => return Ok(Invocation::Help),
            "--version" => return Ok(Invocation::Version),
            // Replaced by the Settings checkbox; accepted so configurations from before keep working.
            "--allow-write" => {}
            "--data-dir" => out.data_dir = folder(it.next(), a)?,
            "--workouts-dir" => out.workouts = Some(folder(it.next(), a)?),
            "--profile" => out.profile = Some(it.next().ok_or("--profile needs a rider id or name")?.clone()),
            other => return Err(format!("Unknown option: {other}")),
        }
    }
    Ok(Invocation::Run(out))
}

/// Command-line entry for both binaries; `program` is how the user started it (for messages).
/// Returns the process exit code.
pub fn main(program: &str, args: &[String]) -> i32 {
    match parse_args(args) {
        Ok(Invocation::Help) => {
            println!("{}", usage(program));
            0
        }
        Ok(Invocation::Version) => {
            println!("{program} {}", env!("CARGO_PKG_VERSION"));
            0
        }
        Ok(Invocation::Run(args)) => match run_stdio(args) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("{program}: {e}");
                1
            }
        },
        Err(e) => {
            eprintln!("{program}: {e}\n\n{}", usage(program));
            2
        }
    }
}

/// Serve MCP over stdin/stdout until the client closes them. Refuses to start while the rider
/// hasn't allowed assistants in Settings, so the client reports why it can't connect.
pub fn run_stdio(args: Args) -> Result<(), String> {
    let ctx = Context::new(args.data_dir, args.workouts, args.profile);
    if !ctx.access().enabled {
        return Err(ACCESS_OFF.into());
    }
    let mut tools = tools::Tools::new(ctx, tools::Gate::Settings);
    protocol::serve(std::io::stdin().lock(), std::io::stdout().lock(), &mut tools).map_err(|e| e.to_string())
}

pub fn usage(program: &str) -> String {
    let version = env!("CARGO_PKG_VERSION");
    [
        format!("{program} {version}"),
        String::new(),
        "A local MCP server for AI assistants, over zwoTrainer's data.".into(),
        "Allow it in zwoTrainer first: Settings → App → AI assistants. Changes are allowed there too.".into(),
        String::new(),
        format!("Usage: {program} [options]"),
        String::new(),
        "Options:".into(),
        "  --data-dir <folder>     zwoTrainer data folder (default: the app's data folder)".into(),
        "  --workouts-dir <folder> Workouts folder (default: the active rider's folder)".into(),
        "  --profile <id|name>     Rider to read (default: the active rider)".into(),
        "  --help                  Show this help".into(),
        "  --version               Show the version".into(),
    ]
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("zt-mcp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn parses_flags_and_defaults() {
        let d = parse_args(&[]).ok().unwrap();
        assert!(matches!(d, Invocation::Run(Args { workouts: None, profile: None, .. })));
        // --allow-write is still accepted (configurations from before Settings had the checkbox)
        let v = ["--profile", "Lena", "--workouts-dir", "/w", "--allow-write", "--data-dir", "/d"].map(String::from);
        assert!(matches!(parse_args(&v).ok().unwrap(),
            Invocation::Run(Args { data_dir, workouts: Some(w), profile: Some(p) })
                if data_dir == Path::new("/d") && w == Path::new("/w") && p == "Lena"));
        assert!(matches!(parse_args(&["--help".into()]).ok().unwrap(), Invocation::Help));
        assert!(matches!(parse_args(&["--version".into()]).ok().unwrap(), Invocation::Version));
        assert!(parse_args(&["--nope".into()]).unwrap_err().contains("--nope"));
        assert!(parse_args(&["--profile".into()]).unwrap_err().contains("--profile"));
    }

    #[test]
    fn folders_expand_the_home_directory() {
        // MCP clients start the server without a shell, so `~` arrives as it is.
        let home = dirs::home_dir().unwrap();
        let v = ["--workouts-dir", "~/zwo", "--data-dir", "~/data"].map(String::from);
        let Ok(Invocation::Run(a)) = parse_args(&v) else { panic!("run expected") };
        assert_eq!(a.workouts, Some(home.join("zwo")));
        assert_eq!(a.data_dir, home.join("data"));
    }

    #[test]
    fn context_resolves_profile_and_library() {
        let dir = tmp("ctx");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("state.json"),
            r#"{"version":2,"activeProfile":"p_a","profiles":{"p_a":{"id":"p_a","name":"Lena","settings":{"zwoDir":"/tmp/x"}}}}"#,
        )
        .unwrap();

        let ctx = Context::new(dir.clone(), None, None);
        assert_eq!(ctx.profile().unwrap()["id"], "p_a");
        assert_eq!(ctx.library_root().unwrap(), PathBuf::from("/tmp/x"));
        assert_eq!(Context::new(dir.clone(), Some(PathBuf::from("/w")), None).library_root().unwrap(), PathBuf::from("/w"));
        assert_eq!(Context::new(dir.clone(), None, Some("Lena".into())).profile().unwrap()["id"], "p_a");
        assert!(Context::new(dir.clone(), None, Some("nobody".into())).profile().unwrap_err().contains("nobody"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn refuses_to_start_without_access() {
        let dir = tmp("off");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("state.json"),
            r#"{"version":2,"activeProfile":"p_a","profiles":{"p_a":{"id":"p_a","name":"Lena","settings":{}}}}"#,
        )
        .unwrap();
        let args = Args { data_dir: dir.clone(), workouts: None, profile: None };
        assert_eq!(run_stdio(args).unwrap_err(), ACCESS_OFF);
        let _ = std::fs::remove_dir_all(dir);
    }
}
