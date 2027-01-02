use crate::{
    ByteRange, DataSpan, DataView, DecodedBody, DecodedFrame, ErrorCategory, FrameHeader, HexBytes,
    MessageBody, PacketInfo, Result, SimulatorError, decode_body, encode_body, encode_frame,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    time::{Duration, Instant},
};

pub fn encode_message(
    header: &FrameHeader,
    body: &MessageBody,
    max_body_bytes_per_frame: usize,
) -> Result<Vec<Vec<u8>>> {
    if header.message_id != body.message_id() {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidField,
            "header message ID differs from structured body",
        )
        .at("header.messageId"));
    }
    if header.encryption != 0 {
        return Err(SimulatorError::new(
            ErrorCategory::UnsupportedMessage,
            "structured encryption is not implemented",
        )
        .at("header.encryption"));
    }
    let version = header.version.ok_or_else(|| {
        SimulatorError::new(
            ErrorCategory::Configuration,
            "encoding requires an explicit version",
        )
        .at("header.version")
    })?;
    split_body(
        header,
        &encode_body(version, body)?,
        max_body_bytes_per_frame,
    )
}

/// Split an opaque logical body. All fragments use the same logical serial identity.
pub fn split_body(
    header: &FrameHeader,
    body: &[u8],
    max_body_bytes_per_frame: usize,
) -> Result<Vec<Vec<u8>>> {
    if !(1..=1023).contains(&max_body_bytes_per_frame) {
        return Err(SimulatorError::new(
            ErrorCategory::Configuration,
            "maxBodyBytesPerFrame must be 1..1023",
        )
        .at("maxBodyBytesPerFrame"));
    }
    if header.packet.is_some() {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidField,
            "logical encoding derives packet information",
        )
        .at("header.packet"));
    }
    let count = body.len().div_ceil(max_body_bytes_per_frame).max(1);
    let total = u16::try_from(count).map_err(|_| {
        SimulatorError::new(
            ErrorCategory::Capacity,
            "logical body requires more than 65535 packets",
        )
        .at("body")
    })?;
    if total == 1 {
        return Ok(vec![encode_frame(header, body)?]);
    }
    body.chunks(max_body_bytes_per_frame)
        .enumerate()
        .map(|(i, chunk)| {
            let mut part = header.clone();
            part.packet = Some(PacketInfo {
                total,
                index: (i + 1) as u16,
            });
            encode_frame(&part, chunk)
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketSpan {
    pub packet_index: u16,
    pub body_range: ByteRange,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketWireRange {
    pub packet_index: u16,
    pub range: ByteRange,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogicalMessage {
    /// Logical metadata; packet is cleared. No fictitious oversized frame length.
    pub header: FrameHeader,
    pub body_length: usize,
    pub body: HexBytes,
    pub frames: Vec<DecodedFrame>,
    pub packet_spans: Vec<PacketSpan>,
}

impl LogicalMessage {
    /// Assemble an isolated capture, allowing fixed or index-relative serials.
    /// Live endpoints continue to use the strict serial identity in Reassembler.
    pub fn from_capture(mut frames: Vec<DecodedFrame>) -> Result<Self> {
        let missing = || {
            SimulatorError::new(ErrorCategory::IncompleteFrame, "incomplete capture")
                .at("header.packet")
        };
        frames.sort_by_key(|f| f.header.header.packet.map(|p| p.index));
        let first = &frames.first().ok_or_else(missing)?.header.header;
        let Some(packet) = first.packet else {
            if frames.len() != 1 {
                return Err(SimulatorError::new(
                    ErrorCategory::Configuration,
                    "inspect one logical message at a time",
                ));
            }
            return Ok(assemble(frames));
        };
        let (mut fixed, mut incremental) = (true, true);
        for frame in &frames {
            let header = &frame.header.header;
            let part = header.packet.ok_or_else(missing)?;
            part.validate()?;
            fixed &= header.serial_number == first.serial_number;
            incremental &= header.serial_number.wrapping_sub(part.index - 1)
                == first.serial_number.wrapping_sub(packet.index - 1);
            if (!fixed && !incremental)
                || part.total != packet.total
                || header.message_id != first.message_id
                || header.phone_number != first.phone_number
                || !same_metadata(first, header)
            {
                return Err(conflict("inconsistent capture metadata or serials", frame));
            }
        }
        for pair in frames.windows(2) {
            if pair[0].header.header.packet == pair[1].header.header.packet
                && pair[0].wire != pair[1].wire
            {
                return Err(conflict(
                    "different bytes for the same packet index",
                    &pair[1],
                ));
            }
        }
        frames.dedup_by_key(|f| f.header.header.packet);
        if frames.len() != usize::from(packet.total) {
            return Err(missing());
        }
        Ok(assemble(frames))
    }

    pub fn decode_body(&self) -> Result<DecodedBody> {
        if self.header.encryption != 0 {
            return Err(SimulatorError::new(
                ErrorCategory::UnsupportedMessage,
                "encrypted body retained without business decoding",
            )
            .at("header.encryption")
            .with_raw(self.body.as_bytes()));
        }
        let mut decoded = decode_body(
            self.header.message_id,
            self.header.version,
            self.body.as_bytes(),
        )?;
        for field in &mut decoded.fields {
            field.span.view = DataView::Reassembled;
        }
        Ok(decoded)
    }
    pub fn wire_ranges(&self, span: DataSpan) -> Result<Vec<PacketWireRange>> {
        if span.view != DataView::Reassembled
            || span.range.start > span.range.end
            || span.range.end > self.body_length
        {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                "expected a valid reassembled body range",
            )
            .at("trace.span"));
        }
        let mut ranges = Vec::new();
        for (mapping, frame) in self.packet_spans.iter().zip(&self.frames) {
            let start = span.range.start.max(mapping.body_range.start);
            let end = span.range.end.min(mapping.body_range.end);
            if start >= end {
                continue;
            }
            let trace = frame.trace.as_ref().ok_or_else(|| {
                SimulatorError::new(
                    ErrorCategory::Configuration,
                    "packet wire mapping requires frame tracing",
                )
                .at("trace")
            })?;
            let local = DataSpan {
                view: DataView::Body,
                range: ByteRange {
                    start: start - mapping.body_range.start,
                    end: end - mapping.body_range.start,
                },
            };
            for range in trace.map_range(local)? {
                ranges.push(PacketWireRange {
                    packet_index: mapping.packet_index,
                    range,
                });
            }
        }
        Ok(ranges)
    }
}

#[derive(Debug, Clone)]
pub struct ReassemblyLimits {
    pub max_message_bytes: usize,
    /// One Reassembler is owned by one terminal endpoint.
    pub max_groups: usize,
    pub timeout: Duration,
    pub completed_cache_size: usize,
    /// Includes retained wire, unescaped and body byte buffers, active and completed.
    pub max_buffered_bytes: usize,
}
impl Default for ReassemblyLimits {
    fn default() -> Self {
        Self {
            max_message_bytes: 4 * 1024 * 1024,
            max_groups: 16,
            timeout: Duration::from_secs(30),
            completed_cache_size: 16,
            max_buffered_bytes: 128 * 1024 * 1024,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReassemblyOutcome {
    Pending,
    Duplicate,
    Complete(Box<LogicalMessage>),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    context: String,
    generation: u64,
    phone: String,
    message_id: u16,
    serial: u16,
}
impl Key {
    fn new(context: &str, generation: u64, header: &FrameHeader) -> Self {
        Self {
            context: context.into(),
            generation,
            phone: header.phone_number.logical().into(),
            message_id: header.message_id,
            serial: header.serial_number,
        }
    }
}
struct Group {
    header: FrameHeader,
    total: u16,
    started: Instant,
    bytes: usize,
    retained: usize,
    frames: BTreeMap<u16, DecodedFrame>,
}
struct Completed {
    key: Key,
    header: FrameHeader,
    total: u16,
    completed: Instant,
    parts: Vec<HexBytes>,
}

pub struct Reassembler {
    limits: ReassemblyLimits,
    groups: HashMap<Key, Group>,
    completed: VecDeque<Completed>,
    buffered: usize,
}

impl Reassembler {
    pub fn new(limits: ReassemblyLimits) -> Result<Self> {
        if limits.max_message_bytes == 0
            || limits.max_groups == 0
            || limits.timeout.is_zero()
            || limits.max_buffered_bytes == 0
            || limits.completed_cache_size == 0
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "reassembly limits must be positive",
            )
            .at("reassembly"));
        }
        Ok(Self {
            limits,
            groups: HashMap::new(),
            completed: VecDeque::new(),
            buffered: 0,
        })
    }
    pub fn active_groups(&self) -> usize {
        self.groups.len()
    }
    pub fn completed_groups(&self) -> usize {
        self.completed.len()
    }
    pub fn buffered_bytes(&self) -> usize {
        self.buffered
    }
    /// 最早的分包或重复包缓存过期时间；无待回收状态时不需要定时唤醒。
    pub fn next_deadline(&self) -> Option<Instant> {
        self.groups
            .values()
            .filter_map(|group| group.started.checked_add(self.limits.timeout))
            .chain(
                self.completed
                    .iter()
                    .filter_map(|group| group.completed.checked_add(self.limits.timeout)),
            )
            .min()
    }
    /// Call from the endpoint's monotonic timer even when no new packets arrive.
    pub fn expire(&mut self, now: Instant) -> Vec<SimulatorError> {
        self.trim_completed(now);
        let mut errors = Vec::new();
        let mut released = 0;
        self.groups.retain(|key, group| {
            if now.saturating_duration_since(group.started) < self.limits.timeout {
                return true;
            }
            errors.push(
                SimulatorError::new(
                    ErrorCategory::Timeout,
                    format!(
                        "reassembly timeout: serial {}, received {}/{} packets",
                        key.serial,
                        group.frames.len(),
                        group.total
                    ),
                )
                .at("header.packet"),
            );
            released += group.retained;
            false
        });
        self.buffered -= released;
        errors
    }
    pub fn clear(&mut self) {
        self.groups.clear();
        self.completed.clear();
        self.buffered = 0;
    }
    fn trim_completed(&mut self, now: Instant) {
        let mut released = 0;
        self.completed.retain(|g| {
            let keep = now.saturating_duration_since(g.completed) < self.limits.timeout;
            if !keep {
                released += completed_bytes(g);
            }
            keep
        });
        self.buffered -= released;
    }
    fn remove_group(&mut self, key: &Key) -> Option<Group> {
        let group = self.groups.remove(key)?;
        self.buffered -= group.retained;
        Some(group)
    }
    fn pop_completed(&mut self) {
        if let Some(done) = self.completed.pop_front() {
            self.buffered -= completed_bytes(&done);
        }
    }
    pub fn push(
        &mut self,
        context: &str,
        generation: u64,
        frame: DecodedFrame,
        now: Instant,
    ) -> Result<ReassemblyOutcome> {
        self.trim_completed(now);
        let Some(packet) = frame.header.header.packet else {
            if frame.body.as_bytes().len() > self.limits.max_message_bytes {
                return Err(capacity("message exceeds reassembly byte limit"));
            }
            return Ok(ReassemblyOutcome::Complete(Box::new(assemble(vec![frame]))));
        };
        packet.validate()?;
        let key = Key::new(context, generation, &frame.header.header);
        if let Some(done) = self.completed.iter().find(|done| done.key == key) {
            if done.total != packet.total
                || !same_metadata(&done.header, &frame.header.header)
                || done.parts[packet.index as usize - 1] != frame.body
            {
                return Err(conflict(
                    "packet conflicts with a completed message",
                    &frame,
                ));
            }
            return Ok(ReassemblyOutcome::Duplicate);
        }
        if let Some(group) = self.groups.get(&key) {
            if now.saturating_duration_since(group.started) >= self.limits.timeout {
                self.remove_group(&key);
                return Err(SimulatorError::new(
                    ErrorCategory::Timeout,
                    "reassembly expired before this packet",
                )
                .at("header.packet"));
            }
            if group.total != packet.total || !same_metadata(&group.header, &frame.header.header) {
                self.remove_group(&key);
                return Err(conflict(
                    "inconsistent packet total or header metadata",
                    &frame,
                ));
            }
            if let Some(previous) = group.frames.get(&packet.index) {
                if previous.body == frame.body {
                    return Ok(ReassemblyOutcome::Duplicate);
                }
                self.remove_group(&key);
                return Err(conflict(
                    "different bytes for the same packet index",
                    &frame,
                ));
            }
            if frame.body.as_bytes().len()
                > self.limits.max_message_bytes.saturating_sub(group.bytes)
            {
                self.remove_group(&key);
                return Err(capacity("message exceeds reassembly byte limit"));
            }
        } else if self.groups.len() >= self.limits.max_groups {
            return Err(capacity("too many concurrent reassembly groups"));
        }
        if frame.body.as_bytes().len() > self.limits.max_message_bytes {
            return Err(capacity("message exceeds reassembly byte limit"));
        }
        // Completed records are expendable before rejecting new active protocol data.
        while self.buffered_bytes().saturating_add(frame_bytes(&frame))
            > self.limits.max_buffered_bytes
            && !self.completed.is_empty()
        {
            self.pop_completed();
        }
        if self.buffered_bytes().saturating_add(frame_bytes(&frame))
            > self.limits.max_buffered_bytes
        {
            self.remove_group(&key);
            return Err(capacity("reassembly buffer budget exceeded"));
        }
        let group = self.groups.entry(key.clone()).or_insert_with(|| Group {
            header: frame.header.header.clone(),
            total: packet.total,
            started: now,
            bytes: 0,
            retained: 0,
            frames: BTreeMap::new(),
        });
        group.bytes += frame.body.as_bytes().len();
        let cost = frame_bytes(&frame);
        group.retained += cost;
        self.buffered += cost;
        group.frames.insert(packet.index, frame);
        if group.frames.len() != group.total as usize {
            return Ok(ReassemblyOutcome::Pending);
        }
        let group = self.remove_group(&key).expect("complete group exists");
        self.buffered += group.bytes;
        let frames: Vec<_> = group.frames.into_values().collect();
        self.completed.push_back(Completed {
            key,
            header: group.header,
            total: group.total,
            completed: now,
            parts: frames.iter().map(|f| f.body.clone()).collect(),
        });
        while self.completed.len() > self.limits.completed_cache_size {
            self.pop_completed();
        }
        Ok(ReassemblyOutcome::Complete(Box::new(assemble(frames))))
    }
}

fn assemble(frames: Vec<DecodedFrame>) -> LogicalMessage {
    let mut header = frames[0].header.header.clone();
    header.packet = None;
    let mut body = Vec::new();
    let mut packet_spans = Vec::new();
    for frame in &frames {
        let start = body.len();
        body.extend(frame.body.as_bytes());
        packet_spans.push(PacketSpan {
            packet_index: frame.header.header.packet.map_or(1, |p| p.index),
            body_range: ByteRange {
                start,
                end: body.len(),
            },
        });
    }
    LogicalMessage {
        header,
        body_length: body.len(),
        body: body.into(),
        frames,
        packet_spans,
    }
}
fn same_metadata(a: &FrameHeader, b: &FrameHeader) -> bool {
    a.version == b.version && a.encryption == b.encryption && a.reserved == b.reserved
}
fn frame_bytes(frame: &DecodedFrame) -> usize {
    frame.wire.as_bytes().len() + frame.body.as_bytes().len() + frame.unescaped.as_bytes().len()
}
fn completed_bytes(group: &Completed) -> usize {
    group.parts.iter().map(|p| p.as_bytes().len()).sum()
}
fn capacity(message: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Capacity, message).at("reassembly")
}
fn conflict(message: &str, frame: &DecodedFrame) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Reassembly, message)
        .at("header.packet")
        .with_raw(frame.wire.as_bytes())
}
