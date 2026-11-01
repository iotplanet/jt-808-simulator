use jt808_host::*;
use jt808_protocol::*;
use jt808_web::*;
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

static ORDINAL: AtomicU64 = AtomicU64::new(0);
fn directory() -> PathBuf {
    let path = std::env::temp_dir().join(format!(
        "jt808-web-{}-{}",
        std::process::id(),
        ORDINAL.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(&path).unwrap();
    path
}
struct Service {
    url: String,
    client: Client,
    registry: HostRegistry,
    worker: tokio::task::JoinHandle<()>,
}
impl Service {
    async fn new(ttl: Duration) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let path = directory();
        let assets = path.join("assets");
        std::fs::create_dir(&assets).unwrap();
        std::fs::write(
            assets.join("index.html"),
            "<!doctype html><title>JT808 Web</title>",
        )
        .unwrap();
        let registry = HostRegistry::open(
            path.join("workspace"),
            ReferenceRuntime::new(Default::default(), None, "web-server").unwrap(),
            Default::default(),
        )
        .unwrap();
        let app = WebApplication::new(
            registry.clone(),
            WebConfig {
                session_ttl: ttl,
                ..WebConfig::local("test-only-password".into(), port, assets)
            },
        )
        .unwrap();
        let worker = tokio::spawn(async move {
            axum::serve(listener, app.router(4096)).await.unwrap();
        });
        Self {
            url: format!("http://127.0.0.1:{port}"),
            client: Client::builder().no_proxy().build().unwrap(),
            registry,
            worker,
        }
    }
    async fn login(&self) -> String {
        let response = self
            .client
            .post(format!("{}/api/v1/session", self.url))
            .header("Origin", &self.url)
            .json(&json!({"password":"test-only-password"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response.headers()["set-cookie"].to_str().unwrap();
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("SameSite=Strict"));
        cookie.split(';').next().unwrap().into()
    }
    async fn rpc(&self, cookie: &str, operation: &str, input: Value) -> reqwest::Response {
        self.client
            .post(format!("{}/api/v1/rpc", self.url))
            .header("Origin", &self.url)
            .header("Cookie", cookie)
            .json(&json!({"operation":operation,"input":input}))
            .send()
            .await
            .unwrap()
    }
    async fn close(self) {
        self.registry.shutdown().await.unwrap();
        self.worker.abort();
    }
}
fn input(port: u16) -> Value {
    json!({"requestId":"web-start","kind":"terminal","profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"duration":"10s","scenario":"builtin:register-location","limits":{"reconnectAttempts":0,"shutdownGrace":"100ms"},"groups":[{"version":"2019","range":{"start":"00000000000000000001","end":"00000000000000000001"},"count":1}]}})
}
#[cfg(feature = "xtream")]
#[tokio::test]
async fn reference_http_sse_and_session_requests_are_native_and_do_not_control_terminal_results() {
    use std::sync::{Arc, Mutex};
    let reference = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", reference.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::<String>::new()));
    let observed = requests.clone();
    let fake = tokio::spawn(async move {
        loop {
            let (mut stream, _) = reference.accept().await.unwrap();
            let mut buffer = Vec::new();
            let mut bytes = [0; 4096];
            let header_end = loop {
                let n = stream.read(&mut bytes).await.unwrap();
                if n == 0 {
                    return;
                }
                buffer.extend_from_slice(&bytes[..n]);
                if let Some(i) = buffer.windows(4).position(|x| x == b"\r\n\r\n") {
                    break i + 4;
                }
            };
            let headers = String::from_utf8(buffer[..header_end].to_vec()).unwrap();
            let route = headers.lines().next().unwrap().to_owned();
            observed.lock().unwrap().push(route.clone());
            let size = headers
                .lines()
                .find_map(|line| {
                    line.to_lowercase()
                        .strip_prefix("content-length:")
                        .map(|s| s.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            while buffer.len() < header_end + size {
                let n = stream.read(&mut bytes).await.unwrap();
                buffer.extend_from_slice(&bytes[..n]);
            }
            let (mime, body) = if route.contains("event/link-data") {
                ("text/event-stream","id: source-1\nevent: 1\ndata: {\"terminalId\":\"00000000000000000001\",\"message\":\"reference-only\"}\n\n".to_owned())
            } else if route.contains("codec-options") {
                ("application/json",json!({"classMetadata":[{"targetClass":"test.BuiltinMessage0002","messageId":2}]}).to_string())
            } else if route.contains("codec/") {
                (
                    "application/json",
                    json!({"single":{"details":{"root":{"status":"ERROR"}}}}).to_string(),
                )
            } else {
                (
                    "application/json",
                    json!({"total":1,"data":[{"terminalId":"00000000000000000001"}]}).to_string(),
                )
            };
            let _=stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).as_bytes()).await;
        }
    });
    let service = Service::new(Duration::from_secs(60)).await;
    let cookie = service.login().await;
    let configured: Value = service
        .rpc(
            &cookie,
            "referenceConfigure",
            json!({"settings":{"enabled":true,"baseUrl":base_url,"timeoutMs":500}}),
        )
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(configured["executionLocation"], "web-server");
    assert_eq!(configured["enabled"], true);
    let report:Value=service.rpc(&cookie,"compare",json!({"formatVersion":1,"message":{"header":{"messageId":2,"version":"2019","phoneNumber":"00000000000000000001","serialNumber":0,"encryption":0,"reserved":false},"body":{"type":"heartbeat"}}})).await.json().await.unwrap();
    assert_eq!(report["status"], "referenceFailed");
    let peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let task: Value = service
        .rpc(&cookie, "start", input(peer.local_addr().unwrap().port()))
        .await
        .json()
        .await
        .unwrap();
    let _endpoint = peer.accept().await.unwrap();
    let terminal = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            let state = service
                .registry
                .task(task["id"].as_str().unwrap())
                .await
                .unwrap();
            if let Some(id) = state
                .snapshot
                .pointer("/terminals/0/id")
                .and_then(Value::as_str)
            {
                return id.to_owned();
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let target = json!({"taskId":task["id"],"terminalId":terminal});
    let sessions: Value = service
        .rpc(&cookie, "referenceSessions", target.clone())
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(sessions["source"], "xtreamSessions");
    assert_eq!(sessions["executionLocation"], "web-server");
    let mut subscribe = target.clone();
    subscribe["enabled"] = json!(true);
    assert_eq!(
        service
            .rpc(&cookie, "referenceObserve", subscribe)
            .await
            .status(),
        StatusCode::OK
    );
    tokio::time::timeout(Duration::from_secs(4), async {
        loop {
            let snapshot = service.registry.snapshot().await;
            if snapshot
                .events
                .iter()
                .any(|entry| entry.source == "xtreamSse")
            {
                assert_eq!(snapshot.tasks[0].state, TaskState::Running);
                assert_eq!(
                    snapshot
                        .events
                        .iter()
                        .find(|entry| entry.source == "xtreamSse")
                        .unwrap()
                        .terminal_id
                        .as_deref(),
                    Some(terminal.as_str())
                );
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let mut unsubscribe = target;
    unsubscribe["enabled"] = json!(false);
    assert_eq!(
        service
            .rpc(&cookie, "referenceObserve", unsubscribe)
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        service
            .registry
            .task(task["id"].as_str().unwrap())
            .await
            .unwrap()
            .state,
        TaskState::Running
    );
    let paths = requests.lock().unwrap().clone();
    assert!(
        paths
            .iter()
            .any(|p| p.starts_with("GET ") && p.contains("session"))
    );
    assert!(
        paths
            .iter()
            .any(|p| p.starts_with("POST ") && p.contains("event/link-data"))
    );
    service.close().await;
    fake.abort();
}

#[tokio::test]
async fn authenticated_codec_resources_downloads_and_origin_checks_use_real_http() {
    let service = Service::new(Duration::from_secs(60)).await;
    assert!(
        service
            .client
            .get(&service.url)
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap()
            .contains("JT808 Web")
    );
    for path in [
        "capabilities",
        "snapshot",
        "jobs",
        "resources",
        "events",
        "reports/unknown",
    ] {
        assert_eq!(
            service
                .client
                .get(format!("{}/api/v1/{path}", service.url))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
    }
    let cookie = service.login().await;
    let capability: Value = service
        .client
        .get(format!("{}/api/v1/capabilities", service.url))
        .header("Cookie", &cookie)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(capability["executionLocation"], "web-server");
    assert_eq!(capability["reference"]["enabled"], false);
    for origin in [None, Some("https://other.example")] {
        let mut req = service
            .client
            .post(format!("{}/api/v1/rpc", service.url))
            .header("Cookie", &cookie)
            .json(&json!({"operation":"snapshot","input":{}}));
        if let Some(origin) = origin {
            req = req.header("Origin", origin);
        }
        assert_eq!(req.send().await.unwrap().status(), StatusCode::FORBIDDEN);
    }
    let encoded:Value=service.rpc(&cookie,"codecEncode",json!({"message":{"header":{"messageId":2,"version":"2019","phoneNumber":"00000000000000000001","serialNumber":0,"encryption":0,"reserved":false},"body":{"type":"heartbeat"},"maxBodyBytesPerFrame":1023}})).await.json().await.unwrap();
    assert_eq!(encoded["header"]["phoneNumber"], "00000000000000000001");
    assert_eq!(encoded["header"]["serialNumber"], 0);
    let decoded: Value = service
        .rpc(
            &cookie,
            "codecDecode",
            json!({"hex":encoded["frames"][0],"version":"2019"}),
        )
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(decoded["body"]["type"], "heartbeat");
    let content =
        json!({"formatVersion":1,"name":"web-scene","steps":[{"id":"connect","type":"connect"}]})
            .to_string();
    assert_eq!(
        service
            .rpc(
                &cookie,
                "resourceSave",
                json!({"name":"scenarios/scene.json","content":content})
            )
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        service
            .rpc(
                &cookie,
                "resourceRead",
                json!({"name":"scenarios/scene.json"})
            )
            .await
            .json::<Value>()
            .await
            .unwrap()["content"],
        content
    );
    assert_eq!(
        service
            .rpc(
                &cookie,
                "resourceSave",
                json!({"name":"../escape.json","content":content})
            )
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let oversized = service
        .rpc(
            &cookie,
            "resourceSave",
            json!({"name":"oversize.json","content":" ".repeat(5000)}),
        )
        .await;
    assert_eq!(oversized.status(), StatusCode::PAYLOAD_TOO_LARGE);
    service.close().await;
}

#[tokio::test]
async fn two_sessions_share_tasks_logout_and_sse_detachment_do_not_cancel_manual_terminal() {
    let service = Service::new(Duration::from_secs(60)).await;
    let a = service.login().await;
    let b = service.login().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let request = input(listener.local_addr().unwrap().port());
    let started: Value = service
        .rpc(&a, "start", request.clone())
        .await
        .json()
        .await
        .unwrap();
    let id = started["id"].as_str().unwrap();
    let mut peer = listener.accept().await.unwrap().0;
    assert!(
        tokio::time::timeout(Duration::from_millis(40), peer.read_u8())
            .await
            .is_err()
    );
    let retry: Value = service
        .rpc(&b, "start", request)
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(retry["id"], id);
    let mut stream = service
        .client
        .get(format!("{}/api/v1/events", service.url))
        .header("Cookie", &a)
        .send()
        .await
        .unwrap();
    let event = stream.chunk().await.unwrap().unwrap();
    assert!(String::from_utf8_lossy(&event).contains("snapshot"));
    drop(stream);
    let logout = service
        .client
        .delete(format!("{}/api/v1/session", service.url))
        .header("Cookie", &a)
        .header("Origin", &service.url)
        .send()
        .await
        .unwrap();
    assert_eq!(logout.status(), StatusCode::OK);
    assert_eq!(
        service.rpc(&a, "snapshot", json!({})).await.status(),
        StatusCode::UNAUTHORIZED
    );
    tokio::time::sleep(Duration::from_millis(280)).await;
    let current: Value = service
        .rpc(&b, "task", json!({"taskId":id}))
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(current["state"], "running");
    let terminal = current["snapshot"]["terminals"][0]["id"].as_str().unwrap();
    let raw = "7E00017DFF7E";
    assert_eq!(
        service
            .rpc(
                &b,
                "send",
                json!({"taskId":id,"terminalId":terminal,"rawHex":raw})
            )
            .await
            .status(),
        StatusCode::OK
    );
    let mut bytes = [0u8; 6];
    peer.read_exact(&mut bytes).await.unwrap();
    assert_eq!(HexBytes::from(bytes.to_vec()).to_string(), raw);
    let sent: Value = service
        .rpc(
            &b,
            "send",
            json!({"taskId":id,"terminalId":terminal,"body":{"type":"heartbeat"}}),
        )
        .await
        .json()
        .await
        .unwrap();
    assert!(sent["requestId"].is_string());
    let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
    let mut buffer = [0; 512];
    let count = peer.read(&mut buffer).await.unwrap();
    let frame = decoder.push(&buffer[..count]).remove(0).unwrap();
    assert_eq!(frame.header.header.message_id, 2);
    let ack = MessageBody::PlatformAck(CommonAck {
        reply_serial_number: frame.header.header.serial_number,
        reply_message_id: 2,
        result: 0,
    });
    let header = FrameHeader::new(
        ProtocolVersion::V2019,
        0x8001,
        PhoneNumber::new("00000000000000000001").unwrap(),
        123,
    );
    peer.write_all(&encode_message(&header, &ack, 1023).unwrap()[0])
        .await
        .unwrap();
    assert_eq!(
        service.rpc(&b, "stop", json!({"taskId":id})).await.status(),
        StatusCode::OK
    );
    let report = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let response = service
                .client
                .get(format!("{}/api/v1/reports/{id}", service.url))
                .header("Cookie", &b)
                .send()
                .await
                .unwrap();
            if response.status() == StatusCode::OK {
                assert!(
                    response.headers()["content-disposition"]
                        .to_str()
                        .unwrap()
                        .contains("attachment")
                );
                break response.json::<Value>().await.unwrap();
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(report["outcome"], "cancelled");
    assert_eq!(report["metrics"]["rawBuffers"], 1);
    service.close().await;
}

#[tokio::test]
async fn expired_sessions_close_sse_and_keep_the_task_running() {
    let service = Service::new(Duration::from_millis(200)).await;
    let cookie = service.login().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let task: Value = service
        .rpc(
            &cookie,
            "start",
            input(listener.local_addr().unwrap().port()),
        )
        .await
        .json()
        .await
        .unwrap();
    let _peer = listener.accept().await.unwrap();
    let mut stream = service
        .client
        .get(format!("{}/api/v1/events", service.url))
        .header("Cookie", &cookie)
        .send()
        .await
        .unwrap();
    stream.chunk().await.unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        while stream.chunk().await.unwrap().is_some() {}
    })
    .await
    .unwrap();
    assert_eq!(
        service.rpc(&cookie, "snapshot", json!({})).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        service
            .registry
            .task(task["id"].as_str().unwrap())
            .await
            .unwrap()
            .state,
        TaskState::Running
    );
    service.close().await;
}

#[test]
fn independent_process_requires_password_before_starting() {
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_jt808-web"))
        .env_remove("JT808_WEB_PASSWORD")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("JT808_WEB_PASSWORD"));
}
