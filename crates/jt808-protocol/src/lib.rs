//! Server-independent JT/T 808 models, framing, and message codecs.

mod batch;
mod diagnosis;
mod equipment;
mod error;
mod fields;
mod framing;
mod header;
mod inspection;
mod message;
mod parameter;
mod position;
mod reassembly;
mod registration;
mod trace;
mod types;

pub use batch::{BatchLocation, BatchLocationType};
pub use diagnosis::{CheckKind, FrameCheck, FrameDiagnosis, diagnose_frame};
pub use equipment::{TerminalProperties, TextMessage};
pub use error::{ErrorCategory, Result, SimulatorError};
pub use fields::{
    BcdDateTime, ByteReader, decode_bcd, decode_gbk, encode_bcd, encode_gbk, encode_gbk_fixed,
};
pub use framing::{
    CapturedFrame, ChecksumMismatch, DecodeOptions, DecodedFrame, FrameDecoder, decode_datagram,
    decode_frame, encode_frame, encode_frame_traced, frame_checksum, frame_payload,
    inspect_capture, inspect_capture_frame,
};
pub use header::{FrameHeader, PacketInfo, ParsedHeader, WireFormat, decode_header, encode_header};
pub use inspection::{BodyInterpretation, OpaqueReason, PreparedSend, SendMode};
pub use message::{
    CommonAck, DecodedBody, MessageBody, MessageCapability, decode_body, decode_body_with_trace,
    encode_body, message_capabilities,
};
pub use parameter::{
    Parameter, ParameterList, ParameterReply, ParameterValue, SpecificParameterQuery,
};
pub use position::{LocationExtra, LocationExtraValue, Position, PositionReply};
pub use reassembly::{
    LogicalMessage, PacketSpan, PacketWireRange, Reassembler, ReassemblyLimits, ReassemblyOutcome,
    encode_message, split_body,
};
pub use registration::{Authentication, Registration, RegistrationAck};
pub use trace::{ByteRange, DataSpan, DataView, FieldTrace, FrameTrace};
pub use types::{FormatVersion, HexBytes, PhoneNumber, ProtocolVersion, read_document};
