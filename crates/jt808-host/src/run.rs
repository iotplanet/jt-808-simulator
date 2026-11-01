use crate::ReferenceRuntime;
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use jt808_scenario::{
    BatchControl, BatchExecution, BatchOptions, PreparedRun, RunOutcome, RunReport,
};
use std::sync::Arc;
use tokio::sync::watch;

/// Shared CLI/Desktop/Web execution assembly. The worker owns reference sampling
/// through final drain; dropping a view or handle never cancels protocol execution.
#[derive(Clone)]
pub struct HostedBatchExecution {
    control: BatchControl,
    finished: watch::Receiver<Option<Result<Arc<RunReport>>>>,
}
impl HostedBatchExecution {
    pub fn start(prepared: PreparedRun, reference: &ReferenceRuntime) -> Result<Self> {
        Self::start_configured(prepared, reference, BatchOptions::default())
    }
    pub fn start_configured(
        prepared: PreparedRun,
        reference: &ReferenceRuntime,
        mut options: BatchOptions,
    ) -> Result<Self> {
        let comparisons = reference.start_comparisons()?;
        if let Some(comparisons) = &comparisons {
            options.operation_observer = Some(Arc::new(CombinedObserver {
                host: options.operation_observer.take(),
                comparison: comparisons.observer(),
            }));
        }
        let execution = BatchExecution::start_configured(prepared, options)?;
        let control = execution.control();
        let availability = reference.availability();
        let (done, finished) = watch::channel(None);
        tokio::spawn(async move {
            let result = async {
                let mut report = execution.wait().await?.as_ref().clone();
                report.environment.insert(
                    "executionLocation".into(),
                    availability.execution_location.clone(),
                );
                report.integrations.insert(
                    "reference".into(),
                    serde_json::to_value(availability).expect("availability JSON"),
                );
                if let Some(comparisons) = comparisons {
                    let result = comparisons.finish().await?;
                    if !result.passes(report.outcome == RunOutcome::Passed)
                        && report.outcome == RunOutcome::Passed
                    {
                        report.outcome = RunOutcome::Failed;
                    }
                    report.integrations.insert(
                        "comparison".into(),
                        serde_json::to_value(result).expect("comparison JSON"),
                    );
                }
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
#[derive(Debug)]
struct CombinedObserver {
    host: Option<Arc<dyn jt808_client::OperationObserver>>,
    comparison: Arc<dyn jt808_client::OperationObserver>,
}
impl jt808_client::OperationObserver for CombinedObserver {
    fn sent(&self, operation: jt808_client::StructuredOperation<'_>) {
        // Host uses event/attached hooks; sampling is submitted once per logical send.
        self.comparison.sent(operation);
    }
    fn attached(&self, control: jt808_client::TerminalControl) {
        if let Some(host) = &self.host {
            host.attached(control);
        }
    }
    fn event(&self, terminal_id: &str, event: &jt808_client::TerminalEvent) {
        if let Some(host) = &self.host {
            host.event(terminal_id, event);
        }
    }
}
