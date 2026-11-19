#[path = "../../jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;
use common::{Peer, ack, body};
use jt808_client::*;
use jt808_protocol::*;
use jt808_scenario::*;
use std::time::Duration;
use tokio::net::TcpListener;

#[test]
fn terminal_event_queue_is_independent_of_run_history_budget() {
    let mut profile: Profile =
        serde_json::from_str(include_str!("../../../examples/load/single-2013.json")).unwrap();
    for retention in [1, 8, 10_000, 1_000_000] {
        profile.limits.event_retention = retention;
        for version in [
            ProtocolVersion::V2011,
            ProtocolVersion::V2013,
            ProtocolVersion::V2019,
        ] {
            for transport in [Transport::Tcp, Transport::Udp] {
                let server = ServerAddress {
                    transport,
                    host: "127.0.0.1".into(),
                    port: 7611,
                };
                let mut config = terminal_config(
                    &profile,
                    &server,
                    version,
                    PhoneNumber::new("13800000001").unwrap(),
                    "127.0.0.1:7611".parse().unwrap(),
                )
                .unwrap();
                assert_eq!(config.limits.event_capacity, 64);
                assert_eq!(
                    config.limits.max_inflight_requests,
                    profile.limits.max_inflight_requests as usize
                );
                config.validate().unwrap();
            }
        }
    }
}

#[tokio::test]
async fn three_versions_and_both_batch_types_complete_handshake_and_deterministic_generation() {
    for (version, name) in [
        (ProtocolVersion::V2011, "register-location"),
        (ProtocolVersion::V2013, "register-location"),
        (ProtocolVersion::V2019, "register-location"),
        (ProtocolVersion::V2013, "batch-location-normal"),
        (ProtocolVersion::V2019, "batch-location-blind"),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let config = TerminalConfig::new(
            version,
            PhoneNumber::new("000000000001").unwrap(),
            TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
        );
        let mut position = PositionGeneration::single(config.initial_data.position.clone());
        position.base.latitude = 30_000_000;
        position.latitude_step = 10;
        position.seconds_step = 2;
        let options = BuiltinScenarioOptions {
            heartbeat_interval: "30ms".parse().unwrap(),
            location_interval: "20ms".parse().unwrap(),
            response_timeout: "100ms".parse().unwrap(),
            batch_size: 20,
            position: Some(position),
        };
        let scene = builtin_scenario(name, &config, &options).unwrap();
        let generation = GenerationConfig {
            fixed_time: Some("2026-01-01T00:00:00Z".into()),
            ..Default::default()
        };
        let prepared = prepare_scenario(
            &scene,
            version,
            terminal_variables(&config, &generation).unwrap(),
        )
        .unwrap();
        let server = tokio::spawn(async move {
            let mut peer = Peer::new(listener.accept().await.unwrap().0, version);
            let request = peer.next().await;
            assert_eq!(request.header.header.message_id, 0x0100);
            peer.reply(
                &request,
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: request.header.header.serial_number,
                    result: 0,
                    authentication_code: Some("per-terminal".into()),
                }),
            )
            .await;
            let request = peer.next().await;
            let MessageBody::Authentication(auth) = body(&request) else {
                panic!()
            };
            assert_eq!(auth.authentication_code, "per-terminal");
            if version == ProtocolVersion::V2019 {
                assert_eq!(auth.imei.as_deref(), Some("000000000000000"));
            }
            peer.reply(&request, ack(&request, 0)).await;
            let mut batches = 0;
            let mut beats = 0;
            let mut positions = Vec::new();
            while let Some(request) = peer.next_or_closed().await {
                match body(&request) {
                    MessageBody::Heartbeat => beats += 1,
                    MessageBody::Position(position) => positions.push(position),
                    MessageBody::BatchLocation(batch) => {
                        assert_eq!(batch.records.len(), 20);
                        assert_eq!(
                            batch.kind,
                            if name == "batch-location-normal" {
                                BatchLocationType::Normal
                            } else {
                                BatchLocationType::BlindArea
                            }
                        );
                        batches += 1;
                        positions.extend(batch.records);
                    }
                    other => panic!("unexpected {other:?}"),
                }
                peer.reply(&request, ack(&request, 0)).await;
            }
            (batches, beats, positions)
        });
        let report = ScenarioExecution::start(
            prepared,
            config,
            ExecutionOptions {
                duration: Duration::from_millis(120),
                shutdown_grace: Duration::from_millis(100),
                ..Default::default()
            },
        )
        .unwrap()
        .wait()
        .await
        .unwrap();
        assert_eq!(report.terminal.outcome, RunOutcome::Passed, "{report:?}");
        let (batches, beats, positions) = server.await.unwrap();
        assert!(beats >= 2 && positions.len() >= 3);
        if name != "register-location" {
            assert!(batches >= 3);
        }
        for (index, position) in positions.iter().enumerate() {
            assert_eq!(position.latitude, 30_000_000 + index as u32 * 10);
            let seconds = index as u64 * 2;
            assert_eq!(
                position.time,
                BcdDateTime::new(2026, 1, 1, 8, (seconds / 60) as u8, (seconds % 60) as u8)
                    .unwrap()
            );
        }
    }
}
