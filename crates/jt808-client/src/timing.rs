use std::time::Duration;

pub const TIMED_MESSAGE_IDS: [u16; 2] = [0x0200, 0x0002];

#[derive(Debug, Clone, Copy)]
pub enum TimingEvent {
    PeriodicTickSkipped(u64),
    Scheduled {
        message_id: u16,
        delay: Duration,
        step_start_to_send: Duration,
    },
    Written {
        message_id: u16,
        send_to_written: Duration,
        socket_write: Duration,
    },
    Matched {
        message_id: u16,
        written_to_match: Duration,
    },
    WriteTimeout {
        message_id: u16,
    },
    ResponseTimeout {
        message_id: u16,
    },
}

/// Optional TCP timing for position reports and heartbeats. Observers must be
/// nonblocking and independent of retained operation events.
pub trait TimingObserver: std::fmt::Debug + Send + Sync {
    fn record(&self, event: TimingEvent);
}
