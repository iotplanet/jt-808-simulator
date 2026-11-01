use jt808_protocol::*;
use std::time::Instant;
fn logical(
    id: u16,
    encryption: u8,
    body: &[u8],
    version: Option<ProtocolVersion>,
) -> LogicalMessage {
    let mut h = FrameHeader::new(
        ProtocolVersion::V2013,
        id,
        PhoneNumber::new("13800000001").unwrap(),
        1,
    );
    h.encryption = encryption;
    let wire = encode_frame(&h, body).unwrap();
    let frame = decode_frame(
        &wire,
        DecodeOptions {
            version,
            trace: true,
            ..Default::default()
        },
    )
    .unwrap();
    let mut r = Reassembler::new(Default::default()).unwrap();
    let ReassemblyOutcome::Complete(message) = r.push("a", 1, frame, Instant::now()).unwrap()
    else {
        panic!()
    };
    *message
}

#[test]
fn unknown_encrypted_and_ambiguous_bodies_keep_raw_data() {
    for (message, expected) in [
        (
            logical(0x9999, 0, &[0x7d, 0x7e], Some(ProtocolVersion::V2013)),
            OpaqueReason::UnknownMessage,
        ),
        (
            logical(0x0200, 1, &[0x7d, 0x7e], Some(ProtocolVersion::V2013)),
            OpaqueReason::Encrypted,
        ),
        (
            logical(0x0100, 0, &[0x7d, 0x7e], None),
            OpaqueReason::VersionRequired,
        ),
        (
            logical(0x0704, 0, &[0x7d, 0x7e], Some(ProtocolVersion::V2011)),
            OpaqueReason::NotApplicable,
        ),
    ] {
        let BodyInterpretation::Opaque { reason, raw, .. } = message.interpret_body(true) else {
            panic!()
        };
        assert_eq!(reason, expected);
        assert_eq!(raw.as_bytes(), &[0x7d, 0x7e]);
        let exported = serde_json::to_string(&message).unwrap();
        let imported: LogicalMessage = serde_json::from_str(&exported).unwrap();
        assert_eq!(imported, message);
        assert!(message.frames[0].trace.is_some());
    }
    let message = logical(0x0002, 0, &[1], Some(ProtocolVersion::V2013));
    let BodyInterpretation::Invalid { error, .. } = message.interpret_body(false) else {
        panic!()
    };
    assert_eq!(error.category, ErrorCategory::InvalidLength);
}

#[test]
fn explicit_raw_send_preserves_bad_framing_checksum_and_partial_bytes() {
    // Deliberately invalid checksum plus trailing partial frame. No repair step.
    let bytes: HexBytes = "7E000200000138000000010001007E7E7D".parse().unwrap();
    assert!(decode_frame(bytes.as_bytes(), Default::default()).is_err());
    let request = PreparedSend::raw(bytes.clone());
    assert_eq!(request.mode(), SendMode::Raw);
    assert_eq!(request.frames(), &[bytes]);
    let exported = serde_json::to_value(&request).unwrap();
    assert_eq!(exported["mode"], "raw");
    assert_eq!(exported["frames"][0], "7E000200000138000000010001007E7E7D");
}

#[test]
fn tracing_can_be_disabled_for_nested_high_frequency_bodies() {
    let bytes: HexBytes = "000100001C000000010000000C000F4240001E8480000A007B005A240229123456"
        .parse()
        .unwrap();
    let traced =
        decode_body_with_trace(0x0704, Some(ProtocolVersion::V2013), bytes.as_bytes(), true)
            .unwrap();
    let fast = decode_body_with_trace(
        0x0704,
        Some(ProtocolVersion::V2013),
        bytes.as_bytes(),
        false,
    )
    .unwrap();
    assert_eq!(fast.body, traced.body);
    assert!(fast.fields.is_empty());
    assert!(
        traced
            .fields
            .iter()
            .any(|f| f.path == "body.records[0].speed")
    );
}
