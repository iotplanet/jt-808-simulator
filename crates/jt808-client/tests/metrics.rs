#[path = "common/mod.rs"]
#[allow(dead_code)]
mod common;
use common::{Peer, ack};
use jt808_client::*;
use jt808_protocol::*;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

fn config(listener: &TcpListener) -> TerminalConfig {
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new("1").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.mode = TerminalMode::Manual;
    config.limits.reconnect_attempts = 0;
    config.limits.response_timeout = Duration::from_millis(50);
    config.limits.event_capacity = 1;
    config
}
#[test]
fn logarithmic_histogram_is_bounded_mergeable_and_empty_quantiles_are_null() {
    let mut histogram = LatencyHistogram::default();
    assert_eq!(histogram.p50_micros, None);
    let mut other = LatencyHistogram::default();
    for value in 1..=100 {
        if value <= 50 {
            histogram.record(value);
        } else {
            other.record(value);
        }
    }
    histogram.merge(&other);
    assert_eq!(histogram.sample_count, 100);
    assert_eq!(histogram.p50_micros, Some(63));
    assert_eq!(histogram.p95_micros, Some(100));
    assert_eq!(histogram.p99_micros, Some(100));
    for _ in 0..10_000 {
        histogram.record(u64::MAX);
    }
    assert_eq!(histogram.buckets.len(), 65);
    assert_eq!(histogram.p99_micros, Some(u64::MAX));
}

#[tokio::test]
async fn fragmented_twenty_point_operation_counts_retries_separately_from_logical_success() {
    for retry in [false, true] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut config = config(&listener);
        config.limits.max_body_bytes_per_frame = 300;
        config.limits.business_retries = u32::from(retry);
        let position = config.initial_data.position.clone();
        let server = tokio::spawn(async move {
            let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
            let mut bytes = 0;
            let mut request = None;
            for _ in 0..if retry { 6 } else { 3 } {
                let frame = peer.next().await;
                assert_eq!(frame.header.header.packet.as_ref().unwrap().total, 3);
                bytes += frame.wire.as_bytes().len();
                request = Some(frame);
            }
            let request = request.unwrap();
            peer.reply(&request, ack(&request, 0)).await;
            assert!(peer.next_or_closed().await.is_none());
            bytes
        });
        let mut terminal = Terminal::start(config).unwrap();
        let control = terminal.control();
        // No broadcast receiver is attached. Aggregates must still count every frame.
        control
            .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
            .await
            .unwrap();
        let request = control
            .send(MessageBody::BatchLocation(BatchLocation {
                kind: BatchLocationType::Normal,
                records: vec![position; 20],
            }))
            .await
            .unwrap();
        request.wait().await.unwrap();
        let metrics = control.metrics();
        let counts = &metrics.total.traffic;
        assert_eq!(counts.planned_operations, 1);
        assert_eq!(counts.sent_frames, if retry { 6 } else { 3 });
        assert_eq!(counts.sent_messages, 1);
        assert_eq!(counts.sent_attempts, if retry { 2 } else { 1 });
        assert_eq!(counts.sent_position_points, if retry { 40 } else { 20 });
        assert_eq!(counts.confirmed_position_points, 20);
        assert_eq!(counts.successful_operations, 1);
        assert_eq!(counts.retries, u64::from(retry));
        assert_eq!(metrics.total.response_latency.sample_count, 1);
        assert_eq!(
            metrics.by_message_id["0x0704"].traffic.sent_frames,
            counts.sent_frames
        );
        assert_eq!(metrics.lifecycle.online, 0);
        terminal.stop().await.unwrap();
        assert_eq!(counts.sent_bytes, server.await.unwrap() as u64);
    }
}

#[tokio::test]
async fn timeout_cancel_and_backpressure_do_not_invent_matched_latency_samples() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.limits.max_inflight_requests = 1;
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        while peer.next_or_closed().await.is_some() {}
    });
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    let pending = control.send(MessageBody::Heartbeat).await.unwrap();
    assert_eq!(
        control
            .send(MessageBody::Heartbeat)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Capacity
    );
    assert_eq!(
        pending.wait().await.unwrap_err().category,
        ErrorCategory::Timeout
    );
    let pending = control.send(MessageBody::Heartbeat).await.unwrap();
    terminal.stop().await.unwrap();
    assert_eq!(
        pending.wait().await.unwrap_err().category,
        ErrorCategory::Cancelled
    );
    let metrics = control.metrics();
    assert_eq!(metrics.total.traffic.timed_out_operations, 1);
    assert_eq!(metrics.total.traffic.cancelled_operations, 1);
    assert_eq!(metrics.total.traffic.skipped, 1);
    assert_eq!(metrics.total.traffic.planned_operations, 3);
    assert_eq!(metrics.total.response_latency.sample_count, 0);
    assert_eq!(metrics.total.response_latency.p99_micros, None);
    server.await.unwrap();
}

#[tokio::test]
async fn wire_bytes_include_invalid_input_without_inventing_a_message_or_latency() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener);
    let header = FrameHeader::new(
        ProtocolVersion::V2013,
        0x8001,
        PhoneNumber::new("1").unwrap(),
        22,
    );
    let valid = encode_message(
        &header,
        &MessageBody::PlatformAck(CommonAck {
            reply_message_id: 2,
            reply_serial_number: 999,
            result: 0,
        }),
        1023,
    )
    .unwrap()
    .remove(0);
    let mut invalid = valid.clone();
    invalid[1] ^= 1;
    let invalid_len = invalid.len() as u64;
    let valid_len = valid.len() as u64;
    invalid.extend(&valid);
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        stream.write_all(&invalid).await.unwrap();
        assert_eq!(stream.read(&mut [0; 1]).await.unwrap(), 0);
    });
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    tokio::time::timeout(Duration::from_secs(1), async {
        while control.metrics().total.traffic.unmatched_responses == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    terminal.stop().await.unwrap();
    let metrics = control.metrics();
    assert_eq!(control.traffic(), metrics.total.traffic);
    assert_eq!(
        metrics.total.traffic.received_bytes,
        invalid_len + valid_len
    );
    assert_eq!(metrics.total.traffic.received_frames, 1);
    assert_eq!(metrics.total.traffic.received_messages, 1);
    assert_eq!(metrics.total.traffic.decode_errors, 1);
    assert_eq!(
        metrics.by_message_id["unattributed"].traffic.received_bytes,
        invalid_len
    );
    assert_eq!(metrics.total.response_latency.sample_count, 0);
    server.await.unwrap();
}
