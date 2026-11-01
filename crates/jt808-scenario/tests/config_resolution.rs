use jt808_protocol::read_document;
use jt808_scenario::{ProfileOverrides, RunReport, Scenario, ValueOrigin, resolve_profile};
use std::path::Path;

const INPUT: &str = include_str!("../../../examples/mixed-profile.json");

#[test]
fn examples_validate_and_relative_scenes_resolve_from_file() {
    let result = resolve_profile(
        INPUT,
        Path::new("/fixture/mixed-profile.json"),
        Path::new("/cwd"),
        ProfileOverrides::default(),
    )
    .unwrap();
    assert_eq!(
        result.profile.groups.iter().map(|g| g.count).sum::<u32>(),
        100
    );
    assert_eq!(
        result.scenarios[0].path,
        Path::new("/fixture/scenarios/connection-smoke.json")
    );
    assert!(matches!(
        result.origins["server.host"],
        ValueOrigin::File { .. }
    ));
    assert_eq!(
        result.origins["limits.responseTimeout"],
        ValueOrigin::Default
    );
    let _: Scenario = read_document(include_str!(
        "../../../examples/scenarios/connection-smoke.json"
    ))
    .unwrap();
    let _: RunReport = read_document(include_str!(
        "../../../examples/reports/cancelled-format-example.json"
    ))
    .unwrap();
}

#[test]
fn explicit_overrides_preserve_other_values_and_replace_groups() {
    let mut groups = read_document::<jt808_scenario::Profile>(INPUT)
        .unwrap()
        .groups;
    groups.truncate(1);
    groups[0].scenario = Some("override.json".to_owned());
    let result = resolve_profile(
        INPUT,
        Path::new("/fixture/profile.json"),
        Path::new("/cwd"),
        ProfileOverrides {
            host: Some("localhost".to_owned()),
            groups: Some(groups),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(result.profile.server.host, "localhost");
    assert_eq!(result.profile.server.port, 3927);
    assert_eq!(result.profile.groups.len(), 1);
    assert_eq!(result.origins["server.host"], ValueOrigin::CommandLine);
    assert!(matches!(
        result.origins["server.port"],
        ValueOrigin::File { .. }
    ));
    assert_eq!(result.scenarios[0].path, Path::new("/cwd/override.json"));
    assert_eq!(
        result.profile.groups[0].scenario.as_deref(),
        Some("override.json")
    );
}

#[test]
fn replacement_groups_without_override_inherit_file_scene_origin() {
    let mut groups = read_document::<jt808_scenario::Profile>(INPUT)
        .unwrap()
        .groups;
    groups.truncate(1);
    let result = resolve_profile(
        INPUT,
        Path::new("/fixture/profile.json"),
        Path::new("/cwd"),
        ProfileOverrides {
            groups: Some(groups),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        result.scenarios[0].path,
        Path::new("/fixture/scenarios/connection-smoke.json")
    );
    assert!(matches!(
        result.scenarios[0].origin,
        ValueOrigin::File { .. }
    ));
}

#[test]
fn cli_common_scene_changes_base_but_not_group_specific_scene() {
    let input = INPUT.replace(
        "\"name\": \"legacy-2011\"",
        "\"name\": \"legacy-2011\", \"scenario\": \"private.json\"",
    );
    let result = resolve_profile(
        &input,
        Path::new("/fixture/profile.json"),
        Path::new("/cwd"),
        ProfileOverrides {
            scenario: Some("common.json".to_owned()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(result.scenarios[0].path, Path::new("/fixture/private.json"));
    assert_eq!(result.scenarios[1].path, Path::new("/cwd/common.json"));
}

#[test]
fn old_saved_allocation_without_targets_still_deserializes_without_inventing_a_target() {
    let effective = resolve_profile(
        INPUT,
        Path::new("/fixture/profile.json"),
        Path::new("/cwd"),
        ProfileOverrides::default(),
    )
    .unwrap();
    let plan = jt808_scenario::plan_profile(&effective.profile, Default::default()).unwrap();
    let mut saved = serde_json::to_value(&plan).unwrap();
    for group in saved["groups"].as_array_mut().unwrap() {
        group.as_object_mut().unwrap().remove("server");
    }
    let restored: jt808_scenario::RunPlan = serde_json::from_value(saved).unwrap();
    assert!(restored.groups.iter().all(|group| group.server.is_none()));
    assert!(plan.groups.iter().all(|group| group.server.is_some()));
}
