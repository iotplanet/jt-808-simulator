use jt808_protocol::{
    ErrorCategory, FormatVersion, HexBytes, PhoneNumber, ProtocolVersion, SimulatorError,
};

#[test]
fn phone_strings_preserve_padding_and_twenty_digit_values() {
    for input in ["00013800000001", "99999999999999999999"] {
        let json = format!("\"{input}\"");
        let phone: PhoneNumber = serde_json::from_str(&json).unwrap();
        assert_eq!(phone.as_str(), input);
        assert_eq!(serde_json::to_string(&phone).unwrap(), json);
    }
    assert!(serde_json::from_str::<PhoneNumber>("13800000001").is_err());
    for input in [
        "",
        "１２３",
        "+13800000001",
        "1e10",
        "999999999999999999999",
    ] {
        assert!(PhoneNumber::new(input).is_err(), "accepted {input:?}");
    }
}

#[test]
fn phone_encoding_is_version_specific_and_logical_identity_is_shared() {
    let input = PhoneNumber::new("13800000001").unwrap();
    assert_eq!(
        input.encoded(ProtocolVersion::V2011).unwrap(),
        "013800000001"
    );
    assert_eq!(
        input.encoded(ProtocolVersion::V2019).unwrap(),
        "00000000013800000001"
    );
    let filled = PhoneNumber::new("00000000013800000001").unwrap();
    assert_eq!(input.logical(), filled.logical());
    assert_eq!(
        filled.encoded(ProtocolVersion::V2013).unwrap_err().category,
        ErrorCategory::InvalidField
    );
    assert_eq!(PhoneNumber::new("000").unwrap().logical(), "0");
}

#[test]
fn hex_has_byte_exact_serialization_and_locatable_errors() {
    let data: HexBytes = "7e 7d\n01 FF".parse().unwrap();
    assert_eq!(data.as_bytes(), &[0x7e, 0x7d, 0x01, 0xff]);
    assert_eq!(serde_json::to_string(&data).unwrap(), "\"7E7D01FF\"");
    assert_eq!(
        "7".parse::<HexBytes>().unwrap_err().category,
        ErrorCategory::InvalidLength
    );
    assert_eq!(
        "7Z".parse::<HexBytes>().unwrap_err().path.as_deref(),
        Some("hex[1]")
    );
    assert!(serde_json::from_str::<HexBytes>("[126,125]").is_err());
}

#[test]
fn unsupported_format_versions_are_rejected_on_deserialization() {
    assert_eq!(serde_json::to_string(&FormatVersion).unwrap(), "1");
    assert!(serde_json::from_str::<FormatVersion>("1").is_ok());
    for value in ["0", "2", "\"1\"", "-1", "1.5"] {
        assert!(serde_json::from_str::<FormatVersion>(value).is_err());
    }
}

#[test]
fn errors_keep_category_field_and_original_bytes() {
    let error = SimulatorError::new(ErrorCategory::InvalidChecksum, "checksum mismatch")
        .at("frame.checksum")
        .with_raw(&[0x7e, 0x01]);
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({
            "category": "invalidChecksum", "message": "checksum mismatch", "path": "frame.checksum", "rawHex": "7E01"
        })
    );
}
