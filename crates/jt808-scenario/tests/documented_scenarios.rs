#[path = "../../jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;
use common::{Peer, ack, body};
use jt808_client::*;
use jt808_protocol::*;
use jt808_scenario::*;
use std::{path::Path, time::Duration};
use tokio::net::{TcpListener, UdpSocket};

fn response(frame: &DecodedFrame) -> MessageBody {
    match body(frame) {
        MessageBody::Registration(_) => MessageBody::RegistrationAck(RegistrationAck {
            reply_serial_number: frame.header.header.serial_number,
            result: 0,
            authentication_code: Some("doc-code".into()),
        }),
        MessageBody::Authentication(auth) => {
            assert_eq!(auth.authentication_code, "doc-code");
            ack(frame, 0)
        }
        MessageBody::BatchLocation(batch) => {
            assert_eq!(batch.records.len(), 20);
            assert_eq!(batch.kind, BatchLocationType::Normal);
            ack(frame, 0)
        }
        MessageBody::Position(position) => {
            assert_eq!(position.latitude, 31_230_400);
            ack(frame, 0)
        }
        MessageBody::Heartbeat => ack(frame, 0),
        other => panic!("unexpected {other:?}"),
    }
}
async fn execute(
    file: &str,
    version: ProtocolVersion,
    transport: TransportProtocol,
    address: std::net::SocketAddr,
) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../examples/scenarios")
        .join(file);
    let source: Scenario = read_document(&std::fs::read_to_string(path).unwrap()).unwrap();
    let config = TerminalConfig::new(
        version,
        PhoneNumber::new("000000000001").unwrap(),
        TransportConfig::new(transport, address),
    );
    let generation = GenerationConfig {
        fixed_time: Some("2026-01-01T00:00:00Z".into()),
        seed: Some("42".into()),
        ..Default::default()
    };
    let prepared = prepare_scenario(
        &source,
        version,
        terminal_variables(&config, &generation).unwrap(),
    )
    .unwrap();
    let report = ScenarioExecution::start(
        prepared,
        config,
        ExecutionOptions {
            duration: Duration::from_millis(100),
            shutdown_grace: Duration::from_millis(100),
            ..Default::default()
        },
    )
    .unwrap()
    .wait()
    .await
    .unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Passed, "{report:?}");
    assert!(report.snapshot.successful_requests >= 3);
}

#[tokio::test]
async fn documented_files_run_on_controlled_tcp_endpoints() {
    for (file, version) in [
        ("register-location.json", ProtocolVersion::V2011),
        ("register-location.json", ProtocolVersion::V2019),
        ("batch-location-normal.json", ProtocolVersion::V2013),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let mut peer = Peer::new(listener.accept().await.unwrap().0, version);
            while let Some(frame) = peer.next_or_closed().await {
                peer.reply(&frame, response(&frame)).await;
            }
        });
        execute(file, version, TransportProtocol::Tcp, address).await;
        server.await.unwrap();
    }
}

#[tokio::test]
async fn documented_files_run_on_controlled_udp_endpoints() {
    for (file, version) in [
        ("register-location.json", ProtocolVersion::V2013),
        ("batch-location-normal.json", ProtocolVersion::V2019),
    ] {
        let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let address = socket.local_addr().unwrap();
        let (stop, mut stopped) = tokio::sync::oneshot::channel::<()>();
        let server = tokio::spawn(async move {
            let mut buffer = vec![0; 65535];
            loop {
                let (length, remote) = tokio::select! { _=&mut stopped=>break,received=socket.recv_from(&mut buffer)=>received.unwrap() };
                let request = decode_frame(
                    &buffer[..length],
                    DecodeOptions {
                        version: Some(version),
                        ..Default::default()
                    },
                )
                .unwrap();
                let reply = response(&request);
                let header = FrameHeader::new(
                    version,
                    reply.message_id(),
                    request.header.header.phone_number.clone(),
                    0xe000,
                );
                for wire in encode_message(&header, &reply, 1023).unwrap() {
                    socket.send_to(&wire, remote).await.unwrap();
                }
            }
        });
        execute(file, version, TransportProtocol::Udp, address).await;
        stop.send(()).unwrap();
        server.await.unwrap();
    }
}
