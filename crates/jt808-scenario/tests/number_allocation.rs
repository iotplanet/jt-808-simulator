use jt808_protocol::{ErrorCategory, read_document};
use jt808_scenario::*;

fn profile(groups: &[&str]) -> Profile {
    let mut profile: Profile =
        read_document(include_str!("../../../examples/mixed-profile.json")).unwrap();
    profile.groups = groups
        .iter()
        .map(|group| parse_group(group).unwrap())
        .collect();
    profile
}
#[test]
fn mixed_versions_allocate_30_30_40_from_inclusive_ranges() {
    let profile = profile(&[
        "version=2011,range=13800000001-13800000999,count=30",
        "version=2013,range=13900000001-13900000999,count=30",
        "version=2019,range=15800000001-15800000999,count=40",
    ]);
    let plan = plan_profile(&profile, PlanLimits::default()).unwrap();
    assert_eq!(plan.total_terminals, 100);
    assert_eq!(
        plan.groups
            .iter()
            .map(|group| group.phones().count())
            .sum::<usize>(),
        100
    );
    assert_eq!(plan.groups[0].allocated.end.as_str(), "13800000030");
    assert_eq!(plan.groups[1].allocated.end.as_str(), "13900000030");
    assert_eq!(plan.groups[2].allocated.end.as_str(), "15800000040");
    assert_eq!(plan.groups[2].encoded_first, "00000000015800000001");
    assert_eq!(plan.groups[0].name, "group-1");
}
#[test]
fn u128_preserves_2019_upper_boundary_and_only_iterates_requested_count() {
    let profile =
        profile(&["version=2019,range=99999999999999999990-99999999999999999999,count=10"]);
    let plan = plan_profile(&profile, PlanLimits::default()).unwrap();
    let values: Vec<_> = plan.groups[0]
        .phones()
        .map(|phone| phone.as_str().to_owned())
        .collect();
    assert_eq!(values[0], "99999999999999999990");
    assert_eq!(values[9], "99999999999999999999");
    let profile = profile_with_huge_pool();
    let plan = plan_profile(&profile, PlanLimits::default()).unwrap();
    assert_eq!(plan.groups[0].phones().count(), 2);
}
fn profile_with_huge_pool() -> Profile {
    profile(&["version=2019,range=00000000000000000000-99999999999999999999,count=2"])
}
#[test]
fn multiple_groups_of_one_version_keep_independent_scenes_and_input_zeroes() {
    let profile = profile(&[
        "name=one,version=2013,range=000000000001-000000000010,count=2,scenario=builtin:register-location",
        "name=two,version=2013,range=100-999,count=2,scenario=builtin:batch-location-normal",
    ]);
    let plan = plan_profile(&profile, PlanLimits::default()).unwrap();
    assert_eq!(
        plan.groups[0].phones().nth(1).unwrap().as_str(),
        "000000000002"
    );
    assert_eq!(plan.groups[1].scenario, "builtin:batch-location-normal");
}
#[test]
fn overlap_uses_actual_allocations_and_detects_cross_version_logical_phone_conflicts() {
    let invalid = profile(&[
        "version=2011,range=000000000001-000000000099,count=3",
        "version=2019,range=00000000000000000003-00000000000000000999,count=1",
    ]);
    let error = plan_profile(&invalid, PlanLimits::default()).unwrap_err();
    assert_eq!(error.category, ErrorCategory::Configuration);
    assert!(error.message.contains("cross-version"));
    let valid = profile(&[
        "version=2011,range=1-999,count=2",
        "version=2013,range=3-999,count=2",
    ]);
    assert!(plan_profile(&valid, PlanLimits::default()).is_ok());
}
#[test]
fn capacity_order_width_count_name_and_overflow_constraints_fail_before_networking() {
    for group in [
        "version=2013,range=1-10,count=11",
        "version=2013,range=2-1,count=1",
        "version=2013,range=1000000000000-1000000000010,count=1",
    ] {
        assert!(plan_profile(&profile(&[group]), PlanLimits::default()).is_err());
    }
    assert!(
        plan_profile(
            &profile(&[
                "name=x,version=2013,range=1-2,count=1",
                "name=x,version=2013,range=3-4,count=1"
            ]),
            PlanLimits::default()
        )
        .is_err()
    );
    assert!(plan_profile(&profile_with_huge_pool(), PlanLimits { max_terminals: 1 }).is_err());
    for group in [
        "version=2013,range=1-2,count=0",
        "version=2013,range=1-2,count=1.0",
        "version=2013,range=1-2,count=4294967296",
        "version=2013,range=1-2,count=1,version=2019",
        "version=2013,range=1-2,count=1,extra=x",
        "range=1-2,count=1",
    ] {
        assert!(parse_group(group).is_err(), "{group}");
    }
}
