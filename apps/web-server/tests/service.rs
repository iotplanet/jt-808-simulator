use jt808_host::*;
use jt808_protocol::*;
use jt808_web::*;
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

struct Service {
    root: PathBuf,
    url: String,
    client: Client,
    host: ProjectHost,
    worker: tokio::task::JoinHandle<()>,
}
static DIRECTORIES: AtomicU64 = AtomicU64::new(0);
impl Service {
    async fn new(ttl: Duration) -> Self {
        Self::configured(ttl, true, false).await
    }
    async fn configured(ttl: Duration, registration: bool, legacy: bool) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let root = std::env::temp_dir().join(format!(
            "jt808-http-projects-{}-{}-{}",
            std::process::id(),
            DIRECTORIES.fetch_add(1, Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let assets = root.join("assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(
            assets.join("index.html"),
            "<!doctype html><title>JT808 Web</title>",
        )
        .unwrap();
        if legacy {
            std::fs::create_dir_all(root.join("workspace/resources")).unwrap();
            std::fs::write(
                root.join("workspace/resources/profile.json"),
                serde_json::to_vec(&config(3927, "00000000000000000001")["profile"]).unwrap(),
            )
            .unwrap();
        }
        let host = ProjectHost::open(
            root.join("workspace"),
            ProjectHostOptions {
                accounts: AccountOptions {
                    session_ttl: ttl,
                    registration_open: registration,
                    ..Default::default()
                },
                legacy_claim: LegacyClaimMode::Web {
                    former_password: Some("old-deployment-secret".into()),
                },
                execution_location: "web-server".into(),
                events: ProjectEventOptions {
                    replay_count: 2,
                    ..Default::default()
                },
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let app = WebApplication::new(host.clone(), WebConfig::local(port, assets)).unwrap();
        let worker = tokio::spawn(async move {
            axum::serve(listener, app.router(65536)).await.unwrap();
        });
        Self {
            root,
            url: format!("http://127.0.0.1:{port}"),
            client: Client::builder().no_proxy().build().unwrap(),
            host,
            worker,
        }
    }
    async fn post(&self, path: &str, cookie: &str, input: Value) -> reqwest::Response {
        self.client
            .post(format!("{}{path}", self.url))
            .header("Origin", &self.url)
            .header("Cookie", cookie)
            .json(&input)
            .send()
            .await
            .unwrap()
    }
    async fn get(&self, path: &str, cookie: &str) -> reqwest::Response {
        self.client
            .get(format!("{}{path}", self.url))
            .header("Cookie", cookie)
            .send()
            .await
            .unwrap()
    }
    async fn register(&self, name: &str) {
        assert_eq!(
            self.post(
                "/api/v1/account/register",
                "",
                json!({"username":name,"password":"test-password"})
            )
            .await
            .status(),
            StatusCode::OK
        );
    }
    async fn login(&self, name: &str) -> String {
        let response = self
            .post(
                "/api/v1/session",
                "",
                json!({"username":name,"password":"test-password"}),
            )
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .to_owned();
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("SameSite=Strict"));
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["session"]["user"]["username"], name);
        assert!(body.get("token").is_none());
        assert!(body.get("sharedWorkspace").is_none());
        cookie.split(';').next().unwrap().into()
    }
    async fn rpc(&self, cookie: &str, operation: &str, input: Value) -> reqwest::Response {
        self.post(
            "/api/v1/rpc",
            cookie,
            json!({"operation":operation,"input":input}),
        )
        .await
    }
    async fn value(&self, cookie: &str, operation: &str, input: Value) -> Value {
        let response = self.rpc(cookie, operation, input).await;
        let status = response.status();
        let raw = response.text().await.unwrap();
        let body: Value = serde_json::from_str(&raw)
            .unwrap_or_else(|error| panic!("{operation} HTTP {status}: {raw}: {error}"));
        assert_eq!(status, StatusCode::OK, "{operation}: {body}");
        body
    }
    async fn create(&self, cookie: &str, name: &str, port: u16, phone: &str) -> String {
        self.value(
            cookie,
            "projectCreate",
            json!({"name":name,"description":"private project","config":config(port,phone)}),
        )
        .await["summary"]["id"]
            .as_str()
            .unwrap()
            .into()
    }
    async fn logout(&self, cookie: &str) {
        assert_eq!(
            self.client
                .delete(format!("{}/api/v1/session", self.url))
                .header("Origin", &self.url)
                .header("Cookie", cookie)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::OK
        );
    }
    async fn close(self) {
        self.host.shutdown().await.unwrap();
        self.worker.abort();
        let _ = self.worker.await;
        std::fs::remove_dir_all(self.root).unwrap();
    }
}
#[tokio::test]
async fn remembered_login_uses_expiring_http_only_cookie_and_logout_revokes_it() {
    let service = Service::new(Duration::from_secs(600)).await;
    service.register("alice").await;
    let normal = service
        .post(
            "/api/v1/session",
            "",
            json!({"username":"alice","password":"test-password"}),
        )
        .await;
    assert_eq!(normal.status(), StatusCode::OK);
    let normal_cookie = normal.headers()["set-cookie"].to_str().unwrap();
    assert!(normal_cookie.contains("HttpOnly; SameSite=Strict"));
    assert!(!normal_cookie.contains("Max-Age"));
    let normal_body: Value = normal.json().await.unwrap();

    let remembered = service
        .post(
            "/api/v1/session",
            "",
            json!({"username":"alice","password":"test-password","remember":true}),
        )
        .await;
    assert_eq!(remembered.status(), StatusCode::OK);
    let cookie = remembered.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(cookie.contains("HttpOnly; SameSite=Strict; Max-Age=2592000"));
    let remembered_body: Value = remembered.json().await.unwrap();
    assert!(remembered_body.get("token").is_none());
    assert!(
        remembered_body["session"]["expiresAt"].as_str().unwrap()
            > normal_body["session"]["expiresAt"].as_str().unwrap()
    );
    let cookie = cookie.split(';').next().unwrap();
    let restored = service.get("/api/v1/session", cookie).await;
    assert_eq!(restored.status(), StatusCode::OK);
    assert_eq!(restored.json::<Value>().await.unwrap(), remembered_body);
    let logout = service
        .client
        .delete(format!("{}/api/v1/session", service.url))
        .header("Origin", &service.url)
        .header("Cookie", cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(logout.status(), StatusCode::OK);
    assert!(
        logout.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
    assert_eq!(
        service.get("/api/v1/session", cookie).await.status(),
        StatusCode::UNAUTHORIZED
    );

    let remembered = service
        .post(
            "/api/v1/session",
            "",
            json!({"username":"alice","password":"test-password","remember":true}),
        )
        .await;
    let cookie = remembered.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    let normal = service.login("alice").await;
    assert_eq!(
        service
            .post(
                "/api/v1/account/password",
                &normal,
                json!({"currentPassword":"test-password","newPassword":"new-password"})
            )
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        service.get("/api/v1/session", &cookie).await.status(),
        StatusCode::UNAUTHORIZED
    );
    service.close().await;
}

fn config(port: u16, phone: &str) -> Value {
    json!({"profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"scenario":"builtin:register-location","duration":"60s","groups":[{"version":"2019","range":{"start":phone,"end":phone},"count":1}],"limits":{"responseTimeout":"500ms","connectTimeout":"500ms","shutdownGrace":"30ms","reconnectAttempts":0}},"resources":{"scenarios/exact.json":"{ \"formatVersion\": 1, \"name\": \"precise\", \"variables\": {\"seed\":18446744073709551615}, \"steps\": [] }"},"execution":{"duration":{"mode":"continuous"},"reconnect":{"mode":"finite","attempts":0},"failure":"continue","recovery":{"source":"builtin"}},"retention":{},"reference":null})
}
fn start(project: &str) -> Value {
    json!({"controlEpoch":"0","requestId":"same-request","projects":[{"projectId":project,"revision":1}]})
}
async fn mock() -> (u16, Arc<AtomicU64>, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let count = Arc::new(AtomicU64::new(0));
    let accepted = count.clone();
    let worker = tokio::spawn(async move {
        let mut peers = tokio::task::JoinSet::new();
        loop {
            tokio::select! {result=listener.accept()=>{
                let (mut stream,_)=result.unwrap();accepted.fetch_add(1,Ordering::Relaxed);
                peers.spawn(async move {
                    let mut decoder=FrameDecoder::new(DecodeOptions::default()).unwrap();let mut buffer=[0u8;8192];
                    loop {let Ok(size)=stream.read(&mut buffer).await else {return;};if size==0 {return;}
                        for frame in decoder.push(&buffer[..size]) {let frame=frame.unwrap();let h=&frame.header.header;
                            let body=if h.message_id==0x100 {MessageBody::RegistrationAck(RegistrationAck {reply_serial_number:h.serial_number,result:0,authentication_code:Some("test".into())})}else {MessageBody::PlatformAck(CommonAck {reply_serial_number:h.serial_number,reply_message_id:h.message_id,result:0})};
                            let bytes=encode_message(&FrameHeader::new(h.version.unwrap_or(ProtocolVersion::V2013),body.message_id(),h.phone_number.clone(),1),&body,1023).unwrap().concat();if stream.write_all(&bytes).await.is_err() {return;}
                        }
                    }
                });
            },_=peers.join_next(),if !peers.is_empty()=>{}}
        }
    });
    (port, count, worker)
}
async fn first_event(response: &mut reqwest::Response) -> Value {
    tokio::time::timeout(Duration::from_secs(3), async {
        let mut bytes = Vec::new();
        loop {
            bytes.extend_from_slice(&response.chunk().await.unwrap().expect("SSE ended"));
            if let Some(end) = bytes.windows(2).position(|v| v == b"\n\n") {
                let text = std::str::from_utf8(&bytes[..end]).unwrap();
                if let Some(data) = text
                    .lines()
                    .find_map(|line| line.strip_prefix("data:").map(str::trim_start))
                {
                    return serde_json::from_str(data).unwrap();
                }
                bytes.drain(..end + 2);
            }
        }
    })
    .await
    .unwrap()
}
async fn online(service: &Service, cookie: &str, run: &str) {
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let state = service
                .value(cookie, "runMonitor", json!({"runId":run}))
                .await;
            if state["snapshot"]["terminals"]
                .as_array()
                .is_some_and(|items| items.iter().any(|t| t["state"] == "online"))
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn authenticated_project_http_preserves_origin_file_and_upload_boundaries() {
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
    let init: Value = service
        .get("/api/v1/initialization", "")
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(init, json!({"registrationOpen":true,"legacy":"empty"}));
    for path in [
        "capabilities",
        "snapshot",
        "projects",
        "projects/unknown",
        "projects/unknown/export",
        "projects/unknown/resources/file.json",
        "events",
        "reports/unknown",
    ] {
        assert_eq!(
            service.get(&format!("/api/v1/{path}"), "").await.status(),
            StatusCode::UNAUTHORIZED,
            "{path}"
        );
    }
    service.register("alice").await;
    service.register("bob").await;
    let cookie = service.login("alice").await;
    let other = service.login("bob").await;
    let alice_session: Value = service
        .get("/api/v1/session", &cookie)
        .await
        .json()
        .await
        .unwrap();
    let context = alice_session["generation"].as_str().unwrap();
    // A different tab can replace the shared browser cookie. The old tab's
    // generation must fail before it creates or reads anything as Bob.
    let stale=service.client.post(format!("{}/api/v1/rpc",service.url))
        .header("Origin", &service.url).header("Cookie", &other).header("X-JT808-Session", context)
        .json(&json!({"operation":"projectCreate","input":{"name":"old-tab","description":"","config":config(3927,"00000000000000000001")}})).send().await.unwrap();
    assert_eq!(stale.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        service
            .get(&format!("/api/v1/events?generation={context}"), &other)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        service
            .client
            .delete(format!("{}/api/v1/session", service.url))
            .header("Origin", &service.url)
            .header("Cookie", &other)
            .header("X-JT808-Session", context)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        service.get("/api/v1/session", &other).await.status(),
        StatusCode::OK
    );
    for password in ["wrong-password", "test-password"] {
        let user = if password == "test-password" {
            "unknown"
        } else {
            "alice"
        };
        assert_eq!(
            service
                .post(
                    "/api/v1/session",
                    "",
                    json!({"username":user,"password":password})
                )
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        service.get("/api/v1/session", &cookie).await.status(),
        StatusCode::OK
    );
    for origin in [None, Some("https://other.example")] {
        let mut request = service
            .client
            .post(format!("{}/api/v1/rpc", service.url))
            .header("Cookie", &cookie)
            .json(&json!({"operation":"snapshot","input":{}}));
        if let Some(origin) = origin {
            request = request.header("Origin", origin);
        }
        assert_eq!(
            request.send().await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
    }
    for operation in [
        "start",
        "stop",
        "resources",
        "resourceRead",
        "resourceSave",
        "referenceConfigure",
    ] {
        assert_eq!(
            service.rpc(&cookie, operation, json!({})).await.status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    for path in ["jobs", "resources", "resources/anything.json"] {
        assert_eq!(
            service
                .get(&format!("/api/v1/{path}"), &cookie)
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
    }
    let capability = service.value(&cookie, "capabilities", json!({})).await;
    assert_eq!(capability["executionLocation"], "web-server");
    let activity = service
        .value(
            &cookie,
            "dashboardActivity",
            json!({"from":"2026-11-08T00:00:00Z","until":"2026-11-09T00:00:00Z"}),
        )
        .await;
    assert_eq!(activity["hours"], json!([]));
    assert!(
        service
            .rpc(
                &cookie,
                "dashboardActivity",
                json!({"from":"2026-01-01T00:00:00Z","until":"2026-11-09T00:00:00Z"})
            )
            .await
            .status()
            .is_client_error()
    );
    let encoded=service.value(&cookie,"codecEncode",json!({"message":{"header":{"messageId":2,"version":"2019","phoneNumber":"00000000000000000001","serialNumber":0,"encryption":0,"reserved":false,"packet":null},"body":{"type":"heartbeat"}}})).await;
    assert_eq!(encoded["header"]["phoneNumber"], "00000000000000000001");
    let decoded = service
        .value(
            &cookie,
            "codecDecode",
            json!({"hex":encoded["frames"][0],"version":"2019"}),
        )
        .await;
    assert_eq!(decoded["body"]["type"], "heartbeat");
    let project = service
        .create(&cookie, "alice-secret", 3927, "00000000000000000001")
        .await;
    let resource = service
        .get(
            &format!("/api/v1/projects/{project}/resources/scenarios/exact.json"),
            &cookie,
        )
        .await;
    assert_eq!(resource.status(), StatusCode::OK);
    assert!(
        resource.headers()["content-disposition"]
            .to_str()
            .unwrap()
            .contains("attachment")
    );
    assert_eq!(
        resource.text().await.unwrap(),
        config(3927, "00000000000000000001")["resources"]["scenarios/exact.json"]
            .as_str()
            .unwrap()
    );
    let exported = service
        .get(&format!("/api/v1/projects/{project}/export"), &cookie)
        .await;
    assert_eq!(exported.status(), StatusCode::OK);
    let document: Value = exported.json().await.unwrap();
    assert_eq!(document["documentType"], "project");
    for suffix in ["", "/export", "/resources/scenarios/exact.json"] {
        let foreign = service
            .get(&format!("/api/v1/projects/{project}{suffix}"), &other)
            .await;
        let absent = service
            .get(&format!("/api/v1/projects/absent{suffix}"), &other)
            .await;
        assert_eq!(foreign.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            foreign.json::<Value>().await.unwrap(),
            absent.json::<Value>().await.unwrap()
        );
    }
    assert_eq!(
        service
            .rpc(
                &cookie,
                "projectGet",
                json!({"projectId":project,"owner":"other"})
            )
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        service
            .rpc(
                &cookie,
                "projectImport",
                json!({"name":"oversize","content":" ".repeat(70000),"resources":{},"profile":null})
            )
            .await
            .status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert_eq!(
        service
            .value(&other, "projectList", json!({"offset":0,"limit":10}))
            .await,
        json!([])
    );
    service.close().await;
}

#[tokio::test]
async fn users_and_sessions_control_only_owned_runs_and_revocation_keeps_execution_alive() {
    let service = Service::new(Duration::from_secs(60)).await;
    service.register("alice").await;
    service.register("bob").await;
    let a = service.login("alice").await;
    let a2 = service.login("alice").await;
    let b = service.login("bob").await;
    let (port, connections, server) = mock().await;
    let pa = service
        .create(&a, "alice", port, "00000000000000000001")
        .await;
    let pb = service
        .create(&b, "bob", port, "00000000000000000002")
        .await;
    let ga = service.value(&a, "projectsStart", start(&pa)).await;
    let gb = service.value(&b, "projectsStart", start(&pb)).await;
    assert_eq!(ga, service.value(&a2, "projectsStart", start(&pa)).await);
    assert_ne!(ga["members"][0]["runId"], gb["members"][0]["runId"]);
    let ra = ga["members"][0]["runId"].as_str().unwrap();
    let rb = gb["members"][0]["runId"].as_str().unwrap();
    online(&service, &a, ra).await;
    online(&service, &b, rb).await;
    assert_eq!(connections.load(Ordering::Relaxed), 2);
    assert_eq!(
        service
            .rpc(&b, "runGet", json!({"runId":ra}))
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        service
            .rpc(
                &b,
                "projectsStop",
                json!({"controlEpoch":"0","requestId":"foreign-stop","projectIds":[pa]})
            )
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    let sent=service.value(&a,"runSend",json!({"runId":ra,"terminalId":"00000000000000000001","body":{"type":"heartbeat"},"rawHex":null})).await;
    assert!(sent["requestId"].as_str().is_some());
    let mut stream = service.get("/api/v1/events", &a).await;
    assert_eq!(first_event(&mut stream).await["type"], "snapshot");
    service.logout(&a).await;
    assert_eq!(
        service.rpc(&a, "snapshot", json!({})).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert!(
        tokio::time::timeout(Duration::from_secs(2), async {
            while stream.chunk().await.unwrap().is_some() {}
        })
        .await
        .is_ok()
    );
    assert_ne!(
        service.value(&a2, "runGet", json!({"runId":ra})).await["lifecycle"],
        "finished"
    );
    let mut stream = service.get("/api/v1/events", &a2).await;
    first_event(&mut stream).await;
    assert_eq!(
        service
            .post(
                "/api/v1/account/password",
                &a2,
                json!({"currentPassword":"test-password","newPassword":"new-test-password"})
            )
            .await
            .status(),
        StatusCode::OK
    );
    assert!(
        tokio::time::timeout(Duration::from_secs(2), async {
            while stream.chunk().await.unwrap().is_some() {}
        })
        .await
        .is_ok()
    );
    assert_eq!(
        service
            .rpc(&a2, "projectList", json!({"offset":0,"limit":10}))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_ne!(
        service.value(&b, "runGet", json!({"runId":rb})).await["lifecycle"],
        "finished"
    );
    let response = service
        .post(
            "/api/v1/session",
            "",
            json!({"username":"alice","password":"new-test-password"}),
        )
        .await;
    assert_eq!(response.status(), StatusCode::OK);
    let anew = response.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    service
        .value(
            &anew,
            "projectsStop",
            json!({"controlEpoch":"0","requestId":"stop-own","projectIds":[pa]}),
        )
        .await;
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if service.value(&anew, "runGet", json!({"runId":ra})).await["lifecycle"] == "finished"
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(
        service
            .get(&format!("/api/v1/reports/{ra}"), &b)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    let report = service.get(&format!("/api/v1/reports/{ra}"), &anew).await;
    assert_eq!(report.status(), StatusCode::OK);
    assert!(
        report.headers()["content-disposition"]
            .to_str()
            .unwrap()
            .contains("attachment")
    );
    assert_eq!(connections.load(Ordering::Relaxed), 2);
    service.close().await;
    server.abort();
    let _ = server.await;
}

#[tokio::test]
async fn sse_private_cursors_resync_without_cross_user_data_or_false_gaps() {
    let service = Service::new(Duration::from_secs(60)).await;
    service.register("alice").await;
    service.register("bob").await;
    let a = service.login("alice").await;
    let b = service.login("bob").await;
    service
        .create(&a, "alice-secret", 3927, "00000000000000000001")
        .await;
    let mut sa = service.get("/api/v1/events", &a).await;
    let first = first_event(&mut sa).await;
    let cursor = first["cursor"].as_str().unwrap();
    service
        .create(&b, "bob-private", 3927, "00000000000000000002")
        .await;
    assert!(
        tokio::time::timeout(Duration::from_millis(350), sa.chunk())
            .await
            .is_err()
    );
    let mut sb = service
        .get(&format!("/api/v1/events?cursor={cursor}"), &b)
        .await;
    let event = first_event(&mut sb).await;
    assert_eq!(event["type"], "resync");
    assert!(!event.to_string().contains("alice-secret"));
    assert!(event.to_string().contains("bob-private"));
    drop(sb);
    for n in 0..4 {
        service
            .create(&a, &format!("extra-{n}"), 3927, "00000000000000000001")
            .await;
        service.value(&a, "snapshot", json!({})).await;
    }
    let mut replay = service
        .client
        .get(format!("{}/api/v1/events", service.url))
        .header("Cookie", &a)
        .header("Last-Event-ID", cursor)
        .send()
        .await
        .unwrap();
    let event = first_event(&mut replay).await;
    assert_eq!(event["type"], "resync");
    assert_eq!(event["snapshot"]["totalProjects"], 5);
    assert_eq!(event["snapshot"]["cursor"], event["cursor"]);
    drop(replay);
    drop(sa);
    service.close().await;
}

#[tokio::test]
async fn expired_sse_closes_while_the_project_remains_running() {
    let service = Service::new(Duration::from_millis(500)).await;
    service.register("alice").await;
    let a = service.login("alice").await;
    let (port, connections, server) = mock().await;
    let project = service
        .create(&a, "expiry", port, "00000000000000000001")
        .await;
    let group = service.value(&a, "projectsStart", start(&project)).await;
    let run = group["members"][0]["runId"].as_str().unwrap();
    online(&service, &a, run).await;
    let mut stream = service.get("/api/v1/events", &a).await;
    first_event(&mut stream).await;
    assert!(
        tokio::time::timeout(Duration::from_secs(2), async {
            while stream.chunk().await.unwrap().is_some() {}
        })
        .await
        .is_ok()
    );
    assert_eq!(
        service.rpc(&a, "snapshot", json!({})).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let renewed = service.login("alice").await;
    assert_ne!(
        service
            .value(&renewed, "runGet", json!({"runId":run}))
            .await["lifecycle"],
        "finished"
    );
    assert_eq!(connections.load(Ordering::Relaxed), 1);
    service.close().await;
    server.abort();
    let _ = server.await;
}

#[tokio::test]
async fn closed_registration_and_legacy_claim_have_distinct_authentication_boundaries() {
    let service = Service::configured(Duration::from_secs(60), false, true).await;
    assert_eq!(
        service
            .post(
                "/api/v1/account/register",
                "",
                json!({"username":"alice","password":"test-password"})
            )
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    for name in ["alice", "bob"] {
        service
            .host
            .accounts()
            .create_local_user(name, "test-password")
            .await
            .unwrap();
    }
    let a = service.login("alice").await;
    let b = service.login("bob").await;
    assert_eq!(
        service
            .value(&a, "projectList", json!({"offset":0,"limit":10}))
            .await,
        json!([])
    );
    assert_eq!(
        service
            .value(&b, "projectList", json!({"offset":0,"limit":10}))
            .await,
        json!([])
    );
    assert_eq!(
        service
            .rpc(&a, "legacyClaim", json!({"formerPassword":"wrong"}))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let receipt = service
        .value(
            &a,
            "legacyClaim",
            json!({"formerPassword":"old-deployment-secret"}),
        )
        .await;
    assert_eq!(receipt["projects"], 1);
    assert_eq!(
        receipt,
        service
            .value(
                &a,
                "legacyClaim",
                json!({"formerPassword":"old-deployment-secret"})
            )
            .await
    );
    assert_eq!(
        service.rpc(&b, "legacyReceipt", json!({})).await.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        service
            .value(&b, "projectList", json!({"offset":0,"limit":10}))
            .await,
        json!([])
    );
    service.close().await;
}

#[tokio::test]
async fn lab_library_is_private_and_revision_checked() {
    let service = Service::new(Duration::from_secs(300)).await;
    service.register("alice").await;
    service.register("bob").await;
    let a = service.login("alice").await;
    let b = service.login("bob").await;
    assert_eq!(
        service
            .rpc(
                &a,
                "labInspect",
                json!({"format":"hex","version":"2013","text":"a".repeat(65536)})
            )
            .await
            .status(),
        StatusCode::PAYLOAD_TOO_LARGE
    );
    let op = "labLibrary";
    let n=service.value(&a,op,json!({"action":"create","name":"draft","source":{"text":"7E 1","format":"hex","version":"2013"}})).await;
    let get = json!({"action":"get","id":n["id"]});
    assert_eq!(service.value(&a, op, get.clone()).await["text"], "7E 1");
    assert_eq!(
        service.rpc(&b, op, get).await.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        service
            .rpc(&a, op, json!({"action":"delete","id":n["id"],"revision":2}))
            .await
            .status(),
        StatusCode::CONFLICT
    );
    let page = service
        .value(
            &a,
            op,
            json!({"action":"list","scope":"children","limit":25,"offset":0}),
        )
        .await;
    assert_eq!(page["entries"][0], n);
    service.close().await;
}
