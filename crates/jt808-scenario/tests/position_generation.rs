use jt808_client::{TerminalConfig, TerminalData, TransportConfig, TransportProtocol};
use jt808_protocol::*;
use jt808_scenario::*;

fn settings() -> PositionGeneration {
    let mut base = TerminalData::default().position;
    base.latitude = 31_230_400;
    base.longitude = 121_473_700;
    base.status = 3;
    let mut settings = PositionGeneration::single(base);
    settings.latitude_step = 10;
    settings.longitude_step = -20;
    settings.seconds_step = 2;
    settings
}
fn generation() -> GenerationConfig {
    GenerationConfig {
        fixed_time: Some("2026-01-01T00:00:00Z".into()),
        seed: Some("0".into()),
        timezone: "+08:00".into(),
    }
}
#[test]
fn fixed_business_time_coordinates_and_alternating_extras_have_independent_expected_values() {
    let mut settings = settings();
    settings.count = 3;
    settings.batch_kind = Some(BatchLocationType::BlindArea);
    settings.extra_sets = vec![
        vec![LocationExtra {
            id: 1,
            value: vec![0, 0, 0, 10].into(),
        }],
        vec![LocationExtra {
            id: 0xe1,
            value: vec![0x7e, 0x7d].into(),
        }],
    ];
    let mut generator = PositionGenerator::new(
        settings,
        ProtocolVersion::V2019,
        &generation(),
        "00000000000000000001",
    )
    .unwrap();
    let MessageBody::BatchLocation(first) = generator.next_message().unwrap() else {
        panic!()
    };
    assert_eq!(first.kind, BatchLocationType::BlindArea);
    assert_eq!(first.records.len(), 3);
    for (index, record) in first.records.iter().enumerate() {
        assert_eq!(record.latitude, 31_230_400 + index as u32 * 10);
        assert_eq!(record.longitude, 121_473_700 - index as u32 * 20);
        assert_eq!(
            record.time,
            BcdDateTime::new(2026, 1, 1, 8, 0, index as u8 * 2).unwrap()
        );
        assert_eq!(record.extras[0].id, if index == 1 { 0xe1 } else { 1 });
    }
    let MessageBody::BatchLocation(second) = generator.next_message().unwrap() else {
        panic!()
    };
    assert_eq!(second.records[0].latitude, 31_230_430);
    assert_eq!(
        second.records[0].time,
        BcdDateTime::new(2026, 1, 1, 8, 0, 6).unwrap()
    );
    assert_eq!(second.records[0].extras[0].id, 0xe1);
}
#[test]
fn seeded_jitter_matches_splitmix64_known_values_and_replays_without_wall_clock_input() {
    let mut config = settings();
    config.jitter = 10;
    let mut first =
        PositionGenerator::new(config.clone(), ProtocolVersion::V2013, &generation(), "").unwrap();
    let mut replay = first.clone();
    let MessageBody::Position(position) = first.next_message().unwrap() else {
        panic!()
    };
    // SplitMix64(0)=E220A8397B1DCDAF, SplitMix64(1)=910A2DEC89025CC1.
    assert_eq!(position.latitude, 31_230_406);
    assert_eq!(position.longitude, 121_473_692);
    assert_eq!(
        MessageBody::Position(position),
        replay.next_message().unwrap()
    );
    for _ in 0..5 {
        assert_eq!(
            first.next_message().unwrap(),
            replay.next_message().unwrap()
        );
    }
    let mut different = generation();
    different.seed = Some("1".into());
    let mut different =
        PositionGenerator::new(config, ProtocolVersion::V2013, &different, "").unwrap();
    assert_ne!(
        different.next_message().unwrap(),
        PositionGenerator::new(settings(), ProtocolVersion::V2013, &generation(), "")
            .unwrap()
            .next_message()
            .unwrap()
    );
}
#[test]
fn invalid_count_timezone_seed_version_record_length_and_budget_fail_preflight() {
    for count in [0, 65536] {
        let mut config = settings();
        config.batch_kind = Some(BatchLocationType::Normal);
        config.count = count;
        assert!(
            PositionGenerator::new(config, ProtocolVersion::V2013, &generation(), "1").is_err()
        );
    }
    for config in [
        GenerationConfig {
            timezone: "Asia/Shanghai".into(),
            ..generation()
        },
        GenerationConfig {
            timezone: "+08:99".into(),
            ..generation()
        },
        GenerationConfig {
            seed: Some("18446744073709551616".into()),
            ..generation()
        },
        GenerationConfig {
            fixed_time: Some("2026-01-01T00:00:00".into()),
            ..generation()
        },
    ] {
        assert!(PositionGenerator::new(settings(), ProtocolVersion::V2013, &config, "1").is_err());
    }
    let mut config = settings();
    config.batch_kind = Some(BatchLocationType::Normal);
    assert_eq!(
        PositionGenerator::new(config.clone(), ProtocolVersion::V2011, &generation(), "1")
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedMessage
    );
    config.base.extras = vec![
        LocationExtra {
            id: 0xe1,
            value: vec![0; 255].into()
        };
        260
    ];
    assert!(
        PositionGenerator::new(config, ProtocolVersion::V2013, &generation(), "1")
            .unwrap_err()
            .message
            .contains("WORD")
    );
    let mut config = settings();
    config.max_body_bytes = 27;
    assert!(
        PositionGenerator::new(config, ProtocolVersion::V2013, &generation(), "1")
            .unwrap_err()
            .message
            .contains("budget")
    );
}
#[test]
fn builtins_cover_all_versions_and_reject_legacy_batch_before_networking() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let terminal = TerminalConfig::new(
            version,
            PhoneNumber::new("1").unwrap(),
            TransportConfig::new(TransportProtocol::Tcp, "127.0.0.1:1".parse().unwrap()),
        );
        let inputs = terminal_variables(&terminal, &generation()).unwrap();
        let scene = builtin_scenario(
            "register-location",
            &terminal,
            &BuiltinScenarioOptions::default(),
        )
        .unwrap();
        prepare_scenario(&scene, version, inputs.clone()).unwrap();
        for name in ["batch-location-normal", "batch-location-blind"] {
            let scene = builtin_scenario(
                name,
                &terminal,
                &BuiltinScenarioOptions {
                    batch_size: 20,
                    ..Default::default()
                },
            );
            if version == ProtocolVersion::V2011 {
                assert_eq!(
                    scene.unwrap_err().category,
                    ErrorCategory::UnsupportedMessage
                );
            } else {
                prepare_scenario(&scene.unwrap(), version, inputs.clone()).unwrap();
            }
        }
    }
}
