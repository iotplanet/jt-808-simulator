use super::*;
use crate::{ProjectCall, ProjectConfig, ProjectHost, RunHealth, storage::identity};

#[tokio::test]
async fn aggregates_all_owned_projects_current_revisions_and_retained_history() {
    let root = std::env::temp_dir().join(format!("jt808-dashboard-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    host.accounts()
        .register("bob", "test-password")
        .await
        .unwrap();
    let login = host
        .accounts()
        .login("alice", "test-password")
        .await
        .unwrap();
    let alice = host.accounts().authenticate(&login.token).await.unwrap();
    let login = host.accounts().login("bob", "test-password").await.unwrap();
    let bob = host.accounts().authenticate(&login.token).await.unwrap();
    let empty = host.call(&alice, ProjectCall::Dashboard {}).await.unwrap();
    assert_eq!(empty["projects"]["total"], 0);
    assert_eq!(empty["live"]["traffic"]["sentFrames"], "0");
    assert_eq!(empty["runStarts"].as_array().unwrap().len(), 7);
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let config: ProjectConfig = serde_json::from_value(fixture["config"].clone()).unwrap();
    let foreign = host
        .projects()
        .create(&bob, "private project".into(), "".into(), config.clone())
        .await
        .unwrap();
    let server = crate::SharedResourceData::Server {
        host: "localhost".into(),
        tcp_port: Some(3927),
        udp_port: Some(3721),
    };
    host.projects()
        .shared_resource_create(&alice, "environment".into(), "".into(), server.clone())
        .await
        .unwrap();
    let deleted = host
        .projects()
        .shared_resource_create(&alice, "removed".into(), "".into(), server.clone())
        .await
        .unwrap();
    host.projects()
        .shared_resource_delete(&alice, deleted.summary.id, 1)
        .await
        .unwrap();
    host.projects()
        .shared_resource_create(&bob, "foreign resource".into(), "".into(), server)
        .await
        .unwrap();
    let owner = alice.id().to_owned();
    let config_copy = config.clone();
    host.projects().database.transaction(move |tx| {
        let now = timestamp();
        for n in 0..105 {
            crate::projects::create_on(tx,&owner,&format!("p-{n:03}"),&format!("project {n}"),"",&config_copy,&now)?;
        }
        let health = serde_json::to_string(&RunHealth::default()).unwrap();
        for (n, outcome, released) in [(0,"passed",1),(1,"failed",1),(2,"cancelled",1),(3,"interrupted",1),(4,"passed",0)] {
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES (?1,?2,?3,1,?1,?4,?5,?6,'{}',?7,?7,?8)",params![format!("run-{n}"),owner,format!("p-{n:03}"),if released==0 {"accepted"} else {"finished"},if released==0 {None} else {Some(outcome)},health,now,released]).map_err(io_error)?;
        }
        Ok(())
    }).await.unwrap();
    // Saving a new revision must replace, rather than double-count, its dimensions.
    let mut changed = config;
    changed.profile.groups[0].count = 30;
    host.projects()
        .save(
            &alice,
            "p-000".into(),
            1,
            "revised".into(),
            "".into(),
            changed,
        )
        .await
        .unwrap();
    let result = host.call(&alice, ProjectCall::Dashboard {}).await.unwrap();
    assert_eq!(result["projects"]["total"], 105);
    assert_eq!(result["projects"]["active"], 1);
    assert_eq!(result["projects"]["continuous"], 105);
    assert_eq!(result["configuration"]["terminals"], 10505);
    assert_eq!(result["configuration"]["tcp"], 5255);
    assert_eq!(result["configuration"]["udp"], 5250);
    assert_eq!(result["configuration"]["editions"]["2011"], 2630);
    assert_eq!(result["configuration"]["editions"]["2013"], 2625);
    assert_eq!(result["configuration"]["editions"]["2019"], 5250);
    assert_eq!(result["history"]["total"], 5);
    assert_eq!(result["resources"]["servers"], 1);
    assert_eq!(result["resources"]["scenarios"], 0);
    for key in ["passed", "failed", "cancelled", "interrupted"] {
        assert_eq!(result["history"][key], 1);
    }
    assert_eq!(
        result["runStarts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["starts"].as_u64().unwrap())
            .sum::<u64>(),
        5
    );
    assert_eq!(result["recentProjects"].as_array().unwrap().len(), 8);
    assert_eq!(result["recentProjects"][0]["id"], "p-004");
    // Accepted runtime not installed yet: explicitly distinguish it from a zero-terminal run.
    assert_eq!(result["live"]["runIds"], serde_json::json!([]));
    assert!(!result.to_string().contains(&foreign.summary.id));
    assert!(!result.to_string().contains("config_json"));
    let other = host.call(&bob, ProjectCall::Dashboard {}).await.unwrap();
    assert_eq!(other["projects"]["total"], 1);
    assert_eq!(other["history"]["total"], 0);
    assert_eq!(other["configuration"]["terminals"], 100);
    host.accounts().logout(&alice).await.unwrap();
    assert!(host.call(&alice, ProjectCall::Dashboard {}).await.is_err());
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
