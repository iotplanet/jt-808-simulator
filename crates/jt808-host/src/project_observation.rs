//! The recent window is an in-memory cache, separate from durable retention.
use crate::{HostLimits, RetentionPolicy, TimelineEntry};
use serde::{Deserialize, Serialize};
use std::{collections::VecDeque, time::Duration};
use tokio::time::Instant;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectObservationStatus {
    pub retained_events: usize,
    pub retained_bytes: u64,
    pub capacity_events: usize,
    pub capacity_bytes: u64,
    pub max_age_seconds: u64,
    pub evicted_events: u64,
    pub expired_events: u64,
    pub oversized_events: u64,
    pub queue_dropped_events: u64,
    pub oldest_at: Option<String>,
    pub newest_at: Option<String>,
}

pub(super) struct Recent {
    pub events: VecDeque<TimelineEntry>,
    accounting: VecDeque<(Instant, u64)>,
    status: ProjectObservationStatus,
    max_age: Duration,
    pub sent: Option<String>,
    pub received: Option<String>,
}
impl Recent {
    pub fn new(host: &HostLimits, retention: &RetentionPolicy) -> Self {
        let max_age = host
            .event_max_age
            .min(Duration::from_secs(u64::from(retention.recent_seconds)));
        Self {
            events: VecDeque::new(),
            accounting: VecDeque::new(),
            status: ProjectObservationStatus {
                capacity_events: host.event_retention,
                capacity_bytes: host.event_bytes.min(retention.recent_bytes),
                max_age_seconds: max_age.as_secs(),
                ..Default::default()
            },
            max_age,
            sent: None,
            received: None,
        }
    }
    pub fn push(&mut self, event: TimelineEntry) {
        if event.direction == "send" {
            self.sent = Some(event.timestamp.clone());
        }
        if event.direction == "receive" {
            self.received = Some(event.timestamp.clone());
        }
        self.prune();
        // Count the wire representation without allocating a second body buffer.
        let mut counter = ByteCounter(0);
        if serde_json::to_writer(&mut counter, &event).is_err()
            || counter.0 > self.status.capacity_bytes
        {
            self.status.oversized_events = self.status.oversized_events.saturating_add(1);
            return;
        }
        while self.events.len() >= self.status.capacity_events
            || self.status.retained_bytes.saturating_add(counter.0) > self.status.capacity_bytes
        {
            self.evict(false);
        }
        self.status.retained_bytes += counter.0;
        self.accounting.push_back((Instant::now(), counter.0));
        self.events.push_back(event);
    }
    pub fn prune(&mut self) {
        let now = Instant::now();
        while self
            .accounting
            .front()
            .is_some_and(|(at, _)| now.duration_since(*at) >= self.max_age)
        {
            self.evict(true);
        }
    }
    fn evict(&mut self, expired: bool) {
        self.events.pop_front();
        if let Some((_, bytes)) = self.accounting.pop_front() {
            self.status.retained_bytes = self.status.retained_bytes.saturating_sub(bytes);
            self.status.evicted_events = self.status.evicted_events.saturating_add(1);
            if expired {
                self.status.expired_events = self.status.expired_events.saturating_add(1);
            }
        }
    }
    pub fn status(&mut self, queue_dropped_events: u64) -> ProjectObservationStatus {
        self.prune();
        self.status.retained_events = self.events.len();
        self.status.queue_dropped_events = queue_dropped_events;
        self.status.oldest_at = self.events.front().map(|e| e.timestamp.clone());
        self.status.newest_at = self.events.back().map(|e| e.timestamp.clone());
        self.status.clone()
    }
}
struct ByteCounter(u64);
impl std::io::Write for ByteCounter {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0 = self.0.saturating_add(bytes.len() as u64);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn event(id: usize, size: usize) -> TimelineEntry {
        TimelineEntry {
            id: id.to_string(),
            task_id: "run".into(),
            source: "terminal".into(),
            terminal_id: None,
            message_id: None,
            direction: "send".into(),
            status: "sent".into(),
            timestamp: id.to_string(),
            request_id: None,
            detail: json!("x".repeat(size)),
        }
    }
    #[tokio::test(start_paused = true)]
    async fn cache_bounds_count_bytes_and_idle_age_without_resetting_counters() {
        let host = HostLimits {
            event_retention: 3,
            event_bytes: 1200,
            event_max_age: Duration::from_secs(5),
            ..Default::default()
        };
        let mut recent = Recent::new(&host, &RetentionPolicy::default());
        for id in 0..100 {
            recent.push(event(id, 200));
        }
        let status = recent.status(7);
        assert!(status.retained_bytes <= 1200);
        assert!(status.retained_events <= 3);
        assert_eq!(status.retained_events as u64 + status.evicted_events, 100);
        recent.push(event(101, 5000));
        assert_eq!(recent.status(7).oversized_events, 1);
        tokio::time::advance(Duration::from_secs(6)).await;
        let status = recent.status(7);
        assert_eq!(status.retained_events, 0);
        assert_eq!(status.retained_bytes, 0);
        assert_eq!(status.evicted_events, 100);
        assert_eq!(status.queue_dropped_events, 7);
        assert_eq!(recent.sent.as_deref(), Some("101"));
    }
}
