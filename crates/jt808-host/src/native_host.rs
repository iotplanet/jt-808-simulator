//! Window identities come from the native runtime, never from an IPC payload.
//! Each window has an independent session; generations also fence late calls.
use crate::{
    storage::{identity, invalid},
    *,
};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use tokio::sync::{Mutex as AsyncMutex, watch};

#[derive(Clone)]
pub struct NativeProjectHost {
    host: ProjectHost,
    windows: Arc<Mutex<BTreeMap<String, Arc<Window>>>>,
    remembered: Arc<AsyncMutex<()>>,
}
struct Window {
    transition: AsyncMutex<()>,
    session: Mutex<Option<Session>>,
    changed: watch::Sender<String>,
}
#[derive(Clone)]
struct Session {
    generation: String,
    user: AuthenticatedUser,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSession {
    pub generation: String,
    pub session: SessionSummary,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectEvent {
    pub generation: String,
    pub subscription_id: String,
    #[serde(flatten)]
    pub event: ProjectEvent,
}
pub struct NativeSubscription {
    native: NativeProjectHost,
    window: String,
    generation: String,
    subscription_id: String,
    subscription: ProjectSubscription,
    changed: watch::Receiver<String>,
    invalidations: watch::Receiver<u64>,
}
fn unauthenticated() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Authentication,
        "sign in again in this window",
    )
}
impl NativeProjectHost {
    pub fn new(host: ProjectHost) -> Self {
        Self {
            host,
            windows: Arc::new(Mutex::new(BTreeMap::new())),
            remembered: Arc::new(AsyncMutex::new(())),
        }
    }
    pub fn host(&self) -> &ProjectHost {
        &self.host
    }
    fn window(&self, label: &str) -> Result<Arc<Window>> {
        let mut windows = self.windows.lock().expect("native windows");
        if !windows.contains_key(label) {
            if windows.len() >= 16 {
                return Err(SimulatorError::new(
                    ErrorCategory::Capacity,
                    "native window capacity reached",
                ));
            }
            windows.insert(
                label.into(),
                Arc::new(Window {
                    transition: AsyncMutex::new(()),
                    session: Mutex::new(None),
                    changed: watch::channel(identity()).0,
                }),
            );
        }
        Ok(windows.get(label).expect("inserted window").clone())
    }
    pub async fn user(&self, label: &str, generation: &str) -> Result<AuthenticatedUser> {
        let window = self.window(label)?;
        let session = window
            .session
            .lock()
            .expect("native session")
            .clone()
            .filter(|s| s.generation == generation)
            .ok_or_else(unauthenticated)?;
        self.host.accounts().validate(&session.user).await?;
        Ok(session.user)
    }
    async fn saved_session(&self) -> Result<Option<crate::remembered_session::SavedSession>> {
        let root = self.host.accounts().database().root().to_owned();
        self.host
            .accounts()
            .database()
            .call(move |_| crate::remembered_session::read(&root))
            .await
    }
    async fn forget_saved_session(&self, owner: Option<&str>) -> Result<()> {
        if let Ok(Some(saved)) = self.saved_session().await {
            if owner.is_some_and(|owner| owner != saved.user_id) {
                return Ok(());
            }
            // Revoke first: a failed file removal cannot silently sign in again.
            match self.host.accounts().authenticate(&saved.token).await {
                Ok(user) => self.host.accounts().logout(&user).await?,
                Err(error) if error.category == ErrorCategory::Authentication => {}
                Err(error) => return Err(error),
            }
        }
        let root = self.host.accounts().database().root().to_owned();
        self.host
            .accounts()
            .database()
            .call(move |_| crate::remembered_session::remove(&root))
            .await
    }
    pub async fn login(
        &self,
        label: &str,
        username: &str,
        password: &str,
    ) -> Result<NativeSession> {
        self.login_with_remember(label, username, password, false)
            .await
    }
    pub async fn login_with_remember(
        &self,
        label: &str,
        username: &str,
        password: &str,
        remember: bool,
    ) -> Result<NativeSession> {
        let _remembered = self.remembered.lock().await;
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let login = self
            .host
            .accounts()
            .login_with_remember(username, password, remember)
            .await?;
        let remembered_token = if remember {
            Some(login.token.clone())
        } else {
            None
        };
        let window_login = if remember {
            match self.host.accounts().resume(&login.token).await {
                Ok(window_login) => window_login,
                Err(error) => {
                    if let Ok(user) = self.host.accounts().authenticate(&login.token).await {
                        let _ = self.host.accounts().logout(&user).await;
                    }
                    return Err(error);
                }
            }
        } else {
            login
        };
        let user = self
            .host
            .accounts()
            .authenticate(&window_login.token)
            .await?;
        let notice = if remember {
            let root = self.host.accounts().database().root().to_owned();
            let saved = crate::remembered_session::SavedSession {
                format_version: 1,
                user_id: user.user().id.clone(),
                token: remembered_token.clone().expect("remembered token"),
            };
            let stored = match self.forget_saved_session(None).await {
                Ok(()) => {
                    self.host
                        .accounts()
                        .database()
                        .call(move |_| crate::remembered_session::write(&root, &saved))
                        .await
                }
                Err(error) => Err(error),
            };
            if stored.is_err() {
                if let Ok(user) = self
                    .host
                    .accounts()
                    .authenticate(remembered_token.as_deref().expect("remembered token"))
                    .await
                {
                    let _ = self.host.accounts().logout(&user).await;
                }
                Some("已登录，但未能保存保持登录状态；下次打开请重新登录。".into())
            } else {
                None
            }
        } else {
            self.forget_saved_session(None)
                .await
                .err()
                .map(|_| "已登录，但未能清除此前的保持登录状态。".into())
        };
        let generation = identity();
        let previous = window
            .session
            .lock()
            .expect("native session")
            .replace(Session {
                generation: generation.clone(),
                user,
            });
        window.changed.send_replace(generation.clone());
        if let Some(previous) = previous {
            self.host.accounts().logout(&previous.user).await?;
        }
        Ok(NativeSession {
            generation,
            session: window_login.summary,
            notice,
        })
    }
    pub async fn session(&self, label: &str) -> Result<Option<NativeSession>> {
        let _remembered = self.remembered.lock().await;
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let current = window.session.lock().expect("native session").clone();
        if let Some(current) = current {
            match self.host.accounts().session(&current.user).await {
                Ok(session) => {
                    return Ok(Some(NativeSession {
                        generation: current.generation,
                        session,
                        notice: None,
                    }));
                }
                Err(error) if error.category == ErrorCategory::Authentication => {
                    window.session.lock().expect("native session").take();
                    window.changed.send_replace(identity());
                }
                Err(error) => return Err(error),
            }
        }
        // No system credential API: a missing/unreadable local token simply
        // leaves the normal login form available.
        let Ok(Some(saved)) = self.saved_session().await else {
            return Ok(None);
        };
        match self.host.accounts().resume(&saved.token).await {
            Ok(login) => {
                let user = self.host.accounts().authenticate(&login.token).await?;
                let generation = identity();
                window
                    .session
                    .lock()
                    .expect("native session")
                    .replace(Session {
                        generation: generation.clone(),
                        user,
                    });
                window.changed.send_replace(generation.clone());
                Ok(Some(NativeSession {
                    generation,
                    session: login.summary,
                    notice: None,
                }))
            }
            Err(error) if error.category == ErrorCategory::Authentication => {
                let _ = self.forget_saved_session(None).await;
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }
    pub async fn logout(&self, label: &str, generation: &str) -> Result<()> {
        let _remembered = self.remembered.lock().await;
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let user = self.user(label, generation).await?;
        self.host.accounts().logout(&user).await?;
        let _ = self.forget_saved_session(Some(user.id())).await;
        window.session.lock().expect("native session").take();
        window.changed.send_replace(identity());
        Ok(())
    }
    pub async fn change_password(
        &self,
        label: &str,
        generation: &str,
        current: &str,
        next: &str,
    ) -> Result<()> {
        let _remembered = self.remembered.lock().await;
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let user = self.user(label, generation).await?;
        self.host
            .accounts()
            .change_password(&user, current, next)
            .await?;
        let _ = self.forget_saved_session(Some(user.id())).await;
        window.session.lock().expect("native session").take();
        window.changed.send_replace(identity());
        Ok(())
    }
    pub async fn close_window(&self, label: &str) -> Result<()> {
        let _remembered = self.remembered.lock().await;
        let window = self.windows.lock().expect("native windows").remove(label);
        if let Some(window) = window {
            let _transition = window.transition.lock().await;
            let previous = window.session.lock().expect("native session").take();
            window.changed.send_replace(identity());
            if let Some(session) = previous {
                self.host.accounts().logout(&session.user).await?;
            }
        }
        Ok(())
    }
    pub async fn call(&self, label: &str, generation: &str, request: ProjectCall) -> Result<Value> {
        let user = self.user(label, generation).await?;
        let result = self.host.call(&user, request).await?;
        self.user(label, generation).await?;
        Ok(result)
    }
    pub async fn subscribe(
        &self,
        label: &str,
        generation: &str,
        subscription_id: String,
    ) -> Result<NativeSubscription> {
        if subscription_id.is_empty() || subscription_id.len() > 128 {
            return Err(invalid("invalid subscription identifier", "subscriptionId"));
        }
        let window = self.window(label)?;
        let changed = window.changed.subscribe();
        let user = self.user(label, generation).await?;
        let invalidations = self.host.accounts().invalidations();
        let subscription = self.host.subscribe(&user).await?;
        Ok(NativeSubscription {
            native: self.clone(),
            window: label.into(),
            generation: generation.into(),
            subscription_id,
            subscription,
            changed,
            invalidations,
        })
    }
}
impl NativeSubscription {
    pub async fn events_since(&self, cursor: &str) -> Result<Vec<NativeProjectEvent>> {
        let user = self.native.user(&self.window, &self.generation).await?;
        Ok(self
            .native
            .host
            .events_since(&user, &self.subscription, cursor)
            .await?
            .into_iter()
            .map(|event| NativeProjectEvent {
                generation: self.generation.clone(),
                subscription_id: self.subscription_id.clone(),
                event,
            })
            .collect())
    }
    /// Polling also observes runtime checkpoints and expiration, with no global broadcast.
    pub async fn changed(&mut self) -> Result<()> {
        tokio::select! {
            _=self.changed.changed()=>{}, _=self.invalidations.changed()=>{},
            _=self.subscription.changed()=>{}, _=tokio::time::sleep(std::time::Duration::from_millis(250))=>{}
        }
        self.native.user(&self.window, &self.generation).await?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "native_host_tests.rs"]
mod tests;
