//! Independent 0704 layout: WORD count, BYTE type, then WORD length + 0200 body.
use jt808_protocol::*;
fn hex(s: &str) -> Vec<u8> {
    s.parse::<HexBytes>().unwrap().into_bytes()
}
const BASE: &str = "000000010000000C000F4240001E8480000A007B005A240229123456";
fn position() -> Position {
    let MessageBody::Position(p) = decode_body(0x0200, None, &hex(BASE)).unwrap().body else {
        panic!()
    };
    p
}

#[test]
fn normal_and_blind_batches_keep_records_and_field_coordinates() {
    for version in [ProtocolVersion::V2013, ProtocolVersion::V2019] {
        for (kind, code) in [
            (BatchLocationType::Normal, "00"),
            (BatchLocationType::BlindArea, "01"),
        ] {
            let first = position();
            let mut second = first.clone();
            second.extras.push(LocationExtra {
                id: 0x31,
                value: vec![5].into(),
            });
            let body = MessageBody::BatchLocation(BatchLocation {
                kind,
                records: vec![first, second],
            });
            let expected = hex(&format!("0002{code}001C{BASE}001F{BASE}310105"));
            assert_eq!(encode_body(version, &body).unwrap(), expected);
            let decoded = decode_body(0x0704, Some(version), &expected).unwrap();
            assert_eq!(decoded.body, body);
            let speed = decoded
                .fields
                .iter()
                .find(|f| f.path == "body.records[1].speed")
                .unwrap();
            assert_eq!(speed.span.range, ByteRange { start: 53, end: 55 });
            assert_eq!(speed.raw_hex.as_bytes(), &[0, 123]);
        }
    }
    assert_eq!(
        decode_body(0x0704, Some(ProtocolVersion::V2011), &[])
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedMessage
    );
}

#[test]
fn malformed_count_type_and_record_lengths_are_bounded() {
    for (input, path) in [
        ("000202".to_owned(), "body.kind"),
        (format!("000200001C{BASE}"), "body.records[1].length"),
        (format!("000100FFFF{BASE}"), "body.records[0]"),
        ("0001000000".to_owned(), "body.records[0].alarm"),
        (
            format!("000200001B{BASE}001C{BASE}"),
            "body.records[0].time",
        ),
    ] {
        let error = decode_body(0x0704, Some(ProtocolVersion::V2013), &hex(&input)).unwrap_err();
        assert_eq!(error.path.as_deref(), Some(path));
        assert!(error.raw_hex.is_some());
    }
    assert!(
        decode_body(
            0x0704,
            Some(ProtocolVersion::V2013),
            &hex(&format!("000100001C{BASE}001C{BASE}"))
        )
        .is_err()
    );
    assert!(decode_body(0x0704, Some(ProtocolVersion::V2013), &hex("000000")).is_ok());
}

#[test]
fn word_count_and_record_length_edges_are_checked() {
    let batch = MessageBody::BatchLocation(BatchLocation {
        kind: BatchLocationType::Normal,
        records: vec![position(); 65_535],
    });
    let encoded = encode_body(ProtocolVersion::V2013, &batch).unwrap();
    assert_eq!(&encoded[..3], &[255, 255, 0]);
    assert_eq!(encoded.len(), 3 + 65_535 * 30);
    let MessageBody::BatchLocation(mut batch) = batch else {
        panic!()
    };
    batch.records.push(position());
    assert_eq!(
        encode_body(ProtocolVersion::V2013, &MessageBody::BatchLocation(batch))
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.count")
    );

    let mut large = position();
    large.extras = vec![
        LocationExtra {
            id: 0xe0,
            value: vec![0; 255].into()
        };
        254
    ];
    large.extras.push(LocationExtra {
        id: 0xe1,
        value: vec![0; 227].into(),
    });
    let batch = |p| {
        MessageBody::BatchLocation(BatchLocation {
            kind: BatchLocationType::BlindArea,
            records: vec![p],
        })
    };
    let encoded = encode_body(ProtocolVersion::V2019, &batch(large.clone())).unwrap();
    assert_eq!(&encoded[3..5], &[255, 255]);
    assert_eq!(encoded.len(), 65_540);
    assert_eq!(
        decode_body(0x0704, Some(ProtocolVersion::V2019), &encoded)
            .unwrap()
            .body,
        batch(large.clone())
    );
    large.extras.last_mut().unwrap().value = vec![0; 228].into();
    assert_eq!(
        encode_body(ProtocolVersion::V2019, &batch(large))
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.records[0].length")
    );
}
