use jt808_protocol::{ErrorCategory, MessageBody, Result, SimulatorError};
use std::{
    collections::{HashMap, VecDeque},
    time::Instant,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Completion {
    Completed,
    TimedOut,
    Cancelled,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Unmatched {
    Duplicate,
    Late,
    Unknown,
}
pub(crate) struct Pending<T> {
    pub id: String,
    pub message_id: u16,
    pub serial: u16,
    pub generation: u64,
    pub started: Instant,
    pub deadline: Instant,
    pub value: T,
}
struct Finished {
    serial: u16,
    message_id: u16,
    generation: u64,
    completion: Completion,
}
pub(crate) struct Requests<T> {
    next_serial: u16,
    max_inflight: usize,
    history_limit: usize,
    pending: HashMap<u16, Pending<T>>,
    finished: VecDeque<Finished>,
}
impl<T> Requests<T> {
    pub fn new(max_inflight: usize, history_limit: usize) -> Result<Self> {
        if !(1..=65_536).contains(&max_inflight) || history_limit == 0 {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "maxInflightRequests must be 1..65536 and response history must be positive",
            )
            .at("limits"));
        }
        Ok(Self {
            next_serial: 0,
            max_inflight,
            history_limit,
            pending: HashMap::new(),
            finished: VecDeque::new(),
        })
    }
    pub fn len(&self) -> usize {
        self.pending.len()
    }
    pub fn next_deadline(&self) -> Option<Instant> {
        self.pending.values().map(|pending| pending.deadline).min()
    }
    pub fn mark_sent(
        &mut self,
        serial: u16,
        started: Instant,
        timeout: std::time::Duration,
    ) -> Option<&mut T> {
        if let Some(pending) = self.pending.get_mut(&serial) {
            pending.started = started;
            pending.deadline = started.checked_add(timeout).unwrap_or(pending.deadline);
            return Some(&mut pending.value);
        }
        None
    }
    pub fn serial(&mut self) -> Result<u16> {
        if self.len() >= self.max_inflight {
            return Err(capacity());
        }
        self.untracked_serial()
    }
    pub fn untracked_serial(&mut self) -> Result<u16> {
        for _ in 0..=u16::MAX {
            let serial = self.next_serial;
            self.next_serial = serial.wrapping_add(1);
            if !self.pending.contains_key(&serial) {
                return Ok(serial);
            }
        }
        Err(capacity())
    }
    pub fn insert(&mut self, pending: Pending<T>) -> Result<()> {
        if self.len() >= self.max_inflight || self.pending.contains_key(&pending.serial) {
            return Err(capacity());
        }
        // 0107 has no original query serial. At most one property query can be pending.
        if pending.message_id == 0x8107 && self.pending.values().any(|p| p.message_id == 0x8107) {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "only one property query can await a serial-less response",
            )
            .at("request"));
        }
        self.pending.insert(pending.serial, pending);
        Ok(())
    }
    pub fn matched_serial(&self, generation: u64, body: &MessageBody) -> Option<u16> {
        self.pending
            .values()
            .find(|p| p.generation == generation && references(body, p.message_id, p.serial))
            .map(|p| p.serial)
    }
    pub fn take(&mut self, serial: u16, completion: Completion) -> Option<Pending<T>> {
        let pending = self.pending.remove(&serial)?;
        self.finished.push_back(Finished {
            serial,
            message_id: pending.message_id,
            generation: pending.generation,
            completion,
        });
        while self.finished.len() > self.history_limit {
            self.finished.pop_front();
        }
        Some(pending)
    }
    pub fn unmatched(&self, generation: u64, body: &MessageBody) -> Unmatched {
        match self
            .finished
            .iter()
            .rev()
            .find(|p| references(body, p.message_id, p.serial))
        {
            Some(p) if p.generation == generation && p.completion == Completion::Completed => {
                Unmatched::Duplicate
            }
            Some(_) => Unmatched::Late,
            None => Unmatched::Unknown,
        }
    }
    pub fn expire(&mut self, now: Instant) -> Vec<Pending<T>> {
        let serials: Vec<_> = self
            .pending
            .values()
            .filter(|p| p.deadline <= now)
            .map(|p| p.serial)
            .collect();
        serials
            .into_iter()
            .filter_map(|serial| self.take(serial, Completion::TimedOut))
            .collect()
    }
    pub fn cancel(&mut self) -> Vec<Pending<T>> {
        let serials: Vec<_> = self.pending.keys().copied().collect();
        serials
            .into_iter()
            .filter_map(|serial| self.take(serial, Completion::Cancelled))
            .collect()
    }
}

pub(crate) fn expects_response(body: &MessageBody) -> bool {
    !matches!(
        body,
        MessageBody::TerminalAck(_)
            | MessageBody::PlatformAck(_)
            | MessageBody::RegistrationAck(_)
            | MessageBody::PositionReply(_)
            | MessageBody::ParameterReply(_)
            | MessageBody::PropertiesReply(_)
    )
}
pub(crate) fn is_response(body: &MessageBody) -> bool {
    matches!(
        body,
        MessageBody::PlatformAck(_)
            | MessageBody::TerminalAck(_)
            | MessageBody::RegistrationAck(_)
            | MessageBody::PositionReply(_)
            | MessageBody::ParameterReply(_)
            | MessageBody::PropertiesReply(_)
    )
}
fn references(body: &MessageBody, id: u16, serial: u16) -> bool {
    match body {
        MessageBody::PlatformAck(ack) => {
            ack.reply_message_id == id && ack.reply_serial_number == serial
        }
        MessageBody::RegistrationAck(ack) => id == 0x0100 && ack.reply_serial_number == serial,
        MessageBody::PositionReply(reply) => id == 0x8201 && reply.reply_serial_number == serial,
        MessageBody::ParameterReply(reply) => {
            matches!(id, 0x8104 | 0x8106) && reply.reply_serial_number == serial
        }
        MessageBody::PropertiesReply(_) => id == 0x8107,
        _ => false,
    }
}
fn capacity() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Capacity,
        "no available request slot or serial number",
    )
    .at("request")
}

#[cfg(test)]
mod tests {
    use super::*;
    use jt808_protocol::{CommonAck, ParameterReply, RegistrationAck};
    use std::time::Duration;
    fn pending(serial: u16, id: u16, generation: u64) -> Pending<()> {
        let now = Instant::now();
        Pending {
            id: format!("{generation}:{id}:{serial}"),
            message_id: id,
            serial,
            generation,
            started: now,
            deadline: now + Duration::from_secs(1),
            value: (),
        }
    }
    fn ack(serial: u16, id: u16) -> MessageBody {
        MessageBody::PlatformAck(CommonAck {
            reply_serial_number: serial,
            reply_message_id: id,
            result: 0,
        })
    }

    #[test]
    fn next_deadline_tracks_sent_requests_completion_and_cancellation() {
        let mut table = Requests::new(4, 4).unwrap();
        let now = Instant::now();
        assert_eq!(table.next_deadline(), None);
        for (serial, seconds) in [(1, 3), (2, 1)] {
            let mut request = pending(serial, 0x0002, 1);
            request.deadline = now + Duration::from_secs(seconds);
            table.insert(request).unwrap();
        }
        assert_eq!(table.next_deadline(), Some(now + Duration::from_secs(1)));
        assert!(table.mark_sent(2, now, Duration::from_secs(4)).is_some());
        assert_eq!(table.next_deadline(), Some(now + Duration::from_secs(3)));
        table.take(1, Completion::Completed);
        assert_eq!(table.next_deadline(), Some(now + Duration::from_secs(4)));
        assert!(table.expire(now + Duration::from_secs(3)).is_empty());
        assert_eq!(table.expire(now + Duration::from_secs(4)).len(), 1);
        assert_eq!(table.next_deadline(), None);
        table.insert(pending(3, 0x0002, 1)).unwrap();
        table.cancel();
        assert_eq!(table.next_deadline(), None);
    }

    #[test]
    fn serial_wrap_skips_pending_and_duplicate_insert_never_overwrites() {
        let mut table = Requests::new(65_536, 16).unwrap();
        table.insert(pending(0, 0x0200, 1)).unwrap();
        table.next_serial = u16::MAX;
        assert_eq!(table.serial().unwrap(), u16::MAX);
        table.insert(pending(u16::MAX, 0x0002, 1)).unwrap();
        assert_eq!(table.serial().unwrap(), 1);
        assert!(table.insert(pending(0, 0x0102, 2)).is_err());
        assert_eq!(table.pending[&0].message_id, 0x0200);
        assert_eq!(table.pending[&0].generation, 1);
    }

    #[test]
    fn exhausted_serial_space_applies_backpressure() {
        let mut table = Requests::new(65_536, 1).unwrap();
        for _ in 0..=u16::MAX {
            let serial = table.serial().unwrap();
            table.insert(pending(serial, 0x0002, 1)).unwrap();
        }
        assert_eq!(
            table.serial().unwrap_err().category,
            ErrorCategory::Capacity
        );
        assert_eq!(table.len(), 65_536);
        table.take(10, Completion::Completed).unwrap();
        assert_eq!(table.serial().unwrap(), 10);
    }

    #[test]
    fn dedicated_responses_match_original_ids_and_generations() {
        let mut table = Requests::new(8, 16).unwrap();
        table.insert(pending(10, 0x0100, 2)).unwrap();
        let registration = MessageBody::RegistrationAck(RegistrationAck {
            reply_serial_number: 10,
            result: 0,
            authentication_code: Some("code".into()),
        });
        assert_eq!(table.matched_serial(2, &registration), Some(10));
        assert_eq!(table.matched_serial(1, &registration), None);
        assert_eq!(table.matched_serial(2, &ack(10, 0x0200)), None);
        table.insert(pending(11, 0x8106, 2)).unwrap();
        let parameters = MessageBody::ParameterReply(ParameterReply {
            reply_serial_number: 11,
            items: Vec::new(),
        });
        assert_eq!(table.matched_serial(2, &parameters), Some(11));
        table.cancel();
        assert_eq!(table.unmatched(3, &registration), Unmatched::Late);
    }

    #[test]
    fn completed_timeout_and_unknown_responses_have_distinct_classification() {
        let mut table = Requests::new(4, 2).unwrap();
        table.insert(pending(1, 0x0002, 1)).unwrap();
        table.take(1, Completion::Completed);
        assert_eq!(table.unmatched(1, &ack(1, 0x0002)), Unmatched::Duplicate);
        assert_eq!(table.unmatched(2, &ack(1, 0x0002)), Unmatched::Late);
        let mut expired = pending(2, 0x0200, 1);
        expired.deadline = Instant::now();
        table.insert(expired).unwrap();
        assert_eq!(table.expire(Instant::now()).len(), 1);
        assert_eq!(table.unmatched(1, &ack(2, 0x0200)), Unmatched::Late);
        assert_eq!(table.unmatched(1, &ack(99, 0x0002)), Unmatched::Unknown);
        table.insert(pending(3, 0x0002, 1)).unwrap();
        table.take(3, Completion::Completed);
        assert_eq!(table.finished.len(), 2);
        assert_eq!(table.unmatched(1, &ack(1, 0x0002)), Unmatched::Unknown);
    }
}
