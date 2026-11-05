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
    pub async fn login(
        &self,
        label: &str,
        username: &str,
        password: &str,
    ) -> Result<NativeSession> {
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let login = self.host.accounts().login(username, password).await?;
        let user = self.host.accounts().authenticate(&login.token).await?;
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
            session: login.summary,
        })
    }
    pub async fn session(&self, label: &str) -> Result<Option<NativeSession>> {
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let current = window.session.lock().expect("native session").clone();
        let Some(current) = current else {
            return Ok(None);
        };
        match self.host.accounts().session(&current.user).await {
            Ok(session) => Ok(Some(NativeSession {
                generation: current.generation,
                session,
            })),
            Err(error) if error.category == ErrorCategory::Authentication => {
                window.session.lock().expect("native session").take();
                window.changed.send_replace(identity());
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }
    pub async fn logout(&self, label: &str, generation: &str) -> Result<()> {
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let user = self.user(label, generation).await?;
        self.host.accounts().logout(&user).await?;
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
        let window = self.window(label)?;
        let _transition = window.transition.lock().await;
        let user = self.user(label, generation).await?;
        self.host
            .accounts()
            .change_password(&user, current, next)
            .await?;
        window.session.lock().expect("native session").take();
        window.changed.send_replace(identity());
        Ok(())
    }
    pub async fn close_window(&self, label: &str) -> Result<()> {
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
