//! Offline, fixed-width bit edits. The client supplies a field path, never offsets.
use super::*;
use jt808_protocol::{DecodeOptions, decode_frame, frame_checksum, frame_payload};
use std::collections::HashMap;

pub(crate) async fn preview(
    source: Source,
    path: String,
    raw_hex: String,
    recalculate: bool,
) -> Result<Value> {
    source.validate()?;
    if path.len() > 128 || raw_hex.len() > 8 {
        return Err(capacity());
    }
    let permit = inspector::SLOTS.try_acquire().map_err(|_| capacity())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        compose(&source, &path, &raw_hex, recalculate)
    })
    .await
    .map_err(|_| capacity())?
}

fn compose(source: &Source, path: &str, raw_hex: &str, recalculate: bool) -> Result<Value> {
    let bad = || invalid("expected a complete bit field", "path");
    let width = if path.starts_with("frames[") && path.ends_with("].header.properties") {
        2
    } else if path.starts_with("body.") && (path.ends_with(".alarm") || path.ends_with(".status")) {
        4
    } else {
        return Err(bad());
    };
    if raw_hex.len() != width * 2 || !raw_hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(bad());
    }
    let next = raw_hex.parse::<HexBytes>()?;
    let wire = inspector::source_wire(source)?;
    let inspected = inspector::checked(&wire, source.version)?;
    let field = inspected
        .fields
        .iter()
        .find(|f| f.field.path == path)
        .ok_or_else(bad)?;
    let mut original = Vec::with_capacity(width);
    let mut changes = Vec::new();
    let mut replacements = HashMap::new();
    // A field can span several packets. Each fragment is contiguous in its frame.
    // Work on the unescaped bytes so a 7D/7E edit cannot shift subsequent offsets.
    for mapping in &field.wire_ranges {
        let frame = mapping.frame;
        let before = inspected.frames[frame].as_bytes();
        let decoded = decode_frame(
            before,
            DecodeOptions {
                version: Some(source.version),
                trace: true,
                ..Default::default()
            },
        )?;
        let map = decoded.trace.ok_or_else(bad)?.wire_byte_map;
        let from = map
            .iter()
            .position(|r| r.start == mapping.range.start)
            .ok_or_else(bad)?;
        let end = map
            .iter()
            .position(|r| r.end == mapping.range.end)
            .ok_or_else(bad)?
            + 1;
        let mut payload = decoded.unescaped.into_bytes();
        let old = payload.pop().ok_or_else(bad)?;
        let fragment = payload.get_mut(from..end).ok_or_else(bad)?;
        let offset = original.len();
        original.extend_from_slice(fragment);
        let patch = next
            .as_bytes()
            .get(offset..original.len())
            .ok_or_else(bad)?;
        if fragment == patch {
            continue;
        }
        fragment.copy_from_slice(patch);
        let expected = frame_checksum(&payload);
        let checksum = if recalculate { expected } else { old };
        let after = frame_payload(&payload, checksum);
        changes.push(json!({"frame":frame,"wire":HexBytes::from(after.clone()),"checksum":checksum,"expected":expected}));
        if replacements.insert(before, after).is_some() {
            return Err(bad());
        }
    }
    if original != field.field.raw_hex.as_bytes() || original.len() != width {
        return Err(bad());
    }

    // Reassembly sorts packets and may coalesce retransmissions. Splice only the
    // interior of matching frames in the original stream, including duplicates.
    // This also preserves shared boundaries, extra flags and any leading bytes.
    let input = wire.as_bytes();
    let mut output = Vec::with_capacity(input.len());
    let mut start = None;
    let mut copied = 0;
    for (end, byte) in input.iter().enumerate() {
        if *byte != 0x7e {
            continue;
        }
        if let Some(first) = start.replace(end)
            && let Some(after) = replacements.get(&input[first..=end])
        {
            output.extend_from_slice(&input[copied..=first]);
            output.extend_from_slice(&after[1..after.len() - 1]);
            copied = end;
        }
    }
    output.extend_from_slice(&input[copied..]);
    if output.len() > SOURCE_LIMIT / 2 {
        return Err(capacity());
    }
    Ok(json!({"hex":HexBytes::from(output),"changes":changes}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use jt808_protocol::ProtocolVersion::*;
    fn sample(name: &str, version: ProtocolVersion) -> Source {
        let fixtures: Value = serde_json::from_str(include_str!(
            "../../../examples/fixtures/message-matrix.json"
        ))
        .unwrap();
        let fixture = fixtures["fixtures"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["name"] == name)
            .unwrap();
        Source {
            format: Format::Hex,
            version,
            text: fixture["expected"]["hex"].as_str().unwrap().into(),
        }
    }
    fn output(result: &Value) -> HexBytes {
        result["hex"].as_str().unwrap().parse().unwrap()
    }
    #[test]
    fn position_bits_preserve_wire_bytes_and_allow_stale_checksum() {
        for version in [V2011, V2013, V2019] {
            let source = sample(&format!("matrix-{version}-0200-encode"), version);
            let original = inspector::source_wire(&source).unwrap();
            let changed = compose(&source, "body.status", "0000000F", true).unwrap();
            let updated = inspector::checked(&output(&changed), version).unwrap();
            assert_eq!(updated.body_hex.as_bytes()[7], 15);
            assert_eq!(
                changed["changes"][0]["expected"],
                changed["changes"][0]["checksum"]
            );
            let stale = compose(&source, "body.status", "0000000F", false).unwrap();
            assert_eq!(
                inspector::checked(&output(&stale), version)
                    .unwrap_err()
                    .category,
                ErrorCategory::InvalidChecksum
            );
            let restored = compose(
                &Source {
                    format: Format::Hex,
                    version,
                    text: output(&changed).to_string(),
                },
                "body.status",
                "0000000C",
                true,
            )
            .unwrap();
            assert_eq!(output(&restored), original);
            assert_eq!(inspector::source_wire(&source).unwrap(), original);
            assert!(compose(&source, "body.latitude", "0000000C", true).is_err());
            assert!(compose(&source, "body.status", "0000", true).is_err());
            assert!(compose(&source, "body.status", "00000 XX", true).is_err());
        }
    }
    #[test]
    fn patch_spanning_frames_keeps_input_order_duplicates_and_shared_flags() {
        let mut source = sample("fragmented-2019-blind-batch-encode", V2019);
        let original =
            inspector::checked(&inspector::source_wire(&source).unwrap(), V2019).unwrap();
        let packets = &original.frames;
        let join = |frames: &[HexBytes]| {
            let mut stream = vec![0x01, 0x7e, 0x7e];
            for i in [1, 0, 1, 8, 7, 6, 5, 4, 3, 2] {
                stream.extend_from_slice(&frames[i].as_bytes()[1..]);
            }
            HexBytes::from(stream)
        };
        source.text = join(packets).to_string();
        let changed = compose(&source, "body.records[0].alarm", "807D7E02", true).unwrap();
        let updated = inspector::checked(&output(&changed), V2019).unwrap();
        assert_eq!(updated.body_hex.as_bytes()[5..9], [0x80, 0x7d, 0x7e, 2]);
        assert_eq!(changed["changes"].as_array().unwrap().len(), 2);
        assert_eq!(&updated.frames[2..], &packets[2..]);
        assert_eq!(join(&updated.frames), output(&changed));
        assert!(updated.frames[0].to_string().contains("807D017D02"));
    }
    #[test]
    fn checksum_can_escape_or_stay_unchanged_and_length_can_be_deliberately_wrong() {
        let source = sample("matrix-2019-0200-encode", V2019);
        let kept = compose(&source, "body.status", "0000010D", false).unwrap();
        assert!(inspector::checked(&output(&kept), V2019).is_ok());
        let result = compose(&source, "body.status", "000000ED", true).unwrap();
        assert!(output(&result).to_string().ends_with("7D027E"));
        let broken = compose(&source, "frames[0].header.properties", "403B", true).unwrap();
        assert_eq!(
            inspector::checked(&output(&broken), V2019)
                .unwrap_err()
                .category,
            ErrorCategory::InvalidLength
        );
    }
}
