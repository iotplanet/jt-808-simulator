//! Independent layouts from JT/T 808 common response, heartbeat and logout tables.
//! Ack = reply WORD + original ID WORD + result BYTE; the other bodies are empty.
use jt808_protocol::*;

const VERSIONS: [ProtocolVersion; 3] = [
    ProtocolVersion::V2011,
    ProtocolVersion::V2013,
    ProtocolVersion::V2019,
];

#[test]
fn fixed_ack_bodies_in_every_version() {
    let expected = [0x7d, 0x7e, 0x02, 0x00, 0x03];
    for version in VERSIONS {
        for id in [0x0001, 0x8001] {
            let ack = CommonAck {
                reply_serial_number: 0x7d7e,
                reply_message_id: 0x0200,
                result: 3,
            };
            let body = if id == 1 {
                MessageBody::TerminalAck(ack)
            } else {
                MessageBody::PlatformAck(ack)
            };
            assert_eq!(body.message_id(), id);
            assert_eq!(encode_body(version, &body).unwrap(), expected);
            let decoded = decode_body(id, Some(version), &expected).unwrap();
            assert_eq!(decoded.body, body);
            assert_eq!(decoded.fields[0].path, "body.replySerialNumber");
            assert_eq!(decoded.fields[0].span.range, ByteRange { start: 0, end: 2 });
            for len in 0..5 {
                let error = decode_body(id, Some(version), &expected[..len]).unwrap_err();
                assert_eq!(error.category, ErrorCategory::InvalidLength);
                assert!(error.path.unwrap().starts_with("body."));
                assert!(error.raw_hex.is_some());
            }
            assert_eq!(
                decode_body(id, Some(version), &[0; 6])
                    .unwrap_err()
                    .category,
                ErrorCategory::InvalidLength
            );
        }
    }
    // No legacy-version guessing is needed for these identical layouts.
    assert!(decode_body(0x8001, None, &expected).is_ok());
}

#[test]
fn empty_bodies_are_strict_in_every_version() {
    for version in VERSIONS {
        for body in [MessageBody::Heartbeat, MessageBody::Logout] {
            let id = body.message_id();
            assert!(encode_body(version, &body).unwrap().is_empty());
            assert_eq!(decode_body(id, Some(version), &[]).unwrap().body, body);
            assert_eq!(
                decode_body(id, Some(version), &[0]).unwrap_err().category,
                ErrorCategory::InvalidLength
            );
        }
    }
}
