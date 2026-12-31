//! Shell webview construction, platform chrome, native geometry and snapshots.
use super::*;

impl Native {
    #[cfg(any(target_os = "macos", windows))]
    pub(super) fn build_main(builder: WebViewBuilder<'_>, window: &Window) -> anyhow::Result<(WebView, Layer)> {
        // As a child of the content view / window (not `build`), so child webviews can be stacked on top of it.
        let view = builder.build_as_child(window)?;
        // macOS: the file panel is Mini's, not wry's (which panics when macOS gives no panel).
        #[cfg(target_os = "macos")]
        if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
            use wry::WebViewExtMacOS as _;
            crate::auto_mac_ui::install_open_panel(mtm, &view.webview());
            // The shell's web view is the first one made, and every later one is the same class.
            crate::macos::give_pages_the_edit_chords(&view.webview());
        }
        Ok((view, ()))
    }

    #[cfg(target_os = "linux")]
    pub(super) fn build_main(builder: WebViewBuilder<'_>, window: &Window) -> anyhow::Result<(WebView, Layer)> {
        use tao::platform::unix::WindowExtUnix;
        let vbox = window.default_vbox().ok_or_else(|| anyhow::anyhow!("the window has no GTK container"))?;
        let overlay = gtk::Overlay::new();
        vbox.pack_start(&overlay, true, true, 0);
        overlay.show();
        let view = builder.build_gtk(&overlay)?;
        crate::gtk_compositing::guard(&view);
        crate::gtk_window::free_when_closed(&view);
        crate::gtk_window::enable_spell_checking(&view);
        crate::tips_gtk::install(&view.webview());
        crate::print_gtk::let_pages_turn_the_paper(&view.webview());
        // Diagnostics: MINI_WEBVIEW_CONSOLE=1 prints the shell's and app frames' console to stdout.
        if std::env::var("MINI_WEBVIEW_CONSOLE").is_ok_and(|v| v == "1") {
            use webkit2gtk::SettingsExt as _;
            if let Some(settings) = webkit2gtk::WebViewExt::settings(&view.webview()) {
                settings.set_enable_write_console_messages_to_stdout(true);
            }
        }
        let positions: Rc<std::cell::RefCell<HashMap<String, gtk::gdk::Rectangle>>> = Rc::default();
        {
            let positions = positions.clone();
            overlay.connect_get_child_position(move |_, child| positions.borrow().get(child.widget_name().as_str()).copied());
        }
        Ok((view, Layer { overlay, positions }))
    }
}

/// The shell webview of a window (the main one, or a pop-out's): token injection, the IPC nonce, navigation
/// limited to the host's origin, links out to the system browser. Linux also gets the overlay for pages.
pub(super) fn build_shell(contexts: &mut Contexts, window: &Window, spec: ShellSpec) -> anyhow::Result<(WebView, Layer)> {
    let ShellSpec { ground, window_id, env, url, mut setup, host_url, dev_tools, desktop_services, vibrant, ipc, ipc_nonce, notify } = spec;
    // Another computer's shell: no programmatic clipboard, and only plain web links leave for the system browser.
    let remote = env.is_some();
    setup.engine_clipboard_off |= !desktop_services;
    let steps = setup.build_steps();
    // Linux: the palette and the tray popover draw their own rounded card, so nothing is painted behind its corners.
    #[cfg(target_os = "linux")]
    let vibrant = vibrant || ([PALETTE_WINDOW, MENUBAR_WINDOW].contains(&window_id.as_str()) && crate::gtk_window::see_through());
    #[cfg(not(target_os = "macos"))]
    let _ = env;
    let size = Current::content_size(window);
    let full = Bounds { x: 0.0, y: 0.0, w: size.width, h: size.height };

    let nav_host = host_url.clone();
    let ext_host = host_url.clone();
    let ipc_check = ipc_nonce;
    let (gone_note, gone_win) = (notify.clone(), window_id.clone());
    let reload_note = notify;
    let builder = {
        #[cfg(target_os = "linux")]
        let b = WebViewBuilder::new_with_web_context(&mut contexts.shell);
        #[cfg(target_os = "macos")]
        let b = {
            let _ = &contexts;
            // A remote environment's shell is served from `127.0.0.1:<port>`, and ports are reused: its storage
            // (localStorage, IndexedDB, cookies) lives in a store of its own environment, never the local shell's
            // nor a removed environment's that had the same port.
            if desktop_services {
                WebViewBuilder::new().with_data_store_identifier(env.map_or(SHELL_STORE_ID, |env| environment_store_id(env.as_str())))
            } else {
                WebViewBuilder::new().with_incognito(true).with_focused(false)
            }
        };
        // The shell is a page of Mini, not a browser: no F5, Ctrl+F, Ctrl+P or F12 of Edge's own. Every window's
        // shell shares the first one's environment (one set of browser processes) once there is one.
        #[cfg(windows)]
        let b = match contexts.env.clone() {
            Some(env) => WebViewBuilder::new().with_environment(env),
            None => WebViewBuilder::new_with_web_context(&mut contexts.web),
        }
        .with_profile_name(SHELL_PROFILE)
        .with_browser_accelerator_keys(false);
        b
    };
    // `with_initialization_script_for_main_only(_, true)` is what `with_initialization_script` does.
    #[cfg(target_os = "linux")]
    let builder = if window_id == MENUBAR_WINDOW {
        let notify = reload_note.clone();
        builder.with_drag_drop_handler(crate::menubar_files::drops(std::sync::Arc::new(move |a| notify(NativeNote::MenubarDrop(a)))))
    } else {
        builder
    };
    let builder = setup
        .wry_scripts()
        .into_iter()
        .fold(builder, |b, (source, main_only)| b.with_initialization_script_for_main_only(source, main_only))
    .with_devtools(dev_tools)
    // macOS and Windows with a backdrop: the window is glass; the shell paints only its cards.
    .with_transparent(vibrant)
    .with_on_page_load_handler(move |event, _url| {
        if matches!(event, PageLoadEvent::Started) {
            reload_note(NativeNote::ShellLoading { win: window_id.clone() });
        }
    })
    .with_clipboard(desktop_services && !remote)
    .with_accept_first_mouse(true)
    .with_bounds(full.to_rect())
    .with_ipc_handler({
        let origin = host_url.clone();
        move |req| {
            // Only the shell's own pages may talk to the desktop (the URL is the frame's on macOS, the main frame's on Linux).
            // App iframes can reach WebKit's handler too, so the message must also carry the nonce.
            if crate::ops::same_origin(&origin, &req.uri().to_string()) {
                match crate::ipc::open_envelope(req.body(), &ipc_check) {
                    Some(msg) => ipc(msg),
                    None => tracing::debug!("ignored an IPC message without the shell's nonce"),
                }
            }
        }
    })
    // Off its origin a shell navigation is cancelled; another computer's shell has a plain web link opened in the
    // system browser instead (the same rule as its links), so it can never show anything but its endpoint.
    .with_navigation_handler(move |url| match crate::ipc::shell_navigation(&nav_host, &url, remote) {
        crate::ipc::Navigation::Allow => true,
        crate::ipc::Navigation::OpenOutside if !desktop_services => false,
        crate::ipc::Navigation::OpenOutside => {
            if let Err(e) = crate::ipc::open_external(&url) {
                tracing::debug!("not opening a link from the shell: {}", e.message);
            }
            false
        }
        crate::ipc::Navigation::Cancel => {
            // The URL comes from the page: only whether it was another computer's shell is logged.
            tracing::debug!(remote, "blocked a navigation of the shell");
            false
        }
    })
    .with_new_window_req_handler(move |url, _features| {
        // `target="_blank"` links in the shell open outside: the system browser, or the mail, phone or messages app.
        if !desktop_services || url.starts_with(&ext_host) {
            return NewWindowResponse::Deny;
        }
        if remote && !crate::ipc::remote_link_allowed(&url) {
            tracing::debug!("a remote environment's shell asked to open a link it may not");
            return NewWindowResponse::Deny;
        }
        if let Err(e) = crate::ipc::open_pressed_link(&url) {
            tracing::debug!("not opening a link from the shell: {}", e.message);
        }
        NewWindowResponse::Deny
    });
    // The steps run back to back, before the run loop turns: an unloaded webview is never shown.
    // Until the page paints, the web view shows the ground the shell last painted (its theme pack's colour, in its
    // scheme), not the engine's white. A glass window is transparent: its first frame is the window's appearance, set here.
    let builder = match ground {
        Some(g) => {
            #[cfg(target_os = "macos")]
            crate::macos::set_appearance(window, if g.dark { crate::ipc::Appearance::Dark } else { crate::ipc::Appearance::Light });
            if vibrant { builder } else { builder.with_background_color((g.rgb[0], g.rgb[1], g.rgb[2], 255)) }
        }
        None => builder,
    };
    // macOS ends a web content process to take its memory back (and one can crash). The web view is then an empty pane
    // with no page left to ask for anything, so native is told and loads the shell again ([`NativeNote::ShellGone`]).
    let gone = move || gone_note(NativeNote::ShellGone { win: gone_win.clone() });
    #[cfg(target_os = "macos")]
    let builder = builder.with_on_web_content_process_terminate_handler(gone);
    // An app frame saves a file with a Blob and `<a download>`. With no handler, WebKit (macOS and Linux) saves nothing while
    // the app believes it did, so it goes to Downloads under a name no file there has yet (as pages' downloads do).
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let builder = if desktop_services {
        builder
            .with_download_started_handler(|_url, path| match downloads_dir() {
                Some(downloads) => {
                    *path = download_path(&downloads, path);
                    true
                }
                None => false,
            })
            .with_download_completed_handler(|_url, _path, ok| {
                if !ok {
                    tracing::warn!("a download from an app in the shell did not finish");
                }
            })
    } else {
        builder
    };
    // Linux: with nobody to answer, WebKit refuses the microphone, and Voice never hears a word.
    #[cfg(target_os = "linux")]
    let builder = if desktop_services && !remote { builder.with_permission_handler(crate::gtk_window::shell_may) } else { builder };
    let mut builder = Some(builder);
    let mut built: Option<(WebView, Layer)> = None;
    for step in steps {
        match (*step, &built) {
            (ShellStep::Build { load }, None) => {
                let Some(b) = builder.take() else { anyhow::bail!("a shell webview is built once") };
                built = Some(Native::build_main(if load { b.with_url(&url) } else { b }, window)?);
            }
            #[cfg(target_os = "macos")]
            (ShellStep::SwitchClipboardOff, Some((view, _))) => {
                // Once per window that lacks a switch (no page data), so no such remote window is silent.
                let off = crate::macos::switch_off_script_clipboard(view);
                if !off.all() {
                    if !desktop_services {
                        anyhow::bail!("This WebKit cannot isolate script clipboard access for a desktop rehearsal.");
                    }
                    tracing::warn!(?off, "this WebKit lacks an engine clipboard switch: a remote window is then only script-guarded");
                }
            }
            (ShellStep::Load, Some((view, _))) => view.load_url(&url)?,
            (step, _) => anyhow::bail!("shell build step {step:?} out of order"),
        }
    }
    let built = built.ok_or_else(|| anyhow::anyhow!("the shell webview was not built"))?;
    #[cfg(target_os = "linux")]
    crate::auto_gtk::on_process_ended(&built.0, gone);
    #[cfg(windows)]
    crate::auto_win::on_process_ended(&built.0, gone);
    Ok(built)
}

/// Platform chrome of a freshly built window: macOS autoresizing, no content insets, glass and traffic lights
/// (the main window's on the sidebar's first row, a pop-out's on its slim title bar); keyboard focus for the shell.
pub(super) fn window_chrome(window: &Window, main: &WebView, pop: bool) {
    #[cfg(target_os = "macos")]
    {
        // Resize with the window without waiting for our Resized handler.
        use objc2_app_kit::NSAutoresizingMaskOptions;
        let wk = main.webview();
        wk.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
        // CSS y = 0 must be the window's top edge, not below the (transparent) title bar.
        crate::macos::no_content_insets(&wk);
        // Glass behind the transparent shell, and the traffic lights where the shell's bar has room for them.
        crate::macos::install_vibrancy(window);
        crate::macos::place_traffic_lights(window, pop);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, pop);
    let _ = main.focus();
}

/// Take a JPEG snapshot ([`crate::occlusion::SNAPSHOT_FORMAT`]) of a page as it is on screen. The callback runs
/// later, on the main thread. macOS: `WKWebView takeSnapshotWithConfiguration`. Linux:
/// `webkit_web_view_get_snapshot`. Windows: `CoreWebView2.CapturePreview`.
pub(super) fn snapshot(view: &WebView, done: SnapDone) {
    #[cfg(target_os = "macos")]
    {
        crate::macos::snapshot(&view.webview(), crate::macos::SnapFormat::Jpeg, done);
    }
    #[cfg(windows)]
    {
        crate::win::capture_jpeg(&view.webview(), done);
    }
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt as _;
        let wk = view.webview();
        wk.snapshot(webkit2gtk::SnapshotRegion::Visible, webkit2gtk::SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |res| {
            done(res.map_err(|e| e.to_string()).and_then(|surface| surface_to_jpeg(&surface)));
        });
    }
}

/// A cairo surface (WebKitGTK snapshot) as base64 JPEG at [`crate::occlusion::JPEG_QUALITY`].
#[cfg(target_os = "linux")]
fn surface_to_jpeg(surface: &gtk::cairo::Surface) -> Result<String, String> {
    use base64::Engine as _;
    let image = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| "the snapshot is not an image".to_string())?;
    let (w, h) = (image.width(), image.height());
    if w <= 0 || h <= 0 {
        return Err("the snapshot is empty".into());
    }
    let pixbuf = gtk::gdk::pixbuf_get_from_surface(surface, 0, 0, w, h).ok_or("could not read the snapshot")?;
    // gdk-pixbuf's JPEG saver takes the quality as a 0..100 string and ignores the surface's alpha channel.
    let quality = ((crate::occlusion::JPEG_QUALITY * 100.0).round() as u8).to_string();
    let jpeg = pixbuf.save_to_bufferv("jpeg", &[("quality", quality.as_str())]).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(jpeg))
}

/// Where a page's native view is (window logical pixels, top-left) and whether it is shown.
pub(super) fn native_frame(view: &WebView, main: &WebView, scale: f64) -> (Bounds, bool) {
    #[cfg(target_os = "macos")]
    {
        let _ = (main, scale);
        crate::macos::frame_of(&view.webview())
    }
    #[cfg(windows)]
    {
        // wry reports the child window's rect in physical pixels of the top-level window.
        let _ = main;
        let r = view.bounds().unwrap_or_default();
        let (p, s) = (r.position.to_logical::<f64>(scale), r.size.to_logical::<f64>(scale));
        (Bounds { x: p.x, y: p.y, w: s.width, h: s.height }, crate::win::is_visible(&view.controller()))
    }
    #[cfg(target_os = "linux")]
    {
        let _ = scale;
        // Relative to the shell view, whose (0, 0) is the shell's CSS (0, 0).
        let gw = view.webview();
        let a = gw.allocation();
        let (x, y) = gw.translate_coordinates(&main.webview(), 0, 0).unwrap_or((a.x(), a.y()));
        let shown = gw.is_visible() && gw.is_mapped();
        (Bounds { x: x as f64, y: y as f64, w: a.width() as f64, h: a.height() as f64 }, shown)
    }
}
