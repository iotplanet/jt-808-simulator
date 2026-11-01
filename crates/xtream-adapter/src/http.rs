use crate::{
    Catalog,
    catalog::{failure, unsupported},
};
use jt808_protocol::*;
use jt808_testkit::*;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::{OnceCell, Semaphore};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct XtreamConfig {
    pub base_url: String,
    pub timeout_ms: u64,
    pub max_response_bytes: usize,
    pub max_request_bytes: usize,
    pub concurrency: usize,
    pub observation_connections: usize,
}
impl Default for XtreamConfig {
    fn default() -> Self {
        Self {
            base_url: "http://127.0.0.1:8080".into(),
            timeout_ms: 5000,
            max_response_bytes: 16 * 1024 * 1024,
            max_request_bytes: 4 * 1024 * 1024,
            concurrency: 4,
            observation_connections: 4,
        }
    }
}
/// Constructing an adapter performs no network access. Credentials remain in the native host.
#[derive(Clone)]
pub struct XtreamReference {
    pub(crate) config: XtreamConfig,
    pub(crate) client: Client,
    pub(crate) stream_client: Client,
    pub(crate) base: Url,
    catalog: Arc<OnceCell<Catalog>>,
    pub(crate) permits: Arc<Semaphore>,
    pub(crate) observation_permits: Arc<Semaphore>,
}
impl XtreamReference {
    pub fn new(config: XtreamConfig, bearer: Option<&str>) -> Result<Self> {
        let mut base =
            Url::parse(&config.base_url).map_err(|_| failure("invalid reference base URL"))?;
        if !matches!(base.scheme(), "http" | "https")
            || base.host_str().is_none()
            || !base.username().is_empty()
            || base.password().is_some()
            || base.query().is_some()
            || base.fragment().is_some()
            || config.timeout_ms == 0
            || config.concurrency == 0
            || config.observation_connections == 0
            || config.max_response_bytes == 0
            || config.max_request_bytes == 0
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "reference URL must be HTTP(S) without credentials/query/fragment; limits must be positive",
            ));
        }
        if !base.path().ends_with('/') {
            base.set_path(&format!("{}/", base.path()));
        }
        let mut headers = reqwest::header::HeaderMap::new();
        if let Some(token) = bearer {
            let mut value = reqwest::header::HeaderValue::from_str(&format!("Bearer {token}"))
                .map_err(|_| failure("invalid reference authorization header"))?;
            value.set_sensitive(true);
            headers.insert(reqwest::header::AUTHORIZATION, value);
        }
        let client = Client::builder()
            .default_headers(headers.clone())
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_millis(config.timeout_ms))
            .timeout(Duration::from_millis(config.timeout_ms))
            .build()
            .map_err(|_| failure("cannot construct reference HTTP client"))?;
        let stream_client = Client::builder()
            .default_headers(headers)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_millis(config.timeout_ms))
            .build()
            .map_err(|_| failure("cannot construct reference SSE client"))?;
        Ok(Self {
            permits: Arc::new(Semaphore::new(config.concurrency)),
            observation_permits: Arc::new(Semaphore::new(config.observation_connections)),
            config,
            client,
            stream_client,
            base,
            catalog: Arc::new(OnceCell::new()),
        })
    }
    pub async fn catalog(&self) -> Result<&Catalog> {
        self.catalog
            .get_or_try_init(|| async {
                Catalog::from_options(self.json("codec/codec-options", None).await?)
            })
            .await
    }
    pub(crate) fn url(&self, path: &str) -> Result<Url> {
        self.base
            .join(&format!("dashboard-api/jt808/v1/{path}"))
            .map_err(|_| failure("cannot build reference URL"))
    }
    pub(crate) async fn json(&self, path: &str, body: Option<&Value>) -> Result<Value> {
        let _permit = tokio::time::timeout(
            Duration::from_millis(self.config.timeout_ms),
            self.permits.acquire(),
        )
        .await
        .map_err(|_| failure("reference concurrency wait timed out"))?
        .map_err(|_| failure("reference HTTP service is closed"))?;
        let url = self.url(path)?;
        let request = if let Some(body) = body {
            let bytes = serde_json::to_vec(body)
                .map_err(|_| failure("cannot serialize reference request"))?;
            if bytes.len() > self.config.max_request_bytes {
                return Err(failure("reference request exceeds byte limit"));
            }
            self.client
                .post(url)
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(bytes)
        } else {
            self.client.get(url)
        };
        let mut response = request.send().await.map_err(http_error)?;
        let status = response.status();
        let mut bytes = Vec::new();
        if response
            .content_length()
            .is_some_and(|length| length > self.config.max_response_bytes as u64)
        {
            return Err(failure("reference response exceeds byte limit"));
        }
        while let Some(chunk) = response.chunk().await.map_err(http_error)? {
            if bytes.len() + chunk.len() > self.config.max_response_bytes {
                return Err(failure("reference response exceeds byte limit"));
            }
            bytes.extend_from_slice(&chunk);
        }
        if !status.is_success() {
            return Err(
                failure(format!("reference returned HTTP {}", status.as_u16())).with_raw(&bytes),
            );
        }
        serde_json::from_slice(&bytes)
            .map_err(|_| failure("reference response is not valid JSON").with_raw(&bytes))
    }
}
impl ReferenceCodec for XtreamReference {
    fn capabilities(&self) -> ReferenceFuture<'_, ReferenceCapabilities> {
        Box::pin(async { Ok(self.catalog().await?.capabilities()) })
    }
    fn encode<'a>(
        &'a self,
        message: &'a CodecMessage,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecEncoded>> {
        Box::pin(async {
            let catalog = self.catalog().await?;
            let request = catalog.encode_request(message)?;
            let original = self
                .json("codec/encode-with-entity", Some(&request))
                .await?;
            let parse = || -> Result<Vec<HexBytes>> {
                let trackers = original
                    .as_array()
                    .filter(|v| !v.is_empty())
                    .ok_or_else(|| failure("reference encoding returned no trackers"))?;
                let mut frames = Vec::new();
                for tracker in trackers {
                    crate::trace::check(
                        tracker
                            .get("details")
                            .ok_or_else(|| failure("reference encoder omitted trace details"))?,
                    )?;
                    frames.push(
                        tracker["escapedHexString"]
                            .as_str()
                            .ok_or_else(|| failure("reference encoder omitted escapedHexString"))?
                            .parse()
                            .map_err(|_| {
                                failure("reference encoder returned invalid hexadecimal text")
                            })?,
                    );
                }
                if frames.len() != 1 {
                    return Err(unsupported(
                        "reference unexpectedly fragmented output; fixed per-packet flow IDs are unavailable",
                    ));
                }
                Ok(frames)
            };
            let frames = parse().map_err(|error| {
                error.with_raw(serde_json::to_string(&original).expect("JSON").as_bytes())
            })?;
            Ok(ReferenceResponse {value:CodecEncoded {frames},original,observed_version:message.header.version,limitations:vec!["Reference encoder received explicit version, full-width phone and fixed flowId; returned wire is preserved unchanged.".into()]})
        })
    }
    fn decode<'a>(
        &'a self,
        frames: &'a CodecEncoded,
        version: ProtocolVersion,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecDecoded>> {
        Box::pin(async move {
            let first = frames
                .frames
                .first()
                .ok_or_else(|| failure("reference decode requires frames"))?;
            // Header parsing selects the reference entity. Public body fields come only from
            // the reference trace, never from the local message decoder.
            let header = decode_frame(
                first.as_bytes(),
                DecodeOptions {
                    version: Some(version),
                    ..Default::default()
                },
            )?
            .header
            .header;
            let binding = self
                .catalog()
                .await?
                .binding(version, header.message_id, false)?;
            let original = self
                .json(
                    "codec/decode-with-entity",
                    Some(&json!({"bodyClass":binding.target_class,"hexString":frames.frames})),
                )
                .await?;
            let (value, observed_version, limitations) =
                crate::trace::decode(&original, frames, version).map_err(|error| {
                    let error = if error.category == ErrorCategory::UnsupportedMessage {
                        error
                    } else {
                        failure(format!("reference trace cannot be read: {error}"))
                    };
                    error.with_raw(serde_json::to_string(&original).expect("JSON").as_bytes())
                })?;
            Ok(ReferenceResponse {
                value,
                original,
                observed_version,
                limitations,
            })
        })
    }
}
pub(crate) fn http_error(error: reqwest::Error) -> SimulatorError {
    // reqwest errors include URLs. Keep credentials and endpoint query strings out of reports.
    failure(if error.is_timeout() {
        "reference HTTP request timed out"
    } else if error.is_connect() {
        "reference HTTP connection failed"
    } else {
        "reference HTTP request or response stream failed"
    })
}
