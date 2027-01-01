use super::*;
use crate::{ProjectCall, ProjectHost};

fn config() -> ProjectConfig {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../examples/contracts/projects.json")).unwrap();
    let mut config: ProjectConfig =
        serde_json::from_value(fixture["document"]["config"].clone()).unwrap();
    config.profile.groups[0].count = 1;
    config
}
async fn login(host: &ProjectHost, name: &str) -> AuthenticatedUser {
    let login = host.accounts().login(name, "test-password").await.unwrap();
    host.accounts().authenticate(&login.token).await.unwrap()
}
async fn names(host: &ProjectHost, user: &AuthenticatedUser) -> Vec<String> {
    host.projects()
        .list_sorted(user, 0, 100, ProjectSort::Manual)
        .await
        .unwrap()
        .into_iter()
        .map(|p| p.name)
        .collect()
}

#[tokio::test]
async fn tree_moves_are_owned_atomic_persistent_and_leave_revisions_unchanged() {
    let root = std::env::temp_dir().join(format!("jt808-tree-move-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    for name in ["alice", "bob"] {
        host.accounts()
            .register(name, "test-password")
            .await
            .unwrap();
    }
    let alice = login(&host, "alice").await;
    let bob = login(&host, "bob").await;
    let mut projects = Vec::new();
    for name in ["A", "B", "C", "D"] {
        projects.push(
            host.projects()
                .create(&alice, name.into(), "exact".into(), config())
                .await
                .unwrap(),
        );
    }
    let foreign = host
        .projects()
        .create(&bob, "foreign".into(), "".into(), config())
        .await
        .unwrap();
    let move_call = |source: usize, target: usize, placement, from_sort| ProjectCall::ProjectMove {
        project_id: projects[source].summary.id.clone(),
        target_project_id: projects[target].summary.id.clone(),
        placement,
        from_sort,
    };
    host.call(
        &alice,
        move_call(3, 1, ProjectPlacement::Before, ProjectSort::CreatedAsc),
    )
    .await
    .unwrap();
    assert_eq!(names(&host, &alice).await, vec!["A", "D", "B", "C"]);
    // An anchored retry after a lost response is already in the intended position.
    host.call(
        &alice,
        move_call(3, 1, ProjectPlacement::Before, ProjectSort::Manual),
    )
    .await
    .unwrap();
    assert_eq!(names(&host, &alice).await, vec!["A", "D", "B", "C"]);
    host.call(
        &alice,
        move_call(3, 2, ProjectPlacement::After, ProjectSort::Manual),
    )
    .await
    .unwrap();
    assert_eq!(names(&host, &alice).await, vec!["A", "B", "C", "D"]);
    host.call(
        &alice,
        move_call(0, 2, ProjectPlacement::Before, ProjectSort::NameDesc),
    )
    .await
    .unwrap();
    assert_eq!(names(&host, &alice).await, vec!["D", "A", "C", "B"]);
    for original in &projects {
        let current = host
            .projects()
            .get(&alice, original.summary.id.clone(), None)
            .await
            .unwrap();
        assert_eq!(
            serde_json::to_value(&current).unwrap(),
            serde_json::to_value(original).unwrap()
        );
    }
    let saved = names(&host, &alice).await;
    for (source, target) in [
        (&projects[0].summary.id, &foreign.summary.id),
        (&foreign.summary.id, &projects[0].summary.id),
    ] {
        let error = host
            .call(
                &alice,
                ProjectCall::ProjectMove {
                    project_id: source.clone(),
                    target_project_id: target.clone(),
                    placement: ProjectPlacement::Before,
                    from_sort: ProjectSort::NameAsc,
                },
            )
            .await
            .unwrap_err();
        assert_eq!(error.category, ErrorCategory::NotFound);
        assert_eq!(names(&host, &alice).await, saved);
    }
    host.call(
        &alice,
        move_call(0, 0, ProjectPlacement::Before, ProjectSort::NameAsc),
    )
    .await
    .unwrap();
    assert_eq!(names(&host, &alice).await, saved);
    assert_eq!(names(&host, &bob).await, vec!["foreign"]);
    host.projects()
        .create(&alice, "E".into(), "".into(), config())
        .await
        .unwrap();
    assert_eq!(names(&host, &alice).await, vec!["D", "A", "C", "B", "E"]);
    host.projects()
        .delete(&alice, projects[3].summary.id.clone())
        .await
        .unwrap();
    assert!(
        host.call(
            &alice,
            move_call(3, 0, ProjectPlacement::Before, ProjectSort::NameAsc)
        )
        .await
        .is_err()
    );
    assert_eq!(names(&host, &alice).await, vec!["A", "C", "B", "E"]);
    host.shutdown().await.unwrap();
    drop(host);
    let reopened = ProjectHost::open(&root, Default::default()).await.unwrap();
    let alice = login(&reopened, "alice").await;
    assert_eq!(names(&reopened, &alice).await, vec!["A", "C", "B", "E"]);
    reopened.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn tree_moves_cross_page_boundaries_and_survive_concurrent_moves_without_duplicates() {
    let root = std::env::temp_dir().join(format!("jt808-tree-pages-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    let alice = login(&host, "alice").await;
    let mut ids = Vec::new();
    for index in 0..105 {
        ids.push(
            host.projects()
                .create(&alice, format!("P{index:03}"), "".into(), config())
                .await
                .unwrap()
                .summary
                .id,
        );
    }
    host.projects()
        .move_in_tree(
            &alice,
            ids[104].clone(),
            ids[49].clone(),
            ProjectPlacement::Before,
            ProjectSort::CreatedAsc,
        )
        .await
        .unwrap();
    let page = host
        .projects()
        .list_sorted(&alice, 48, 4, ProjectSort::Manual)
        .await
        .unwrap();
    assert_eq!(
        page.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
        vec!["P048", "P104", "P049", "P050"]
    );
    let (first, second) = tokio::join!(
        host.projects().move_in_tree(
            &alice,
            ids[102].clone(),
            ids[0].clone(),
            ProjectPlacement::Before,
            ProjectSort::Manual
        ),
        host.projects().move_in_tree(
            &alice,
            ids[103].clone(),
            ids[0].clone(),
            ProjectPlacement::Before,
            ProjectSort::Manual
        )
    );
    first.unwrap();
    second.unwrap();
    let mut all = host
        .projects()
        .list_sorted(&alice, 0, 100, ProjectSort::Manual)
        .await
        .unwrap();
    all.extend(
        host.projects()
            .list_sorted(&alice, 100, 100, ProjectSort::Manual)
            .await
            .unwrap(),
    );
    let mut actual: Vec<_> = all.into_iter().map(|p| p.id).collect();
    actual.sort();
    ids.sort();
    assert_eq!(actual, ids);
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn schema_seven_upgrade_seeds_tree_order_without_changing_projects_and_keeps_backup() {
    let root = std::env::temp_dir().join(format!("jt808-tree-upgrade-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    let alice = login(&host, "alice").await;
    let project = host
        .projects()
        .create(&alice, "existing".into(), "keep".into(), config())
        .await
        .unwrap();
    host.shutdown().await.unwrap();
    drop(host);
    let c = Connection::open(root.join("workspace.sqlite3")).unwrap();
    c.execute_batch("DROP TABLE lab_recent; DROP TABLE lab_sources; DROP TABLE lab_nodes; DROP TABLE project_tree_order; PRAGMA user_version=7;")
        .unwrap();
    drop(c);
    let reopened = ProjectHost::open(&root, Default::default()).await.unwrap();
    let alice = login(&reopened, "alice").await;
    assert_eq!(names(&reopened, &alice).await, vec!["existing"]);
    assert_eq!(
        serde_json::to_value(
            reopened
                .projects()
                .get(&alice, project.summary.id.clone(), None)
                .await
                .unwrap()
        )
        .unwrap(),
        serde_json::to_value(project).unwrap()
    );
    assert!(
        std::fs::read_dir(root.join(".backups"))
            .unwrap()
            .any(|entry| entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("upgrade-v7-"))
    );
    reopened.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
