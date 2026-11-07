use crate::{DurationValue, FailureStrategy, GenerationConfig, Scenario, Step, StepAction};
use chrono::{DateTime, Datelike, FixedOffset, Timelike, Utc};
use jt808_client::TerminalConfig;
use jt808_protocol::{
    BatchLocation, BatchLocationType, BcdDateTime, ErrorCategory, FormatVersion, LocationExtra,
    MessageBody, Position, ProtocolVersion, Result, SimulatorError, encode_body,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PositionGeneration {
    pub base: Position,
    #[serde(default)]
    pub batch_kind: Option<BatchLocationType>,
    #[serde(default = "one")]
    pub count: u32,
    #[serde(default)]
    pub latitude_step: i32,
    #[serde(default)]
    pub longitude_step: i32,
    #[serde(default = "one")]
    pub seconds_step: u32,
    #[serde(default)]
    pub jitter: u32,
    /// Cycled by record index. An empty list retains base.extras.
    #[serde(default)]
    pub extra_sets: Vec<Vec<LocationExtra>>,
    #[serde(default = "body_budget")]
    pub max_body_bytes: usize,
}
fn one() -> u32 {
    1
}
fn body_budget() -> usize {
    4 * 1024 * 1024
}
impl PositionGeneration {
    pub fn single(base: Position) -> Self {
        Self {
            base,
            batch_kind: None,
            count: 1,
            latitude_step: 0,
            longitude_step: 0,
            seconds_step: 1,
            jitter: 0,
            extra_sets: Vec::new(),
            max_body_bytes: body_budget(),
        }
    }
}

/// SplitMix64 and integer coordinate arithmetic keep the sequence stable across platforms.
#[derive(Debug, Clone)]
pub struct PositionGenerator {
    config: PositionGeneration,
    version: ProtocolVersion,
    origin: DateTime<FixedOffset>,
    seed: u64,
    sequence: u64,
}
impl PositionGenerator {
    pub fn new(
        config: PositionGeneration,
        version: ProtocolVersion,
        generation: &GenerationConfig,
        phone: &str,
    ) -> Result<Self> {
        if config.count == 0
            || config.count > 65535
            || (config.batch_kind.is_none() && config.count != 1)
        {
            return Err(invalid(
                "count must be 1 for a single position, or 1..65535 for a batch",
                "count",
            ));
        }
        let offset = parse_timezone(&generation.timezone)?;
        let origin = if let Some(time) = &generation.fixed_time {
            DateTime::parse_from_rfc3339(time)
                .map_err(|error| invalid(error.to_string(), "generation.fixedTime"))?
                .with_timezone(&offset)
        } else {
            Utc::now().with_timezone(&offset)
        };
        let seed = generation.seed.as_deref().unwrap_or("0");
        if seed.is_empty() || !seed.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(invalid(
                "seed must be an unsigned decimal u64 string",
                "generation.seed",
            ));
        }
        let mut seed: u64 = seed
            .parse()
            .map_err(|_| invalid("seed exceeds u64 capacity", "generation.seed"))?;
        for byte in phone.bytes() {
            seed = seed.wrapping_mul(0x100000001b3) ^ u64::from(byte);
        }
        // Validate each possible record shape and its length without allocating count-sized data.
        let mut sizes = Vec::new();
        let extra_sets = if config.extra_sets.is_empty() {
            vec![config.base.extras.clone()]
        } else {
            config.extra_sets.clone()
        };
        for extras in extra_sets {
            let mut position = config.base.clone();
            position.extras = extras;
            let len = encode_body(version, &MessageBody::Position(position))?.len();
            if config.batch_kind.is_some() && len > 65535 {
                return Err(invalid("batch record exceeds WORD length", "extraSets"));
            }
            sizes.push(len);
        }
        let mut bytes = if config.batch_kind.is_some() { 3 } else { 0 };
        for index in 0..config.count as usize {
            bytes += sizes[index % sizes.len()] + if config.batch_kind.is_some() { 2 } else { 0 };
            if bytes > config.max_body_bytes {
                return Err(invalid(
                    "generated body exceeds maxBodyBytes budget",
                    "maxBodyBytes",
                ));
            }
        }
        let mut generator = Self {
            config,
            version,
            origin,
            seed,
            sequence: 0,
        };
        generator.next_message()?;
        generator.sequence = 0;
        Ok(generator)
    }
    pub fn next_message(&mut self) -> Result<MessageBody> {
        let start = self
            .sequence
            .checked_mul(u64::from(self.config.count))
            .ok_or_else(|| invalid("position sequence exhausted", "sequence"))?;
        let mut records = Vec::with_capacity(self.config.count as usize);
        for item in 0..self.config.count {
            let index = start
                .checked_add(u64::from(item))
                .ok_or_else(|| invalid("position sequence exhausted", "sequence"))?;
            let mut position = self.config.base.clone();
            position.latitude = coordinate(
                position.latitude,
                self.config.latitude_step,
                index,
                self.jitter(index, 0),
                90_000_000,
                "latitude",
            )?;
            position.longitude = coordinate(
                position.longitude,
                self.config.longitude_step,
                index,
                self.jitter(index, 1),
                180_000_000,
                "longitude",
            )?;
            let seconds = index
                .checked_mul(u64::from(self.config.seconds_step))
                .and_then(|value| i64::try_from(value).ok())
                .and_then(chrono::TimeDelta::try_seconds)
                .ok_or_else(|| invalid("position time overflow", "time"))?;
            let time = self
                .origin
                .checked_add_signed(seconds)
                .ok_or_else(|| invalid("position time overflow", "time"))?;
            position.time = BcdDateTime::new(
                u16::try_from(time.year())
                    .map_err(|_| invalid("position year outside BCD range", "time"))?,
                time.month() as u8,
                time.day() as u8,
                time.hour() as u8,
                time.minute() as u8,
                time.second() as u8,
            )?;
            if !self.config.extra_sets.is_empty() {
                position.extras = self.config.extra_sets
                    [(index % self.config.extra_sets.len() as u64) as usize]
                    .clone();
            }
            records.push(position);
        }
        let message = if let Some(kind) = self.config.batch_kind {
            MessageBody::BatchLocation(BatchLocation { kind, records })
        } else {
            MessageBody::Position(records.remove(0))
        };
        encode_body(self.version, &message)?;
        self.sequence = self
            .sequence
            .checked_add(1)
            .ok_or_else(|| invalid("position sequence exhausted", "sequence"))?;
        Ok(message)
    }
    fn jitter(&self, index: u64, field: u64) -> i64 {
        let mut value = self
            .seed
            .wrapping_add(index.wrapping_mul(2))
            .wrapping_add(field)
            .wrapping_add(0x9e3779b97f4a7c15);
        value = (value ^ (value >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94d049bb133111eb);
        value ^= value >> 31;
        (value % (u64::from(self.config.jitter) * 2 + 1)) as i64 - i64::from(self.config.jitter)
    }
}
fn coordinate(base: u32, step: i32, index: u64, jitter: i64, max: u32, path: &str) -> Result<u32> {
    let value = i128::from(base) + i128::from(step) * i128::from(index) + i128::from(jitter);
    if !(0..=i128::from(max)).contains(&value) {
        return Err(invalid("generated coordinate outside protocol range", path));
    }
    Ok(value as u32)
}
fn parse_timezone(value: &str) -> Result<FixedOffset> {
    let bytes = value.as_bytes();
    if bytes.len() != 6
        || !matches!(bytes[0], b'+' | b'-')
        || bytes[3] != b':'
        || ![bytes[1], bytes[2], bytes[4], bytes[5]]
            .iter()
            .all(u8::is_ascii_digit)
    {
        return Err(invalid(
            "timezone requires a signed HH:MM offset",
            "generation.timezone",
        ));
    }
    let hours = i32::from(bytes[1] - b'0') * 10 + i32::from(bytes[2] - b'0');
    let minutes = i32::from(bytes[4] - b'0') * 10 + i32::from(bytes[5] - b'0');
    if hours > 23 || minutes > 59 {
        return Err(invalid(
            "timezone offset outside range",
            "generation.timezone",
        ));
    }
    FixedOffset::east_opt((hours * 3600 + minutes * 60) * if bytes[0] == b'-' { -1 } else { 1 })
        .ok_or_else(|| invalid("invalid timezone offset", "generation.timezone"))
}
pub(crate) fn generation_variables(
    variables: &BTreeMap<String, Value>,
) -> Result<GenerationConfig> {
    let string = |key: &str| -> Result<Option<String>> {
        variables
            .get(key)
            .map(|value| {
                value
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| invalid("generation value must be a string", key))
            })
            .transpose()
    };
    Ok(GenerationConfig {
        fixed_time: string("generation.fixedTime")?,
        seed: string("generation.seed")?,
        timezone: string("generation.timezone")?.unwrap_or_else(|| "+08:00".into()),
    })
}

#[derive(Debug, Clone)]
pub struct BuiltinScenarioOptions {
    pub heartbeat_interval: DurationValue,
    pub location_interval: DurationValue,
    pub response_timeout: DurationValue,
    pub batch_size: u32,
    pub position: Option<PositionGeneration>,
}
impl Default for BuiltinScenarioOptions {
    fn default() -> Self {
        Self {
            heartbeat_interval: "30s".parse().unwrap(),
            location_interval: "1s".parse().unwrap(),
            response_timeout: "5s".parse().unwrap(),
            batch_size: 10,
            position: None,
        }
    }
}
pub fn builtin_scenario(
    name: &str,
    terminal: &TerminalConfig,
    options: &BuiltinScenarioOptions,
) -> Result<Scenario> {
    let kind = match name {
        "register-location" => None,
        "batch-location-normal" => Some(BatchLocationType::Normal),
        "batch-location-blind" => Some(BatchLocationType::BlindArea),
        _ => return Err(invalid("unknown built-in scenario", "scenario")),
    };
    let mut position = options
        .position
        .clone()
        .unwrap_or_else(|| PositionGeneration::single(terminal.initial_data.position.clone()));
    position.batch_kind = kind;
    position.count = if kind.is_some() {
        options.batch_size
    } else {
        1
    };
    let preview = PositionGenerator::new(
        position.clone(),
        terminal.version,
        &GenerationConfig::default(),
        terminal.phone_number.as_str(),
    )?
    .next_message()?;
    let mut steps = vec![Step {
        id: "connect".into(),
        alias: String::new(),
        action: StepAction::Connect,
    }];
    let code = terminal.authentication_code.clone().unwrap_or_default();
    if terminal.authentication_code.is_none() {
        steps.extend([
            Step {
                id: "register".into(),
                alias: String::new(),
                action: StepAction::Send {
                    message: json!(MessageBody::Registration(terminal.registration.clone())),
                    bindings: BTreeMap::new(),
                },
            },
            Step {
                id: "registration-response".into(),
                alias: String::new(),
                action: StepAction::Wait {
                    request: "register".into(),
                    timeout: options.response_timeout.clone(),
                },
            },
            Step {
                id: "authentication-code".into(),
                alias: String::new(),
                action: StepAction::Extract {
                    request: "register".into(),
                    path: "/body/data/authenticationCode".into(),
                    variable: "scenario.authenticationCode".into(),
                },
            },
        ]);
    }
    steps.extend([
        Step {
            id: "authenticate".into(),
            alias: String::new(),
            action: StepAction::Send {
                message: json!(MessageBody::Authentication(
                    jt808_protocol::Authentication {
                        authentication_code: code,
                        imei: terminal.imei.clone(),
                        software_version: terminal.software_version.clone()
                    }
                )),
                bindings: if terminal.authentication_code.is_none() {
                    BTreeMap::from([(
                        "/data/authenticationCode".into(),
                        "scenario.authenticationCode".into(),
                    )])
                } else {
                    BTreeMap::new()
                },
            },
        },
        Step {
            id: "authentication-response".into(),
            alias: String::new(),
            action: StepAction::Wait {
                request: "authenticate".into(),
                timeout: options.response_timeout.clone(),
            },
        },
        periodic(
            "heartbeats",
            options.heartbeat_interval.clone(),
            vec![
                Step {
                    id: "heartbeat".into(),
                    alias: String::new(),
                    action: StepAction::Send {
                        message: json!(MessageBody::Heartbeat),
                        bindings: BTreeMap::new(),
                    },
                },
                Step {
                    id: "heartbeat-response".into(),
                    alias: String::new(),
                    action: StepAction::Wait {
                        request: "heartbeat".into(),
                        timeout: options.response_timeout.clone(),
                    },
                },
            ],
        ),
        periodic(
            "locations",
            options.location_interval.clone(),
            vec![
                Step {
                    id: "generate-position".into(),
                    alias: String::new(),
                    action: StepAction::GenerateLocation {
                        variable: "scenario.position".into(),
                        config: position,
                    },
                },
                Step {
                    id: "position".into(),
                    alias: String::new(),
                    action: StepAction::Send {
                        message: json!(preview),
                        bindings: BTreeMap::from([("/data".into(), "scenario.position".into())]),
                    },
                },
                Step {
                    id: "position-response".into(),
                    alias: String::new(),
                    action: StepAction::Wait {
                        request: "position".into(),
                        timeout: options.response_timeout.clone(),
                    },
                },
            ],
        ),
    ]);
    Ok(Scenario {
        format_version: FormatVersion,
        name: name.into(),
        variables: BTreeMap::new(),
        steps,
    })
}
fn periodic(id: &str, interval: DurationValue, steps: Vec<Step>) -> Step {
    Step {
        id: id.into(),
        alias: String::new(),
        action: StepAction::Periodic {
            interval,
            steps,
            on_failure: FailureStrategy::RecordAndContinue,
            resume_after_reconnect: true,
        },
    }
}
fn invalid(message: impl Into<String>, path: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message).at(path)
}
