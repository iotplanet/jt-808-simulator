use jt808_protocol::{
    ByteRange, DataSpan, DataView, DecodeOptions, ErrorCategory, FrameHeader, HexBytes,
    PhoneNumber, ProtocolVersion, decode_frame, encode_frame_traced,
};
use serde_json::json;

#[test]
fn fields_crossing_escape_sequences_map_both_directions() {
    let header = FrameHeader::new(
        ProtocolVersion::V2013,
        0x0900,
        PhoneNumber::new("13800000001").unwrap(),
        0x7d7e,
    );
    let frame = encode_frame_traced(&header, &[0x7d, 0x7e]).unwrap();
    let trace = frame.trace.as_ref().unwrap();
    let ranges = trace.wire_ranges_for_field("header.serialNumber").unwrap();
    assert_eq!(ranges, vec![ByteRange { start: 11, end: 15 }]);
    assert_eq!(&frame.wire.as_bytes()[11..15], &[0x7d, 1, 0x7d, 2]);
    assert!(
        trace
            .fields_at_wire_offset(12)
            .iter()
            .any(|f| f.path == "header.serialNumber")
    );
    let field = trace
        .fields
        .iter()
        .find(|f| f.path == "header.serialNumber")
        .unwrap();
    assert_eq!(field.raw_hex.as_bytes(), &[0x7d, 0x7e]);
    assert_eq!(field.span.view, DataView::Unescaped);
    assert_eq!(field.value, json!(0x7d7e));
}

#[test]
fn body_relative_fields_use_explicit_coordinates_and_keep_errors() {
    let wire: HexBytes = "7E0900000201380000000100017D017D02317E".parse().unwrap();
    let mut frame = decode_frame(
        wire.as_bytes(),
        DecodeOptions {
            trace: true,
            ..Default::default()
        },
    )
    .unwrap();
    let trace = frame.trace.as_mut().unwrap();
    trace
        .add_field(
            "body.payload",
            DataSpan {
                view: DataView::Body,
                range: ByteRange { start: 0, end: 2 },
            },
            json!("7D7E"),
            frame.body.as_bytes(),
        )
        .unwrap();
    assert_eq!(
        trace.wire_ranges_for_field("body.payload").unwrap(),
        vec![ByteRange { start: 13, end: 17 }]
    );
    assert!(
        trace
            .fields_at_wire_offset(14)
            .iter()
            .any(|f| f.path == "body.payload")
    );
    assert!(
        !trace
            .fields_at_wire_offset(17)
            .iter()
            .any(|f| f.path == "body.payload")
    );
    let error = trace
        .add_field(
            "body.invalid",
            DataSpan {
                view: DataView::Body,
                range: ByteRange { start: 0, end: 3 },
            },
            json!(null),
            frame.body.as_bytes(),
        )
        .unwrap_err();
    assert_eq!(error.category, ErrorCategory::InvalidLength);
    assert_eq!(error.path.as_deref(), Some("body.invalid"));
    assert_eq!(error.raw_hex.as_deref(), Some("7D7E"));
    assert!(
        trace
            .map_range(DataSpan {
                view: DataView::Body,
                range: ByteRange { start: 0, end: 3 }
            })
            .is_err()
    );
    assert!(
        decode_frame(wire.as_bytes(), DecodeOptions::default())
            .unwrap()
            .trace
            .is_none()
    );
}
