#[path = "../../jt808-client/tests/common/mod.rs"]
mod common;

use common::{Peer, ack, body};
use jt808_client::*;
use jt808_protocol::*;
use jt808_scenario::*;
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

fn config(listener: &TcpListener, phone: &str) -> TerminalConfig {
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new(phone).unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.limits.response_timeout = Duration::from_millis(100);
    config.limits.reconnect_attempts = 0;
    config
}
fn options() -> ExecutionOptions {
    ExecutionOptions {
        duration: Duration::from_secs(2),
        shutdown_grace: Duration::from_millis(200),
        ..Default::default()
    }
}
fn source(steps: Value) -> Scenario {
    serde_json::from_value(json!({"formatVersion":1,"name":"execution","steps":steps})).unwrap()
}
fn start(
    source: &Scenario,
    config: TerminalConfig,
    options: ExecutionOptions,
) -> ScenarioExecution {
    let inputs = terminal_variables(&config, &GenerationConfig::default()).unwrap();
    let prepared = prepare_scenario(source, config.version, inputs).unwrap();
    ScenarioExecution::start(prepared, config, options).unwrap()
}
fn handshake(config: &TerminalConfig) -> Scenario {
    source(json!([
        {"id":"connect","type":"connect"},
        {"id":"register","type":"send","message":MessageBody::Registration(config.registration.clone())},
        {"id":"registered","type":"wait","request":"register","timeout":"1s"},
        {"id":"code","type":"extract","request":"register","path":"/body/data/authenticationCode","variable":"code"},
        {"id":"authenticate","type":"send","message":{"type":"authentication","data":{"authenticationCode":""}},"bindings":{"/data/authenticationCode":"code"}},
        {"id":"authenticated","type":"wait","request":"authenticate","timeout":"1s"},
        {"id":"online","type":"waitState","state":"online","timeout":"1s"},
        {"id":"disconnect","type":"disconnect"}
    ]))
}

#[tokio::test]
async fn terminals_extract_their_own_codes_and_manual_scene_sends_exactly_one_handshake() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let one = config(&listener, "000000000001");
    let two = config(&listener, "000000000002");
    let scene = handshake(&one);
    let server = tokio::spawn(async move {
        let mut peers = Vec::new();
        for _ in 0..2 {
            let (stream, _) = listener.accept().await.unwrap();
            peers.push(tokio::spawn(async move {
                let mut peer = Peer::new(stream, ProtocolVersion::V2013);
                let register = peer.next().await;
                assert_eq!(register.header.header.message_id, 0x0100);
                let code = format!("code-{}", register.header.header.phone_number.logical());
                peer.reply(
                    &register,
                    MessageBody::RegistrationAck(RegistrationAck {
                        reply_serial_number: register.header.header.serial_number,
                        result: 0,
                        authentication_code: Some(code.clone()),
                    }),
                )
                .await;
                let authentication = peer.next().await;
                let MessageBody::Authentication(auth) = body(&authentication) else {
                    panic!()
                };
                assert_eq!(auth.authentication_code, code);
                peer.reply(&authentication, ack(&authentication, 0)).await;
                tokio::time::sleep(Duration::from_millis(30)).await;
            }));
        }
        for peer in peers {
            peer.await.unwrap();
        }
    });
    let first = start(&scene, one, options());
    let second = start(&scene, two, options());
    let (first, second) = tokio::join!(first.wait(), second.wait());
    let first = first.unwrap();
    let second = second.unwrap();
    assert_eq!(first.terminal.outcome, RunOutcome::Passed);
    assert_eq!(second.terminal.outcome, RunOutcome::Passed);
    assert_eq!(first.snapshot.variables["code"], "code-1");
    assert_eq!(second.snapshot.variables["code"], "code-2");
    assert_eq!(first.snapshot.successful_requests, 2);
    assert_eq!(second.snapshot.successful_requests, 2);
    server.await.unwrap();
}

#[tokio::test]
async fn finite_loops_isolate_variables_and_request_instances() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener, "000000000001");
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        for _ in 0..3 {
            let request = peer.next().await;
            assert_eq!(body(&request), MessageBody::Heartbeat);
            peer.reply(&request, ack(&request, 0)).await;
        }
        // Keep transport alive until the finite run has stopped itself.
        tokio::time::sleep(Duration::from_millis(50)).await;
    });
    let mut source = source(json!([
        {"id":"connect","type":"connect"},
        {"id":"repeat","type":"loop","count":3,"steps":[
            {"id":"beat","type":"send","message":{"type":"heartbeat"}},
            {"id":"extract","type":"extract","request":"beat","path":"/body/data/result","variable":"local"},
            {"id":"assert","type":"assert","request":"beat","path":"/body/data/result","equals":0},
            {"id":"delay","type":"delay","duration":"1ms"}
        ]},
        {"id":"disconnect","type":"disconnect"}
    ]));
    source.variables.insert("local".into(), json!(17));
    let report = start(&source, config, options()).wait().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Passed);
    assert_eq!(report.snapshot.successful_requests, 3);
    assert_eq!(report.snapshot.variables["local"], 17);
    assert!(report.snapshot.active_scopes.is_empty());
    let paths: Vec<_> = report
        .terminal
        .steps
        .iter()
        .filter(|step| step.step_id == "beat")
        .map(|step| step.step_path.clone().unwrap())
        .collect();
    assert_eq!(
        paths,
        [
            "steps[1]#0.steps[0]",
            "steps[1]#1.steps[0]",
            "steps[1]#2.steps[0]"
        ]
    );
    server.await.unwrap();
}

#[tokio::test]
async fn assertion_failure_retains_path_expected_actual_and_request_response_references() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener, "1");
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let request = peer.next().await;
        peer.reply(&request, ack(&request, 0)).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
    });
    let scene = source(json!([
        {"id":"connect","type":"connect"},
        {"id":"heartbeat","type":"send","message":{"type":"heartbeat"}},
        {"id":"wrong","type":"assert","request":"heartbeat","path":"/body/data/result","equals":7},
        {"id":"mustNotRun","type":"send","message":{"type":"heartbeat"}}
    ]));
    let report = start(&scene, config, options()).wait().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Failed);
    let failure = report.terminal.steps.last().unwrap();
    assert_eq!(failure.step_id, "wrong");
    assert_eq!(failure.step_path.as_deref(), Some("steps[2]"));
    assert_eq!(failure.expected, Some(json!(7)));
    assert_eq!(failure.actual, Some(json!(0)));
    assert_eq!(
        failure.error.as_ref().unwrap().category,
        ErrorCategory::Assertion
    );
    assert_eq!(
        failure.error.as_ref().unwrap().path.as_deref(),
        Some("steps[2]./body/data/result")
    );
    assert!(failure.request_id.is_some() && failure.response_id.is_some());
    let json = serde_json::to_string(report.as_ref()).unwrap();
    let restored: ScenarioReport = read_document(&json).unwrap();
    assert_eq!(restored.snapshot.failed_steps, 1);
    server.await.unwrap();
}

#[tokio::test]
async fn raw_bytes_remain_unchanged_and_explicit_identity_handles_a_damaged_frame() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener, "1");
    let header = FrameHeader::new(config.version, 2, config.phone_number.clone(), 71);
    let mut bytes = encode_frame(&header, &[]).unwrap();
    let checksum = bytes.len() - 2;
    bytes[checksum] ^= 1;
    let expected = bytes.clone();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut actual = vec![0; expected.len()];
        stream.read_exact(&mut actual).await.unwrap();
        assert_eq!(actual, expected);
        let reply = MessageBody::PlatformAck(CommonAck {
            reply_serial_number: 71,
            reply_message_id: 2,
            result: 0,
        });
        let reply_header = FrameHeader::new(
            ProtocolVersion::V2013,
            0x8001,
            PhoneNumber::new("1").unwrap(),
            999,
        );
        stream
            .write_all(&encode_message(&reply_header, &reply, 1023).unwrap()[0])
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
    });
    let scene = source(json!([
        {"id":"connect","type":"connect"},
        {"id":"raw","type":"rawSend","hex":HexBytes::from(bytes),"response":{"messageId":2,"serialNumber":71}},
        {"id":"wait","type":"wait","request":"raw","timeout":"1s"}
    ]));
    let report = start(&scene, config, options()).wait().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Passed);
    assert_eq!(report.snapshot.successful_requests, 1);
    server.await.unwrap();
}

#[tokio::test]
async fn write_without_wait_does_not_hide_business_failure() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener, "1");
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let request = peer.next().await;
        peer.reply(&request, ack(&request, 1)).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
    });
    let scene = source(json!([
        {"id":"connect","type":"connect"},
        {"id":"heartbeat","type":"send","message":{"type":"heartbeat"}}
    ]));
    let report = start(&scene, config, options()).wait().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Failed);
    assert_eq!(report.snapshot.failed_requests, 1);
    server.await.unwrap();
}

#[test]
fn raw_wait_requires_an_inferable_or_explicit_identity_before_networking() {
    let scene = source(json!([
        {"id":"raw","type":"rawSend","hex":"7E00017E"},
        {"id":"wait","type":"wait","request":"raw","timeout":"1s"}
    ]));
    let error = prepare_scenario(&scene, ProtocolVersion::V2013, BTreeMap::new()).unwrap_err();
    assert_eq!(error.category, ErrorCategory::Configuration);
    assert!(error.message.contains("response.messageId"));
}
