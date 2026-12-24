use jt808_host::{AccountService, WorkspaceDatabase};
use std::process::Command;

#[tokio::test]
async fn local_maintenance_creates_and_resets_without_http_password_or_runtime() {
    let root = std::env::temp_dir().join(format!(
        "jt808-maintenance-{}-{}",
        std::process::id(),
        chrono_free_identity()
    ));
    std::fs::create_dir_all(&root).unwrap();
    let password = root.join("password.txt");
    std::fs::write(&password, "first-password\n").unwrap();
    let run = |operation: &str| {
        Command::new(env!("CARGO_BIN_EXE_jt808-simulator-web"))
            .arg("--data-dir")
            .arg(root.join("data"))
            .arg(operation)
            .args(["--username", "alice", "--password-file"])
            .arg(&password)
            .output()
            .unwrap()
    };
    let output = run("create-user");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&output.stdout).trim(),
        "{\"ok\":true}"
    );
    let db = WorkspaceDatabase::open(root.join("data"), Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    let old = accounts.login("alice", "first-password").await.unwrap();
    assert!(!run("reset-password").status.success()); // data-directory lock
    db.shutdown().await.unwrap();
    std::fs::write(&password, "replacement-password\n").unwrap();
    assert!(run("reset-password").status.success());
    let db = WorkspaceDatabase::open(root.join("data"), Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    assert!(accounts.authenticate(&old.token).await.is_err());
    assert!(accounts.login("alice", "first-password").await.is_err());
    assert!(
        accounts
            .login("alice", "replacement-password")
            .await
            .is_ok()
    );
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

fn chrono_free_identity() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
}

#[tokio::test]
async fn local_claim_returns_a_stable_receipt_and_keeps_source_bytes() {
    let root = std::env::temp_dir().join(format!("jt808-claim-{}", chrono_free_identity()));
    let data = root.join("data");
    std::fs::create_dir_all(data.join("resources/profiles/scenarios")).unwrap();
    let profile = include_bytes!(
        "../../../crates/jt808-host/tests/fixtures/legacy-workspace/resources/profiles/mixed.json"
    );
    let scene = include_bytes!(
        "../../../crates/jt808-host/tests/fixtures/legacy-workspace/resources/profiles/scenarios/exact.json"
    );
    std::fs::write(data.join("resources/profiles/mixed.json"), profile).unwrap();
    std::fs::write(data.join("resources/profiles/scenarios/exact.json"), scene).unwrap();
    let password = root.join("password");
    std::fs::write(&password, "claim-password\n").unwrap();
    let run = |operation: &str| {
        Command::new(env!("CARGO_BIN_EXE_jt808-simulator-web"))
            .arg("--data-dir")
            .arg(&data)
            .arg(operation)
            .args(["--username", "alice", "--password-file"])
            .arg(&password)
            .output()
            .unwrap()
    };
    assert!(run("create-user").status.success());
    let claimed = run("claim-legacy");
    assert!(
        claimed.status.success(),
        "{}",
        String::from_utf8_lossy(&claimed.stderr)
    );
    let first: serde_json::Value = serde_json::from_slice(&claimed.stdout).unwrap();
    assert_eq!(first["migration"]["projects"], 1);
    assert_eq!(first["migration"]["runs"], 0);
    let retried = run("claim-legacy");
    assert!(retried.status.success());
    assert_eq!(
        first,
        serde_json::from_slice::<serde_json::Value>(&retried.stdout).unwrap()
    );
    assert_eq!(
        std::fs::read(data.join("resources/profiles/mixed.json")).unwrap(),
        profile
    );
    assert_eq!(
        std::fs::read(data.join("resources/profiles/scenarios/exact.json")).unwrap(),
        scene
    );
    let db = WorkspaceDatabase::open(&data, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    let user = accounts
        .authenticate(
            &accounts
                .login("alice", "claim-password")
                .await
                .unwrap()
                .token,
        )
        .await
        .unwrap();
    let projects = jt808_host::ProjectService::new(&accounts, 1000)
        .list(&user, 0, 10)
        .await
        .unwrap();
    assert_eq!(projects.len(), 1);
    assert!(projects[0].active_run.is_none());
    assert!(!projects[0].auto_run_on_host_start);
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn local_backup_reads_a_live_workspace_and_restore_never_replaces_it() {
    let root =
        std::env::temp_dir().join(format!("jt808-backup-command-{}", chrono_free_identity()));
    let data = root.join("data");
    std::fs::create_dir_all(&root).unwrap();
    let bundle = root.join("bundle");
    let restored = root.join("restored");
    let db = WorkspaceDatabase::open(&data, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    accounts.register("alice", "test-password").await.unwrap();
    // No password, HTTP listener or second writer: maintenance uses SQLite's
    // read-only online snapshot while this process retains its workspace lock.
    let output = Command::new(env!("CARGO_BIN_EXE_jt808-simulator-web"))
        .arg("--data-dir")
        .arg(&data)
        .args(["backup", "--output"])
        .arg(&bundle)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let manifest: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(manifest["formatVersion"], 1);
    assert!(bundle.join("manifest.json").is_file());
    let restore = |target: &std::path::Path| {
        Command::new(env!("CARGO_BIN_EXE_jt808-simulator-web"))
            .arg("--data-dir")
            .arg(target)
            .args(["restore", "--backup"])
            .arg(&bundle)
            .output()
            .unwrap()
    };
    assert!(!restore(&data).status.success());
    let output = restore(&restored);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let recovered = WorkspaceDatabase::open(&restored, Default::default())
        .await
        .unwrap();
    let recovered_accounts = AccountService::new(recovered.clone(), Default::default())
        .await
        .unwrap();
    assert!(
        recovered_accounts
            .login("alice", "test-password")
            .await
            .is_ok()
    );
    assert!(accounts.login("alice", "test-password").await.is_ok());
    recovered.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
