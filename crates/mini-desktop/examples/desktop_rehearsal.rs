//! Smoke-test the packaged shell in hidden macOS WebKit with a disposable Host.
//! Run: cargo run -p mini-desktop --release --features desktop-rehearsal --example desktop_rehearsal

#[cfg(target_os = "macos")]
fn main() -> anyhow::Result<()> {
    use objc2_app_kit::NSApplication;
    use objc2_foundation::MainThreadMarker;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    let outcome = Arc::new(Mutex::new(None));
    let report = outcome.clone();
    mini_desktop::run_rehearsal(move |ready| {
        let rt = ready.runtime.clone();
        rt.spawn(async move {
            let result = tokio::time::timeout(Duration::from_secs(20), async {
                loop {
                    let probe = ready
                        .shell_eval(
                            r##"
                        (() => ({
                            ready: !!document.querySelector("#root .onb-wrap, #root #main"),
                            failed: !!document.querySelector("#root .boot[role=alert]"),
                            loopback: location.origin === window.__MINI__?.hostUrl
                                && location.hostname === "127.0.0.1",
                            clipboardOff: typeof navigator.clipboard === "undefined",
                        }))()
                    "##,
                        )
                        .await;
                    if let Some(value) =
                        probe.and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                    {
                        anyhow::ensure!(
                            value["failed"] != true,
                            "The packaged shell showed a startup error"
                        );
                        if value["ready"] == true {
                            anyhow::ensure!(
                                value["loopback"] == true,
                                "The shell did not use its loopback Host"
                            );
                            anyhow::ensure!(
                                value["clipboardOff"] == true,
                                "The shell exposed the script clipboard"
                            );
                            let windows = ready.windows().await;
                            anyhow::ensure!(
                                windows.as_ref().and_then(|v| v.as_array()).is_some_and(
                                    |rows| rows.len() == 1
                                        && rows[0]["id"] == "main"
                                        && rows[0]["visible"] == false
                                ),
                                "The rehearsal did not stay in its single hidden window"
                            );
                            return Ok(());
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(150)).await;
                }
            })
            .await
            .unwrap_or_else(|_| Err(anyhow::anyhow!("The packaged shell did not finish booting")));
            *report.lock().unwrap() = Some(result);
            ready.quit();
        });
    })?;
    outcome
        .lock()
        .unwrap()
        .take()
        .ok_or_else(|| anyhow::anyhow!("The rehearsal quit before recording a result"))??;
    let mtm = MainThreadMarker::new()
        .ok_or_else(|| anyhow::anyhow!("The rehearsal must run on the main thread"))?;
    anyhow::ensure!(
        !NSApplication::sharedApplication(mtm).isActive(),
        "The rehearsal app took focus"
    );
    println!(
        "PASS: packaged shell booted hidden on its disposable loopback Host with no script clipboard"
    );
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn main() -> anyhow::Result<()> {
    anyhow::bail!("The desktop rehearsal requires macOS WebKit")
}
