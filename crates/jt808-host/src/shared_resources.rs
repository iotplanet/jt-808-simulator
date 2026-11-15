use crate::{
    AuthenticatedUser, ProjectConfig, ProjectDetails, ProjectSelection, ProjectServerDefaults,
    ProjectService,
    projects::{details, not_found, validate_metadata, validate_resource_name},
    storage::{identity, invalid, io_error, timestamp},
};
use jt808_client::{TerminalConfig, TransportConfig, TransportProtocol};
use jt808_protocol::{
    ErrorCategory, PhoneNumber, ProtocolVersion, Result, SimulatorError, read_document,
};
use jt808_scenario::{
    GenerationConfig, Scenario, ServerAddress, ServerOverrides, Transport, prepare_scenario,
    terminal_variables,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SharedResourceKind {
    Server,
    Scenario,
}
impl SharedResourceKind {
    fn key(self) -> &'static str {
        match self {
            Self::Server => "server",
            Self::Scenario => "scenario",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SharedResourceData {
    Server {
        host: String,
        tcp_port: Option<u16>,
        udp_port: Option<u16>,
    },
    Scenario {
        content: String,
    },
}
impl SharedResourceData {
    fn defaults(&self) -> Result<ProjectServerDefaults> {
        let Self::Server {
            host,
            tcp_port,
            udp_port,
        } = self
        else {
            return Err(invalid("resource is not a server preset", "resourceId"));
        };
        Ok(ProjectServerDefaults {
            host: host.clone(),
            tcp_port: *tcp_port,
            udp_port: *udp_port,
        })
    }
    pub fn kind(&self) -> SharedResourceKind {
        match self {
            Self::Server { .. } => SharedResourceKind::Server,
            Self::Scenario { .. } => SharedResourceKind::Scenario,
        }
    }
    fn endpoint(&self, transport: Transport) -> Result<ServerAddress> {
        let Self::Server {
            host,
            tcp_port,
            udp_port,
        } = self
        else {
            return Err(invalid("resource is not a server preset", "resourceId"));
        };
        let port = match transport {
            Transport::Tcp => tcp_port,
            Transport::Udp => udp_port,
        }
        .ok_or_else(|| {
            invalid(
                "server preset has no port for this transport",
                "server.transport",
            )
        })?;
        ServerAddress {
            host: host.clone(),
            transport,
            port,
        }
        .normalized()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ResourceTarget {
    CommonServer,
    GroupServer { index: u32 },
    Scenario { path: String },
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceBinding {
    pub target: ResourceTarget,
    pub resource_id: String,
    pub revision: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub inherited: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceServer {
    pub host: String,
    pub tcp_port: Option<u16>,
    pub udp_port: Option<u16>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceSummary {
    pub id: String,
    pub kind: SharedResourceKind,
    pub name: String,
    pub description: String,
    pub revision: u32,
    pub latest_revision: u32,
    pub deleted: bool,
    pub created_at: String,
    pub updated_at: String,
    pub compatible_versions: Vec<ProtocolVersion>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server: Option<SharedResourceServer>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceDetails {
    #[serde(flatten)]
    pub summary: SharedResourceSummary,
    pub data: SharedResourceData,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourcePage {
    pub entries: Vec<SharedResourceSummary>,
    pub total: u64,
    pub offset: u32,
    pub limit: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceUsage {
    pub project_id: String,
    pub project_name: String,
    pub project_revision: u32,
    pub active_run: bool,
    pub bindings: Vec<ResourceBinding>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceUsagePage {
    pub entries: Vec<SharedResourceUsage>,
    pub total: u64,
    pub offset: u32,
    pub limit: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceChange {
    pub target: ResourceTarget,
    pub before: Value,
    pub after: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceProjectChange {
    pub project_id: String,
    pub name: String,
    pub expected_revision: u32,
    pub active_run: bool,
    pub changes: Vec<ResourceChange>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedResourceUpdatePreview {
    pub resource: SharedResourceDetails,
    pub projects: Vec<SharedResourceProjectChange>,
}

fn validate_data(data: SharedResourceData) -> Result<(SharedResourceData, Vec<ProtocolVersion>)> {
    match &data {
        SharedResourceData::Server {
            host,
            tcp_port,
            udp_port,
        } => {
            if tcp_port.is_none() && udp_port.is_none() {
                return Err(invalid("at least one TCP or UDP port is required", "data"));
            }
            let mut normalized = host.clone();
            for (transport, port) in [(Transport::Tcp, tcp_port), (Transport::Udp, udp_port)] {
                if let Some(port) = port {
                    normalized = ServerAddress {
                        host: host.clone(),
                        transport,
                        port: *port,
                    }
                    .normalized()?
                    .host;
                }
            }
            Ok((
                SharedResourceData::Server {
                    host: normalized,
                    tcp_port: *tcp_port,
                    udp_port: *udp_port,
                },
                Vec::new(),
            ))
        }
        SharedResourceData::Scenario { content } => {
            if content.len() > 4 * 1024 * 1024 {
                return Err(invalid("library scenario exceeds 4 MiB", "data.content"));
            }
            let scene: Scenario = read_document(content)?;
            let mut versions = Vec::new();
            let mut last_error = None;
            for version in [
                ProtocolVersion::V2011,
                ProtocolVersion::V2013,
                ProtocolVersion::V2019,
            ] {
                let config = TerminalConfig::new(
                    version,
                    PhoneNumber::new(if version == ProtocolVersion::V2019 {
                        "00000000013800000001"
                    } else {
                        "013800000001"
                    })?,
                    TransportConfig::new(
                        TransportProtocol::Tcp,
                        "127.0.0.1:9".parse().expect("literal address"),
                    ),
                );
                match prepare_scenario(
                    &scene,
                    version,
                    terminal_variables(&config, &GenerationConfig::default())?,
                ) {
                    Ok(_) => versions.push(version),
                    Err(e) => last_error = Some(e),
                }
            }
            if versions.is_empty() {
                return Err(last_error.expect("preflight errors"));
            }
            Ok((data, versions))
        }
    }
}

impl ProjectService {
    pub async fn shared_resource_create(
        &self,
        user: &AuthenticatedUser,
        name: String,
        description: String,
        data: SharedResourceData,
    ) -> Result<SharedResourceDetails> {
        validate_metadata(&name, &description)?;
        let (data, versions) = validate_data(data)?;
        let user = user.clone();
        let id = identity();
        self.database
            .transaction(move |tx| {
                user.validate_on(tx)?;
                let now = timestamp();
                tx.execute(
                    "INSERT INTO shared_resources VALUES (?1,?2,?3,1,0,?4,?4)",
                    params![id, user.id(), data.kind().key(), now],
                )
                .map_err(io_error)?;
                insert_revision(
                    tx,
                    user.id(),
                    &id,
                    1,
                    &name,
                    &description,
                    &data,
                    &versions,
                    &now,
                )?;
                resource_on(tx, user.id(), &id, None)
            })
            .await
    }
    pub async fn shared_resource_save(
        &self,
        user: &AuthenticatedUser,
        id: String,
        expected_revision: u32,
        name: String,
        description: String,
        data: SharedResourceData,
    ) -> Result<SharedResourceDetails> {
        validate_metadata(&name, &description)?;
        let (data, versions) = validate_data(data)?;
        let user = user.clone();
        self.database.transaction(move|tx|{user.validate_on(tx)?;let current=resource_on(tx,user.id(),&id,None)?;
            if current.summary.deleted{return Err(not_found());}if current.summary.revision!=expected_revision{return Err(conflict("resource changed; reload before saving"));}
            if current.summary.kind!=data.kind(){return Err(invalid("resource kind cannot change","data.kind"));}
            let revision=expected_revision.checked_add(1).ok_or_else(||conflict("resource revision exhausted"))?;let now=timestamp();
            insert_revision(tx,user.id(),&id,revision,&name,&description,&data,&versions,&now)?;
            tx.execute("UPDATE shared_resources SET current_revision=?3,updated_at=?4 WHERE user_id=?1 AND id=?2",params![user.id(),id,revision,now]).map_err(io_error)?;
            resource_on(tx,user.id(),&id,None)
        }).await
    }
    pub async fn shared_resource_get(
        &self,
        user: &AuthenticatedUser,
        id: String,
        revision: Option<u32>,
    ) -> Result<SharedResourceDetails> {
        let user = user.clone();
        self.database
            .call(move |c| {
                user.validate_on(c)?;
                resource_on(c, user.id(), &id, revision)
            })
            .await
    }
    pub async fn shared_resource_list(
        &self,
        user: &AuthenticatedUser,
        kind: Option<SharedResourceKind>,
        offset: u32,
        limit: u32,
    ) -> Result<SharedResourcePage> {
        page_limit(limit)?;
        let user = user.clone();
        self.database.call(move|c|{user.validate_on(c)?;
            let kind=kind.map(SharedResourceKind::key);
            let total:u64=c.query_row("SELECT count(*) FROM shared_resources WHERE user_id=?1 AND deleted=0 AND (?2 IS NULL OR kind=?2)",params![user.id(),kind],|r|r.get(0)).map_err(io_error)?;
            let offset=page_offset(offset,limit,total);
            let mut statement=c.prepare("SELECT s.id,s.kind,r.name,r.description,s.current_revision,s.deleted,s.created_at,s.updated_at,r.editions_json,CASE WHEN s.kind='server' THEN r.data_json END FROM shared_resources s JOIN shared_resource_revisions r ON r.user_id=s.user_id AND r.resource_id=s.id AND r.revision=s.current_revision WHERE s.user_id=?1 AND s.deleted=0 AND (?2 IS NULL OR s.kind=?2) ORDER BY s.updated_at DESC,s.id LIMIT ?3 OFFSET ?4").map_err(io_error)?;
            let entries=statement.query_map(params![user.id(),kind,limit,offset],summary_row).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
            Ok(SharedResourcePage{entries,total,offset,limit})
        }).await
    }
    pub async fn shared_resource_delete(
        &self,
        user: &AuthenticatedUser,
        id: String,
        expected_revision: u32,
    ) -> Result<()> {
        let user = user.clone();
        self.database.transaction(move|tx|{user.validate_on(tx)?;let current=resource_on(tx,user.id(),&id,None)?;
        if current.summary.revision!=expected_revision{return Err(conflict("resource changed; reload before deleting"));}
        tx.execute("UPDATE shared_resources SET deleted=1,updated_at=?3 WHERE user_id=?1 AND id=?2",params![user.id(),id,timestamp()]).map_err(io_error)?;Ok(())
    }).await
    }
    pub async fn shared_resource_usage(
        &self,
        user: &AuthenticatedUser,
        id: String,
        offset: u32,
        limit: u32,
    ) -> Result<SharedResourceUsagePage> {
        page_limit(limit)?;
        let user = user.clone();
        self.database.call(move|c|{user.validate_on(c)?;resource_on(c,user.id(),&id,None)?;
        let filter="FROM projects p JOIN project_revisions v ON v.user_id=p.user_id AND v.project_id=p.id AND v.revision=p.current_revision WHERE p.user_id=?1 AND EXISTS(SELECT 1 FROM json_each(v.config_json,'$.resourceBindings') b WHERE json_extract(b.value,'$.resourceId')=?2)";
        let total:u64=c.query_row(&format!("SELECT count(*) {filter}"),params![user.id(),id],|r|r.get(0)).map_err(io_error)?;
        let offset=page_offset(offset,limit,total);
        let mut s=c.prepare(&format!("SELECT p.id,p.name,p.current_revision,v.config_json,EXISTS(SELECT 1 FROM runs WHERE user_id=p.user_id AND project_id=p.id AND endpoints_released=0) {filter} ORDER BY p.updated_at DESC,p.id LIMIT ?3 OFFSET ?4")).map_err(io_error)?;
        let rows=s.query_map(params![user.id(),id,limit,offset],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,u32>(2)?,r.get::<_,String>(3)?,r.get::<_,bool>(4)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        let entries=rows.into_iter().map(|(project_id,project_name,project_revision,text,active_run)|{let config:ProjectConfig=serde_json::from_str(&text).map_err(io_error)?;Ok(SharedResourceUsage{project_id,project_name,project_revision,active_run,bindings:config.resource_bindings.into_iter().filter(|b|b.resource_id==id).collect()})}).collect::<Result<Vec<_>>>()?;
        Ok(SharedResourceUsagePage{entries,total,offset,limit})
    }).await
    }
    pub async fn shared_resource_apply(
        &self,
        user: &AuthenticatedUser,
        id: String,
        revision: u32,
        target: ResourceTarget,
        inherited: bool,
        mut config: ProjectConfig,
    ) -> Result<ProjectConfig> {
        let resource = self.shared_resource_get(user, id, Some(revision)).await?;
        if resource.summary.deleted {
            return Err(not_found());
        }
        apply_resource(&mut config, &resource, &target, inherited)?;
        Ok(config)
    }
    pub async fn shared_resource_updates(
        &self,
        user: &AuthenticatedUser,
        id: String,
        revision: u32,
        projects: Vec<ProjectSelection>,
        apply: bool,
    ) -> Result<(SharedResourceUpdatePreview, Vec<ProjectDetails>)> {
        if projects.is_empty() || projects.len() > 50 {
            return Err(invalid("select 1..50 projects", "projects"));
        }
        let mut ids = BTreeSet::new();
        if projects.iter().any(|p| !ids.insert(p.project_id.clone())) {
            return Err(invalid("project selections must be unique", "projects"));
        }
        let user = user.clone();
        let service = self.clone();
        self.database.transaction(move|tx|{user.validate_on(tx)?;
            let resource=resource_on(tx,user.id(),&id,Some(revision))?;if resource.summary.deleted{return Err(not_found());}
            let mut changes=Vec::new();let mut prepared=Vec::new();let mut budget=0usize;
            for selection in projects {
                let project=details(tx,user.id(),&selection.project_id,None)?;
                if project.revision.revision!=selection.revision{return Err(conflict("project changed since update preview; reload and preview again"));}
                let mut config=project.revision.config.clone();
                let bindings:Vec<_>=config.resource_bindings.iter().filter(|b|b.resource_id==id).cloned().collect();
                if bindings.is_empty(){return Err(invalid("project no longer references this resource","projects"));}
                let mut target_changes=Vec::new();
                // Common server first, so inherited group bindings stay coherent.
                let mut bindings=bindings;bindings.sort_by_key(|b|b.target.clone());
                for binding in bindings {let before=target_value(&project.revision.config,&binding.target)?;apply_resource(&mut config,&resource,&binding.target,binding.inherited)?;let after=target_value(&config,&binding.target)?;target_changes.push(ResourceChange{target:binding.target,before,after});}
                service.prepare(&config)?;validate_bindings(tx,user.id(),&config)?;
                if project.summary.auto_run_on_host_start{service.recovery_config(&config)?;}
                budget+=serde_json::to_vec(&config).map_err(io_error)?.len();if budget>32*1024*1024{return Err(invalid("combined update snapshots exceed 32 MiB","projects"));}
                changes.push(SharedResourceProjectChange{project_id:selection.project_id.clone(),name:project.summary.name,expected_revision:selection.revision,active_run:project.summary.active_run.is_some(),changes:target_changes});
                prepared.push((selection,config));
            }
            let mut updated=Vec::new();if apply{let now=timestamp();for(selection,config)in prepared{let next=selection.revision.checked_add(1).ok_or_else(||conflict("project revision exhausted"))?;
                tx.execute("INSERT INTO project_revisions VALUES (?1,?2,?3,?4,?5)",params![user.id(),selection.project_id,next,serde_json::to_string(&config).map_err(io_error)?,now]).map_err(io_error)?;
                tx.execute("UPDATE projects SET current_revision=?3,updated_at=?4 WHERE user_id=?1 AND id=?2",params![user.id(),selection.project_id,next,now]).map_err(io_error)?;
                updated.push(details(tx,user.id(),&selection.project_id,None)?);
            }}
            Ok((SharedResourceUpdatePreview{resource,projects:changes},updated))
        }).await
    }
}

fn conflict(message: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Conflict, message).with_code("resource.conflict")
}
fn page_limit(limit: u32) -> Result<()> {
    if !(1..=100).contains(&limit) {
        Err(invalid("page limit must be 1..100", "limit"))
    } else {
        Ok(())
    }
}
fn page_offset(offset: u32, limit: u32, total: u64) -> u32 {
    if total == 0 {
        0
    } else {
        u64::from(offset).min(((total - 1) / u64::from(limit)) * u64::from(limit)) as u32
    }
}
fn summary_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<SharedResourceSummary> {
    let revision = r.get(4)?;
    Ok(SharedResourceSummary {
        id: r.get(0)?,
        kind: if r.get::<_, String>(1)? == "server" {
            SharedResourceKind::Server
        } else {
            SharedResourceKind::Scenario
        },
        name: r.get(2)?,
        description: r.get(3)?,
        revision,
        latest_revision: revision,
        deleted: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
        compatible_versions: serde_json::from_str(&r.get::<_, String>(8)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                8,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        server: r
            .get::<_, Option<String>>(9)?
            .map(|text| {
                serde_json::from_str(&text).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        9,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })
            })
            .transpose()?,
    })
}
fn insert_revision(
    c: &Connection,
    owner: &str,
    id: &str,
    revision: u32,
    name: &str,
    description: &str,
    data: &SharedResourceData,
    versions: &[ProtocolVersion],
    now: &str,
) -> Result<()> {
    c.execute(
        "INSERT INTO shared_resource_revisions VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![
            owner,
            id,
            revision,
            name,
            description,
            serde_json::to_string(data).map_err(io_error)?,
            serde_json::to_string(versions).map_err(io_error)?,
            now
        ],
    )
    .map_err(io_error)?;
    Ok(())
}
pub(crate) fn resource_on(
    c: &Connection,
    owner: &str,
    id: &str,
    revision: Option<u32>,
) -> Result<SharedResourceDetails> {
    let mut summary=c.query_row("SELECT s.id,s.kind,r.name,r.description,s.current_revision,s.deleted,s.created_at,s.updated_at,r.editions_json,CASE WHEN s.kind='server' THEN r.data_json END FROM shared_resources s JOIN shared_resource_revisions r ON r.user_id=s.user_id AND r.resource_id=s.id AND r.revision=s.current_revision WHERE s.user_id=?1 AND s.id=?2",params![owner,id],summary_row).optional().map_err(io_error)?.ok_or_else(not_found)?;
    let revision = revision.unwrap_or(summary.revision);
    let(name,description,data,versions):(String,String,String,String)=c.query_row("SELECT name,description,data_json,editions_json FROM shared_resource_revisions WHERE user_id=?1 AND resource_id=?2 AND revision=?3",params![owner,id,revision],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(io_error)?.ok_or_else(not_found)?;
    summary.name = name;
    summary.description = description;
    summary.revision = revision;
    summary.compatible_versions = serde_json::from_str(&versions).map_err(io_error)?;
    let data: SharedResourceData = serde_json::from_str(&data).map_err(io_error)?;
    summary.server = match &data {
        SharedResourceData::Server {
            host,
            tcp_port,
            udp_port,
        } => Some(SharedResourceServer {
            host: host.clone(),
            tcp_port: *tcp_port,
            udp_port: *udp_port,
        }),
        SharedResourceData::Scenario { .. } => None,
    };
    Ok(SharedResourceDetails { summary, data })
}
fn bind(
    config: &mut ProjectConfig,
    resource: &SharedResourceDetails,
    target: ResourceTarget,
    inherited: bool,
) {
    config.resource_bindings.retain(|b| b.target != target);
    config.resource_bindings.push(ResourceBinding {
        target,
        resource_id: resource.summary.id.clone(),
        revision: resource.summary.revision,
        name: resource.summary.name.clone(),
        inherited,
    });
}
pub fn apply_resource(
    config: &mut ProjectConfig,
    resource: &SharedResourceDetails,
    target: &ResourceTarget,
    inherited: bool,
) -> Result<()> {
    match target {
        ResourceTarget::CommonServer => {
            let defaults = resource.data.defaults()?;
            let previous_transport = config.profile.server.transport;
            let endpoint = defaults.primary(previous_transport)?;
            let previous_common = config
                .resource_bindings
                .iter()
                .any(|b| b.target == ResourceTarget::CommonServer);
            for index in 0..config.profile.groups.len() {
                let group = &config.profile.groups[index];
                let target = ResourceTarget::GroupServer {
                    index: index as u32,
                };
                let binding = config.resource_bindings.iter().find(|b| b.target == target);
                let independent = binding.is_some_and(|b| !b.inherited);
                let inherits = binding.is_some_and(|b| b.inherited)
                    || (!independent
                        && group.server.as_ref().is_none_or(|s| {
                            s.host.is_none()
                                && (s.port.is_none()
                                    || (config.server_defaults.is_none() && !previous_common))
                        }));
                if inherits {
                    let server = resource.data.endpoint(
                        group
                            .server
                            .as_ref()
                            .and_then(|s| s.transport)
                            .unwrap_or(previous_transport),
                    )?;
                    config.profile.groups[index].server = Some(ServerOverrides {
                        transport: Some(server.transport),
                        host: Some(server.host),
                        port: Some(server.port),
                    });
                    bind(config, resource, target, true);
                } else if endpoint.transport != previous_transport {
                    let overrides = config.profile.groups[index]
                        .server
                        .get_or_insert_with(Default::default);
                    overrides.transport.get_or_insert(previous_transport);
                }
            }
            config.profile.server = endpoint;
            config.server_defaults = Some(defaults);
            bind(config, resource, ResourceTarget::CommonServer, false);
        }
        ResourceTarget::GroupServer { index } => {
            if inherited
                && !config.resource_bindings.iter().any(|b| {
                    b.target == ResourceTarget::CommonServer
                        && b.resource_id == resource.summary.id
                        && b.revision == resource.summary.revision
                })
            {
                return Err(invalid(
                    "inherited group must match the common server resource",
                    "resourceBindings",
                ));
            }
            let group = config
                .profile
                .groups
                .get_mut(*index as usize)
                .ok_or_else(|| invalid("group index is outside this project", "target.index"))?;
            let endpoint = resource.data.endpoint(
                group
                    .server
                    .as_ref()
                    .and_then(|s| s.transport)
                    .unwrap_or(config.profile.server.transport),
            )?;
            group.server = Some(ServerOverrides {
                transport: Some(endpoint.transport),
                host: Some(endpoint.host),
                port: Some(endpoint.port),
            });
            bind(config, resource, target.clone(), inherited);
        }
        ResourceTarget::Scenario { path } => {
            validate_resource_name(path)?;
            let SharedResourceData::Scenario { content } = &resource.data else {
                return Err(invalid("resource is not a scenario", "resourceId"));
            };
            config.resources.insert(path.clone(), content.clone());
            bind(config, resource, target.clone(), false);
        }
    }
    Ok(())
}
fn target_value(config: &ProjectConfig, target: &ResourceTarget) -> Result<Value> {
    match target {
        ResourceTarget::CommonServer => {
            if let Some(defaults) = &config.server_defaults {
                serde_json::to_value(defaults).map_err(io_error)
            } else {
                serde_json::to_value(&config.profile.server).map_err(io_error)
            }
        }
        ResourceTarget::GroupServer { index } => config
            .resolved_profile()?
            .groups
            .get(*index as usize)
            .map(|g| serde_json::to_value(g.server(&config.profile.server)).map_err(io_error))
            .ok_or_else(|| invalid("group index is outside this project", "resourceBindings"))?,
        ResourceTarget::Scenario { path } => config
            .resources
            .get(path)
            .map(|text| Value::String(text.clone()))
            .ok_or_else(|| invalid("bound scenario resource is missing", "resourceBindings")),
    }
}
pub(crate) fn validate_bindings(c: &Connection, owner: &str, config: &ProjectConfig) -> Result<()> {
    let mut targets = BTreeSet::new();
    for binding in &config.resource_bindings {
        if !targets.insert(binding.target.clone()) {
            return Err(invalid(
                "duplicate resource binding destination",
                "resourceBindings",
            ));
        }
        let resource = resource_on(c, owner, &binding.resource_id, Some(binding.revision))?;
        if binding.name != resource.summary.name {
            return Err(invalid(
                "resource binding name does not match its pinned revision",
                "resourceBindings",
            ));
        }
        let expected = match &binding.target {
            ResourceTarget::CommonServer => {
                if binding.inherited {
                    return Err(invalid(
                        "common server cannot inherit itself",
                        "resourceBindings",
                    ));
                }
                if config.server_defaults.is_some() {
                    if config.profile.server
                        != resource
                            .data
                            .defaults()?
                            .primary(config.profile.server.transport)?
                    {
                        return Err(invalid(
                            "linked default endpoint changed; detach before editing",
                            "resourceBindings",
                        ));
                    }
                    serde_json::to_value(resource.data.defaults()?).map_err(io_error)?
                } else {
                    serde_json::to_value(resource.data.endpoint(config.profile.server.transport)?)
                        .map_err(io_error)?
                }
            }
            ResourceTarget::GroupServer { index } => {
                if binding.inherited
                    && !config.resource_bindings.iter().any(|b| {
                        b.target == ResourceTarget::CommonServer
                            && b.resource_id == binding.resource_id
                            && b.revision == binding.revision
                    })
                {
                    return Err(invalid(
                        "inherited group does not match common resource",
                        "resourceBindings",
                    ));
                }
                let group = config
                    .profile
                    .groups
                    .get(*index as usize)
                    .ok_or_else(|| invalid("bound group is missing", "resourceBindings"))?;
                serde_json::to_value(
                    resource
                        .data
                        .endpoint(group.server(&config.profile.server).transport)?,
                )
                .map_err(io_error)?
            }
            ResourceTarget::Scenario { path } => {
                validate_resource_name(path)?;
                if binding.inherited {
                    return Err(invalid(
                        "scenario bindings do not inherit server resources",
                        "resourceBindings",
                    ));
                }
                let SharedResourceData::Scenario { content } = &resource.data else {
                    return Err(invalid("bound resource kind mismatch", "resourceBindings"));
                };
                Value::String(content.clone())
            }
        };
        if target_value(config, &binding.target)? != expected {
            return Err(invalid(
                "linked content changed; detach the resource or select a resource revision before saving",
                "resourceBindings",
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "shared_resources_tests.rs"]
mod tests;
