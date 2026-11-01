use jt808_protocol::*;
use jt808_testkit::*;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use xtream_adapter::*;

const WIRE: &str = "7E000200000000000000010007047E";
fn field(name: &str, value: Value, hex: &str) -> Value {
    json!({"kind":"FIELD","name":name,"status":"SUCCESS","value":value,"hex":hex,"children":[]})
}
fn decoded() -> Value {
    json!({"single":{"rawHexString":WIRE,"escapedHexString":WIRE,"details":{"direction":"DECODE","diagnostics":[],"root":{"name":"root","status":"SUCCESS","children":[
        {"name":"header","status":"SUCCESS","children":[
            field("messageId",json!(2),"0002"),field("messageBodyProps",json!(0),"0000"),field("terminalId",json!("000000000001"),"000000000001"),field("serialNo",json!(7),"0007")
        ]},
        {"name":"body","status":"SUCCESS","children":[],"hex":""}
    ]}}}})
}
fn options() -> Value {
    json!({"classMetadata":[{"targetClass":"test.BuiltinMessage0002","messageId":2}]})
}
fn encoded() -> Value {
    json!([{"rawHexString":WIRE,"escapedHexString":WIRE,"details":{"root":{"status":"SUCCESS"},"diagnostics":[]}}])
}
fn message() -> CodecMessage {
    CodecMessage {
        header: FrameHeader::new(ProtocolVersion::V2013, 2, PhoneNumber::new("1").unwrap(), 7),
        body: MessageBody::Heartbeat,
        max_body_bytes_per_frame: 1023,
    }
}
async fn server(
    responses: Vec<Value>,
) -> (
    String,
    Arc<Mutex<Vec<(String, Value)>>>,
    tokio::task::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let saved = requests.clone();
    let task = tokio::spawn(async move {
        for response in responses {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let body_at = loop {
                let mut buffer = [0; 4096];
                let size = stream.read(&mut buffer).await.unwrap();
                assert!(size > 0);
                bytes.extend(&buffer[..size]);
                if let Some(index) = bytes.windows(4).position(|v| v == b"\r\n\r\n") {
                    break index + 4;
                }
            };
            let headers = String::from_utf8(bytes[..body_at].to_vec()).unwrap();
            let length = headers
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            while bytes.len() < body_at + length {
                let mut buffer = [0; 4096];
                let size = stream.read(&mut buffer).await.unwrap();
                assert!(size > 0);
                bytes.extend(&buffer[..size]);
            }
            let body = if length == 0 {
                Value::Null
            } else {
                serde_json::from_slice(&bytes[body_at..body_at + length]).unwrap()
            };
            saved
                .lock()
                .unwrap()
                .push((headers.lines().next().unwrap().into(), body));
            let text = response.to_string();
            stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",text.len()).as_bytes()).await.unwrap();
        }
    });
    (url, requests, task)
}
#[tokio::test]
async fn fixed_http_trace_completes_both_directions_without_local_reference_decoding() {
    let (url, requests, server) = server(vec![options(), encoded(), decoded(), decoded()]).await;
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: url,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let report = compare(
        Some(&reference),
        ComparisonRequest {
            format_version: FormatVersion,
            message: message(),
            fixture: None,
        },
        &ComparisonOptions::default(),
    )
    .await
    .unwrap();
    assert_eq!(report.status, ComparisonStatus::Equal, "{report:?}");
    assert!(
        report
            .paths
            .iter()
            .all(|p| p.reference_original.is_some() || p.path == ComparisonPath::ReassembledFields)
    );
    let request = requests.lock().unwrap()[1].clone();
    assert!(
        request
            .0
            .contains("/dashboard-api/jt808/v1/codec/encode-with-entity")
    );
    assert_eq!(request.1["terminalId"], "000000000001");
    assert_eq!(request.1["flowId"], 7);
    assert_eq!(requests.lock().unwrap()[2].1["hexString"][0], WIRE);
    server.await.unwrap();
}
#[tokio::test]
async fn http_success_with_trace_error_or_missing_fields_is_reference_failure_and_retains_evidence()
{
    for malformed in [
        {
            let mut v = decoded();
            v["single"]["details"]["root"]["status"] = json!("ERROR");
            v
        },
        {
            let mut v = decoded();
            v["single"]["details"]["diagnostics"] = json!([{"message":"independent decode error"}]);
            v
        },
        json!({"single":{"details":{"root":{"status":"SUCCESS","children":[]}}}}),
    ] {
        let (url, _, server) = server(vec![options(), malformed.clone()]).await;
        let reference = XtreamReference::new(
            XtreamConfig {
                base_url: url,
                ..Default::default()
            },
            None,
        )
        .unwrap();
        let error = reference
            .decode(
                &CodecEncoded {
                    frames: vec![WIRE.parse().unwrap()],
                },
                ProtocolVersion::V2013,
            )
            .await
            .unwrap_err();
        assert_eq!(error.category, ErrorCategory::ReferenceUnavailable);
        let saved = error.raw_hex.unwrap().parse::<HexBytes>().unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(saved.as_bytes()).unwrap(),
            malformed
        );
        server.await.unwrap();
    }
}
#[tokio::test]
async fn legacy_inference_is_unobservable_unless_the_reference_exposes_it_and_never_forced() {
    let mut actual = decoded();
    actual["single"]["detectedVersion"] = json!("VERSION_2013");
    let (url, requests, server) = server(vec![options(), decoded(), actual]).await;
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: url,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let frames = CodecEncoded {
        frames: vec![WIRE.parse().unwrap()],
    };
    let unknown = reference
        .decode(&frames, ProtocolVersion::V2011)
        .await
        .unwrap();
    assert_eq!(unknown.observed_version, None);
    assert!(
        unknown
            .limitations
            .iter()
            .any(|l| l.contains("unobservable") || l.contains("does not expose"))
    );
    let known = reference
        .decode(&frames, ProtocolVersion::V2011)
        .await
        .unwrap();
    assert_eq!(known.observed_version, Some(ProtocolVersion::V2013));
    assert_eq!(known.value.header.version, Some(ProtocolVersion::V2013));
    assert!(requests.lock().unwrap()[1].1.get("version").is_none());
    server.await.unwrap();
}
#[tokio::test]
async fn constructing_disabled_adapter_does_not_probe_and_timeouts_are_classified() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: format!("http://{}", listener.local_addr().unwrap()),
            timeout_ms: 30,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(10), listener.accept())
            .await
            .is_err()
    );
    let request = tokio::spawn(async move { reference.capabilities().await });
    let (_stream, _) = listener.accept().await.unwrap();
    let error = request.await.unwrap().unwrap_err();
    assert_eq!(error.category, ErrorCategory::ReferenceUnavailable);
    assert!(error.message.contains("timed out"));
}

const BATCH_WIRE: &str = "7E0704404201000000000138000000017D017D02000200001C000000010000000C000F4240001E8480000A007B005A240229123456001F000000010000000C000F4240001E8480000A007B005A2402291234563101050F7E";
const POSITION_HEX: &str = "000000010000000C000F4240001E8480000A007B005A240229123456";
fn location(extras: &str, speed: u16) -> Value {
    let mut extra = field(
        "extraItems",
        json!({"49":5}),
        &format!("{POSITION_HEX}{extras}"),
    );
    extra["byteStart"] = json!(28);
    extra["byteEnd"] = json!(28 + extras.len() / 2);
    let mut entries = Vec::new();
    let bytes = extras.parse::<HexBytes>().unwrap();
    let mut offset = 0;
    while offset < bytes.as_bytes().len() {
        let end = offset + 2 + bytes.as_bytes()[offset + 1] as usize;
        entries.push(json!({"kind":"MAP_ENTRY","status":"SUCCESS","hex":HexBytes::from(bytes.as_bytes()[offset..end].to_vec())}));
        offset = end;
    }
    extra["children"] = json!(entries);
    json!({"name":"locationData","kind":"NESTED_FIELD","status":"SUCCESS","hex":format!("{POSITION_HEX}{extras}"),"children":[
        field("alarmFlag",json!(1),"00000001"),field("status",json!(12),"0000000C"),
        field("latitude",json!(1_000_000),"000F4240"),field("longitude",json!(2_000_000),"001E8480"),
        field("altitude",json!(10),"000A"),field("speed",json!(speed),"007B"),field("direction",json!(90),"005A"),
        field("time",json!("2024-02-29 12:34:56"),"240229123456"),extra
    ]})
}
// Fixed response shaped after Jt808DashboardDebugMessage, BuiltinMessage0704 and
// CodecTracker's COLLECTION_ITEM scopes. It is controlled input, not captured Java evidence.
fn batch_trace(speed: u16) -> Value {
    json!({"single":{"details":{"diagnostics":[],"root":{"status":"SUCCESS","children":[
        {"name":"header","status":"SUCCESS","children":[
            field("messageId",json!(1796),"0704"),field("messageBodyProps",json!(0x4042),"4042"),
            field("protocolVersion",json!(1),"01"),field("terminalId",json!("00000000013800000001"),"00000000013800000001"),field("serialNo",json!(32126),"7D7E")
        ]},
        {"name":"body","status":"SUCCESS","hex":format!("000200001C{POSITION_HEX}001F{POSITION_HEX}310105"),"children":[
            field("count",json!(2),"0002"),field("type",json!(0),"00"),
            {"name":"itemList","kind":"COLLECTION","status":"SUCCESS","children":[
                {"name":"itemList[0]","kind":"COLLECTION_ITEM","status":"SUCCESS","children":[{"name":"itemList","kind":"NESTED_FIELD","status":"SUCCESS","children":[location("",123)]}]},
                {"name":"itemList[1]","kind":"COLLECTION_ITEM","status":"SUCCESS","children":[{"name":"itemList","kind":"NESTED_FIELD","status":"SUCCESS","children":[location("310105",speed)]}]}
            ]}
        ]}
    ]}}}})
}
#[tokio::test]
async fn nested_batch_fields_come_from_reference_trace_and_keep_real_differences() {
    let options =
        json!({"classMetadata":[{"targetClass":"test.BuiltinMessage0704","messageId":1796}]});
    let (url, _, server) = server(vec![options, batch_trace(123), batch_trace(124)]).await;
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: url,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let frames = CodecEncoded {
        frames: vec![BATCH_WIRE.parse().unwrap()],
    };
    let first = reference
        .decode(&frames, ProtocolVersion::V2019)
        .await
        .unwrap();
    let second = reference
        .decode(&frames, ProtocolVersion::V2019)
        .await
        .unwrap();
    assert_eq!(first.observed_version, Some(ProtocolVersion::V2019));
    let MessageBody::BatchLocation(batch) = first.value.body else {
        panic!("batch expected")
    };
    assert_eq!(batch.records.len(), 2);
    assert_eq!(batch.records[1].latitude, 1_000_000);
    assert_eq!(batch.records[1].speed, 123);
    assert_eq!(
        batch.records[1].extras,
        vec![LocationExtra {
            id: 49,
            value: vec![5].into()
        }]
    );
    let MessageBody::BatchLocation(batch) = second.value.body else {
        panic!("batch expected")
    };
    assert_eq!(
        batch.records[1].speed, 124,
        "must not substitute locally decoded speed 123"
    );
    server.await.unwrap();
}
#[tokio::test]
async fn position_raw_tlvs_preserve_duplicate_unknown_ids_and_order() {
    let mut original = batch_trace(123);
    let root = &mut original["single"]["details"]["root"]["children"];
    root[0]["children"][0] = field("messageId", json!(512), "0200");
    let mut body = location("F001AA310105F002BBCC", 123);
    body["name"] = json!("body");
    root[1] = body;
    let position_wire = "7E0200403A01000000000138000000017D017D02000000010000000C000F4240001E8480000A007B005A24022912345601040000007B020200640302007B30011F310108E0027D017D020104000000019F7E";
    let (url, _, server) = server(vec![
        json!({"classMetadata":[{"targetClass":"test.BuiltinMessage0200","messageId":512}]}),
        original,
    ])
    .await;
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: url,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let result = reference
        .decode(
            &CodecEncoded {
                frames: vec![position_wire.parse().unwrap()],
            },
            ProtocolVersion::V2019,
        )
        .await
        .unwrap();
    let MessageBody::Position(position) = result.value.body else {
        panic!("position expected")
    };
    assert_eq!(
        position.extras,
        vec![
            LocationExtra {
                id: 240,
                value: vec![0xAA].into()
            },
            LocationExtra {
                id: 49,
                value: vec![5].into()
            },
            LocationExtra {
                id: 240,
                value: vec![0xBB, 0xCC].into()
            }
        ]
    );
    server.await.unwrap();
}
#[tokio::test]
async fn unexpected_reference_fragmentation_is_unsupported_with_original_evidence() {
    let tracker = encoded()[0].clone();
    let (url, _, server) = server(vec![options(), json!([tracker, tracker])]).await;
    let reference = XtreamReference::new(
        XtreamConfig {
            base_url: url,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let error = reference.encode(&message()).await.unwrap_err();
    assert_eq!(error.category, ErrorCategory::UnsupportedMessage);
    assert!(error.raw_hex.is_some());
    server.await.unwrap();
}
