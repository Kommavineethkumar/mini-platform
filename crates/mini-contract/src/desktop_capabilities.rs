//! Authenticated GET /api/v1/desktop/capabilities. No identifiers, grants or diagnostics.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Display {
    X11,
    Wayland,
    AppKit,
    Win32,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Notifications {
    Unknown,
    Authorized,
    Denied,
    Unavailable,
}

/// Built-in engine only. Installed engine packs have their own feature reports.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Engine {
    WebKitGtk,
    WkWebView,
    WebView2,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Browser {
    pub engine: Engine,
    pub full_page_capture: bool,
    pub jpeg_capture: bool,
    pub site_blocking: bool,
    pub project_stores: bool,
    pub clear_project_store: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub display: Display,
    /// None while the backend is starting, including a pending Wayland portal probe.
    pub global_shortcuts: Option<bool>,
    pub notifications: Notifications,
    pub tray: bool,
    /// Whole desktop capture is distinct from a browser page snapshot.
    pub screen_capture: bool,
    pub browser: Browser,
}

/// The host retains only a weak reference to the current desktop session.
pub trait Provider: Send + Sync {
    fn snapshot(&self) -> Snapshot;
}
