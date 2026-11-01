//! Manually laid out JT/T 808 location body: DWORD*4, WORD*3, BCD[6], TLVs.
use jt808_protocol::*;

fn hex(s: &str) -> Vec<u8> {
    s.parse::<HexBytes>().unwrap().into_bytes()
}
const BASE: &str = "000000010000000C000F4240001E8480000A007B005A240229123456";

#[test]
fn fixed_position_units_and_ordered_extras() {
    let wire = hex(&format!(
        "{BASE}01040000007B020200640302007B30011F310108E0027D7E010400000001"
    ));
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let decoded = decode_body(0x0200, Some(version), &wire).unwrap();
        let MessageBody::Position(value) = &decoded.body else {
            panic!()
        };
        assert_eq!(
            (
                value.alarm,
                value.status,
                value.latitude,
                value.longitude,
                value.speed
            ),
            (1, 12, 1_000_000, 2_000_000, 123)
        );
        assert_eq!(value.latitude_degrees(), -1.0);
        assert_eq!(value.longitude_degrees(), -2.0);
        assert_eq!(value.speed_kmh(), 12.3);
        assert_eq!(
            value.time,
            BcdDateTime::new(2024, 2, 29, 12, 34, 56).unwrap()
        );
        assert_eq!(
            value.extras[0].parsed().unwrap(),
            Some(LocationExtraValue::MileageTenthsKm(123))
        );
        assert_eq!(
            value.extras[1].parsed().unwrap(),
            Some(LocationExtraValue::FuelTenthsLitres(100))
        );
        assert_eq!(
            value.extras[2].parsed().unwrap(),
            Some(LocationExtraValue::RecordedSpeedTenthsKmh(123))
        );
        assert_eq!(
            value.extras[3].parsed().unwrap(),
            Some(LocationExtraValue::SignalStrength(31))
        );
        assert_eq!(
            value.extras[4].parsed().unwrap(),
            Some(LocationExtraValue::Satellites(8))
        );
        assert_eq!(value.extras[5].parsed().unwrap(), None);
        assert_eq!(value.extras[5].value.as_bytes(), &[0x7d, 0x7e]);
        assert_eq!(value.extras[6].id, 1); // duplicate ID and order retained
        assert_eq!(encode_body(version, &decoded.body).unwrap(), wire);
        let speed = decoded
            .fields
            .iter()
            .find(|f| f.path == "body.speed")
            .unwrap();
        assert_eq!(speed.span.range, ByteRange { start: 18, end: 20 });
        assert_eq!(speed.raw_hex.as_bytes(), &[0, 123]);
    }
}

#[test]
fn query_reply_keeps_original_serial_and_nested_offsets() {
    let expected = hex(&format!("7D7E{BASE}"));
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let decoded = decode_body(0x0201, Some(version), &expected).unwrap();
        let MessageBody::PositionReply(value) = &decoded.body else {
            panic!()
        };
        assert_eq!(value.reply_serial_number, 0x7d7e);
        assert_eq!(encode_body(version, &decoded.body).unwrap(), expected);
        let speed = decoded
            .fields
            .iter()
            .find(|f| f.path == "body.position.speed")
            .unwrap();
        assert_eq!(speed.span.range, ByteRange { start: 20, end: 22 });
        assert!(
            encode_body(version, &MessageBody::PositionQuery)
                .unwrap()
                .is_empty()
        );
        assert!(decode_body(0x8201, Some(version), &[]).is_ok());
        assert!(decode_body(0x8201, Some(version), &[0]).is_err());
    }
}

#[test]
fn malformed_locations_report_exact_paths_and_raw_bytes() {
    for len in 0..28 {
        let error = decode_body(0x0200, None, &hex(BASE)[..len]).unwrap_err();
        assert_eq!(error.category, ErrorCategory::InvalidLength);
        assert!(error.raw_hex.is_some());
    }
    for (tail, path) in [
        ("0103010203", "body.extras[0].value"),
        ("01050000000000", "body.extras[0].value"),
        ("E0040102", "body.extras[0].value"),
        ("E0", "body.extras[0].length"),
    ] {
        let error = decode_body(0x0200, None, &hex(&format!("{BASE}{tail}"))).unwrap_err();
        assert_eq!(error.path.as_deref(), Some(path));
        assert!(error.raw_hex.is_some());
    }
    let mut invalid = hex(BASE);
    invalid[8..12].copy_from_slice(&90_000_001u32.to_be_bytes());
    assert_eq!(
        decode_body(0x0200, None, &invalid)
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.latitude")
    );
    let mut invalid_time = hex(BASE);
    invalid_time[23] = 0x13;
    assert_eq!(
        decode_body(0x0200, None, &invalid_time)
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.time.month")
    );
    let MessageBody::Position(mut position) = decode_body(0x0200, None, &hex(BASE)).unwrap().body
    else {
        panic!()
    };
    position.extras.push(LocationExtra {
        id: 0xe0,
        value: vec![0; 256].into(),
    });
    assert!(encode_body(ProtocolVersion::V2013, &MessageBody::Position(position)).is_err());
}
