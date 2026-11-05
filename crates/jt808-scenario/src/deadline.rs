use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use std::time::Duration;
use tokio::time::Instant;

/// Scheduling mode is separate from automatic versus step-by-step execution.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum DeadlinePolicy {
    #[default]
    Finite,
    Continuous,
}
impl DeadlinePolicy {
    pub(crate) fn deadline(self, started: Instant, duration: Duration) -> Result<Option<Instant>> {
        match self {
            Self::Continuous => Ok(None),
            Self::Finite if duration.is_zero() => Err(invalid("run duration must be positive")),
            Self::Finite => started
                .checked_add(duration)
                .map(Some)
                .ok_or_else(|| invalid("run duration exceeds monotonic clock capacity")),
        }
    }
}
pub(crate) async fn wait_deadline(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => tokio::time::sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}
fn invalid(message: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message)
}
