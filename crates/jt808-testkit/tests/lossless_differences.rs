use jt808_protocol::*;
use jt808_testkit::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[test]
fn declared_hex_enum_and_exact_unit_rules_preserve_both_original_representations() {
    let left = json!({"header":{"phoneNumber":"00000000000000000001"},"body":{"kind":"blindArea","records":[{"speed":123,"extras":[{"id":225,"value":"7D7E"}]}]}});
    let right = json!({"header":{"phoneNumber":"00000000000000000001"},"body":{"kind":1,"records":[{"speed":"12.3","extras":[{"id":225,"value":"7d 7e"}]}]}});
    let rules = vec![
        NormalizationRule::Enum {
            path: "/body/kind".into(),
            values: BTreeMap::from([("1".into(), json!("blindArea"))]),
        },
        NormalizationRule::Scale {
            path: "/body/records/0/speed".into(),
            multiplier: 10,
            divisor: 1,
        },
        NormalizationRule::Hex {
            path: "/body/records/0/extras/0/value".into(),
        },
    ];
    let comparison = compare_fields(&left, &right, &[], &rules, 100).unwrap();
    assert!(comparison.equal);
    assert_eq!(comparison.right.original, right);
    assert_eq!(comparison.right.normalized, left);
    assert_eq!(comparison.right.rules, rules);
    let saved = serde_json::to_string(&comparison).unwrap();
    assert_eq!(
        serde_json::from_str::<FieldComparison>(&saved).unwrap(),
        comparison
    );
}

#[test]
fn exact_decimal_conversion_never_rounds_or_loses_large_integer_text() {
    let rule = NormalizationRule::Scale {
        path: "/speed".into(),
        multiplier: 10,
        divisor: 1,
    };
    assert_eq!(
        normalize(&json!({"speed":12.3}), std::slice::from_ref(&rule))
            .unwrap()
            .normalized["speed"],
        123
    );
    assert_eq!(
        normalize(&json!({"speed":"1.23e1"}), std::slice::from_ref(&rule))
            .unwrap()
            .normalized["speed"],
        123
    );
    for value in [json!("12.35"), json!("1e400"), json!({"wrong":"type"})] {
        assert!(normalize(&json!({"speed":value}), std::slice::from_ref(&rule)).is_err());
    }
    // Retain the exact JSON lexeme: parsing via f64 would incorrectly collapse this to 123.
    let precise: Value = serde_json::from_str("{\"speed\":123.000000000000000000001}").unwrap();
    assert!(
        normalize(
            &precise,
            &[NormalizationRule::Scale {
                path: "/speed".into(),
                multiplier: 1,
                divisor: 1
            }]
        )
        .is_err()
    );
    let max = normalize(
        &json!({"speed":"18446744073709551615"}),
        &[NormalizationRule::Scale {
            path: "/speed".into(),
            multiplier: 1,
            divisor: 1,
        }],
    )
    .unwrap();
    assert_eq!(max.normalized["speed"].as_u64(), Some(u64::MAX));
}

#[test]
fn phones_unknown_order_and_real_position_values_are_not_normalized_away() {
    let left = json!({"header":{"phoneNumber":"0001"},"body":{"records":[{"speed":123,"extras":[{"id":225,"value":"01"},{"id":226,"value":"02"}]}]}});
    let right = json!({"header":{"phoneNumber":"1"},"body":{"records":[{"speed":124,"extras":[{"id":226,"value":"02"},{"id":225,"value":"01"}]}]}});
    let comparison = compare_fields(&left, &right, &[], &[], 100).unwrap();
    assert!(!comparison.equal);
    assert!(
        comparison
            .differences
            .iter()
            .any(|difference| difference.path == "/header/phoneNumber")
    );
    assert!(
        comparison
            .differences
            .iter()
            .any(|difference| difference.path == "/body/records/0/speed")
    );
    assert!(
        comparison
            .differences
            .iter()
            .any(|difference| difference.path == "/body/records/0/extras/0/id")
    );
    assert!(
        normalize(
            &left,
            &[NormalizationRule::Scale {
                path: "/header/phoneNumber".into(),
                multiplier: 1,
                divisor: 1
            }]
        )
        .is_err()
    );
}

#[test]
fn missing_null_nested_paths_and_bounded_details_remain_lossless() {
    let left = json!({"a/b~c":null,"records":[1,2,3]});
    let right = json!({"records":[1,3]});
    let full = compare_fields(&left, &right, &[], &[], 100).unwrap();
    let null = full
        .differences
        .iter()
        .find(|difference| difference.path == "/a~1b~0c")
        .unwrap();
    assert_eq!(null.left_original, ObservedValue::Present(Value::Null));
    assert_eq!(null.right_original, ObservedValue::Missing);
    let roundtrip: FieldComparison =
        serde_json::from_str(&serde_json::to_string(&full).unwrap()).unwrap();
    assert_eq!(roundtrip, full);
    let limited = compare_fields(&left, &right, &[], &[], 1).unwrap();
    assert!(!limited.equal);
    assert_eq!(limited.differences.len(), 1);
    assert_eq!(limited.dropped_differences, 2);
    let none = compare_fields(&left, &right, &[], &[], 0).unwrap();
    assert!(!none.equal);
    assert!(none.differences.is_empty());
    assert_eq!(none.dropped_differences, 3);
}

#[test]
fn byte_ranges_are_half_open_and_expose_insertions_and_clipped_detail_counts() {
    let comparison = compare_bytes(&[0, 1, 2, 3, 4, 5], &[0, 9, 2, 8, 4], 10);
    assert!(!comparison.equal);
    assert_eq!(comparison.differences.len(), 3);
    assert_eq!(
        comparison.differences[0].left_range,
        ByteRange { start: 1, end: 2 }
    );
    assert_eq!(
        comparison.differences[2].left_range,
        ByteRange { start: 5, end: 6 }
    );
    assert_eq!(
        comparison.differences[2].right_range,
        ByteRange { start: 5, end: 5 }
    );
    assert!(comparison.differences[2].right_hex.as_bytes().is_empty());
    assert_eq!(
        compare_bytes(&[0, 1, 2, 3, 4, 5], &[0, 9, 2, 8, 4], 1).dropped_differences,
        2
    );
    assert!(!compare_bytes(&[1], &[2], 0).equal);
}

#[test]
fn undeclared_or_invalid_normalization_is_an_error_instead_of_a_false_match() {
    let value = json!({"value":"7D7E"});
    for rules in [
        vec![NormalizationRule::Hex {
            path: "/missing".into(),
        }],
        vec![NormalizationRule::Hex {
            path: "/value~2".into(),
        }],
        vec![
            NormalizationRule::Hex {
                path: "/value".into(),
            },
            NormalizationRule::Hex {
                path: "/value".into(),
            },
        ],
        vec![NormalizationRule::Enum {
            path: "/value".into(),
            values: BTreeMap::new(),
        }],
        vec![NormalizationRule::Scale {
            path: "/value".into(),
            multiplier: 1,
            divisor: 0,
        }],
    ] {
        assert!(normalize(&value, &rules).is_err());
    }
}
