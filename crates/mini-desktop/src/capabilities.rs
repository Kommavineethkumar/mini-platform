//! Live session reports shared by Ready and the authenticated host API.
//! These describe backends, never grants. Keep diagnostics, identifiers and preferences private.

use crate::bgrun::SharedFacts;
use crate::platform::{Backend, Current};
pub use mini_contract::desktop_capabilities::{Browser, Display, Engine, Notifications, Snapshot};
use mini_host::delivery::Delivery;
use std::sync::{Arc, Mutex};

pub(crate) fn current_browser() -> Browser {
    browser_for_engine(Current::ENGINE, Current::separate_stores())
}

fn browser_for_engine(engine: Engine, separate: bool) -> Browser {
    let mac = engine == Engine::WkWebView;
    Browser {
        engine,
        full_page_capture: !mac,
        jpeg_capture: !mac,
        site_blocking: engine == Engine::WebKitGtk,
        project_stores: !mac || separate,
        clear_project_store: (mac && separate) || engine == Engine::WebKitGtk,
    }
}

/// One registry per event loop. Read existing service reports without creating new OS services.
#[derive(Clone)]
pub struct Capabilities {
    display: Display,
    shortcuts: Arc<Mutex<Option<bool>>>,
    facts: SharedFacts,
    delivery: Delivery,
    browser: Browser,
    /// The menu bar window's box can take a picture of the whole screen (crate::screen_picture).
    screen_picture: bool,
}

impl Capabilities {
    pub(crate) fn new(facts: SharedFacts, delivery: Delivery, services: bool) -> Self {
        Self {
            display: Current::display(),
            shortcuts: Arc::new(Mutex::new((!services).then_some(false))),
            facts,
            delivery,
            browser: current_browser(),
            // Without the lab: on Windows it says no for as long as pictures wait in Labs there.
            screen_picture: services && crate::screen_picture::offered(false).contains(&crate::screen_picture::Want::Screen),
        }
    }

    pub(crate) fn set_shortcuts(&self, supported: bool) {
        *self.shortcuts.lock().unwrap_or_else(|e| e.into_inner()) = Some(supported);
    }

    /// Read in-memory reports only. No desktop service is contacted.
    pub fn snapshot(&self) -> Snapshot {
        let notifications = self.delivery.platform_state();
        let tray = self
            .facts
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .tray
            .is_ok();
        Snapshot {
            display: self.display,
            global_shortcuts: *self.shortcuts.lock().unwrap_or_else(|e| e.into_inner()),
            notifications,
            tray,
            screen_capture: self.screen_picture,
            browser: self.browser,
        }
    }
}

impl mini_contract::desktop_capabilities::Provider for Capabilities {
    fn snapshot(&self) -> Snapshot {
        self.snapshot()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn desktop_wire_names_match_the_sdk_on_every_platform() {
        for (display, engine, display_name, engine_name) in [
            (Display::X11, Engine::WebKitGtk, "x11", "webKitGtk"),
            (Display::Wayland, Engine::WebKitGtk, "wayland", "webKitGtk"),
            (Display::AppKit, Engine::WkWebView, "appKit", "wkWebView"),
            (Display::Win32, Engine::WebView2, "win32", "webView2"),
        ] {
            assert_eq!(json!(display), display_name);
            assert_eq!(json!(engine), engine_name);
        }
        #[cfg(windows)]
        assert_eq!(
            (Current::display(), Current::ENGINE),
            (Display::Win32, Engine::WebView2)
        );
        #[cfg(target_os = "macos")]
        assert_eq!(
            (Current::display(), Current::ENGINE),
            (Display::AppKit, Engine::WkWebView)
        );
        #[cfg(target_os = "linux")]
        assert_eq!(Current::ENGINE, Engine::WebKitGtk);
    }

    #[test]
    fn project_profiles_follow_the_macos_store_probe() {
        let old = browser_for_engine(Engine::WkWebView, false);
        assert!(!old.project_stores && !old.clear_project_store);
        let new = browser_for_engine(Engine::WkWebView, true);
        assert!(new.project_stores && new.clear_project_store);
        assert!(!new.full_page_capture && !new.jpeg_capture && !new.site_blocking);
    }

    #[test]
    fn webkitgtk_and_webview2_differ_on_site_filters_and_clearing() {
        for engine in [Engine::WebKitGtk, Engine::WebView2] {
            let browser = browser_for_engine(engine, false);
            assert!(browser.project_stores);
            assert_eq!(browser.clear_project_store, engine == Engine::WebKitGtk);
            assert!(browser.full_page_capture && browser.jpeg_capture);
            assert_eq!(browser.site_blocking, engine == Engine::WebKitGtk);
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn cloned_handles_track_live_reports_without_exposing_reasons() {
        let profile = tempfile::tempdir().unwrap();
        let host = mini_host::HostBuilder::new(profile.path())
            .memory_keystore()
            .port(0)
            .role("desktop")
            .ui_dir(None)
            .detect_agents(false)
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let registry = Capabilities {
            display: Display::X11,
            shortcuts: Arc::default(),
            facts: Arc::new(Mutex::new(crate::bgrun::Facts {
                tray: Ok(()),
                login: None,
            })),
            delivery: host.delivery(),
            browser: current_browser(),
            screen_picture: false,
        };
        let reader = registry.clone();
        let initial = reader.snapshot();
        assert_eq!(initial.global_shortcuts, None);
        assert!(initial.tray);
        registry.set_shortcuts(false);
        registry.facts.lock().unwrap().tray = Err("private tray details".into());
        host.delivery()
            .report_platform(json!({"state":"unavailable","reason":"private bus details"}));
        let updated = reader.snapshot();
        assert_eq!(updated.global_shortcuts, Some(false));
        assert_eq!(updated.notifications, Notifications::Unavailable);
        assert!(!updated.tray);
        assert!(!json!(updated).to_string().contains("private"));
        for (state, expected) in [
            ("authorized", Notifications::Authorized),
            ("denied", Notifications::Denied),
            ("unknown", Notifications::Unknown),
            ("future", Notifications::Unknown),
        ] {
            host.delivery().report_platform(json!({"state":state}));
            assert_eq!(reader.snapshot().notifications, expected);
        }
        host.stop().await.unwrap();
    }

    #[test]
    fn pending_support_is_distinct_from_unavailable() {
        let snapshot = Snapshot {
            display: Display::X11,
            global_shortcuts: None,
            notifications: Notifications::Denied,
            tray: false,
            screen_capture: false,
            browser: browser_for_engine(Engine::WebKitGtk, false),
        };
        assert_eq!(
            json!(snapshot),
            json!({
                "display":"x11", "globalShortcuts":null, "notifications":"denied",
                "tray":false, "screenCapture":false,
                "browser":{"engine":"webKitGtk","fullPageCapture":true,"jpegCapture":true,
                "siteBlocking":true,"projectStores":true,"clearProjectStore":true}
            })
        );
    }
}
