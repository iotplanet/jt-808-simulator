//! Offline structural diagnostics. No partial data is returned as a decoded frame.
use crate::{
    ByteRange, DecodeOptions, ErrorCategory, HexBytes, ProtocolVersion, Result, SimulatorError,
    decode_frame, decode_header, frame_checksum, frame_payload, framing::unescape,
};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameDiagnosis {
    pub wire: HexBytes,
    pub checks: Vec<FrameCheck>,
    pub repair: Option<HexBytes>,
    pub repaired_checksum: Option<u8>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameCheck {
    pub kind: CheckKind,
    pub ok: bool,
    pub ranges: Vec<ByteRange>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum CheckKind {
    Boundary,
    Escape {
        count: usize,
    },
    Header {
        version: ProtocolVersion,
        error: Option<String>,
    },
    Length {
        declared: u16,
        actual: usize,
    },
    Checksum {
        received: u8,
        expected: u8,
    },
}

impl FrameDiagnosis {
    fn check(&mut self, kind: CheckKind, ok: bool, ranges: Vec<ByteRange>) {
        self.checks.push(FrameCheck { kind, ok, ranges });
    }
}

/// Check one isolated wire frame. Ambiguous multi-frame inputs retain the
/// original decoder error and never receive a reconstructed stream.
pub fn diagnose_frame(wire: &[u8], version: ProtocolVersion) -> Result<Option<FrameDiagnosis>> {
    let options = DecodeOptions {
        version: Some(version),
        ..Default::default()
    };
    let len = wire.len();
    if len > options.max_wire_bytes {
        return Err(SimulatorError::new(
            ErrorCategory::Capacity,
            "diagnostic frame too large",
        ));
    }
    if len == 0 || (len > 2 && wire[1..len - 1].contains(&0x7e)) {
        return Ok(None);
    }
    let mut report = FrameDiagnosis {
        wire: wire.to_vec().into(),
        checks: Vec::new(),
        repair: None,
        repaired_checksum: None,
    };
    let bounded = len >= 3 && wire[0] == 0x7e && wire[len - 1] == 0x7e;
    let mut edges = vec![ByteRange { start: 0, end: 1 }];
    if len > 1 {
        edges.push(ByteRange {
            start: len - 1,
            end: len,
        });
    }
    report.check(CheckKind::Boundary, bounded, edges);
    if !bounded {
        return Ok(Some(report));
    }
    let (mut data, map) = match unescape(wire, true) {
        Ok(value) => value,
        Err(offset) => {
            let start = if offset > 1 && wire[offset - 1] == 0x7d {
                offset - 1
            } else {
                offset
            };
            report.check(
                CheckKind::Escape { count: 0 },
                false,
                vec![ByteRange {
                    start,
                    end: offset + 1,
                }],
            );
            return Ok(Some(report));
        }
    };
    let pairs: Vec<_> = map
        .iter()
        .copied()
        .filter(|r| r.end - r.start == 2)
        .collect();
    report.check(CheckKind::Escape { count: pairs.len() }, true, pairs);
    // Keep both computations on the received payload. Fixing the length may
    // change the XOR again, so the preview records its own final checksum.
    let received = data
        .pop()
        .expect("bounded frames contain at least one byte");
    let expected = frame_checksum(&data);
    let parsed = decode_header(&data, Some(version));
    let header_end = parsed
        .as_ref()
        .map(|h| h.header_length)
        .unwrap_or(data.len().min(21));
    let error = parsed.as_ref().err().and_then(|e| e.path.clone());
    let focus = match error.as_deref() {
        Some("header.version") => 2..4,
        Some("header.protocolVersion") => 4..5,
        Some("header.phoneNumber") => {
            if data[2] & 0x40 != 0 {
                5..15
            } else {
                4..10
            }
        }
        Some("header.packet") => {
            if data[2] & 0x40 != 0 {
                17..21
            } else {
                12..16
            }
        }
        _ => 0..header_end,
    };
    let header_ranges = if focus.is_empty() {
        vec![]
    } else {
        vec![ByteRange {
            start: map[focus.start].start,
            end: map[focus.end - 1].end,
        }]
    };
    report.check(
        CheckKind::Header { version, error },
        parsed.is_ok(),
        header_ranges,
    );
    let mut fix_length = None;
    if let Ok(header) = parsed {
        let declared = header.body_length;
        let actual = data.len() - header.header_length;
        let valid = usize::from(declared) == actual;
        report.check(
            CheckKind::Length { declared, actual },
            valid,
            vec![ByteRange {
                start: map[2].start,
                end: map[3].end,
            }],
        );
        if header.header.packet.is_none() && actual <= 1023 && (!valid || received != expected) {
            fix_length = Some(actual as u16);
        }
    }
    report.check(
        CheckKind::Checksum { received, expected },
        received == expected,
        vec![map[data.len()]],
    );
    if let Some(length) = fix_length {
        // Preserve the upper six property bits and all other original bytes.
        data[2] = (data[2] & 0xfc) | (length >> 8) as u8;
        data[3] = length as u8;
        let checksum = frame_checksum(&data);
        let wire = frame_payload(&data, checksum);
        decode_frame(&wire, options)?;
        report.repaired_checksum = Some(checksum);
        report.repair = Some(wire.into());
    }
    Ok(Some(report))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{FrameHeader, PacketInfo, PhoneNumber, encode_frame};
    use ProtocolVersion::*;

    fn report(wire: &[u8], version: ProtocolVersion) -> FrameDiagnosis {
        diagnose_frame(wire, version).unwrap().unwrap()
    }

    #[test]
    fn checks_length_even_when_strict_decode_stops_at_checksum() {
        for version in [V2011, V2013, V2019] {
            let header = FrameHeader::new(
                version,
                0x8001,
                PhoneNumber::new("013800000001").unwrap(),
                0x7d7e,
            );
            let original = encode_frame(&header, &[0x7d, 0x7e, 0x02, 0, 0]).unwrap();
            let mut wire = original.clone();
            wire[4] = 6;
            assert_eq!(
                decode_frame(&wire, DecodeOptions::default())
                    .unwrap_err()
                    .category,
                ErrorCategory::InvalidChecksum
            );
            let r = report(&wire, version);
            assert_eq!(r.checks.iter().filter(|c| !c.ok).count(), 2);
            assert_eq!(r.checks[3].ranges, [ByteRange { start: 3, end: 5 }]);
            assert!(matches!(
                r.checks[3].kind,
                CheckKind::Length {
                    declared: 6,
                    actual: 5
                }
            ));
            assert_eq!(r.repair.unwrap().as_bytes(), original);
            assert!(report(&original, version).repair.is_none());
            assert!(
                report(&wire, if version == V2019 { V2013 } else { V2019 })
                    .repair
                    .is_none()
            );
        }
    }

    #[test]
    fn escaped_length_and_checksum_have_original_wire_offsets() {
        let header = FrameHeader::new(V2013, 0x0002, PhoneNumber::new("000000000001").unwrap(), 0);
        let mut payload = crate::encode_header(&header, 125).unwrap();
        payload.extend([0; 126]);
        let wire = frame_payload(&payload, 0x7e);
        let r = report(&wire, V2013);
        assert_eq!(r.checks[3].ranges, [ByteRange { start: 3, end: 6 }]);
        assert_eq!(
            r.checks[4].ranges,
            [ByteRange {
                start: wire.len() - 3,
                end: wire.len() - 1
            }]
        );
        assert_eq!(
            r.repair.unwrap().as_bytes(),
            encode_frame(&header, &[0; 126]).unwrap()
        );
    }

    #[test]
    fn refuses_ambiguous_or_unrecoverable_frames() {
        for wire in [
            &[0x7e][..],
            &[0x7e, 1],
            &[0x7e, 0x7d, 0x7e],
            &[0x7e, 0x7d, 3, 0x7e],
            &[0x7e, 0, 0x7e],
        ] {
            let r = report(wire, V2019);
            assert!(r.repair.is_none());
            assert!(r.checks.iter().any(|c| !c.ok));
        }
        let mut header =
            FrameHeader::new(V2013, 0x0002, PhoneNumber::new("013800000001").unwrap(), 1);
        assert!(
            report(&frame_payload(&[0; 1036], 5), V2013)
                .repair
                .is_none()
        );
        header.packet = Some(PacketInfo { total: 2, index: 1 });
        let mut wire = encode_frame(&header, &[1, 2]).unwrap();
        wire[4] = 3;
        assert!(report(&wire, V2013).repair.is_none());
        assert!(diagnose_frame(&wire.repeat(2), V2013).unwrap().is_none());
        assert!(diagnose_frame(&[0; 4097], V2019).is_err());
    }
}
