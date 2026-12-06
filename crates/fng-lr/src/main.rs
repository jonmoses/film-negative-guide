//! `fng-lr analyze <image> [--no-crop] [--json]`: prints the conversion as JSON on stdout.
//! Errors: non-zero exit and one line on stderr.

use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "usage: fng-lr analyze <image> [--no-crop] [--json]";

fn run(args: &[String]) -> Result<String, String> {
    match args.first().map(String::as_str) {
        Some("--version") => return Ok(format!("fng-lr {}", env!("CARGO_PKG_VERSION"))),
        Some("analyze") => {}
        _ => return Err(USAGE.to_string()),
    }
    let mut input: Option<PathBuf> = None;
    let mut no_crop = false;
    for a in &args[1..] {
        match a.as_str() {
            "--no-crop" => no_crop = true,
            "--json" => {}
            s if s.starts_with("--") => return Err(format!("unknown option {s}; {USAGE}")),
            s if input.is_none() => input = Some(PathBuf::from(s)),
            _ => return Err(USAGE.to_string()),
        }
    }
    let input = input.ok_or_else(|| USAGE.to_string())?;
    let out = fng_lr::analyze_path(&input, no_crop).map_err(|e| format!("{}: {e}", input.display()))?;
    serde_json::to_string(&out).map_err(|e| e.to_string())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(text) => {
            println!("{text}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("fng-lr: {}", e.replace('\n', " "));
            ExitCode::FAILURE
        }
    }
}
