mod common;
use common::*;
use jt808_client::*;
use jt808_protocol::*;
use std::time::Duration;
use tokio::net::TcpListener;

#[tokio::test]
async fn explicit_reconnect_policy_recovers_from_a_silent_handshake() {
    for policy in [ReconnectLimit::Finite(1), ReconnectLimit::Continuous] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut config = config(&listener);
        config.limits.reconnect_limit = Some(policy);
        config.limits.response_timeout = Duration::from_millis(20);
        config.limits.business_retries = 0;
        config.reconnect_authentication = ReconnectAuthentication::RegisterAgain;
        let mut terminal = Terminal::start(config).unwrap();
        let control = terminal.control();
        let mut silent = accepted(&listener).await;
        assert!(matches!(
            body(&silent.next().await),
            MessageBody::Registration(_)
        ));
        let mut recovered = accepted(&listener).await;
        register(&mut recovered, "after-timeout").await;
        let state = control
            .wait_state(TerminalState::Online, Duration::from_secs(1))
            .await
            .unwrap();
        assert_eq!(state.generation, "2");
        assert_eq!(state.reconnect_attempts, 1);
        terminal.stop().await.unwrap();
    }
}

#[tokio::test]
async fn continuous_reconnect_exceeds_legacy_limit_then_registers_again_and_can_cancel_backoff() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let mut config = config(&listener);
    config.limits.reconnect_attempts = 0;
    config.limits.reconnect_limit = Some(ReconnectLimit::Continuous);
    config.reconnect_authentication = ReconnectAuthentication::RegisterAgain;
    drop(listener);
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    tokio::time::timeout(Duration::from_secs(2), async {
        let mut states = control.snapshots();
        loop {
            if states.borrow_and_update().reconnect_attempts >= 6 {
                break;
            }
            states.changed().await.unwrap();
        }
    })
    .await
    .unwrap();
    let listener = TcpListener::bind(address).await.unwrap();
    let mut peer = accepted(&listener).await;
    register(&mut peer, "new-code").await;
    control
        .wait_state(TerminalState::Online, Duration::from_secs(1))
        .await
        .unwrap();
    drop(peer);
    let mut peer = accepted(&listener).await;
    register(&mut peer, "second-code").await;
    control
        .wait_state(TerminalState::Online, Duration::from_secs(1))
        .await
        .unwrap();
    drop(listener);
    drop(peer);
    control
        .wait_state(TerminalState::WaitingReconnect, Duration::from_secs(1))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(1), terminal.stop())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(control.snapshot().state, TerminalState::Stopped);
}

fn config(listener: &TcpListener) -> TerminalConfig {
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new("13800000001").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.limits.initial_backoff = Duration::from_millis(10);
    config.limits.max_backoff = Duration::from_millis(20);
    config.limits.reconnect_attempts = 2;
    config
}
async fn accepted(listener: &TcpListener) -> Peer {
    let (stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
        .await
        .unwrap()
        .unwrap();
    Peer::new(stream, ProtocolVersion::V2013)
}
async fn register(peer: &mut Peer, code: &str) {
    let registration = peer.next().await;
    assert!(matches!(body(&registration), MessageBody::Registration(_)));
    peer.reply(
        &registration,
        MessageBody::RegistrationAck(RegistrationAck {
            reply_serial_number: registration.header.header.serial_number,
            result: 0,
            authentication_code: Some(code.into()),
        }),
    )
    .await;
    authenticate(peer, code).await;
}
async fn authenticate(peer: &mut Peer, code: &str) {
    let request = peer.next().await;
    let MessageBody::Authentication(auth) = body(&request) else {
        panic!()
    };
    assert_eq!(auth.authentication_code, code);
    peer.reply(&request, ack(&request, 0)).await;
}

#[tokio::test]
async fn timed_out_requests_retry_identical_bytes_with_a_finite_limit() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.mode = TerminalMode::Manual;
    config.limits.response_timeout = Duration::from_millis(30);
    config.limits.business_retries = 2;
    let mut terminal = Terminal::start(config).unwrap();
    let mut peer = accepted(&listener).await;
    let control = terminal.control();
    let mut events = terminal.events();
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    let ticket = control
        .send_with_origin(MessageBody::Heartbeat, OperationOrigin::Manual)
        .await
        .unwrap();
    let original = peer.next().await;
    let retry = peer.next().await;
    assert_eq!(retry.wire, original.wire);
    peer.reply(&retry, ack(&retry, 0)).await;
    ticket.wait().await.unwrap();
    let mut attempts = Vec::new();
    let mut origins = Vec::new();
    while let Ok(event) = events.try_recv() {
        if let TerminalEvent::Sent { origin, .. } | TerminalEvent::Received { origin, .. } = &event
        {
            origins.push(*origin);
        }
        if let TerminalEvent::RequestRetried { attempt, .. } = event {
            attempts.push(attempt);
        }
    }
    assert_eq!(attempts, [1]);
    assert_eq!(origins, [OperationOrigin::Manual; 3]);
    let ticket = control.send(MessageBody::Heartbeat).await.unwrap();
    let original = peer.next().await;
    for _ in 0..2 {
        assert_eq!(peer.next().await.wire, original.wire);
    }
    assert_eq!(
        ticket.wait().await.unwrap_err().category,
        ErrorCategory::Timeout
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(35), peer.next())
            .await
            .is_err()
    );
    assert_eq!(control.snapshot().pending_requests, 0);
    terminal.stop().await.unwrap();
}

#[tokio::test]
async fn reconnect_isolates_old_requests_and_fragments_and_preserves_parameters() {
    for policy in [
        ReconnectAuthentication::ReuseCode,
        ReconnectAuthentication::RegisterAgain,
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut config = config(&listener);
        config.reconnect_authentication = policy;
        let phone = config.phone_number.clone();
        let mut terminal = Terminal::start(config).unwrap();
        let control = terminal.control();
        let mut events = terminal.events();
        let mut first = accepted(&listener).await;
        register(&mut first, "cached").await;
        control
            .wait_state(TerminalState::Online, Duration::from_secs(1))
            .await
            .unwrap();
        let set = MessageBody::SetParameters(ParameterList {
            items: vec![Parameter {
                id: 1,
                value: 30u32.to_be_bytes().to_vec().into(),
            }],
        });
        let h = FrameHeader::new(ProtocolVersion::V2013, 0x8103, phone.clone(), 100);
        for frame in encode_message(&h, &set, 1023).unwrap() {
            first.write(&frame).await;
        }
        assert!(matches!(
            body(&first.next().await),
            MessageBody::TerminalAck(_)
        ));
        let ticket = control
            .send_with_origin(MessageBody::Heartbeat, OperationOrigin::Manual)
            .await
            .unwrap();
        let old_request = first.next().await;
        let h = FrameHeader::new(ProtocolVersion::V2013, 0x8300, phone, 101);
        let fragments = split_body(&h, &[0, b'a', b'b', b'c'], 2).unwrap();
        first.write(&fragments[0]).await;
        let mut snapshots = control.snapshots();
        tokio::time::timeout(Duration::from_secs(1), async {
            loop {
                if snapshots.borrow_and_update().reassembly_groups == 1 {
                    break;
                }
                snapshots.changed().await.unwrap();
            }
        })
        .await
        .unwrap();
        drop(first);
        assert_eq!(
            ticket.wait().await.unwrap_err().category,
            ErrorCategory::Network
        );
        let mut second = accepted(&listener).await;
        if policy == ReconnectAuthentication::RegisterAgain {
            register(&mut second, "new-code").await;
        } else {
            authenticate(&mut second, "cached").await;
        }
        let snapshot = control
            .wait_state(TerminalState::Online, Duration::from_secs(1))
            .await
            .unwrap();
        assert_eq!(snapshot.generation, "2");
        assert_eq!(snapshot.reassembly_groups, 0);
        assert_eq!(snapshot.reconnect_attempts, 1);
        assert_eq!(
            control.data().await.unwrap().parameters[0].value.as_bytes(),
            &30u32.to_be_bytes()
        );
        second.reply(&old_request, ack(&old_request, 0)).await;
        tokio::time::timeout(Duration::from_secs(1), async {
            loop {
                let event = events.recv().await.unwrap();
                if let TerminalEvent::Received { origin, .. } = &event {
                    assert_eq!(*origin, OperationOrigin::Automatic);
                }
                if let TerminalEvent::UnmatchedResponse { classification } = event {
                    assert_eq!(classification, ResponseClassification::Late);
                    break;
                }
            }
        })
        .await
        .unwrap();
        terminal.stop().await.unwrap();
        assert_eq!(control.snapshot().reassembly_groups, 0);
    }
}

#[tokio::test]
async fn reconnect_stops_at_limit_and_records_capped_delays() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.mode = TerminalMode::Manual;
    config.automatic_reconnect = Some(true);
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    let mut events = terminal.events();
    for _ in 0..3 {
        let peer = accepted(&listener).await;
        drop(peer);
    }
    let failed = control
        .wait_state(TerminalState::Failed, Duration::from_secs(1))
        .await
        .unwrap();
    assert_eq!(failed.generation, "3");
    assert_eq!(failed.reconnect_attempts, 2);
    let mut attempts = Vec::new();
    while let Ok(event) = events.try_recv() {
        if let TerminalEvent::ReconnectScheduled {
            attempt,
            delay_millis,
        } = event
        {
            attempts.push((attempt, delay_millis));
        }
    }
    assert_eq!(attempts, [(1, 10), (2, 20)]);
    assert!(
        tokio::time::timeout(Duration::from_millis(40), listener.accept())
            .await
            .is_err()
    );
    terminal.stop().await.unwrap();
}

#[tokio::test]
async fn stopping_during_backoff_or_response_wait_cancels_all_work() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.mode = TerminalMode::Manual;
    config.automatic_reconnect = Some(true);
    config.limits.initial_backoff = Duration::from_millis(500);
    config.limits.max_backoff = Duration::from_secs(1);
    config.limits.business_retries = 3;
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    let mut peer = accepted(&listener).await;
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    let ticket = control.send(MessageBody::Heartbeat).await.unwrap();
    peer.next().await;
    drop(peer);
    assert_eq!(
        ticket.wait().await.unwrap_err().category,
        ErrorCategory::Network
    );
    control
        .wait_state(TerminalState::WaitingReconnect, Duration::from_secs(1))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_millis(100), terminal.stop())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(control.snapshot().state, TerminalState::Stopped);
    assert_eq!(
        control
            .send(MessageBody::Heartbeat)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Cancelled
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(50), listener.accept())
            .await
            .is_err()
    );

    let mut config = config_for_manual(&listener);
    config.limits.business_retries = 3;
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    let mut peer = accepted(&listener).await;
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    let ticket = control.send(MessageBody::Heartbeat).await.unwrap();
    peer.next().await;
    terminal.stop().await.unwrap();
    assert_eq!(
        ticket.wait().await.unwrap_err().category,
        ErrorCategory::Cancelled
    );
    assert_eq!(control.snapshot().pending_requests, 0);
}
fn config_for_manual(listener: &TcpListener) -> TerminalConfig {
    let mut value = config(listener);
    value.mode = TerminalMode::Manual;
    value
}
