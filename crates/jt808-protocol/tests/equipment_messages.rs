//! Fixed expectations laid out from the 0107 and 8300 body tables.
//! Attribute manufacturer is BYTE[5]; registration has its own width table.
use jt808_protocol::*;
fn hex(s: &str) -> Vec<u8> {
    s.parse::<HexBytes>().unwrap().into_bytes()
}

#[test]
fn fixed_attribute_bodies_and_unsupported_2011() {
    let value = TerminalProperties {
        terminal_type: 0x101,
        manufacturer: hex("3132333435").into(),
        terminal_model: hex("4142").into(),
        terminal_id: hex("30303030303031").into(),
        iccid: "89860012345678901234".into(),
        hardware_version: "H".into(),
        firmware_version: "中文".into(),
        gnss: 15,
        communication: 128,
    };
    let cases = [
        (
            ProtocolVersion::V2013,
            concat!(
                "01013132333435",
                "4142000000000000000000000000000000000000",
                "30303030303031",
                "89860012345678901234",
                "014804D6D0CEC40F80"
            ),
        ),
        (
            ProtocolVersion::V2019,
            concat!(
                "01013132333435",
                "414200000000000000000000000000000000000000000000000000000000",
                "303030303030310000000000000000000000000000000000000000000000",
                "89860012345678901234",
                "014804D6D0CEC40F80"
            ),
        ),
    ];
    for (version, expected) in cases {
        let expected = hex(expected);
        assert_eq!(
            encode_body(version, &MessageBody::PropertiesReply(value.clone())).unwrap(),
            expected
        );
        let decoded = decode_body(0x0107, Some(version), &expected).unwrap();
        let MessageBody::PropertiesReply(props) = &decoded.body else {
            panic!()
        };
        assert_eq!(props.iccid, value.iccid);
        assert_eq!(props.firmware_version, "中文");
        assert_eq!(props.gnss, 15);
        assert_eq!(encode_body(version, &decoded.body).unwrap(), expected);
        assert!(decode_body(0x8107, Some(version), &[]).is_ok());
        assert!(decode_body(0x8107, Some(version), &[0]).is_err());
        for len in 0..expected.len() {
            assert!(decode_body(0x0107, Some(version), &expected[..len]).is_err());
        }
    }
    for body in [
        MessageBody::QueryProperties,
        MessageBody::PropertiesReply(value),
    ] {
        assert_eq!(
            encode_body(ProtocolVersion::V2011, &body)
                .unwrap_err()
                .category,
            ErrorCategory::UnsupportedMessage
        );
        assert_eq!(
            decode_body(body.message_id(), Some(ProtocolVersion::V2011), &[])
                .unwrap_err()
                .category,
            ErrorCategory::UnsupportedMessage
        );
    }
    assert_eq!(
        decode_body(0x0107, None, &[]).unwrap_err().category,
        ErrorCategory::VersionConflict
    );
}

#[test]
fn fixed_text_preserves_edition_flags_and_2019_type() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let modern = version == ProtocolVersion::V2019;
        let body = MessageBody::Text(TextMessage {
            flags: 0xa5,
            text_type: modern.then_some(2),
            text: "中文".into(),
        });
        let expected = hex(if modern { "A502D6D0CEC4" } else { "A5D6D0CEC4" });
        assert_eq!(encode_body(version, &body).unwrap(), expected);
        assert_eq!(
            decode_body(0x8300, Some(version), &expected).unwrap().body,
            body
        );
        let wrong = MessageBody::Text(TextMessage {
            flags: 0,
            text_type: (!modern).then_some(0),
            text: "abc".into(),
        });
        assert_eq!(
            encode_body(version, &wrong).unwrap_err().path.as_deref(),
            Some("body.textType")
        );
    }
    assert!(decode_body(0x8300, Some(ProtocolVersion::V2019), &[0]).is_err());
    assert!(decode_body(0x8300, Some(ProtocolVersion::V2013), &[0, 0x81]).is_err());
    let invalid = MessageBody::Text(TextMessage {
        flags: 0,
        text_type: None,
        text: "😀".into(),
    });
    assert_eq!(
        encode_body(ProtocolVersion::V2013, &invalid)
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.text")
    );
}
