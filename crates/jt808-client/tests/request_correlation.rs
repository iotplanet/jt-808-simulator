mod common;
use common::*;
use jt808_client::*;
use jt808_protocol::*;
use std::time::Duration;
use tokio::{net::TcpListener, sync::broadcast};

async fn setup(timeout: Duration) -> (Terminal, Peer) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new("13800000001").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.mode = TerminalMode::Manual;
    config.limits.response_timeout = timeout;
    let terminal = Terminal::start(config).unwrap();
    let (stream, _) = listener.accept().await.unwrap();
    terminal
        .control()
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    (terminal, Peer::new(stream, ProtocolVersion::V2013))
}
async fn classification(events: &mut broadcast::Receiver<TerminalEvent>) -> ResponseClassification {
    tokio::time::timeout(Duration::from_secs(1), async {
        loop {
            if let TerminalEvent::UnmatchedResponse { classification } =
                events.recv().await.unwrap()
            {
                return classification;
            }
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn immediate_out_of_order_responses_use_body_references_and_detect_duplicates() {
    let (mut terminal, mut peer) = setup(Duration::from_secs(1)).await;
    let control = terminal.control();
    let mut events = terminal.events();
    let first = control.send(MessageBody::Heartbeat).await.unwrap();
    let a = peer.next().await;
    let second = control.send(MessageBody::Heartbeat).await.unwrap();
    let b = peer.next().await;
    assert_eq!(body(&a), MessageBody::Heartbeat);
    assert_ne!(first.id, second.id);
    peer.reply(&b, ack(&b, 0)).await;
    peer.reply(&a, ack(&a, 0)).await;
    let second = second.wait().await.unwrap();
    let first = first.wait().await.unwrap();
    assert_eq!(second.original_serial_number, b.header.header.serial_number);
    assert_eq!(first.original_serial_number, a.header.header.serial_number);
    assert_eq!(second.message.header.serial_number, 0xf00d);
    assert_ne!(
        second.message.header.serial_number,
        second.original_serial_number
    );
    peer.reply(&b, ack(&b, 0)).await;
    assert_eq!(
        classification(&mut events).await,
        ResponseClassification::Duplicate
    );
    assert_eq!(control.snapshot().pending_requests, 0);
    terminal.stop().await.unwrap();
}

async fn received_origin(
    events: &mut broadcast::Receiver<TerminalEvent>,
) -> (Option<String>, OperationOrigin) {
    tokio::time::timeout(Duration::from_secs(1), async {
        loop {
            if let TerminalEvent::Received {
                request_id, origin, ..
            } = events.recv().await.unwrap()
            {
                return (request_id, origin);
            }
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn manual_origin_follows_matched_requests_not_adjacent_packets_or_other_terminals() {
    let (mut terminal, mut peer) = setup(Duration::from_secs(1)).await;
    let (mut other, mut other_peer) = setup(Duration::from_secs(1)).await;
    let control = terminal.control();
    let mut events = terminal.events();
    let mut other_events = other.events();
    let manual = control
        .send_with_origin(MessageBody::Heartbeat, OperationOrigin::Manual)
        .await
        .unwrap();
    let a = peer.next().await;
    let automatic = control.send(MessageBody::Heartbeat).await.unwrap();
    let b = peer.next().await;
    let other_request = other.control().send(MessageBody::Heartbeat).await.unwrap();
    let c = other_peer.next().await;
    // Separate actors may use the same phone, serial and request ID.
    assert_eq!(a.header.header.serial_number, c.header.header.serial_number);
    let manual_id = manual.id.clone();
    let automatic_id = automatic.id.clone();
    let other_id = other_request.id.clone();
    let sent: Vec<_> = std::iter::from_fn(|| events.try_recv().ok())
        .filter_map(|event| {
            if let TerminalEvent::Sent {
                request_id, origin, ..
            } = event
            {
                Some((request_id, origin))
            } else {
                None
            }
        })
        .collect();
    assert_eq!(
        sent,
        [
            (manual_id.clone(), OperationOrigin::Manual),
            (automatic_id.clone(), OperationOrigin::Automatic)
        ]
    );
    peer.reply(&b, ack(&b, 0)).await;
    other_peer.reply(&c, ack(&c, 0)).await;
    peer.reply(&a, ack(&a, 1)).await;
    assert_eq!(
        received_origin(&mut events).await,
        (Some(automatic_id), OperationOrigin::Automatic)
    );
    assert_eq!(
        received_origin(&mut events).await,
        (Some(manual_id), OperationOrigin::Manual)
    );
    assert_eq!(
        received_origin(&mut other_events).await,
        (Some(other_id), OperationOrigin::Automatic)
    );
    assert_eq!(
        manual
            .wait_received()
            .await
            .unwrap()
            .business_error()
            .unwrap()
            .category,
        ErrorCategory::BusinessFailure
    );
    automatic.wait().await.unwrap();
    other_request.wait().await.unwrap();
    // A duplicate is not a second matched reply.
    peer.reply(&a, ack(&a, 0)).await;
    assert_eq!(
        received_origin(&mut events).await,
        (None, OperationOrigin::Automatic)
    );
    assert_eq!(
        classification(&mut events).await,
        ResponseClassification::Duplicate
    );
    let header = FrameHeader::new(
        ProtocolVersion::V2013,
        2,
        a.header.header.phone_number.clone(),
        60000,
    );
    let raw = encode_message(&header, &MessageBody::Heartbeat, 1023)
        .unwrap()
        .concat();
    control
        .send_raw_with_origin(HexBytes::from(raw.clone()), OperationOrigin::Manual)
        .await
        .unwrap();
    let frame = peer.next().await;
    assert_eq!(frame.wire.as_bytes(), raw);
    let mut saw_raw = false;
    while let Ok(event) = events.try_recv() {
        if let TerminalEvent::Sent { serial, origin, .. } = event {
            assert_eq!(serial, None);
            assert_eq!(origin, OperationOrigin::Manual);
            saw_raw = true;
        }
    }
    assert!(saw_raw);
    peer.reply(&frame, ack(&frame, 0)).await;
    assert_eq!(
        received_origin(&mut events).await,
        (None, OperationOrigin::Automatic)
    );
    terminal.stop().await.unwrap();
    other.stop().await.unwrap();
}

#[tokio::test]
async fn unmatched_and_late_responses_do_not_complete_another_request() {
    let (mut terminal, mut peer) = setup(Duration::from_millis(60)).await;
    let control = terminal.control();
    let mut events = terminal.events();
    let ticket = control
        .send_with_origin(MessageBody::Heartbeat, OperationOrigin::Manual)
        .await
        .unwrap();
    let request = peer.next().await;
    peer.reply(
        &request,
        MessageBody::PlatformAck(CommonAck {
            reply_serial_number: request.header.header.serial_number,
            reply_message_id: 0x0200,
            result: 0,
        }),
    )
    .await;
    assert_eq!(
        received_origin(&mut events).await,
        (None, OperationOrigin::Automatic)
    );
    assert_eq!(
        classification(&mut events).await,
        ResponseClassification::Unknown
    );
    assert_eq!(
        ticket.wait().await.unwrap_err().category,
        ErrorCategory::Timeout
    );
    peer.reply(&request, ack(&request, 0)).await;
    assert_eq!(
        received_origin(&mut events).await,
        (None, OperationOrigin::Automatic)
    );
    assert_eq!(
        classification(&mut events).await,
        ResponseClassification::Late
    );
    assert_eq!(control.snapshot().state, TerminalState::EndpointReady);
    terminal.stop().await.unwrap();
}

#[tokio::test]
async fn pending_request_capacity_is_explicit_and_stop_resolves_waiters() {
    let (mut terminal, mut peer) = setup(Duration::from_secs(5)).await;
    let control = terminal.control();
    let mut tickets = Vec::new();
    for _ in 0..32 {
        tickets.push(control.send(MessageBody::Heartbeat).await.unwrap());
        peer.next().await;
    }
    assert_eq!(
        control
            .send(MessageBody::Heartbeat)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Capacity
    );
    terminal.stop().await.unwrap();
    for ticket in tickets {
        assert_eq!(
            ticket.wait().await.unwrap_err().category,
            ErrorCategory::Cancelled
        );
    }
    assert_eq!(control.snapshot().pending_requests, 0);
}
