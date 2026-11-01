mod args;
mod commands;
mod config;

use clap::Parser;
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use std::{io::Write, path::Path, process::ExitCode};

#[tokio::main]
async fn main() -> ExitCode {
    let args = args::Cli::parse();
    match commands::execute(args.command, args.reference_config.as_deref())
        .await
        .and_then(|mut result| {
            if args.output.is_some() && result.value.get("lastSavedAt").is_some() {
                result.value["lastSavedAt"] = serde_json::json!(
                    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
                );
            }
            let json =
                serde_json::to_string_pretty(&result.value).expect("result serialization") + "\n";
            if let Some(path) = args.output {
                save_output(&path, json.as_bytes())?;
            }
            std::io::stdout()
                .write_all(json.as_bytes())
                .map_err(io_error)?;
            Ok(result.exit_code)
        }) {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!(
                "{}",
                serde_json::to_string(&error).expect("error serialization")
            );
            ExitCode::from(2)
        }
    }
}

fn save_output(path: &Path, bytes: &[u8]) -> Result<()> {
    let file_name = path.file_name().ok_or_else(|| {
        SimulatorError::new(ErrorCategory::Configuration, "output must name a file")
    })?;
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp = path.with_file_name(format!(
        ".{}.{}.{unique}.tmp",
        file_name.to_string_lossy(),
        std::process::id()
    ));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp)
            .map_err(io_error)?;
        file.write_all(bytes).map_err(io_error)?;
        file.sync_all().map_err(io_error)?;
        std::fs::rename(&temp, path).map_err(io_error)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temp);
    }
    result
}
fn io_error(error: std::io::Error) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Io, error.to_string())
}
