use jt808_client::*;
use jt808_protocol::*;
use serde_json::{Value, json};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use xtream_adapter::*;
#[path = "../../jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;

fn target() -> ObservationTarget {
    ObservationTarget {
        terminal_id: "local-terminal-1".into(),
        phone: PhoneNumber::new("1").unwrap(),
        version: ProtocolVersion::V2013,
    }
}
async fn read_request(stream: &mut tokio::net::TcpStream) -> (String, Value) {
    let mut bytes = Vec::new();
    let end = loop {
        let mut b = [0; 1024];
        let n = stream.read(&mut b).await.unwrap();
        assert!(n > 0);
        bytes.extend(&b[..n]);
        if let Some(i) = bytes.windows(4).position(|b| b == b"\r\n\r\n") {
            break i + 4;
        }
    };
    let header = String::from_utf8(bytes[..end].to_vec()).unwrap();
    let size = header
        .lines()
        .find_map(|l| {
            l.to_lowercase()
                .strip_prefix("content-length:")
                .map(|s| s.trim().parse::<usize>().unwrap())
        })
        .unwrap_or(0);
    while bytes.len() < end + size {
        let mut b = [0; 1024];
        let n = stream.read(&mut b).await.unwrap();
        assert!(n > 0);
        bytes.extend(&b[..n]);
    }
    (
        header,
        if size > 0 {
            serde_json::from_slice(&bytes[end..end + size]).unwrap()
        } else {
            Value::Null
        },
    )
}
#[tokio::test]
async fn finite_sse_recovery_retention_and_missing_protocol_reply_are_independent() {
    let http = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: format!("http://{}", http.local_addr().unwrap()),
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let saved = requests.clone();
    let server = tokio::spawn(async move {
        for n in 0..3 {
            let (mut stream, _) = http.accept().await.unwrap();
            let request = read_request(&mut stream).await;
            saved.lock().unwrap().push(request);
            // The payload looks like an acknowledgement but must remain observation only.
            let data = format!(
                "event: 808\r\ndata: {{\"terminalId\":\"000000000001\",\"clientFlowId\":{n},\"result\":0}}\r\n\r\n"
            );
            stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",data.len()).as_bytes()).await.unwrap();
            for chunk in data.as_bytes().chunks(3) {
                stream.write_all(chunk).await.unwrap();
            }
        }
    });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new("1").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.mode = TerminalMode::Manual;
    config.limits.reconnect_attempts = 0;
    config.limits.response_timeout = Duration::from_millis(60);
    let peer = tokio::spawn(async move {
        let mut peer =
            common::Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        assert_eq!(peer.next().await.header.header.message_id, 2); // deliberately unanswered
        let request = peer.next().await;
        let reply = common::ack(&request, 0);
        peer.reply(&request, reply).await;
        assert!(peer.next_or_closed().await.is_none());
    });
    let mut terminal = Terminal::start(config).unwrap();
    let control = terminal.control();
    control
        .wait_state(TerminalState::EndpointReady, Duration::from_secs(1))
        .await
        .unwrap();
    let observer = reference
        .observe(
            target(),
            ObservationOptions {
                retention: 2,
                reconnect_delay_ms: 2,
                max_reconnects: 2,
                ..Default::default()
            },
        )
        .unwrap();
    let mut snapshots = observer.snapshots();
    let first = control.send(MessageBody::Heartbeat).await.unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if snapshots.borrow().state == ObservationState::Exhausted {
                break;
            }
            snapshots.changed().await.unwrap();
        }
    })
    .await
    .unwrap();
    let snapshot = observer.snapshot();
    assert_eq!(snapshot.connection_attempts, 3);
    assert_eq!(snapshot.received, 3);
    assert_eq!(snapshot.dropped, 1);
    assert_eq!(snapshot.gaps, 3);
    assert!(!snapshot.replay_available);
    assert_eq!(snapshot.events[0].sequence, 2);
    assert_eq!(snapshot.events[0].source, "xtreamSse");
    assert_eq!(snapshot.events[0].target.terminal_id, "local-terminal-1");
    assert!(snapshot.events[0].reference_event_id.is_none());
    assert_eq!(
        first.wait().await.unwrap_err().category,
        ErrorCategory::Timeout
    );
    assert_eq!(control.snapshot().state, TerminalState::EndpointReady);
    control
        .send(MessageBody::Heartbeat)
        .await
        .unwrap()
        .wait()
        .await
        .unwrap();
    assert_eq!(control.metrics().total.response_latency.sample_count, 1);
    terminal.stop().await.unwrap();
    peer.await.unwrap();
    server.await.unwrap();
    for (header, body) in requests.lock().unwrap().iter() {
        assert!(header.starts_with("POST /dashboard-api/jt808/v1/event/link-data "));
        assert_eq!(body["terminalId"], "000000000001");
    }
}
#[tokio::test]
async fn session_query_is_get_only_and_preserves_the_reference_response() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: format!("http://{}", listener.local_addr().unwrap()),
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let response = json!({"records":[{"terminalId":"000000000001","protocolVersion":"VERSION_2013"}],"total":1});
    let expected = response.clone();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let (header, body) = read_request(&mut stream).await;
        assert!(header.starts_with("GET /dashboard-api/jt808/v1/session/instruction-sessions?terminalId=000000000001&pageNumber=1&pageSize=20 "));
        assert_eq!(body, Value::Null);
        let text = response.to_string();
        stream
            .write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                    text.len()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
    });
    let result = reference.sessions(&target(), 0, 20).await.unwrap();
    assert_eq!(result["source"], "xtreamSessionQuery");
    assert_eq!(result["original"], expected);
    server.await.unwrap();
    assert_eq!(
        reference
            .sessions(&target(), 0, 101)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Configuration
    );
}
