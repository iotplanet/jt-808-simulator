use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use jt808_scenario::{BatchControl, BatchExecution, BatchOptions, PreparedRun, RunReport};
use std::sync::Arc;
use tokio::sync::watch;

/// Shared CLI/Desktop/Web execution assembly. Dropping a view or handle never
/// cancels protocol execution.
#[derive(Clone)]
pub struct HostedBatchExecution {
    control: BatchControl,
    finished: watch::Receiver<Option<Result<Arc<RunReport>>>>,
}
impl HostedBatchExecution {
    pub fn start(prepared: PreparedRun, execution_location: &str) -> Result<Self> {
        Self::start_configured(prepared, execution_location, BatchOptions::default())
    }
    pub fn start_configured(
        prepared: PreparedRun,
        execution_location: &str,
        options: BatchOptions,
    ) -> Result<Self> {
        let execution = BatchExecution::start_configured(prepared, options)?;
        let control = execution.control();
        let execution_location = execution_location.to_owned();
        let (done, finished) = watch::channel(None);
        tokio::spawn(async move {
            let result = async {
                let mut report = execution.wait().await?.as_ref().clone();
                report
                    .environment
                    .insert("executionLocation".into(), execution_location);
                Ok(Arc::new(report))
            }
            .await;
            done.send_replace(Some(result));
        });
        Ok(Self { control, finished })
    }
    pub fn control(&self) -> BatchControl {
        self.control.clone()
    }
    pub async fn finished(&self) -> Result<Arc<RunReport>> {
        let mut receiver = self.finished.clone();
        loop {
            if let Some(report) = receiver.borrow_and_update().clone() {
                return report;
            }
            receiver.changed().await.map_err(|_| {
                SimulatorError::new(
                    ErrorCategory::Interrupted,
                    "native run worker ended without final report",
                )
            })?;
        }
    }
}
