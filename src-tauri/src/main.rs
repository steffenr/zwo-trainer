// Prevents an additional console window on Windows in release builds. MCP clients start
// `zwotrainer mcp` with pipes for stdin and stdout, which a windowed program can use too.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `zwotrainer mcp [options]`: an AI assistant starts the MCP server (Settings → App → AI
    // assistants). It runs before Tauri, so it opens no window and needs no running app.
    #[cfg(feature = "mcp")]
    {
        let args: Vec<String> = std::env::args().skip(1).collect();
        if args.first().is_some_and(|a| a == "mcp") {
            std::process::exit(zwotrainer_lib::mcp::main("zwotrainer mcp", &args[1..]));
        }
    }
    zwotrainer_lib::run()
}
