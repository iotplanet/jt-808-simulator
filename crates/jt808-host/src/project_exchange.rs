use crate::{
    AuthenticatedUser, ProjectConfig, ProjectDetails, ProjectDocument, ProjectDocumentType,
    ProjectExecutionPolicy, ProjectService, ReconnectPolicy, RecoveryEntry, RunDurationPolicy,
    RunHealth,
    projects::{create_on, details, validate_metadata, validate_resource_name},
    storage::{identity, invalid, io_error, run_identity, timestamp},
};
use jt808_protocol::{FormatVersion, Result, read_document};
use jt808_scenario::{Profile, RunReport, Scenario};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectImportRequest {
    pub name: String,
    pub content: String,
    #[serde(default)]
    pub resources: BTreeMap<String, String>,
    /// Required only when importing a standalone scenario.
    pub profile: Option<Profile>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectImportResult {
    pub project: ProjectDetails,
    pub imported_run_id: Option<String>,
    pub warnings: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectExport {
    pub document: ProjectDocument,
    pub warnings: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileExport {
    pub profile: Profile,
    pub resources: BTreeMap<String, String>,
    pub cli_arguments: Vec<String>,
    pub warnings: Vec<String>,
}

impl ProjectService {
    pub async fn export_project(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
    ) -> Result<ProjectExport> {
        let project = self.get(user, project_id, None).await?;
        let mut config = project.revision.config;
        let mut warnings = Vec::new();
        sanitize(&mut config, &mut warnings)?;
        Ok(ProjectExport {
            document: ProjectDocument {
                format_version: FormatVersion,
                document_type: ProjectDocumentType::Project,
                name: project.summary.name,
                description: project.summary.description,
                config,
            },
            warnings,
        })
    }
    pub async fn export_profile(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
    ) -> Result<ProfileExport> {
        let exported = self.export_project(user, project_id).await?;
        let mut config = exported.document.config;
        config.profile = config.resolved_profile()?;
        let mut warnings = exported.warnings;
        let mut cli_arguments = vec![
            "load".into(),
            "--profile".into(),
            "jt808-profile.json".into(),
        ];
        match &config.execution.duration {
            RunDurationPolicy::Continuous {} => {
                cli_arguments.push("--continuous".into());
                warnings.push("Continuous execution requires the --continuous CLI argument; profile v1 alone remains finite.".into());
            }
            RunDurationPolicy::Finite { duration } => config.profile.duration = duration.clone(),
        }
        match config.execution.reconnect {
            ReconnectPolicy::Finite { attempts } => {
                config.profile.limits.reconnect_attempts = attempts;
                if matches!(config.execution.duration, RunDurationPolicy::Continuous {}) {
                    warnings.push("CLI --continuous uses continuous reconnect; this project's finite reconnect policy is not represented.".into());
                }
            }
            ReconnectPolicy::Continuous {} => {
                if matches!(config.execution.duration, RunDurationPolicy::Finite { .. }) {
                    warnings.push("Profile v1 cannot express continuous reconnect with a finite duration; the exported file uses its legacy finite reconnect limit.".into());
                }
            }
        }
        warnings.push("Automatic host restart, recovery entry, project failure policy, retention and account ownership are host settings and are not carried by profile v1.".into());
        Ok(ProfileExport {
            profile: config.profile,
            resources: config.resources,
            cli_arguments,
            warnings,
        })
    }
    pub async fn import_document(
        &self,
        user: &AuthenticatedUser,
        request: ProjectImportRequest,
    ) -> Result<ProjectImportResult> {
        if request.content.len() > 16 * 1024 * 1024 {
            return Err(invalid("import document exceeds 16 MiB", "content"));
        }
        let value: Value = read_document(&request.content)?;
        let mut report = None;
        let (name, description, mut config) = if value.get("documentType").is_some() {
            let document: ProjectDocument = read_document(&request.content)?;
            if !request.resources.is_empty() || request.profile.is_some() {
                return Err(invalid(
                    "project document already contains its complete resource manifest",
                    "resources",
                ));
            }
            (
                if request.name.trim().is_empty() {
                    document.name
                } else {
                    request.name
                },
                document.description,
                document.config,
            )
        } else if value.get("effectiveConfig").is_some() {
            let imported: RunReport = read_document(&request.content)?;
            let mut resources = request.resources;
            for (index, group) in imported.effective_config.groups.iter().enumerate() {
                let reference = group
                    .scenario
                    .as_ref()
                    .unwrap_or(&imported.effective_config.scenario);
                if reference.starts_with("builtin:") {
                    continue;
                }
                let named = group
                    .name
                    .as_ref()
                    .or_else(|| imported.group_plan.get(index).map(|g| &g.name));
                let scene = named
                    .and_then(|name| imported.scenarios.get(name))
                    .or_else(|| {
                        (imported.scenarios.len() == 1)
                            .then(|| imported.scenarios.values().next())
                            .flatten()
                    });
                if let Some(scene) = scene {
                    resources
                        .entry(reference.clone())
                        .or_insert(serde_json::to_string(scene).map_err(io_error)?);
                }
            }
            let config = from_profile(imported.effective_config.clone(), resources);
            report = Some(imported);
            (request.name, "Imported public run report".into(), config)
        } else if value.get("steps").is_some() {
            let scene: Scenario = read_document(&request.content)?;
            let mut profile = request.profile.ok_or_else(|| {
                invalid(
                    "select a target profile when importing a standalone scenario",
                    "profile",
                )
            })?;
            profile.scenario = "scenarios/imported.json".into();
            for group in &mut profile.groups {
                group.scenario = None;
            }
            let mut resources = request.resources;
            resources.insert(
                profile.scenario.clone(),
                serde_json::to_string(&scene).map_err(io_error)?,
            );
            (
                request.name,
                "Imported public scenario".into(),
                from_profile(profile, resources),
            )
        } else {
            (
                request.name,
                "Imported public profile".into(),
                from_profile(read_document(&request.content)?, request.resources),
            )
        };
        validate_metadata(&name, &description)?;
        let mut warnings = Vec::new();
        sanitize(&mut config, &mut warnings)?;
        self.prepare(&config)?;
        let project_id = identity();
        let run_id = report.as_ref().map(|_| run_identity()).transpose()?;
        let now = timestamp();
        let artifact = if let Some(mut report) = report {
            report.run_id = run_id.clone().expect("imported report ID");
            report.origins.clear();
            report.integrations.clear();
            report.environment.retain(|key, _| {
                matches!(
                    key.as_str(),
                    "os" | "architecture" | "simulatorVersion" | "purpose"
                )
            });
            report.environment.insert(
                "imported".into(),
                "Imported report; no local execution was performed".into(),
            );
            report.last_saved_at = Some(now.clone());
            let mut body = serde_json::to_value(report).map_err(io_error)?;
            redact_secrets(&mut body);
            let content = serde_json::to_vec(&body).map_err(io_error)?;
            let published = crate::report_artifacts::publish(
                self.database.root().to_owned(),
                run_id.clone().expect("imported report ID"),
                content,
                0,
            )
            .await?;
            Some((body, published.relative, published.size, published.checksum))
        } else {
            None
        };
        let user = user.clone();
        let imported_id = run_id.clone();
        let project=self.database.transaction(move |tx| {
            user.validate_on(tx)?;create_on(tx,user.id(),&project_id,&name,&description,&config,&now)?;
            if let Some((body,relative,size,checksum))=artifact {
                let id=imported_id.expect("imported run");
                tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES (?1,?2,?3,1,?4,'finished',?5,?6,?7,?8,?8,1)",params![id,user.id(),project_id,format!("import-{id}"),body["outcome"].as_str().ok_or_else(||invalid("report outcome is required","outcome"))?,json!(RunHealth::default()).to_string(),json!(config).to_string(),now]).map_err(io_error)?;
                tx.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum) VALUES (?1,?2,?3,?4,'report',?5,?6,?7,?8,?9)",params![format!("report-{id}"),user.id(),project_id,id,relative,body["startedAt"].as_str().unwrap_or(&now),body["endedAt"].as_str(),size,checksum]).map_err(io_error)?;
            }
            details(tx,user.id(),&project_id,None)
        }).await?;
        Ok(ProjectImportResult {
            project,
            imported_run_id: run_id,
            warnings,
        })
    }
}
fn from_profile(profile: Profile, resources: BTreeMap<String, String>) -> ProjectConfig {
    let duration = profile.duration.clone();
    let attempts = profile.limits.reconnect_attempts;
    ProjectConfig {
        profile,
        resources,
        resource_bindings: Vec::new(),
        server_defaults: None,
        execution: ProjectExecutionPolicy {
            duration: RunDurationPolicy::Finite { duration },
            reconnect: ReconnectPolicy::Finite { attempts },
            failure: crate::ProjectFailurePolicy::Continue,
            recovery: RecoveryEntry::Disabled {},
        },
        retention: Default::default(),
        reference: None,
    }
}
fn sanitize(config: &mut ProjectConfig, warnings: &mut Vec<String>) -> Result<()> {
    if !config.resource_bindings.is_empty() {
        if let Some(defaults) = &config.server_defaults {
            for binding in &config.resource_bindings {
                if let crate::ResourceTarget::GroupServer { index } = binding.target
                    && binding.inherited
                    && let Some(group) = config.profile.groups.get_mut(index as usize)
                {
                    let endpoint = group.server(&config.profile.server);
                    // Incoming provenance is untrusted: removing links must never
                    // discard a concrete target that differs from the defaults.
                    if defaults.port(endpoint.transport) == Some(endpoint.port)
                        && endpoint.host == defaults.host
                    {
                        group.server = Some(jt808_scenario::ServerOverrides {
                            transport: Some(endpoint.transport),
                            ..Default::default()
                        });
                    }
                }
            }
        }
        config.resource_bindings.clear();
        warnings.push("Shared-resource links were detached; complete resolved server settings and original scenario texts are included.".into());
    }
    if let Some(reference) = &mut config.reference
        && reference
            .base_url
            .as_ref()
            .is_some_and(|url| url.contains(['@', '?', '#']))
    {
        reference.enabled = false;
        reference.comparison.enabled = false;
        reference.base_url = None;
        warnings.push(
            "Reference URL with embedded credentials/query was removed; configure it locally."
                .into(),
        );
    }
    for (name, text) in &mut config.resources {
        validate_resource_name(name)?;
        let mut value: Value = read_document(text)?;
        if redact_secrets(&mut value) {
            *text = serde_json::to_string(&value).map_err(io_error)?;
            warnings.push(format!("Credential literals were removed from resource {name}; configure required values locally."));
        }
    }
    Ok(())
}
fn redact_secrets(value: &mut Value) -> bool {
    let mut changed = false;
    match value {
        Value::Object(object) => {
            for (key, value) in object {
                let normalized = key.to_ascii_lowercase().replace(['_', '-'], "");
                if !key.contains('/')
                    && matches!(
                        normalized.rsplit('.').next(),
                        Some(
                            "password"
                                | "token"
                                | "secret"
                                | "bearer"
                                | "apikey"
                                | "authenticationcode"
                        )
                    )
                    && value.as_str().is_some_and(|s| !s.is_empty())
                {
                    *value = Value::String(String::new());
                    changed = true;
                } else {
                    changed |= redact_secrets(value);
                }
            }
        }
        Value::Array(values) => {
            for value in values {
                changed |= redact_secrets(value);
            }
        }
        _ => {}
    }
    changed
}

#[cfg(test)]
#[path = "project_exchange_tests.rs"]
mod tests;
