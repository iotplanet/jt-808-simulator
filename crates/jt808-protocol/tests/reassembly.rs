use jt808_protocol::*;
use std::time::{Duration, Instant};
fn hex(s: &str) -> Vec<u8> {
    s.parse::<HexBytes>().unwrap().into_bytes()
}
fn header(serial: u16) -> FrameHeader {
    FrameHeader::new(
        ProtocolVersion::V2013,
        0x0704,
        PhoneNumber::new("13800000001").unwrap(),
        serial,
    )
}
fn parts(serial: u16, bytes: &[u8], max: usize) -> Vec<DecodedFrame> {
    split_body(&header(serial), bytes, max)
        .unwrap()
        .iter()
        .map(|wire| {
            decode_frame(
                wire,
                DecodeOptions {
                    version: Some(ProtocolVersion::V2013),
                    trace: true,
                    ..Default::default()
                },
            )
            .unwrap()
        })
        .collect()
}
fn position() -> Position {
    let bytes = hex("000000010000000C000F4240001E8480000A007B005A240229123456");
    let MessageBody::Position(p) = decode_body(0x0200, None, &bytes).unwrap().body else {
        panic!()
    };
    p
}

#[test]
fn next_deadline_covers_incomplete_groups_and_completed_duplicate_cache() {
    let now = Instant::now();
    let timeout = Duration::from_secs(2);
    let mut reassembler = Reassembler::new(ReassemblyLimits {
        timeout,
        ..Default::default()
    })
    .unwrap();
    let first = parts(1, &[1, 2], 1);
    let second = parts(2, &[3, 4], 1);
    assert_eq!(reassembler.next_deadline(), None);
    reassembler.push("a", 1, first[0].clone(), now).unwrap();
    reassembler
        .push("a", 1, second[0].clone(), now + Duration::from_millis(100))
        .unwrap();
    assert_eq!(reassembler.next_deadline(), Some(now + timeout));
    reassembler
        .push("a", 1, first[1].clone(), now + Duration::from_millis(200))
        .unwrap();
    assert_eq!(
        reassembler.next_deadline(),
        Some(now + timeout + Duration::from_millis(100))
    );
    assert_eq!(
        reassembler
            .expire(now + timeout + Duration::from_millis(100))
            .len(),
        1
    );
    assert_eq!(reassembler.active_groups(), 0);
    assert_eq!(reassembler.completed_groups(), 1);
    assert_eq!(
        reassembler.next_deadline(),
        Some(now + timeout + Duration::from_millis(200))
    );
    assert!(
        reassembler
            .expire(now + timeout + Duration::from_millis(200))
            .is_empty()
    );
    assert_eq!(reassembler.completed_groups(), 0);
    assert_eq!(reassembler.next_deadline(), None);
    reassembler.push("a", 1, first[0].clone(), now).unwrap();
    reassembler.clear();
    assert_eq!(reassembler.next_deadline(), None);
}

#[test]
fn independently_checked_packet_frames_have_the_same_group_serial() {
    // Independent XOR: 09^20^01^01^38^01^01^02^01^7D = 6F.
    // Second packet changes index 01->02 and byte 7D->7E, leaving XOR unchanged.
    let mut h = header(1);
    h.message_id = 0x0900;
    let wire = split_body(&h, &[0x7d, 0x7e], 1).unwrap();
    assert_eq!(
        wire,
        vec![
            hex("7E090020010138000000010001000200017D016F7E"),
            hex("7E090020010138000000010001000200027D026F7E")
        ]
    );
    for max in [0, 1024] {
        assert!(split_body(&h, &[], max).is_err());
    }
    assert!(split_body(&h, &vec![0; 65_536], 1).is_err());
}

#[test]
fn large_batch_reassembles_out_of_order_and_is_delivered_once() {
    let body = MessageBody::BatchLocation(BatchLocation {
        kind: BatchLocationType::Normal,
        records: vec![position(); 100],
    });
    let wire = encode_message(&header(1), &body, 1023).unwrap();
    assert_eq!(wire.len(), 3);
    let frames: Vec<_> = wire
        .iter()
        .map(|w| {
            decode_frame(
                w,
                DecodeOptions {
                    version: Some(ProtocolVersion::V2013),
                    ..Default::default()
                },
            )
            .unwrap()
        })
        .collect();
    assert_eq!(
        frames
            .iter()
            .map(|f| f.body.as_bytes().len())
            .collect::<Vec<_>>(),
        [1023, 1023, 957]
    );
    assert!(
        decode_body(
            0x0704,
            Some(ProtocolVersion::V2013),
            frames[0].body.as_bytes()
        )
        .is_err()
    );
    let now = Instant::now();
    let mut r = Reassembler::new(Default::default()).unwrap();
    assert_eq!(
        r.push("a", 1, frames[2].clone(), now).unwrap(),
        ReassemblyOutcome::Pending
    );
    assert_eq!(
        r.push("a", 1, frames[2].clone(), now).unwrap(),
        ReassemblyOutcome::Duplicate
    );
    assert_eq!(
        r.push("a", 1, frames[0].clone(), now).unwrap(),
        ReassemblyOutcome::Pending
    );
    let ReassemblyOutcome::Complete(logical) = r.push("a", 1, frames[1].clone(), now).unwrap()
    else {
        panic!()
    };
    assert_eq!(logical.body_length, 3003);
    assert_eq!(logical.header.packet, None);
    assert_eq!(logical.decode_body().unwrap().body, body);
    assert_eq!(r.active_groups(), 0);
    for frame in frames {
        assert_eq!(
            r.push("a", 1, frame, now).unwrap(),
            ReassemblyOutcome::Duplicate
        );
    }
    let mut damaged = wire[0].clone();
    damaged[5] ^= 1;
    assert_eq!(
        decode_frame(&damaged, Default::default())
            .unwrap_err()
            .category,
        ErrorCategory::InvalidChecksum
    );
}

#[test]
fn record_field_crosses_packets_and_both_escape_sequences() {
    let mut p = position();
    p.speed = 0x7d7e;
    let body = MessageBody::BatchLocation(BatchLocation {
        kind: BatchLocationType::BlindArea,
        records: vec![p],
    });
    let frames = parts(1, &encode_body(ProtocolVersion::V2013, &body).unwrap(), 24);
    let now = Instant::now();
    let mut r = Reassembler::new(Default::default()).unwrap();
    r.push("a", 0, frames[0].clone(), now).unwrap();
    let ReassemblyOutcome::Complete(logical) = r.push("a", 0, frames[1].clone(), now).unwrap()
    else {
        panic!()
    };
    let decoded = logical.decode_body().unwrap();
    let speed = decoded
        .fields
        .iter()
        .find(|f| f.path == "body.records[0].speed")
        .unwrap();
    assert_eq!(
        speed.span,
        DataSpan {
            view: DataView::Reassembled,
            range: ByteRange { start: 23, end: 25 }
        }
    );
    let ranges = logical.wire_ranges(speed.span).unwrap();
    assert_eq!(ranges.len(), 2);
    for (i, range) in ranges.iter().enumerate() {
        assert_eq!(range.packet_index, (i + 1) as u16);
        assert_eq!(
            &logical.frames[i].wire.as_bytes()[range.range.start..range.range.end],
            &[0x7d, (i + 1) as u8]
        );
    }
}

#[test]
fn concurrent_serials_generations_contexts_and_phones_do_not_mix() {
    let now = Instant::now();
    let mut r = Reassembler::new(Default::default()).unwrap();
    let a = parts(1, &[1, 2], 1);
    let b = parts(2, &[3, 4], 1);
    let mut other_phone_header = header(1);
    other_phone_header.phone_number = PhoneNumber::new("13800000002").unwrap();
    let other: Vec<_> = split_body(&other_phone_header, &[5, 6], 1)
        .unwrap()
        .iter()
        .map(|wire| decode_frame(wire, Default::default()).unwrap())
        .collect();
    for (ctx, generation, frames) in [
        ("a", 1, &a),
        ("a", 1, &b),
        ("a", 2, &a),
        ("b", 1, &a),
        ("a", 1, &other),
    ] {
        assert_eq!(
            r.push(ctx, generation, frames[0].clone(), now).unwrap(),
            ReassemblyOutcome::Pending
        );
    }
    assert_eq!(r.active_groups(), 5);
    for (ctx, generation, frames, expected) in [
        ("a", 1, &a, &[1, 2]),
        ("a", 1, &b, &[3, 4]),
        ("a", 2, &a, &[1, 2]),
        ("b", 1, &a, &[1, 2]),
        ("a", 1, &other, &[5, 6]),
    ] {
        let ReassemblyOutcome::Complete(logical) =
            r.push(ctx, generation, frames[1].clone(), now).unwrap()
        else {
            panic!()
        };
        assert_eq!(logical.body.as_bytes(), expected);
    }
    assert_eq!(r.active_groups(), 0);
}

#[test]
fn conflicting_bytes_totals_and_completed_messages_are_reported() {
    let now = Instant::now();
    let a = parts(1, &[1, 2], 1);
    let b = parts(1, &[8, 9], 1);
    let c = parts(1, &[1, 2, 3], 1);
    for conflicting in [b[0].clone(), c[1].clone()] {
        let mut r = Reassembler::new(Default::default()).unwrap();
        r.push("a", 0, a[0].clone(), now).unwrap();
        assert_eq!(
            r.push("a", 0, conflicting, now).unwrap_err().category,
            ErrorCategory::Reassembly
        );
        assert_eq!(r.active_groups(), 0);
    }
    let mut r = Reassembler::new(Default::default()).unwrap();
    for frame in &a {
        r.push("a", 0, frame.clone(), now).unwrap();
    }
    assert_eq!(
        r.push("a", 0, b[1].clone(), now).unwrap_err().category,
        ErrorCategory::Reassembly
    );
}

#[test]
fn groups_bytes_deadlines_and_completed_cache_are_bounded() {
    let now = Instant::now();
    let mut r = Reassembler::new(ReassemblyLimits {
        max_groups: 1,
        ..Default::default()
    })
    .unwrap();
    let a = parts(1, &[1, 2], 1);
    let b = parts(2, &[3, 4], 1);
    r.push("a", 0, a[0].clone(), now).unwrap();
    assert_eq!(
        r.push("a", 0, b[0].clone(), now).unwrap_err().category,
        ErrorCategory::Capacity
    );
    assert_eq!(r.active_groups(), 1);
    assert!(r.expire(now + Duration::from_secs(29)).is_empty());
    let errors = r.expire(now + Duration::from_secs(30));
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0].category, ErrorCategory::Timeout);
    assert_eq!(r.buffered_bytes(), 0);
    for frame in a {
        r.push("a", 0, frame, now + Duration::from_secs(31))
            .unwrap();
    }
    assert_eq!(r.completed_groups(), 1);
    assert!(r.expire(now + Duration::from_secs(61)).is_empty());
    assert_eq!(r.completed_groups(), 0);
    assert_eq!(r.buffered_bytes(), 0);

    let mut r = Reassembler::new(ReassemblyLimits {
        max_message_bytes: 3,
        ..Default::default()
    })
    .unwrap();
    let parts = parts(1, &[1, 2, 3, 4], 2);
    r.push("a", 0, parts[0].clone(), now).unwrap();
    assert_eq!(
        r.push("a", 0, parts[1].clone(), now).unwrap_err().category,
        ErrorCategory::Capacity
    );
    assert_eq!(r.buffered_bytes(), 0);
    let mut r = Reassembler::new(ReassemblyLimits {
        max_buffered_bytes: 1,
        ..Default::default()
    })
    .unwrap();
    assert_eq!(
        r.push("a", 0, parts[0].clone(), now).unwrap_err().category,
        ErrorCategory::Capacity
    );
    assert_eq!(r.buffered_bytes(), 0);

    let mut r = Reassembler::new(ReassemblyLimits {
        completed_cache_size: 1,
        ..Default::default()
    })
    .unwrap();
    for serial in 0..4 {
        for frame in self::parts(serial, &[1, 2], 1) {
            r.push("a", 0, frame, now).unwrap();
        }
    }
    assert_eq!(r.completed_groups(), 1);
    r.clear();
    assert_eq!(r.buffered_bytes(), 0);
}
