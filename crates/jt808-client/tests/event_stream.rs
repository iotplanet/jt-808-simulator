#[path = "common/mod.rs"]
#[allow(dead_code)]
mod common;

use common::{Peer, ack};
use jt808_client::*;
use jt808_protocol::*;
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{net::TcpListener, sync::broadcast};

fn config(listener: &TcpListener, version: ProtocolVersion, capacity: usize) -> TerminalConfig {
    let mut config = TerminalConfig::new(
        version,
        PhoneNumber::new("13800000001").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.mode = TerminalMode::Manual;
    config.limits.reconnect_attempts = 0;
    config.limits.event_capacity = capacity;
    config
}

async fn reply_to_heartbeats(listener: TcpListener, version: ProtocolVersion, count: usize) {
    let mut peer = Peer::new(listener.accept().await.unwrap().0, version);
    for _ in 0..count {
        let request = peer.next().await;
        assert_eq!(request.header.header.message_id, 0x0002);
        peer.reply(&request, ack(&request, 0)).await;
    }
    assert!(peer.next_or_closed().await.is_none());
}

async fn completed(events: &mut broadcast::Receiver<TerminalEvent>, expected: &str) {
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if let TerminalEvent::RequestFinished {
                request_id,
                outcome,
                ..
            } = events.recv().await.unwrap()
            {
                assert_eq!(request_id, expected);
                assert_eq!(outcome, RequestOutcome::Success);
                break;
            }
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn late_concurrent_and_repeated_subscribers_share_live_events() {
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut terminal = Terminal::start(config(&listener, version, 8)).unwrap();
        let control = terminal.control();
        let server = tokio::spawn(reply_to_heartbeats(listener, version, 4));
        control
            .wait_state(TerminalState::EndpointReady, Duration::from_secs(2))
            .await
            .unwrap();
        control
            .send(MessageBody::Heartbeat)
            .await
            .unwrap()
            .wait()
            .await
            .unwrap();

        let mut receivers = std::thread::scope(|scope| {
            let tasks: Vec<_> = (0..8).map(|_| scope.spawn(|| terminal.events())).collect();
            tasks
                .into_iter()
                .map(|task| task.join().unwrap())
                .collect::<Vec<_>>()
        });
        for receiver in &mut receivers {
            assert_eq!(
                receiver.try_recv(),
                Err(broadcast::error::TryRecvError::Empty)
            );
        }
        let request = control.send(MessageBody::Heartbeat).await.unwrap();
        let id = request.id.clone();
        request.wait().await.unwrap();
        for receiver in &mut receivers {
            completed(receiver, &id).await;
        }
        drop(receivers);
        control
            .send(MessageBody::Heartbeat)
            .await
            .unwrap()
            .wait()
            .await
            .unwrap();

        let mut receiver = terminal.events();
        assert_eq!(
            receiver.try_recv(),
            Err(broadcast::error::TryRecvError::Empty)
        );
        let request = control.send(MessageBody::Heartbeat).await.unwrap();
        let id = request.id.clone();
        request.wait().await.unwrap();
        completed(&mut receiver, &id).await;
        assert_eq!(control.traffic().successful_operations, 4);
        assert_eq!(control.traffic().failed_operations, 0);
        terminal.stop().await.unwrap();
        assert!(
            matches!(receiver.recv().await.unwrap(), TerminalEvent::StateChanged(snapshot) if snapshot.state == TerminalState::Stopped)
        );
        server.await.unwrap();
    }
}

#[derive(Debug, Default)]
struct Observer {
    completed: AtomicUsize,
}
impl OperationObserver for Observer {
    fn sent(&self, _: StructuredOperation<'_>) {}

    fn event(&self, _: &str, event: &TerminalEvent) {
        if matches!(event, TerminalEvent::RequestFinished { .. }) {
            self.completed.fetch_add(1, Ordering::Relaxed);
        }
    }
}

#[tokio::test]
async fn invalid_event_capacity_is_rejected_before_subscribing() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    for capacity in [0, usize::MAX] {
        let error = Terminal::start(config(&listener, ProtocolVersion::V2013, capacity))
            .err()
            .unwrap();
        assert_eq!(error.category, ErrorCategory::Configuration);
    }
}

#[tokio::test]
async fn lagging_event_receiver_preserves_responses_metrics_and_direct_observer() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let version = ProtocolVersion::V2019;
    let observer = Arc::new(Observer::default());
    let mut terminal =
        Terminal::start_observed(config(&listener, version, 2), Some(observer.clone())).unwrap();
    let control = terminal.control();
    let mut events = terminal.events();
    let server = tokio::spawn(reply_to_heartbeats(listener, version, 20));
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(2))
        .await
        .unwrap();
    let mut last_id = String::new();
    for _ in 0..20 {
        let request = control.send(MessageBody::Heartbeat).await.unwrap();
        last_id = request.id.clone();
        request.wait().await.unwrap();
    }
    assert!(
        matches!(events.try_recv(), Err(broadcast::error::TryRecvError::Lagged(count)) if count > 0)
    );
    completed(&mut events, &last_id).await;
    assert_eq!(observer.completed.load(Ordering::Relaxed), 20);
    let metrics = control.metrics();
    assert_eq!(metrics.total.traffic.sent_messages, 20);
    assert_eq!(metrics.total.traffic.successful_operations, 20);
    assert_eq!(metrics.total.traffic.failed_operations, 0);
    assert_eq!(metrics.total.response_latency.sample_count, 20);
    terminal.stop().await.unwrap();
    server.await.unwrap();
}
