//! End-to-end: the real binaries over stdio, the app's `zwotrainer mcp` and the development
//! `zwotrainer-mcp`.
#![cfg(feature = "mcp")]
#![allow(clippy::unwrap_used)] // like the unit tests (lib.rs allows it under cfg(test))

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

const APP: &str = env!("CARGO_BIN_EXE_zwotrainer");
const DEV: &str = env!("CARGO_BIN_EXE_zwotrainer-mcp");

fn data_dir(tag: &str, mcp: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("zt-mcp-e2e-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let state =
        format!(r#"{{"version":2,"activeProfile":"p_a","mcp":{mcp},"profiles":{{"p_a":{{"id":"p_a","name":"Lena","settings":{{}}}}}}}}"#);
    std::fs::write(dir.join("state.json"), state).unwrap();
    dir
}

/// Start `program args… --data-dir dir`, send initialize and tools/list, close stdin.
fn serve(program: &str, args: &[&str], dir: &Path) -> Output {
    let mut child = Command::new(program)
        .args(args)
        .args(["--data-dir", dir.to_str().unwrap()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    {
        let stdin = child.stdin.as_mut().unwrap();
        // the server may already have exited (access off): a closed pipe is fine here
        let _ = writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"protocolVersion":"2025-11-25","capabilities":{{}}}}}}"#
        );
        let _ = writeln!(stdin, r#"{{"jsonrpc":"2.0","method":"notifications/initialized"}}"#);
        let _ = writeln!(stdin, r#"{{"jsonrpc":"2.0","id":2,"method":"tools/list"}}"#);
    }
    drop(child.stdin.take());
    child.wait_with_output().unwrap()
}

fn tool_count(out: &Output) -> usize {
    assert!(out.status.success(), "{out:?}");
    let lines: Vec<serde_json::Value> = String::from_utf8_lossy(&out.stdout).lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert!(lines[0]["result"]["capabilities"]["tools"].is_object());
    lines[1]["result"]["tools"].as_array().unwrap().len()
}

#[test]
fn both_binaries_serve_tools_once_allowed() {
    let read = data_dir("read", r#"{"enabled":true,"write":false}"#);
    assert_eq!(tool_count(&serve(APP, &["mcp"], &read)), 7, "the app binary serves MCP with `mcp`");
    assert_eq!(tool_count(&serve(DEV, &[], &read)), 7);
    let write = data_dir("write", r#"{"enabled":true,"write":true}"#);
    assert_eq!(tool_count(&serve(APP, &["mcp"], &write)), 10, "changes allowed: the write tools appear");
    let edit = data_dir("edit", r#"{"enabled":true,"write":true,"edit":true}"#);
    assert_eq!(tool_count(&serve(APP, &["mcp"], &edit)), 11, "changes to existing plans allowed: edit_plan appears");
    let _ = std::fs::remove_dir_all(edit);
    let _ = std::fs::remove_dir_all(read);
    let _ = std::fs::remove_dir_all(write);
}

#[test]
fn refuses_to_start_until_allowed_in_settings() {
    let off = data_dir("off", r#"{"enabled":false,"write":true}"#);
    for (program, args) in [(APP, &["mcp"][..]), (DEV, &[][..])] {
        let out = serve(program, args, &off);
        assert_eq!(out.status.code(), Some(1), "{out:?}");
        assert!(out.stdout.is_empty(), "nothing on the protocol channel");
        assert!(String::from_utf8_lossy(&out.stderr).contains("Settings → App → AI assistants"), "{out:?}");
    }
    let _ = std::fs::remove_dir_all(off);
}

#[test]
fn app_binary_prints_its_mcp_help() {
    let out = Command::new(APP).args(["mcp", "--help"]).output().unwrap();
    assert!(out.status.success());
    assert!(String::from_utf8_lossy(&out.stdout).contains("Usage: zwotrainer mcp [options]"));
}
