//! The MCP server for AI assistants: a thin main over `zwotrainer_lib::mcp`.

use zwotrainer_lib::mcp::{self, Invocation};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match mcp::parse_args(&args) {
        Ok(Invocation::Help) => println!("{}", mcp::usage()),
        Ok(Invocation::Version) => println!("zwotrainer-mcp {}", env!("CARGO_PKG_VERSION")),
        Ok(Invocation::Run(args)) => {
            if let Err(e) = mcp::run_stdio(args) {
                eprintln!("zwotrainer-mcp: {e}");
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("zwotrainer-mcp: {e}\n\n{}", mcp::usage());
            std::process::exit(2);
        }
    }
}
