//! End-to-end: the real `zwotrainer-mcp` binary over stdio.
#![cfg(feature = "mcp")]
#![allow(clippy::unwrap_used)] // like the unit tests (lib.rs allows it under cfg(test))

use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn serves_tools_over_stdio() {
    let dir = std::env::temp_dir().join(format!("zt-mcp-e2e-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mut child = Command::new(env!("CARGO_BIN_EXE_zwotrainer-mcp"))
        .args(["--data-dir", dir.to_str().unwrap()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    {
        let stdin = child.stdin.as_mut().unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"protocolVersion":"2025-11-25","capabilities":{{}}}}}}"#
        )
        .unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","method":"notifications/initialized"}}"#).unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","id":2,"method":"tools/list"}}"#).unwrap();
    }
    drop(child.stdin.take());

    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let lines: Vec<serde_json::Value> = String::from_utf8(out.stdout).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert!(lines[0]["result"]["capabilities"]["tools"].is_object());
    assert_eq!(lines[1]["result"]["tools"].as_array().unwrap().len(), 7);
    let _ = std::fs::remove_dir_all(dir);
}
