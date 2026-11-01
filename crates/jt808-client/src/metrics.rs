use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct TrafficCounts {
    pub planned_operations: u64,
    pub sent_frames: u64,
    pub received_frames: u64,
    pub sent_bytes: u64,
    pub received_bytes: u64,
    /// Logical operations whose first write completed; retransmissions do not increment this.
    pub sent_messages: u64,
    /// Completed logical writes, including retransmissions.
    pub sent_attempts: u64,
    pub received_messages: u64,
    pub matched_responses: u64,
    pub successful_operations: u64,
    pub failed_operations: u64,
    pub business_failures: u64,
    pub timed_out_operations: u64,
    pub cancelled_operations: u64,
    pub sent_position_points: u64,
    pub confirmed_position_points: u64,
    pub retries: u64,
    pub skipped: u64,
    pub decode_errors: u64,
    pub unmatched_responses: u64,
    pub duplicate_responses: u64,
    pub late_responses: u64,
    pub raw_buffers: u64,
    pub no_response_operations: u64,
}
impl TrafficCounts {
    pub fn merge(&mut self, other: &Self) {
        macro_rules! sum { ($($field:ident),+ $(,)?) => { $(self.$field = self.$field.saturating_add(other.$field);)+ }; }
        sum!(
            planned_operations,
            sent_frames,
            received_frames,
            sent_bytes,
            received_bytes,
            sent_messages,
            sent_attempts,
            received_messages,
            matched_responses,
            successful_operations,
            failed_operations,
            business_failures,
            timed_out_operations,
            cancelled_operations,
            sent_position_points,
            confirmed_position_points,
            retries,
            skipped,
            decode_errors,
            unmatched_responses,
            duplicate_responses,
            late_responses,
            raw_buffers,
            no_response_operations
        );
    }
}

/// Fixed 65 logarithmic buckets; percentile values are bucket upper bounds, capped at the
/// observed maximum. Storage never grows with the number of completed requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct LatencyHistogram {
    pub sample_count: u64,
    pub min_micros: Option<u64>,
    pub max_micros: Option<u64>,
    pub p50_micros: Option<u64>,
    pub p95_micros: Option<u64>,
    pub p99_micros: Option<u64>,
    pub buckets: Vec<u64>,
}
impl Default for LatencyHistogram {
    fn default() -> Self {
        Self {
            sample_count: 0,
            min_micros: None,
            max_micros: None,
            p50_micros: None,
            p95_micros: None,
            p99_micros: None,
            buckets: vec![0; 65],
        }
    }
}
impl LatencyHistogram {
    pub fn record(&mut self, micros: u64) {
        let bucket = (u64::BITS - micros.leading_zeros()) as usize;
        self.buckets.resize(65, 0);
        self.buckets[bucket] = self.buckets[bucket].saturating_add(1);
        self.sample_count = self.sample_count.saturating_add(1);
        self.min_micros = Some(self.min_micros.map_or(micros, |m| m.min(micros)));
        self.max_micros = Some(self.max_micros.map_or(micros, |m| m.max(micros)));
        self.refresh();
    }
    pub fn merge(&mut self, other: &Self) {
        self.buckets.resize(65, 0);
        for (target, value) in self.buckets.iter_mut().zip(&other.buckets) {
            *target = target.saturating_add(*value);
        }
        self.sample_count = self.sample_count.saturating_add(other.sample_count);
        self.min_micros = match (self.min_micros, other.min_micros) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        self.max_micros = match (self.max_micros, other.max_micros) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (a, b) => a.or(b),
        };
        self.refresh();
    }
    fn percentile(&self, percent: u64) -> Option<u64> {
        if self.sample_count == 0 {
            return None;
        }
        let rank = (u128::from(self.sample_count) * u128::from(percent)).div_ceil(100) as u64;
        let mut cumulative = 0u64;
        for (index, count) in self.buckets.iter().take(65).enumerate() {
            cumulative = cumulative.saturating_add(*count);
            if cumulative >= rank {
                return Some(
                    if index >= 64 {
                        u64::MAX
                    } else {
                        (1u64 << index) - 1
                    }
                    .min(self.max_micros.unwrap_or_default()),
                );
            }
        }
        None
    }
    fn refresh(&mut self) {
        self.p50_micros = self.percentile(50);
        self.p95_micros = self.percentile(95);
        self.p99_micros = self.percentile(99);
    }
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct MessageMetrics {
    pub traffic: TrafficCounts,
    pub response_latency: LatencyHistogram,
}
impl MessageMetrics {
    pub fn merge(&mut self, other: &Self) {
        self.traffic.merge(&other.traffic);
        self.response_latency.merge(&other.response_latency);
    }
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct LifecycleCounts {
    pub connection_attempts: u64,
    pub endpoints_ready: u64,
    pub registrations: u64,
    pub authentications: u64,
    pub online: u64,
    pub reconnects: u64,
}
impl LifecycleCounts {
    pub fn merge(&mut self, other: &Self) {
        self.connection_attempts += other.connection_attempts;
        self.endpoints_ready += other.endpoints_ready;
        self.registrations += other.registrations;
        self.authentications += other.authentications;
        self.online += other.online;
        self.reconnects += other.reconnects;
    }
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct ClientMetrics {
    pub total: MessageMetrics,
    pub by_message_id: BTreeMap<String, MessageMetrics>,
    pub lifecycle: LifecycleCounts,
}
impl ClientMetrics {
    pub fn update(&mut self, message_id: Option<u16>, mut f: impl FnMut(&mut MessageMetrics)) {
        f(&mut self.total);
        f(self
            .by_message_id
            .entry(message_id.map_or_else(|| "raw".into(), |id| format!("0x{id:04X}")))
            .or_default());
    }
    pub fn merge(&mut self, other: &Self) {
        self.total.merge(&other.total);
        self.lifecycle.merge(&other.lifecycle);
        for (id, metrics) in &other.by_message_id {
            self.by_message_id
                .entry(id.clone())
                .or_default()
                .merge(metrics);
        }
    }
}
