//! Independent JT/T 808 parameter layouts: BYTE count, DWORD ID, BYTE length, value.
use jt808_protocol::*;
fn hex(s: &str) -> Vec<u8> {
    s.parse::<HexBytes>().unwrap().into_bytes()
}
const PARAMETERS: &str = "0300000001040000001E0000001304D6D0CEC4FEEDBEEF027D7E";

#[test]
fn fixed_set_reply_and_query_across_versions() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let decoded = decode_body(0x8103, Some(version), &hex(PARAMETERS)).unwrap();
        let MessageBody::SetParameters(value) = &decoded.body else {
            panic!()
        };
        assert_eq!(
            value.items[0].parsed().unwrap(),
            Some(ParameterValue::Seconds(30))
        );
        assert_eq!(
            value.items[1].parsed().unwrap(),
            Some(ParameterValue::ServerAddress("中文".into()))
        );
        assert_eq!(value.items[2].id, 0xfeedbeef);
        assert_eq!(value.items[2].parsed().unwrap(), None);
        assert_eq!(value.items[2].value.as_bytes(), &[0x7d, 0x7e]);
        assert_eq!(
            encode_body(version, &decoded.body).unwrap(),
            hex(PARAMETERS)
        );
        let reply = MessageBody::ParameterReply(ParameterReply {
            reply_serial_number: 0x1234,
            items: value.items.clone(),
        });
        let expected = hex(&format!("1234{PARAMETERS}"));
        assert_eq!(encode_body(version, &reply).unwrap(), expected);
        assert_eq!(
            decode_body(0x0104, Some(version), &expected).unwrap().body,
            reply
        );
        assert!(
            encode_body(version, &MessageBody::QueryParameters)
                .unwrap()
                .is_empty()
        );
        assert!(decode_body(0x8104, Some(version), &[]).is_ok());
        assert!(decode_body(0x8104, Some(version), &[0]).is_err());
    }
    let query = MessageBody::QuerySpecificParameters(SpecificParameterQuery { ids: vec![1, 0x29] });
    for version in [ProtocolVersion::V2013, ProtocolVersion::V2019] {
        assert_eq!(
            encode_body(version, &query).unwrap(),
            hex("020000000100000029")
        );
        assert_eq!(
            decode_body(0x8106, Some(version), &hex("020000000100000029"))
                .unwrap()
                .body,
            query
        );
    }
    assert_eq!(
        encode_body(ProtocolVersion::V2011, &query)
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedMessage
    );
    assert_eq!(
        decode_body(0x8106, Some(ProtocolVersion::V2011), &[0])
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedMessage
    );
    assert_eq!(
        decode_body(0x8106, None, &[0]).unwrap_err().category,
        ErrorCategory::VersionConflict
    );
}

#[test]
fn every_known_numeric_parameter_uses_exact_dword_width() {
    for id in [1, 2, 3, 4, 5, 0x18, 0x19, 0x29] {
        let item = Parameter {
            id,
            value: hex("0000002A").into(),
        };
        let expected = match id {
            3 | 5 => ParameterValue::RetryCount(42),
            0x18 | 0x19 => ParameterValue::Port(42),
            _ => ParameterValue::Seconds(42),
        };
        assert_eq!(item.parsed().unwrap(), Some(expected));
        for len in [0, 1, 2, 3, 5] {
            let bad = Parameter {
                id,
                value: vec![0; len].into(),
            };
            assert_eq!(
                encode_body(
                    ProtocolVersion::V2013,
                    &MessageBody::SetParameters(ParameterList { items: vec![bad] })
                )
                .unwrap_err()
                .path
                .as_deref(),
                Some("body.items[0].value")
            );
        }
    }
}

#[test]
fn limits_counts_and_unknown_order_are_preserved() {
    let item = Parameter {
        id: 0xf0000000,
        value: vec![0; 255].into(),
    };
    let body = MessageBody::SetParameters(ParameterList {
        items: vec![item.clone(); 255],
    });
    let encoded = encode_body(ProtocolVersion::V2013, &body).unwrap();
    assert_eq!(decode_body(0x8103, None, &encoded).unwrap().body, body);
    assert!(
        encode_body(
            ProtocolVersion::V2013,
            &MessageBody::SetParameters(ParameterList {
                items: vec![item; 256]
            })
        )
        .is_err()
    );
    let bad = Parameter {
        id: 0xf0000000,
        value: vec![0; 256].into(),
    };
    assert!(
        encode_body(
            ProtocolVersion::V2013,
            &MessageBody::SetParameters(ParameterList { items: vec![bad] })
        )
        .is_err()
    );
    for input in [
        "0200000001040000001E",
        "0100000001040000001E00",
        "010000000103000000",
        "01000000130181",
    ] {
        assert!(decode_body(0x8103, None, &hex(input)).is_err());
    }
}
