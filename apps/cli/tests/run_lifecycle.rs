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
    Command::new(env!("CARGO_BIN_EXE_jt808-simulator"))
        .args(args)
        .output()
        .unwrap()
}

#[cfg(unix)]
#[test]
fn continuous_mixed_tcp_udp_exceeds_profile_deadline_and_sigint_saves_report() {
    use jt808_protocol::*;
    use std::{
        io::Write,
        net::UdpSocket,
        sync::{
            Arc,
            atomic::{AtomicBool, AtomicUsize, Ordering},
        },
    };
    fn ack_wire(frame: &DecodedFrame) -> Vec<u8> {
        let h = &frame.header.header;
        let version = h.version.unwrap_or(ProtocolVersion::V2013);
        let body = MessageBody::PlatformAck(CommonAck {
            reply_serial_number: h.serial_number,
            reply_message_id: h.message_id,
            result: 0,
        });
        encode_message(
            &FrameHeader::new(version, 0x8001, h.phone_number.clone(), 0),
            &body,
            1023,
        )
        .unwrap()
        .concat()
    }
    let files = Files::new();
    let tcp = TcpListener::bind("127.0.0.1:0").unwrap();
    let tcp_port = tcp.local_addr().unwrap().port();
    let udp = UdpSocket::bind("127.0.0.1:0").unwrap();
    let udp_port = udp.local_addr().unwrap().port();
    udp.set_read_timeout(Some(Duration::from_millis(20)))
        .unwrap();
    let received = Arc::new(AtomicUsize::new(0));
    let tcp_received = received.clone();
    let tcp_worker = std::thread::spawn(move || {
        let (mut stream, _) = tcp.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
        let mut bytes = [0; 8192];
        loop {
            let size = stream.read(&mut bytes).unwrap();
            if size == 0 {
                break;
            }
            for frame in decoder.push(&bytes[..size]) {
                let frame = frame.unwrap();
                stream.write_all(&ack_wire(&frame)).unwrap();
                tcp_received.fetch_add(1, Ordering::Relaxed);
            }
        }
    });
    let stop = Arc::new(AtomicBool::new(false));
    let udp_stop = stop.clone();
    let udp_received = received.clone();
    let udp_worker = std::thread::spawn(move || {
        let mut bytes = [0; 8192];
        while !udp_stop.load(Ordering::Acquire) {
            let Ok((size, remote)) = udp.recv_from(&mut bytes) else {
                continue;
            };
            for frame in decode_datagram(&bytes[..size], DecodeOptions::default()).unwrap() {
                udp.send_to(&ack_wire(&frame.unwrap()), remote).unwrap();
                udp_received.fetch_add(1, Ordering::Relaxed);
            }
        }
    });
    files.write("scene.json",json!({"formatVersion":1,"name":"one-shot","steps":[{"id":"connect","type":"connect"},{"id":"heartbeat","type":"send","message":{"type":"heartbeat"}},{"id":"ack","type":"wait","request":"heartbeat","timeout":"1s"}]}));
    let profile = files.write("mixed.json",json!({"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":tcp_port},"scenario":"scene.json","duration":"20ms","groups":[{"version":"2013","range":{"start":"1","end":"1"},"count":1},{"version":"2019","range":{"start":"2","end":"2"},"count":1,"server":{"transport":"udp","port":udp_port}}]}));
    let mut child = Command::new(env!("CARGO_BIN_EXE_jt808-simulator"))
        .args([
            "load",
            "--profile",
            profile.to_str().unwrap(),
            "--continuous",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while received.load(Ordering::Relaxed) < 2 {
        if let Some(status) = child.try_wait().unwrap() {
            panic!("CLI exited before mixed send: {status}");
        }
        if Instant::now() >= deadline {
            child.kill().unwrap();
            panic!("no mixed traffic");
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    std::thread::sleep(Duration::from_millis(100));
    assert!(child.try_wait().unwrap().is_none());
    assert!(
        Command::new("kill")
            .args(["-INT", &child.id().to_string()])
            .status()
            .unwrap()
            .success()
    );
    let output = child.wait_with_output().unwrap();
    assert_eq!(
        output.status.code(),
        Some(130),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["outcome"], "cancelled");
    assert_eq!(report["terminalCounts"]["started"], 2);
    assert_eq!(received.load(Ordering::Relaxed), 2); // roots were not replayed
    stop.store(true, Ordering::Release);
    tcp_worker.join().unwrap();
    udp_worker.join().unwrap();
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
    let mut child = Command::new(env!("CARGO_BIN_EXE_jt808-simulator"))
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
