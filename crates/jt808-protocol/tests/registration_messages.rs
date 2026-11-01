//! JT/T 808 terminal registration/authentication body tables, laid out manually.
//! Fixed expected widths are independent of the codec's widths() helper.
use jt808_protocol::*;

fn hex(s: &str) -> Vec<u8> {
    s.parse::<HexBytes>().unwrap().into_bytes()
}
fn registration() -> Registration {
    Registration {
        province_id: 31,
        city_id: 1,
        manufacturer: hex("3132333435").into(),
        terminal_model: hex("4142").into(),
        terminal_id: hex("30303030303031").into(),
        plate_color: 1,
        vehicle_identification: "中文".into(),
    }
}

#[test]
fn independently_padded_registration_widths() {
    let cases = [
        (
            ProtocolVersion::V2011,
            concat!(
                "001F0001",
                "3132333435",
                "4142000000000000",
                "30303030303031",
                "01D6D0CEC4"
            ),
        ),
        (
            ProtocolVersion::V2013,
            concat!(
                "001F0001",
                "3132333435",
                "4142000000000000000000000000000000000000",
                "30303030303031",
                "01D6D0CEC4"
            ),
        ),
        (
            ProtocolVersion::V2019,
            concat!(
                "001F0001",
                "3132333435000000000000",
                "414200000000000000000000000000000000000000000000000000000000",
                "303030303030310000000000000000000000000000000000000000000000",
                "01D6D0CEC4"
            ),
        ),
    ];
    for (version, expected) in cases {
        let expected = hex(expected);
        assert_eq!(
            encode_body(version, &MessageBody::Registration(registration())).unwrap(),
            expected
        );
        let decoded = decode_body(0x0100, Some(version), &expected).unwrap();
        let MessageBody::Registration(value) = &decoded.body else {
            panic!()
        };
        assert_eq!(value.vehicle_identification, "中文");
        assert_eq!(encode_body(version, &decoded.body).unwrap(), expected);
        assert_eq!(
            decoded.fields.last().unwrap().path,
            "body.vehicleIdentification"
        );
        for cut in [0, 3, expected.len() - 6] {
            assert!(decode_body(0x0100, Some(version), &expected[..cut]).is_err());
        }
    }
    assert_eq!(
        decode_body(0x0100, None, &[]).unwrap_err().category,
        ErrorCategory::VersionConflict
    );
    let mut value = registration();
    value.terminal_model = vec![0x41; 9].into();
    assert_eq!(
        encode_body(
            ProtocolVersion::V2011,
            &MessageBody::Registration(value.clone())
        )
        .unwrap_err()
        .path
        .as_deref(),
        Some("body.terminalModel")
    );
    assert!(encode_body(ProtocolVersion::V2013, &MessageBody::Registration(value)).is_ok());
}

#[test]
fn fixed_registration_results() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        for (body, expected) in [
            (
                RegistrationAck {
                    reply_serial_number: 0x1234,
                    result: 0,
                    authentication_code: Some("abc".into()),
                },
                hex("123400616263"),
            ),
            (
                RegistrationAck {
                    reply_serial_number: 0x1234,
                    result: 1,
                    authentication_code: None,
                },
                hex("123401"),
            ),
        ] {
            let body = MessageBody::RegistrationAck(body);
            assert_eq!(encode_body(version, &body).unwrap(), expected);
            assert_eq!(
                decode_body(0x8100, Some(version), &expected).unwrap().body,
                body
            );
        }
        let invalid = RegistrationAck {
            reply_serial_number: 1,
            result: 1,
            authentication_code: Some("secret".into()),
        };
        assert!(encode_body(version, &MessageBody::RegistrationAck(invalid)).is_err());
        assert!(decode_body(0x8100, Some(version), &hex("00010141")).is_err());
    }
}

#[test]
fn fixed_authentication_with_2019_length_and_identity() {
    let legacy = MessageBody::Authentication(Authentication {
        authentication_code: "中文".into(),
        imei: None,
        software_version: None,
    });
    for version in [ProtocolVersion::V2011, ProtocolVersion::V2013] {
        assert_eq!(encode_body(version, &legacy).unwrap(), hex("D6D0CEC4"));
        assert_eq!(
            decode_body(0x0102, Some(version), &hex("D6D0CEC4"))
                .unwrap()
                .body,
            legacy
        );
    }
    let modern = MessageBody::Authentication(Authentication {
        authentication_code: "中文".into(),
        imei: Some("123456789012345".into()),
        software_version: Some("v1".into()),
    });
    let expected = hex(concat!(
        "04D6D0CEC4",
        "313233343536373839303132333435",
        "7631000000000000000000000000000000000000"
    ));
    assert_eq!(
        encode_body(ProtocolVersion::V2019, &modern).unwrap(),
        expected
    );
    assert_eq!(
        decode_body(0x0102, Some(ProtocolVersion::V2019), &expected)
            .unwrap()
            .body,
        modern
    );
    assert!(encode_body(ProtocolVersion::V2013, &modern).is_err());
    assert!(encode_body(ProtocolVersion::V2019, &legacy).is_err());
    for len in 0..expected.len() {
        assert!(decode_body(0x0102, Some(ProtocolVersion::V2019), &expected[..len]).is_err());
    }
    let mut bad_imei = expected.clone();
    bad_imei[5] = b'A';
    assert_eq!(
        decode_body(0x0102, Some(ProtocolVersion::V2019), &bad_imei)
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.imei")
    );
    let too_long = MessageBody::Authentication(Authentication {
        authentication_code: "中".repeat(128),
        imei: Some("123456789012345".into()),
        software_version: Some("v1".into()),
    });
    assert_eq!(
        encode_body(ProtocolVersion::V2019, &too_long)
            .unwrap_err()
            .path
            .as_deref(),
        Some("body.authenticationCode")
    );
}
