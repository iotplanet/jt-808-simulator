#[path = "../../../crates/jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;

use common::{Peer, ack};
use jt808_protocol::*;
use jt808_testkit::*;
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};
use tokio::net::{TcpListener, UdpSocket};

struct Files(PathBuf);
impl Files {
    fn new() -> Self {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let ordinal = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "jt808-cli-{}-{unique}-{ordinal}",
            std::process::id()
        ));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn write(&self, name: &str, value: &Value) -> PathBuf {
        let path = self.0.join(name);
        std::fs::write(&path, serde_json::to_vec(value).unwrap()).unwrap();
        path
    }
}
impl Drop for Files {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn root(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(path)
}
fn cli(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_jt808"))
        .args(args)
        .output()
        .unwrap()
}
fn result(output: &Output, code: i32) -> Value {
    assert_eq!(
        output.status.code(),
        Some(code),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}
fn heartbeat() -> Value {
    json!({"header":{"version":"2013","messageId":2,"phoneNumber":"000000000001","serialNumber":7,"encryption":0,"reserved":false},"body":{"type":"heartbeat"}})
}

#[test]
fn capabilities_and_disabled_reference_config_do_not_require_a_service() {
    let files = Files::new();
    let config = files.write(
        "reference.json",
        &json!({"formatVersion":1,"enabled":false,"baseUrl":"http://127.0.0.1:9"}),
    );
    let report = result(
        &cli(&[
            "--reference-config",
            config.to_str().unwrap(),
            "capabilities",
        ]),
        0,
    );
    assert_eq!(report["reference"]["compiled"], cfg!(feature = "xtream"));
    assert_eq!(report["reference"]["enabled"], false);
    assert_eq!(report["executionLocation"], "cli-local");
}

#[cfg(feature = "xtream")]
#[tokio::test]
async fn xtream_real_process_uses_explicit_native_configuration_and_preserves_failures() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let files = Files::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config=files.write("reference.json",&json!({"formatVersion":1,"enabled":true,"baseUrl":format!("http://{}",listener.local_addr().unwrap()),"timeoutMs":200}));
    let request = files.write(
        "request.json",
        &json!({"formatVersion":1,"message":heartbeat()}),
    );
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut data = [0; 2048];
        let size = stream.read(&mut data).await.unwrap();
        assert!(
            String::from_utf8_lossy(&data[..size])
                .starts_with("GET /dashboard-api/jt808/v1/codec/codec-options ")
        );
        stream.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
    });
    let output = tokio::task::spawn_blocking(move || {
        cli(&[
            "--reference-config",
            config.to_str().unwrap(),
            "compare",
            "--input",
            request.to_str().unwrap(),
            "--reference",
            "xtream",
        ])
    })
    .await
    .unwrap();
    let report = result(&output, 1);
    assert_eq!(report["status"], "referenceFailed");
    assert!(
        report["paths"][0]["error"]["message"]
            .as_str()
            .unwrap()
            .contains("503")
    );
    server.await.unwrap();
}

#[test]
fn encode_stdin_decode_version_ambiguity_and_atomic_file_output() {
    let files = Files::new();
    let output_file = files.0.join("result.json");
    std::fs::write(&output_file, "previous result").unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_jt808"))
        .args([
            "codec",
            "encode",
            "--input",
            "-",
            "--output",
            output_file.to_str().unwrap(),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(heartbeat().to_string().as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    let encoded = result(&output, 0);
    assert_eq!(std::fs::read(&output_file).unwrap(), output.stdout);
    assert_eq!(std::fs::read_dir(&files.0).unwrap().count(), 1);
    let decoded = result(
        &cli(&[
            "codec",
            "decode",
            "--hex",
            encoded["wire"].as_str().unwrap(),
        ]),
        0,
    );
    assert_eq!(
        decoded["messages"][0]["message"]["header"]["version"],
        Value::Null
    );
    assert_eq!(
        decoded["messages"][0]["interpretation"]["decoded"]["body"]["type"],
        "heartbeat"
    );
    let decoded = result(
        &cli(&[
            "codec",
            "decode",
            "--hex",
            encoded["wire"].as_str().unwrap(),
            "--version",
            "2013",
        ]),
        0,
    );
    assert_eq!(
        decoded["messages"][0]["interpretation"]["decoded"]["body"]["type"],
        "heartbeat"
    );
    let bad = cli(&["codec", "decode", "--hex", "7E00017E"]);
    assert_eq!(bad.status.code(), Some(2));
    assert!(bad.stdout.is_empty());
}

#[test]
fn verification_and_fixed_comparison_are_independent_and_machine_readable() {
    let path = root("examples/fixtures");
    let report = result(&cli(&["verify", "fixtures", path.to_str().unwrap()]), 0);
    assert_eq!(report["total"], 123);
    assert_eq!(report["passed"], true);
    let compared = result(
        &cli(&[
            "compare",
            "--fixtures",
            path.to_str().unwrap(),
            "--fixture",
            "matrix-2019-0704-encode",
            "--reference",
            "fixed",
        ]),
        0,
    );
    assert_eq!(compared["status"], "equal");
    let skipped = result(
        &cli(&[
            "compare",
            "--fixtures",
            path.to_str().unwrap(),
            "--fixture",
            "matrix-2019-0704-encode",
        ]),
        0,
    );
    assert_eq!(skipped["status"], "skipped");
    let files = Files::new();
    let mut fixture = serde_json::to_value(
        load_fixtures(root("examples/fixtures/heartbeat-2013.json"))
            .unwrap()
            .remove(0),
    )
    .unwrap();
    fixture["expected"]["hex"] = json!("7E00017E");
    let broken = files.write("broken.json", &fixture);
    assert_eq!(
        result(&cli(&["verify", "fixtures", broken.to_str().unwrap()]), 1)["passed"],
        false
    );
}

#[cfg(not(feature = "xtream"))]
#[test]
fn unavailable_optional_integration_explains_the_build_capability() {
    let files = Files::new();
    let path = files.write(
        "request.json",
        &json!({"formatVersion":1,"message":heartbeat()}),
    );
    let output = cli(&[
        "compare",
        "--input",
        path.to_str().unwrap(),
        "--reference",
        "xtream",
    ]);
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("--features xtream"));
    assert!(output.stdout.is_empty());
}

#[tokio::test]
async fn terminal_command_completes_a_real_handshake_without_gui_or_java() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2019);
        let mut ids = Vec::new();
        while let Some(request) = peer.next_or_closed().await {
            ids.push(request.header.header.message_id);
            let reply = if request.header.header.message_id == 0x0100 {
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: request.header.header.serial_number,
                    result: 0,
                    authentication_code: Some("cli-code".into()),
                })
            } else {
                ack(&request, 0)
            };
            peer.reply(&request, reply).await;
        }
        ids
    });
    let output = tokio::task::spawn_blocking(move || {
        cli(&[
            "terminal",
            "run",
            "--phone",
            "15800000001",
            "--version",
            "2019",
            "--port",
            &port,
            "--duration",
            "150ms",
        ])
    })
    .await
    .unwrap();
    let report = result(&output, 0);
    assert_eq!(report["terminals"][0]["outcome"], "passed");
    assert_eq!(report["origins"]["server.host"]["source"], "default");
    let ids = server.await.unwrap();
    assert_eq!(&ids[..2], &[0x0100, 0x0102]);
    assert!(ids.contains(&0x0200));
}

#[tokio::test]
async fn udp_scenario_and_business_failure_return_distinct_results() {
    for reject in [false, true] {
        let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = socket.local_addr().unwrap().port().to_string();
        let server = tokio::spawn(async move {
            let mut buffer = [0; 4096];
            let (size, address) = socket.recv_from(&mut buffer).await.unwrap();
            let frame = decode_frame(
                &buffer[..size],
                DecodeOptions {
                    version: Some(ProtocolVersion::V2013),
                    ..Default::default()
                },
            )
            .unwrap();
            let header = FrameHeader::new(
                ProtocolVersion::V2013,
                0x8001,
                frame.header.header.phone_number.clone(),
                77,
            );
            let wire = encode_message(&header, &ack(&frame, u8::from(reject)), 1023).unwrap();
            socket.send_to(&wire[0], address).await.unwrap();
        });
        let files = Files::new();
        let scene = files.write(
            "scene.json",
            &json!({"formatVersion":1,"name":"cli-udp","steps":[
                {"id":"connect","type":"connect"},
                {"id":"heartbeat","type":"send","message":{"type":"heartbeat"}},
                {"id":"response","type":"wait","request":"heartbeat","timeout":"1s"}
            ]}),
        );
        let output = tokio::task::spawn_blocking(move || {
            cli(&[
                "scenario",
                "run",
                scene.to_str().unwrap(),
                "--transport",
                "udp",
                "--phone",
                "000000000001",
                "--version",
                "2013",
                "--port",
                &port,
                "--duration",
                "2s",
            ])
        })
        .await
        .unwrap();
        let report = result(&output, i32::from(reject));
        assert_eq!(
            report["terminals"][0]["outcome"],
            if reject { "failed" } else { "passed" }
        );
        server.await.unwrap();
    }
}
