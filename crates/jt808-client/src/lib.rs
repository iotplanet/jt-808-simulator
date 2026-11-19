//! Independent TCP/UDP terminals and request/response lifecycles.

mod metrics;
mod requests;
mod state;
mod terminal;
mod timing;
mod transport;

pub use metrics::{
    ClientMetrics, LatencyHistogram, LifecycleCounts, MessageMetrics, TrafficCounts,
};
pub use state::TerminalData;
pub use terminal::{
    ClientLimits, OperationObserver, OperationOrigin, RawRequestIdentity, ReceivedResponse,
    ReconnectAuthentication, ReconnectLimit, RequestOutcome, ResponseClassification, SentRequest,
    StructuredOperation, Terminal, TerminalConfig, TerminalControl, TerminalEvent, TerminalMode,
    TerminalSnapshot, TerminalState,
};
pub use timing::{TIMED_MESSAGE_IDS, TimingEvent, TimingObserver};
pub use transport::{
    Endpoint, EndpointSender, EndpointStatus, IoCounters, SendReceipt, TransportConfig,
    TransportEvent, TransportProtocol,
};
