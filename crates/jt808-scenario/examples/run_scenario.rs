use jt808_client::{TerminalConfig, TransportConfig, TransportProtocol};
use jt808_protocol::{PhoneNumber, ProtocolVersion, read_document};
use jt808_scenario::{
    BuiltinScenarioOptions, DurationValue, ExecutionOptions, GenerationConfig, RunOutcome,
    Scenario, ScenarioExecution, builtin_scenario, prepare_scenario, terminal_variables,
};

#[tokio::main]
async fn main() {
    match execute().await {
        Ok(outcome) => std::process::exit(match outcome {
            RunOutcome::Passed => 0,
            RunOutcome::Cancelled => 130,
            _ => 1,
        }),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    }
}
async fn execute() -> Result<RunOutcome, Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 6 {
        return Err("usage: run_scenario <file|builtin:name> <tcp|udp> <ip:port> <2011|2013|2019> <phone> <duration>".into());
    }
    let transport = match args[1].as_str() {
        "tcp" => TransportProtocol::Tcp,
        "udp" => TransportProtocol::Udp,
        _ => return Err("transport must be tcp or udp".into()),
    };
    let version: ProtocolVersion = args[3].parse()?;
    let config = TerminalConfig::new(
        version,
        PhoneNumber::new(&args[4])?,
        TransportConfig::new(transport, args[2].parse()?),
    );
    let source: Scenario = if let Some(name) = args[0].strip_prefix("builtin:") {
        builtin_scenario(name, &config, &BuiltinScenarioOptions::default())?
    } else {
        read_document(&std::fs::read_to_string(&args[0])?)?
    };
    let generation = GenerationConfig {
        fixed_time: std::env::var("JT808_FIXED_TIME").ok(),
        seed: std::env::var("JT808_SEED").ok(),
        ..Default::default()
    };
    let prepared = prepare_scenario(&source, version, terminal_variables(&config, &generation)?)?;
    let execution = ScenarioExecution::start(
        prepared,
        config,
        ExecutionOptions {
            duration: args[5].parse::<DurationValue>()?.as_duration(),
            ..Default::default()
        },
    )?;
    let control = execution.control();
    let report = tokio::select! {
        report=execution.wait()=>report?,
        signal=tokio::signal::ctrl_c()=>{signal?;control.cancel();control.finished().await?}
    };
    println!("{}", serde_json::to_string_pretty(report.as_ref())?);
    Ok(report.terminal.outcome)
}
