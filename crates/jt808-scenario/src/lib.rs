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
    resolve_profile,
};
pub use document::*;
pub use duration::DurationValue;
pub use generation::{
    BuiltinScenarioOptions, PositionGeneration, PositionGenerator, builtin_scenario,
};
pub use plan::{AllocatedGroup, AllocatedPhones, PlanLimits, RunPlan, parse_group, plan_profile};
pub use preflight::{PreparedScenario, prepare_scenario, resolve_message, terminal_variables};
pub use prepared_run::{
    PreparedGroup, PreparedRun, RunPreview, prepare_run, prepare_run_with_resources,
    terminal_config,
};
pub use runtime::{
    ExecutionMode, ExecutionOptions, ObservationBudget, ScenarioControl, ScenarioExecution,
    ScenarioObserver, ScenarioReport, ScenarioRequestResult, ScenarioSnapshot,
};
