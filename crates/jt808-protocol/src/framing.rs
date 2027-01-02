use crate::{ByteRange, FrameTrace};
use crate::{
    ErrorCategory, FrameHeader, HexBytes, ParsedHeader, ProtocolVersion, Result, SimulatorError,
    decode_header, encode_header,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy)]
pub struct DecodeOptions {
    pub version: Option<ProtocolVersion>,
    /// Includes both boundaries and every escaped byte.
    pub max_wire_bytes: usize,
    pub trace: bool,
}
impl Default for DecodeOptions {
    fn default() -> Self {
        Self {
            version: None,
            max_wire_bytes: 4096,
            trace: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedFrame {
    pub header: ParsedHeader,
    pub body: HexBytes,
    pub wire: HexBytes,
    /// Header, body and checksum, without boundaries or escaping.
    pub unescaped: HexBytes,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace: Option<FrameTrace>,
}

pub fn encode_frame(header: &FrameHeader, body: &[u8]) -> Result<Vec<u8>> {
    let mut data = encode_header(header, body.len())?;
    data.extend_from_slice(body);
    Ok(frame_payload(&data, frame_checksum(&data)))
}

pub fn frame_checksum(payload: &[u8]) -> u8 {
    payload.iter().fold(0, |sum, byte| sum ^ byte)
}

/// Escape a raw header and body with an explicit checksum. This deliberately
/// permits malformed samples. Use encode_frame for structured messages.
pub fn frame_payload(data: &[u8], checksum: u8) -> Vec<u8> {
    let mut wire = Vec::with_capacity(data.len() + 3);
    wire.push(0x7e);
    for byte in data.iter().copied().chain([checksum]) {
        match byte {
            0x7d => wire.extend_from_slice(&[0x7d, 1]),
            0x7e => wire.extend_from_slice(&[0x7d, 2]),
            _ => wire.push(byte),
        }
    }
    wire.push(0x7e);
    wire
}

// Both callers validate the frame boundaries and size before unescaping.
// Preserve the original wire offset even when earlier bytes were stuffed.
pub(crate) fn unescape(
    wire: &[u8],
    trace: bool,
) -> std::result::Result<(Vec<u8>, Vec<ByteRange>), usize> {
    let mut data = Vec::with_capacity(wire.len() - 2);
    let mut wire_map = Vec::new();
    let mut index = 1;
    while index < wire.len() - 1 {
        let start = index;
        match wire[index] {
            0x7d => {
                index += 1;
                let byte = if index < wire.len() - 1 {
                    match wire[index] {
                        1 => 0x7d,
                        2 => 0x7e,
                        _ => return Err(index),
                    }
                } else {
                    return Err(index - 1);
                };
                data.push(byte);
            }
            0x7e => return Err(index),
            byte => data.push(byte),
        }
        if trace {
            wire_map.push(ByteRange {
                start,
                end: index + 1,
            });
        }
        index += 1;
    }
    Ok((data, wire_map))
}

pub fn decode_frame(wire: &[u8], options: DecodeOptions) -> Result<DecodedFrame> {
    parse_frame(wire, options, true).map(|capture| capture.frame)
}

/// Offline inspection only. Retain the received checksum and its exact wire
/// offsets, even when the expected byte would have a different escape width.
/// Never use a frame with a mismatch for live protocol processing.
#[derive(Debug)]
pub struct CapturedFrame {
    pub frame: DecodedFrame,
    pub mismatch: Option<ChecksumMismatch>,
}

pub fn inspect_capture_frame(wire: &[u8], options: DecodeOptions) -> Result<CapturedFrame> {
    parse_frame(wire, options, false)
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct ChecksumMismatch {
    pub received: u8,
    pub expected: u8,
}

fn parse_frame(wire: &[u8], options: DecodeOptions, strict: bool) -> Result<CapturedFrame> {
    let parse = || -> Result<CapturedFrame> {
        if wire.len() > options.max_wire_bytes {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "wire frame exceeds receive limit",
            )
            .at("frame"));
        }
        if wire.len() < 3 || wire.first() != Some(&0x7e) || wire.last() != Some(&0x7e) {
            return Err(SimulatorError::new(
                ErrorCategory::IncompleteFrame,
                "frame requires 7E boundaries and a checksum",
            )
            .at("frame"));
        }
        let (data, wire_map) = unescape(wire, options.trace).map_err(bad_escape)?;
        let invalid_checksum = || {
            SimulatorError::new(
                ErrorCategory::InvalidChecksum,
                "frame XOR checksum mismatch",
            )
            .at("frame.checksum")
        };
        let (&received, payload) = data.split_last().ok_or_else(invalid_checksum)?;
        let expected = frame_checksum(payload);
        let mismatch = (received != expected).then_some(ChecksumMismatch { received, expected });
        if strict && mismatch.is_some() {
            return Err(invalid_checksum());
        }
        let header = decode_header(payload, options.version)?;
        let body = &payload[header.header_length..];
        if body.len() != usize::from(header.body_length) {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                format!(
                    "header declares {} body bytes, received {}",
                    header.body_length,
                    body.len()
                ),
            )
            .at("header.bodyLength"));
        }
        let trace = if options.trace {
            Some(FrameTrace::from_frame(
                &header,
                &data,
                wire_map,
                wire.len(),
            )?)
        } else {
            None
        };
        Ok(CapturedFrame {
            mismatch,
            frame: DecodedFrame {
                header,
                body: body.to_vec().into(),
                wire: wire.to_vec().into(),
                unescaped: data.into(),
                trace,
            },
        })
    };
    parse().map_err(|e| e.with_raw(&wire[..wire.len().min(options.max_wire_bytes)]))
}

pub fn encode_frame_traced(header: &FrameHeader, body: &[u8]) -> Result<DecodedFrame> {
    let wire = encode_frame(header, body)?;
    let options = DecodeOptions {
        version: header.version,
        max_wire_bytes: wire.len(),
        trace: true,
    };
    decode_frame(&wire, options)
}

fn bad_escape(offset: usize) -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::InvalidEscape,
        "invalid, incomplete or missing escape sequence",
    )
    .at(format!("wire[{offset}]"))
}

/// Bounded stream collector. It resumes at the next boundary after a bad frame.
pub struct FrameDecoder {
    options: DecodeOptions,
    buffer: Vec<u8>,
    pub discarded_prefix_bytes: u64,
}

impl FrameDecoder {
    pub fn new(options: DecodeOptions) -> Result<Self> {
        if options.max_wire_bytes < 3 {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "wire frame limit must be at least three bytes",
            )
            .at("maxWireFrameBytes"));
        }
        Ok(Self {
            options,
            buffer: Vec::new(),
            discarded_prefix_bytes: 0,
        })
    }
    pub fn push(&mut self, input: &[u8]) -> Vec<Result<DecodedFrame>> {
        self.collect_frames(input, decode_frame)
    }
    fn collect_frames<T>(
        &mut self,
        input: &[u8],
        parse: impl Fn(&[u8], DecodeOptions) -> Result<T>,
    ) -> Vec<Result<T>> {
        let mut output = Vec::new();
        for byte in input.iter().copied() {
            if byte == 0x7e {
                if self.buffer.len() > 1 {
                    if self.buffer.len() < self.options.max_wire_bytes {
                        self.buffer.push(byte);
                        output.push(parse(&self.buffer, self.options));
                    } else {
                        output.push(Err(self.capacity_error()));
                    }
                }
                self.buffer.clear();
                self.buffer.push(byte);
            } else if self.buffer.is_empty() {
                self.discarded_prefix_bytes = self.discarded_prefix_bytes.saturating_add(1);
            } else if self.buffer.len() < self.options.max_wire_bytes {
                self.buffer.push(byte);
            } else {
                output.push(Err(self.capacity_error()));
                self.buffer.clear();
                self.discarded_prefix_bytes = self.discarded_prefix_bytes.saturating_add(1);
            }
        }
        output
    }
    pub fn buffered_len(&self) -> usize {
        self.buffer.len()
    }
    pub fn finish(&mut self) -> Option<SimulatorError> {
        let result = (self.buffer.len() > 1).then(|| {
            SimulatorError::new(
                ErrorCategory::IncompleteFrame,
                "stream ended before the frame boundary",
            )
            .at("frame")
            .with_raw(&self.buffer)
        });
        self.buffer.clear();
        result
    }
    fn capacity_error(&self) -> SimulatorError {
        SimulatorError::new(
            ErrorCategory::Capacity,
            "wire frame exceeds receive limit; resynchronizing at next boundary",
        )
        .at("frame")
        .with_raw(&self.buffer)
    }
}

/// A fresh collector per datagram prevents joining unrelated UDP fragments.
pub fn decode_datagram(input: &[u8], options: DecodeOptions) -> Result<Vec<Result<DecodedFrame>>> {
    datagram(input, options, decode_frame)
}

/// Offline diagnostics only. A checksum mismatch is reported alongside the
/// original physical frame. All structural checks remain mandatory.
pub fn inspect_capture(input: &[u8], options: DecodeOptions) -> Result<Vec<Result<CapturedFrame>>> {
    datagram(input, options, inspect_capture_frame)
}

fn datagram<T>(
    input: &[u8],
    options: DecodeOptions,
    parse: impl Fn(&[u8], DecodeOptions) -> Result<T>,
) -> Result<Vec<Result<T>>> {
    let mut decoder = FrameDecoder::new(options)?;
    let mut frames = decoder.collect_frames(input, parse);
    if let Some(error) = decoder.finish() {
        frames.push(Err(error));
    }
    if frames.is_empty() {
        frames.push(Err(SimulatorError::new(
            ErrorCategory::IncompleteFrame,
            "datagram contains no complete frame",
        )
        .at("datagram")
        .with_raw(&input[..input.len().min(options.max_wire_bytes)])));
    }
    Ok(frames)
}
