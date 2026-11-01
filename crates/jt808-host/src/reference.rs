use jt808_client::{OperationObserver, StructuredOperation};
use jt808_protocol::{ErrorCategory, FormatVersion, Result, SimulatorError};
use jt808_testkit::*;
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceSettings {
    pub format_version: FormatVersion,
    pub enabled: bool,
    pub base_url: Option<String>,
    pub timeout_ms: u64,
    pub concurrency: usize,
    pub max_response_bytes: usize,
    pub max_request_bytes: usize,
    pub observation_connections: usize,
    pub comparison: ComparisonDispatchConfig,
}
impl Default for ReferenceSettings {
    fn default() -> Self {
        Self {
            format_version: FormatVersion,
            enabled: false,
            base_url: None,
            timeout_ms: 5000,
            concurrency: 4,
            max_response_bytes: 16 * 1024 * 1024,
            max_request_bytes: 4 * 1024 * 1024,
            observation_connections: 4,
            comparison: ComparisonDispatchConfig::default(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceAvailability {
    pub id: String,
    pub compiled: bool,
    pub configured: bool,
    pub enabled: bool,
    pub execution_location: String,
    pub sampling: ComparisonDispatchConfig,
}
/// Explicit native assembly. Construction and capability status never probe the network.
#[derive(Clone)]
pub struct ReferenceRuntime {
    settings: ReferenceSettings,
    location: String,
    reference: Option<Arc<dyn ReferenceCodec>>,
    #[cfg(feature = "xtream")]
    xtream: Option<xtream_adapter::XtreamReference>,
}
impl ReferenceRuntime {
    #[cfg(feature = "xtream")]
    pub fn observation_limit(&self) -> usize {
        self.settings.observation_connections
    }
    pub fn new(
        settings: ReferenceSettings,
        bearer: Option<&str>,
        execution_location: impl Into<String>,
    ) -> Result<Self> {
        settings.comparison.validate()?;
        if settings.comparison.enabled && !settings.enabled {
            return Err(configuration(
                "sampling requires the reference integration to be explicitly enabled",
            ));
        }
        #[cfg(feature = "xtream")]
        let mut reference: Option<Arc<dyn ReferenceCodec>> = None;
        #[cfg(not(feature = "xtream"))]
        let reference: Option<Arc<dyn ReferenceCodec>> = None;
        #[cfg(feature = "xtream")]
        let mut xtream = None;
        if settings.enabled {
            #[cfg(not(feature = "xtream"))]
            return Err(configuration(
                "xtream integration is not included in this build; rebuild with --features xtream",
            ));
            #[cfg(feature = "xtream")]
            {
                let base_url = settings
                    .base_url
                    .clone()
                    .ok_or_else(|| configuration("enabled xtream integration requires baseUrl"))?;
                let adapter = xtream_adapter::XtreamReference::new(
                    xtream_adapter::XtreamConfig {
                        base_url,
                        timeout_ms: settings.timeout_ms,
                        concurrency: settings.concurrency,
                        max_response_bytes: settings.max_response_bytes,
                        max_request_bytes: settings.max_request_bytes,
                        observation_connections: settings.observation_connections,
                    },
                    bearer,
                )?;
                reference = Some(Arc::new(adapter.clone()));
                xtream = Some(adapter);
            }
        }
        #[cfg(not(feature = "xtream"))]
        let _ = bearer;
        Ok(Self {
            settings,
            location: execution_location.into(),
            reference,
            #[cfg(feature = "xtream")]
            xtream,
        })
    }
    pub fn availability(&self) -> ReferenceAvailability {
        ReferenceAvailability {
            id: "xtream-codec".into(),
            compiled: cfg!(feature = "xtream"),
            configured: self.settings.base_url.is_some(),
            enabled: self.settings.enabled,
            execution_location: self.location.clone(),
            sampling: self.settings.comparison.clone(),
        }
    }
    pub async fn capabilities(&self) -> Result<Option<ReferenceCapabilities>> {
        match &self.reference {
            Some(reference) => Ok(Some(reference.capabilities().await?)),
            None => Ok(None),
        }
    }
    pub async fn compare(&self, request: ComparisonRequest) -> Result<ComparisonReport> {
        compare(
            self.reference.as_deref(),
            request,
            &ComparisonOptions {
                timeout: Duration::from_millis(self.settings.timeout_ms),
            },
        )
        .await
    }
    pub fn start_comparisons(&self) -> Result<Option<RunComparisons>> {
        if !self.settings.comparison.enabled {
            return Ok(None);
        }
        let service =
            ComparisonService::start(self.settings.comparison.clone(), self.reference.clone())?;
        let dispatcher = service.dispatcher();
        Ok(Some(RunComparisons {
            service,
            observer: Arc::new(ComparisonObserver { dispatcher }),
        }))
    }
    #[cfg(feature = "xtream")]
    pub fn observe(
        &self,
        target: xtream_adapter::ObservationTarget,
        options: xtream_adapter::ObservationOptions,
    ) -> Result<xtream_adapter::ObservationHandle> {
        self.xtream
            .as_ref()
            .ok_or_else(|| configuration("reference observation is disabled"))?
            .observe(target, options)
    }
    #[cfg(feature = "xtream")]
    pub async fn sessions(
        &self,
        target: &xtream_adapter::ObservationTarget,
        page: u32,
        size: u32,
    ) -> Result<serde_json::Value> {
        self.xtream
            .as_ref()
            .ok_or_else(|| configuration("reference session observation is disabled"))?
            .sessions(target, page, size)
            .await
    }
}
#[cfg(feature = "xtream")]
pub use xtream_adapter::{ObservationHandle, ObservationOptions, ObservationTarget};

pub struct RunComparisons {
    service: ComparisonService,
    observer: Arc<ComparisonObserver>,
}
impl RunComparisons {
    pub fn observer(&self) -> Arc<dyn OperationObserver> {
        self.observer.clone()
    }
    pub fn snapshot(&self) -> ComparisonRunReport {
        self.observer.dispatcher.snapshot()
    }
    pub async fn finish(self) -> Result<ComparisonRunReport> {
        self.service.finish().await
    }
}
struct ComparisonObserver {
    dispatcher: ComparisonDispatcher,
}
impl std::fmt::Debug for ComparisonObserver {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ComparisonObserver")
    }
}
impl OperationObserver for ComparisonObserver {
    fn sent(&self, operation: StructuredOperation<'_>) {
        // Submission is bounded and nonblocking. A dropped ticket does not cancel the job.
        let key = format!(
            "{}/{}/{}",
            operation.terminal_id, operation.generation, operation.request_id
        );
        drop(self.dispatcher.submit(
            key,
            ComparisonRequest {
                format_version: FormatVersion,
                message: CodecMessage {
                    header: operation.header.clone(),
                    body: operation.body.clone(),
                    max_body_bytes_per_frame: operation.max_body_bytes_per_frame,
                },
                fixture: None,
            },
        ));
    }
}
fn configuration(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message)
}
