use super::*;
use tokio::{io::AsyncReadExt, net::TcpListener};

fn target(port: u16, transport: Transport) -> ServerAddress {
    ServerAddress {
        host: "127.0.0.1".into(),
        port,
        transport,
    }
}
fn slots() -> Arc<Semaphore> {
    Arc::new(Semaphore::new(8))
}

#[tokio::test]
async fn tcp_probe_connects_without_sending_protocol_data_and_reports_refusal() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut request = target(port, Transport::Tcp);
    request.host = " localhost. ".into();
    let result = probe(request, slots()).await.unwrap();
    assert_eq!(result.status, ServerProbeStatus::TcpConnected);
    assert_eq!(result.target.host, "localhost");
    assert_eq!(result.remote_address.unwrap().port(), port);
    let (mut stream, _) = listener.accept().await.unwrap();
    assert_eq!(stream.read(&mut [0; 1]).await.unwrap(), 0);
    drop(listener);
    let result = probe(target(port, Transport::Tcp), slots()).await.unwrap();
    assert_eq!(result.status, ServerProbeStatus::ConnectionRefused);
}

#[tokio::test]
async fn udp_probe_distinguishes_a_response_from_a_silent_open_socket() {
    let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let port = socket.local_addr().unwrap().port();
    let responder = tokio::spawn(async move {
        let (bytes, peer) = socket.recv_from(&mut [0; 32]).await.unwrap();
        assert_eq!(bytes, 0, "probe must not invent a terminal's JT808 payload");
        socket.send_to(b"response", peer).await.unwrap();
    });
    assert_eq!(
        probe(target(port, Transport::Udp), slots())
            .await
            .unwrap()
            .status,
        ServerProbeStatus::UdpResponded
    );
    responder.await.unwrap();
    let silent = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let result = probe(
        target(silent.local_addr().unwrap().port(), Transport::Udp),
        slots(),
    )
    .await
    .unwrap();
    assert_eq!(result.status, ServerProbeStatus::UdpUnconfirmed);
    assert!(result.duration_ms < 3000);
    assert_eq!(silent.recv_from(&mut [0; 1]).await.unwrap().0, 0);
}

#[tokio::test]
async fn probe_validates_inputs_bounds_capacity_and_supports_ipv6() {
    assert_eq!(
        probe(target(0, Transport::Tcp), slots())
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Configuration
    );
    let mut bad = target(3927, Transport::Tcp);
    bad.host = "http://127.0.0.1".into();
    assert_eq!(
        probe(bad, slots()).await.unwrap_err().category,
        ErrorCategory::Configuration
    );
    assert_eq!(
        probe(target(3927, Transport::Tcp), Arc::new(Semaphore::new(0)))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Capacity
    );
    if let Ok(listener) = TcpListener::bind("[::1]:0").await {
        let result = probe(
            ServerAddress {
                host: "[::1]".into(),
                port: listener.local_addr().unwrap().port(),
                transport: Transport::Tcp,
            },
            slots(),
        )
        .await
        .unwrap();
        assert_eq!(result.status, ServerProbeStatus::TcpConnected);
        assert!(result.remote_address.unwrap().is_ipv6());
    }
}

#[tokio::test]
async fn authenticated_rpc_probes_without_saving_resources_or_creating_runs() {
    use crate::{ProjectCall, ProjectHost, storage::identity};
    let root = std::env::temp_dir().join(format!("jt808-probe-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("probe-user", "test-password")
        .await
        .unwrap();
    let login = host
        .accounts()
        .login("probe-user", "test-password")
        .await
        .unwrap();
    let user = host.accounts().authenticate(&login.token).await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let request = || {
        serde_json::from_value::<ProjectCall>(serde_json::json!({"operation":"serverProbe","input":{"host":"127.0.0.1","port":listener.local_addr().unwrap().port(),"transport":"tcp"}})).unwrap()
    };
    let result = host.call(&user, request()).await.unwrap();
    assert_eq!(result["status"], "tcpConnected");
    assert_eq!(
        host.projects()
            .shared_resource_list(&user, None, 0, 20)
            .await
            .unwrap()
            .total,
        0
    );
    assert!(
        host.call(
            &user,
            ProjectCall::ProjectList {
                offset: 0,
                limit: 20,
                sort: Default::default()
            }
        )
        .await
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty()
    );
    host.accounts().logout(&user).await.unwrap();
    assert_eq!(
        host.call(&user, request()).await.unwrap_err().category,
        ErrorCategory::Authentication
    );
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
