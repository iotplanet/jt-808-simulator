use super::*;
use jt808_testkit::CodecMessage;
use std::io::Write;

pub(super) static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

pub(crate) async fn diagnose(source: Source) -> Result<Value> {
    source.validate()?;
    if !matches!(source.format, Format::Hex) {
        return Err(invalid("expected a HEX document", "format"));
    }
    let permit = SLOTS.try_acquire().map_err(|_| capacity())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let wire = source_wire(&source)?;
        let report = jt808_protocol::diagnose_frame(wire.as_bytes(), source.version)?;
        Ok(json!(report))
    })
    .await
    .map_err(|_| capacity())?
}

pub(crate) async fn inspect(source: Source) -> Result<Value> {
    source.validate()?;
    let permit = SLOTS.try_acquire().map_err(|_| capacity())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        analyze(source)
    })
    .await
    .map_err(|_| capacity())?
}

// Reject over-budget responses while serializing, before allocating an RPC value.
struct Limited(Vec<u8>);
impl Write for Limited {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if self.0.len() + buf.len() > 4 * SOURCE_LIMIT {
            return Err(std::io::Error::other("result too large"));
        }
        self.0.extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
pub(super) fn source_wire(source: &Source) -> Result<HexBytes> {
    let wire = match source.format {
        Format::Hex => source.text.parse::<HexBytes>()?,
        Format::Json => {
            let msg: CodecMessage = serde_json::from_str(&source.text).map_err(|e| {
                invalid(
                    "invalid structured message",
                    &format!("json[{},{}]", e.line(), e.column()),
                )
            })?;
            if msg.header.version != Some(source.version) {
                return Err(SimulatorError::new(
                    ErrorCategory::VersionConflict,
                    "version differs from document",
                )
                .at("header.version"));
            }
            let max = msg.max_body_bytes_per_frame;
            if !(1..=1023).contains(&max) {
                return Err(invalid("invalid frame limit", "maxBodyBytesPerFrame"));
            }
            if jt808_protocol::encode_body(source.version, &msg.body)?.len() > max * 256 {
                return Err(capacity());
            }
            jt808_testkit::encode(&msg)?.wire()
        }
    };
    if wire.as_bytes().iter().filter(|&&b| b == 0x7e).count() > 512 {
        return Err(capacity());
    }
    Ok(wire)
}

pub(super) fn checked(wire: &HexBytes, version: ProtocolVersion) -> Result<crate::CodecInspection> {
    let inspection = crate::codec::inspect_limited(wire, Some(version), 16384)?;
    if inspection
        .error
        .as_ref()
        .is_some_and(|e| e.category == ErrorCategory::Capacity)
    {
        return Err(capacity());
    }
    Ok(inspection)
}

fn analyze(source: Source) -> Result<Value> {
    let wire = source_wire(&source)?;
    let inspection = checked(&wire, source.version)?;
    let derived = match source.format {
        Format::Json => Some(
            inspection
                .frames
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        Format::Hex => inspection.body.as_ref().and_then(|body| {
            // Compare to the input, not the reassembler's sorted frames.
            let candidate = CodecMessage {
                header: inspection.header.clone(),
                body: body.clone(),
                max_body_bytes_per_frame: 1023,
            };
            if jt808_testkit::encode(&candidate).ok()?.wire() != wire {
                return None;
            }
            serde_json::to_string_pretty(&candidate)
                .ok()
                .filter(|s| s.len() <= SOURCE_LIMIT)
        }),
    };
    #[derive(Serialize)]
    struct Response {
        inspection: crate::CodecInspection,
        derived: Option<String>,
    }
    let mut out = Limited(Vec::new());
    serde_json::to_writer(
        &mut out,
        &Response {
            inspection,
            derived,
        },
    )
    .map_err(|_| capacity())?;
    serde_json::from_slice(&out.0).map_err(io_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn hex(text: &str, version: ProtocolVersion) -> Source {
        Source {
            version,
            format: Format::Hex,
            text: text.into(),
        }
    }
    #[tokio::test]
    async fn lab_strict_checks_and_lossless_copies() {
        use ProtocolVersion::*;
        let fixtures: Value = serde_json::from_str(include_str!(
            "../../../examples/fixtures/message-matrix.json"
        ))
        .unwrap();
        let sample = |name: &str| {
            fixtures["fixtures"]
                .as_array()
                .unwrap()
                .iter()
                .find(|f| f["name"] == name)
                .unwrap()["expected"]["hex"]
                .as_str()
                .unwrap()
        };
        for version in [V2011, V2013, V2019] {
            let raw = sample(&format!("matrix-{version}-0002-encode"));
            let result = inspect(hex(raw, version)).await.unwrap();
            assert!(result["inspection"]["fields"].as_array().unwrap().iter().any(|f| f["rawHex"]=="7D7E"&&f["wireRanges"].as_array().unwrap().len()>0));
            let encoded = inspect(Source {
                version,
                format: Format::Json,
                text: result["derived"].as_str().unwrap().into(),
            })
            .await
            .unwrap();
            assert_eq!(encoded["derived"], raw);
            assert!(inspect(hex(&raw.repeat(2), version)).await.is_err());
        }
        let raw = sample("matrix-2013-0002-encode");
        assert_eq!(
            inspect(hex(raw, V2019)).await.unwrap_err().category,
            ErrorCategory::VersionConflict
        );
        let mut broken = raw.as_bytes().to_vec();
        broken[4] = b'1';
        assert_eq!(
            inspect(hex(std::str::from_utf8(&broken).unwrap(), V2013))
                .await
                .unwrap_err()
                .category,
            ErrorCategory::InvalidChecksum
        );
        let multi = sample("fragmented-2019-blind-batch-encode");
        let batch = inspect(hex(multi, V2019)).await.unwrap();
        assert_eq!(batch["inspection"]["frames"].as_array().unwrap().len(), 9);
        assert!(batch["derived"].is_null());
        assert!(
            inspect(hex(
                batch["inspection"]["frames"][0].as_str().unwrap(),
                V2019
            ))
            .await
            .is_err()
        );
        let unknown = jt808_protocol::FrameHeader::new(
            V2013,
            0xf010,
            jt808_protocol::PhoneNumber::new("000000000001").unwrap(),
            1,
        );
        let frame = jt808_protocol::split_body(&unknown, &[1, 2], 1023)
            .unwrap()
            .concat();
        let result = inspect(hex(&HexBytes::from(frame).to_string(), V2013))
            .await
            .unwrap();
        assert!(result["derived"].is_null());
        assert_eq!(result["inspection"]["bodyHex"], "0102");
    }
    #[test]
    fn lab_limits() {
        use ProtocolVersion::*;
        assert!(hex(&"a".repeat(SOURCE_LIMIT), V2013).validate().is_ok());
        assert!(
            hex(&"a".repeat(SOURCE_LIMIT + 1), V2013)
                .validate()
                .is_err()
        );
        assert_eq!(
            analyze(hex(&"7E".repeat(514), V2013)).unwrap_err().category,
            ErrorCategory::Capacity
        );
        let mut out = Limited(Vec::new());
        out.write_all(&vec![0; 4 * SOURCE_LIMIT]).unwrap();
        assert!(out.write_all(&[0]).is_err());
        let bad = Source {
            format: Format::Json,
            version: V2019,
            text: "{\"secret-number\":7}".into(),
        };
        assert!(!analyze(bad).unwrap_err().message.contains("secret-number"));
    }
}
