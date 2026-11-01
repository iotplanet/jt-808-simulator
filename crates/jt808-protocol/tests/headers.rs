use jt808_protocol::{
    ErrorCategory, FrameHeader, HexBytes, PacketInfo, PhoneNumber, ProtocolVersion, WireFormat,
    decode_header, encode_header,
};

fn bytes(hex: &str) -> Vec<u8> {
    hex.parse::<HexBytes>().unwrap().into_bytes()
}

#[test]
fn legacy_bytes_do_not_identify_a_specific_message_body_version() {
    let expected = bytes("0200001C013800000001FFFF");
    for version in [ProtocolVersion::V2011, ProtocolVersion::V2013] {
        let header = FrameHeader::new(
            version,
            0x0200,
            PhoneNumber::new("13800000001").unwrap(),
            u16::MAX,
        );
        assert_eq!(encode_header(&header, 28).unwrap(), expected);
        let parsed = decode_header(&expected, Some(version)).unwrap();
        assert_eq!(parsed.header.version, Some(version));
        assert_eq!(parsed.body_length, 28);
        assert_eq!(parsed.header_length, 12);
        assert_eq!(parsed.header.serial_number, u16::MAX);
    }
    let unconfigured = decode_header(&expected, None).unwrap();
    assert_eq!(unconfigured.wire_format, WireFormat::Legacy);
    assert_eq!(unconfigured.header.version, None);
    assert_eq!(unconfigured.header.phone_number.as_str(), "013800000001");
    assert_eq!(
        decode_header(&expected, Some(ProtocolVersion::V2019))
            .unwrap_err()
            .category,
        ErrorCategory::VersionConflict
    );
}

#[test]
fn modern_header_keeps_twenty_digits_and_subpacket_fields() {
    let mut header = FrameHeader::new(
        ProtocolVersion::V2019,
        0x0704,
        PhoneNumber::new("99999999999999999999").unwrap(),
        0x7d7e,
    );
    header.packet = Some(PacketInfo { total: 3, index: 2 });
    let expected = bytes("070463FF01999999999999999999997D7E00030002");
    assert_eq!(encode_header(&header, 1023).unwrap(), expected);
    let parsed = decode_header(&expected, None).unwrap();
    assert_eq!(parsed.header, header);
    assert_eq!(parsed.header_length, 21);
    assert_eq!(parsed.body_length, 1023);
    assert_eq!(parsed.wire_format, WireFormat::Version2019);
    assert_eq!(
        decode_header(&expected, Some(ProtocolVersion::V2013))
            .unwrap_err()
            .category,
        ErrorCategory::VersionConflict
    );
}

#[test]
fn malformed_headers_are_bounded_and_explain_the_field() {
    let valid = bytes("000200000138000000010001");
    for length in 0..valid.len() {
        assert_eq!(
            decode_header(&valid[..length], None).unwrap_err().category,
            ErrorCategory::IncompleteFrame
        );
    }
    let mut invalid = valid.clone();
    invalid[4] = 0xfa;
    assert_eq!(
        decode_header(&invalid, None).unwrap_err().path.as_deref(),
        Some("header.phoneNumber")
    );
    let mut header = FrameHeader::new(
        ProtocolVersion::V2013,
        2,
        PhoneNumber::new("13800000001").unwrap(),
        1,
    );
    assert_eq!(
        encode_header(&header, 1024).unwrap_err().category,
        ErrorCategory::InvalidLength
    );
    header.packet = Some(PacketInfo { total: 1, index: 2 });
    assert_eq!(
        encode_header(&header, 0).unwrap_err().path.as_deref(),
        Some("header.packet")
    );
    header.packet = None;
    header.encryption = 8;
    assert!(encode_header(&header, 0).is_err());
    header.encryption = 0;
    header.version = None;
    assert!(encode_header(&header, 0).is_err());
}
