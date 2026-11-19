use crate::requests::{self, Completion, Pending, Requests, Unmatched};
use crate::{
    ClientMetrics, Endpoint, EndpointSender, EndpointStatus, SendReceipt, TIMED_MESSAGE_IDS,
    TerminalData, TimingEvent, TimingObserver, TransportConfig, TransportEvent, TransportProtocol,
};
use jt808_protocol::{
    Authentication, BodyInterpretation, CommonAck, ErrorCategory, FrameHeader, HexBytes,
    LogicalMessage, MessageBody, ParameterReply, PhoneNumber, Position, PositionReply,
    PreparedSend, ProtocolVersion, Reassembler, ReassemblyLimits, ReassemblyOutcome, Registration,
    Result, SimulatorError, TerminalProperties, encode_body,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tokio::{
    sync::{broadcast, mpsc, oneshot, watch},
    task::JoinHandle,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminalMode {
    Manual,
    Automatic,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReconnectAuthentication {
    ReuseCode,
    RegisterAgain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReconnectLimit {
    Finite(u32),
    Continuous,
}

#[derive(Debug, Clone)]
pub struct ClientLimits {
    pub business_retries: u32,
    pub reconnect_attempts: u32,
    /// None preserves the legacy reconnect_attempts behavior without jitter.
    pub reconnect_limit: Option<ReconnectLimit>,
    pub initial_backoff: Duration,
    pub max_backoff: Duration,
    pub shutdown_grace: Duration,
    pub response_timeout: Duration,
    pub max_inflight_requests: usize,
    pub response_history: usize,
    pub command_queue_capacity: usize,
    /// 首次订阅时分配的广播容量，独立于运行历史保留预算。
    pub event_capacity: usize,
    pub text_retention: usize,
    pub max_body_bytes_per_frame: usize,
    pub reassembly: ReassemblyLimits,
}
impl Default for ClientLimits {
    fn default() -> Self {
        Self {
            business_retries: 0,
            reconnect_attempts: 3,
            reconnect_limit: None,
            initial_backoff: Duration::from_secs(1),
            max_backoff: Duration::from_secs(30),
            shutdown_grace: Duration::from_secs(5),
            response_timeout: Duration::from_secs(5),
            max_inflight_requests: 32,
            response_history: 256,
            command_queue_capacity: 32,
            event_capacity: 256,
            text_retention: 64,
            max_body_bytes_per_frame: 1023,
            reassembly: ReassemblyLimits::default(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct TerminalConfig {
    pub id: String,
    pub version: ProtocolVersion,
    pub phone_number: PhoneNumber,
    pub transport: TransportConfig,
    pub mode: TerminalMode,
    /// A scenario can own the first handshake while automatic reconnections still authenticate.
    pub initial_handshake: bool,
    /// None follows mode: automatic terminals reply; manual terminals only observe.
    pub automatic_downlink: Option<bool>,
    pub automatic_reconnect: Option<bool>,
    pub reconnect_authentication: ReconnectAuthentication,
    pub initial_data: TerminalData,
    pub registration: Registration,
    pub authentication_code: Option<String>,
    pub imei: Option<String>,
    pub software_version: Option<String>,
    pub limits: ClientLimits,
}
impl TerminalConfig {
    pub fn new(
        version: ProtocolVersion,
        phone_number: PhoneNumber,
        transport: TransportConfig,
    ) -> Self {
        let modern = version == ProtocolVersion::V2019;
        Self {
            id: phone_number.as_str().into(),
            version,
            phone_number,
            transport,
            mode: TerminalMode::Automatic,
            initial_handshake: true,
            automatic_downlink: None,
            automatic_reconnect: None,
            reconnect_authentication: ReconnectAuthentication::ReuseCode,
            initial_data: TerminalData::default(),
            registration: Registration {
                province_id: 0,
                city_id: 0,
                manufacturer: b"SIMUL".to_vec().into(),
                terminal_model: b"SIM808".to_vec().into(),
                terminal_id: b"0000001".to_vec().into(),
                plate_color: 0,
                vehicle_identification: String::new(),
            },
            authentication_code: None,
            imei: modern.then(|| "000000000000000".into()),
            software_version: modern.then(|| "0.1.0".into()),
            limits: ClientLimits::default(),
        }
    }
    pub fn validate(&mut self) -> Result<()> {
        self.phone_number.encoded(self.version)?;
        self.transport.validate()?;
        if self
            .transport
            .decode
            .version
            .is_some_and(|version| version != self.version)
        {
            return Err(SimulatorError::new(
                ErrorCategory::VersionConflict,
                "terminal version conflicts with transport decoder",
            )
            .at("version"));
        }
        self.transport.decode.version = Some(self.version);
        if self.id.is_empty()
            || self.limits.response_timeout.is_zero()
            || self.limits.command_queue_capacity == 0
            || self.limits.event_capacity == 0
            || self.limits.event_capacity > usize::MAX >> 1
            || self.limits.text_retention == 0
            || self.limits.initial_backoff.is_zero()
            || self.limits.max_backoff < self.limits.initial_backoff
            || self.limits.shutdown_grace.is_zero()
            || !(1..=1023).contains(&self.limits.max_body_bytes_per_frame)
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "terminal ID, timeouts and capacities must be valid",
            )
            .at("terminal"));
        }
        Requests::<PendingValue>::new(
            self.limits.max_inflight_requests,
            self.limits.response_history,
        )?;
        Reassembler::new(self.limits.reassembly.clone())?;
        self.initial_data.validate(self.version)?;
        if self.initial_data.texts.len() > self.limits.text_retention {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "initial texts exceed retention limit",
            )
            .at("data.texts"));
        }
        encode_body(
            self.version,
            &MessageBody::Registration(self.registration.clone()),
        )?;
        encode_body(
            self.version,
            &MessageBody::Authentication(Authentication {
                authentication_code: self.authentication_code.clone().unwrap_or_default(),
                imei: self.imei.clone(),
                software_version: self.software_version.clone(),
            }),
        )?;
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TerminalState {
    Prepared,
    Connecting,
    EndpointReady,
    Registering,
    Registered,
    Authenticating,
    Online,
    WaitingReconnect,
    Stopped,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSnapshot {
    pub reconnect_attempts: u32,
    pub reassembly_groups: usize,
    pub id: String,
    pub phone_number: PhoneNumber,
    pub version: ProtocolVersion,
    pub generation: String,
    pub state: TerminalState,
    pub authentication_cached: bool,
    pub pending_requests: usize,
    pub error: Option<SimulatorError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivedResponse {
    pub request_id: String,
    pub original_message_id: u16,
    pub original_serial_number: u16,
    pub generation: String,
    pub elapsed_micros: u64,
    pub message: LogicalMessage,
    pub body: MessageBody,
}
impl ReceivedResponse {
    /// A matched reply may still reject the request at the protocol business layer.
    pub fn business_error(&self) -> Option<SimulatorError> {
        business_error(&self.body)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RequestOutcome {
    Sent,
    Success,
    Failed,
    Timeout,
    Cancelled,
}

/// Execution provenance, independent of the terminal's lifecycle mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OperationOrigin {
    Automatic,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TerminalEvent {
    ReconnectScheduled {
        attempt: u32,
        delay_millis: u64,
    },
    RequestRetried {
        request_id: String,
        attempt: u32,
    },
    StateChanged(TerminalSnapshot),
    Diagnostic(SimulatorError),
    Sent {
        request_id: String,
        origin: OperationOrigin,
        serial: Option<u16>,
        generation: String,
        frames: Vec<HexBytes>,
        receipt: SendReceipt,
    },
    Received {
        request_id: Option<String>,
        origin: OperationOrigin,
        message: Box<LogicalMessage>,
        body: BodyInterpretation,
    },
    RequestFinished {
        request_id: String,
        outcome: RequestOutcome,
        response: Option<Box<ReceivedResponse>>,
        error: Option<SimulatorError>,
    },
    UnmatchedResponse {
        classification: ResponseClassification,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResponseClassification {
    Duplicate,
    Late,
    Unknown,
}

#[derive(Debug)]
pub struct SentRequest {
    pub id: String,
    pub serial_number: u16,
    pub generation: String,
    pub receipt: SendReceipt,
    response: Option<oneshot::Receiver<Result<ReceivedResponse>>>,
}

/// Explicit correlation for an unchanged raw send, including intentionally damaged frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RawRequestIdentity {
    pub message_id: u16,
    pub serial_number: u16,
}
impl SentRequest {
    pub fn expects_response(&self) -> bool {
        self.response.is_some()
    }
    pub async fn wait(self) -> Result<ReceivedResponse> {
        let response = self.wait_received().await?;
        match response.business_error() {
            Some(error) => Err(error),
            None => Ok(response),
        }
    }
    /// Preserve matched negative replies for interactive inspection. Transport,
    /// timeout and cancellation errors remain errors; callers inspect business_error.
    pub async fn wait_received(self) -> Result<ReceivedResponse> {
        self.response
            .ok_or_else(|| {
                SimulatorError::new(
                    ErrorCategory::InvalidField,
                    "this sent message does not expect a response",
                )
                .at("request")
            })?
            .await
            .map_err(|_| cancelled())?
    }
}

enum Command {
    Data {
        reply: oneshot::Sender<TerminalData>,
    },
    Position {
        value: Box<Position>,
        reply: oneshot::Sender<Result<()>>,
    },
    Properties {
        value: Box<TerminalProperties>,
        reply: oneshot::Sender<Result<()>>,
    },
    Send {
        body: Box<MessageBody>,
        origin: OperationOrigin,
        timing_started_at: Option<Instant>,
        reply: oneshot::Sender<Result<SentRequest>>,
    },
    Raw {
        bytes: HexBytes,
        origin: OperationOrigin,
        reply: oneshot::Sender<Result<SendReceipt>>,
    },
    RawRequest {
        bytes: HexBytes,
        identity: RawRequestIdentity,
        reply: oneshot::Sender<Result<SentRequest>>,
    },
}
#[derive(Clone)]
pub struct TerminalControl {
    commands: mpsc::Sender<Command>,
    snapshot: watch::Receiver<TerminalSnapshot>,
    stop: watch::Sender<bool>,
    metrics: Arc<Mutex<ClientMetrics>>,
    io: Arc<Mutex<IoLedger>>,
    timing_enabled: bool,
}
impl TerminalControl {
    /// 仪表盘及历史采样只读取计数，避免复制消息指标和延迟直方图。
    pub fn traffic(&self) -> crate::TrafficCounts {
        let traffic = self
            .metrics
            .lock()
            .expect("terminal metrics")
            .total
            .traffic
            .clone();
        self.traffic_with_io(traffic)
    }
    pub fn live_counters(&self) -> (crate::TrafficCounts, crate::LifecycleCounts) {
        let (traffic, lifecycle) = {
            let metrics = self.metrics.lock().expect("terminal metrics");
            (metrics.total.traffic.clone(), metrics.lifecycle.clone())
        };
        (self.traffic_with_io(traffic), lifecycle)
    }
    fn traffic_with_io(&self, mut traffic: crate::TrafficCounts) -> crate::TrafficCounts {
        let io = self.io.lock().expect("I/O metrics");
        traffic.sent_bytes = io.sent + io.active.as_ref().map_or(0, |io| io.sent_bytes());
        traffic.received_bytes =
            io.received + io.active.as_ref().map_or(0, |io| io.received_bytes());
        traffic.sent_frames = io.sent_frames + io.active.as_ref().map_or(0, |io| io.sent_frames());
        traffic.received_frames =
            io.received_frames + io.active.as_ref().map_or(0, |io| io.received_frames());
        traffic.decode_errors +=
            io.decode_errors + io.active.as_ref().map_or(0, |io| io.decode_errors());
        traffic
    }
    pub fn metrics(&self) -> ClientMetrics {
        let mut metrics = self.metrics.lock().expect("terminal metrics").clone();
        let io = self.io.lock().expect("I/O metrics");
        let sent = io.sent + io.active.as_ref().map_or(0, |io| io.sent_bytes());
        let received = io.received + io.active.as_ref().map_or(0, |io| io.received_bytes());
        let unattributed_sent = sent.saturating_sub(metrics.total.traffic.sent_bytes);
        let unattributed_received = received.saturating_sub(metrics.total.traffic.received_bytes);
        let sent_frames = io.sent_frames + io.active.as_ref().map_or(0, |io| io.sent_frames());
        let received_frames =
            io.received_frames + io.active.as_ref().map_or(0, |io| io.received_frames());
        let decode_errors =
            io.decode_errors + io.active.as_ref().map_or(0, |io| io.decode_errors());
        let unattributed_sent_frames =
            sent_frames.saturating_sub(metrics.total.traffic.sent_frames);
        let unattributed_received_frames =
            received_frames.saturating_sub(metrics.total.traffic.received_frames);
        metrics.total.traffic.sent_bytes = sent;
        metrics.total.traffic.received_bytes = received;
        metrics.total.traffic.sent_frames = sent_frames;
        metrics.total.traffic.received_frames = received_frames;
        metrics.total.traffic.decode_errors += decode_errors;
        if unattributed_sent != 0
            || unattributed_received != 0
            || unattributed_sent_frames != 0
            || unattributed_received_frames != 0
            || decode_errors != 0
        {
            let other = &mut metrics
                .by_message_id
                .entry("unattributed".into())
                .or_default()
                .traffic;
            other.sent_bytes += unattributed_sent;
            other.received_bytes += unattributed_received;
            other.sent_frames += unattributed_sent_frames;
            other.received_frames += unattributed_received_frames;
            other.decode_errors += decode_errors;
        }
        metrics
    }
    pub async fn data(&self) -> Result<TerminalData> {
        let (reply, received) = oneshot::channel();
        self.commands
            .send(Command::Data { reply })
            .await
            .map_err(|_| cancelled())?;
        received.await.map_err(|_| cancelled())
    }
    pub async fn set_position(&self, value: Position) -> Result<()> {
        let (reply, received) = oneshot::channel();
        self.commands
            .send(Command::Position {
                value: Box::new(value),
                reply,
            })
            .await
            .map_err(|_| cancelled())?;
        received.await.map_err(|_| cancelled())?
    }
    pub async fn set_properties(&self, value: TerminalProperties) -> Result<()> {
        let (reply, received) = oneshot::channel();
        self.commands
            .send(Command::Properties {
                value: Box::new(value),
                reply,
            })
            .await
            .map_err(|_| cancelled())?;
        received.await.map_err(|_| cancelled())?
    }
    pub fn snapshot(&self) -> TerminalSnapshot {
        self.snapshot.borrow().clone()
    }
    pub fn state(&self) -> TerminalState {
        self.snapshot.borrow().state
    }
    pub fn snapshots(&self) -> watch::Receiver<TerminalSnapshot> {
        self.snapshot.clone()
    }
    pub fn cancel(&self) {
        self.stop.send_replace(true);
    }
    pub async fn send(&self, body: MessageBody) -> Result<SentRequest> {
        self.send_with_origin(body, OperationOrigin::Automatic)
            .await
    }
    pub async fn send_with_origin(
        &self,
        body: MessageBody,
        origin: OperationOrigin,
    ) -> Result<SentRequest> {
        let timing_started_at = (self.timing_enabled
            && TIMED_MESSAGE_IDS.contains(&body.message_id()))
        .then(Instant::now);
        self.require_endpoint()?;
        let (reply, received) = oneshot::channel();
        self.commands
            .send(Command::Send {
                body: Box::new(body),
                origin,
                timing_started_at,
                reply,
            })
            .await
            .map_err(|_| cancelled())?;
        received.await.map_err(|_| cancelled())?
    }
    pub async fn send_raw(&self, bytes: HexBytes) -> Result<SendReceipt> {
        self.send_raw_with_origin(bytes, OperationOrigin::Automatic)
            .await
    }
    pub async fn send_raw_with_origin(
        &self,
        bytes: HexBytes,
        origin: OperationOrigin,
    ) -> Result<SendReceipt> {
        self.require_endpoint()?;
        let (reply, received) = oneshot::channel();
        self.commands
            .send(Command::Raw {
                bytes,
                origin,
                reply,
            })
            .await
            .map_err(|_| cancelled())?;
        received.await.map_err(|_| cancelled())?
    }
    pub async fn send_raw_request(
        &self,
        bytes: HexBytes,
        identity: RawRequestIdentity,
    ) -> Result<SentRequest> {
        self.require_endpoint()?;
        let (reply, received) = oneshot::channel();
        self.commands
            .send(Command::RawRequest {
                bytes,
                identity,
                reply,
            })
            .await
            .map_err(|_| cancelled())?;
        received.await.map_err(|_| cancelled())?
    }
    pub async fn wait_state(
        &self,
        target: TerminalState,
        timeout: Duration,
    ) -> Result<TerminalSnapshot> {
        let mut state = self.snapshot.clone();
        tokio::time::timeout(timeout, async {
            loop {
                let snapshot = state.borrow_and_update().clone();
                if snapshot.state == target {
                    return Ok(snapshot);
                }
                if snapshot.state == TerminalState::Failed {
                    return Err(snapshot.error.unwrap_or_else(cancelled));
                }
                if snapshot.state == TerminalState::Stopped {
                    return Err(cancelled());
                }
                state.changed().await.map_err(|_| cancelled())?;
            }
        })
        .await
        .map_err(|_| {
            SimulatorError::new(ErrorCategory::Timeout, "terminal state wait timed out").at("state")
        })?
    }
    fn require_endpoint(&self) -> Result<()> {
        if matches!(
            self.snapshot().state,
            TerminalState::Prepared | TerminalState::Connecting | TerminalState::WaitingReconnect
        ) {
            return Err(SimulatorError::new(
                ErrorCategory::Conflict,
                "terminal endpoint is not ready",
            )
            .at("state"));
        }
        Ok(())
    }
}

struct TerminalEvents {
    capacity: usize,
    sender: OnceLock<broadcast::Sender<TerminalEvent>>,
}
impl TerminalEvents {
    fn subscribe(&self) -> broadcast::Receiver<TerminalEvent> {
        self.sender
            .get_or_init(|| broadcast::channel(self.capacity).0)
            .subscribe()
    }
    fn send(&self, event: TerminalEvent) {
        // 批量执行通过直接观测回调和 watch 采集，不为未订阅终端预分配广播槽位。
        if let Some(sender) = self.sender.get() {
            let _ = sender.send(event);
        }
    }
}

pub struct Terminal {
    snapshot_tx: watch::Sender<TerminalSnapshot>,
    shutdown_grace: Duration,
    control: TerminalControl,
    events: Arc<TerminalEvents>,
    worker: Option<JoinHandle<()>>,
}
/// A native host may attach a bounded, nonblocking observer. This callback has no
/// protocol-response or connection-control authority and is called once per logical send.
pub trait OperationObserver: std::fmt::Debug + Send + Sync {
    fn sent(&self, operation: StructuredOperation<'_>);
    fn attached(&self, _control: TerminalControl) {}
    fn event(&self, _terminal_id: &str, _event: &TerminalEvent) {}
}
pub struct StructuredOperation<'a> {
    pub terminal_id: &'a str,
    pub request_id: &'a str,
    pub generation: &'a str,
    pub header: &'a FrameHeader,
    pub body: &'a MessageBody,
    pub max_body_bytes_per_frame: usize,
}
impl Terminal {
    pub fn start(config: TerminalConfig) -> Result<Self> {
        Self::start_observed(config, None)
    }
    pub fn start_observed(
        config: TerminalConfig,
        observer: Option<Arc<dyn OperationObserver>>,
    ) -> Result<Self> {
        Self::start_with_observers(config, observer, None)
    }
    pub fn start_with_observers(
        mut config: TerminalConfig,
        observer: Option<Arc<dyn OperationObserver>>,
        timing: Option<Arc<dyn TimingObserver>>,
    ) -> Result<Self> {
        config.validate()?;
        let timing = timing.filter(|_| config.transport.protocol == TransportProtocol::Tcp);
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|e| SimulatorError::new(ErrorCategory::Configuration, e.to_string()))?;
        let snapshot = TerminalSnapshot {
            reconnect_attempts: 0,
            reassembly_groups: 0,
            id: config.id.clone(),
            phone_number: config.phone_number.clone(),
            version: config.version,
            generation: "0".into(),
            state: TerminalState::Prepared,
            authentication_cached: config.authentication_code.is_some(),
            pending_requests: 0,
            error: None,
        };
        let (state_tx, state) = watch::channel(snapshot);
        let events = Arc::new(TerminalEvents {
            capacity: config.limits.event_capacity,
            sender: OnceLock::new(),
        });
        let (commands, received) = mpsc::channel(config.limits.command_queue_capacity);
        let (stop, cancel_rx) = watch::channel(false);
        let snapshot_tx = state_tx.clone();
        let shutdown_grace = config.limits.shutdown_grace;
        let metrics = Arc::new(Mutex::new(ClientMetrics::default()));
        let io = Arc::new(Mutex::new(IoLedger::default()));
        let control = TerminalControl {
            commands,
            snapshot: state,
            stop,
            metrics: metrics.clone(),
            io: io.clone(),
            timing_enabled: timing.is_some(),
        };
        if let Some(observer) = &observer {
            observer.attached(control.clone());
        }
        let runner = Runner {
            observer,
            timing,
            data: config.initial_data.clone(),
            pending: Requests::new(
                config.limits.max_inflight_requests,
                config.limits.response_history,
            )?,
            reassembly: Reassembler::new(config.limits.reassembly.clone())?,
            cached_auth: config.authentication_code.clone(),
            config,
            state: state_tx,
            events: events.clone(),
            commands: received,
            cancel: cancel_rx,
            generation: 0,
            sequence: 0,
            metrics: metrics.clone(),
            io: io.clone(),
        };
        let worker = runtime.spawn(runner.run());
        Ok(Self {
            snapshot_tx,
            shutdown_grace,
            control,
            events,
            worker: Some(worker),
        })
    }
    pub fn control(&self) -> TerminalControl {
        self.control.clone()
    }
    pub fn events(&self) -> broadcast::Receiver<TerminalEvent> {
        self.events.subscribe()
    }
    pub async fn stop(&mut self) -> Result<()> {
        self.control.cancel();
        if let Some(mut worker) = self.worker.take() {
            match tokio::time::timeout(self.shutdown_grace, &mut worker).await {
                Ok(result) => result
                    .map_err(|e| SimulatorError::new(ErrorCategory::Interrupted, e.to_string()))?,
                Err(_) => {
                    worker.abort();
                    let _ = worker.await;
                    let error = SimulatorError::new(
                        ErrorCategory::Timeout,
                        "terminal exceeded shutdown grace; endpoint was forcibly closed",
                    );
                    self.snapshot_tx.send_modify(|snapshot| {
                        snapshot.state = TerminalState::Stopped;
                        snapshot.pending_requests = 0;
                        snapshot.reassembly_groups = 0;
                        snapshot.error = Some(error.clone());
                    });
                    self.events
                        .send(TerminalEvent::StateChanged(self.control.snapshot()));
                    return Err(error);
                }
            }
        }
        Ok(())
    }
}
impl Drop for Terminal {
    fn drop(&mut self) {
        self.control.cancel();
    }
}

#[derive(Debug, Clone, Copy)]
enum Handshake {
    Register,
    Authenticate,
}
struct PendingValue {
    origin: OperationOrigin,
    prepared: PreparedSend,
    attempts: u32,
    response: Option<oneshot::Sender<Result<ReceivedResponse>>>,
    purpose: Option<Handshake>,
    position_points: u64,
    timing_written_at: Option<Instant>,
}
struct Runner {
    observer: Option<Arc<dyn OperationObserver>>,
    timing: Option<Arc<dyn TimingObserver>>,
    data: TerminalData,
    config: TerminalConfig,
    state: watch::Sender<TerminalSnapshot>,
    events: Arc<TerminalEvents>,
    commands: mpsc::Receiver<Command>,
    cancel: watch::Receiver<bool>,
    pending: Requests<PendingValue>,
    reassembly: Reassembler,
    cached_auth: Option<String>,
    generation: u64,
    sequence: u64,
    metrics: Arc<Mutex<ClientMetrics>>,
    io: Arc<Mutex<IoLedger>>,
}
#[derive(Default)]
struct IoLedger {
    sent: u64,
    received: u64,
    sent_frames: u64,
    received_frames: u64,
    decode_errors: u64,
    active: Option<crate::IoCounters>,
}

impl Runner {
    fn emit(&self, event: TerminalEvent) {
        let mut metrics = self.metrics.lock().expect("terminal metrics");
        match &event {
            TerminalEvent::StateChanged(snapshot) => match snapshot.state {
                TerminalState::Connecting => metrics.lifecycle.connection_attempts += 1,
                TerminalState::Registered => metrics.lifecycle.registrations += 1,
                TerminalState::Online => {
                    metrics.lifecycle.authentications += 1;
                    metrics.lifecycle.online += 1;
                }
                _ => {}
            },
            TerminalEvent::ReconnectScheduled { .. } => metrics.lifecycle.reconnects += 1,
            TerminalEvent::UnmatchedResponse { classification } => {
                metrics.total.traffic.unmatched_responses += 1;
                match classification {
                    ResponseClassification::Duplicate => {
                        metrics.total.traffic.duplicate_responses += 1
                    }
                    ResponseClassification::Late => metrics.total.traffic.late_responses += 1,
                    _ => {}
                }
            }
            _ => {}
        }
        drop(metrics);
        if let Some(observer) = &self.observer {
            observer.event(&self.config.id, &event);
        }
        self.events.send(event);
    }
    fn publish(&self) {
        self.state.send_modify(|state| {
            state.pending_requests = self.pending.len();
            state.authentication_cached = self.cached_auth.is_some();
            state.generation = self.generation.to_string();
            state.reassembly_groups = self.reassembly.active_groups();
        });
    }
    fn transition(&self, state: TerminalState, error: Option<SimulatorError>) {
        self.state.send_modify(|snapshot| {
            snapshot.state = state;
            snapshot.error = error;
        });
        self.emit(TerminalEvent::StateChanged(self.state.borrow().clone()));
    }
    fn next_id(&mut self) -> Result<String> {
        self.sequence = self.sequence.checked_add(1).ok_or_else(|| {
            SimulatorError::new(ErrorCategory::Capacity, "request identity exhausted")
        })?;
        Ok(format!(
            "{}:{}:{}",
            self.config.id, self.generation, self.sequence
        ))
    }
    async fn run(mut self) {
        let mut reconnects = 0u32;
        loop {
            let (error, recoverable) = self.connection().await;
            if *self.cancel.borrow() || error.is_none() {
                self.transition(TerminalState::Stopped, None);
                break;
            }
            let error = error.expect("failed connection has a reason");
            if !recoverable
                || !self
                    .config
                    .automatic_reconnect
                    .unwrap_or(self.config.mode == TerminalMode::Automatic)
                || match self.config.limits.reconnect_limit {
                    Some(ReconnectLimit::Continuous) => false,
                    Some(ReconnectLimit::Finite(limit)) => reconnects >= limit,
                    None => reconnects >= self.config.limits.reconnect_attempts,
                }
            {
                self.transition(TerminalState::Failed, Some(error));
                break;
            }
            let attempt = reconnects.saturating_add(1);
            let mut delay = backoff_delay(
                self.config.limits.initial_backoff,
                self.config.limits.max_backoff,
                reconnects,
            );
            if self.config.limits.reconnect_limit.is_some() {
                delay = jitter_delay(delay, &self.config.id, attempt);
            }
            self.transition(TerminalState::WaitingReconnect, Some(error));
            self.emit(TerminalEvent::ReconnectScheduled {
                attempt,
                delay_millis: delay.as_millis().min(u128::from(u64::MAX)) as u64,
            });
            if !self.backoff(delay).await {
                self.transition(TerminalState::Stopped, None);
                break;
            }
            reconnects = attempt;
            self.state
                .send_modify(|snapshot| snapshot.reconnect_attempts = reconnects);
            if self.config.reconnect_authentication == ReconnectAuthentication::RegisterAgain {
                self.cached_auth = None;
                self.publish();
            }
        }
    }
    async fn backoff(&mut self, delay: Duration) -> bool {
        let timer = tokio::time::sleep(delay);
        tokio::pin!(timer);
        loop {
            tokio::select! {
                biased;
                _=self.cancel.wait_for(|value| *value)=>return false,
                _=&mut timer=>return true,
                command=self.commands.recv()=>match command {
                    Some(Command::Data { reply })=>{ let _=reply.send(self.data.clone()); },
                    Some(Command::Position { value,reply })=>{ let result=encode_body(self.config.version,&MessageBody::Position(*value.clone())).map(|_| self.data.position = *value); let _=reply.send(result); },
                    Some(Command::Properties { value,reply })=>{ let result=encode_body(self.config.version,&MessageBody::PropertiesReply(*value.clone())).map(|_| self.data.properties = *value); let _=reply.send(result); },
                    Some(Command::Send { reply,.. })=>{ let _=reply.send(Err(SimulatorError::new(ErrorCategory::Conflict,"terminal is waiting to reconnect"))); },
                    Some(Command::Raw { reply,.. })=>{ let _=reply.send(Err(SimulatorError::new(ErrorCategory::Conflict,"terminal is waiting to reconnect"))); },
                    Some(Command::RawRequest { reply,.. })=>{ let _=reply.send(Err(SimulatorError::new(ErrorCategory::Conflict,"terminal is waiting to reconnect"))); },
                    None=>return false,
                }
            }
        }
    }
    async fn connection(&mut self) -> (Option<SimulatorError>, bool) {
        self.transition(TerminalState::Connecting, None);
        let connected = tokio::select! {
            biased;
            _ = self.cancel.wait_for(|value| *value) => Err(cancelled()),
            result = Endpoint::connect(self.config.transport.clone()) => result,
        };
        let (mut endpoint, mut network) = match connected {
            Ok(endpoint) => endpoint,
            Err(error) => {
                return if error.category == ErrorCategory::Cancelled {
                    (None, false)
                } else {
                    (Some(error), true)
                };
            }
        };
        self.io.lock().expect("I/O metrics").active = Some(endpoint.counters());
        self.generation += 1;
        self.publish();
        self.transition(TerminalState::EndpointReady, None);
        self.metrics
            .lock()
            .expect("terminal metrics")
            .lifecycle
            .endpoints_ready += 1;
        let sender = endpoint.sender();
        let mut status = endpoint.status();
        let mut fatal = if self.config.mode == TerminalMode::Automatic
            && (self.config.initial_handshake || self.generation > 1)
        {
            self.begin_handshake(&sender).await.err()
        } else {
            None
        };
        let mut recoverable = fatal
            .as_ref()
            .is_some_and(|error| error.category == ErrorCategory::Network);
        enum Action {
            Stop,
            Event(Option<TransportEvent>),
            Status,
            Command(Option<Command>),
            Tick,
        }
        while fatal.is_none() {
            // 空闲连接不轮询；请求和分包状态改变后重新计算最近期限。
            let deadline = self
                .pending
                .next_deadline()
                .into_iter()
                .chain(self.reassembly.next_deadline())
                .min();
            let action = tokio::select! {
                _ = self.cancel.wait_for(|value| *value) => Action::Stop,
                event = network.recv() => Action::Event(event),
                _ = status.changed() => Action::Status,
                command = self.commands.recv() => Action::Command(command),
                _ = async {
                    match deadline {
                        Some(deadline) => tokio::time::sleep_until(deadline.into()).await,
                        None => std::future::pending::<()>().await,
                    }
                } => Action::Tick,
            };
            match action {
                Action::Stop | Action::Command(None) => break,
                Action::Event(Some(TransportEvent::Diagnostic(error))) => {
                    self.emit(TerminalEvent::Diagnostic(error))
                }
                Action::Event(Some(TransportEvent::Frame(frame))) => {
                    let reassembly_groups = self.reassembly.active_groups();
                    self.metrics.lock().expect("terminal metrics").update(
                        Some(frame.header.header.message_id),
                        |m| {
                            m.traffic.received_frames += 1;
                            m.traffic.received_bytes += frame.wire.as_bytes().len() as u64;
                        },
                    );
                    match self.reassembly.push(
                        &self.config.id,
                        self.generation,
                        *frame,
                        Instant::now(),
                    ) {
                        Ok(ReassemblyOutcome::Complete(message)) => {
                            fatal = self.receive(*message, &sender).await.err();
                            recoverable = fatal
                                .as_ref()
                                .is_some_and(|error| error.category == ErrorCategory::Network);
                        }
                        Ok(_) => {}
                        Err(error) => {
                            self.metrics
                                .lock()
                                .expect("terminal metrics")
                                .total
                                .traffic
                                .decode_errors += 1;
                            self.emit(TerminalEvent::Diagnostic(error));
                        }
                    }
                    if self.reassembly.active_groups() != reassembly_groups {
                        self.publish();
                    }
                }
                Action::Event(None) | Action::Status => {
                    if let EndpointStatus::Closed { error } = status.borrow().clone() {
                        fatal = Some(error.unwrap_or_else(|| {
                            SimulatorError::new(ErrorCategory::Network, "transport closed")
                        }));
                        recoverable = true;
                    }
                }
                Action::Command(Some(Command::Send {
                    body,
                    origin,
                    timing_started_at,
                    reply,
                })) => {
                    if reply.is_closed() {
                        continue;
                    }
                    let result = self
                        .send_operation_with_origin(&sender, *body, None, origin, timing_started_at)
                        .await;
                    let _ = reply.send(result);
                }
                Action::Command(Some(Command::Raw {
                    bytes,
                    origin,
                    reply,
                })) => {
                    if reply.is_closed() {
                        continue;
                    }
                    let result = self.send_raw(&sender, bytes, origin).await;
                    let _ = reply.send(result);
                }
                Action::Command(Some(Command::RawRequest {
                    bytes,
                    identity,
                    reply,
                })) => {
                    if reply.is_closed() {
                        continue;
                    }
                    let result = self
                        .submit(
                            &sender,
                            PreparedSend::raw(bytes),
                            identity,
                            true,
                            None,
                            0,
                            OperationOrigin::Automatic,
                            None,
                        )
                        .await;
                    let _ = reply.send(result);
                }
                Action::Command(Some(Command::Data { reply })) => {
                    let _ = reply.send(self.data.clone());
                }
                Action::Command(Some(Command::Position { value, reply })) => {
                    let result =
                        encode_body(self.config.version, &MessageBody::Position(*value.clone()))
                            .map(|_| {
                                self.data.position = *value;
                            });
                    let _ = reply.send(result);
                }
                Action::Command(Some(Command::Properties { value, reply })) => {
                    let result = encode_body(
                        self.config.version,
                        &MessageBody::PropertiesReply(*value.clone()),
                    )
                    .map(|_| {
                        self.data.properties = *value;
                    });
                    let _ = reply.send(result);
                }
                Action::Tick => {
                    for pending in self.pending.expire(Instant::now()) {
                        if pending.value.attempts < self.config.limits.business_retries {
                            if let Err(error) = self.retry(&sender, pending).await {
                                recoverable = error.category == ErrorCategory::Network;
                                fatal = Some(error);
                            }
                            continue;
                        }
                        let handshake = pending.value.purpose.is_some();
                        let error = SimulatorError::new(
                            ErrorCategory::Timeout,
                            format!(
                                "response timeout for 0x{:04X} serial {}",
                                pending.message_id, pending.serial
                            ),
                        )
                        .at("request");
                        self.fail_pending(pending, error.clone(), RequestOutcome::Timeout);
                        if handshake {
                            // A reachable socket can still point at an unavailable
                            // JT808 service (especially UDP). Explicit reconnect
                            // policies include missing handshake responses, while
                            // the legacy default retains its fail-fast behavior.
                            recoverable = self.config.limits.reconnect_limit.is_some();
                            fatal = Some(error);
                        }
                    }
                    for error in self.reassembly.expire(Instant::now()) {
                        self.metrics
                            .lock()
                            .expect("terminal metrics")
                            .total
                            .traffic
                            .decode_errors += 1;
                        self.emit(TerminalEvent::Diagnostic(error));
                    }
                    self.publish();
                }
            }
        }
        if *self.cancel.borrow() {
            fatal = None;
            recoverable = false;
        }
        for pending in self.pending.cancel() {
            self.fail_pending(
                pending,
                fatal.clone().unwrap_or_else(cancelled),
                if fatal.is_some() {
                    RequestOutcome::Failed
                } else {
                    RequestOutcome::Cancelled
                },
            );
        }
        self.reassembly.clear();
        let _ = endpoint.close().await;
        let mut io = self.io.lock().expect("I/O metrics");
        if let Some(active) = io.active.take() {
            io.sent += active.sent_bytes();
            io.received += active.received_bytes();
            io.sent_frames += active.sent_frames();
            io.received_frames += active.received_frames();
            io.decode_errors += active.decode_errors();
        }
        drop(io);
        self.publish();
        (fatal, recoverable)
    }
    async fn write(&self, sender: &EndpointSender, prepared: PreparedSend) -> Result<SendReceipt> {
        let mut cancel = self.cancel.clone();
        tokio::select! { biased; _=cancel.wait_for(|value| *value)=>Err(cancelled()),result=sender.send(prepared)=>result }
    }
    async fn retry(
        &mut self,
        sender: &EndpointSender,
        mut pending: Pending<PendingValue>,
    ) -> Result<()> {
        pending.value.attempts += 1;
        pending.deadline = Instant::now()
            .checked_add(self.config.limits.response_timeout)
            .ok_or_else(|| {
                SimulatorError::new(ErrorCategory::Configuration, "response deadline overflow")
            })?;
        let prepared = pending.value.prepared.clone();
        let id = pending.id.clone();
        let serial = pending.serial;
        let attempt = pending.value.attempts;
        let message_id = pending.message_id;
        let points = pending.value.position_points;
        let origin = pending.value.origin;
        self.pending.insert(pending)?;
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(Some(message_id), |m| m.traffic.retries += 1);
        self.publish();
        self.emit(TerminalEvent::RequestRetried {
            request_id: id.clone(),
            attempt,
        });
        let frames = prepared.frames().to_vec();
        let receipt = self.write(sender, prepared).await?;
        self.sent(Some(message_id), points, &receipt, false);
        self.emit(TerminalEvent::Sent {
            request_id: id,
            origin,
            serial: Some(serial),
            generation: self.generation.to_string(),
            frames,
            receipt,
        });
        Ok(())
    }
    async fn begin_handshake(&mut self, sender: &EndpointSender) -> Result<()> {
        if self.cached_auth.is_some() {
            self.authenticate(sender).await
        } else {
            self.send_operation(
                sender,
                MessageBody::Registration(self.config.registration.clone()),
                Some(Handshake::Register),
            )
            .await
            .map(|_| ())
        }
    }
    async fn authenticate(&mut self, sender: &EndpointSender) -> Result<()> {
        let body = Authentication {
            authentication_code: self.cached_auth.clone().ok_or_else(|| {
                SimulatorError::new(ErrorCategory::InvalidField, "no authentication code")
            })?,
            imei: self.config.imei.clone(),
            software_version: self.config.software_version.clone(),
        };
        self.send_operation(
            sender,
            MessageBody::Authentication(body),
            Some(Handshake::Authenticate),
        )
        .await
        .map(|_| ())
    }
    async fn send_operation(
        &mut self,
        sender: &EndpointSender,
        body: MessageBody,
        purpose: Option<Handshake>,
    ) -> Result<SentRequest> {
        self.send_operation_with_origin(sender, body, purpose, OperationOrigin::Automatic, None)
            .await
    }
    async fn send_operation_with_origin(
        &mut self,
        sender: &EndpointSender,
        body: MessageBody,
        purpose: Option<Handshake>,
        origin: OperationOrigin,
        timing_started_at: Option<Instant>,
    ) -> Result<SentRequest> {
        let expects = requests::expects_response(&body);
        let points = match &body {
            MessageBody::Position(_) => 1,
            MessageBody::BatchLocation(batch) => batch.records.len() as u64,
            _ => 0,
        };
        let serial = match if expects {
            self.pending.serial()
        } else {
            self.pending.untracked_serial()
        } {
            Ok(serial) => serial,
            Err(error) => {
                self.metrics.lock().expect("terminal metrics").update(
                    Some(body.message_id()),
                    |m| {
                        m.traffic.planned_operations += 1;
                        if error.category == ErrorCategory::Capacity {
                            m.traffic.skipped += 1;
                        } else {
                            m.traffic.failed_operations += 1;
                        }
                    },
                );
                return Err(error);
            }
        };
        let header = FrameHeader::new(
            self.config.version,
            body.message_id(),
            self.config.phone_number.clone(),
            serial,
        );
        let prepared =
            PreparedSend::structured(&header, &body, self.config.limits.max_body_bytes_per_frame)?;
        let sent = self
            .submit(
                sender,
                prepared,
                RawRequestIdentity {
                    message_id: body.message_id(),
                    serial_number: serial,
                },
                expects,
                purpose,
                points,
                origin,
                timing_started_at,
            )
            .await?;
        if let Some(observer) = &self.observer {
            observer.sent(StructuredOperation {
                terminal_id: &self.config.id,
                request_id: &sent.id,
                generation: &sent.generation,
                header: &header,
                body: &body,
                max_body_bytes_per_frame: self.config.limits.max_body_bytes_per_frame,
            });
        }
        match body {
            MessageBody::Registration(_) => self.transition(TerminalState::Registering, None),
            MessageBody::Authentication(_) => self.transition(TerminalState::Authenticating, None),
            MessageBody::Position(position) => self.data.position = position,
            MessageBody::BatchLocation(batch) => {
                if let Some(position) = batch.records.last() {
                    self.data.position = position.clone();
                }
            }
            _ => {}
        }
        Ok(sent)
    }
    async fn submit(
        &mut self,
        sender: &EndpointSender,
        prepared: PreparedSend,
        identity: RawRequestIdentity,
        expects: bool,
        purpose: Option<Handshake>,
        position_points: u64,
        origin: OperationOrigin,
        timing_started_at: Option<Instant>,
    ) -> Result<SentRequest> {
        let RawRequestIdentity {
            message_id,
            serial_number: serial,
        } = identity;
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(Some(message_id), |m| m.traffic.planned_operations += 1);
        let id = self.next_id()?;
        let (response_tx, response_rx) = oneshot::channel();
        if expects {
            let now = Instant::now();
            let deadline = now
                .checked_add(self.config.limits.response_timeout)
                .ok_or_else(|| {
                    SimulatorError::new(ErrorCategory::Configuration, "response deadline overflow")
                })?;
            self.pending.insert(Pending {
                id: id.clone(),
                message_id,
                serial,
                generation: self.generation,
                started: now,
                deadline,
                value: PendingValue {
                    origin,
                    prepared: prepared.clone(),
                    attempts: 0,
                    response: purpose.is_none().then_some(response_tx),
                    purpose,
                    position_points,
                    timing_written_at: None,
                },
            })?;
            self.publish();
        }
        let frames = prepared.frames().to_vec();
        let timing = self.timing.as_deref().zip(timing_started_at);
        let receipt = match self.write(sender, prepared).await {
            Ok(receipt) => {
                let pending_value = self.pending.mark_sent(
                    serial,
                    receipt.started_at,
                    self.config.limits.response_timeout,
                );
                if let Some((observer, started_at)) = timing {
                    if let Some(value) = pending_value {
                        value.timing_written_at = Some(receipt.finished_at);
                    }
                    observer.record(TimingEvent::Written {
                        message_id,
                        send_to_written: receipt.finished_at.saturating_duration_since(started_at),
                        socket_write: receipt
                            .finished_at
                            .saturating_duration_since(receipt.started_at),
                    });
                }
                self.sent(Some(message_id), position_points, &receipt, true);
                self.emit(TerminalEvent::Sent {
                    request_id: id.clone(),
                    origin,
                    serial: Some(serial),
                    generation: self.generation.to_string(),
                    frames,
                    receipt: receipt.clone(),
                });
                receipt
            }
            Err(error) => {
                if let Some((observer, _)) = timing
                    && error.category == ErrorCategory::Timeout
                {
                    observer.record(TimingEvent::WriteTimeout { message_id });
                }
                if let Some(pending) = self.pending.take(serial, Completion::Cancelled) {
                    self.fail_pending(pending, error.clone(), RequestOutcome::Failed);
                }
                self.publish();
                return Err(error);
            }
        };
        if !expects {
            self.metrics
                .lock()
                .expect("terminal metrics")
                .update(Some(message_id), |m| m.traffic.no_response_operations += 1);
            self.emit(TerminalEvent::RequestFinished {
                request_id: id.clone(),
                outcome: RequestOutcome::Sent,
                response: None,
                error: None,
            });
        }
        Ok(SentRequest {
            id,
            serial_number: serial,
            generation: self.generation.to_string(),
            receipt,
            response: (expects && purpose.is_none()).then_some(response_rx),
        })
    }
    async fn send_raw(
        &mut self,
        sender: &EndpointSender,
        bytes: HexBytes,
        origin: OperationOrigin,
    ) -> Result<SendReceipt> {
        let id = self.next_id()?;
        let prepared = PreparedSend::raw(bytes);
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(None, |m| m.traffic.planned_operations += 1);
        let frames = prepared.frames().to_vec();
        let receipt = self.write(sender, prepared).await?;
        self.sent(None, 0, &receipt, true);
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(None, |m| m.traffic.no_response_operations += 1);
        self.emit(TerminalEvent::Sent {
            request_id: id,
            origin,
            serial: None,
            generation: self.generation.to_string(),
            frames,
            receipt: receipt.clone(),
        });
        Ok(receipt)
    }
    async fn receive(&mut self, message: LogicalMessage, sender: &EndpointSender) -> Result<()> {
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(Some(message.header.message_id), |m| {
                m.traffic.received_messages += 1
            });
        if message.header.phone_number.logical() != self.config.phone_number.logical() {
            self.emit(TerminalEvent::Diagnostic(
                SimulatorError::new(
                    ErrorCategory::InvalidField,
                    "received a different terminal's phone number",
                )
                .at("header.phoneNumber")
                .with_raw(message.body.as_bytes()),
            ));
            return Ok(());
        }
        let interpretation = message.interpret_body(self.config.transport.decode.trace);
        if matches!(interpretation, BodyInterpretation::Invalid { .. }) {
            self.metrics
                .lock()
                .expect("terminal metrics")
                .update(Some(message.header.message_id), |m| {
                    m.traffic.decode_errors += 1
                });
        }
        // Use the same pending request that completes below; adjacency and wire serials
        // alone cannot identify a manual reply across terminals or reconnects.
        let pending = match &interpretation {
            BodyInterpretation::Structured { decoded } => self
                .pending
                .matched_serial(self.generation, &decoded.body)
                .and_then(|serial| self.pending.take(serial, Completion::Completed)),
            _ => None,
        };
        if let Some(observer) = &self.timing
            && let Some(pending) = &pending
            && pending.value.attempts == 0
            && let Some(written_at) = pending.value.timing_written_at
        {
            observer.record(TimingEvent::Matched {
                message_id: pending.message_id,
                written_to_match: written_at.elapsed(),
            });
        }
        self.emit(TerminalEvent::Received {
            request_id: pending.as_ref().map(|p| p.id.clone()),
            origin: pending
                .as_ref()
                .map_or(OperationOrigin::Automatic, |p| p.value.origin),
            message: Box::new(message.clone()),
            body: interpretation.clone(),
        });
        let decoded = match interpretation {
            BodyInterpretation::Structured { decoded } => decoded,
            BodyInterpretation::Opaque { error, .. }
            | BodyInterpretation::Invalid { error, .. } => {
                self.emit(TerminalEvent::Diagnostic(error.clone()));
                if self.automatic_downlink()
                    && message.header.message_id & 0x8000 != 0
                    && !response_id(message.header.message_id)
                {
                    let result = if error.category == ErrorCategory::UnsupportedMessage
                        || error.category == ErrorCategory::VersionConflict
                    {
                        3
                    } else {
                        2
                    };
                    self.send_ack(sender, &message.header, result).await?;
                }
                return Ok(());
            }
        };
        let Some(pending) = pending else {
            if requests::is_response(&decoded.body) {
                self.emit(TerminalEvent::UnmatchedResponse {
                    classification: match self.pending.unmatched(self.generation, &decoded.body) {
                        Unmatched::Duplicate => ResponseClassification::Duplicate,
                        Unmatched::Late => ResponseClassification::Late,
                        Unmatched::Unknown => ResponseClassification::Unknown,
                    },
                });
            } else if self.automatic_downlink() {
                self.downlink(sender, &message.header, decoded.body).await?;
            }
            return Ok(());
        };
        let serial = pending.serial;
        let purpose = pending.value.purpose;
        let response = ReceivedResponse {
            request_id: pending.id.clone(),
            original_message_id: pending.message_id,
            original_serial_number: serial,
            generation: self.generation.to_string(),
            elapsed_micros: pending
                .started
                .elapsed()
                .as_micros()
                .min(u128::from(u64::MAX)) as u64,
            message,
            body: decoded.body,
        };
        let error = business_error(&response.body);
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(Some(pending.message_id), |m| {
                m.traffic.matched_responses += 1;
                m.response_latency.record(response.elapsed_micros);
                if error.is_some() {
                    m.traffic.failed_operations += 1;
                    m.traffic.business_failures += 1;
                } else {
                    m.traffic.successful_operations += 1;
                    m.traffic.confirmed_position_points += pending.value.position_points;
                }
            });
        self.emit(TerminalEvent::RequestFinished {
            request_id: pending.id,
            outcome: if error.is_some() {
                RequestOutcome::Failed
            } else {
                RequestOutcome::Success
            },
            response: Some(Box::new(response.clone())),
            error: error.clone(),
        });
        if let Some(reply) = pending.value.response {
            let _ = reply.send(Ok(response.clone()));
        }
        self.publish();
        if let Some(error) = error {
            if purpose.is_some() {
                return Err(error);
            }
            return Ok(());
        }
        match response.body {
            MessageBody::RegistrationAck(ack) => {
                self.cached_auth = ack.authentication_code;
                self.publish();
                self.transition(TerminalState::Registered, None);
                if matches!(purpose, Some(Handshake::Register)) {
                    self.authenticate(sender).await?;
                }
            }
            MessageBody::PlatformAck(_) if pending.message_id == 0x0102 => {
                self.transition(TerminalState::Online, None)
            }
            MessageBody::PlatformAck(_) if pending.message_id == 0x0003 => {
                self.transition(TerminalState::EndpointReady, None)
            }
            _ if matches!(purpose, Some(Handshake::Register)) => {
                return Err(SimulatorError::new(
                    ErrorCategory::InvalidField,
                    "registration requires a registration response with an authentication code",
                ));
            }
            _ => {}
        }
        Ok(())
    }
    fn automatic_downlink(&self) -> bool {
        self.config
            .automatic_downlink
            .unwrap_or(self.config.mode == TerminalMode::Automatic)
    }
    async fn send_ack(
        &mut self,
        sender: &EndpointSender,
        header: &FrameHeader,
        result: u8,
    ) -> Result<()> {
        self.send_operation(
            sender,
            MessageBody::TerminalAck(CommonAck {
                reply_serial_number: header.serial_number,
                reply_message_id: header.message_id,
                result,
            }),
            None,
        )
        .await
        .map(|_| ())
    }
    async fn downlink(
        &mut self,
        sender: &EndpointSender,
        header: &FrameHeader,
        body: MessageBody,
    ) -> Result<()> {
        let response = match body {
            MessageBody::PositionQuery => MessageBody::PositionReply(PositionReply {
                reply_serial_number: header.serial_number,
                position: self.data.position.clone(),
            }),
            MessageBody::SetParameters(value) => {
                let result = match self
                    .data
                    .update_parameters(self.config.version, value.items)
                {
                    Ok(()) => 0,
                    Err(error) => {
                        self.emit(TerminalEvent::Diagnostic(error));
                        1
                    }
                };
                return self.send_ack(sender, header, result).await;
            }
            MessageBody::QueryParameters => MessageBody::ParameterReply(ParameterReply {
                reply_serial_number: header.serial_number,
                items: self.data.parameters.clone(),
            }),
            MessageBody::QuerySpecificParameters(query) => {
                MessageBody::ParameterReply(ParameterReply {
                    reply_serial_number: header.serial_number,
                    items: query
                        .ids
                        .iter()
                        .filter_map(|id| {
                            self.data
                                .parameters
                                .iter()
                                .find(|item| item.id == *id)
                                .cloned()
                        })
                        .collect(),
                })
            }
            MessageBody::QueryProperties => {
                MessageBody::PropertiesReply(self.data.properties.clone())
            }
            MessageBody::Text(text) => {
                self.data.texts.push(text);
                if self.data.texts.len() > self.config.limits.text_retention {
                    self.data.texts.remove(0);
                }
                return self.send_ack(sender, header, 0).await;
            }
            _ => return Ok(()),
        };
        self.send_operation(sender, response, None)
            .await
            .map(|_| ())
    }
    fn fail_pending(
        &self,
        pending: Pending<PendingValue>,
        error: SimulatorError,
        outcome: RequestOutcome,
    ) {
        if matches!(outcome, RequestOutcome::Timeout)
            && pending.value.timing_written_at.is_some()
            && let Some(observer) = &self.timing
        {
            observer.record(TimingEvent::ResponseTimeout {
                message_id: pending.message_id,
            });
        }
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(Some(pending.message_id), |m| match outcome {
                RequestOutcome::Cancelled => m.traffic.cancelled_operations += 1,
                RequestOutcome::Timeout => {
                    m.traffic.failed_operations += 1;
                    m.traffic.timed_out_operations += 1;
                }
                _ => m.traffic.failed_operations += 1,
            });
        if let Some(reply) = pending.value.response {
            let _ = reply.send(Err(error.clone()));
        }
        self.emit(TerminalEvent::RequestFinished {
            request_id: pending.id,
            outcome,
            response: None,
            error: Some(error),
        });
    }
    fn sent(&self, id: Option<u16>, points: u64, receipt: &SendReceipt, first: bool) {
        self.metrics
            .lock()
            .expect("terminal metrics")
            .update(id, |m| {
                m.traffic.sent_bytes += receipt.bytes_written as u64;
                m.traffic.sent_attempts += 1;
                m.traffic.sent_messages += u64::from(first);
                m.traffic.sent_position_points += points;
                if receipt.mode == jt808_protocol::SendMode::Raw {
                    m.traffic.raw_buffers += receipt.buffers_written as u64;
                } else {
                    m.traffic.sent_frames += receipt.buffers_written as u64;
                }
            });
    }
}
fn business_error(body: &MessageBody) -> Option<SimulatorError> {
    let result = match body {
        MessageBody::PlatformAck(ack) | MessageBody::TerminalAck(ack) => ack.result,
        MessageBody::RegistrationAck(ack) => ack.result,
        _ => 0,
    };
    (result != 0).then(|| {
        SimulatorError::new(
            ErrorCategory::BusinessFailure,
            format!("peer rejected request with result {result}"),
        )
        .at("body.result")
    })
}
fn response_id(id: u16) -> bool {
    matches!(id, 0x0001 | 0x8001 | 0x8100 | 0x0201 | 0x0104 | 0x0107)
}
fn backoff_delay(initial: Duration, maximum: Duration, exponent: u32) -> Duration {
    let mut delay = initial;
    for _ in 0..exponent {
        delay = delay.saturating_mul(2).min(maximum);
        if delay == maximum {
            break;
        }
    }
    delay
}

// Stable per-terminal variation disperses a cohort while remaining reproducible.
// Jitter reduces a capped delay by 0..20%, so it never exceeds the configured cap.
fn jitter_delay(delay: Duration, id: &str, attempt: u32) -> Duration {
    let hash = id.bytes().fold(u64::from(attempt), |h, b| {
        h.wrapping_mul(0x100000001b3) ^ u64::from(b)
    });
    (delay - delay.mul_f64((hash % 201) as f64 / 1000.0)).max(Duration::from_nanos(1))
}

fn cancelled() -> SimulatorError {
    SimulatorError::new(ErrorCategory::Cancelled, "terminal was stopped")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn continuous_jitter_stays_positive_below_cap_and_disperses_terminal_numbers() {
        let cap = Duration::from_secs(30);
        let values: std::collections::BTreeSet<_> = (0..100)
            .map(|n| jitter_delay(cap, &format!("138{n:08}"), u32::MAX))
            .collect();
        assert!(values.len() > 10);
        assert!(
            values
                .iter()
                .all(|v| *v >= Duration::from_secs(24) && *v <= cap)
        );
        assert_eq!(
            jitter_delay(Duration::from_nanos(1), "terminal", 1),
            Duration::from_nanos(1)
        );
    }
    #[test]
    fn reconnect_backoff_doubles_to_cap_without_shift_or_duration_overflow() {
        let initial = Duration::from_secs(1);
        let maximum = Duration::from_secs(3);
        assert_eq!(backoff_delay(initial, maximum, 0), Duration::from_secs(1));
        assert_eq!(backoff_delay(initial, maximum, 1), Duration::from_secs(2));
        assert_eq!(backoff_delay(initial, maximum, u32::MAX), maximum);
        assert_eq!(
            backoff_delay(Duration::from_nanos(1), Duration::from_secs(100), 32),
            Duration::from_nanos(1u64 << 32)
        );
    }
}
