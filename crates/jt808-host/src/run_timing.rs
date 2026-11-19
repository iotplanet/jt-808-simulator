use jt808_client::{TIMED_MESSAGE_IDS, TimingEvent, TimingObserver};
use serde::Serialize;
use std::{
    io::{self, Write},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::Duration,
};
use tokio::time::{self, Instant, MissedTickBehavior};

const BUCKET_UPPER_MICROS: [u64; 19] = [
    50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000,
    1_000_000, 2_000_000, 5_000_000, 10_000_000, 30_000_000, 60_000_000,
];

#[derive(Debug, Default)]
struct Histogram([AtomicU64; BUCKET_UPPER_MICROS.len() + 1]);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Percentiles {
    samples: u64,
    above_max_bucket: u64,
    p50_upper_micros: Option<u64>,
    p95_upper_micros: Option<u64>,
    p99_upper_micros: Option<u64>,
}

impl Histogram {
    fn record(&self, elapsed: Duration) {
        let micros = elapsed.as_nanos().div_ceil(1_000);
        let bucket = BUCKET_UPPER_MICROS.partition_point(|&upper| u128::from(upper) < micros);
        self.0[bucket].fetch_add(1, Relaxed);
    }

    fn take(&self) -> Percentiles {
        let counts = self.0.each_ref().map(|count| count.swap(0, Relaxed));
        let samples = counts.iter().sum::<u64>();
        let percentile = |percent: u128| {
            if samples == 0 {
                return None;
            }
            let target = (u128::from(samples) * percent).div_ceil(100);
            let mut cumulative = 0;
            for (&count, &upper) in counts.iter().zip(&BUCKET_UPPER_MICROS) {
                cumulative += u128::from(count);
                if cumulative >= target {
                    return Some(upper);
                }
            }
            None
        };
        Percentiles {
            samples,
            above_max_bucket: counts[BUCKET_UPPER_MICROS.len()],
            p50_upper_micros: percentile(50),
            p95_upper_micros: percentile(95),
            p99_upper_micros: percentile(99),
        }
    }
}

#[derive(Debug, Default)]
struct MessageTiming {
    planned_to_step_start: Histogram,
    step_start_to_send: Histogram,
    send_to_written: Histogram,
    socket_write: Histogram,
    written_to_match: Histogram,
    write_timeouts: AtomicU64,
    response_timeouts: AtomicU64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MessageSample {
    planned_to_step_start: Percentiles,
    step_start_to_send: Percentiles,
    send_to_written: Percentiles,
    socket_write: Percentiles,
    written_to_match: Percentiles,
    write_timeouts: u64,
    response_timeouts: u64,
}

impl MessageTiming {
    fn take(&self) -> MessageSample {
        MessageSample {
            planned_to_step_start: self.planned_to_step_start.take(),
            step_start_to_send: self.step_start_to_send.take(),
            send_to_written: self.send_to_written.take(),
            socket_write: self.socket_write.take(),
            written_to_match: self.written_to_match.take(),
            write_timeouts: self.write_timeouts.swap(0, Relaxed),
            response_timeouts: self.response_timeouts.swap(0, Relaxed),
        }
    }
}

#[derive(Debug)]
pub(crate) struct RunTiming {
    started: Instant,
    messages: [MessageTiming; TIMED_MESSAGE_IDS.len()],
    skipped_periodic_ticks: AtomicU64,
}

impl RunTiming {
    pub(crate) fn new() -> Self {
        Self {
            started: Instant::now(),
            messages: Default::default(),
            skipped_periodic_ticks: Default::default(),
        }
    }

    fn message(&self, message_id: u16) -> Option<&MessageTiming> {
        TIMED_MESSAGE_IDS
            .iter()
            .position(|&id| id == message_id)
            .map(|index| &self.messages[index])
    }

    pub(crate) async fn report(
        self: Arc<Self>,
        run_id: String,
        finished: impl Future<Output = ()>,
    ) {
        let period = Duration::from_secs(1);
        let mut tick = time::interval_at(self.started + period, period);
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut previous = self.started;
        tokio::pin!(finished);
        loop {
            let final_sample = tokio::select! {
                biased;
                () = &mut finished => true,
                _ = tick.tick() => false,
            };
            let now = Instant::now();
            let line = serde_json::json!({
                "kind": "jt808-run-timing",
                "runId": run_id,
                "at": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                "elapsedMillis": now.duration_since(self.started).as_millis(),
                "windowMillis": now.duration_since(previous).as_millis(),
                "final": final_sample,
                "skippedPeriodicTicks": self.skipped_periodic_ticks.swap(0, Relaxed),
                "messages": {
                    "0x0200": self.messages[0].take(),
                    "0x0002": self.messages[1].take(),
                },
            });
            previous = now;
            // Slow or closed stderr must not hold up a Tokio worker or run finalization.
            let written =
                tokio::task::spawn_blocking(move || writeln!(io::stderr().lock(), "{line}")).await;
            if final_sample || !matches!(written, Ok(Ok(()))) {
                break;
            }
        }
    }
}

impl TimingObserver for RunTiming {
    fn record(&self, event: TimingEvent) {
        match event {
            TimingEvent::PeriodicTickSkipped(count) => {
                self.skipped_periodic_ticks.fetch_add(count, Relaxed);
            }
            TimingEvent::Scheduled {
                message_id,
                delay,
                step_start_to_send,
            } => {
                if let Some(timing) = self.message(message_id) {
                    timing.planned_to_step_start.record(delay);
                    timing.step_start_to_send.record(step_start_to_send);
                }
            }
            TimingEvent::Written {
                message_id,
                send_to_written,
                socket_write,
            } => {
                if let Some(timing) = self.message(message_id) {
                    timing.send_to_written.record(send_to_written);
                    timing.socket_write.record(socket_write);
                }
            }
            TimingEvent::Matched {
                message_id,
                written_to_match,
            } => {
                if let Some(timing) = self.message(message_id) {
                    timing.written_to_match.record(written_to_match);
                }
            }
            TimingEvent::WriteTimeout { message_id } => {
                if let Some(timing) = self.message(message_id) {
                    timing.write_timeouts.fetch_add(1, Relaxed);
                }
            }
            TimingEvent::ResponseTimeout { message_id } => {
                if let Some(timing) = self.message(message_id) {
                    timing.response_timeouts.fetch_add(1, Relaxed);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn histogram_reports_bucket_upper_bounds_and_drains_each_window() {
        let histogram = Histogram::default();
        for _ in 0..95 {
            histogram.record(Duration::from_nanos(50_001));
        }
        for _ in 0..3 {
            histogram.record(Duration::from_millis(150));
        }
        for _ in 0..2 {
            histogram.record(Duration::from_secs(61));
        }
        let window = histogram.take();
        assert_eq!(window.samples, 100);
        assert_eq!(window.above_max_bucket, 2);
        assert_eq!(window.p50_upper_micros, Some(100));
        assert_eq!(window.p95_upper_micros, Some(100));
        assert_eq!(window.p99_upper_micros, None);
        let empty = histogram.take();
        assert_eq!(empty.samples, 0);
        assert_eq!(empty.p50_upper_micros, None);
    }
}
