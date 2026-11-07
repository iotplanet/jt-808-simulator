use jt808_client::{TerminalConfig, TransportConfig, TransportProtocol};
use jt808_protocol::{ErrorCategory, MessageBody, PhoneNumber, ProtocolVersion, read_document};
use jt808_scenario::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;

fn scene(steps: Value) -> Scenario {
    read_document(&json!({"formatVersion":1,"name":"test","steps":steps}).to_string()).unwrap()
}
fn prepare(steps: Value) -> jt808_protocol::Result<PreparedScenario> {
    prepare_scenario(&scene(steps), ProtocolVersion::V2013, BTreeMap::new())
}

#[test]
fn missing_fields_unknown_steps_and_unsupported_versions_fail_before_networking() {
    for step in [
        json!({"id":"bad","type":"shell"}),
        json!({"id":"bad","type":"send"}),
        json!({"id":"bad","type":"send","message":{"type":"authentication","data":{}}}),
    ] {
        let input = json!({"formatVersion":1,"name":"bad","steps":[step]}).to_string();
        match read_document::<Scenario>(&input) {
            Err(_) => {}
            Ok(source) => {
                assert!(prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).is_err())
            }
        }
    }
    let source = scene(
        json!([{"id":"batch","type":"send","message":{"type":"batchLocation","data":{"kind":"normal","records":[]}}}]),
    );
    let error = prepare_scenario(&source, ProtocolVersion::V2011, BTreeMap::new()).unwrap_err();
    assert_eq!(error.category, ErrorCategory::UnsupportedMessage);
    assert!(error.path.unwrap().starts_with("steps[0].message"));
    assert!(prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).is_ok());
    assert!(prepare_scenario(&source, ProtocolVersion::V2019, BTreeMap::new()).is_ok());
}

#[test]
fn forward_duplicate_and_out_of_scope_references_are_rejected() {
    for steps in [
        json!([{"id":"wait","type":"wait","request":"missing","timeout":"1s"}]),
        json!([{"id":"same","type":"connect"},{"id":"same","type":"disconnect"}]),
        json!([{"id":"loop","type":"loop","count":1,"steps":[{"id":"inside","type":"send","message":{"type":"heartbeat"}}]},{"id":"outside","type":"wait","request":"inside","timeout":"1s"}]),
        json!([{"id":"wait","type":"waitState","state":"pretendOnline","timeout":"1s"}]),
        json!([{"id":"period","type":"periodic","interval":"0s","steps":[]}]),
    ] {
        assert!(prepare(steps).is_err());
    }
    let prepared=prepare(json!([{"id":"loop","type":"loop","count":2,"steps":[{"id":"timer","type":"periodic","interval":"1s","steps":[{"id":"heartbeat","type":"send","message":{"type":"heartbeat"}}]}]}])).unwrap();
    assert_eq!(prepared.source().steps[0].id, "loop");
}

#[test]
fn aliases_may_repeat_but_requests_still_reference_unique_step_ids() {
    let steps = json!([
        {"id":"loop","alias":"重复中文别名","type":"loop","count":2,"steps":[
            {"id":"heartbeat","alias":"重复中文别名","type":"send","message":{"type":"heartbeat"}},
            {"id":"response","alias":"重复中文别名","type":"wait","request":"heartbeat","timeout":"1s"}
        ]}
    ]);
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        let source = scene(steps.clone());
        let prepared = prepare_scenario(&source, version, BTreeMap::new()).unwrap();
        assert_eq!(prepared.source(), &source);
    }
    let mut invalid = steps;
    invalid[0]["steps"][1]["request"] = json!("重复中文别名");
    assert!(prepare(invalid).is_err());
}

#[test]
fn bindings_check_shape_names_pointer_syntax_and_known_values() {
    let message = json!({"type":"authentication","data":{"authenticationCode":""}});
    for bindings in [
        json!({"/data/authenticationCode":"missing"}),
        json!({"data/authenticationCode":"code"}),
        json!({"/data/missing":"code"}),
        json!({"/data/authenticationCode~2":"code"}),
        json!({"/type":"code"}),
    ] {
        let mut source =
            scene(json!([{"id":"auth","type":"send","message":message,"bindings":bindings}]));
        source.variables.insert("code".into(), json!("abc"));
        assert!(prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).is_err());
    }
    let mut source = scene(
        json!([{"id":"auth","type":"send","message":message,"bindings":{"/data/authenticationCode":"code"}}]),
    );
    source.variables.insert("code".into(), json!(123));
    assert!(prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).is_err());
    source.variables.insert("code".into(), json!("abc"));
    assert!(prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).is_ok());
    source
        .variables
        .insert("terminal.phoneNumber".into(), json!("1"));
    assert!(prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).is_err());
}

#[test]
fn extracted_variables_are_declared_in_scope_and_resolve_to_actual_runtime_types() {
    let source = scene(json!([
        {"id":"request","type":"send","message":{"type":"heartbeat"}},
        {"id":"extract","type":"extract","request":"request","path":"/body/data/result","variable":"result"},
        {"id":"ack","type":"send","message":{"type":"terminalAck","data":{"replySerialNumber":0,"replyMessageId":2,"result":0}},"bindings":{"/data/result":"result"}}
    ]));
    let prepared = prepare_scenario(&source, ProtocolVersion::V2013, BTreeMap::new()).unwrap();
    assert!(!prepared.variables().contains_key("result"));
    let StepAction::Send { message, bindings } = &source.steps[2].action else {
        panic!()
    };
    let actual = resolve_message(
        message,
        bindings,
        &BTreeMap::from([("result".into(), json!(3))]),
        ProtocolVersion::V2013,
        "steps[2]",
    )
    .unwrap();
    let MessageBody::TerminalAck(ack) = actual else {
        panic!()
    };
    assert_eq!(ack.result, 3);
    assert!(
        resolve_message(
            message,
            bindings,
            &BTreeMap::from([("result".into(), json!("wrong-type"))]),
            ProtocolVersion::V2013,
            "steps[2]"
        )
        .is_err()
    );
}

#[test]
fn terminal_builtins_keep_twenty_digit_phone_and_seed_as_strings() {
    let config = TerminalConfig::new(
        ProtocolVersion::V2019,
        PhoneNumber::new("99999999999999999999").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, "127.0.0.1:1".parse().unwrap()),
    );
    let generation = GenerationConfig {
        seed: Some("18446744073709551615".into()),
        ..Default::default()
    };
    let variables = terminal_variables(&config, &generation).unwrap();
    assert_eq!(
        variables["terminal.phoneNumber"],
        json!("99999999999999999999")
    );
    assert_eq!(variables["generation.seed"], json!("18446744073709551615"));
    let message = json!({"type":"position","data":config.initial_data.position});
    let source = scene(
        json!([{"id":"position","type":"send","message":message,"bindings":{"/data":"terminal.position"}}]),
    );
    assert!(prepare_scenario(&source, ProtocolVersion::V2019, variables).is_ok());
}
