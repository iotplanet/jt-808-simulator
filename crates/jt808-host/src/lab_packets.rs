//! Select an unambiguous group inside one editor section. Row indices refer
//! only to the submitted packet lines and keep the original capture order.
use super::*;
use std::collections::BTreeSet;

pub(super) fn select(source: &Source, anchor: usize) -> Result<Vec<usize>> {
    let options = DecodeOptions {
        version: Some(source.version),
        ..Default::default()
    };
    let mut headers = Vec::new();
    for (i, line) in source.text.lines().enumerate() {
        if i >= 256 {
            return Err(capacity());
        }
        let CapturedFrame { frame, .. } = line
            .parse::<HexBytes>()
            .and_then(|wire| inspect_capture_frame(wire.as_bytes(), options))
            .map_err(|e| e.with_param("row", i.to_string()))?;
        headers.push(frame.header.header);
    }
    let target = headers
        .get(anchor)
        .ok_or_else(|| invalid("missing anchor", "group"))?;
    let part = target
        .packet
        .ok_or_else(|| invalid("select a subpacket", "header.packet").with_code("lab.notPacket"))?;
    let base = target.serial_number.wrapping_sub(part.index - 1);
    let mut fixed = Vec::new();
    let mut incremental = Vec::new();
    for (i, h) in headers.iter().enumerate() {
        let Some(p) = h.packet else { continue };
        if h.message_id != target.message_id
            || h.phone_number != target.phone_number
            || p.total != part.total
            || h.version != target.version
            || h.encryption != target.encryption
            || h.reserved != target.reserved
        {
            continue;
        }
        if h.serial_number == target.serial_number {
            fixed.push(i);
        }
        if h.serial_number.wrapping_sub(p.index - 1) == base {
            incremental.push(i);
        }
    }
    let indices = |rows: &[usize]| {
        rows.iter()
            .map(|&i| headers[i].packet.unwrap().index)
            .collect::<BTreeSet<_>>()
    };
    let a = indices(&fixed);
    let b = indices(&incremental);
    let total = usize::from(part.total);
    match (a.len() == total, b.len() == total) {
        (true, true) if fixed != incremental => Err(SimulatorError::new(
            ErrorCategory::Reassembly,
            "ambiguous serial policy",
        )
        .with_code("lab.ambiguous")),
        (true, _) => Ok(fixed),
        (_, true) => Ok(incremental),
        _ => {
            let found = if a.len() >= b.len() { a } else { b };
            let missing = (1..=part.total)
                .filter(|n| !found.contains(n))
                .take(8)
                .map(|n| n.to_string())
                .collect::<Vec<_>>()
                .join(", ");
            Err(
                SimulatorError::new(ErrorCategory::IncompleteFrame, "subpacket group incomplete")
                    .with_code("lab.missing")
                    .with_param("missing", missing)
                    .with_param("found", found.len().to_string())
                    .with_param("total", part.total.to_string()),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jt808_protocol::{
        FrameHeader, PacketInfo, PhoneNumber, ProtocolVersion::V2019, encode_frame,
    };

    fn packet(serial: u16, index: u16, value: u8) -> String {
        let mut h = FrameHeader::new(
            V2019,
            0xf100,
            PhoneNumber::new("00000000000000000001").unwrap(),
            serial,
        );
        h.packet = Some(PacketInfo { total: 3, index });
        HexBytes::from(encode_frame(&h, &[value]).unwrap()).to_string()
    }

    fn source(lines: &[&str]) -> Source {
        Source {
            format: Format::Hex,
            version: V2019,
            text: lines.join("\n"),
        }
    }

    #[test]
    fn offline_serial_wrap_reordering_and_identical_retries_preserve_wire_bytes() {
        let a = packet(65535, 1, 0x7d);
        let b = packet(0, 2, 0x7e);
        let c = packet(1, 3, 3);
        let other = packet(10, 1, 4);
        let input = source(&[&b, &other, &c, &a, &a]);
        let result = analyze_target(input, false, Some(2)).unwrap();
        assert_eq!(result["rows"], json!([0, 2, 3, 4]));
        let view = &result["inspection"];
        assert_eq!(view["frames"], json!([a, b, c]));
        assert_eq!(view["header"]["serialNumber"], 65535);
        assert_eq!(view["bodyHex"], "7D7E03");
        assert!(result["derived"].is_null());
        let single = analyze_target(source(&[&b]), true, None).unwrap();
        assert_eq!(single["inspection"]["header"]["packet"]["index"], 2);
        assert!(single["inspection"]["body"].is_null());
        let wire = source_wire(&source(&[&a, &b, &c])).unwrap();
        assert!(crate::codec::inspect_decode(&wire, Some(V2019)).is_err());
    }

    #[test]
    fn missing_ambiguous_corrupt_and_conflicting_fragments_are_not_combined() {
        let a = packet(1, 1, 1);
        let b = packet(1, 2, 2);
        let c = packet(1, 3, 3);
        let run = |lines: &[&str]| analyze_target(source(lines), false, Some(0));
        assert_eq!(
            run(&[&a, &b, &c]).unwrap()["inspection"]["bodyHex"],
            "010203"
        );
        assert_eq!(run(&[&a, &c]).unwrap_err().message_params["missing"], "2");
        assert_eq!(
            run(&[&a, &b, &c, &packet(2, 2, 2), &packet(3, 3, 3)])
                .unwrap_err()
                .code
                .as_deref(),
            Some("lab.ambiguous")
        );
        assert_eq!(
            run(&[&a, &b, &c, &packet(1, 2, 9)]).unwrap_err().category,
            ErrorCategory::Reassembly
        );
        let bad = b.replacen("F100", "F101", 1);
        let error = run(&[&a, &bad, &c]).unwrap_err();
        assert_eq!(error.message_params["missing"], "2");
    }

    #[test]
    fn offline_bad_checksum_preserves_stuffed_wire_trace_after_sort_and_dedup() {
        let a = packet(1, 1, 1);
        let b = packet(2, 2, 2);
        let mut c = packet(3, 3, 3);
        let original = u8::from_str_radix(&c[c.len() - 4..c.len() - 2], 16).unwrap();
        assert_ne!(original, 0x7e);
        c.replace_range(c.len() - 4.., "7D027E");
        let single = analyze_target(source(&[&c]), true, None).unwrap();
        assert_eq!(single["inspection"]["header"]["packet"]["index"], 3);
        assert_eq!(
            single["checksumIssues"],
            json!([{"frame":0,"received":126,"expected":original}])
        );
        assert_eq!(single["diagnosis"]["wire"], c);
        let result = analyze_target(source(&[&c, &a, &c, &b]), false, Some(0)).unwrap();
        assert!(result["derived"].is_null());
        assert_eq!(result["inspection"]["frames"], json!([a, b, c]));
        assert_eq!(result["inspection"]["bodyHex"], "010203");
        assert_eq!(
            result["checksumIssues"],
            json!([{"frame":2,"received":126,"expected":original}])
        );
        let field = result["inspection"]["fields"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["path"] == "frames[2].checksum")
            .unwrap();
        assert_eq!(field["rawHex"], "7E");
        assert_eq!(
            field["wireRanges"][0]["range"],
            json!({"start":c.len()/2-3,"end":c.len()/2-1})
        );
        assert_eq!(
            checked(&source_wire(&source(&[&c])).unwrap(), V2019)
                .unwrap_err()
                .category,
            ErrorCategory::InvalidChecksum
        );
        assert!(analyze_target(source(&[&a, &b, &c, &packet(3, 3, 3)]), false, Some(0)).is_err());
    }
}
