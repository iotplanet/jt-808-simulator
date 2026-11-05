use crate::args::{LoadArgs, TargetArgs};
use jt808_protocol::{ErrorCategory, FormatVersion, Result, SimulatorError};
use jt808_scenario::*;
use std::collections::BTreeMap;

pub fn single(target: TargetArgs, scenario: Option<String>) -> Result<PreparedRun> {
    let group = GroupConfig {
        name: Some("terminal".into()),
        version: target.version,
        range: NumberRange {
            start: target.phone.clone(),
            end: target.phone,
        },
        count: 1,
        scenario: None,
        server: None,
    };
    prepare(LoadArgs {
        continuous: target.continuous,
        profile: None,
        group: vec![group],
        transport: target.transport,
        host: target.host,
        port: target.port,
        duration: target.duration,
        ramp_up: None,
        scenario,
        dry_run: false,
        max_terminals: 1,
    })
}

pub fn prepare(args: LoadArgs) -> Result<PreparedRun> {
    let policy = if args.continuous {
        DeadlinePolicy::Continuous
    } else {
        DeadlinePolicy::Finite
    };
    let overrides = ProfileOverrides {
        transport: args.transport.as_deref().map(|value| {
            if value == "tcp" {
                Transport::Tcp
            } else {
                Transport::Udp
            }
        }),
        host: args.host,
        port: args.port,
        duration: args.duration,
        ramp_up: args.ramp_up,
        scenario: args.scenario,
        groups: (!args.group.is_empty()).then_some(args.group),
    };
    let effective = if let Some(path) = args.profile {
        load_profile_with_deadline(&path, overrides, policy)?
    } else {
        let profile = Profile {
            format_version: FormatVersion,
            server: ServerAddress {
                transport: Transport::Tcp,
                host: "127.0.0.1".into(),
                port: 7611,
            },
            scenario: "builtin:register-location".into(),
            duration: "60s".parse()?,
            ramp_up: "0s".parse()?,
            groups: Vec::new(),
            limits: RuntimeLimits::default(),
            generation: GenerationConfig::default(),
        };
        let cwd = std::env::current_dir()
            .map_err(|error| SimulatorError::new(ErrorCategory::Io, error.to_string()))?;
        let mut effective = resolve_profile_with_deadline(
            &serde_json::to_string(&profile).expect("profile serialization"),
            &cwd.join("profile.json"),
            &cwd,
            overrides,
            policy,
        )?;
        effective.origins = effective
            .origins
            .into_iter()
            .map(|(key, origin)| {
                (
                    key,
                    if matches!(origin, ValueOrigin::CommandLine) {
                        origin
                    } else {
                        ValueOrigin::Default
                    },
                )
            })
            .collect::<BTreeMap<_, _>>();
        effective
    };
    prepare_run_with_deadline(
        effective,
        PlanLimits {
            max_terminals: args.max_terminals,
        },
        &BuiltinScenarioOptions::default(),
        policy,
    )
}
