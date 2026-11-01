use jt808_host::*;
use jt808_protocol::*;
use jt808_scenario::*;
#[cfg(feature = "xtream")]
use jt808_testkit::ComparisonDispatchConfig;
use std::time::Duration;
use tokio::net::TcpListener;

#[path = "../../jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;

#[test]
fn documented_reference_settings_validate_without_any_external_service() {
    for text in [
        include_str!("../../../examples/integrations/xtream-reference.json"),
        include_str!("../../../examples/integrations/xtream-sampling.json"),
    ] {
        let settings: ReferenceSettings = serde_json::from_str(text).unwrap();
        assert!(settings.enabled);
        settings.comparison.validate().unwrap();
    }
    assert!(serde_json::from_str::<ReferenceSettings>("{\"formatVersion\":2}").is_err());
}

#[tokio::test]
async fn disabled_assembly_never_probes_even_when_an_endpoint_is_configured() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let runtime = ReferenceRuntime::new(
        ReferenceSettings {
            base_url: Some(format!("http://{}", listener.local_addr().unwrap())),
            ..Default::default()
        },
        None,
        "test-host",
    )
    .unwrap();
    assert!(!runtime.availability().enabled);
    assert_eq!(runtime.availability().compiled, cfg!(feature = "xtream"));
    assert!(runtime.availability().configured);
    assert!(runtime.start_comparisons().unwrap().is_none());
    assert!(runtime.capabilities().await.unwrap().is_none());
    assert!(
        tokio::time::timeout(Duration::from_millis(20), listener.accept())
            .await
            .is_err()
    );
    let encoded = serde_json::to_value(runtime.availability()).unwrap();
    assert_eq!(encoded["executionLocation"], "test-host");
    assert_eq!(encoded["sampling"]["enabled"], false);
}
#[cfg(not(feature = "xtream"))]
#[test]
fn explicit_uncompiled_integration_has_a_clear_configuration_error() {
    let error = ReferenceRuntime::new(
        ReferenceSettings {
            enabled: true,
            base_url: Some("http://127.0.0.1:9".into()),
            ..Default::default()
        },
        None,
        "cli-local",
    )
    .err()
    .unwrap();
    assert_eq!(error.category, ErrorCategory::Configuration);
    assert!(error.message.contains("--features xtream"));
}
fn prepared(port: u16) -> PreparedRun {
    let text=serde_json::json!({"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"duration":"120ms","rampUp":"0s","scenario":"builtin:register-location","groups":[{"version":"2013","range":{"start":"0001","end":"0001"},"count":1}]}).to_string();
    let cwd = std::env::current_dir().unwrap();
    let effective = resolve_profile(
        &text,
        &cwd.join("profile.json"),
        &cwd,
        ProfileOverrides::default(),
    )
    .unwrap();
    prepare_run(
        effective,
        PlanLimits::default(),
        &BuiltinScenarioOptions::default(),
    )
    .unwrap()
}
async fn platform(listener: TcpListener) {
    let mut peer = common::Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
    while let Some(request) = peer.next_or_closed().await {
        let body = if request.header.header.message_id == 0x0100 {
            MessageBody::RegistrationAck(RegistrationAck {
                reply_serial_number: request.header.header.serial_number,
                result: 0,
                authentication_code: Some("host-code".into()),
            })
        } else {
            common::ack(&request, 0)
        };
        peer.reply(&request, body).await;
    }
}
#[tokio::test]
async fn dropping_host_view_does_not_cancel_the_shared_execution() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let prepared = prepared(listener.local_addr().unwrap().port());
    let peer = tokio::spawn(platform(listener));
    let runtime = ReferenceRuntime::new(Default::default(), None, "desktop-local").unwrap();
    let execution = HostedBatchExecution::start(prepared, &runtime).unwrap();
    let observer = execution.clone();
    drop(execution);
    let report = observer.finished().await.unwrap();
    assert_eq!(report.outcome, RunOutcome::Passed);
    assert!(report.metrics.successful_operations >= 4);
    assert_eq!(report.environment["executionLocation"], "desktop-local");
    assert_eq!(report.integrations["reference"]["enabled"], false);
    assert!(!report.integrations.contains_key("comparison"));
    peer.await.unwrap();
}
#[cfg(feature = "xtream")]
#[tokio::test]
async fn sampled_reference_failure_is_isolated_unless_success_is_required() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    for (required, rate, expected) in [
        (false, 1_000_000, RunOutcome::Passed),
        (true, 1_000_000, RunOutcome::Failed),
        (false, 0, RunOutcome::Passed),
    ] {
        let http = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", http.local_addr().unwrap());
        let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let total = calls.clone();
        let server = tokio::spawn(async move {
            loop {
                let (mut stream, _) = http.accept().await.unwrap();
                total.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let mut bytes = [0; 4096];
                assert!(stream.read(&mut bytes).await.unwrap() > 0);
                stream.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
            }
        });
        let settings = ReferenceSettings {
            enabled: true,
            base_url: Some(url),
            comparison: ComparisonDispatchConfig {
                enabled: true,
                required,
                sample_rate: rate,
                concurrency: 2,
                queue_capacity: 16,
                ..Default::default()
            },
            ..Default::default()
        };
        let runtime = ReferenceRuntime::new(settings, None, "web-server").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let prepared = prepared(listener.local_addr().unwrap().port());
        let peer = tokio::spawn(platform(listener));
        let report = HostedBatchExecution::start(prepared, &runtime)
            .unwrap()
            .finished()
            .await
            .unwrap();
        assert_eq!(report.outcome, expected);
        assert!(report.metrics.successful_operations >= 4);
        let comparison = &report.integrations["comparison"];
        assert_eq!(
            comparison["counts"]["considered"],
            report.metrics.sent_messages
        );
        if rate == 0 {
            assert_eq!(calls.load(std::sync::atomic::Ordering::Relaxed), 0);
            assert_eq!(comparison["counts"]["referenceFailed"], 0);
        } else {
            assert!(calls.load(std::sync::atomic::Ordering::Relaxed) > 0);
            assert!(comparison["counts"]["referenceFailed"].as_u64().unwrap() >= 4);
        }
        peer.await.unwrap();
        server.abort();
    }
}
