use jt808_protocol::*;
use jt808_testkit::*;
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

fn request() -> ComparisonRequest {
    ComparisonRequest {
        format_version: FormatVersion,
        message: CodecMessage {
            header: FrameHeader::new(
                ProtocolVersion::V2013,
                2,
                PhoneNumber::new("000000000001").unwrap(),
                1,
            ),
            body: MessageBody::Heartbeat,
            max_body_bytes_per_frame: 1023,
        },
        fixture: None,
    }
}
struct FailingReference {
    active: AtomicUsize,
    peak: AtomicUsize,
    calls: AtomicUsize,
    delay: Duration,
    evidence_bytes: usize,
}
impl FailingReference {
    fn new(delay: Duration) -> Self {
        Self {
            active: AtomicUsize::new(0),
            peak: AtomicUsize::new(0),
            calls: AtomicUsize::new(0),
            delay,
            evidence_bytes: 0,
        }
    }
}
struct Active<'a>(&'a AtomicUsize);
impl Drop for Active<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}
impl ReferenceCodec for FailingReference {
    fn capabilities(&self) -> ReferenceFuture<'_, ReferenceCapabilities> {
        Box::pin(async {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let active = self.active.fetch_add(1, Ordering::SeqCst) + 1;
            self.peak.fetch_max(active, Ordering::SeqCst);
            let _active = Active(&self.active);
            tokio::time::sleep(self.delay).await;
            let error = SimulatorError::new(
                ErrorCategory::ReferenceUnavailable,
                "controlled reference is unavailable",
            );
            Err(if self.evidence_bytes == 0 {
                error
            } else {
                error.with_raw(
                    serde_json::json!({"trace":"x".repeat(self.evidence_bytes)})
                        .to_string()
                        .as_bytes(),
                )
            })
        })
    }
    fn encode<'a>(
        &'a self,
        _: &'a CodecMessage,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecEncoded>> {
        panic!("capability discovery failed")
    }
    fn decode<'a>(
        &'a self,
        _: &'a CodecEncoded,
        _: ProtocolVersion,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecDecoded>> {
        panic!("capability discovery failed")
    }
}
#[tokio::test]
async fn disabled_dispatch_does_not_probe_and_optional_failure_does_not_fail_general_work() {
    let reference = Arc::new(FailingReference::new(Duration::ZERO));
    let disabled =
        ComparisonService::start(ComparisonDispatchConfig::default(), Some(reference.clone()))
            .unwrap();
    let value = disabled
        .dispatcher()
        .submit("one", request())
        .wait()
        .await
        .unwrap();
    assert_eq!(value.disposition, ComparisonDisposition::Disabled);
    let report = disabled.finish().await.unwrap();
    assert!(report.passes(true));
    assert!(!report.passes(false));
    assert_eq!(reference.calls.load(Ordering::SeqCst), 0);
    for required in [false, true] {
        let service = ComparisonService::start(
            ComparisonDispatchConfig {
                enabled: true,
                required,
                ..Default::default()
            },
            Some(reference.clone()),
        )
        .unwrap();
        let dispatcher = service.dispatcher();
        let ticket = dispatcher.submit("one", request());
        // Independent local protocol work never waits for the comparison worker.
        assert_eq!(encode(&request().message).unwrap().frames.len(), 1);
        let value = ticket.wait().await.unwrap();
        assert_eq!(value.status, ComparisonStatus::ReferenceFailed);
        let report = service.finish().await.unwrap();
        assert_eq!(report.counts.reference_failed, 1);
        assert_eq!(report.required_failures, 1);
        assert_eq!(report.passes(true), !required);
        assert!(report.finished);
        let restored: ComparisonRunReport =
            read_document(&serde_json::to_string(&report).unwrap()).unwrap();
        assert_eq!(restored.required_failures, 1);
    }
}
#[tokio::test]
async fn saturation_is_immediate_concurrency_is_bounded_and_recent_details_are_clipped() {
    let reference = Arc::new(FailingReference::new(Duration::from_millis(20)));
    let service = ComparisonService::start(
        ComparisonDispatchConfig {
            enabled: true,
            concurrency: 2,
            queue_capacity: 3,
            retention: 2,
            ..Default::default()
        },
        Some(reference.clone()),
    )
    .unwrap();
    let dispatcher = service.dispatcher();
    let mut tickets = Vec::new();
    for index in 0..100 {
        tickets.push(dispatcher.submit(format!("operation-{index}"), request()));
    }
    let mut completed = 0;
    let mut full = 0;
    for ticket in tickets {
        match ticket.wait().await.unwrap().disposition {
            ComparisonDisposition::Completed => completed += 1,
            ComparisonDisposition::QueueFull => full += 1,
            other => panic!("{other:?}"),
        }
    }
    let report = service.finish().await.unwrap();
    assert_eq!(completed + full, 100);
    assert_eq!(completed, 3);
    assert_eq!(full, 97);
    assert_eq!(reference.peak.load(Ordering::SeqCst), 2);
    assert_eq!(reference.active.load(Ordering::SeqCst), 0);
    assert_eq!(report.counts.considered, 100);
    assert_eq!(report.records.len(), 2);
    assert_eq!(report.dropped_records, 98);
}
#[tokio::test]
async fn sample_decision_depends_on_key_and_seed_not_arrival_order() {
    let config = ComparisonDispatchConfig {
        enabled: true,
        sample_rate: 250_000,
        seed: "18446744073709551615".into(),
        ..Default::default()
    };
    let first: Vec<_> = (0..100)
        .map(|index| config.samples(&format!("terminal:{index}:message:4")))
        .collect();
    let mut reversed: Vec<_> = (0..100)
        .rev()
        .map(|index| config.samples(&format!("terminal:{index}:message:4")))
        .collect();
    reversed.reverse();
    assert_eq!(first, reversed);
    assert!(first.contains(&true) && first.contains(&false));
    let reference = Arc::new(FailingReference::new(Duration::ZERO));
    let service = ComparisonService::start(config.clone(), Some(reference.clone())).unwrap();
    let dispatcher = service.dispatcher();
    for (index, selected) in first.iter().enumerate() {
        let value = dispatcher
            .submit(format!("terminal:{index}:message:4"), request())
            .wait()
            .await
            .unwrap();
        assert_eq!(
            value.disposition == ComparisonDisposition::Completed,
            *selected
        );
    }
    let report = service.finish().await.unwrap();
    assert_eq!(
        report.counts.completed,
        first.iter().filter(|selected| **selected).count() as u64
    );
    assert_eq!(report.counts.completed + report.counts.not_sampled, 100);
    assert_ne!(
        first,
        (0..100)
            .map(|index| ComparisonDispatchConfig {
                seed: "1".into(),
                ..config.clone()
            }
            .samples(&format!("terminal:{index}:message:4")))
            .collect::<Vec<_>>()
    );
}
#[tokio::test]
async fn shutdown_cancels_running_and_queued_comparisons_and_resolves_all_tickets() {
    let reference = Arc::new(FailingReference::new(Duration::from_secs(60)));
    let service = ComparisonService::start(
        ComparisonDispatchConfig {
            enabled: true,
            required: true,
            concurrency: 1,
            queue_capacity: 4,
            call_timeout_ms: 60_000,
            shutdown_grace_ms: 30,
            ..Default::default()
        },
        Some(reference.clone()),
    )
    .unwrap();
    let dispatcher = service.dispatcher();
    let mut tickets = Vec::new();
    for index in 0..4 {
        tickets.push(dispatcher.submit(index.to_string(), request()));
    }
    let report = tokio::time::timeout(Duration::from_millis(300), service.finish())
        .await
        .unwrap()
        .unwrap();
    for ticket in tickets {
        assert_eq!(
            ticket.wait().await.unwrap().disposition,
            ComparisonDisposition::Cancelled
        );
    }
    assert_eq!(report.counts.cancelled, 4);
    assert!(!report.passes(true));
    assert_eq!(reference.active.load(Ordering::SeqCst), 0);
    assert_eq!(
        dispatcher
            .submit("late", request())
            .wait()
            .await
            .unwrap()
            .disposition,
        ComparisonDisposition::Closed
    );
}
#[tokio::test]
async fn invalid_configuration_and_request_budgets_fail_without_reference_calls() {
    for config in [
        ComparisonDispatchConfig {
            required: true,
            ..Default::default()
        },
        ComparisonDispatchConfig {
            concurrency: 0,
            ..Default::default()
        },
        ComparisonDispatchConfig {
            sample_rate: 1_000_001,
            ..Default::default()
        },
        ComparisonDispatchConfig {
            seed: "18446744073709551616".into(),
            ..Default::default()
        },
    ] {
        assert!(ComparisonService::start(config, None).is_err());
    }
    let reference = Arc::new(FailingReference::new(Duration::ZERO));
    let service = ComparisonService::start(
        ComparisonDispatchConfig {
            enabled: true,
            max_request_bytes: 1,
            ..Default::default()
        },
        Some(reference.clone()),
    )
    .unwrap();
    let value = service
        .dispatcher()
        .submit("large", request())
        .wait()
        .await
        .unwrap();
    assert_eq!(value.disposition, ComparisonDisposition::InvalidRequest);
    assert_eq!(reference.calls.load(Ordering::SeqCst), 0);
    service.finish().await.unwrap();
}

#[tokio::test]
async fn large_reference_evidence_has_a_byte_budget_and_does_not_change_results() {
    let reference = Arc::new(FailingReference {
        evidence_bytes: 16 * 1024,
        ..FailingReference::new(Duration::ZERO)
    });
    let service = ComparisonService::start(
        ComparisonDispatchConfig {
            enabled: true,
            retention: 1000,
            ..Default::default()
        },
        Some(reference),
    )
    .unwrap();
    let dispatcher = service.dispatcher();
    for index in 0..100 {
        let record = dispatcher
            .submit(index.to_string(), request())
            .wait()
            .await
            .unwrap();
        assert_eq!(record.status, ComparisonStatus::ReferenceFailed);
        assert!(!record.details_omitted);
    }
    let report = service.finish().await.unwrap();
    assert_eq!(report.counts.completed, 100);
    assert_eq!(report.counts.reference_failed, 100);
    assert_eq!(report.required_failures, 100);
    assert!(report.passes(true));
    assert!(report.dropped_records > 0);
    assert_eq!(report.records.len() as u64 + report.dropped_records, 100);
    assert_eq!(report.oversized_records, 0);
    assert!(report.retained_bytes <= COMPARISON_BYTE_CAPACITY);
    let sizes: usize = report
        .records
        .iter()
        .map(|record| serde_json::to_vec(record).unwrap().len())
        .sum();
    assert_eq!(report.retained_bytes, sizes);
    assert!(serde_json::to_vec(&report).unwrap().len() < COMPARISON_BYTE_CAPACITY + 8192);
}

#[tokio::test]
async fn oversized_evidence_keeps_status_and_explicit_omission_instead_of_unbounded_detail() {
    let reference = Arc::new(FailingReference {
        evidence_bytes: 2 * 1024 * 1024,
        ..FailingReference::new(Duration::ZERO)
    });
    let service = ComparisonService::start(
        ComparisonDispatchConfig {
            enabled: true,
            required: true,
            ..Default::default()
        },
        Some(reference),
    )
    .unwrap();
    let record = service
        .dispatcher()
        .submit("large-error", request())
        .wait()
        .await
        .unwrap();
    assert!(record.details_omitted);
    assert!(record.report.is_none());
    assert_eq!(record.status, ComparisonStatus::ReferenceFailed);
    assert_eq!(record.disposition, ComparisonDisposition::Completed);
    let report = service.finish().await.unwrap();
    assert_eq!(report.oversized_records, 1);
    assert_eq!(report.counts.reference_failed, 1);
    assert_eq!(report.required_failures, 1);
    assert!(!report.passes(true));
    assert!(report.retained_bytes < 1024);
}
