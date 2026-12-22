//! The tools-only MCP subset over stdio: newline-delimited JSON-RPC 2.0 with the legacy
//! `initialize` lifecycle (2026-07-28 clients fall back to it from `server/discover`), `ping`,
//! `tools/list` and `tools/call`. No async, no tokio: a plain `BufRead`/`Write` loop.

use std::io::{self, BufRead, Read, Write};

use serde_json::{json, Value};

/// Newest protocol revision this server names. A client's requested revision is echoed when it
/// looks like a date: the tools subset is the same across revisions.
pub const LATEST_PROTOCOL: &str = "2025-11-25";

/// Largest request line; a broken client cannot make the server buffer without limit.
pub const MAX_MESSAGE: u64 = 8 * 1024 * 1024;

pub struct RpcError {
    pub code: i64,
    pub message: String,
}

impl RpcError {
    pub fn parse_error() -> Self {
        Self { code: -32700, message: "Parse error".into() }
    }
    pub fn invalid_request(msg: impl Into<String>) -> Self {
        Self { code: -32600, message: msg.into() }
    }
    pub fn method_not_found(method: &str) -> Self {
        Self { code: -32601, message: format!("Method not found: {method}") }
    }
    pub fn invalid_params(msg: impl Into<String>) -> Self {
        Self { code: -32602, message: msg.into() }
    }
}

/// A tool call that did not produce a value: an unknown tool name is a protocol error, a tool
/// that ran but failed is a tool error the assistant can read.
#[derive(Debug)]
pub enum CallError {
    UnknownTool,
    Failed(String),
}

/// What `serve` needs from the tool layer.
pub trait Handler {
    fn tools(&mut self) -> Vec<Value>;
    fn call(&mut self, name: &str, args: Value) -> Result<Value, CallError>;
}

/// Serve MCP over `input` / `output` until EOF.
pub fn serve<R: BufRead, W: Write>(mut input: R, mut output: W, handler: &mut dyn Handler) -> io::Result<()> {
    loop {
        // Read bytes up to a newline, at most MAX_MESSAGE + 1: a longer line is drained and
        // rejected instead of being buffered whole.
        let mut buf = Vec::new();
        let n = Read::take(&mut input, MAX_MESSAGE + 1).read_until(b'\n', &mut buf)?;
        if n == 0 {
            return Ok(());
        }
        if buf.len() as u64 > MAX_MESSAGE && !buf.ends_with(b"\n") {
            // Drain the rest of the oversized line without buffering it: discard the reader's
            // own bounded buffer, stopping right after the newline.
            loop {
                let available = input.fill_buf()?;
                if available.is_empty() {
                    break;
                }
                match available.iter().position(|b| *b == b'\n') {
                    Some(i) => {
                        input.consume(i + 1);
                        break;
                    }
                    None => {
                        let n = available.len();
                        input.consume(n);
                    }
                }
            }
            reply(&mut output, &error(None, &RpcError::invalid_request("Request too large")))?;
            continue;
        }
        let line = match std::str::from_utf8(buf.trim_ascii()) {
            Ok(l) => l,
            Err(_) => {
                reply(&mut output, &error(None, &RpcError::parse_error()))?;
                continue;
            }
        };
        if line.is_empty() {
            continue;
        }
        if let Some(resp) = handle(line, handler) {
            reply(&mut output, &resp)?;
        }
    }
}

/// One line in, at most one response out (notifications and client responses get none).
fn handle(line: &str, handler: &mut dyn Handler) -> Option<Value> {
    let msg: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => return Some(error(None, &RpcError::parse_error())),
    };
    let Some(obj) = msg.as_object() else {
        return Some(error(None, &RpcError::invalid_request("Expected a JSON object")));
    };
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        // A response to a request we never send: nothing to answer. Anything else is invalid.
        return if obj.contains_key("id") && (obj.contains_key("result") || obj.contains_key("error")) {
            None
        } else {
            Some(error(obj.get("id"), &RpcError::invalid_request("Expected a request")))
        };
    };
    let id = obj.get("id").filter(|v| !v.is_null()).cloned();
    let Some(id) = id else {
        return None; // notification
    };
    let params = obj.get("params").cloned().unwrap_or(Value::Null);
    let out = match method {
        "initialize" => Ok(initialize(&params)),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": handler.tools() })),
        "tools/call" => call(handler, &params),
        other => Err(RpcError::method_not_found(other)),
    };
    Some(match out {
        Ok(v) => json!({ "jsonrpc": "2.0", "id": id, "result": v }),
        Err(e) => error(Some(&id), &e),
    })
}

fn call(handler: &mut dyn Handler, params: &Value) -> Result<Value, RpcError> {
    let name = params.get("name").and_then(Value::as_str).ok_or_else(|| RpcError::invalid_params("tools/call needs a tool name"))?;
    let args = match params.get("arguments") {
        None | Some(Value::Null) => json!({}),
        Some(a) if a.is_object() => a.clone(),
        Some(_) => return Err(RpcError::invalid_params("`arguments` must be an object")),
    };
    match handler.call(name, args) {
        Ok(v) => Ok(json!({ "content": [{ "type": "text", "text": v.to_string() }] })),
        Err(CallError::Failed(m)) => Ok(json!({ "content": [{ "type": "text", "text": m }], "isError": true })),
        Err(CallError::UnknownTool) => Err(RpcError::invalid_params(format!("Unknown tool: {name}"))),
    }
}

fn initialize(params: &Value) -> Value {
    let requested = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
    let is_date =
        requested.len() == 10 && requested.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    json!({
        "protocolVersion": if is_date { requested } else { LATEST_PROTOCOL },
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "zwotrainer-mcp", "version": env!("CARGO_PKG_VERSION") },
    })
}

fn error(id: Option<&Value>, e: &RpcError) -> Value {
    json!({ "jsonrpc": "2.0", "id": id.unwrap_or(&Value::Null), "error": { "code": e.code, "message": e.message } })
}

fn reply<W: Write>(out: &mut W, v: &Value) -> io::Result<()> {
    writeln!(out, "{v}")?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake;

    impl Handler for Fake {
        fn tools(&mut self) -> Vec<Value> {
            vec![json!({ "name": "echo" })]
        }
        fn call(&mut self, name: &str, args: Value) -> Result<Value, CallError> {
            match name {
                "echo" => Ok(args),
                "boom" => Err(CallError::Failed("it broke".into())),
                _ => Err(CallError::UnknownTool),
            }
        }
    }

    fn run_bytes(input: &[u8]) -> Vec<Value> {
        let mut out = Vec::new();
        serve(input, &mut out, &mut Fake).unwrap();
        String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    fn run(input: &str) -> Vec<Value> {
        run_bytes(input.as_bytes())
    }

    fn one(input: &str) -> Value {
        let v = run(input);
        assert_eq!(v.len(), 1, "{v:?}");
        v.into_iter().next().unwrap()
    }

    const INIT: &str = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}"#;

    #[test]
    fn initialize_echoes_known_version() {
        let r = one(INIT);
        assert_eq!(r["id"], 1);
        assert_eq!(r["result"]["protocolVersion"], "2025-11-25");
        assert!(r["result"]["capabilities"]["tools"].is_object());
        assert_eq!(r["result"]["serverInfo"]["name"], "zwotrainer-mcp");
    }

    #[test]
    fn initialize_falls_back_to_latest() {
        for params in ["{}", r#"{"protocolVersion":"nope"}"#, r#"{"protocolVersion":"2025-1-1"}"#] {
            let line = format!(r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{params}}}"#);
            assert_eq!(one(&line)["result"]["protocolVersion"], LATEST_PROTOCOL, "{params}");
        }
    }

    #[test]
    fn ping_returns_empty() {
        assert_eq!(one(r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#)["result"], json!({}));
    }

    #[test]
    fn tools_list_returns_catalog() {
        let r = one(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#);
        assert_eq!(r["result"]["tools"][0]["name"], "echo");
    }

    #[test]
    fn tools_call_returns_text() {
        let r = one(r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"echo","arguments":{"a":1}}}"#);
        assert_eq!(r["result"]["content"][0]["type"], "text");
        assert_eq!(r["result"]["content"][0]["text"], r#"{"a":1}"#);
        assert!(r["result"].get("isError").is_none());
    }

    #[test]
    fn tools_call_failure_is_tool_error() {
        let r = one(r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"boom"}}"#);
        assert_eq!(r["result"]["isError"], true);
        assert_eq!(r["result"]["content"][0]["text"], "it broke");
        assert!(r.get("error").is_none());
    }

    #[test]
    fn unknown_tool_is_invalid_params() {
        let r = one(r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"nope"}}"#);
        assert_eq!(r["error"]["code"], -32602);
        assert!(r["error"]["message"].as_str().unwrap().contains("nope"));
    }

    #[test]
    fn arguments_must_be_an_object() {
        for args in [r#""{\"a\":1}""#, "[1]", "5"] {
            let line = format!(r#"{{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{{"name":"echo","arguments":{args}}}}}"#);
            assert_eq!(one(&line)["error"]["code"], -32602, "{args}");
        }
        let r = one(r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"echo","arguments":null}}"#);
        assert_eq!(r["result"]["content"][0]["text"], "{}");
    }

    #[test]
    fn unknown_method_is_method_not_found() {
        let r = one(r#"{"jsonrpc":"2.0","id":6,"method":"resources/list"}"#);
        assert_eq!(r["error"]["code"], -32601);
    }

    #[test]
    fn malformed_line_is_parse_error() {
        let r = one("{nope");
        assert_eq!(r["id"], Value::Null);
        assert_eq!(r["error"]["code"], -32700);
    }

    #[test]
    fn invalid_utf8_line_is_parse_error() {
        let v = run_bytes(b"\xff\xfe\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n");
        assert_eq!(v.len(), 2, "{v:?}");
        assert_eq!(v[0]["error"]["code"], -32700);
        assert_eq!(v[1]["result"], json!({}));
    }

    #[test]
    fn notification_gets_no_response() {
        assert!(run(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_empty());
    }

    #[test]
    fn empty_lines_are_ignored() {
        assert!(run("\n\n   \n").is_empty());
    }

    #[test]
    fn oversized_line_is_rejected() {
        let input = format!("{}\n{}", " ".repeat(MAX_MESSAGE as usize + 1), r#"{"jsonrpc":"2.0","id":8,"method":"ping"}"#);
        let v = run(&input);
        assert_eq!(v.len(), 2, "{v:?}");
        assert_eq!(v[0]["error"]["code"], -32600);
        assert_eq!(v[1]["result"], json!({}));
    }

    #[test]
    fn oversized_line_drains_in_chunks() {
        // Several chunks past the cap: the drain must keep answering afterwards.
        let input = format!("{}\n{}", " ".repeat(MAX_MESSAGE as usize * 2), r#"{"jsonrpc":"2.0","id":9,"method":"ping"}"#);
        let v = run(&input);
        assert_eq!(v.len(), 2, "{v:?}");
        assert_eq!(v[0]["error"]["code"], -32600);
        assert_eq!(v[1]["result"], json!({}));
    }
}
