//! The MCP server as a binary of its own, for development. Releases serve it from the app binary
//! (`zwotrainer mcp`, see main.rs); both are thin mains over `zwotrainer_lib::mcp::main`.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    std::process::exit(zwotrainer_lib::mcp::main("zwotrainer-mcp", &args));
}
