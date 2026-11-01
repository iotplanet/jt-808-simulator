use jt808_scenario::RunReport;
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};
use tokio::net::TcpListener;

struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn start(root: &Path, port: u16) -> Process {
    Process(
        Command::new(env!("CARGO_BIN_EXE_jt808-web"))
            .args([
                "--port",
                &port.to_string(),
                "--data-dir",
                root.join("workspace").to_str().unwrap(),
                "--static-dir",
                root.join("assets").to_str().unwrap(),
            ])
            .env("JT808_WEB_PASSWORD", "process-fixture-password")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    )
}
async fn ready(client: &Client, url: &str, process: &mut Process) -> String {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            assert!(
                process.0.try_wait().unwrap().is_none(),
                "web process exited before readiness"
            );
            if let Ok(response) = client
                .post(format!("{url}/api/v1/session"))
                .header("Origin", url)
                .json(&json!({"password":"process-fixture-password"}))
                .send()
                .await
            {
                assert_eq!(response.status(), StatusCode::OK);
                return response.headers()["set-cookie"]
                    .to_str()
                    .unwrap()
                    .split(';')
                    .next()
                    .unwrap()
                    .to_owned();
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap()
}
async fn rpc(client: &Client, url: &str, cookie: &str, operation: &str, input: Value) -> Value {
    let response = client
        .post(format!("{url}/api/v1/rpc"))
        .header("Origin", url)
        .header("Cookie", cookie)
        .json(&json!({"operation":operation,"input":input}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "{operation}");
    response.json().await.unwrap()
}
fn input(id: &str, port: u16) -> Value {
    json!({"requestId":id,"kind":"terminal","profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"scenario":"builtin:register-location","duration":"60s","limits":{"reconnectAttempts":0,"shutdownGrace":"100ms"},"groups":[{"version":"2019","range":{"start":"00000000000000000001","end":"00000000000000000001"},"count":1}]}})
}
async fn finished(client: &Client, url: &str, cookie: &str, id: &Value) -> Value {
    tokio::time::timeout(Duration::from_secs(4), async {
        loop {
            let task = rpc(client, url, cookie, "task", json!({"taskId":id})).await;
            if task["state"] != "running" {
                return task;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap()
}
#[tokio::test]
async fn independent_web_process_recovers_crash_without_reconnecting_and_handles_sigterm() {
    let root: PathBuf =
        std::env::temp_dir().join(format!("jt808-web-process-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("assets")).unwrap();
    std::fs::write(
        root.join("assets/index.html"),
        "<title>Process test</title>",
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
    let cookie = ready(&client, &url, &mut process).await;
    let completed = rpc(
        &client,
        &url,
        &cookie,
        "start",
        input("finished-before-crash", peer_port),
    )
    .await;
    let _first = peer.accept().await.unwrap();
    rpc(
        &client,
        &url,
        &cookie,
        "stop",
        json!({"taskId":completed["id"]}),
    )
    .await;
    assert_eq!(
        finished(&client, &url, &cookie, &completed["id"]).await["state"],
        "cancelled"
    );
    let original = input("running-at-crash", peer_port);
    let running = rpc(&client, &url, &cookie, "start", original.clone()).await;
    let _second = peer.accept().await.unwrap();
    let stream = client
        .get(format!("{url}/api/v1/events"))
        .header("Cookie", &cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(stream.status(), StatusCode::OK);
    drop(stream);
    tokio::time::sleep(Duration::from_millis(1100)).await;
    process.0.kill().unwrap();
    process.0.wait().unwrap();
    let mut restarted = start(&root, port);
    let next_cookie = ready(&client, &url, &mut restarted).await;
    assert_eq!(
        client
            .get(format!("{url}/api/v1/snapshot"))
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let recovered = rpc(&client, &url, &next_cookie, "start", original).await;
    assert_eq!(recovered["id"], running["id"]);
    assert_eq!(recovered["state"], "interrupted");
    assert_eq!(recovered["historyGap"], true);
    assert!(
        tokio::time::timeout(Duration::from_millis(150), peer.accept())
            .await
            .is_err()
    );
    let report = rpc(
        &client,
        &url,
        &next_cookie,
        "report",
        json!({"taskId":running["id"]}),
    )
    .await;
    let report: RunReport = serde_json::from_value(report).unwrap();
    assert!(report.history_gap);
    assert!(report.last_saved_at.is_some());
    let previous = rpc(
        &client,
        &url,
        &next_cookie,
        "report",
        json!({"taskId":completed["id"]}),
    )
    .await;
    assert_eq!(previous["outcome"], "cancelled");
    #[cfg(unix)]
    {
        let accepted = rpc(
            &client,
            &url,
            &next_cookie,
            "start",
            input("graceful-sigterm", peer_port),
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
        tokio::time::timeout(Duration::from_secs(4), async {
            while restarted.0.try_wait().unwrap().is_none() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let saved: Value = serde_json::from_slice(
            &std::fs::read(
                root.join("workspace/tasks")
                    .join(format!("{}.json", accepted["id"].as_str().unwrap())),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(saved["summary"]["state"], "interrupted");
        assert_eq!(saved["report"]["outcome"], "interrupted");
    }
}
