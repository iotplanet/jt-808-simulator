use jt808_protocol::*;
use jt808_testkit::*;
use serde_json::json;
use xtream_adapter::*;

fn catalog() -> Catalog {
    Catalog::from_options(json!({"defaultTerminalId":"unused","classMetadata":[
        {"targetClass":"reference.BuiltinMessage0002","messageId":2},
        {"targetClass":"reference.BuiltinMessage0100AllInOne","messageId":256},
        {"targetClass":"reference.BuiltinMessage0200","messageId":512},
        {"targetClass":"reference.BuiltinMessage0704","messageId":1796},
        {"targetClass":"reference.BuiltinMessage8300V2019","messageId":33536},
        {"targetClass":"reference.UnknownCustomEntity","messageId":33027}
    ]}))
    .unwrap()
}
#[test]
fn discovered_known_entities_are_versioned_and_unknown_classes_do_not_become_capabilities() {
    let catalog = catalog();
    assert!(
        catalog
            .binding(ProtocolVersion::V2011, 0x0704, true)
            .is_err()
    );
    assert!(
        catalog
            .binding(ProtocolVersion::V2019, 0x0704, true)
            .is_ok()
    );
    assert!(
        catalog
            .binding(ProtocolVersion::V2013, 0x8103, true)
            .is_err()
    );
    assert!(catalog.capabilities().limitations.len() >= 4);
    assert!(!catalog.capabilities().explicit_decode_version);
}
#[test]
fn every_phone_is_full_width_and_serial_zero_and_max_are_explicit() {
    for (version, phone, expected) in [
        (ProtocolVersion::V2011, "0001", "000000000001"),
        (ProtocolVersion::V2013, "13800000001", "013800000001"),
        (ProtocolVersion::V2019, "0001", "00000000000000000001"),
        (
            ProtocolVersion::V2019,
            "99999999999999999999",
            "99999999999999999999",
        ),
    ] {
        for serial in [0, u16::MAX] {
            let message = CodecMessage {
                header: FrameHeader::new(version, 2, PhoneNumber::new(phone).unwrap(), serial),
                body: MessageBody::Heartbeat,
                max_body_bytes_per_frame: 1023,
            };
            let request = catalog().encode_request(&message).unwrap();
            assert_eq!(request["terminalId"], expected);
            assert_eq!(request["flowId"], serial);
            assert_eq!(request["version"], format!("VERSION_{version}"));
            let public = serde_json::to_string(&message).unwrap();
            assert!(!public.contains("BuiltinMessage"));
        }
    }
}
#[test]
fn matrix_mapping_preserves_raw_units_calendar_and_nested_batch_records() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../examples/fixtures/message-matrix.json");
    for fixture in load_fixtures(path).unwrap() {
        let FixtureInput::Encode { message } = fixture.input else {
            continue;
        };
        let message: CodecMessage = serde_json::from_value(message).unwrap();
        if let Ok(dto) = mapping::to_entity(&message.body, fixture.version) {
            assert_eq!(
                mapping::body_length(&message.body, fixture.version).unwrap(),
                encode_body(fixture.version, &message.body).unwrap().len(),
                "{}",
                fixture.name
            );
            if let MessageBody::Registration(registration) = message.body {
                assert_eq!(
                    dto["manufacturerId"]
                        .as_str()
                        .unwrap()
                        .trim_end_matches('\0'),
                    decode_gbk(registration.manufacturer.as_bytes()).unwrap()
                );
                assert_eq!(
                    dto["terminalId"].as_str().unwrap().trim_end_matches('\0'),
                    decode_gbk(registration.terminal_id.as_bytes()).unwrap()
                );
            }
        }
    }
    let position:Position=serde_json::from_value(json!({"alarm":1,"status":2,"latitude":31000001,"longitude":121000001,"altitude":7,"speed":123,"direction":90,"time":{"year":2026,"month":1,"day":2,"hour":3,"minute":4,"second":5},"extras":[]})).unwrap();
    let body = MessageBody::BatchLocation(BatchLocation {
        kind: BatchLocationType::BlindArea,
        records: vec![position.clone(); 2],
    });
    let mapped = mapping::to_entity(&body, ProtocolVersion::V2019).unwrap();
    assert_eq!(mapped["type"], 1);
    assert_eq!(mapped["itemList"][1]["locationData"]["speed"], 123);
    assert_eq!(
        mapped["itemList"][0]["locationData"]["time"],
        "2026-01-02 03:04:05"
    );
    let mut message = CodecMessage {
        header: FrameHeader::new(
            ProtocolVersion::V2019,
            0x0704,
            PhoneNumber::new("1").unwrap(),
            7,
        ),
        body,
        max_body_bytes_per_frame: 30,
    };
    assert!(
        catalog()
            .encode_request(&message)
            .unwrap_err()
            .message
            .contains("flow IDs")
    );
    message.max_body_bytes_per_frame = 1023;
    assert!(catalog().encode_request(&message).is_ok());
    let mut extra = position;
    extra.extras.push(LocationExtra {
        id: 0xf0,
        value: vec![1].into(),
    });
    assert_eq!(
        mapping::to_entity(&MessageBody::Position(extra), ProtocolVersion::V2019)
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedMessage
    );
}
#[test]
fn java_string_fields_receive_exact_gbk_bytes_and_fixed_padding() {
    let body = MessageBody::Registration(Registration {
        province_id: 31,
        city_id: 1,
        manufacturer: vec![b'1'; 5].into(),
        terminal_model: vec![0xd6, 0xd0].into(),
        terminal_id: vec![b'7'].into(),
        plate_color: 1,
        vehicle_identification: "沪A".into(),
    });
    let dto = mapping::to_entity(&body, ProtocolVersion::V2019).unwrap();
    assert_eq!(dto["manufacturerId"], format!("11111{}", "\0".repeat(6)));
    assert_eq!(dto["terminalType"], format!("中{}", "\0".repeat(28)));
    assert_eq!(dto["terminalId"], format!("7{}", "\0".repeat(29)));
    let MessageBody::Registration(mut registration) = body else {
        unreachable!()
    };
    registration.manufacturer = vec![0xff].into();
    assert_eq!(
        mapping::to_entity(
            &MessageBody::Registration(registration),
            ProtocolVersion::V2019
        )
        .unwrap_err()
        .category,
        ErrorCategory::UnsupportedMessage
    );
}
