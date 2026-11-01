use jt808_protocol::{
    BcdDateTime, ErrorCategory, MessageBody, Parameter, ParameterList, Position, ProtocolVersion,
    Result, SimulatorError, TerminalProperties, TextMessage, encode_body,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalData {
    pub position: Position,
    pub parameters: Vec<Parameter>,
    pub properties: TerminalProperties,
    pub texts: Vec<TextMessage>,
}

impl Default for TerminalData {
    fn default() -> Self {
        Self {
            position: Position {
                alarm: 0,
                status: 0,
                latitude: 0,
                longitude: 0,
                altitude: 0,
                speed: 0,
                direction: 0,
                time: BcdDateTime::new(2024, 1, 1, 0, 0, 0).unwrap(),
                extras: Vec::new(),
            },
            parameters: Vec::new(),
            properties: TerminalProperties {
                terminal_type: 0,
                manufacturer: b"SIMUL".to_vec().into(),
                terminal_model: b"SIM808".to_vec().into(),
                terminal_id: b"0000001".to_vec().into(),
                iccid: "00000000000000000000".into(),
                hardware_version: "simulated".into(),
                firmware_version: "0.1.0".into(),
                gnss: 1,
                communication: 1,
            },
            texts: Vec::new(),
        }
    }
}
impl TerminalData {
    pub(crate) fn validate(&self, version: ProtocolVersion) -> Result<()> {
        encode_body(version, &MessageBody::Position(self.position.clone()))?;
        encode_body(
            version,
            &MessageBody::SetParameters(ParameterList {
                items: self.parameters.clone(),
            }),
        )?;
        if version != ProtocolVersion::V2011 {
            encode_body(
                version,
                &MessageBody::PropertiesReply(self.properties.clone()),
            )?;
        }
        for (index, item) in self.parameters.iter().enumerate() {
            if self.parameters[..index]
                .iter()
                .any(|previous| previous.id == item.id)
            {
                return Err(SimulatorError::new(
                    ErrorCategory::Configuration,
                    "initial parameter IDs must be unique",
                )
                .at(format!("data.parameters[{index}].id")));
            }
        }
        Ok(())
    }
    /// Validate an entire update before committing any item.
    pub(crate) fn update_parameters(
        &mut self,
        version: ProtocolVersion,
        items: Vec<Parameter>,
    ) -> Result<()> {
        encode_body(
            version,
            &MessageBody::SetParameters(ParameterList {
                items: items.clone(),
            }),
        )?;
        let mut updated = self.parameters.clone();
        for item in items {
            if let Some(existing) = updated.iter_mut().find(|existing| existing.id == item.id) {
                *existing = item;
            } else {
                updated.push(item);
            }
        }
        if updated.len() > 255 {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "parameter store exceeds BYTE query-response count",
            )
            .at("data.parameters"));
        }
        self.parameters = updated;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parameter_updates_are_atomic_and_store_capacity_is_bounded() {
        let mut data = TerminalData {
            parameters: vec![Parameter {
                id: 1,
                value: 30u32.to_be_bytes().to_vec().into(),
            }],
            ..Default::default()
        };
        let previous = data.parameters.clone();
        assert!(
            data.update_parameters(
                ProtocolVersion::V2013,
                vec![
                    Parameter {
                        id: 1,
                        value: 99u32.to_be_bytes().to_vec().into()
                    },
                    Parameter {
                        id: 2,
                        value: vec![0].into()
                    }
                ]
            )
            .is_err()
        );
        assert_eq!(data.parameters, previous);
        data.parameters = (0..255)
            .map(|i| Parameter {
                id: 0xf0000000 + i,
                value: Vec::new().into(),
            })
            .collect();
        let previous = data.parameters.clone();
        assert_eq!(
            data.update_parameters(
                ProtocolVersion::V2013,
                vec![Parameter {
                    id: 0xffffffff,
                    value: Vec::new().into()
                }]
            )
            .unwrap_err()
            .category,
            ErrorCategory::Capacity
        );
        assert_eq!(data.parameters, previous);
    }
}
