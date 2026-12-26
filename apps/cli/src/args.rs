use clap::{Args, Parser, Subcommand, ValueEnum};
use jt808_protocol::{PhoneNumber, ProtocolVersion};
use jt808_scenario::{DurationValue, GroupConfig, parse_group};
use std::path::PathBuf;

#[derive(Parser)]
#[command(
    name = "jt808-simulator",
    version,
    arg_required_else_help = true,
    about = "通用 JT/T 808 客户端模拟器"
)]
pub struct Cli {
    /// Save the JSON result using an atomic file replacement.
    #[arg(long, global = true)]
    pub output: Option<PathBuf>,
    /// Print the license notices distributed beside this executable.
    #[arg(long, exclusive = true)]
    pub licenses: bool,
    #[command(subcommand)]
    pub command: Option<Command>,
}

#[derive(Subcommand)]
pub enum Command {
    Codec {
        #[command(subcommand)]
        command: CodecCommand,
    },
    Verify {
        #[command(subcommand)]
        command: VerifyCommand,
    },
    Terminal {
        #[command(subcommand)]
        command: TerminalCommand,
    },
    Scenario {
        #[command(subcommand)]
        command: ScenarioCommand,
    },
    Compare(CompareArgs),
    Load(LoadArgs),
    /// Show supported protocol messages without making network connections.
    Capabilities,
}
#[derive(Subcommand)]
pub enum CodecCommand {
    Encode {
        /// CodecMessage JSON file; use - for standard input.
        #[arg(long)]
        input: PathBuf,
    },
    Decode {
        #[arg(long, required_unless_present = "input", conflicts_with = "input")]
        hex: Option<String>,
        /// Plain hexadecimal text file; use - for standard input.
        #[arg(long)]
        input: Option<PathBuf>,
        /// Legacy headers cannot distinguish 2011 and 2013 without this hint.
        #[arg(long)]
        version: Option<ProtocolVersion>,
    },
}
#[derive(Subcommand)]
pub enum VerifyCommand {
    Fixtures { path: PathBuf },
}
#[derive(Subcommand)]
pub enum TerminalCommand {
    Run(TargetArgs),
}
#[derive(Subcommand)]
pub enum ScenarioCommand {
    Run {
        /// Versioned scenario JSON file or builtin:name.
        scenario: String,
        #[command(flatten)]
        target: TargetArgs,
    },
}
#[derive(Args)]
pub struct TargetArgs {
    /// Keep the terminal running until explicitly stopped (Ctrl-C).
    #[arg(long, conflicts_with = "duration")]
    pub continuous: bool,
    #[arg(long, value_parser = parse_phone)]
    pub phone: PhoneNumber,
    #[arg(long)]
    pub version: ProtocolVersion,
    #[arg(long, value_parser = ["tcp", "udp"])]
    pub transport: Option<String>,
    #[arg(long)]
    pub host: Option<String>,
    #[arg(long)]
    pub port: Option<u16>,
    #[arg(long)]
    pub duration: Option<DurationValue>,
}
fn parse_phone(value: &str) -> jt808_protocol::Result<PhoneNumber> {
    PhoneNumber::new(value)
}
#[derive(Debug, Clone, Copy, ValueEnum)]
pub enum ReferenceKind {
    None,
    Fixed,
}
#[derive(Args)]
pub struct CompareArgs {
    /// Versioned ComparisonRequest JSON; use - for standard input.
    #[arg(long, required_unless_present = "fixture", conflicts_with = "fixture")]
    pub input: Option<PathBuf>,
    /// Select an encode fixture by name.
    #[arg(long, requires = "fixtures")]
    pub fixture: Option<String>,
    #[arg(long)]
    pub fixtures: Option<PathBuf>,
    #[arg(long, value_enum, default_value = "none")]
    pub reference: ReferenceKind,
}
#[derive(Args)]
pub struct LoadArgs {
    /// Keep all terminals running until explicitly stopped (Ctrl-C).
    #[arg(long, conflicts_with = "duration")]
    pub continuous: bool,
    #[arg(long)]
    pub profile: Option<PathBuf>,
    /// Repeat version=2011|2013|2019,range=start-end,count=N[,name=...][,scenario=...][,transport=tcp|udp][,host=...][,port=...].
    #[arg(long, value_parser = parse_group)]
    pub group: Vec<GroupConfig>,
    /// Default transport for groups without an explicit transport override.
    #[arg(long, value_parser = ["tcp", "udp"])]
    pub transport: Option<String>,
    /// Default host for groups without an explicit host override.
    #[arg(long)]
    pub host: Option<String>,
    /// Default port for groups without an explicit port override.
    #[arg(long)]
    pub port: Option<u16>,
    #[arg(long)]
    pub duration: Option<DurationValue>,
    #[arg(long)]
    pub ramp_up: Option<DurationValue>,
    #[arg(long)]
    pub scenario: Option<String>,
    #[arg(long)]
    pub dry_run: bool,
    /// Maximum terminals across all groups in this run (may only lower the build limit).
    #[arg(long, default_value_t = jt808_host::TERMINAL_LIMIT,
        value_parser = clap::value_parser!(u64).range(1..=jt808_host::TERMINAL_LIMIT))]
    pub max_terminals: u64,
}
