use crate::{GenerationConfig, Scenario, Step, StepAction};
use jt808_client::{RawRequestIdentity, TerminalConfig, TerminalState};
use jt808_protocol::{
    ErrorCategory, MessageBody, ProtocolVersion, Result, SimulatorError, encode_body,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone)]
pub struct PreparedScenario {
    pub(crate) source: Scenario,
    pub(crate) version: ProtocolVersion,
    pub(crate) variables: BTreeMap<String, Value>,
}
impl PreparedScenario {
    pub fn source(&self) -> &Scenario {
        &self.source
    }
    pub fn version(&self) -> ProtocolVersion {
        self.version
    }
    pub fn variables(&self) -> &BTreeMap<String, Value> {
        &self.variables
    }
}

/// Built-ins remain strings for identifiers; positions/parameters keep protocol integers.
pub fn terminal_variables(
    config: &TerminalConfig,
    generation: &GenerationConfig,
) -> Result<BTreeMap<String, Value>> {
    let mut variables = BTreeMap::from([
        ("terminal.phoneNumber".into(), json!(config.phone_number)),
        ("terminal.version".into(), json!(config.version)),
        ("terminal.registration".into(), json!(config.registration)),
        ("terminal.imei".into(), json!(config.imei)),
        (
            "terminal.softwareVersion".into(),
            json!(config.software_version),
        ),
        (
            "terminal.position".into(),
            json!(config.initial_data.position),
        ),
        (
            "terminal.parameters".into(),
            json!(config.initial_data.parameters),
        ),
        (
            "terminal.properties".into(),
            json!(config.initial_data.properties),
        ),
        ("generation.timezone".into(), json!(generation.timezone)),
    ]);
    if let Some(time) = &generation.fixed_time {
        variables.insert("generation.fixedTime".into(), json!(time));
    }
    if let Some(seed) = &generation.seed {
        variables.insert("generation.seed".into(), json!(seed));
    }
    Ok(variables)
}

pub fn prepare_scenario(
    source: &Scenario,
    version: ProtocolVersion,
    inputs: BTreeMap<String, Value>,
) -> Result<PreparedScenario> {
    if source.name.trim().is_empty() {
        return Err(configuration("scenario name is empty", "name"));
    }
    let mut variables = source.variables.clone();
    for name in variables.keys() {
        variable_name(name, "variables")?;
        if reserved(name) {
            return Err(configuration(
                "scenario cannot replace a built-in variable",
                format!("variables.{name}"),
            ));
        }
    }
    variables.extend(inputs);
    let mut scope = Scope {
        variables: variables
            .iter()
            .map(|(name, value)| (name.clone(), Some(value.clone())))
            .collect(),
        requests: BTreeMap::new(),
    };
    let mut ids = BTreeSet::new();
    let mut count = 0;
    check_steps(
        &source.steps,
        version,
        &mut scope,
        &mut ids,
        "steps",
        0,
        &mut count,
    )?;
    Ok(PreparedScenario {
        source: source.clone(),
        version,
        variables,
    })
}

#[derive(Clone)]
struct Scope {
    variables: BTreeMap<String, Option<Value>>,
    requests: BTreeMap<String, bool>,
}

fn check_steps(
    steps: &[Step],
    version: ProtocolVersion,
    scope: &mut Scope,
    ids: &mut BTreeSet<String>,
    path: &str,
    depth: usize,
    count: &mut usize,
) -> Result<()> {
    if depth > 16 {
        return Err(configuration("scenario nesting exceeds 16", path));
    }
    for (index, step) in steps.iter().enumerate() {
        *count += 1;
        if *count > 10_000 {
            return Err(configuration("scenario exceeds 10000 declared steps", path));
        }
        let path = format!("{path}[{index}]");
        variable_name(&step.id, &format!("{path}.id"))?;
        if !ids.insert(step.id.clone()) {
            return Err(configuration(
                "step IDs must be unique throughout the document",
                format!("{path}.id"),
            ));
        }
        match &step.action {
            StepAction::GenerateLocation { variable, config } => {
                variable_name(variable, &format!("{path}.variable"))?;
                if reserved(variable) {
                    return Err(configuration(
                        "cannot overwrite built-in variables",
                        format!("{path}.variable"),
                    ));
                }
                let known = scope
                    .variables
                    .iter()
                    .filter_map(|(key, value)| {
                        value.as_ref().map(|value| (key.clone(), value.clone()))
                    })
                    .collect();
                let generation = crate::generation::generation_variables(&known)?;
                let phone = known
                    .get("terminal.phoneNumber")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let preview =
                    crate::PositionGenerator::new(config.clone(), version, &generation, phone)
                        .and_then(|mut generator| generator.next_message())
                        .map_err(|error| {
                            let field = error.path.clone().unwrap_or_default();
                            error.at(format!("{path}.config.{field}"))
                        })?;
                scope.variables.insert(
                    variable.clone(),
                    Some(
                        serde_json::to_value(preview).expect("message serialization")["data"]
                            .clone(),
                    ),
                );
            }
            StepAction::Connect | StepAction::Disconnect | StepAction::Delay { .. } => {}
            StepAction::Send { message, bindings } => {
                let mut candidate = message.clone();
                // Require a complete literal shape, then validate version-dependent values after known bindings.
                serde_json::from_value::<MessageBody>(candidate.clone())
                    .map_err(|error| configuration(error.to_string(), format!("{path}.message")))?;
                let mut pointers = Vec::new();
                for (pointer, name) in bindings {
                    pointer_syntax(pointer, &format!("{path}.bindings"))?;
                    if !pointer.starts_with("/data/") && pointer != "/data" {
                        return Err(configuration(
                            "message bindings must target data, not the type discriminator",
                            format!("{path}.bindings.{pointer}"),
                        ));
                    }
                    if pointers.iter().any(|previous: &String| {
                        pointer.starts_with(&format!("{previous}/"))
                            || previous.starts_with(&format!("{pointer}/"))
                    }) {
                        return Err(configuration(
                            "binding target paths must not overlap",
                            format!("{path}.bindings"),
                        ));
                    }
                    pointers.push(pointer.clone());
                    let value = scope.variables.get(name).ok_or_else(|| {
                        configuration(
                            format!("undefined variable {name}"),
                            format!("{path}.bindings.{pointer}"),
                        )
                    })?;
                    let target = candidate.pointer_mut(pointer).ok_or_else(|| {
                        configuration(
                            "binding target does not exist in message template",
                            format!("{path}.bindings.{pointer}"),
                        )
                    })?;
                    if let Some(value) = value {
                        *target = value.clone();
                    }
                }
                decode_message(&candidate, version, &format!("{path}.message"))?;
                scope.requests.insert(step.id.clone(), true);
            }
            StepAction::RawSend { hex, response } => {
                scope.requests.insert(
                    step.id.clone(),
                    raw_identity(hex, version, *response).is_some(),
                );
            }
            StepAction::Wait { request, timeout } => {
                request_exists(scope, request, &path)?;
                positive(timeout.as_duration(), &format!("{path}.timeout"))?;
            }
            StepAction::WaitState { state, timeout } => {
                parse_state(state).map_err(|error| error.at(format!("{path}.state")))?;
                positive(timeout.as_duration(), &format!("{path}.timeout"))?;
            }
            StepAction::Extract {
                request,
                path: field,
                variable,
            } => {
                request_exists(scope, request, &path)?;
                pointer_syntax(field, &format!("{path}.path"))?;
                variable_name(variable, &format!("{path}.variable"))?;
                if reserved(variable) {
                    return Err(configuration(
                        "cannot overwrite built-in variables",
                        format!("{path}.variable"),
                    ));
                }
                scope.variables.insert(variable.clone(), None);
            }
            StepAction::Assert {
                request,
                path: field,
                ..
            } => {
                request_exists(scope, request, &path)?;
                pointer_syntax(field, &format!("{path}.path"))?;
            }
            StepAction::Loop { steps, .. } => {
                let mut child = scope.clone();
                check_steps(
                    steps,
                    version,
                    &mut child,
                    ids,
                    &format!("{path}.steps"),
                    depth + 1,
                    count,
                )?;
            }
            StepAction::Periodic {
                interval, steps, ..
            } => {
                positive(interval.as_duration(), &format!("{path}.interval"))?;
                let mut child = scope.clone();
                check_steps(
                    steps,
                    version,
                    &mut child,
                    ids,
                    &format!("{path}.steps"),
                    depth + 1,
                    count,
                )?;
            }
        }
    }
    Ok(())
}
pub fn resolve_message(
    message: &Value,
    bindings: &BTreeMap<String, String>,
    variables: &BTreeMap<String, Value>,
    version: ProtocolVersion,
    path: &str,
) -> Result<MessageBody> {
    let mut message = message.clone();
    for (pointer, name) in bindings {
        let value = variables.get(name).ok_or_else(|| {
            configuration(
                format!("undefined variable {name}"),
                format!("{path}.bindings.{pointer}"),
            )
        })?;
        let target = message.pointer_mut(pointer).ok_or_else(|| {
            configuration(
                "binding target does not exist",
                format!("{path}.bindings.{pointer}"),
            )
        })?;
        *target = value.clone();
    }
    decode_message(&message, version, &format!("{path}.message"))
}
fn decode_message(message: &Value, version: ProtocolVersion, path: &str) -> Result<MessageBody> {
    let body: MessageBody = serde_json::from_value(message.clone())
        .map_err(|error| configuration(error.to_string(), path))?;
    encode_body(version, &body).map_err(|error| {
        let suffix = error
            .path
            .as_deref()
            .unwrap_or("body")
            .strip_prefix("body")
            .unwrap_or("");
        error.clone().at(format!("{path}.data{suffix}"))
    })?;
    Ok(body)
}
pub(crate) fn parse_state(state: &str) -> Result<TerminalState> {
    match state {
        "prepared" => Ok(TerminalState::Prepared),
        "connecting" => Ok(TerminalState::Connecting),
        "endpointReady" => Ok(TerminalState::EndpointReady),
        "registering" => Ok(TerminalState::Registering),
        "registered" => Ok(TerminalState::Registered),
        "authenticating" => Ok(TerminalState::Authenticating),
        "online" => Ok(TerminalState::Online),
        "waitingReconnect" => Ok(TerminalState::WaitingReconnect),
        "stopped" => Ok(TerminalState::Stopped),
        "failed" => Ok(TerminalState::Failed),
        _ => Err(configuration("unknown terminal state", "state")),
    }
}
fn pointer_syntax(pointer: &str, path: &str) -> Result<()> {
    if !pointer.is_empty() && !pointer.starts_with('/') {
        return Err(configuration(
            "field paths must be RFC 6901 JSON pointers, e.g. /body/data/result",
            path,
        ));
    }
    let mut bytes = pointer.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'~' && !matches!(bytes.next(), Some(b'0' | b'1')) {
            return Err(configuration("invalid JSON pointer escape", path));
        }
    }
    Ok(())
}
fn variable_name(name: &str, path: &str) -> Result<()> {
    if name.is_empty()
        || name.len() > 128
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err(configuration(
            "ID/variable names require 1..128 ASCII letters, digits, '.', '_' or '-'",
            path,
        ));
    }
    Ok(())
}
fn reserved(name: &str) -> bool {
    name.starts_with("terminal.") || name.starts_with("generation.")
}
fn request_exists(scope: &Scope, request: &str, path: &str) -> Result<()> {
    if !scope.requests.contains_key(request) {
        return Err(configuration(
            format!("request {request} is not a preceding send in this scope"),
            format!("{path}.request"),
        ));
    }
    if scope.requests.get(request) == Some(&false) {
        return Err(configuration(
            "raw request has no inferable identity; supply response.messageId and response.serialNumber",
            format!("{path}.request"),
        ));
    }
    Ok(())
}
pub(crate) fn raw_identity(
    hex: &jt808_protocol::HexBytes,
    version: ProtocolVersion,
    explicit: Option<RawRequestIdentity>,
) -> Option<RawRequestIdentity> {
    explicit.or_else(|| {
        let frame = jt808_protocol::decode_frame(
            hex.as_bytes(),
            jt808_protocol::DecodeOptions {
                version: Some(version),
                max_wire_bytes: hex.as_bytes().len(),
                trace: false,
            },
        )
        .ok()?;
        frame
            .header
            .header
            .packet
            .is_none()
            .then_some(RawRequestIdentity {
                message_id: frame.header.header.message_id,
                serial_number: frame.header.header.serial_number,
            })
    })
}
fn positive(duration: std::time::Duration, path: &str) -> Result<()> {
    if duration.is_zero() {
        return Err(configuration("duration must be positive", path));
    }
    Ok(())
}
fn configuration(message: impl Into<String>, path: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message).at(path)
}
