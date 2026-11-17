mod common;
use common::*;
use jt808_client::*;
use jt808_protocol::*;
use std::{
    collections::{HashMap, HashSet},
    net::SocketAddr,
    time::Duration,
};
use tokio::net::{TcpListener, UdpSocket};

fn config(version: ProtocolVersion, remote: SocketAddr) -> TerminalConfig {
    TerminalConfig::new(
        version,
        PhoneNumber::new("13800000001").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, remote),
    )
}

#[tokio::test]
async fn automatic_tcp_handshake_uses_registration_code_and_emits_lifecycle_for_each_version() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut terminal =
            Terminal::start(config(version, listener.local_addr().unwrap())).unwrap();
        let control = terminal.control();
        let mut events = terminal.events();
        let (stream, _) = listener.accept().await.unwrap();
        let mut peer = Peer::new(stream, version);
        let registration = peer.next().await;
        assert!(matches!(body(&registration), MessageBody::Registration(_)));
        peer.reply(
            &registration,
            MessageBody::RegistrationAck(RegistrationAck {
                reply_serial_number: registration.header.header.serial_number,
                result: 0,
                authentication_code: Some("per-terminal-secret".into()),
            }),
        )
        .await;
        let authentication = peer.next().await;
        let MessageBody::Authentication(auth) = body(&authentication) else {
            panic!()
        };
        assert_eq!(auth.authentication_code, "per-terminal-secret");
        assert_eq!(auth.imei.is_some(), version == ProtocolVersion::V2019);
        peer.reply(&authentication, ack(&authentication, 0)).await;
        let snapshot = control
            .wait_state(TerminalState::Online, Duration::from_secs(2))
            .await
            .unwrap();
        assert!(snapshot.authentication_cached);
        assert_eq!(snapshot.pending_requests, 0);
        // 已完成请求的空闲连接不再周期性发布没有变化的快照。
        tokio::time::sleep(Duration::from_millis(10)).await;
        let mut snapshots = control.snapshots();
        snapshots.borrow_and_update();
        assert!(
            tokio::time::timeout(Duration::from_millis(160), snapshots.changed())
                .await
                .is_err()
        );
        let mut states = Vec::new();
        while let Ok(event) = events.try_recv() {
            if let TerminalEvent::StateChanged(snapshot) = event {
                states.push(snapshot.state);
            }
        }
        assert_eq!(
            states,
            [
                TerminalState::Connecting,
                TerminalState::EndpointReady,
                TerminalState::Registering,
                TerminalState::Registered,
                TerminalState::Authenticating,
                TerminalState::Online
            ]
        );
        terminal.stop().await.unwrap();
        assert_eq!(control.snapshot().state, TerminalState::Stopped);
    }
}

#[tokio::test]
async fn registration_rejection_and_timeout_never_report_online() {
    for reject in [true, false] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut config = config(ProtocolVersion::V2013, listener.local_addr().unwrap());
        config.limits.response_timeout = Duration::from_millis(40);
        let mut terminal = Terminal::start(config).unwrap();
        let control = terminal.control();
        let (stream, _) = listener.accept().await.unwrap();
        let mut peer = Peer::new(stream, ProtocolVersion::V2013);
        let registration = peer.next().await;
        if reject {
            peer.reply(
                &registration,
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: registration.header.header.serial_number,
                    result: 1,
                    authentication_code: None,
                }),
            )
            .await;
        }
        let error = control
            .wait_state(TerminalState::Online, Duration::from_secs(1))
            .await
            .unwrap_err();
        assert_eq!(
            error.category,
            if reject {
                ErrorCategory::BusinessFailure
            } else {
                ErrorCategory::Timeout
            }
        );
        assert_eq!(control.snapshot().state, TerminalState::Failed);
        assert!(!control.snapshot().authentication_cached);
        terminal.stop().await.unwrap();
    }
}

#[tokio::test]
async fn preset_code_authenticates_directly_and_rejection_is_visible() {
    for result in [0, 1] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut config = config(ProtocolVersion::V2019, listener.local_addr().unwrap());
        config.authentication_code = Some("cached-code".into());
        let mut terminal = Terminal::start(config).unwrap();
        let control = terminal.control();
        let (stream, _) = listener.accept().await.unwrap();
        let mut peer = Peer::new(stream, ProtocolVersion::V2019);
        let request = peer.next().await;
        let MessageBody::Authentication(auth) = body(&request) else {
            panic!("must not register when a code is supplied")
        };
        assert_eq!(auth.authentication_code, "cached-code");
        peer.reply(&request, ack(&request, result)).await;
        let outcome = control
            .wait_state(TerminalState::Online, Duration::from_secs(1))
            .await;
        if result == 0 {
            assert!(outcome.is_ok());
        } else {
            assert_eq!(
                outcome.unwrap_err().category,
                ErrorCategory::BusinessFailure
            );
        }
        terminal.stop().await.unwrap();
    }
}

#[tokio::test]
async fn manual_mode_sends_only_requested_messages_and_never_auto_authenticates() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(ProtocolVersion::V2013, listener.local_addr().unwrap());
    config.mode = TerminalMode::Manual;
    let registration_body = config.registration.clone();
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    let (stream, _) = listener.accept().await.unwrap();
    let mut peer = Peer::new(stream, ProtocolVersion::V2013);
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(25), peer.next())
            .await
            .is_err()
    );
    let ticket = control.send(MessageBody::Heartbeat).await.unwrap();
    let request = peer.next().await;
    assert_eq!(request.header.header.message_id, 0x0002);
    peer.reply(&request, ack(&request, 0)).await;
    let response = ticket.wait().await.unwrap();
    assert_eq!(response.original_message_id, 0x0002);
    assert_eq!(control.snapshot().state, TerminalState::EndpointReady);
    let ticket = control
        .send(MessageBody::Registration(registration_body))
        .await
        .unwrap();
    let request = peer.next().await;
    peer.reply(
        &request,
        MessageBody::RegistrationAck(RegistrationAck {
            reply_serial_number: request.header.header.serial_number,
            result: 0,
            authentication_code: Some("manual-code".into()),
        }),
    )
    .await;
    ticket.wait().await.unwrap();
    control
        .wait_state(TerminalState::Registered, Duration::from_secs(1))
        .await
        .unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(25), peer.next())
            .await
            .is_err()
    );
    terminal.stop().await.unwrap();
}

#[tokio::test]
async fn mixed_udp_terminals_keep_distinct_endpoints_versions_and_authentication_codes() {
    let peer = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let mut terminals = Vec::new();
    let mut versions = HashMap::new();
    for (index, version) in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ]
    .into_iter()
    .enumerate()
    {
        let phone = PhoneNumber::new(format!("1380000000{}", index + 1)).unwrap();
        versions.insert(phone.logical().to_owned(), version);
        terminals.push(
            Terminal::start(TerminalConfig::new(
                version,
                phone,
                TransportConfig::new(TransportProtocol::Udp, peer.local_addr().unwrap()),
            ))
            .unwrap(),
        );
    }
    let mut addresses = HashSet::new();
    let mut codes = HashMap::new();
    let mut buffer = [0; 4096];
    for _ in 0..6 {
        let (len, addr) = tokio::time::timeout(Duration::from_secs(2), peer.recv_from(&mut buffer))
            .await
            .unwrap()
            .unwrap();
        let first = decode_frame(&buffer[..len], Default::default()).unwrap();
        let version = versions[first.header.header.phone_number.logical()];
        let request = decode_frame(
            &buffer[..len],
            DecodeOptions {
                version: Some(version),
                ..Default::default()
            },
        )
        .unwrap();
        addresses.insert(addr);
        let response = match body(&request) {
            MessageBody::Registration(_) => {
                let code = format!("code-{}", request.header.header.phone_number.logical());
                codes.insert(addr, code.clone());
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: request.header.header.serial_number,
                    result: 0,
                    authentication_code: Some(code),
                })
            }
            MessageBody::Authentication(auth) => {
                assert_eq!(auth.authentication_code, codes[&addr]);
                ack(&request, 0)
            }
            _ => panic!(),
        };
        let h = FrameHeader::new(
            version,
            response.message_id(),
            request.header.header.phone_number.clone(),
            0xfffe,
        );
        let wire = encode_message(&h, &response, 1023).unwrap();
        peer.send_to(&wire[0], addr).await.unwrap();
    }
    assert_eq!(addresses.len(), 3);
    for terminal in &mut terminals {
        terminal
            .control()
            .wait_state(TerminalState::Online, Duration::from_secs(1))
            .await
            .unwrap();
        terminal.stop().await.unwrap();
    }
}
