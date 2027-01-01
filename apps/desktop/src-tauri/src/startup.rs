use jt808_host::NativeProjectHost;
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use std::{future::Future, sync::Mutex};
use tokio::sync::watch;

/// Initialize the workspace on the runtime, leaving the native event loop free
/// to paint and respond. IPC calls share one result, including startup errors.
pub struct NativeStartup {
    ready: Mutex<watch::Receiver<Option<Result<NativeProjectHost>>>>,
}

impl NativeStartup {
    pub fn start(work: impl Future<Output = Result<NativeProjectHost>> + Send + 'static) -> Self {
        Self {
            ready: Mutex::new(Self::spawn(work)),
        }
    }

    fn spawn(
        work: impl Future<Output = Result<NativeProjectHost>> + Send + 'static,
    ) -> watch::Receiver<Option<Result<NativeProjectHost>>> {
        let (ready, receiver) = watch::channel(None);
        tauri::async_runtime::spawn(async move {
            if let Err(unreceived) = ready.send(Some(work.await)) {
                // If the application closed before publishing readiness, don't
                // leave any auto-recovered endpoints running without an owner.
                if let Some(Ok(native)) = unreceived.0 {
                    let _ = native.host().shutdown().await;
                }
            }
        });
        receiver
    }

    /// 仅用户主动重试时替换失败结果。并发重试共用正在启动的宿主，
    /// 已打开的工作区（包括正在后台运行的项目）不能被重建。
    pub fn retry(&self, work: impl Future<Output = Result<NativeProjectHost>> + Send + 'static) {
        let mut current = self.ready.lock().expect("startup");
        let failed = match &*current.borrow() {
            Some(result) => result.is_err(),
            None => current.has_changed().is_err(),
        };
        if failed {
            *current = Self::spawn(work);
        }
    }

    pub fn schema_version(&self) -> Option<u32> {
        let current = self.ready.lock().expect("startup");
        match &*current.borrow() {
            Some(Ok(_)) => Some(jt808_host::SCHEMA_VERSION),
            Some(Err(error)) => error.message_params.get("actual")?.parse().ok(),
            None => None,
        }
    }

    pub async fn ready(&self) -> Result<NativeProjectHost> {
        let mut receiver = self.ready.lock().expect("startup").clone();
        loop {
            if let Some(result) = receiver.borrow_and_update().clone() {
                return result;
            }
            receiver.changed().await.map_err(|_| {
                SimulatorError::new(ErrorCategory::Io, "workspace initialization interrupted")
            })?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::Arc, time::Duration};
    use tokio::sync::Notify;

    #[tokio::test]
    async fn concurrent_commands_share_one_initialized_workspace() {
        let root = std::env::temp_dir().join(format!(
            "jt808-desktop-startup-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let workspace = root.clone();
        let startup = NativeStartup::start(async {
            Err(SimulatorError::new(ErrorCategory::Conflict, "locked"))
        });
        assert!(startup.ready().await.is_err());
        assert_eq!(startup.schema_version(), None);
        startup.retry(async move {
            jt808_host::ProjectHost::open(workspace, Default::default())
                .await
                .map(NativeProjectHost::new)
        });
        startup.retry(async { panic!("concurrent retry must not start another host") });
        let (first, second) = tokio::join!(startup.ready(), startup.ready());
        assert_eq!(startup.schema_version(), Some(jt808_host::SCHEMA_VERSION));
        startup.retry(async { panic!("already initialized") });
        assert!(startup.ready().await.is_ok());
        let first = first.unwrap();
        let second = second.unwrap();
        first
            .host()
            .accounts()
            .register("startup-user", "test-password")
            .await
            .unwrap();
        let session = second
            .login("test-window", "startup-user", "test-password")
            .await
            .unwrap();
        assert_eq!(
            first
                .session("test-window")
                .await
                .unwrap()
                .unwrap()
                .generation,
            session.generation
        );
        first.host().shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn pending_startup_yields_and_all_commands_receive_the_same_failure() {
        let release = Arc::new(Notify::new());
        let worker = release.clone();
        let startup = NativeStartup::start(async move {
            worker.notified().await;
            Err(SimulatorError::new(
                ErrorCategory::Io,
                "test workspace unavailable",
            ))
        });
        // A pending command must yield to other tasks. Canceling one waiter
        // cannot cancel initialization or start a second workspace instance.
        assert!(
            tokio::time::timeout(Duration::from_millis(20), startup.ready())
                .await
                .is_err()
        );
        release.notify_one();
        let (first, second) = tokio::join!(startup.ready(), startup.ready());
        for result in [first, second, startup.ready().await] {
            let Err(error) = result else {
                panic!("expected initialization failure")
            };
            assert_eq!(error.category, ErrorCategory::Io);
            assert_eq!(error.message, "test workspace unavailable");
        }
    }

    #[tokio::test]
    async fn interrupted_initialization_is_an_error_instead_of_an_infinite_wait() {
        let (sender, ready) = watch::channel(None);
        let startup = NativeStartup {
            ready: Mutex::new(ready),
        };
        drop(sender);
        let Err(error) = startup.ready().await else {
            panic!("expected startup error")
        };
        assert_eq!(error.message, "workspace initialization interrupted");
    }
}
