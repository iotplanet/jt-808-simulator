use objc2::rc::autoreleasepool;
use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
use tokio::{runtime::Handle, sync::watch};

pub fn observe(mut running: watch::Receiver<usize>) {
    tokio::spawn(async move {
        while running.wait_for(|count| *count != 0).await.is_ok() {
            let mut until_idle = running.clone();
            let runtime = Handle::current();
            let activity = tokio::task::spawn_blocking(move || {
                if *until_idle.borrow_and_update() == 0 {
                    return;
                }
                // Foundation ends the activity when the token is deallocated.
                autoreleasepool(|_| {
                    let token = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
                        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
                        &NSString::from_str("JT808 project execution"),
                    );
                    runtime.block_on(async {
                        let _ = until_idle.wait_for(|count| *count == 0).await;
                    });
                    drop(token);
                });
            });
            if activity.await.is_err() {
                break;
            }
        }
    });
}
