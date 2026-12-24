//! A real HTTP child process, including a client that never receives its start
//! response. Uses only this project's isolated workspace and loopback peers.
use jt808_scenario::RunReport;
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use std::{
    path::Path,
    process::{Child, Command, Stdio},
    time::Duration,
};
use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpStream},
};
struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn start(root: &Path, port: u16) -> Process {
    Process(
        Command::new(env!("CARGO_BIN_EXE_jt808-simulator-web"))
            .args([
                "--bind",
                "127.0.0.1",
                "--port",
                &port.to_string(),
                "--data-dir",
                root.join("workspace").to_str().unwrap(),
                "--static-dir",
                root.join("assets").to_str().unwrap(),
                "--registration-open",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    )
}
async fn ready(client: &Client, url: &str, process: &mut Process) {
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            assert!(
                process.0.try_wait().unwrap().is_none(),
                "web process exited before readiness"
            );
            if let Ok(r) = client
                .get(format!("{url}/api/v1/initialization"))
                .send()
                .await
            {
                assert_eq!(r.status(), StatusCode::OK);
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}
async fn login(client: &Client, url: &str) -> String {
    let r = client
        .post(format!("{url}/api/v1/session"))
        .header("Origin", url)
        .json(&json!({"username":"alice","password":"process-test-password"}))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    r.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned()
}
async fn rpc(client: &Client, url: &str, cookie: &str, operation: &str, input: Value) -> Value {
    let r = client
        .post(format!("{url}/api/v1/rpc"))
        .header("Origin", url)
        .header("Cookie", cookie)
        .json(&json!({"operation":operation,"input":input}))
        .send()
        .await
        .unwrap();
    let status = r.status();
    let body = r.text().await.unwrap();
    assert_eq!(status, StatusCode::OK, "{operation}: {body}");
    serde_json::from_str(&body).unwrap()
}
fn config(port: u16) -> Value {
    json!({"profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"scenario":"builtin:register-location","duration":"60s","limits":{"reconnectAttempts":0,"responseTimeout":"60s","shutdownGrace":"100ms"},"groups":[{"version":"2019","range":{"start":"00000000000000000001","end":"00000000000000000001"},"count":1}]},"resources":{},"execution":{"duration":{"mode":"continuous"},"reconnect":{"mode":"finite","attempts":0},"failure":"continue","recovery":{"source":"builtin"}},"retention":{},"reference":null})
}
async fn finished(client: &Client, url: &str, cookie: &str, id: &Value) -> Value {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let run = rpc(client, url, cookie, "runGet", json!({"runId":id})).await;
            if run["lifecycle"] == "finished" {
                return run;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap()
}
#[tokio::test]
async fn independent_web_process_keeps_accounts_and_original_requests_across_lost_response_crash_and_sigterm()
 {
    let root = std::env::temp_dir().join(format!(
        "jt808-web-process-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(root.join("assets")).unwrap();
    std::fs::write(
        root.join("assets/index.html"),
        "<title>Process fixture</title>",
    )
    .unwrap();
    let reserved = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = reserved.local_addr().unwrap().port();
    drop(reserved);
    let peer = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let peer_port = peer.local_addr().unwrap().port();
    let url = format!("http://127.0.0.1:{port}");
    let client = Client::builder().no_proxy().build().unwrap();
    let mut process = start(&root, port);
    ready(&client, &url, &mut process).await;
    assert_eq!(
        client
            .post(format!("{url}/api/v1/account/register"))
            .header("Origin", &url)
            .json(&json!({"username":"alice","password":"process-test-password"}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    let cookie = login(&client, &url).await;
    let p = rpc(
        &client,
        &url,
        &cookie,
        "projectCreate",
        json!({"name":"process project","description":"","config":config(peer_port)}),
    )
    .await;
    let project = p["summary"]["id"].clone();
    let request = |id: &str| json!({"controlEpoch":"0","requestId":id,"projects":[{"projectId":project,"revision":1}]});
    let completed = rpc(
        &client,
        &url,
        &cookie,
        "projectsStart",
        request("finished-before-crash"),
    )
    .await;
    let completed_id = completed["members"][0]["runId"].clone();
    let _first = peer.accept().await.unwrap();
    rpc(
        &client,
        &url,
        &cookie,
        "projectsStop",
        json!({"controlEpoch":"0","requestId":"stop-completed","projectIds":[project]}),
    )
    .await;
    assert_eq!(
        finished(&client, &url, &cookie, &completed_id).await["outcome"],
        "cancelled"
    );
    let before = rpc(
        &client,
        &url,
        &cookie,
        "runReport",
        json!({"runId":completed_id}),
    )
    .await;
    // Do not read any response from this client. A target connection proves the
    // durable acceptance happened before the socket and host are terminated.
    let original = request("lost-response-at-crash");
    let payload = json!({"operation":"projectsStart","input":original}).to_string();
    let mut lost = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    lost.write_all(format!("POST /api/v1/rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: {url}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{payload}",payload.len()).as_bytes()).await.unwrap();
    let _second = tokio::time::timeout(Duration::from_secs(5), peer.accept())
        .await
        .unwrap()
        .unwrap();
    drop(lost);
    let accepted = rpc(
        &client,
        &url,
        &cookie,
        "requestResult",
        json!({"requestId":"lost-response-at-crash"}),
    )
    .await;
    let run_id = accepted["members"][0]["runId"].clone();
    // Preserve a known durable observation before the abrupt exit; the lost
    // request response itself is already gone and cannot be recovered by its
    // client. A crash before the first seal legitimately has no saved-at time.
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            // projectGet reads the committed summary; runGet may overlay a
            // fresher in-memory health value that is not durable yet.
            let saved = rpc(
                &client,
                &url,
                &cookie,
                "projectGet",
                json!({"projectId":project}),
            )
            .await;
            if !saved["summary"]["activeRun"]["health"]["lastPersistedAt"].is_null() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    process.0.kill().unwrap();
    process.0.wait().unwrap();
    let mut restarted = start(&root, port);
    ready(&client, &url, &mut restarted).await;
    // Persisted sessions remain valid after a process restart; no login is needed
    // for recovery. This project deliberately has auto-run disabled by default.
    assert_eq!(
        client
            .get(format!("{url}/api/v1/snapshot"))
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        rpc(&client, &url, &cookie, "projectsStart", original).await,
        accepted
    );
    assert_eq!(
        finished(&client, &url, &cookie, &run_id).await["outcome"],
        "interrupted"
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(150), peer.accept())
            .await
            .is_err()
    );
    let report: RunReport = serde_json::from_value(
        rpc(&client, &url, &cookie, "runReport", json!({"runId":run_id})).await,
    )
    .unwrap();
    assert!(report.history_gap);
    assert!(report.last_saved_at.is_some());
    assert_eq!(
        rpc(
            &client,
            &url,
            &cookie,
            "runReport",
            json!({"runId":completed_id})
        )
        .await,
        before
    );
    #[cfg(unix)]
    {
        let graceful = rpc(
            &client,
            &url,
            &cookie,
            "projectsStart",
            request("graceful-sigterm"),
        )
        .await;
        let _third = peer.accept().await.unwrap();
        assert!(
            Command::new("kill")
                .args(["-TERM", &restarted.0.id().to_string()])
                .status()
                .unwrap()
                .success()
        );
        tokio::time::timeout(Duration::from_secs(10), async {
            while restarted.0.try_wait().unwrap().is_none() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let mut last = start(&root, port);
        ready(&client, &url, &mut last).await;
        let saved = rpc(
            &client,
            &url,
            &cookie,
            "runReport",
            json!({"runId":graceful["members"][0]["runId"]}),
        )
        .await;
        assert_eq!(saved["outcome"], "interrupted");
        assert!(
            tokio::time::timeout(Duration::from_millis(150), peer.accept())
                .await
                .is_err()
        );
        last.0.kill().unwrap();
        last.0.wait().unwrap();
    }
    std::fs::remove_dir_all(root).unwrap();
}
