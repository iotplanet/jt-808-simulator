use crate::{XtreamReference, catalog::failure, http::http_error};
use jt808_protocol::{ErrorCategory, PhoneNumber, ProtocolVersion, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::watch;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObservationTarget {
    /// Local terminal identity, used only for timeline association.
    pub terminal_id: String,
    pub phone: PhoneNumber,
    pub version: ProtocolVersion,
}
impl ObservationTarget {
    fn phone(&self) -> Result<String> {
        if self.terminal_id.is_empty() {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "observation requires a local terminal identity",
            ));
        }
        self.phone.encoded(self.version)
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct ObservationOptions {
    pub event_codes: Vec<u32>,
    pub retention: usize,
    pub max_event_bytes: usize,
    pub idle_timeout_ms: u64,
    pub reconnect_delay_ms: u64,
    /// Lifetime limit. Successful connections do not reset it.
    pub max_reconnects: u32,
}
impl Default for ObservationOptions {
    fn default() -> Self {
        Self {
            event_codes: Vec::new(),
            retention: 1000,
            max_event_bytes: 256 * 1024,
            idle_timeout_ms: 30_000,
            reconnect_delay_ms: 500,
            max_reconnects: 3,
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ObservationState {
    Connecting,
    Connected,
    Recovering,
    Exhausted,
    Stopped,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerObservation {
    pub source: String,
    pub sequence: u64,
    pub received_at: String,
    pub target: ObservationTarget,
    pub event_code: String,
    /// Supplied only when the reference actually provides an SSE id.
    pub reference_event_id: Option<String>,
    pub payload: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservationSnapshot {
    pub source: String,
    pub target: ObservationTarget,
    pub state: ObservationState,
    pub connection_attempts: u32,
    pub received: u64,
    pub dropped: u64,
    pub gaps: u64,
    pub last_error: Option<SimulatorError>,
    pub events: VecDeque<ServerObservation>,
    pub replay_available: bool,
}
/// Observation owns no terminal control, socket or protocol-response sender.
/// Publishing a snapshot never waits for a consumer.
pub struct ObservationHandle {
    stop: watch::Sender<bool>,
    snapshot: Arc<Mutex<ObservationSnapshot>>,
    updates: watch::Receiver<ObservationSnapshot>,
}
impl ObservationHandle {
    pub fn stop(&self) {
        let _ = self.stop.send(true);
    }
    pub fn snapshot(&self) -> ObservationSnapshot {
        self.snapshot.lock().expect("observation snapshot").clone()
    }
    pub fn snapshots(&self) -> watch::Receiver<ObservationSnapshot> {
        self.updates.clone()
    }
}
fn publish(
    state: &Arc<Mutex<ObservationSnapshot>>,
    updates: &watch::Sender<ObservationSnapshot>,
    update: impl FnOnce(&mut ObservationSnapshot),
) {
    let mut state = state.lock().expect("observation snapshot");
    update(&mut state);
    updates.send_replace(state.clone());
}
impl XtreamReference {
    /// Explicitly start a read-only observation. No SSE request is made at adapter construction.
    pub fn observe(
        &self,
        target: ObservationTarget,
        options: ObservationOptions,
    ) -> Result<ObservationHandle> {
        let phone = target.phone()?;
        if options.retention == 0
            || options.max_event_bytes == 0
            || options.idle_timeout_ms == 0
            || options.reconnect_delay_ms == 0
            || options.max_reconnects > 100
            || options.event_codes.len() > 128
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "invalid observation limits",
            ));
        }
        let snapshot = ObservationSnapshot {
            source: "xtreamSse".into(),
            target: target.clone(),
            state: ObservationState::Connecting,
            connection_attempts: 0,
            received: 0,
            dropped: 0,
            gaps: 0,
            last_error: None,
            events: VecDeque::new(),
            replay_available: false,
        };
        let (updates, receiver) = watch::channel(snapshot.clone());
        let snapshot = Arc::new(Mutex::new(snapshot));
        let (stop, mut stopping) = watch::channel(false);
        let adapter = self.clone();
        let state = snapshot.clone();
        tokio::spawn(async move {
            for attempt in 0..=options.max_reconnects {
                publish(&state, &updates, |s| {
                    s.state = ObservationState::Connecting;
                    s.connection_attempts += 1;
                });
                let result = tokio::select! {
                    biased;
                    _=stopping.changed()=>{break;},
                    result=adapter.observe_once(&target,&phone,&options,&state,&updates)=>result
                };
                publish(&state, &updates, |s| {
                    s.gaps += 1;
                    s.last_error = Some(result.err().unwrap_or_else(|| {
                        failure("reference SSE ended; history cannot be replayed")
                    }));
                    s.state = if attempt == options.max_reconnects {
                        ObservationState::Exhausted
                    } else {
                        ObservationState::Recovering
                    };
                });
                if attempt == options.max_reconnects {
                    return;
                }
                tokio::select! {biased;_=stopping.changed()=>{break;},_=tokio::time::sleep(Duration::from_millis(options.reconnect_delay_ms))=>{}}
            }
            publish(&state, &updates, |s| s.state = ObservationState::Stopped);
        });
        Ok(ObservationHandle {
            stop,
            snapshot,
            updates: receiver,
        })
    }
    async fn observe_once(
        &self,
        target: &ObservationTarget,
        phone: &str,
        options: &ObservationOptions,
        state: &Arc<Mutex<ObservationSnapshot>>,
        updates: &watch::Sender<ObservationSnapshot>,
    ) -> Result<()> {
        let _permit = tokio::time::timeout(
            Duration::from_millis(self.config.timeout_ms),
            self.observation_permits.acquire(),
        )
        .await
        .map_err(|_| failure("reference SSE connection limit wait timed out"))?
        .map_err(|_| failure("reference observations are closed"))?;
        let request = self
            .stream_client
            .post(self.url("event/link-data")?)
            .header(reqwest::header::ACCEPT, "text/event-stream")
            .json(&json!({"terminalId":phone,"eventCodes":options.event_codes}));
        let mut response = tokio::time::timeout(
            Duration::from_millis(self.config.timeout_ms),
            request.send(),
        )
        .await
        .map_err(|_| failure("reference SSE response headers timed out"))?
        .map_err(http_error)?;
        if !response.status().is_success() {
            return Err(failure(format!(
                "reference SSE returned HTTP {}",
                response.status().as_u16()
            )));
        }
        if !response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| {
                v.split(';')
                    .next()
                    .is_some_and(|v| v.trim().eq_ignore_ascii_case("text/event-stream"))
            })
        {
            return Err(failure("reference response is not an SSE stream"));
        }
        publish(state, updates, |s| {
            s.state = ObservationState::Connected;
            s.last_error = None;
        });
        let mut parser = SseParser::new(options.max_event_bytes);
        loop {
            let chunk = tokio::time::timeout(
                Duration::from_millis(options.idle_timeout_ms),
                response.chunk(),
            )
            .await
            .map_err(|_| failure("reference SSE idle timeout"))?
            .map_err(http_error)?;
            let Some(chunk) = chunk else { return Ok(()) };
            parser.feed(&chunk, |event| {
                let payload = serde_json::from_str(&event.data)
                    .map_err(|_| failure("reference SSE data is not valid JSON"))?;
                publish(state, updates, |s| {
                    s.received += 1;
                    if s.events.len() == options.retention {
                        s.events.pop_front();
                        s.dropped += 1;
                    }
                    s.events.push_back(ServerObservation {
                        source: "xtreamSse".into(),
                        sequence: s.received,
                        received_at: chrono::Utc::now().to_rfc3339(),
                        target: target.clone(),
                        event_code: event.kind,
                        reference_event_id: event.id,
                        payload,
                    });
                });
                Ok(())
            })?;
        }
    }
    /// Only queries the existing session list. It never closes or alters server sessions.
    pub async fn sessions(
        &self,
        target: &ObservationTarget,
        page: u32,
        size: u32,
    ) -> Result<Value> {
        let phone = target.phone()?;
        if size == 0 || size > 100 {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "session page size must be 1..=100",
            ));
        }
        let page_number = page.checked_add(1).ok_or_else(|| {
            SimulatorError::new(ErrorCategory::Configuration, "session page overflow")
        })?;
        let original = self
            .json(
                &format!("session/instruction-sessions?terminalId={phone}&pageNumber={page_number}&pageSize={size}"),
                None,
            )
            .await?;
        Ok(
            json!({"source":"xtreamSessionQuery","target":target,"queriedAt":chrono::Utc::now().to_rfc3339(),"original":original}),
        )
    }
}

#[derive(Default)]
struct SseEvent {
    kind: String,
    id: Option<String>,
    data: String,
}
struct SseParser {
    line: Vec<u8>,
    event: SseEvent,
    bytes: usize,
    limit: usize,
    after_cr: bool,
    first_line: bool,
    has_data: bool,
}
impl SseParser {
    fn new(limit: usize) -> Self {
        Self {
            line: Vec::new(),
            event: SseEvent::default(),
            bytes: 0,
            limit,
            after_cr: false,
            first_line: true,
            has_data: false,
        }
    }
    fn feed(&mut self, bytes: &[u8], mut emit: impl FnMut(SseEvent) -> Result<()>) -> Result<()> {
        for &byte in bytes {
            if self.after_cr {
                self.after_cr = false;
                if byte == b'\n' {
                    continue;
                }
            }
            self.bytes += 1;
            if self.bytes > self.limit {
                return Err(failure("reference SSE event exceeds byte limit"));
            }
            if byte == b'\r' || byte == b'\n' {
                self.end_line(&mut emit)?;
                self.after_cr = byte == b'\r';
            } else {
                self.line.push(byte);
            }
        }
        Ok(())
    }
    fn end_line(&mut self, emit: &mut impl FnMut(SseEvent) -> Result<()>) -> Result<()> {
        let bytes = std::mem::take(&mut self.line);
        let mut line = std::str::from_utf8(&bytes)
            .map_err(|_| failure("reference SSE contains invalid UTF-8"))?;
        if self.first_line {
            line = line.trim_start_matches('\u{feff}');
            self.first_line = false;
        }
        if line.is_empty() {
            if self.has_data {
                self.event.data.pop();
                let mut event = std::mem::take(&mut self.event);
                if event.kind.is_empty() {
                    event.kind = "message".into();
                }
                emit(event)?;
            } else {
                self.event = SseEvent::default();
            }
            self.has_data = false;
            self.bytes = 0;
            return Ok(());
        }
        if line.starts_with(':') {
            return Ok(());
        }
        let (key, value) = line.split_once(':').unwrap_or((line, ""));
        let value = value.strip_prefix(' ').unwrap_or(value);
        match key {
            "data" => {
                self.has_data = true;
                self.event.data.push_str(value);
                self.event.data.push('\n');
            }
            "event" => self.event.kind = value.into(),
            "id" if !value.contains('\0') => self.event.id = Some(value.into()),
            _ => {}
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sse_arbitrary_byte_splits_cr_lf_bom_and_multiline() {
        let input = "\u{feff}: 中文\r\nevent: 12\r\nid: a\r\ndata: {\r\ndata: \"状态\":1}\r\n\r\n";
        for size in 1..input.len() {
            let mut parser = SseParser::new(1024);
            let mut events = Vec::new();
            for chunk in input.as_bytes().chunks(size) {
                parser
                    .feed(chunk, |e| {
                        events.push(e);
                        Ok(())
                    })
                    .unwrap();
            }
            assert_eq!(events.len(), 1);
            assert_eq!(events[0].kind, "12");
            assert_eq!(events[0].id.as_deref(), Some("a"));
            assert_eq!(
                serde_json::from_str::<Value>(&events[0].data).unwrap(),
                json!({"状态":1})
            );
        }
        assert!(
            SseParser::new(2)
                .feed(b"data: too large", |_| Ok(()))
                .is_err()
        );
    }
}
