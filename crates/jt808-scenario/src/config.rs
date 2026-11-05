use crate::{DurationValue, GroupConfig, Profile, Transport};
use jt808_protocol::{ErrorCategory, Result, SimulatorError, read_document};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Default)]
pub struct ProfileOverrides {
    pub transport: Option<Transport>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub duration: Option<DurationValue>,
    pub ramp_up: Option<DurationValue>,
    pub scenario: Option<String>,
    /// Some replaces the complete group list, including group scenario references.
    pub groups: Option<Vec<GroupConfig>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "source", rename_all = "camelCase")]
pub enum ValueOrigin {
    Default,
    File { path: String },
    CommandLine,
}

#[derive(Debug, Clone)]
pub struct ResolvedScenario {
    pub group_index: usize,
    pub path: PathBuf,
    pub origin: ValueOrigin,
}

#[derive(Debug, Clone)]
pub struct EffectiveProfile {
    /// Portable input; host filesystem paths are kept separately below.
    pub profile: Profile,
    pub origins: BTreeMap<String, ValueOrigin>,
    pub scenarios: Vec<ResolvedScenario>,
}

pub fn load_profile(path: &Path, overrides: ProfileOverrides) -> Result<EffectiveProfile> {
    load_profile_with_deadline(path, overrides, crate::DeadlinePolicy::Finite)
}
pub fn load_profile_with_deadline(
    path: &Path,
    overrides: ProfileOverrides,
    policy: crate::DeadlinePolicy,
) -> Result<EffectiveProfile> {
    let cwd = std::env::current_dir().map_err(io_error)?;
    let absolute = cwd.join(path);
    let input = std::fs::read_to_string(&absolute)
        .map_err(|e| io_error(e).at(absolute.display().to_string()))?;
    resolve_profile_with_deadline(&input, &absolute, &cwd, overrides, policy)
}

/// Resolve local file/CLI inputs without opening any network endpoint.
/// Web resolves resource IDs in its own workspace, not through this file API.
pub fn resolve_profile(
    input: &str,
    file: &Path,
    cwd: &Path,
    overrides: ProfileOverrides,
) -> Result<EffectiveProfile> {
    resolve_profile_with_deadline(input, file, cwd, overrides, crate::DeadlinePolicy::Finite)
}
pub fn resolve_profile_with_deadline(
    input: &str,
    file: &Path,
    cwd: &Path,
    overrides: ProfileOverrides,
    policy: crate::DeadlinePolicy,
) -> Result<EffectiveProfile> {
    let mut profile: Profile = read_document(input)?;
    let original: Value = serde_json::from_str(input).map_err(config_error)?;
    let serialized = serde_json::to_value(&profile).map_err(config_error)?;
    let file = cwd.join(file);
    let from_file = ValueOrigin::File {
        path: file.display().to_string(),
    };
    let mut origins = BTreeMap::new();
    record_origins(&serialized, Some(&original), "", &from_file, &mut origins);
    macro_rules! replace {
        ($value:expr, $target:expr, $key:literal) => {
            if let Some(value) = $value {
                $target = value;
                origins.insert($key.to_owned(), ValueOrigin::CommandLine);
            }
        };
    }
    replace!(
        overrides.transport,
        profile.server.transport,
        "server.transport"
    );
    replace!(overrides.host, profile.server.host, "server.host");
    replace!(overrides.port, profile.server.port, "server.port");
    replace!(overrides.duration, profile.duration, "duration");
    replace!(overrides.ramp_up, profile.ramp_up, "rampUp");
    replace!(overrides.scenario, profile.scenario, "scenario");
    replace!(overrides.groups, profile.groups, "groups");
    validate_shape_with_deadline(&profile, policy)?;
    let file_base = file.parent().unwrap_or(cwd);
    let scenarios = profile
        .groups
        .iter()
        .enumerate()
        .map(|(index, group)| {
            let (reference, origin) = if let Some(reference) = &group.scenario {
                (
                    reference,
                    origins
                        .get("groups")
                        .expect("required groups provenance")
                        .clone(),
                )
            } else {
                (
                    &profile.scenario,
                    origins
                        .get("scenario")
                        .expect("required scenario provenance")
                        .clone(),
                )
            };
            let base = if matches!(origin, ValueOrigin::CommandLine) {
                cwd
            } else {
                file_base
            };
            ResolvedScenario {
                group_index: index,
                path: base.join(reference),
                origin,
            }
        })
        .collect();
    Ok(EffectiveProfile {
        profile,
        origins,
        scenarios,
    })
}

fn record_origins(
    value: &Value,
    original: Option<&Value>,
    prefix: &str,
    file: &ValueOrigin,
    output: &mut BTreeMap<String, ValueOrigin>,
) {
    if let Value::Object(fields) = value {
        for (key, child) in fields {
            let path = if prefix.is_empty() {
                key.clone()
            } else {
                format!("{prefix}.{key}")
            };
            record_origins(
                child,
                original.and_then(|o| o.get(key)),
                &path,
                file,
                output,
            );
        }
    } else {
        output.insert(
            prefix.to_owned(),
            if original.is_some() {
                file.clone()
            } else {
                ValueOrigin::Default
            },
        );
    }
}

pub(crate) fn validate_shape_with_deadline(
    profile: &Profile,
    policy: crate::DeadlinePolicy,
) -> Result<()> {
    let invalid = |path: &str, message: &str| {
        SimulatorError::new(ErrorCategory::Configuration, message).at(path)
    };
    if profile.server.host.trim().is_empty() {
        return Err(invalid("server.host", "server host must not be empty"));
    }
    if profile.server.port == 0 {
        return Err(invalid("server.port", "server port must be in 1..65535"));
    }
    profile.server.normalized()?;
    if profile.duration.as_duration().is_zero() {
        return Err(invalid("duration", "run duration must be positive"));
    }
    if policy == crate::DeadlinePolicy::Finite
        && !profile.ramp_up.as_duration().is_zero()
        && profile.ramp_up.as_duration() >= profile.duration.as_duration()
    {
        return Err(invalid(
            "rampUp",
            "ramp-up must be shorter than run duration",
        ));
    }
    if profile.scenario.is_empty() {
        return Err(invalid("scenario", "scenario reference must not be empty"));
    }
    if profile.groups.is_empty() {
        return Err(invalid("groups", "at least one group is required"));
    }
    for (index, group) in profile.groups.iter().enumerate() {
        group
            .server(&profile.server)
            .normalized()
            .map_err(|error| error.at(format!("groups[{index}].server")))?;
        if group.count == 0 {
            return Err(invalid(
                &format!("groups[{index}].count"),
                "terminal count must be positive",
            ));
        }
        if group.scenario.as_deref() == Some("") {
            return Err(invalid(
                &format!("groups[{index}].scenario"),
                "scenario reference must not be empty",
            ));
        }
    }
    if !(1..=1023).contains(&profile.limits.max_body_bytes_per_frame) {
        return Err(invalid(
            "limits.maxBodyBytesPerFrame",
            "frame body threshold must be in 1..1023",
        ));
    }
    if profile.limits.max_inflight_requests == 0 {
        return Err(invalid(
            "limits.maxInflightRequests",
            "request capacity must be positive",
        ));
    }
    Ok(())
}

fn config_error(error: serde_json::Error) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, error.to_string())
}
fn io_error(error: std::io::Error) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Io, error.to_string())
}
