use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{get, post},
};
use futures_util::stream;
use jt808_host::{HostCall, HostRegistry};
use jt808_protocol::{ErrorCategory, SimulatorError};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, VecDeque},
    convert::Infallible,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;

pub struct WebConfig {
    pub password: String,
    pub public_origin: String,
    pub secure_cookie: bool,
    pub session_ttl: Duration,
    pub static_dir: PathBuf,
    pub max_sessions: usize,
    pub max_subscriptions: usize,
}
impl WebConfig {
    pub fn local(password: String, port: u16, static_dir: PathBuf) -> Self {
        Self {
            password,
            public_origin: format!("http://127.0.0.1:{port}"),
            secure_cookie: false,
            session_ttl: Duration::from_secs(8 * 60 * 60),
            static_dir,
            max_sessions: 256,
            max_subscriptions: 64,
        }
    }
}
struct Session {
    expires: Instant,
}
struct Application {
    registry: HostRegistry,
    password_digest: [u8; 32],
    password_salt: [u8; 32],
    origin: String,
    secure: bool,
    ttl: Duration,
    static_dir: PathBuf,
    sessions: Mutex<BTreeMap<String, Session>>,
    max_sessions: usize,
    subscriptions: Arc<Semaphore>,
}
#[derive(Clone)]
pub struct WebApplication(Arc<Application>);
type WebResult<T> = std::result::Result<T, WebError>;
struct WebError(StatusCode, SimulatorError);
impl IntoResponse for WebError {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}
impl From<SimulatorError> for WebError {
    fn from(error: SimulatorError) -> Self {
        let status = match error.category {
            ErrorCategory::Conflict => StatusCode::CONFLICT,
            ErrorCategory::Capacity => StatusCode::PAYLOAD_TOO_LARGE,
            ErrorCategory::Io | ErrorCategory::Interrupted => StatusCode::INTERNAL_SERVER_ERROR,
            _ => StatusCode::UNPROCESSABLE_ENTITY,
        };
        Self(status, error)
    }
}
fn denied(status: StatusCode, message: &str) -> WebError {
    WebError(
        status,
        SimulatorError::new(ErrorCategory::Configuration, message),
    )
}
fn token() -> jt808_protocol::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|_| SimulatorError::new(ErrorCategory::Io, "OS random source unavailable"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn digest(salt: &[u8; 32], password: &str) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(salt);
    hash.update(password.as_bytes());
    hash.finalize().into()
}
impl WebApplication {
    pub fn new(registry: HostRegistry, mut config: WebConfig) -> jt808_protocol::Result<Self> {
        if config.password.is_empty() || config.password.len() > 4096 {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "configure a nonempty shared password of at most 4096 bytes",
            ));
        }
        let origin = config.public_origin.trim_end_matches('/').to_string();
        let uri: axum::http::Uri = origin.parse().map_err(|_| {
            SimulatorError::new(ErrorCategory::Configuration, "invalid public origin")
        })?;
        if !matches!(uri.scheme_str(), Some("http" | "https"))
            || uri.authority().is_none()
            || uri.path() != "/"
            || uri.query().is_some()
            || origin.contains('@')
            || (config.secure_cookie && uri.scheme_str() != Some("https"))
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "public origin must be an HTTP(S) origin; Secure cookie requires HTTPS",
            ));
        }
        if config.session_ttl.is_zero() || config.max_sessions == 0 || config.max_subscriptions == 0
        {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "session and subscription limits must be positive",
            ));
        }
        let mut salt = [0u8; 32];
        getrandom::fill(&mut salt)
            .map_err(|_| SimulatorError::new(ErrorCategory::Io, "OS random source unavailable"))?;
        let password_digest = digest(&salt, &config.password);
        config.password.clear();
        let static_dir = config.static_dir.canonicalize().map_err(|e| {
            SimulatorError::new(ErrorCategory::Io, format!("static assets unavailable: {e}"))
        })?;
        if !static_dir.join("index.html").is_file() {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "static directory requires index.html; run pnpm --filter @jt808/web build",
            ));
        }
        Ok(Self(Arc::new(Application {
            registry,
            password_digest,
            password_salt: salt,
            origin,
            secure: config.secure_cookie,
            ttl: config.session_ttl,
            static_dir,
            sessions: Mutex::new(BTreeMap::new()),
            max_sessions: config.max_sessions,
            subscriptions: Arc::new(Semaphore::new(config.max_subscriptions)),
        })))
    }
    pub fn router(&self, upload_bytes: usize) -> Router {
        let protected = Router::new()
            .route("/api/v1/rpc", post(rpc))
            .route("/api/v1/capabilities", get(capabilities))
            .route("/api/v1/codec/encode", post(codec_encode))
            .route("/api/v1/codec/decode", post(codec_decode))
            .route("/api/v1/codec/compare", post(codec_compare))
            .route("/api/v1/snapshot", get(snapshot))
            .route("/api/v1/jobs", get(jobs).post(start))
            .route("/api/v1/jobs/{id}", get(job))
            .route("/api/v1/jobs/{id}/stop", post(stop))
            .route("/api/v1/resources", get(resources))
            .route(
                "/api/v1/resources/{*name}",
                get(resource_read).put(resource_save),
            )
            .route("/api/v1/reports/{id}", get(report))
            .route("/api/v1/events", get(events))
            .route_layer(middleware::from_fn_with_state(self.clone(), authenticate));
        Router::new()
            .merge(protected)
            .route("/api/v1/session", get(session).post(login).delete(logout))
            .fallback(static_file)
            .layer(DefaultBodyLimit::max(upload_bytes))
            .layer(middleware::from_fn_with_state(self.clone(), request_guard))
            .with_state(self.clone())
    }
    fn authorize(&self, headers: &HeaderMap) -> WebResult<String> {
        let key = cookie(headers)
            .ok_or_else(|| denied(StatusCode::UNAUTHORIZED, "请先登录共享工作区。"))?;
        if self.valid_session(&key) {
            Ok(key)
        } else {
            Err(denied(
                StatusCode::UNAUTHORIZED,
                "登录会话已过期，请重新登录。",
            ))
        }
    }
    fn valid_session(&self, key: &str) -> bool {
        let mut sessions = self.0.sessions.lock().expect("web sessions");
        let now = Instant::now();
        sessions.retain(|_, s| s.expires > now);
        sessions.contains_key(key)
    }
    fn cookie(&self, key: &str, age: u64) -> String {
        format!(
            "jt808_session={key}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{}",
            if self.0.secure { "; Secure" } else { "" }
        )
    }
}
fn cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .filter_map(|s| s.trim().split_once('='))
        .find(|(key, _)| *key == "jt808_session")
        .map(|(_, value)| value.into())
}
async fn request_guard(
    State(app): State<WebApplication>,
    request: Request,
    next: Next,
) -> Response {
    if !matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) {
        let origin = request
            .headers()
            .get(header::ORIGIN)
            .and_then(|h| h.to_str().ok());
        if origin != Some(app.0.origin.as_str()) {
            return denied(StatusCode::FORBIDDEN, "same-origin Origin header required")
                .into_response();
        }
    }
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("same-origin"),
    );
    response.headers_mut().insert(header::CONTENT_SECURITY_POLICY,HeaderValue::from_static("default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"));
    response
}
async fn authenticate(State(app): State<WebApplication>, request: Request, next: Next) -> Response {
    match app.authorize(request.headers()) {
        Ok(_) => next.run(request).await,
        Err(error) => error.into_response(),
    }
}
#[derive(Deserialize)]
struct Login {
    password: String,
}
async fn login(State(app): State<WebApplication>, Json(login): Json<Login>) -> WebResult<Response> {
    if login.password.len() > 4096
        || !bool::from(digest(&app.0.password_salt, &login.password).ct_eq(&app.0.password_digest))
    {
        return Err(denied(StatusCode::UNAUTHORIZED, "访问密码不正确。"));
    }
    let key = token()?;
    let mut sessions = app.0.sessions.lock().expect("web sessions");
    let now = Instant::now();
    sessions.retain(|_, s| s.expires > now);
    if sessions.len() >= app.0.max_sessions {
        return Err(denied(
            StatusCode::TOO_MANY_REQUESTS,
            "session capacity reached",
        ));
    }
    sessions.insert(
        key.clone(),
        Session {
            expires: now + app.0.ttl,
        },
    );
    let mut response = Json(
        json!({"authenticated":true,"sharedWorkspace":true,"expiresInSeconds":app.0.ttl.as_secs()}),
    )
    .into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&app.cookie(&key, app.0.ttl.as_secs())).expect("cookie header"),
    );
    Ok(response)
}
async fn session(State(app): State<WebApplication>, headers: HeaderMap) -> WebResult<Json<Value>> {
    app.authorize(&headers)?;
    Ok(Json(json!({"authenticated":true,"sharedWorkspace":true})))
}
async fn logout(State(app): State<WebApplication>, headers: HeaderMap) -> Response {
    if let Some(key) = cookie(&headers) {
        app.0.sessions.lock().expect("web sessions").remove(&key);
    }
    let mut response = Json(json!({"authenticated":false})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&app.cookie("", 0)).expect("cookie header"),
    );
    response
}
async fn rpc(
    State(app): State<WebApplication>,
    Json(request): Json<HostCall>,
) -> WebResult<Json<Value>> {
    Ok(Json(app.0.registry.call(request).await?))
}
async fn call(app: WebApplication, operation: &str, input: Value) -> WebResult<Json<Value>> {
    let request = serde_json::from_value(json!({"operation":operation,"input":input}))
        .map_err(|_| denied(StatusCode::UNPROCESSABLE_ENTITY, "invalid operation input"))?;
    Ok(Json(app.0.registry.call(request).await?))
}
async fn capabilities(State(app): State<WebApplication>) -> WebResult<Json<Value>> {
    call(app, "capabilities", json!({})).await
}
async fn codec_encode(
    State(app): State<WebApplication>,
    Json(input): Json<Value>,
) -> WebResult<Json<Value>> {
    call(app, "codecEncode", input).await
}
async fn codec_decode(
    State(app): State<WebApplication>,
    Json(input): Json<Value>,
) -> WebResult<Json<Value>> {
    call(app, "codecDecode", input).await
}
async fn codec_compare(
    State(app): State<WebApplication>,
    Json(input): Json<Value>,
) -> WebResult<Json<Value>> {
    call(app, "compare", input).await
}
async fn snapshot(State(app): State<WebApplication>) -> Json<jt808_host::WorkspaceSnapshot> {
    Json(app.0.registry.snapshot().await)
}
async fn jobs(State(app): State<WebApplication>) -> Json<Vec<jt808_host::TaskSummary>> {
    Json(app.0.registry.snapshot().await.tasks)
}
async fn start(
    State(app): State<WebApplication>,
    Json(request): Json<jt808_host::StartRequest>,
) -> WebResult<Json<jt808_host::TaskSummary>> {
    Ok(Json(app.0.registry.start(request).await?))
}
async fn job(
    State(app): State<WebApplication>,
    Path(id): Path<String>,
) -> WebResult<Json<jt808_host::TaskSummary>> {
    Ok(Json(app.0.registry.task(&id).await?))
}
async fn stop(
    State(app): State<WebApplication>,
    Path(id): Path<String>,
) -> WebResult<Json<jt808_host::TaskSummary>> {
    Ok(Json(app.0.registry.stop(&id).await?))
}
async fn resources(State(app): State<WebApplication>) -> WebResult<Json<Value>> {
    call(app, "resources", json!({})).await
}
async fn resource_read(
    State(app): State<WebApplication>,
    Path(name): Path<String>,
) -> WebResult<Json<Value>> {
    call(app, "resourceRead", json!({"name":name})).await
}
#[derive(Deserialize)]
struct SaveResource {
    content: String,
}
async fn resource_save(
    State(app): State<WebApplication>,
    Path(name): Path<String>,
    Json(input): Json<SaveResource>,
) -> WebResult<Json<Value>> {
    call(
        app,
        "resourceSave",
        json!({"name":name,"content":input.content}),
    )
    .await
}
async fn report(State(app): State<WebApplication>, Path(id): Path<String>) -> WebResult<Response> {
    let report = app.0.registry.report(&id).await?;
    let mut response = Json(report).into_response();
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=jt808-report.json"),
    );
    Ok(response)
}
#[derive(Deserialize)]
struct EventQuery {
    #[serde(default)]
    cursor: String,
}
async fn events(
    State(app): State<WebApplication>,
    headers: HeaderMap,
    Query(query): Query<EventQuery>,
) -> WebResult<Response> {
    let key = app.authorize(&headers)?;
    let permit = app
        .0
        .subscriptions
        .clone()
        .try_acquire_owned()
        .map_err(|_| {
            denied(
                StatusCode::TOO_MANY_REQUESTS,
                "event subscription capacity reached",
            )
        })?;
    let cursor = headers
        .get("last-event-id")
        .and_then(|h| h.to_str().ok())
        .filter(|s| !s.is_empty())
        .unwrap_or(&query.cursor)
        .to_owned();
    let updates = app.0.registry.updates();
    let stream = stream::unfold(
        (app, key, cursor, updates, VecDeque::new(), permit),
        |(app, key, mut cursor, mut updates, mut pending, _permit)| async move {
            loop {
                if !app.valid_session(&key) || app.0.registry.is_shutting_down().await {
                    return None;
                }
                if let Some(event) = pending.pop_front() {
                    let event: jt808_host::HostEvent = event;
                    cursor = event.cursor.clone();
                    let event = Event::default()
                        .id(&cursor)
                        .json_data(event)
                        .expect("host event JSON");
                    return Some((
                        Ok::<_, Infallible>(event),
                        (app, key, cursor, updates, pending, _permit),
                    ));
                }
                pending = app.0.registry.events_since(&cursor).await.into();
                if !pending.is_empty() {
                    continue;
                }
                tokio::select! {result=updates.changed()=>if result.is_err(){return None;},_ = tokio::time::sleep(Duration::from_secs(1))=>{}}
            }
        },
    );
    let mut response = Sse::new(stream)
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("keepalive"),
        )
        .into_response();
    response
        .headers_mut()
        .insert("x-accel-buffering", HeaderValue::from_static("no"));
    Ok(response)
}
async fn static_file(State(app): State<WebApplication>, request: Request) -> Response {
    let path = request.uri().path();
    if path.starts_with("/api/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    if !matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD
    ) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let relative = if path == "/" {
        "index.html"
    } else {
        path.trim_start_matches('/')
    };
    if relative.contains(['%', '\\'])
        || std::path::Path::new(relative)
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Ok(file) = app.0.static_dir.join(relative).canonicalize() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !file.starts_with(&app.0.static_dir) || !file.is_file() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mime = match file.extension().and_then(|s| s.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    };
    match tokio::fs::read(file).await {
        Ok(bytes) => ([(header::CONTENT_TYPE, mime)], Body::from(bytes)).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
