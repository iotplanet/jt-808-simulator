use jt808_protocol::{
    BcdDateTime, ByteReader, ErrorCategory, decode_bcd, decode_gbk, encode_gbk, encode_gbk_fixed,
};

#[test]
fn checked_big_endian_fields_do_not_advance_after_failure() {
    let mut input = ByteReader::new(&[0x12, 0x34, 0x01, 0x23, 0x45, 0x67, 0xff]);
    assert_eq!(input.u16("word").unwrap(), 0x1234);
    assert_eq!(input.u32("dword").unwrap(), 0x01234567);
    assert_eq!(
        input.take(usize::MAX, "overflow").unwrap_err().category,
        ErrorCategory::InvalidLength
    );
    assert_eq!(input.position(), 6);
    assert_eq!(input.u8("byte").unwrap(), 255);
    assert_eq!(
        input.u16("missing").unwrap_err().path.as_deref(),
        Some("missing")
    );
    input.finish("body").unwrap();
}

#[test]
fn gbk_uses_exact_bytes_and_never_replaces_or_truncates() {
    assert_eq!(encode_gbk("中文", 4).unwrap(), [0xd6, 0xd0, 0xce, 0xc4]);
    assert_eq!(decode_gbk(&[0xd6, 0xd0, 0xce, 0xc4]).unwrap(), "中文");
    assert_eq!(encode_gbk_fixed("中", 4).unwrap(), [0xd6, 0xd0, 0, 0]);
    assert_eq!(
        encode_gbk("中文", 3).unwrap_err().category,
        ErrorCategory::InvalidLength
    );
    assert_eq!(
        encode_gbk("😀", 100).unwrap_err().category,
        ErrorCategory::InvalidEncoding
    );
    assert_eq!(
        decode_gbk(&[0x81]).unwrap_err().category,
        ErrorCategory::InvalidEncoding
    );
}

#[test]
fn bcd_time_keeps_protocol_calendar_fields_without_timezone_conversion() {
    let time = BcdDateTime::new(2024, 2, 29, 12, 34, 56).unwrap();
    let expected = [0x24, 0x02, 0x29, 0x12, 0x34, 0x56];
    assert_eq!(time.encode(), expected);
    assert_eq!(BcdDateTime::decode(&expected).unwrap().hour(), 12);
    assert_eq!(
        serde_json::to_value(time).unwrap(),
        serde_json::json!({"year":2024,"month":2,"day":29,"hour":12,"minute":34,"second":56})
    );
    assert_eq!(
        BcdDateTime::new(2023, 2, 29, 12, 0, 0)
            .unwrap_err()
            .path
            .as_deref(),
        Some("time.day")
    );
    assert!(BcdDateTime::new(2100, 1, 1, 0, 0, 0).is_err());
    assert!(BcdDateTime::new(2024, 1, 1, 24, 0, 0).is_err());
    assert!(BcdDateTime::decode(&[0x24, 0x02, 0x2a, 0x12, 0x34, 0x56]).is_err());
    assert!(
        serde_json::from_value::<BcdDateTime>(
            serde_json::json!({"year":2024,"month":4,"day":31,"hour":0,"minute":0,"second":0})
        )
        .is_err()
    );
    assert!(decode_bcd(&[0xff]).is_err());
}
