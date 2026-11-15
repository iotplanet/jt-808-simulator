use crate::{ProjectConfig, ProjectServerDefaults, storage::invalid};
use jt808_protocol::Result;
use jt808_scenario::{Profile, ServerAddress, ServerOverrides, Transport};

impl ProjectServerDefaults {
    pub(crate) fn port(&self, transport: Transport) -> Option<u16> {
        match transport {
            Transport::Tcp => self.tcp_port,
            Transport::Udp => self.udp_port,
        }
    }

    pub(crate) fn primary(&self, preferred: Transport) -> Result<ServerAddress> {
        for transport in [preferred, Transport::Tcp, Transport::Udp] {
            if let Some(port) = self.port(transport) {
                let endpoint = ServerAddress {
                    transport,
                    host: self.host.clone(),
                    port,
                }
                .normalized()
                .map_err(|e| e.at("serverDefaults"))?;
                // Validate unused declared ports too, so invalid defaults cannot be saved.
                if self.tcp_port == Some(0) || self.udp_port == Some(0) {
                    return Err(invalid("默认服务器端口必须为 1～65535", "serverDefaults"));
                }
                return Ok(endpoint);
            }
        }
        Err(invalid(
            "默认服务器至少需要一个 TCP 或 UDP 端口",
            "serverDefaults",
        ))
    }
}

impl ProjectConfig {
    /// Materialize transport-specific defaults without consulting the resource library.
    /// The original project revision remains unchanged, including its inheritance rules.
    pub(crate) fn resolved_profile(&self) -> Result<Profile> {
        let mut profile = self.profile.clone();
        let Some(defaults) = &self.server_defaults else {
            return Ok(profile);
        };
        let primary = defaults.primary(profile.server.transport)?;
        for (index, group) in profile.groups.iter_mut().enumerate() {
            let overrides = group.server.as_ref();
            let transport = overrides
                .and_then(|s| s.transport)
                .unwrap_or(self.profile.server.transport);
            let port = overrides
                .and_then(|s| s.port)
                .or(defaults.port(transport))
                .ok_or_else(|| {
                    invalid(
                        format!(
                            "分组 {} 使用 {}，请配置对应默认端口或分组端口",
                            index + 1,
                            if transport == Transport::Tcp {
                                "TCP"
                            } else {
                                "UDP"
                            }
                        ),
                        format!("profile.groups[{index}].server.port"),
                    )
                    .with_code("project.missingTransportPort")
                    .with_param("index", (index + 1).to_string())
                    .with_param(
                        "transport",
                        if transport == Transport::Tcp {
                            "TCP"
                        } else {
                            "UDP"
                        },
                    )
                })?;
            let endpoint = ServerAddress {
                transport,
                host: overrides
                    .and_then(|s| s.host.clone())
                    .unwrap_or_else(|| defaults.host.clone()),
                port,
            }
            .normalized()
            .map_err(|e| e.at(format!("profile.groups[{index}].server")))?;
            group.server = Some(ServerOverrides {
                transport: Some(endpoint.transport),
                host: Some(endpoint.host),
                port: Some(endpoint.port),
            });
        }
        profile.server = primary;
        Ok(profile)
    }
}
