use crate::{
    ComparisonOptions, ComparisonReport, ComparisonRequest, ComparisonStatus, ReferenceCodec,
    compare,
};
use jt808_protocol::{ErrorCategory, FormatVersion, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    io::{self, Write},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{mpsc, oneshot, watch},
    task::{JoinHandle, JoinSet},
    time::Instant,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct ComparisonDispatchConfig {
    pub enabled: bool,
    pub required: bool,
    /// Integer parts per million, 0..=1_000_000.
    pub sample_rate: u32,
    pub seed: String,
    pub concurrency: usize,
    pub queue_capacity: usize,
    pub retention: usize,
    pub call_timeout_ms: u64,
    pub shutdown_grace_ms: u64,
    pub max_request_bytes: usize,
}
impl Default for ComparisonDispatchConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            required: false,
            sample_rate: 1_000_000,
            seed: "0".into(),
            concurrency: 4,
            queue_capacity: 64,
            retention: 1000,
            call_timeout_ms: 5000,
            shutdown_grace_ms: 5000,
            max_request_bytes: 4 * 1024 * 1024,
        }
    }
}
impl ComparisonDispatchConfig {
    pub fn validate(&self) -> Result<()> {
        if self.sample_rate > 1_000_000
            || self.seed.is_empty()
            || !self.seed.bytes().all(|byte| byte.is_ascii_digit())
            || self.seed.parse::<u64>().is_err()
            || self.concurrency == 0
            || self.queue_capacity == 0
            || self.retention == 0
            || self.call_timeout_ms == 0
            || self.shutdown_grace_ms == 0
            || self.max_request_bytes == 0
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "invalid comparison sampling, durations or capacities",
            )
            .at("comparison"));
        }
        if self.required && (!self.enabled || self.sample_rate == 0) {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "required comparison must be enabled with a nonzero sample rate",
            )
            .at("comparison"));
        }
        Ok(())
    }
    pub fn samples(&self, key: &str) -> bool {
        let mut hash = self.seed.parse::<u64>().unwrap_or(0) ^ 0xcbf29ce484222325;
        for byte in key.bytes() {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3);
        }
        hash % 1_000_000 < u64::from(self.sample_rate)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ComparisonDisposition {
    Completed,
    Disabled,
    NotSampled,
    QueueFull,
    Closed,
    Cancelled,
    InvalidRequest,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonRecord {
    /// Detail omission is a retention decision, not a comparison failure.
    #[serde(default)]
    pub details_omitted: bool,
    pub key: String,
    pub disposition: ComparisonDisposition,
    pub status: ComparisonStatus,
    pub report: Option<Box<ComparisonReport>>,
    pub error: Option<SimulatorError>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonCounts {
    pub considered: u64,
    pub completed: u64,
    pub equal: u64,
    pub different: u64,
    pub unsupported: u64,
    pub reference_failed: u64,
    pub disabled: u64,
    pub not_sampled: u64,
    pub queue_full: u64,
    pub cancelled: u64,
    pub invalid_requests: u64,
    pub closed: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonRunReport {
    pub format_version: FormatVersion,
    pub config: ComparisonDispatchConfig,
    pub counts: ComparisonCounts,
    pub records: VecDeque<ComparisonRecord>,
    pub dropped_records: u64,
    #[serde(default)]
    pub retained_bytes: usize,
    #[serde(default)]
    pub byte_capacity: usize,
    #[serde(default)]
    pub oversized_records: u64,
    pub required_failures: u64,
    pub finished: bool,
}
impl ComparisonRunReport {
    /// General protocol success is passed in by the owner; optional reference failures are separate.
    pub fn passes(&self, general_success: bool) -> bool {
        general_success && (!self.config.required || self.required_failures == 0)
    }
}
// Sampling retains evidence by both count and encoded size. Manual compare keeps full detail.
pub const COMPARISON_BYTE_CAPACITY: usize = 8 * 1024 * 1024;
pub const COMPARISON_RECORD_BYTES: usize = 1024 * 1024;
struct RetainedReport {
    value: ComparisonRunReport,
    sizes: VecDeque<usize>,
}
type Report = Arc<Mutex<RetainedReport>>;
struct SizeCounter(usize);
impl Write for SizeCounter {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > COMPARISON_RECORD_BYTES.saturating_sub(self.0) {
            return Err(io::Error::other(
                "comparison record exceeds retention budget",
            ));
        }
        self.0 += bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
fn record_size(value: &ComparisonRecord) -> Option<usize> {
    let mut counter = SizeCounter(0);
    serde_json::to_writer(&mut counter, value).ok()?;
    Some(counter.0)
}
fn record(report: &Report, mut value: ComparisonRecord) -> ComparisonRecord {
    let size = record_size(&value).unwrap_or_else(|| {
        value.details_omitted = true;
        value.report = None;
        value.key = value.key.chars().take(1024).collect();
        if let Some(error) = &mut value.error {
            error.raw_hex = None;
            error.message = error.message.chars().take(4096).collect();
            error.path = error
                .path
                .take()
                .map(|path| path.chars().take(1024).collect());
        }
        record_size(&value).expect("bounded comparison summary")
    });
    let mut retained = report.lock().expect("comparison report");
    let RetainedReport {
        value: report,
        sizes,
    } = &mut *retained;
    if value.details_omitted {
        report.oversized_records += 1;
    }
    let counts = &mut report.counts;
    match value.disposition {
        ComparisonDisposition::Completed => {
            counts.completed += 1;
            match value.status {
                ComparisonStatus::Equal => counts.equal += 1,
                ComparisonStatus::Different => counts.different += 1,
                ComparisonStatus::Unsupported => counts.unsupported += 1,
                ComparisonStatus::ReferenceFailed => counts.reference_failed += 1,
                ComparisonStatus::Skipped => {}
            }
        }
        ComparisonDisposition::Disabled => counts.disabled += 1,
        ComparisonDisposition::NotSampled => counts.not_sampled += 1,
        ComparisonDisposition::QueueFull => counts.queue_full += 1,
        ComparisonDisposition::Closed => counts.closed += 1,
        ComparisonDisposition::Cancelled => counts.cancelled += 1,
        ComparisonDisposition::InvalidRequest => counts.invalid_requests += 1,
    }
    if !matches!(
        value.disposition,
        ComparisonDisposition::Disabled | ComparisonDisposition::NotSampled
    ) && (value.disposition != ComparisonDisposition::Completed
        || value.status != ComparisonStatus::Equal)
    {
        report.required_failures += 1;
    }
    while report.records.len() >= report.config.retention
        || report.retained_bytes + size > COMPARISON_BYTE_CAPACITY
    {
        report.records.pop_front();
        report.retained_bytes -= sizes.pop_front().expect("record byte accounting");
        report.dropped_records += 1;
    }
    report.retained_bytes += size;
    sizes.push_back(size);
    report.records.push_back(value.clone());
    value
}

fn skipped(
    key: String,
    disposition: ComparisonDisposition,
    error: Option<SimulatorError>,
) -> ComparisonRecord {
    ComparisonRecord {
        details_omitted: false,
        key,
        disposition,
        status: ComparisonStatus::Skipped,
        report: None,
        error,
    }
}
struct Job {
    key: String,
    request: ComparisonRequest,
    reply: oneshot::Sender<ComparisonRecord>,
}
pub struct ComparisonTicket {
    reply: oneshot::Receiver<ComparisonRecord>,
}
impl ComparisonTicket {
    pub async fn wait(self) -> Result<ComparisonRecord> {
        self.reply.await.map_err(|_| {
            SimulatorError::new(
                ErrorCategory::Interrupted,
                "comparison worker ended without a result",
            )
        })
    }
}
#[derive(Clone)]
pub struct ComparisonDispatcher {
    config: ComparisonDispatchConfig,
    queue: mpsc::Sender<Job>,
    report: Report,
    closing: watch::Sender<bool>,
}
impl ComparisonDispatcher {
    /// Never waits for reference I/O or queue space. Saturation is an explicit skipped result.
    pub fn submit(&self, key: impl Into<String>, request: ComparisonRequest) -> ComparisonTicket {
        let key = key.into();
        let (reply, receiver) = oneshot::channel();
        self.report
            .lock()
            .expect("comparison report")
            .value
            .counts
            .considered += 1;
        let immediate = if !self.config.enabled {
            Some(skipped(key.clone(), ComparisonDisposition::Disabled, None))
        } else if !self.config.samples(&key) {
            Some(skipped(
                key.clone(),
                ComparisonDisposition::NotSampled,
                None,
            ))
        } else if *self.closing.borrow() {
            Some(skipped(key.clone(), ComparisonDisposition::Closed, None))
        } else if key.len() > 1024
            || serde_json::to_vec(&request)
                .map_or(true, |bytes| bytes.len() > self.config.max_request_bytes)
        {
            Some(skipped(
                key.clone(),
                ComparisonDisposition::InvalidRequest,
                Some(SimulatorError::new(
                    ErrorCategory::Capacity,
                    "comparison key or request exceeds configured budget",
                )),
            ))
        } else {
            None
        };
        if let Some(value) = immediate {
            let value = record(&self.report, value);
            let _ = reply.send(value);
        } else {
            match self.queue.try_send(Job {
                key,
                request,
                reply,
            }) {
                Ok(()) => {}
                Err(error) => {
                    let disposition = if matches!(error, mpsc::error::TrySendError::Full(_)) {
                        ComparisonDisposition::QueueFull
                    } else {
                        ComparisonDisposition::Closed
                    };
                    let job = error.into_inner();
                    let value = skipped(job.key, disposition, None);
                    let value = record(&self.report, value);
                    let _ = job.reply.send(value);
                }
            }
        }
        ComparisonTicket { reply: receiver }
    }
    pub fn snapshot(&self) -> ComparisonRunReport {
        self.report.lock().expect("comparison report").value.clone()
    }
}

pub struct ComparisonService {
    dispatcher: ComparisonDispatcher,
    worker: Option<JoinHandle<()>>,
}
impl ComparisonService {
    pub fn start(
        config: ComparisonDispatchConfig,
        reference: Option<Arc<dyn ReferenceCodec>>,
    ) -> Result<Self> {
        config.validate()?;
        if config.enabled && reference.is_none() {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "enabled comparison requires a reference adapter",
            ));
        }
        let runtime = tokio::runtime::Handle::try_current().map_err(|error| {
            SimulatorError::new(ErrorCategory::Configuration, error.to_string())
        })?;
        let (queue, received) = mpsc::channel(config.queue_capacity);
        let (closing, closed) = watch::channel(false);
        let report = Arc::new(Mutex::new(RetainedReport {
            sizes: VecDeque::new(),
            value: ComparisonRunReport {
                format_version: FormatVersion,
                config: config.clone(),
                counts: ComparisonCounts::default(),
                records: VecDeque::new(),
                dropped_records: 0,
                retained_bytes: 0,
                byte_capacity: COMPARISON_BYTE_CAPACITY,
                oversized_records: 0,
                required_failures: 0,
                finished: false,
            },
        }));
        let dispatcher = ComparisonDispatcher {
            config: config.clone(),
            queue,
            report: report.clone(),
            closing,
        };
        let worker = runtime.spawn(run(config, received, closed, reference, report));
        Ok(Self {
            dispatcher,
            worker: Some(worker),
        })
    }
    pub fn dispatcher(&self) -> ComparisonDispatcher {
        self.dispatcher.clone()
    }
    pub async fn finish(mut self) -> Result<ComparisonRunReport> {
        self.dispatcher.closing.send_replace(true);
        if let Some(worker) = self.worker.take() {
            worker.await.map_err(|error| {
                SimulatorError::new(ErrorCategory::Interrupted, error.to_string())
            })?;
        }
        Ok(self.dispatcher.snapshot())
    }
}
impl Drop for ComparisonService {
    fn drop(&mut self) {
        self.dispatcher.closing.send_replace(true);
    }
}

struct Completion {
    key: String,
    reply: Option<oneshot::Sender<ComparisonRecord>>,
    report: Report,
}
impl Completion {
    fn complete(&mut self, value: ComparisonRecord) {
        let value = record(&self.report, value);
        if let Some(reply) = self.reply.take() {
            let _ = reply.send(value);
        }
    }
}
impl Drop for Completion {
    fn drop(&mut self) {
        if self.reply.is_some() {
            self.complete(skipped(
                self.key.clone(),
                ComparisonDisposition::Cancelled,
                Some(SimulatorError::new(
                    ErrorCategory::Cancelled,
                    "comparison stopped at shutdown deadline",
                )),
            ));
        }
    }
}

async fn run(
    config: ComparisonDispatchConfig,
    mut queue: mpsc::Receiver<Job>,
    mut closing: watch::Receiver<bool>,
    reference: Option<Arc<dyn ReferenceCodec>>,
    report: Report,
) {
    let mut workers = JoinSet::new();
    let mut shutdown = None;
    let mut exhausted = false;
    loop {
        if exhausted && workers.is_empty() {
            break;
        }
        tokio::select! {
            biased;
            _=async {if let Some(deadline)=shutdown{tokio::time::sleep_until(deadline).await}else{std::future::pending().await}},if shutdown.is_some()=>{
                while let Ok(job)=queue.try_recv(){let value=skipped(job.key,ComparisonDisposition::Cancelled,None);let value=record(&report,value);let _=job.reply.send(value);}
                workers.abort_all();while workers.join_next().await.is_some(){}break;
            },
            _=async {let _=closing.wait_for(|closed|*closed).await;},if shutdown.is_none()=>{queue.close();shutdown=Some(Instant::now()+Duration::from_millis(config.shutdown_grace_ms));},
            _=workers.join_next(),if !workers.is_empty()=>{},
            job=queue.recv(),if !exhausted && workers.len()<config.concurrency=>{
                let Some(job)=job else {exhausted=true;continue;};
                let reference=reference.clone();let timeout=Duration::from_millis(config.call_timeout_ms);
                let mut completion=Completion{key:job.key.clone(),reply:Some(job.reply),report:report.clone()};
                workers.spawn(async move {
                    let result=compare(reference.as_deref(),job.request,&ComparisonOptions{timeout}).await;
                    let value=match result {
                        Ok(result)=>ComparisonRecord{details_omitted:false,key:job.key,disposition:ComparisonDisposition::Completed,status:result.status,report:Some(Box::new(result)),error:None},
                        Err(error)=>ComparisonRecord{details_omitted:false,key:job.key,disposition:ComparisonDisposition::InvalidRequest,status:ComparisonStatus::Different,report:None,error:Some(error)},
                    };
                    completion.complete(value);
                });
            }
        }
    }
    report.lock().expect("comparison report").value.finished = true;
}
