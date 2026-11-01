use jt808_protocol::{
    DecodeOptions, DecodedFrame, ErrorCategory, FrameDecoder, PreparedSend, Result, SendMode,
    SimulatorError, decode_datagram,
};
use std::{
    net::SocketAddr,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpStream, UdpSocket},
    sync::{mpsc, oneshot, watch},
    task::JoinHandle,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportProtocol {
    Tcp,
    Udp,
}

#[derive(Debug, Clone)]
pub struct TransportConfig {
    pub protocol: TransportProtocol,
    pub remote: SocketAddr,
    pub connect_timeout: Duration,
    pub write_timeout: Duration,
    pub decode: DecodeOptions,
    pub send_queue_capacity: usize,
    pub event_queue_capacity: usize,
    pub max_datagram_bytes: usize,
}
impl TransportConfig {
    pub fn new(protocol: TransportProtocol, remote: SocketAddr) -> Self {
        Self {
            protocol,
            remote,
            connect_timeout: Duration::from_secs(5),
            write_timeout: Duration::from_secs(5),
            decode: DecodeOptions::default(),
            send_queue_capacity: 32,
            event_queue_capacity: 256,
            max_datagram_bytes: 65_507,
        }
    }
    pub(crate) fn validate(&self) -> Result<()> {
        FrameDecoder::new(self.decode)?;
        if self.connect_timeout.is_zero()
            || self.write_timeout.is_zero()
            || self.send_queue_capacity == 0
            || self.event_queue_capacity == 0
            || !(1..=65_535).contains(&self.max_datagram_bytes)
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "timeouts/queue capacities must be positive; UDP receive limit must be 1..65535",
            )
            .at("transport"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EndpointStatus {
    /// For UDP this confirms only a local socket, not remote protocol reachability.
    Ready {
        protocol: TransportProtocol,
        local: SocketAddr,
        remote: SocketAddr,
    },
    Closed {
        error: Option<SimulatorError>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportEvent {
    Frame(Box<DecodedFrame>),
    Diagnostic(SimulatorError),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendReceipt {
    pub mode: SendMode,
    pub buffers_written: usize,
    pub bytes_written: usize,
    pub started_at: Instant,
    pub finished_at: Instant,
}
#[derive(Debug, Clone, Default)]
pub struct IoCounters {
    sent: Arc<AtomicU64>,
    received: Arc<AtomicU64>,
    sent_frames: Arc<AtomicU64>,
    received_frames: Arc<AtomicU64>,
    decode_errors: Arc<AtomicU64>,
}
impl IoCounters {
    pub fn sent_bytes(&self) -> u64 {
        self.sent.load(Ordering::Relaxed)
    }
    pub fn received_bytes(&self) -> u64 {
        self.received.load(Ordering::Relaxed)
    }
    pub fn sent_frames(&self) -> u64 {
        self.sent_frames.load(Ordering::Relaxed)
    }
    pub fn received_frames(&self) -> u64 {
        self.received_frames.load(Ordering::Relaxed)
    }
    pub fn decode_errors(&self) -> u64 {
        self.decode_errors.load(Ordering::Relaxed)
    }
    fn decoded(&self, frame: &Result<DecodedFrame>) {
        if frame.is_ok() {
            self.received_frames.fetch_add(1, Ordering::Relaxed);
        } else {
            self.decode_errors.fetch_add(1, Ordering::Relaxed);
        }
    }
}

struct WriteCommand {
    data: PreparedSend,
    reply: oneshot::Sender<Result<SendReceipt>>,
}

#[derive(Clone)]
pub struct EndpointSender {
    commands: mpsc::Sender<WriteCommand>,
    cancelled: watch::Receiver<bool>,
}
impl EndpointSender {
    pub async fn send(&self, data: PreparedSend) -> Result<SendReceipt> {
        let (reply, received) = oneshot::channel();
        let mut cancelled = self.cancelled.clone();
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|value| *value) => return Err(closed()),
            result = self.commands.send(WriteCommand { data, reply }) => {
                result.map_err(|_| closed())?;
            }
        };
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|value| *value) => Err(closed()),
            result = received => result.map_err(|_| closed())?,
        }
    }
}

/// Owns the endpoint lifetime. Dropping it aborts I/O even if sender clones remain.
pub struct Endpoint {
    sender: EndpointSender,
    stop: watch::Sender<bool>,
    status: watch::Receiver<EndpointStatus>,
    status_tx: watch::Sender<EndpointStatus>,
    worker: Option<JoinHandle<()>>,
    counters: IoCounters,
}
impl Endpoint {
    pub async fn connect(
        config: TransportConfig,
    ) -> Result<(Self, mpsc::Receiver<TransportEvent>)> {
        config.validate()?;
        let socket =
            match tokio::time::timeout(config.connect_timeout, Socket::connect(&config)).await {
                Ok(result) => result?,
                Err(_) => {
                    return Err(SimulatorError::new(
                        ErrorCategory::Timeout,
                        "transport connect timed out",
                    )
                    .at("server"));
                }
            };
        let initial = EndpointStatus::Ready {
            protocol: config.protocol,
            local: socket.local_addr().map_err(network)?,
            remote: config.remote,
        };
        let (status_tx, status) = watch::channel(initial);
        let (stop, cancelled) = watch::channel(false);
        let (commands, receiver) = mpsc::channel(config.send_queue_capacity);
        let (events, events_rx) = mpsc::channel(config.event_queue_capacity);
        let worker_stop = stop.clone();
        let mut worker_cancel = cancelled.clone();
        let worker_status = status_tx.clone();
        let counters = IoCounters::default();
        let io = counters.clone();
        let worker = tokio::spawn(async move {
            let result = match socket {
                Socket::Tcp(stream) => {
                    let (reader, writer) = stream.into_split();
                    tokio::select! {
                        biased;
                        _ = worker_cancel.wait_for(|value| *value) => Ok(()),
                        result = read_tcp(reader,config.decode,events,io.clone()) => result,
                        result = write_tcp(writer,receiver,config.write_timeout,io.clone()) => result,
                    }
                }
                Socket::Udp(socket) => {
                    tokio::select! {
                        biased;
                        _ = worker_cancel.wait_for(|value| *value) => Ok(()),
                        result = read_udp(socket.clone(),&config,events,io.clone()) => result,
                        result = write_udp(socket,receiver,config.write_timeout,io.clone()) => result,
                    }
                }
            };
            worker_status.send_replace(EndpointStatus::Closed {
                error: result.err(),
            });
            worker_stop.send_replace(true);
        });
        Ok((
            Self {
                sender: EndpointSender {
                    commands,
                    cancelled,
                },
                stop,
                status,
                status_tx,
                worker: Some(worker),
                counters,
            },
            events_rx,
        ))
    }
    pub fn sender(&self) -> EndpointSender {
        self.sender.clone()
    }
    pub fn counters(&self) -> IoCounters {
        self.counters.clone()
    }
    pub fn status(&self) -> watch::Receiver<EndpointStatus> {
        self.status.clone()
    }
    pub async fn send(&self, data: PreparedSend) -> Result<SendReceipt> {
        self.sender.send(data).await
    }
    pub async fn close(&mut self) -> Result<()> {
        self.stop.send_replace(true);
        if let Some(worker) = self.worker.take() {
            worker
                .await
                .map_err(|e| SimulatorError::new(ErrorCategory::Network, e.to_string()))?;
        }
        Ok(())
    }
}
impl Drop for Endpoint {
    fn drop(&mut self) {
        self.stop.send_replace(true);
        if matches!(*self.status.borrow(), EndpointStatus::Ready { .. }) {
            self.status_tx
                .send_replace(EndpointStatus::Closed { error: None });
        }
        if let Some(worker) = self.worker.take() {
            worker.abort();
        }
    }
}

enum Socket {
    Tcp(TcpStream),
    Udp(Arc<UdpSocket>),
}
impl Socket {
    async fn connect(config: &TransportConfig) -> Result<Self> {
        match config.protocol {
            TransportProtocol::Tcp => {
                let stream = TcpStream::connect(config.remote).await.map_err(network)?;
                stream.set_nodelay(true).map_err(network)?;
                Ok(Self::Tcp(stream))
            }
            TransportProtocol::Udp => {
                let local = if config.remote.is_ipv4() {
                    "0.0.0.0:0"
                } else {
                    "[::]:0"
                };
                let socket = UdpSocket::bind(local).await.map_err(network)?;
                socket.connect(config.remote).await.map_err(network)?;
                Ok(Self::Udp(Arc::new(socket)))
            }
        }
    }
    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        match self {
            Self::Tcp(s) => s.local_addr(),
            Self::Udp(s) => s.local_addr(),
        }
    }
}

async fn emit(events: &mpsc::Sender<TransportEvent>, frame: Result<DecodedFrame>) -> Result<()> {
    let event = match frame {
        Ok(frame) => TransportEvent::Frame(Box::new(frame)),
        Err(error) => TransportEvent::Diagnostic(error),
    };
    events.send(event).await.map_err(|_| closed())
}
async fn read_tcp<R: AsyncRead + Unpin>(
    mut reader: R,
    options: DecodeOptions,
    events: mpsc::Sender<TransportEvent>,
    counters: IoCounters,
) -> Result<()> {
    let mut decoder = FrameDecoder::new(options)?;
    let mut buffer = [0; 16 * 1024];
    loop {
        let size = reader.read(&mut buffer).await.map_err(network)?;
        counters.received.fetch_add(size as u64, Ordering::Relaxed);
        if size == 0 {
            if let Some(error) = decoder.finish() {
                counters.decode_errors.fetch_add(1, Ordering::Relaxed);
                emit(&events, Err(error)).await?;
            }
            return Err(SimulatorError::new(
                ErrorCategory::Network,
                "TCP peer closed the connection",
            ));
        }
        for frame in decoder.push(&buffer[..size]) {
            counters.decoded(&frame);
            emit(&events, frame).await?;
        }
    }
}
async fn read_udp(
    socket: Arc<UdpSocket>,
    config: &TransportConfig,
    events: mpsc::Sender<TransportEvent>,
    counters: IoCounters,
) -> Result<()> {
    let mut buffer = vec![0; 65_535];
    loop {
        let size = socket.recv(&mut buffer).await.map_err(network)?;
        counters.received.fetch_add(size as u64, Ordering::Relaxed);
        if size > config.max_datagram_bytes {
            counters.decode_errors.fetch_add(1, Ordering::Relaxed);
            emit(
                &events,
                Err(SimulatorError::new(
                    ErrorCategory::Capacity,
                    "UDP datagram exceeds configured limit",
                )
                .at("datagram")
                .with_raw(&buffer[..size])),
            )
            .await?;
            continue;
        }
        match decode_datagram(&buffer[..size], config.decode) {
            Ok(frames) => {
                for frame in frames {
                    counters.decoded(&frame);
                    emit(&events, frame).await?;
                }
            }
            Err(error) => {
                counters.decode_errors.fetch_add(1, Ordering::Relaxed);
                emit(&events, Err(error)).await?;
            }
        }
    }
}

async fn write_tcp<W: AsyncWrite + Unpin>(
    mut writer: W,
    mut commands: mpsc::Receiver<WriteCommand>,
    timeout: Duration,
    counters: IoCounters,
) -> Result<()> {
    while let Some(command) = commands.recv().await {
        if command.reply.is_closed() {
            continue;
        }
        let started_at = Instant::now();
        let result = tokio::time::timeout(timeout, async {
            for frame in command.data.frames() {
                let mut remaining = frame.as_bytes();
                while !remaining.is_empty() {
                    let size = writer.write(remaining).await.map_err(network)?;
                    if size == 0 {
                        return Err(SimulatorError::new(
                            ErrorCategory::Network,
                            "TCP write returned zero bytes",
                        ));
                    }
                    counters.sent.fetch_add(size as u64, Ordering::Relaxed);
                    remaining = &remaining[size..];
                }
                if command.data.mode() == SendMode::Structured {
                    counters.sent_frames.fetch_add(1, Ordering::Relaxed);
                }
            }
            Ok(receipt(&command.data, started_at))
        })
        .await
        .unwrap_or_else(|_| Err(write_timeout()));
        let error = result.as_ref().err().cloned();
        let _ = command.reply.send(result);
        if let Some(error) = error {
            return Err(error);
        }
    }
    Ok(())
}
async fn write_udp(
    socket: Arc<UdpSocket>,
    mut commands: mpsc::Receiver<WriteCommand>,
    timeout: Duration,
    counters: IoCounters,
) -> Result<()> {
    while let Some(command) = commands.recv().await {
        if command.reply.is_closed() {
            continue;
        }
        let started_at = Instant::now();
        let result = tokio::time::timeout(timeout, async {
            for frame in command.data.frames() {
                let len = socket.send(frame.as_bytes()).await.map_err(network)?;
                counters.sent.fetch_add(len as u64, Ordering::Relaxed);
                if len != frame.as_bytes().len() {
                    return Err(SimulatorError::new(
                        ErrorCategory::Network,
                        "partial UDP send",
                    ));
                }
                if command.data.mode() == SendMode::Structured {
                    counters.sent_frames.fetch_add(1, Ordering::Relaxed);
                }
            }
            Ok(receipt(&command.data, started_at))
        })
        .await
        .unwrap_or_else(|_| Err(write_timeout()));
        let error = result.as_ref().err().cloned();
        let _ = command.reply.send(result);
        if let Some(error) = error {
            return Err(error);
        }
    }
    Ok(())
}
fn receipt(data: &PreparedSend, started_at: Instant) -> SendReceipt {
    SendReceipt {
        mode: data.mode(),
        buffers_written: data.frames().len(),
        bytes_written: data.frames().iter().map(|f| f.as_bytes().len()).sum(),
        started_at,
        finished_at: Instant::now(),
    }
}
fn network(error: std::io::Error) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Network, error.to_string())
}
fn closed() -> SimulatorError {
    SimulatorError::new(ErrorCategory::Cancelled, "endpoint is closed")
}
fn write_timeout() -> SimulatorError {
    SimulatorError::new(ErrorCategory::Timeout, "transport write timed out")
}

#[cfg(test)]
mod tests {
    use super::*;
    use jt808_protocol::{FrameHeader, HexBytes, PhoneNumber, ProtocolVersion, encode_frame};

    fn frame(serial: u16) -> Vec<u8> {
        encode_frame(
            &FrameHeader::new(
                ProtocolVersion::V2013,
                0x0002,
                PhoneNumber::new("1").unwrap(),
                serial,
            ),
            &[],
        )
        .unwrap()
    }

    #[tokio::test]
    async fn memory_stream_handles_partial_consecutive_frames_and_eof() {
        let (mut peer, reader) = tokio::io::duplex(1024);
        let (events, mut receiver) = mpsc::channel(4);
        let counters = IoCounters::default();
        let worker = tokio::spawn(read_tcp(
            reader,
            Default::default(),
            events,
            counters.clone(),
        ));
        let first = frame(1);
        peer.write_all(&first[..5]).await.unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(10), receiver.recv())
                .await
                .is_err()
        );
        let mut remaining = first[5..].to_vec();
        remaining.extend(frame(2));
        peer.write_all(&remaining).await.unwrap();
        for serial in [1, 2] {
            let TransportEvent::Frame(decoded) = receiver.recv().await.unwrap() else {
                panic!()
            };
            assert_eq!(decoded.header.header.serial_number, serial);
        }
        peer.write_all(&[0x7e, 0x01]).await.unwrap();
        drop(peer);
        let TransportEvent::Diagnostic(error) = receiver.recv().await.unwrap() else {
            panic!()
        };
        assert_eq!(error.category, ErrorCategory::IncompleteFrame);
        assert_eq!(
            worker.await.unwrap().unwrap_err().category,
            ErrorCategory::Network
        );
        assert_eq!(
            counters.received_bytes(),
            (first.len() + frame(2).len() + 2) as u64
        );
    }

    #[tokio::test]
    async fn memory_stream_serial_writer_preserves_raw_buffers() {
        let (writer, mut peer) = tokio::io::duplex(32);
        let (commands, receiver) = mpsc::channel(4);
        let worker = tokio::spawn(write_tcp(
            writer,
            receiver,
            Duration::from_secs(1),
            IoCounters::default(),
        ));
        let raw: HexBytes = "7E017D037E00".parse().unwrap();
        let requests = [
            PreparedSend::raw(raw.clone()),
            PreparedSend::raw(frame(2).into()),
        ];
        let expected: Vec<_> = requests
            .iter()
            .flat_map(|r| r.frames())
            .flat_map(|f| f.as_bytes())
            .copied()
            .collect();
        let mut replies = Vec::new();
        for request in requests {
            let (reply, rx) = oneshot::channel();
            replies.push(rx);
            commands
                .send(WriteCommand {
                    data: request,
                    reply,
                })
                .await
                .unwrap();
        }
        drop(commands);
        let mut actual = vec![0; expected.len()];
        peer.read_exact(&mut actual).await.unwrap();
        assert_eq!(actual, expected);
        for reply in replies {
            assert_eq!(reply.await.unwrap().unwrap().mode, SendMode::Raw);
        }
        worker.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn memory_stream_applies_write_deadline_and_receive_limit() {
        let (writer, _peer) = tokio::io::duplex(1);
        let (commands, receiver) = mpsc::channel(1);
        let counters = IoCounters::default();
        let worker = tokio::spawn(write_tcp(
            writer,
            receiver,
            Duration::from_millis(10),
            counters.clone(),
        ));
        let (reply, received) = oneshot::channel();
        commands
            .send(WriteCommand {
                data: PreparedSend::raw(frame(1).into()),
                reply,
            })
            .await
            .unwrap();
        assert_eq!(
            received.await.unwrap().unwrap_err().category,
            ErrorCategory::Timeout
        );
        assert_eq!(
            worker.await.unwrap().unwrap_err().category,
            ErrorCategory::Timeout
        );
        assert_eq!(counters.sent_bytes(), 1);

        let (mut peer, reader) = tokio::io::duplex(128);
        let (events, mut receiver) = mpsc::channel(4);
        let worker = tokio::spawn(read_tcp(
            reader,
            DecodeOptions {
                max_wire_bytes: 32,
                ..Default::default()
            },
            events,
            IoCounters::default(),
        ));
        let mut oversized = vec![0; 40];
        oversized[0] = 0x7e;
        oversized[39] = 0x7e;
        peer.write_all(&oversized).await.unwrap();
        peer.write_all(&frame(2)).await.unwrap();
        let TransportEvent::Diagnostic(error) = receiver.recv().await.unwrap() else {
            panic!()
        };
        assert_eq!(error.category, ErrorCategory::Capacity);
        assert!(matches!(
            receiver.recv().await.unwrap(),
            TransportEvent::Frame(_)
        ));
        worker.abort();
    }

    #[test]
    fn configuration_is_validated_before_network_access() {
        let mut config =
            TransportConfig::new(TransportProtocol::Tcp, "127.0.0.1:1".parse().unwrap());
        assert!(config.validate().is_ok());
        config.event_queue_capacity = 0;
        assert_eq!(
            config.validate().unwrap_err().category,
            ErrorCategory::Configuration
        );
    }
}
