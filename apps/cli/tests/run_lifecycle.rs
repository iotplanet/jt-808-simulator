use serde_json::{Value, json};
use std::{
    io::Read,
    net::TcpListener,
    path::PathBuf,
    process::{Command, Output, Stdio},
    time::{Duration, Instant},
};

struct Files(PathBuf);
impl Files {
    fn new() -> Self {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "jt808-cli-lifecycle-{}-{suffix}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn write(&self, name: &str, value: Value) -> PathBuf {
        let path = self.0.join(name);
        std::fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
        path
    }
    fn profile(&self, port: u16, scene: Value) -> PathBuf {
        self.write(
            "scene.json",
            json!({"formatVersion":1,"name":"lifecycle","steps":scene}),
        );
        self.write("profile.json",json!({"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"scenario":"scene.json","duration":"30s","rampUp":"10s","groups":[{"version":"2013","range":{"start":"1","end":"10"},"count":10}],"limits":{"reconnectAttempts":0,"connectTimeout":"100ms","responseTimeout":"100ms","shutdownGrace":"100ms"}}))
    }
}
impl Drop for Files {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn cli(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_jt808"))
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn successful_local_scenario_and_connection_failure_save_versioned_reports() {
    let files = Files::new();
    let scenario=files.write("offline-scene.json",json!({"formatVersion":1,"name":"local-scene","steps":[{"id":"pause","type":"delay","duration":"1ms"}]}));
    let report_file = files.0.join("report.json");
    let output = cli(&[
        "scenario",
        "run",
        scenario.to_str().unwrap(),
        "--phone",
        "00001",
        "--version",
        "2011",
        "--output",
        report_file.to_str().unwrap(),
    ]);
    assert_eq!(
        output.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["outcome"], "passed");
    assert!(report["lastSavedAt"].is_string());
    assert_eq!(std::fs::read(&report_file).unwrap(), output.stdout);
    // Reserve then close a loopback port so no application is listening there.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    drop(listener);
    let output = cli(&[
        "terminal",
        "run",
        "--phone",
        "1",
        "--version",
        "2013",
        "--port",
        &port,
        "--duration",
        "100ms",
        "--output",
        report_file.to_str().unwrap(),
    ]);
    assert_eq!(
        output.status.code(),
        Some(1),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["terminalCounts"]["failed"], 1);
    assert_eq!(report["terminalCounts"]["online"], 0);
    assert_eq!(std::fs::read(&report_file).unwrap(), output.stdout);
    let saved = output.stdout;
    let invalid = cli(&[
        "load",
        "--group",
        "version=2011,range=1-2,count=3",
        "--output",
        report_file.to_str().unwrap(),
    ]);
    assert_eq!(invalid.status.code(), Some(2));
    assert!(invalid.stdout.is_empty());
    assert_eq!(std::fs::read(&report_file).unwrap(), saved);
}

#[cfg(unix)]
#[test]
fn sigint_stops_new_launches_closes_endpoints_and_saves_partial_report_with_exit_130() {
    let files = Files::new();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let profile = files.profile(
        listener.local_addr().unwrap().port(),
        json!([
            {"id":"connect","type":"connect"},{"id":"wait","type":"delay","duration":"30s"}
        ]),
    );
    let destination = files.0.join("cancelled.json");
    let mut child = Command::new(env!("CARGO_BIN_EXE_jt808"))
        .args([
            "load",
            "--profile",
            profile.to_str().unwrap(),
            "--output",
            destination.to_str().unwrap(),
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut stream = loop {
        if let Ok((stream, _)) = listener.accept() {
            break stream;
        }
        if let Some(status) = child.try_wait().unwrap() {
            panic!("CLI exited before connecting: {status}");
        }
        if Instant::now() >= deadline {
            child.kill().unwrap();
            panic!("CLI did not connect");
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    assert!(
        Command::new("kill")
            .args(["-INT", &child.id().to_string()])
            .status()
            .unwrap()
            .success()
    );
    let (tx, rx) = std::sync::mpsc::channel();
    let reader = std::thread::spawn(move || tx.send(child.wait_with_output().unwrap()).unwrap());
    let output = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("CLI did not finish within bounded shutdown");
    reader.join().unwrap();
    assert_eq!(
        output.status.code(),
        Some(130),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["outcome"], "cancelled");
    assert!(report["terminalCounts"]["notStarted"].as_u64().unwrap() > 0);
    assert_eq!(report["terminalCounts"]["completed"], 10);
    assert_eq!(std::fs::read(destination).unwrap(), output.stdout);
    stream
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    assert_eq!(stream.read(&mut [0; 1]).unwrap(), 0);
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}
