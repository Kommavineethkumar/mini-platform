//! Smoke-test the packaged shell and palette over a native page in a hidden window.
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
            let result = tokio::time::timeout(Duration::from_secs(40), async {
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
                            return palette_over_native_page(&ready).await;
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(150)).await;
                }
            })
            .await
            .unwrap_or_else(|_| Err(anyhow::anyhow!("The desktop rehearsal timed out")));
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
    println!("PASS: packaged shell and three native page occlusion cycles in a hidden window");
    Ok(())
}

#[cfg(target_os = "macos")]
async fn palette_over_native_page(ready: &mini_desktop::Ready) -> anyhow::Result<()> {
    use anyhow::{Context as _, ensure};
    use serde_json::json;

    // This WebKit data store is private to the fixture. Skip setup without installing any app.
    ready
        .shell_eval(
            r#"(() => {
        if (!document.querySelector(".shell.desktop")) {
            localStorage.setItem("mini.onboarded", "true");
            setTimeout(() => location.reload(), 0);
        }
        return true;
    })()"#,
        )
        .await;
    wait_for("main desktop frame", || {
        shell_true(ready, "!!document.querySelector('.shell.desktop')")
    })
    .await?;
    let page = native_page(
        ready,
        "create",
        json!({
            "url": "about:blank",
            "bounds": { "x": 300, "y": 100, "w": 360, "h": 240 },
            "private": true,
            "viewInstance": "rehearsal-browser-fixture",
        }),
    )
    .await?;
    let id = page["id"]
        .as_str()
        .context("The fixture did not get a native page id")?;
    // On macOS Wry queues scripts without their callbacks until the first navigation starts.
    wait_for("native page document", || async {
        native_page(
            ready,
            "eval",
            json!({"id": id, "script": "!!document.body"}),
        )
        .await
        .is_ok_and(|v| v["result"] == true)
    })
    .await?;
    let marker = native_page(
        ready,
        "eval",
        json!({
            "id": id, "script": "(document.body.textContent = 'native rehearsal page')",
        }),
    )
    .await?;
    ensure!(
        marker["result"] == "native rehearsal page",
        "The native page did not load"
    );

    let before = page_frame(ready, id)
        .await
        .context("Missing initial native frame")?;
    ensure!(
        before["visible"] == true
            && before["w"].as_f64().is_some_and(|w| w > 0.0)
            && before["h"].as_f64().is_some_and(|h| h > 0.0),
        "The native page did not start visible with a nonempty frame: {before}"
    );
    let dialog = r#"!!document.querySelector('[role="dialog"][aria-label="Command palette"]')"#;
    for _ in 0..3 {
        ensure!(
            shell_true(ready, "window.__MINI_SHELL__.command('openPalette')").await,
            "The shell did not accept the palette command"
        );
        wait_for("open palette and hidden native page", || async {
            shell_true(ready, dialog).await
                && page_frame(ready, id)
                    .await
                    .is_some_and(|f| f["visible"] == false)
        })
        .await?;
        ensure!(
            shell_true(ready, "window.__MINI_SHELL__.command('togglePalette')").await,
            "The shell did not accept the close palette command"
        );
        wait_for("closed palette and restored native frame", || async {
            !shell_true(ready, dialog).await
                && page_frame(ready, id).await.as_ref() == Some(&before)
        })
        .await?;
    }
    let after = native_page(
        ready,
        "eval",
        json!({
            "id": id, "script": "document.body.textContent",
        }),
    )
    .await?;
    ensure!(
        after == marker,
        "The palette replaced or reloaded the native page"
    );
    native_page(ready, "close", json!({"id": id})).await?;
    let closed = ready
        .frames()
        .await
        .context("Could not check that the native page closed")?;
    ensure!(
        closed["frames"]
            .as_array()
            .is_some_and(|rows| rows.is_empty()),
        "The fixture native view did not close"
    );
    Ok(())
}

#[cfg(target_os = "macos")]
async fn wait_for<F: std::future::Future<Output = bool>>(
    label: &str,
    mut probe: impl FnMut() -> F,
) -> anyhow::Result<()> {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            if probe().await {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    })
    .await
    .map_err(|_| anyhow::anyhow!("Timed out waiting for {label}"))
}

#[cfg(target_os = "macos")]
async fn shell_true(ready: &mini_desktop::Ready, script: &str) -> bool {
    ready.shell_eval(script).await.as_deref() == Some("true")
}

#[cfg(target_os = "macos")]
async fn page_frame(ready: &mini_desktop::Ready, id: &str) -> Option<serde_json::Value> {
    let probe = ready.frames().await?;
    probe["frames"]
        .as_array()?
        .iter()
        .find(|f| f["id"] == id)
        .cloned()
}

#[cfg(target_os = "macos")]
async fn native_page(
    ready: &mini_desktop::Ready,
    op: &str,
    args: serde_json::Value,
) -> anyhow::Result<serde_json::Value> {
    use mini_contract::{Actor, CapCall, CapOutput};
    let app_id = "dev.mini.rehearsal-browser";
    // Exercise the real desktop capability, without installing a package or borrowing any real account grants.
    let result = ready
        .capability
        .call(CapCall {
            actor: Actor::App {
                app_id: app_id.into(),
            },
            app_id: Some(app_id.into()),
            context: Default::default(),
            op: op.into(),
            args,
            constraints: serde_json::json!({}),
            env: ready.env.clone(),
        })
        .await
        .map_err(|e| anyhow::anyhow!("Native fixture {op}: {}", e.message))?;
    match result {
        CapOutput::Json(value) => Ok(value),
        CapOutput::Stream(_) => anyhow::bail!("Unexpected native fixture stream for {op}"),
    }
}

#[cfg(not(target_os = "macos"))]
fn main() -> anyhow::Result<()> {
    anyhow::bail!("The desktop rehearsal requires macOS WebKit")
}
