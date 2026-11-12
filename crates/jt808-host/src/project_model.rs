//! Portable host contracts. Identity is supplied by the authenticated host,
//! never by a project document or a public control request.
use jt808_protocol::{FormatVersion, SimulatorError};
use jt808_scenario::{DurationValue, Profile, RunOutcome};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UserSummary {
    pub id: String,
    pub username: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionSummary {
    pub user: UserSummary,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase", deny_unknown_fields)]
pub enum RunDurationPolicy {
    Finite { duration: DurationValue },
    Continuous {},
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase", deny_unknown_fields)]
pub enum ReconnectPolicy {
    Finite { attempts: u32 },
    Continuous {},
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "source", rename_all = "camelCase", deny_unknown_fields)]
pub enum RecoveryEntry {
    Disabled {},
    Builtin {},
    Scenario { reference: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectFailurePolicy {
    Continue,
    StopProject,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectExecutionPolicy {
    pub duration: RunDurationPolicy,
    pub reconnect: ReconnectPolicy,
    pub failure: ProjectFailurePolicy,
    pub recovery: RecoveryEntry,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct RetentionPolicy {
    pub recent_seconds: u32,
    pub recent_bytes: u64,
    pub anomaly_before_seconds: u32,
    pub anomaly_after_seconds: u32,
    pub anomaly_bytes: u64,
    pub metric_bucket_seconds: u32,
    pub metric_retention_seconds: u32,
    pub history_runs: u32,
}
impl Default for RetentionPolicy {
    fn default() -> Self {
        Self {
            recent_seconds: 24 * 60 * 60,
            recent_bytes: 256 * 1024 * 1024,
            anomaly_before_seconds: 30,
            anomaly_after_seconds: 30,
            anomaly_bytes: 64 * 1024 * 1024,
            metric_bucket_seconds: 60,
            metric_retention_seconds: 30 * 24 * 60 * 60,
            history_runs: 1000,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectServerDefaults {
    pub host: String,
    pub tcp_port: Option<u16>,
    pub udp_port: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectConfig {
    pub profile: Profile,
    /// Transport-specific project defaults; absent in legacy profile-based projects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_defaults: Option<ProjectServerDefaults>,
    /// Relative resource names and original JSON text preserve exact numbers.
    pub resources: BTreeMap<String, String>,
    pub execution: ProjectExecutionPolicy,
    pub retention: RetentionPolicy,
    /// Compatibility input only. Never activated or written to new revisions.
    #[serde(default, rename = "reference", skip_serializing)]
    pub legacy_reference: Option<serde::de::IgnoredAny>,
    /// Provenance only. Runs use the concrete profile/resources without a library lookup.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub resource_bindings: Vec<crate::ResourceBinding>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RunLifecycle {
    Accepted,
    Running,
    Stopping,
    Finished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HealthState {
    Healthy,
    Degraded,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunHealth {
    pub state: HealthState,
    pub reasons: Vec<String>,
    pub last_sent_at: Option<String>,
    pub last_received_at: Option<String>,
    pub last_persisted_at: Option<String>,
    pub dropped_observations: u64,
}
impl Default for RunHealth {
    fn default() -> Self {
        Self {
            state: HealthState::Healthy,
            reasons: Vec::new(),
            last_sent_at: None,
            last_received_at: None,
            last_persisted_at: None,
            dropped_observations: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectRunSummary {
    pub id: String,
    pub project_id: String,
    pub revision: u32,
    pub request_id: String,
    pub lifecycle: RunLifecycle,
    pub outcome: Option<RunOutcome>,
    pub health: RunHealth,
    pub created_at: String,
    pub updated_at: String,
    pub deadline_at: Option<String>,
    pub resumed_from_run_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub description: String,
    pub revision: u32,
    pub auto_run_on_host_start: bool,
    pub created_at: String,
    pub updated_at: String,
    pub active_run: Option<ProjectRunSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectRevision {
    pub project_id: String,
    pub revision: u32,
    pub config: ProjectConfig,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectDetails {
    pub summary: ProjectSummary,
    pub revision: ProjectRevision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectIntentState {
    pub desired_state: String,
    pub accepted_run_id: Option<String>,
    pub control_generation: String,
    pub recovery_result: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunGroupMember {
    pub project_id: String,
    pub run_id: Option<String>,
    pub error: Option<SimulatorError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunGroupSummary {
    pub id: String,
    pub request_id: String,
    pub members: Vec<RunGroupMember>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectDocument {
    pub format_version: FormatVersion,
    pub document_type: ProjectDocumentType,
    pub name: String,
    pub description: String,
    pub config: ProjectConfig,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectDocumentType {
    Project,
}
