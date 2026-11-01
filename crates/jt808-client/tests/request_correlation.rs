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

#[tokio::test]
async fn unmatched_and_late_responses_do_not_complete_another_request() {
    let (mut terminal, mut peer) = setup(Duration::from_millis(60)).await;
    let control = terminal.control();
    let mut events = terminal.events();
    let ticket = control.send(MessageBody::Heartbeat).await.unwrap();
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
        classification(&mut events).await,
        ResponseClassification::Unknown
    );
    assert_eq!(
        ticket.wait().await.unwrap_err().category,
        ErrorCategory::Timeout
    );
    peer.reply(&request, ack(&request, 0)).await;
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
