use jt808_protocol::{
    DecodeOptions, ErrorCategory, FrameDecoder, FrameHeader, HexBytes, PhoneNumber,
    ProtocolVersion, decode_datagram, decode_frame, encode_frame,
};

fn bytes(hex: &str) -> Vec<u8> {
    hex.parse::<HexBytes>().unwrap().into_bytes()
}
fn header(id: u16) -> FrameHeader {
    FrameHeader::new(
        ProtocolVersion::V2013,
        id,
        PhoneNumber::new("13800000001").unwrap(),
        1,
    )
}

#[test]
fn fixed_wire_samples_cover_data_and_checksum_escaping() {
    let expected = bytes("7E0002000001380000000100013B7E");
    assert_eq!(encode_frame(&header(2), &[]).unwrap(), expected);
    let parsed = decode_frame(&expected, DecodeOptions::default()).unwrap();
    assert_eq!(parsed.header.header.message_id, 2);
    assert!(parsed.body.as_bytes().is_empty());
    assert_eq!(parsed.header.header.version, None);
    assert_eq!(
        encode_frame(&header(0x0900), &[0x7d, 0x7e]).unwrap(),
        bytes("7E0900000201380000000100017D017D02317E")
    );
    assert_eq!(
        encode_frame(&header(0x0044), &[]).unwrap(),
        bytes("7E0044000001380000000100017D017E")
    );
    assert_eq!(
        encode_frame(&header(0x0047), &[]).unwrap(),
        bytes("7E0047000001380000000100017D027E")
    );
}

#[test]
fn every_stream_split_preserves_the_same_frame() {
    let wire = bytes("7E0900000201380000000100017D017D02317E");
    for split in 0..=wire.len() {
        let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
        let mut output = decoder.push(&wire[..split]);
        output.extend(decoder.push(&wire[split..]));
        assert_eq!(output.len(), 1, "split {split}");
        assert_eq!(output[0].as_ref().unwrap().body.as_bytes(), &[0x7d, 0x7e]);
        assert!(decoder.finish().is_none());
    }
}

#[test]
fn consecutive_frames_and_errors_resynchronize() {
    let good = bytes("7E0002000001380000000100013B7E");
    let mut bad = good.clone();
    bad[13] ^= 1;
    let input = [vec![0xaa, 0xbb], bad, good.clone(), good].concat();
    let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
    let frames = decoder.push(&input);
    assert_eq!(frames.len(), 3);
    assert_eq!(
        frames[0].as_ref().unwrap_err().category,
        ErrorCategory::InvalidChecksum
    );
    assert!(frames[1..].iter().all(Result::is_ok));
    assert_eq!(decoder.discarded_prefix_bytes, 2);
}

#[test]
fn malformed_escape_length_and_truncation_are_distinct() {
    let options = DecodeOptions::default();
    let mut length = bytes("7E0002000001380000000100013B7E");
    length[4] = 1;
    length[13] ^= 1;
    assert_eq!(
        decode_frame(&length, options).unwrap_err().category,
        ErrorCategory::InvalidLength
    );
    for input in ["7E7D7E", "7E7D037E", "7E007E007E"] {
        assert_eq!(
            decode_frame(&bytes(input), options).unwrap_err().category,
            ErrorCategory::InvalidEscape
        );
    }
    let incomplete = bytes("7E000200000138");
    assert_eq!(
        decode_frame(&incomplete, options).unwrap_err().category,
        ErrorCategory::IncompleteFrame
    );
    let mut decoder = FrameDecoder::new(options).unwrap();
    assert!(decoder.push(&incomplete).is_empty());
    assert_eq!(
        decoder.finish().unwrap().category,
        ErrorCategory::IncompleteFrame
    );
}

#[test]
fn capacity_is_bounded_and_udp_never_joins_datagrams() {
    let wire = bytes("7E0002000001380000000100013B7E");
    let options = DecodeOptions {
        max_wire_bytes: 14,
        ..Default::default()
    };
    assert_eq!(
        decode_frame(&wire, options).unwrap_err().category,
        ErrorCategory::Capacity
    );
    let mut decoder = FrameDecoder::new(options).unwrap();
    let oversize = [vec![0x7e], vec![1; 100_000]].concat();
    let output = decoder.push(&oversize);
    assert_eq!(output.len(), 1);
    assert!(decoder.buffered_len() <= 14);
    assert_eq!(
        output[0].as_ref().unwrap_err().category,
        ErrorCategory::Capacity
    );
    let first = decode_datagram(&wire[..7], DecodeOptions::default()).unwrap();
    assert_eq!(
        first[0].as_ref().unwrap_err().category,
        ErrorCategory::IncompleteFrame
    );
    let second = decode_datagram(&wire[7..], DecodeOptions::default()).unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(
        second[0].as_ref().unwrap_err().category,
        ErrorCategory::IncompleteFrame
    );
    assert!(decode_datagram(&[], DecodeOptions::default()).unwrap()[0].is_err());
}
