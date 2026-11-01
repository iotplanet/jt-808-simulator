use jt808_client::*;
use jt808_protocol::*;
use std::time::Duration;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, UdpSocket},
    sync::mpsc,
};

fn frame(serial: u16) -> Vec<u8> {
    encode_frame(
        &FrameHeader::new(
            ProtocolVersion::V2013,
            0x0002,
            PhoneNumber::new("13800000001").unwrap(),
            serial,
        ),
        &[],
    )
    .unwrap()
}
async fn event(rx: &mut mpsc::Receiver<TransportEvent>) -> TransportEvent {
    tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap()
}

#[tokio::test]
async fn tcp_handles_partial_and_consecutive_frames_and_sends_raw_unchanged() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (mut endpoint, mut events) = Endpoint::connect(TransportConfig::new(
        TransportProtocol::Tcp,
        listener.local_addr().unwrap(),
    ))
    .await
    .unwrap();
    let (mut peer, _) = listener.accept().await.unwrap();
    let first = frame(1);
    peer.write_all(&first[..5]).await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(25), events.recv())
            .await
            .is_err()
    );
    let mut remaining = first[5..].to_vec();
    remaining.extend(frame(2));
    remaining.extend(frame(3));
    peer.write_all(&remaining).await.unwrap();
    for serial in 1..=3 {
        let TransportEvent::Frame(decoded) = event(&mut events).await else {
            panic!()
        };
        assert_eq!(decoded.header.header.serial_number, serial);
    }
    let raw: HexBytes = "7E000200000138000000010001007E7E7D".parse().unwrap();
    let receipt = endpoint.send(PreparedSend::raw(raw.clone())).await.unwrap();
    let mut received = vec![0; raw.as_bytes().len()];
    peer.read_exact(&mut received).await.unwrap();
    assert_eq!(received, raw.as_bytes());
    assert_eq!(receipt.mode, SendMode::Raw);
    assert_eq!(receipt.bytes_written, received.len());
    endpoint.close().await.unwrap();
    assert!(matches!(
        *endpoint.status().borrow(),
        EndpointStatus::Closed { error: None }
    ));
    assert_eq!(peer.read(&mut [0; 1]).await.unwrap(), 0);
}

#[tokio::test]
async fn concurrent_logical_sends_remain_contiguous() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (mut endpoint, _events) = Endpoint::connect(TransportConfig::new(
        TransportProtocol::Tcp,
        listener.local_addr().unwrap(),
    ))
    .await
    .unwrap();
    let (mut peer, _) = listener.accept().await.unwrap();
    let body = MessageBody::Text(TextMessage {
        flags: 0,
        text_type: None,
        text: "abcdefghijk".into(),
    });
    let make = |serial| {
        PreparedSend::structured(
            &FrameHeader::new(
                ProtocolVersion::V2013,
                0x8300,
                PhoneNumber::new("1").unwrap(),
                serial,
            ),
            &body,
            3,
        )
        .unwrap()
    };
    let a = make(1);
    let b = make(2);
    let length = a
        .frames()
        .iter()
        .chain(b.frames())
        .map(|f| f.as_bytes().len())
        .sum::<usize>();
    let (a, b) = tokio::join!(endpoint.send(a), endpoint.send(b));
    a.unwrap();
    b.unwrap();
    let mut bytes = vec![0; length];
    peer.read_exact(&mut bytes).await.unwrap();
    let mut decoder = FrameDecoder::new(Default::default()).unwrap();
    let serials: Vec<_> = decoder
        .push(&bytes)
        .into_iter()
        .map(|f| f.unwrap().header.header.serial_number)
        .collect();
    assert!(serials == [1, 1, 1, 1, 2, 2, 2, 2] || serials == [2, 2, 2, 2, 1, 1, 1, 1]);
    endpoint.close().await.unwrap();
}

#[tokio::test]
async fn udp_keeps_datagram_boundaries_and_each_endpoint_is_independent() {
    let peer = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let config = TransportConfig::new(TransportProtocol::Udp, peer.local_addr().unwrap());
    let (mut endpoint, mut events) = Endpoint::connect(config.clone()).await.unwrap();
    let (mut other, _other_events) = Endpoint::connect(config).await.unwrap();
    let mut buffer = [0; 1024];
    endpoint
        .send(PreparedSend::raw(frame(1).into()))
        .await
        .unwrap();
    let (len, first_addr) = peer.recv_from(&mut buffer).await.unwrap();
    assert_eq!(&buffer[..len], frame(1));
    other
        .send(PreparedSend::raw(frame(2).into()))
        .await
        .unwrap();
    let (_, second_addr) = peer.recv_from(&mut buffer).await.unwrap();
    assert_ne!(first_addr, second_addr);
    let wire = frame(4);
    for part in [&wire[..6], &wire[6..]] {
        peer.send_to(part, first_addr).await.unwrap();
        let TransportEvent::Diagnostic(error) = event(&mut events).await else {
            panic!()
        };
        assert_eq!(error.category, ErrorCategory::IncompleteFrame);
    }
    let mut complete = wire.clone();
    complete.extend(frame(5));
    peer.send_to(&complete, first_addr).await.unwrap();
    for serial in [4, 5] {
        let TransportEvent::Frame(frame) = event(&mut events).await else {
            panic!()
        };
        assert_eq!(frame.header.header.serial_number, serial);
    }
    assert!(matches!(
        *endpoint.status().borrow(),
        EndpointStatus::Ready {
            protocol: TransportProtocol::Udp,
            ..
        }
    ));
    endpoint.close().await.unwrap();
    other.close().await.unwrap();
}

#[tokio::test]
async fn datagram_and_wire_limits_report_diagnostics_and_recover() {
    let peer = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let mut config = TransportConfig::new(TransportProtocol::Udp, peer.local_addr().unwrap());
    config.max_datagram_bytes = 64;
    config.decode.max_wire_bytes = 32;
    let (mut endpoint, mut events) = Endpoint::connect(config).await.unwrap();
    endpoint
        .send(PreparedSend::raw(frame(1).into()))
        .await
        .unwrap();
    let (_, addr) = peer.recv_from(&mut [0; 1024]).await.unwrap();
    peer.send_to(&[0; 65], addr).await.unwrap();
    let TransportEvent::Diagnostic(error) = event(&mut events).await else {
        panic!()
    };
    assert_eq!(error.category, ErrorCategory::Capacity);
    let mut oversized = vec![0; 40];
    oversized[0] = 0x7e;
    oversized[39] = 0x7e;
    peer.send_to(&oversized, addr).await.unwrap();
    let TransportEvent::Diagnostic(error) = event(&mut events).await else {
        panic!()
    };
    assert_eq!(error.category, ErrorCategory::Capacity);
    peer.send_to(&frame(2), addr).await.unwrap();
    assert!(matches!(event(&mut events).await, TransportEvent::Frame(_)));
    endpoint.close().await.unwrap();
}

#[tokio::test]
async fn stopping_or_dropping_endpoint_cancels_io_with_full_event_queue() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap());
    config.event_queue_capacity = 1;
    let (mut endpoint, _events) = Endpoint::connect(config.clone()).await.unwrap();
    let (mut peer, _) = listener.accept().await.unwrap();
    peer.write_all(&frame(1).repeat(100)).await.unwrap();
    let sender = endpoint.sender();
    tokio::time::timeout(Duration::from_secs(1), endpoint.close())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        sender
            .send(PreparedSend::raw(frame(2).into()))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Cancelled
    );

    let (endpoint, _events) = Endpoint::connect(config).await.unwrap();
    let (_peer, _) = listener.accept().await.unwrap();
    let sender = endpoint.sender();
    let status = endpoint.status();
    drop(endpoint);
    assert!(matches!(*status.borrow(), EndpointStatus::Closed { .. }));
    assert_eq!(
        sender
            .send(PreparedSend::raw(frame(2).into()))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Cancelled
    );
}
