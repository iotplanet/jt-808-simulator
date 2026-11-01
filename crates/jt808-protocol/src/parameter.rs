use crate::message::{BodyReader, byte_count};
use crate::{ByteReader, HexBytes, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Parameter {
    pub id: u32,
    pub value: HexBytes,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum ParameterValue {
    /// 0001 heartbeat interval; 0002/0004 TCP/UDP timeout; 0029 default position interval.
    Seconds(u32),
    /// 0003/0005 TCP/UDP retry limit.
    RetryCount(u32),
    /// 0013 primary server address (GBK string).
    ServerAddress(String),
    /// 0018/0019 TCP/UDP port, stored on the wire as DWORD in all three editions.
    Port(u32),
}

impl Parameter {
    pub fn parsed(&self) -> Result<Option<ParameterValue>> {
        use ParameterValue::*;
        let bytes = self.value.as_bytes();
        let mut r = ByteReader::new(bytes);
        let value = match self.id {
            0x0001 | 0x0002 | 0x0004 | 0x0029 => Seconds(r.u32("value")?),
            0x0003 | 0x0005 => RetryCount(r.u32("value")?),
            0x0013 => ServerAddress(crate::decode_gbk(r.take(bytes.len(), "value")?)?),
            0x0018 | 0x0019 => Port(r.u32("value")?),
            _ => return Ok(None),
        };
        r.finish("value")?;
        Ok(Some(value))
    }
    fn validate(&self, path: &str) -> Result<()> {
        byte_count(self.value.as_bytes().len(), &format!("{path}.length"))?;
        self.parsed().map_err(|e| {
            e.at(format!("{path}.value"))
                .with_raw(self.value.as_bytes())
        })?;
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParameterList {
    pub items: Vec<Parameter>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParameterReply {
    pub reply_serial_number: u16,
    pub items: Vec<Parameter>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SpecificParameterQuery {
    pub ids: Vec<u32>,
}

pub(crate) fn encode_parameters(items: &[Parameter], out: &mut Vec<u8>) -> Result<()> {
    out.push(byte_count(items.len(), "body.count")?);
    for (i, item) in items.iter().enumerate() {
        item.validate(&format!("body.items[{i}]"))?;
        out.extend(item.id.to_be_bytes());
        out.push(item.value.as_bytes().len() as u8);
        out.extend(item.value.as_bytes());
    }
    Ok(())
}

pub(crate) fn decode_parameters(r: &mut BodyReader<'_>) -> Result<Vec<Parameter>> {
    let count = r.u8("body.count")?;
    let mut items = Vec::with_capacity(count as usize);
    for i in 0..count {
        let path = format!("body.items[{i}]");
        let id = r.u32(&format!("{path}.id"))?;
        let len = r.u8(&format!("{path}.length"))? as usize;
        let item = Parameter {
            id,
            value: r.bytes(len, &format!("{path}.value"))?,
        };
        item.validate(&path)?;
        items.push(item);
    }
    Ok(items)
}

pub(crate) fn encode_query(value: &SpecificParameterQuery, out: &mut Vec<u8>) -> Result<()> {
    out.push(byte_count(value.ids.len(), "body.count")?);
    for id in &value.ids {
        out.extend(id.to_be_bytes());
    }
    Ok(())
}

pub(crate) fn decode_query(r: &mut BodyReader<'_>) -> Result<SpecificParameterQuery> {
    let count = r.u8("body.count")?;
    let mut ids = Vec::with_capacity(count as usize);
    for i in 0..count {
        ids.push(r.u32(&format!("body.ids[{i}]"))?);
    }
    Ok(SpecificParameterQuery { ids })
}
