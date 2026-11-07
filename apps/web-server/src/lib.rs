use axum::{
    Extension, Json, Router,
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
use jt808_host::{AuthenticatedUser, ProjectCall, ProjectConfig, ProjectHost};
use jt808_protocol::{ErrorCategory, SimulatorError};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::VecDeque, convert::Infallible, path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::Semaphore;

pub struct WebConfig {
    pub public_origin: String,
    pub secure_cookie: bool,
    pub static_dir: PathBuf,
    pub max_subscriptions: usize,
}
impl WebConfig {
    pub fn local(port: u16, static_dir: PathBuf) -> Self {
        Self {
            public_origin: format!("http://127.0.0.1:{port}"),
            secure_cookie: false,
            static_dir,
            max_subscriptions: 64,
        }
    }
}
struct Application {
    host: ProjectHost,
    origin: String,
    secure: bool,
    static_dir: PathBuf,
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
            ErrorCategory::Authentication => StatusCode::UNAUTHORIZED,
            ErrorCategory::NotFound => StatusCode::NOT_FOUND,
            ErrorCategory::Conflict => StatusCode::CONFLICT,
            ErrorCategory::Capacity => StatusCode::TOO_MANY_REQUESTS,
            ErrorCategory::Io | ErrorCategory::Interrupted => StatusCode::INTERNAL_SERVER_ERROR,
            _ => StatusCode::UNPROCESSABLE_ENTITY,
        };
        Self(status, error)
    }
}
fn denied(status: StatusCode, message: &str) -> WebError {
    WebError(
        status,
        SimulatorError::new(
            if status == StatusCode::UNAUTHORIZED {
                ErrorCategory::Authentication
            } else {
                ErrorCategory::Configuration
            },
            message,
        ),
    )
}
impl WebApplication {
    pub fn new(host: ProjectHost, config: WebConfig) -> jt808_protocol::Result<Self> {
        let origin = config.public_origin.trim_end_matches('/').to_owned();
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
        if config.max_subscriptions == 0 {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "subscription capacity must be positive",
            ));
        }
        let static_dir = config
            .static_dir
            .canonicalize()
            .map_err(|_| SimulatorError::new(ErrorCategory::Io, "static assets unavailable"))?;
        if !static_dir.join("index.html").is_file() {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "static directory requires index.html; build the Web assets first",
            ));
        }
        Ok(Self(Arc::new(Application {
            host,
            origin,
            secure: config.secure_cookie,
            static_dir,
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
            .route("/api/v1/projects", get(projects).post(project_create))
            .route(
                "/api/v1/projects/{id}",
                get(project_get).put(project_save).delete(project_delete),
            )
            .route(
                "/api/v1/projects/{id}/resources/{*name}",
                get(project_resource),
            )
            .route("/api/v1/projects/{id}/export", get(project_export))
            .route("/api/v1/reports/{id}", get(report))
            .route("/api/v1/events", get(events))
            .route("/api/v1/account/password", post(change_password))
            .route_layer(middleware::from_fn_with_state(self.clone(), authenticate));
        Router::new()
            .merge(protected)
            .route("/api/v1/session", get(session).post(login).delete(logout))
            .route("/api/v1/account/register", post(register))
            .route("/api/v1/initialization", get(initialization))
            .fallback(static_file)
            .layer(DefaultBodyLimit::max(upload_bytes))
            .layer(middleware::from_fn_with_state(self.clone(), request_guard))
            .with_state(self.clone())
    }
    async fn authorize(&self, headers: &HeaderMap) -> WebResult<AuthenticatedUser> {
        let token =
            cookie(headers).ok_or_else(|| denied(StatusCode::UNAUTHORIZED, "请先登录。"))?;
        let user = self.0.host.accounts().authenticate(&token).await?;
        if headers
            .get("x-jt808-session")
            .is_some_and(|context| context.to_str().ok() != Some(user.session_context().as_str()))
        {
            return Err(denied(
                StatusCode::UNAUTHORIZED,
                "browser session changed; sign in again",
            ));
        }
        Ok(user)
    }
    fn cookie(&self, token: &str, age: Option<u64>) -> String {
        let lifetime = age
            .map(|age| format!("; Max-Age={age}"))
            .unwrap_or_default();
        format!(
            "jt808_session={token}; Path=/; HttpOnly; SameSite=Strict{lifetime}{}",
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
        .map(|(_, value)| value.to_owned())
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
async fn authenticate(
    State(app): State<WebApplication>,
    mut request: Request,
    next: Next,
) -> Response {
    match app.authorize(request.headers()).await {
        Ok(user) => {
            request.extensions_mut().insert(user);
            next.run(request).await
        }
        Err(error) => error.into_response(),
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Credentials {
    username: String,
    password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoginCredentials {
    username: String,
    password: String,
    #[serde(default)]
    remember: bool,
}
async fn login(
    State(app): State<WebApplication>,
    Json(input): Json<LoginCredentials>,
) -> WebResult<Response> {
    let session = app
        .0
        .host
        .accounts()
        .login_with_remember(&input.username, &input.password, input.remember)
        .await?;
    let user = app.0.host.accounts().authenticate(&session.token).await?;
    let mut response = Json(
        json!({"authenticated":true,"generation":user.session_context(),"session":session.summary}),
    )
    .into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(
            &app.cookie(
                &session.token,
                input
                    .remember
                    .then_some(jt808_host::REMEMBERED_SESSION_TTL.as_secs()),
            ),
        )
        .expect("session cookie"),
    );
    Ok(response)
}
async fn register(
    State(app): State<WebApplication>,
    Json(input): Json<Credentials>,
) -> WebResult<Json<Value>> {
    Ok(Json(json!(
        app.0
            .host
            .accounts()
            .register(&input.username, &input.password)
            .await?
    )))
}
async fn initialization(State(app): State<WebApplication>) -> WebResult<Json<Value>> {
    Ok(Json(app.0.host.initialization().await?))
}
async fn session(State(app): State<WebApplication>, headers: HeaderMap) -> WebResult<Json<Value>> {
    let user = app.authorize(&headers).await?;
    Ok(Json(
        json!({"authenticated":true,"generation":user.session_context(),"session":app.0.host.accounts().session(&user).await?}),
    ))
}
async fn logout(State(app): State<WebApplication>, headers: HeaderMap) -> WebResult<Response> {
    // An old tab must not clear or revoke another tab's replacement cookie.
    if headers.contains_key("x-jt808-session") {
        app.authorize(&headers).await?;
    }
    if let Ok(user) = app.authorize(&headers).await {
        app.0.host.accounts().logout(&user).await?;
    }
    let mut response = Json(json!({"authenticated":false})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&app.cookie("", Some(0))).expect("session cookie"),
    );
    Ok(response)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PasswordChange {
    current_password: String,
    new_password: String,
}
async fn change_password(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(input): Json<PasswordChange>,
) -> WebResult<Response> {
    app.0
        .host
        .accounts()
        .change_password(&user, &input.current_password, &input.new_password)
        .await?;
    let mut response = Json(json!({"authenticated":false})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&app.cookie("", Some(0))).expect("session cookie"),
    );
    Ok(response)
}
async fn rpc(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(request): Json<ProjectCall>,
) -> WebResult<Json<Value>> {
    Ok(Json(app.0.host.call(&user, request).await?))
}
async fn call(
    app: WebApplication,
    user: AuthenticatedUser,
    operation: &str,
    input: Value,
) -> WebResult<Json<Value>> {
    let request = serde_json::from_value(json!({"operation":operation,"input":input}))
        .map_err(|_| denied(StatusCode::UNPROCESSABLE_ENTITY, "invalid operation input"))?;
    Ok(Json(app.0.host.call(&user, request).await?))
}
async fn capabilities(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
) -> WebResult<Json<Value>> {
    call(app, user, "capabilities", json!({})).await
}
async fn codec_encode(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(input): Json<Value>,
) -> WebResult<Json<Value>> {
    call(app, user, "codecEncode", input).await
}
async fn codec_decode(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(input): Json<Value>,
) -> WebResult<Json<Value>> {
    call(app, user, "codecDecode", input).await
}
async fn codec_compare(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(input): Json<Value>,
) -> WebResult<Json<Value>> {
    call(app, user, "compare", input).await
}
async fn snapshot(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
) -> WebResult<Json<Value>> {
    call(app, user, "snapshot", json!({})).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    #[serde(default)]
    offset: u32,
    #[serde(default = "page_limit")]
    limit: u32,
}
fn page_limit() -> u32 {
    50
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Revision {
    revision: Option<u32>,
}
async fn projects(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Query(page): Query<Page>,
) -> WebResult<Json<Value>> {
    call(
        app,
        user,
        "projectList",
        json!({"offset":page.offset,"limit":page.limit}),
    )
    .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewProject {
    name: String,
    description: String,
    config: ProjectConfig,
}
async fn project_create(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(input): Json<NewProject>,
) -> WebResult<Json<Value>> {
    call(
        app,
        user,
        "projectCreate",
        json!({"name":input.name,"description":input.description,"config":input.config}),
    )
    .await
}
async fn project_get(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(id): Path<String>,
    Query(revision): Query<Revision>,
) -> WebResult<Json<Value>> {
    call(
        app,
        user,
        "projectGet",
        json!({"projectId":id,"revision":revision.revision}),
    )
    .await
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveProject {
    expected_revision: u32,
    name: String,
    description: String,
    config: ProjectConfig,
}
async fn project_save(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(id): Path<String>,
    Json(input): Json<SaveProject>,
) -> WebResult<Json<Value>> {
    call(app,user,"projectSave",json!({"projectId":id,"expectedRevision":input.expected_revision,"name":input.name,"description":input.description,"config":input.config})).await
}
async fn project_delete(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(id): Path<String>,
) -> WebResult<Json<Value>> {
    call(app, user, "projectDelete", json!({"projectId":id})).await
}
async fn project_resource(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Path((id, name)): Path<(String, String)>,
    Query(revision): Query<Revision>,
) -> WebResult<Response> {
    let value = app
        .0
        .host
        .call(
            &user,
            ProjectCall::ProjectResource {
                project_id: id,
                revision: revision.revision,
                name,
            },
        )
        .await?;
    let content = value["content"]
        .as_str()
        .ok_or_else(|| {
            denied(
                StatusCode::INTERNAL_SERVER_ERROR,
                "resource content unavailable",
            )
        })?
        .to_owned();
    Ok((
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=jt808-scenario.json",
            ),
        ],
        content,
    )
        .into_response())
}
async fn project_export(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(id): Path<String>,
) -> WebResult<Response> {
    let exported = app
        .0
        .host
        .call(&user, ProjectCall::ProjectExport { project_id: id })
        .await?;
    Ok((
        [(
            header::CONTENT_DISPOSITION,
            "attachment; filename=jt808-project.json",
        )],
        Json(exported["document"].clone()),
    )
        .into_response())
}
async fn report(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(id): Path<String>,
) -> WebResult<Response> {
    let report = app
        .0
        .host
        .call(&user, ProjectCall::RunReport { run_id: id })
        .await?;
    Ok((
        [(
            header::CONTENT_DISPOSITION,
            "attachment; filename=jt808-report.json",
        )],
        Json(report),
    )
        .into_response())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EventQuery {
    #[serde(default)]
    cursor: String,
    generation: Option<String>,
}
async fn events(
    State(app): State<WebApplication>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    Query(query): Query<EventQuery>,
) -> WebResult<Response> {
    if query
        .generation
        .as_ref()
        .is_some_and(|context| context != &user.session_context())
    {
        return Err(denied(
            StatusCode::UNAUTHORIZED,
            "browser session changed; sign in again",
        ));
    }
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
    let subscription = app.0.host.subscribe(&user).await?;
    let invalidations = app.0.host.accounts().invalidations();
    let cursor = headers
        .get("last-event-id")
        .and_then(|h| h.to_str().ok())
        .filter(|s| !s.is_empty())
        .unwrap_or(&query.cursor)
        .to_owned();
    if cursor.len() > 256 {
        return Err(denied(
            StatusCode::UNPROCESSABLE_ENTITY,
            "event cursor exceeds 256 bytes",
        ));
    }
    let stream = stream::unfold(
        (
            app,
            user,
            subscription,
            cursor,
            VecDeque::new(),
            invalidations,
            permit,
        ),
        |(app, user, mut subscription, mut cursor, mut pending, mut invalidations, permit)| async move {
            loop {
                if app.0.host.is_shutting_down()
                    || app.0.host.accounts().session(&user).await.is_err()
                {
                    return None;
                }
                if let Some(event) = pending.pop_front() {
                    let event: jt808_host::ProjectEvent = event;
                    cursor = event.cursor.clone();
                    let event = Event::default()
                        .id(&cursor)
                        .json_data(event)
                        .expect("private event JSON");
                    return Some((
                        Ok::<_, Infallible>(event),
                        (
                            app,
                            user,
                            subscription,
                            cursor,
                            pending,
                            invalidations,
                            permit,
                        ),
                    ));
                }
                pending = match app.0.host.events_since(&user, &subscription, &cursor).await {
                    Ok(events) => events.into(),
                    Err(_) => return None,
                };
                if !pending.is_empty() {
                    continue;
                }
                tokio::select! {result=subscription.changed()=>if result.is_err(){return None;},result=invalidations.changed()=>if result.is_err(){return None;},_=tokio::time::sleep(Duration::from_millis(250))=>{}}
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
