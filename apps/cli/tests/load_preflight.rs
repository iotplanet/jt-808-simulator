use serde_json::Value;
use std::{
    net::TcpListener,
    path::PathBuf,
    process::{Command, Output},
    time::Duration,
};

fn cli(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_jt808-simulator"))
        .args(args)
        .output()
        .unwrap()
}
fn json(output: &Output) -> Value {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}
fn profile() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples/mixed-profile.json")
}

#[test]
fn continuous_preview_keeps_original_profile_duration_and_allows_a_longer_ramp() {
    let output = json(&cli(&[
        "load",
        "--profile",
        profile().to_str().unwrap(),
        "--continuous",
        "--ramp-up",
        "2h",
        "--dry-run",
    ]));
    assert_eq!(output["effectiveConfig"]["duration"], "10s");
    assert_eq!(output["effectiveConfig"]["rampUp"], "2h");
    assert_eq!(output["executionPolicy"]["duration"]["mode"], "continuous");
    assert_eq!(output["executionPolicy"]["reconnect"]["mode"], "continuous");
    assert_eq!(output["networkOpened"], false);
    assert_eq!(
        cli(&[
            "load",
            "--profile",
            profile().to_str().unwrap(),
            "--ramp-up",
            "2h",
            "--dry-run"
        ])
        .status
        .code(),
        Some(2)
    );
    assert_eq!(
        cli(&["load", "--continuous", "--duration", "1s", "--dry-run"])
            .status
            .code(),
        Some(2)
    );
}

#[test]
fn repeated_groups_dry_run_outputs_all_versions_encoded_intervals_and_sources() {
    let output = cli(&[
        "load",
        "--dry-run",
        "--host",
        "unresolvable.test.invalid",
        "--group",
        "version=2011,range=13800000001-13800000999,count=30",
        "--group",
        "version=2013,range=13900000001-13900000999,count=30",
        "--group",
        "version=2019,range=15800000001-15800000999,count=40",
    ]);
    let output = json(&output);
    assert_eq!(output["plan"]["totalTerminals"], 100);
    assert_eq!(output["plan"]["groups"].as_array().unwrap().len(), 3);
    assert_eq!(
        output["plan"]["groups"][2]["allocated"]["end"],
        "15800000040"
    );
    assert_eq!(
        output["plan"]["groups"][2]["encodedFirst"],
        "00000000015800000001"
    );
    assert_eq!(output["origins"]["server.host"]["source"], "commandLine");
    assert_eq!(output["origins"]["server.port"]["source"], "default");
    assert_eq!(output["networkOpened"], false);
}
#[test]
fn command_line_groups_replace_profile_and_missing_values_keep_file_provenance() {
    let output = json(&cli(&[
        "load",
        "--dry-run",
        "--profile",
        profile().to_str().unwrap(),
        "--host",
        "localhost",
        "--group",
        "name=upper,version=2019,range=99999999999999999990-99999999999999999999,count=10",
    ]));
    assert_eq!(output["plan"]["totalTerminals"], 10);
    assert_eq!(
        output["plan"]["groups"][0]["encodedLast"],
        "99999999999999999999"
    );
    assert_eq!(output["effectiveConfig"]["server"]["port"], 3927);
    assert_eq!(output["origins"]["groups"]["source"], "commandLine");
    assert_eq!(output["origins"]["server.port"]["source"], "file");
    assert_eq!(
        output["plan"]["groups"][0]["scenario"],
        "scenarios/connection-smoke.json"
    );
}
#[test]
fn invalid_capacity_cross_version_overlap_and_incompatible_scene_exit_two() {
    for args in [
        vec![
            "load",
            "--dry-run",
            "--group",
            "version=2013,range=1-10,count=11",
        ],
        vec![
            "load",
            "--dry-run",
            "--group",
            "version=2011,range=000000000001-000000000010,count=2",
            "--group",
            "version=2019,range=00000000000000000002-00000000000000000002,count=1",
        ],
        vec![
            "load",
            "--dry-run",
            "--group",
            "version=2013,range=100-200,count=1",
            "--group",
            "version=2011,range=300-400,count=1,scenario=builtin:batch-location-normal",
        ],
        vec![
            "load",
            "--dry-run",
            "--scenario",
            "missing-file.json",
            "--group",
            "version=2013,range=1-10,count=1",
        ],
    ] {
        let output = cli(&args);
        assert_eq!(
            output.status.code(),
            Some(2),
            "{}",
            String::from_utf8_lossy(&output.stdout)
        );
        assert!(output.stdout.is_empty());
        assert!(!output.stderr.is_empty());
    }
}
#[test]
fn neither_valid_nor_invalid_previews_open_target_endpoints() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    let output = cli(&[
        "load",
        "--dry-run",
        "--port",
        &port,
        "--group",
        "version=2013,range=1-10,count=1",
    ]);
    json(&output);
    let output = cli(&[
        "load",
        "--dry-run",
        "--port",
        &port,
        "--group",
        "version=2013,range=1-10,count=1",
        "--group",
        "version=2011,range=100-200,count=1,scenario=builtin:batch-location-blind",
    ]);
    assert_eq!(output.status.code(), Some(2));
    std::thread::sleep(Duration::from_millis(10));
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
fn mixed_targets_inherit_each_field_after_global_overrides_without_networking() {
    let output = json(&cli(&[
        "load",
        "--dry-run",
        "--transport",
        "tcp",
        "--host",
        "LOCALHOST.",
        "--port",
        "3927",
        "--group",
        "version=2011,range=1-9,count=1",
        "--group",
        "version=2013,range=10-19,count=1,transport=udp,port=3721",
        "--group",
        "version=2019,range=20-29,count=1,host=192.0.2.1,port=9999",
    ]));
    assert_eq!(
        output["plan"]["groups"][0]["server"],
        serde_json::json!({"transport":"tcp","host":"localhost","port":3927})
    );
    assert_eq!(
        output["plan"]["groups"][1]["server"],
        serde_json::json!({"transport":"udp","host":"localhost","port":3721})
    );
    assert_eq!(
        output["plan"]["groups"][2]["server"],
        serde_json::json!({"transport":"tcp","host":"192.0.2.1","port":9999})
    );
    assert_eq!(output["networkOpened"], false);
    for field in [
        "transport=sctp",
        "port=0",
        "port=65536",
        "host=http://bad",
        "host=bad/path",
    ] {
        let group = format!("version=2013,range=1-9,count=1,{field}");
        let output = cli(&["load", "--dry-run", "--group", &group]);
        assert_eq!(output.status.code(), Some(2), "{field}");
        assert!(output.stdout.is_empty());
    }
}

#[test]
fn file_group_targets_override_cli_defaults_and_roundtrip_without_expanding_inheritance() {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples/load/mixed-tcp-udp.json");
    let original: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let output = json(&cli(&[
        "load",
        "--dry-run",
        "--profile",
        path.to_str().unwrap(),
        "--transport",
        "tcp",
        "--host",
        "localhost",
        "--port",
        "9000",
    ]));
    assert_eq!(output["effectiveConfig"]["groups"], original["groups"]);
    assert_eq!(output["plan"]["groups"][0]["server"]["port"], 9000);
    assert_eq!(
        output["plan"]["groups"][2]["server"],
        serde_json::json!({
            "transport": "udp", "host": "localhost", "port": 3721,
        })
    );
    assert_eq!(output["networkOpened"], false);
}

#[test]
fn mixed_groups_share_the_build_limit_and_overrides_only_reduce_it() {
    let limit = jt808_host::TERMINAL_LIMIT;
    let first = format!("version=2011,range=10000-19999,count={limit},transport=tcp");
    let extra = "version=2019,range=20000-20000,count=1,transport=udp";
    for cap in ["0".to_owned(), (limit + 1).to_string()] {
        let result = cli(&[
            "load",
            "--group",
            &first,
            "--dry-run",
            "--max-terminals",
            &cap,
        ]);
        assert_eq!(result.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&result.stderr).contains("--max-terminals"));
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    for flags in [&["--dry-run"][..], &[]] {
        let mut args = vec!["load", "--port", &port, "--group", &first, "--group", extra];
        args.extend_from_slice(flags);
        let result = cli(&args);
        assert_eq!(result.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&result.stderr).contains(&format!("exceed limit {limit}")));
    }
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    let reduced = cli(&[
        "load",
        "--group",
        &first,
        "--dry-run",
        "--max-terminals",
        "1",
    ]);
    assert_eq!(reduced.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&reduced.stderr).contains("exceed limit 1"));
}
