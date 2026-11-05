//! Shared profiles, declarative scenarios, execution plans, and reports.

mod batch;
mod config;
mod document;
mod duration;
mod generation;
mod plan;
mod preflight;
mod prepared_run;
mod runtime;

pub use batch::{
    BatchControl, BatchExecution, BatchOptions, BatchSnapshot, BatchTerminalCounts,
    RunObservationPolicy, RunRequestSample, RunStatistics, TerminalLaunch,
};
pub use config::{
    EffectiveProfile, ProfileOverrides, ResolvedScenario, ValueOrigin, load_profile,
    load_profile_with_deadline, resolve_profile, resolve_profile_with_deadline,
};
pub use document::*;
pub use duration::DurationValue;
pub use generation::{
    BuiltinScenarioOptions, PositionGeneration, PositionGenerator, builtin_scenario,
};
pub use plan::{
    AllocatedGroup, AllocatedPhones, PlanLimits, RunPlan, parse_group, plan_profile,
    plan_profile_with_deadline,
};
pub use preflight::{PreparedScenario, prepare_scenario, resolve_message, terminal_variables};
pub use prepared_run::{
    PreparedGroup, PreparedRun, RunPreview, prepare_run, prepare_run_with_deadline,
    prepare_run_with_resources, prepare_run_with_resources_and_deadline, terminal_config,
};
pub use runtime::{
    ExecutionMode, ExecutionOptions, ObservationBudget, ScenarioControl, ScenarioExecution,
    ScenarioObserver, ScenarioReport, ScenarioRequestResult, ScenarioSnapshot,
};
mod deadline;
pub use deadline::DeadlinePolicy;
