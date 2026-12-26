//! Smoke-test the packaged shell and palette over a native page in a hidden window.
//! Run: cargo run -p mini-desktop --release --features desktop-rehearsal --example desktop_rehearsal
//! For the Agent check, build with MINI_LOCAL_PACKAGES pointing at a trusted, single-package
//! Agent catalogue, then pass `--agent-sha <sha256>` to the example. No model runs are started.

#[cfg(target_os = "macos")]
fn main() -> anyhow::Result<()> {
    mini_host::register_bundled_assets(mini_host::BundledAssets {
        shell_len: || mini_assets::SHELL.len(),
        shell_get: |idx| {
            mini_assets::SHELL.get(idx).map(|f| mini_host::ShellFileRef {
                path: f.path,
                etag: f.etag,
                len: f.len,
                gzip: f.gzip,
                stored: f.stored,
                plain: &f.plain,
            })
        },
        shell_build_id: mini_assets::SHELL_BUILD_ID,
        local_package_ids: || mini_assets::LOCAL_PACKAGES.iter().map(|p| p.id).collect(),
        local_package: |id| mini_assets::local_package(id).map(|p| p.bytes()),
        local_catalog_gz: mini_assets::LOCAL_CATALOG_GZ,
        third_party_licenses_gz: mini_assets::THIRD_PARTY_LICENSES_GZ,
    });
    use objc2_app_kit::NSApplication;
    use objc2_foundation::MainThreadMarker;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    let mut args = std::env::args().skip(1);
    let agent_sha = match (args.next().as_deref(), args.next(), args.next()) {
        (None, None, None) => None,
        (Some("--agent-sha"), Some(sha), None)
            if sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            Some(sha.to_ascii_lowercase())
        }
        _ => anyhow::bail!("Usage: desktop_rehearsal [--agent-sha <sha256>]"),
    };
    let checking_agent = agent_sha.is_some();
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
                            verify_inspectors_stay_disabled(&ready).await?;
                            open_main_frame(&ready).await?;
                            return match agent_sha.as_deref() {
                                Some(sha) => open_packaged_agent(&ready, sha).await,
                                None => palette_over_native_page(&ready).await,
                            };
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
    if checking_agent {
        println!(
            "PASS: the exact packaged Agent initialized and sent its title to the shell in a hidden window"
        );
    } else {
        println!(
            "PASS: packaged shell, three single-page and three resized split-page palette cycles in a hidden window"
        );
    }
    Ok(())
}

#[cfg(target_os = "macos")]
async fn verify_inspectors_stay_disabled(ready: &mini_desktop::Ready) -> anyhow::Result<()> {
    use mini_contract::{Actor, CapCall, ErrorCode};
    use serde_json::json;
    // Only the rehearsal Host's own port and an inert page identifier.
    let port = ready.host_url.rsplit(':').next().unwrap_or_default();
    let address = format!(
        "{}/devtools/inspector.html?ws=127.0.0.1:{port}/devtools/page/A0",
        ready.host_url
    );
    for (op, args) in [
        ("devtools.mode", json!({"enabled":true})),
        (
            "devtools.window",
            json!({"url":address,"title":"Rehearsal inspector"}),
        ),
    ] {
        let reply = ready
            .capability
            .call(CapCall {
                actor: Actor::System,
                app_id: None,
                context: Default::default(),
                op: op.into(),
                args,
                constraints: json!({}),
                env: ready.env.clone(),
            })
            .await;
        anyhow::ensure!(
            matches!(reply, Err(e) if e.code == ErrorCode::Forbidden),
            "The hidden desktop rehearsal did not refuse {op}"
        );
    }
    Ok(())
}

#[cfg(target_os = "macos")]
async fn open_main_frame(ready: &mini_desktop::Ready) -> anyhow::Result<()> {
    // This WebKit data store is private to the fixture. Skip setup without installing any app.
    ready
        .shell_eval(
            r#"(() => {
        if (!document.querySelector(".shell.desktop:not(.setup)")) {
            localStorage.setItem("mini.onboarded", "true");
            setTimeout(() => location.reload(), 0);
        }
        return true;
    })()"#,
        )
        .await;
    wait_for("main desktop frame", || {
        shell_true(
            ready,
            "!!document.querySelector('.shell.desktop:not(.setup)')",
        )
    })
    .await
}

#[cfg(target_os = "macos")]
async fn palette_over_native_page(ready: &mini_desktop::Ready) -> anyhow::Result<()> {
    use anyhow::{Context as _, ensure};
    use serde_json::json;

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
            "id": id, "script": "(document.body.style.background = '#d5f2dc', document.body.textContent = 'native rehearsal page')",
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
    let mut right = None;
    for divider in [None, None, None, Some(600), Some(520), Some(680)] {
        if let Some(x) = divider {
            let right_bounds = json!({"x": x + 4, "y": 100, "w": 896 - x, "h": 240});
            if right.is_none() {
                let page = native_page(
                    ready,
                    "create",
                    json!({
                        "url": "about:blank", "bounds": right_bounds, "private": true,
                        "viewInstance": "rehearsal-browser-right",
                    }),
                )
                .await?;
                let second = page["id"]
                    .as_str()
                    .context("Missing right page")?
                    .to_owned();
                wait_for("right document", || async {
                    native_page(ready, "eval", json!({
                        "id": second, "script": "document.body && (document.body.style.background = '#dde5ff', document.body.textContent = 'right pane')",
                    })).await.is_ok_and(|v| v["result"] == "right pane")
                }).await?;
                right = Some(second);
            }
            for (target, bounds) in [
                (id, json!({"x": 300, "y": 100, "w": x - 300, "h": 240})),
                (
                    right.as_deref().context("Missing split page")?,
                    right_bounds,
                ),
            ] {
                native_page(ready, "setBounds", json!({"id":target, "bounds":bounds})).await?;
                wait_for("native split frame and WebKit viewport", || async {
                    page_frame(ready, target).await.is_some_and(|f| {
                        f["visible"] == true
                            && f["x"].as_f64() == bounds["x"].as_f64()
                            && f["w"].as_f64() == bounds["w"].as_f64()
                    }) && native_page(
                        ready,
                        "eval",
                        json!({"id":target,"script":"window.innerWidth"}),
                    )
                    .await
                    .is_ok_and(|v| v["result"].as_f64() == bounds["w"].as_f64())
                })
                .await?;
                // The native frame and DOM can agree while WebKit still paints the previous size.
                let image = native_page(ready, "capture", json!({"id":target})).await?;
                let width = image["width"].as_u64().context("Missing capture width")?;
                let height = image["height"].as_u64().context("Missing capture height")?;
                let pane_width = bounds["w"].as_u64().context("Missing pane width")?;
                ensure!(
                    height > 0 && width * 240 == height * pane_width,
                    "Unexpected split capture size {width} by {height} for {bounds}"
                );
            }
        }
        let frames = ready.frames().await.context("Missing page geometry")?["frames"].clone();
        ensure!(
            frames
                .as_array()
                .is_some_and(|f| f.len() == if divider.is_some() { 2 } else { 1 }),
            "Unexpected page count"
        );
        ensure!(
            shell_true(ready, "window.__MINI_SHELL__.command('openPalette')").await,
            "The shell did not accept the palette command"
        );
        wait_for("palette mask above the live native page", || async {
            shell_true(ready, dialog).await
                && ready.frames().await.is_some_and(|probe| {
                    probe["overlayAbovePage"] == true && probe["frames"] == frames
                })
        })
        .await?;
        ensure!(
            shell_true(ready, "window.__MINI_SHELL__.command('togglePalette')").await,
            "The shell did not accept the close palette command"
        );
        wait_for("closed palette and restored native frame", || async {
            !shell_true(ready, dialog).await
                && ready.frames().await.is_some_and(|probe| {
                    probe["overlayAbovePage"] == false
                        && probe["occlusion"]["active"] == false
                        && probe["frames"] == frames
                })
        })
        .await?;
    }
    let second = right.context("Missing split page")?;
    let content = native_page(
        ready,
        "eval",
        json!({"id":second,"script":"document.body.textContent"}),
    )
    .await?;
    ensure!(
        content["result"] == "right pane",
        "The right document was replaced"
    );
    native_page(ready, "close", json!({"id":second})).await?;
    native_page(ready, "setBounds", json!({"id":id,"bounds":before["want"]})).await?;
    wait_for("restored single page", || async {
        page_frame(ready, id).await.as_ref() == Some(&before)
    })
    .await?;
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
async fn open_packaged_agent(ready: &mini_desktop::Ready, sha: &str) -> anyhow::Result<()> {
    let expected = serde_json::to_string(sha)?;
    let install = format!(
        r#"(() => {{
        const expected = {expected};
        const token = window.__MINI__.token;
        const req = async (path, body) => {{
            const headers = {{Authorization: 'Bearer ' + token}};
            if (body) headers['Content-Type'] = 'application/json';
            const r = await fetch(path, {{method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body)}});
            if (!r.ok) throw new Error(path + ' returned ' + r.status);
            return r.json();
        }};
        window.__miniAgentCheck = null;
        (async () => {{
            const id = 'dev.mini.agent';
            const cat = await req('/api/v1/catalog?context=current');
            if (!cat.some(app => app.packageId === id && app.source === 'local' && app.sha256 === expected))
                throw new Error('The expected Agent is not in the local catalogue');
            const providers = await req('/api/v1/models/providers');
            if (!Array.isArray(providers) || providers.length)
                throw new Error('The rehearsal Host exposed a model provider');
            const stage = await req('/api/v1/apps/install', {{
                source: {{kind:'catalog', from:'local', packageId:id}}, scope:{{kind:'user'}},
            }});
            const result = stage.status === 'review'
                ? await req('/api/v1/apps/install/confirm', {{reviewId:stage.review.id, grants:['storage.kv']}})
                : stage;
            if (result.status !== 'installed' || result.app?.id !== id || result.app?.sha256 !== expected)
                throw new Error('Installed Agent did not match the expected archive');
            window.__miniAgentCheck = true;
        }})().catch(error => {{ window.__miniAgentCheck = String(error.message); }});
        return true;
    }})()"#
    );
    anyhow::ensure!(
        shell_true(ready, &install).await,
        "Could not start disposable Agent install"
    );
    wait_for("exact Agent install result", || {
        shell_true(ready, "window.__miniAgentCheck != null")
    })
    .await?;
    let installed = ready.shell_eval("window.__miniAgentCheck").await;
    anyhow::ensure!(
        installed.as_deref() == Some("true"),
        "Disposable Agent install failed: {installed:?}"
    );
    // A hidden shell can miss a catalogue refresh while its event stream is suspended. Boot again
    // from the installed state, without depending on delivery of a live install event.
    ready
        .shell_eval("setTimeout(() => location.reload(), 0); true")
        .await;
    wait_for("desktop frame after installation", || {
        shell_true(
            ready,
            "window.__miniAgentCheck === undefined && !!document.querySelector('.shell.desktop:not(.setup)')",
        )
    })
    .await?;

    let watch = r##"(() => {
        window.__miniAgentReady = false;
        window.__miniAgentMessages = [];
        const listener = event => {
            const frame = document.querySelector('iframe[title="Agent"], iframe[title^="Agent · "]');
            if (frame && event.source === frame.contentWindow && typeof event.data?.type === 'string') {
                if (window.__miniAgentMessages.length < 20) window.__miniAgentMessages.push(event.data.type);
                if (event.data.type === 'setTitle' && event.data.subtitle === 'Agent') {
                    window.__miniAgentReady = true;
                    window.removeEventListener('message', listener);
                }
            }
        };
        window.addEventListener('message', listener);
        return true;
    })()"##;
    anyhow::ensure!(
        shell_true(ready, watch).await,
        "Could not observe the Agent frame"
    );
    const AGENT_FRAME: &str =
        r#"!!document.querySelector('iframe[title="Agent"], iframe[title^="Agent · "]')"#;
    const TOGGLE: &str = "window.__MINI_SHELL__.command('toggleAgent')";
    if shell_true(ready, AGENT_FRAME).await {
        anyhow::ensure!(
            shell_true(ready, TOGGLE).await,
            "The shell did not accept closing the restored Agent pane"
        );
        wait_for("restored Agent pane to close", || async {
            !shell_true(ready, AGENT_FRAME).await
        })
        .await?;
    }
    anyhow::ensure!(
        shell_true(ready, TOGGLE).await,
        "The shell did not accept opening the Agent pane"
    );
    if let Err(error) = wait_for("initialized Agent title from its sandboxed iframe", || {
        shell_true(ready, "window.__miniAgentReady === true")
    })
    .await
    {
        let state = ready.shell_eval(r#"({
            frames: [...document.querySelectorAll('iframe')].map(frame => frame.title),
            messages: window.__miniAgentMessages,
            alerts: [...document.querySelectorAll('.frame-note[role="alert"], [role="status"]')].map(x => x.textContent?.slice(0, 120)).slice(0, 10),
            panelButton: !!document.querySelector('[aria-label$="agent panel"]')
        })"#).await;
        anyhow::bail!("{error}; disposable shell state: {state:?}");
    }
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
