use crate::DurationValue;
use jt808_protocol::{FormatVersion, HexBytes, PhoneNumber, ProtocolVersion, SimulatorError};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    Tcp,
    Udp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServerAddress {
    pub transport: Transport,
    pub host: String,
    pub port: u16,
}

impl ServerAddress {
    pub fn normalized(&self) -> jt808_protocol::Result<Self> {
        let host = self
            .host
            .trim()
            .trim_end_matches('.')
            .trim_start_matches('[')
            .trim_end_matches(']');
        if host.is_empty()
            || host.contains(['/', '\\', '@', '?', '#'])
            || host.chars().any(char::is_whitespace)
            || self.port == 0
        {
            return Err(SimulatorError::new(
                jt808_protocol::ErrorCategory::Configuration,
                "target requires a valid host and port in 1..65535",
            )
            .at("server"));
        }
        Ok(Self {
            host: host
                .parse::<std::net::IpAddr>()
                .map(|ip| ip.to_string())
                .unwrap_or_else(|_| host.to_ascii_lowercase()),
            ..self.clone()
        })
    }
    pub fn target(&self) -> String {
        let transport = match self.transport {
            Transport::Tcp => "tcp",
            Transport::Udp => "udp",
        };
        let host = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        format!("{transport}://{host}:{}", self.port)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct ServerOverrides {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport: Option<Transport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
}
impl ServerOverrides {
    pub fn resolve(&self, default: &ServerAddress) -> ServerAddress {
        ServerAddress {
            transport: self.transport.unwrap_or(default.transport),
            host: self.host.clone().unwrap_or_else(|| default.host.clone()),
            port: self.port.unwrap_or(default.port),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NumberRange {
    pub start: PhoneNumber,
    pub end: PhoneNumber,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GroupConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub version: ProtocolVersion,
    pub range: NumberRange,
    pub count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<ServerOverrides>,
}

impl GroupConfig {
    pub fn server(&self, default: &ServerAddress) -> ServerAddress {
        self.server
            .as_ref()
            .map(|server| server.resolve(default))
            .unwrap_or_else(|| default.clone())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub format_version: FormatVersion,
    pub server: ServerAddress,
    pub scenario: String,
    pub duration: DurationValue,
    #[serde(default = "zero_duration")]
    pub ramp_up: DurationValue,
    pub groups: Vec<GroupConfig>,
    #[serde(default)]
    pub limits: RuntimeLimits,
    #[serde(default)]
    pub generation: GenerationConfig,
}

fn zero_duration() -> DurationValue {
    "0s".parse().expect("constant duration")
}
fn default_timezone() -> String {
    "+08:00".to_owned()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct GenerationConfig {
    pub fixed_time: Option<String>,
    /// Decimal text keeps seeds lossless when exchanged with JavaScript.
    pub seed: Option<String>,
    pub timezone: String,
}
impl Default for GenerationConfig {
    fn default() -> Self {
        Self {
            fixed_time: None,
            seed: None,
            timezone: default_timezone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct RuntimeLimits {
    pub connect_timeout: DurationValue,
    pub response_timeout: DurationValue,
    pub max_inflight_requests: u32,
    pub business_retries: u32,
    pub reconnect_attempts: u32,
    pub initial_backoff: DurationValue,
    pub max_backoff: DurationValue,
    pub shutdown_grace: DurationValue,
    pub max_body_bytes_per_frame: u16,
    pub max_wire_frame_bytes: u32,
    pub max_reassembled_bytes: u32,
    pub max_reassembly_groups: u32,
    pub reassembly_timeout: DurationValue,
    pub event_retention: u32,
    pub failure_retention: u32,
}
impl Default for RuntimeLimits {
    fn default() -> Self {
        Self {
            connect_timeout: "5s".parse().unwrap(),
            response_timeout: "5s".parse().unwrap(),
            max_inflight_requests: 32,
            business_retries: 0,
            reconnect_attempts: 3,
            initial_backoff: "1s".parse().unwrap(),
            max_backoff: "30s".parse().unwrap(),
            shutdown_grace: "5s".parse().unwrap(),
            max_body_bytes_per_frame: 1023,
            max_wire_frame_bytes: 4096,
            max_reassembled_bytes: 4 * 1024 * 1024,
            max_reassembly_groups: 16,
            reassembly_timeout: "30s".parse().unwrap(),
            event_retention: 10_000,
            failure_retention: 1000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Scenario {
    pub format_version: FormatVersion,
    pub name: String,
    #[serde(default)]
    pub variables: BTreeMap<String, Value>,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Step {
    pub id: String,
    /// Optional display metadata; IDs and actions still determine execution.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub alias: String,
    #[serde(flatten)]
    pub action: StepAction,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum StepAction {
    Connect,
    GenerateLocation {
        variable: String,
        config: crate::PositionGeneration,
    },
    Send {
        message: Value,
        /// JSON pointer in the literal message -> variable name.
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        bindings: BTreeMap<String, String>,
    },
    RawSend {
        hex: HexBytes,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        response: Option<jt808_client::RawRequestIdentity>,
    },
    Wait {
        request: String,
        timeout: DurationValue,
    },
    WaitState {
        state: String,
        timeout: DurationValue,
    },
    Extract {
        request: String,
        path: String,
        variable: String,
    },
    Assert {
        request: String,
        path: String,
        equals: Value,
    },
    Delay {
        duration: DurationValue,
    },
    Loop {
        count: u32,
        steps: Vec<Step>,
    },
    Periodic {
        interval: DurationValue,
        steps: Vec<Step>,
        #[serde(default)]
        on_failure: FailureStrategy,
        #[serde(default)]
        resume_after_reconnect: bool,
    },
    Disconnect,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FailureStrategy {
    #[default]
    RecordAndContinue,
    StopTerminal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RunOutcome {
    Passed,
    Failed,
    Cancelled,
    Interrupted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StepOutcome {
    Passed,
    Failed,
    Cancelled,
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StepResult {
    pub step_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planned_at_micros: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actual_at_micros: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sent_at_micros: Option<u64>,
    pub outcome: StepOutcome,
    pub request_id: Option<String>,
    pub response_id: Option<String>,
    pub expected: Option<Value>,
    pub actual: Option<Value>,
    pub error: Option<SimulatorError>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalReport {
    pub phone_number: PhoneNumber,
    pub version: ProtocolVersion,
    pub group: String,
    pub outcome: RunOutcome,
    pub steps: Vec<StepResult>,
}

pub use jt808_client::TrafficCounts;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlannedGroup {
    pub name: String,
    pub version: ProtocolVersion,
    pub count: u32,
    pub first_phone: PhoneNumber,
    pub last_phone: PhoneNumber,
    pub scenario: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<ServerAddress>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunReport {
    pub format_version: FormatVersion,
    pub run_id: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub outcome: RunOutcome,
    pub effective_config: Profile,
    pub group_plan: Vec<PlannedGroup>,
    pub environment: BTreeMap<String, String>,
    pub metrics: TrafficCounts,
    pub terminals: Vec<TerminalReport>,
    pub failures: Vec<SimulatorError>,
    pub dropped_events: u64,
    pub dropped_failure_samples: u64,
    pub last_saved_at: Option<String>,
    pub history_gap: bool,
    #[serde(default)]
    pub origins: BTreeMap<String, crate::ValueOrigin>,
    #[serde(default)]
    pub allocation: Option<crate::RunPlan>,
    #[serde(default)]
    pub launches: Vec<crate::TerminalLaunch>,
    #[serde(default)]
    pub elapsed_micros: u64,
    #[serde(default)]
    pub terminal_counts: crate::BatchTerminalCounts,
    #[serde(default)]
    pub statistics: crate::RunStatistics,
    #[serde(default)]
    pub observation: crate::RunObservationPolicy,
    #[serde(default)]
    pub request_samples: Vec<crate::RunRequestSample>,
    #[serde(default)]
    pub scenarios: BTreeMap<String, Scenario>,
    #[serde(default)]
    pub resolved_generation: BTreeMap<String, GenerationConfig>,
    /// Optional host integrations. Core execution never interprets these extension records.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub integrations: BTreeMap<String, serde_json::Value>,
}
