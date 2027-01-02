//! Compact, independent checks for the HEX editor. No trace trees, payloads,
//! phone numbers or full error objects are returned for a batch.
use super::*;
use jt808_protocol::{BodyInterpretation, DecodedFrame, PacketInfo};

pub(crate) async fn check(rows: Vec<Source>) -> Result<Value> {
    if rows.is_empty()
        || rows.len() > 256
        || rows.iter().map(|r| r.text.len()).sum::<usize>() > SOURCE_LIMIT
    {
        return Err(capacity());
    }
    if rows.iter().any(|r| !matches!(r.format, Format::Hex)) {
        return Err(invalid("expected HEX rows", "rows"));
    }
    let permit = SLOTS.try_acquire().map_err(|_| capacity())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut budget = 256usize;
        let mut summaries = Vec::with_capacity(rows.len());
        for row in rows {
            let result = source_wire(&row).and_then(|wire| {
                // A shared boundary may end one frame and start the next.
                let options = DecodeOptions {
                    version: Some(row.version),
                    ..Default::default()
                };
                let frames = inspect_capture(wire.as_bytes(), options)?;
                budget = budget.checked_sub(frames.len()).ok_or_else(capacity)?;
                let frames = frames.into_iter().collect::<Result<Vec<_>>>()?;
                let mismatch = frames.iter().any(|f| f.mismatch.is_some());
                let mut summary = summarize(frames.into_iter().map(|f| f.frame).collect())?;
                if mismatch {
                    summary.error = Some(ErrorCategory::InvalidChecksum);
                }
                Ok(summary)
            });
            match result {
                Err(e) if e.category == ErrorCategory::Capacity && e.path.is_none() => {
                    return Err(capacity());
                }
                Err(e) => summaries.push(json!({"error":e.category})),
                Ok(summary) => summaries.push(json!(summary)),
            }
        }
        Ok(Value::Array(summaries))
    })
    .await
    .map_err(|_| capacity())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    message_id: u16,
    serial: u16,
    packet: Option<PacketInfo>,
    error: Option<ErrorCategory>,
}

fn summarize(frames: Vec<DecodedFrame>) -> Result<Summary> {
    if let [frame] = frames.as_slice()
        && frame.header.header.packet.is_some()
    {
        let h = &frame.header.header;
        return Ok(Summary {
            message_id: h.message_id,
            serial: h.serial_number,
            packet: h.packet,
            error: None,
        });
    }
    let message = LogicalMessage::from_capture(frames)?;
    let error = match message.interpret_body(false) {
        BodyInterpretation::Structured { .. } => None,
        BodyInterpretation::Invalid { error, .. } | BodyInterpretation::Opaque { error, .. } => {
            Some(error.category)
        }
    };
    Ok(Summary {
        message_id: message.header.message_id,
        serial: message.header.serial_number,
        packet: None,
        error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use jt808_protocol::{FrameHeader, PhoneNumber, ProtocolVersion::*, encode_frame};

    fn row(text: &str) -> Source {
        Source {
            format: Format::Hex,
            version: V2013,
            text: text.into(),
        }
    }

    #[tokio::test]
    async fn compact_checks_keep_errors_local_and_distinguish_fragments_from_bodies() {
        let mut h = FrameHeader::new(V2013, 2, PhoneNumber::new("000000000001").unwrap(), 42);
        let sample = |header: &FrameHeader, bytes: &[u8]| {
            row(&HexBytes::from(encode_frame(header, bytes).unwrap()).to_string())
        };
        let good = sample(&h, &[]);
        let invalid = sample(&h, &[1]);
        h.packet = Some(PacketInfo { total: 3, index: 2 });
        let fragment = sample(&h, &[1]);
        let result = check(vec![
            row("7E7D037E"),
            good.clone(),
            invalid,
            fragment,
            Source {
                version: V2019,
                ..good
            },
        ])
        .await
        .unwrap();
        assert_eq!(result[0], json!({"error":"invalidEscape"}));
        assert_eq!(
            result[1],
            json!({"messageId":2,"serial":42,"packet":null,"error":null})
        );
        assert!(result[2]["error"].is_string());
        assert_eq!(result[3]["packet"]["index"], 2);
        assert!(result[3]["error"].is_null());
        assert_eq!(result[4]["error"], "versionConflict");
    }

    #[tokio::test]
    async fn batch_limits_apply_before_inspection() {
        assert_eq!(
            check(vec![row("7E"); 257]).await.unwrap_err().category,
            ErrorCategory::Capacity
        );
        assert_eq!(
            check(vec![row(&"0".repeat(SOURCE_LIMIT / 2 + 1)); 2])
                .await
                .unwrap_err()
                .category,
            ErrorCategory::Capacity
        );
        let multi = row(&"7E01007E".repeat(129));
        assert_eq!(
            check(vec![multi.clone(), multi])
                .await
                .unwrap_err()
                .category,
            ErrorCategory::Capacity
        );
        assert!(
            check(vec![Source {
                format: Format::Json,
                ..row("00")
            }])
            .await
            .is_err()
        );
    }
}
