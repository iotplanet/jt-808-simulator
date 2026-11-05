use crate::{args::*, config};
use jt808_protocol::*;
use jt808_scenario::{PreparedRun, RunOutcome};
use jt808_testkit::*;
use serde_json::{Value, json};
use std::{io::Read, path::Path, time::Instant};

pub struct CommandResult {
    pub value: Value,
    pub exit_code: u8,
}
impl CommandResult {
    fn new(value: Value, exit_code: u8) -> Self {
        Self { value, exit_code }
    }
}

pub async fn execute(command: Command, reference_config: Option<&Path>) -> Result<CommandResult> {
    let settings = reference_config
        .map(|path| {
            read_input(path).and_then(|text| {
                serde_json::from_str::<jt808_host::ReferenceSettings>(&text)
                    .map_err(|e| configuration(e.to_string()))
            })
        })
        .transpose()?
        .unwrap_or_default();
    let bearer = std::env::var("JT808_XTREAM_BEARER").ok();
    let reference = jt808_host::ReferenceRuntime::new(settings, bearer.as_deref(), "cli-local")?;
    match command {
        Command::Capabilities => Ok(CommandResult::new(
            json!({"formatVersion":1,"executionLocation":"cli-local","reference":reference.availability()}),
            0,
        )),
        Command::Codec { command } => codec(command),
        Command::Verify {
            command: VerifyCommand::Fixtures { path },
        } => {
            let results: Vec<_> = load_fixtures(path)?.iter().map(verify_fixture).collect();
            let passed = results
                .iter()
                .all(|result| result.status == VerificationStatus::Passed);
            Ok(CommandResult::new(
                json!({"formatVersion":1,"passed":passed,"total":results.len(),"results":results}),
                u8::from(!passed),
            ))
        }
        Command::Compare(args) => comparison(args, &reference).await,
        Command::Terminal {
            command: TerminalCommand::Run(target),
        } => {
            let continuous = target.continuous;
            run_prepared(config::single(target, None)?, &reference, continuous).await
        }
        Command::Scenario {
            command: ScenarioCommand::Run { scenario, target },
        } => {
            let continuous = target.continuous;
            run_prepared(
                config::single(target, Some(scenario))?,
                &reference,
                continuous,
            )
            .await
        }
        Command::Load(args) => {
            let dry_run = args.dry_run;
            let continuous = args.continuous;
            let prepared = config::prepare(args)?;
            if dry_run {
                let mut preview = json!(prepared.preview());
                if continuous {
                    preview["executionPolicy"] =
                        json!({"duration":{"mode":"continuous"},"reconnect":{"mode":"continuous"}});
                }
                Ok(CommandResult::new(preview, 0))
            } else {
                run_prepared(prepared, &reference, continuous).await
            }
        }
    }
}

fn codec(command: CodecCommand) -> Result<CommandResult> {
    let (value, code) = match command {
        CodecCommand::Encode { input } => {
            let message: CodecMessage = serde_json::from_str(&read_input(&input)?)
                .map_err(|e| configuration(e.to_string()))?;
            let encoded = encode(&message)?;
            (
                json!({"formatVersion":1,"wire":encoded.wire(),"frames":encoded.frames}),
                0,
            )
        }
        CodecCommand::Decode {
            hex,
            input,
            version,
        } => {
            let text = match (hex, input) {
                (Some(hex), _) => hex,
                (_, Some(path)) => read_input(&path)?,
                _ => return Err(configuration("decode requires --hex or --input")),
            };
            let hex: HexBytes = text.trim().parse()?;
            let mut assembler = Reassembler::new(ReassemblyLimits::default())?;
            let mut messages = Vec::new();
            let mut failed = false;
            for frame in decode_datagram(
                hex.as_bytes(),
                DecodeOptions {
                    version,
                    trace: true,
                    ..Default::default()
                },
            )? {
                if let ReassemblyOutcome::Complete(message) =
                    assembler.push("cli", 0, frame?, Instant::now())?
                {
                    let body = message.interpret_body(true);
                    failed |= matches!(body, BodyInterpretation::Invalid { .. });
                    messages.push(json!({"message":message,"interpretation":body}));
                }
            }
            if assembler.active_groups() != 0 || messages.is_empty() {
                return Err(SimulatorError::new(
                    ErrorCategory::IncompleteFrame,
                    "input has no complete message or has incomplete packet groups",
                ));
            }
            (
                json!({"formatVersion":1,"messages":messages}),
                u8::from(failed),
            )
        }
    };
    Ok(CommandResult::new(value, code))
}

async fn comparison(
    args: CompareArgs,
    runtime: &jt808_host::ReferenceRuntime,
) -> Result<CommandResult> {
    if matches!(args.reference, ReferenceKind::Xtream) {
        #[cfg(not(feature = "xtream"))]
        return Err(configuration(
            "xtream integration is not included in this build; rebuild with --features xtream, or use --reference none|fixed",
        ));
        #[cfg(feature = "xtream")]
        if !runtime.availability().enabled {
            return Err(configuration(
                "xtream adapter requires explicit endpoint configuration and enabled:true via --reference-config",
            ));
        }
    }
    let fixtures = args
        .fixtures
        .map(load_fixtures)
        .transpose()?
        .unwrap_or_default();
    let request = if let Some(path) = args.input {
        read_document::<ComparisonRequest>(&read_input(&path)?)?
    } else {
        let fixture = fixtures
            .iter()
            .find(|f| Some(&f.name) == args.fixture.as_ref())
            .ok_or_else(|| configuration("fixture name was not found"))?;
        let FixtureInput::Encode { message } = &fixture.input else {
            return Err(configuration(
                "compare --fixture requires an encode fixture",
            ));
        };
        ComparisonRequest {
            format_version: FormatVersion,
            message: serde_json::from_value(message.clone())
                .map_err(|e| configuration(e.to_string()))?,
            fixture: Some(fixture.clone()),
        }
    };
    let reference = if matches!(args.reference, ReferenceKind::Fixed) {
        if fixtures.is_empty() {
            return Err(configuration(
                "--reference fixed requires --fixtures with saved independent expectations",
            ));
        }
        Some(FixtureReference::new(&fixtures)?)
    } else {
        None
    };
    let report = if matches!(args.reference, ReferenceKind::Xtream) {
        runtime.compare(request).await?
    } else {
        compare(
            reference.as_ref().map(|r| r as &dyn ReferenceCodec),
            request,
            &ComparisonOptions::default(),
        )
        .await?
    };
    let failed = matches!(
        report.status,
        ComparisonStatus::Different | ComparisonStatus::ReferenceFailed
    );
    Ok(CommandResult::new(json!(report), u8::from(failed)))
}

async fn run_prepared(
    prepared: PreparedRun,
    reference: &jt808_host::ReferenceRuntime,
    continuous: bool,
) -> Result<CommandResult> {
    let execution = jt808_host::HostedBatchExecution::start_configured(
        prepared,
        reference,
        jt808_scenario::BatchOptions {
            deadline_policy: if continuous {
                jt808_scenario::DeadlinePolicy::Continuous
            } else {
                jt808_scenario::DeadlinePolicy::Finite
            },
            reconnect_limit: continuous.then_some(jt808_client::ReconnectLimit::Continuous),
            ..Default::default()
        },
    )?;
    let control = execution.control();
    let report = tokio::select! {
        result = execution.finished()=>result?,
        signal = tokio::signal::ctrl_c()=>{
            signal.map_err(|e| SimulatorError::new(ErrorCategory::Io,e.to_string()))?;
            control.cancel();execution.finished().await?
        }
    };
    let code = match report.outcome {
        RunOutcome::Passed => 0,
        RunOutcome::Cancelled => 130,
        _ => 1,
    };
    eprintln!(
        "终端 {}：启动 {}，通过 {}，失败 {}，取消 {}，未启动 {}",
        report.terminal_counts.prepared,
        report.terminal_counts.started,
        report.terminal_counts.passed,
        report.terminal_counts.failed,
        report.terminal_counts.cancelled,
        report.terminal_counts.not_started
    );
    Ok(CommandResult::new(json!(report.as_ref()), code))
}
fn read_input(path: &Path) -> Result<String> {
    const LIMIT: u64 = 16 * 1024 * 1024;
    let reader: Box<dyn Read> = if path == Path::new("-") {
        Box::new(std::io::stdin())
    } else {
        Box::new(std::fs::File::open(path).map_err(|e| {
            SimulatorError::new(ErrorCategory::Io, e.to_string()).at(path.display().to_string())
        })?)
    };
    let mut bytes = Vec::new();
    reader
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| SimulatorError::new(ErrorCategory::Io, e.to_string()))?;
    if bytes.len() as u64 > LIMIT {
        return Err(SimulatorError::new(
            ErrorCategory::Capacity,
            "input exceeds 16 MiB",
        ));
    }
    String::from_utf8(bytes).map_err(|e| configuration(e.to_string()))
}
fn configuration(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message)
}
