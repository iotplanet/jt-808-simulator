use crate::{
    AllocatedGroup, BuiltinScenarioOptions, EffectiveProfile, PlanLimits, Profile, RunPlan,
    Scenario, ServerAddress, Transport, ValueOrigin, builtin_scenario, prepare_scenario,
    terminal_variables,
};
use jt808_client::{TerminalConfig, TransportConfig, TransportProtocol};
use jt808_protocol::{
    ErrorCategory, FormatVersion, PhoneNumber, ProtocolVersion, Result, SimulatorError,
    read_document,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, net::SocketAddr};

#[derive(Debug, Clone)]
pub struct PreparedGroup {
    pub allocation: AllocatedGroup,
    pub scenario: Scenario,
}
#[derive(Debug, Clone)]
pub struct PreparedRun {
    pub effective: EffectiveProfile,
    pub plan: RunPlan,
    pub groups: Vec<PreparedGroup>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunPreview {
    pub format_version: FormatVersion,
    pub dry_run: bool,
    pub effective_config: Profile,
    pub origins: BTreeMap<String, ValueOrigin>,
    pub plan: RunPlan,
    pub network_opened: bool,
}
impl PreparedRun {
    pub fn preview(&self) -> RunPreview {
        RunPreview {
            format_version: FormatVersion,
            dry_run: true,
            effective_config: self.effective.profile.clone(),
            origins: self.effective.origins.clone(),
            plan: self.plan.clone(),
            network_opened: false,
        }
    }
}
/// Freeze every source and validate every terminal's scene before any endpoint can be opened.
pub fn prepare_run(
    effective: EffectiveProfile,
    limits: PlanLimits,
    builtin: &BuiltinScenarioOptions,
) -> Result<PreparedRun> {
    prepare_run_with_deadline(effective, limits, builtin, crate::DeadlinePolicy::Finite)
}
pub fn prepare_run_with_deadline(
    effective: EffectiveProfile,
    limits: PlanLimits,
    builtin: &BuiltinScenarioOptions,
    policy: crate::DeadlinePolicy,
) -> Result<PreparedRun> {
    prepare_run_resolved(effective, limits, builtin, None, policy)
}
/// Native GUI hosts resolve portable resource IDs before preflight. No filesystem
/// lookup is performed when an in-memory resource map is supplied.
pub fn prepare_run_with_resources(
    effective: EffectiveProfile,
    limits: PlanLimits,
    builtin: &BuiltinScenarioOptions,
    resources: &BTreeMap<String, Scenario>,
) -> Result<PreparedRun> {
    prepare_run_with_resources_and_deadline(
        effective,
        limits,
        builtin,
        resources,
        crate::DeadlinePolicy::Finite,
    )
}
pub fn prepare_run_with_resources_and_deadline(
    effective: EffectiveProfile,
    limits: PlanLimits,
    builtin: &BuiltinScenarioOptions,
    resources: &BTreeMap<String, Scenario>,
    policy: crate::DeadlinePolicy,
) -> Result<PreparedRun> {
    prepare_run_resolved(effective, limits, builtin, Some(resources), policy)
}
fn prepare_run_resolved(
    effective: EffectiveProfile,
    limits: PlanLimits,
    builtin: &BuiltinScenarioOptions,
    resources: Option<&BTreeMap<String, Scenario>>,
    policy: crate::DeadlinePolicy,
) -> Result<PreparedRun> {
    let plan = crate::plan_profile_with_deadline(&effective.profile, limits, policy)?;
    let profile = &effective.profile;
    let mut groups = Vec::new();
    for (index, allocation) in plan.groups.iter().enumerate() {
        let error_path = |error: SimulatorError| {
            let path = error.path.clone().unwrap_or_default();
            error.at(format!("groups[{index}].scenario.{path}"))
        };
        let server = allocation.server.as_ref().expect("fresh plan has a target");
        let address = SocketAddr::from(([127, 0, 0, 1], server.port));
        let first = terminal_config(
            profile,
            server,
            allocation.version,
            allocation.allocated.start.clone(),
            address,
        )?;
        let scenario = if let Some(name) = allocation.scenario.strip_prefix("builtin:") {
            builtin_scenario(name, &first, builtin).map_err(error_path)?
        } else if let Some(resources) = resources {
            resources
                .get(&allocation.scenario)
                .cloned()
                .ok_or_else(|| {
                    SimulatorError::new(
                        ErrorCategory::Configuration,
                        format!("missing scenario resource: {}", allocation.scenario),
                    )
                    .at(format!("groups[{index}].scenario"))
                })?
        } else {
            let resource = effective
                .scenarios
                .iter()
                .find(|resolved| resolved.group_index == index)
                .ok_or_else(|| {
                    SimulatorError::new(
                        ErrorCategory::Configuration,
                        "group has no resolved scenario resource",
                    )
                    .at(format!("groups[{index}].scenario"))
                })?;
            let metadata = std::fs::metadata(&resource.path).map_err(|error| {
                SimulatorError::new(ErrorCategory::Io, error.to_string())
                    .at(resource.path.display().to_string())
            })?;
            if metadata.len() > 16 * 1024 * 1024 {
                return Err(SimulatorError::new(
                    ErrorCategory::Capacity,
                    "scenario file exceeds 16 MiB",
                )
                .at(resource.path.display().to_string()));
            }
            read_document::<Scenario>(&std::fs::read_to_string(&resource.path).map_err(
                |error| {
                    SimulatorError::new(ErrorCategory::Io, error.to_string())
                        .at(resource.path.display().to_string())
                },
            )?)
            .map_err(error_path)?
        };
        for phone in allocation.phones() {
            let mut terminal =
                terminal_config(profile, server, allocation.version, phone, address)?;
            terminal.validate().map_err(error_path)?;
            prepare_scenario(
                &scenario,
                allocation.version,
                terminal_variables(&terminal, &profile.generation)?,
            )
            .map_err(error_path)?;
        }
        groups.push(PreparedGroup {
            allocation: allocation.clone(),
            scenario,
        });
    }
    Ok(PreparedRun {
        effective,
        plan,
        groups,
    })
}
pub fn terminal_config(
    profile: &Profile,
    server: &ServerAddress,
    version: ProtocolVersion,
    phone: PhoneNumber,
    address: SocketAddr,
) -> Result<TerminalConfig> {
    let limits = &profile.limits;
    let mut transport = TransportConfig::new(
        match server.transport {
            Transport::Tcp => TransportProtocol::Tcp,
            Transport::Udp => TransportProtocol::Udp,
        },
        address,
    );
    transport.connect_timeout = limits.connect_timeout.as_duration();
    transport.write_timeout = limits.connect_timeout.as_duration();
    transport.decode.max_wire_bytes = limits.max_wire_frame_bytes as usize;
    let mut terminal = TerminalConfig::new(version, phone, transport);
    let client = &mut terminal.limits;
    client.response_timeout = limits.response_timeout.as_duration();
    client.max_inflight_requests = limits.max_inflight_requests as usize;
    client.business_retries = limits.business_retries;
    client.reconnect_attempts = limits.reconnect_attempts;
    client.initial_backoff = limits.initial_backoff.as_duration();
    client.max_backoff = limits.max_backoff.as_duration();
    client.shutdown_grace = limits.shutdown_grace.as_duration();
    client.max_body_bytes_per_frame = limits.max_body_bytes_per_frame as usize;
    client.reassembly.max_message_bytes = limits.max_reassembled_bytes as usize;
    client.reassembly.max_groups = limits.max_reassembly_groups as usize;
    client.reassembly.timeout = limits.reassembly_timeout.as_duration();
    client.event_capacity = (limits.event_retention as usize).clamp(1, 1024);
    if limits.event_retention == 0 || limits.failure_retention == 0 {
        return Err(SimulatorError::new(
            ErrorCategory::Configuration,
            "event and failure retention must be positive",
        )
        .at("limits"));
    }
    Ok(terminal)
}
