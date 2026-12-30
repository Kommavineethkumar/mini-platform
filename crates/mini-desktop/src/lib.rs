//! Mini desktop: a native window (Tao + WRY) that shows the shell, and native child webviews for the
//! `host.webview` capability (the Browser app's tabs). See README.md.
//!
//! ```ignore
//! let builder = HostBuilder::new(profile).capabilities(mini_host::default_capabilities()).worker(worker);
//! mini_desktop::run(builder, mini_desktop::DesktopOptions { title: "Mini".into(), dev_tools: false })?;
//! ```

pub use mini_contract;

pub mod automation;
pub mod autoshared;
pub mod autostate;
pub mod background;
pub mod binding;
pub mod cap;
pub mod clipboard;
pub mod cookies;
pub mod deeplink;
pub mod desktop; // `host.desktop`: read and press in other programs, through a backend per platform
pub mod drive;
pub mod edge;
mod engine_warmup;
pub mod events;
pub mod geometry;
pub mod glance;
pub mod island;
pub mod glass;
pub mod ipc;
pub mod linux_display; // Linux: Wayland or X11 for this start, and the fall back to XWayland after failed Wayland starts
pub mod login;
pub mod magnet;
pub mod unfold_dock; // Unfold from the Dock: the opening's plan, motion and steps (the overlay is unfold_dock_mac.rs)
pub mod memory_pressure;
pub mod menubar_files; // files the person picks for the menu bar window's box
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
pub mod notifications; // P3d: native OS notifications
pub mod mackeys;
pub mod occlusion;
pub mod ops;
pub mod page_watch; // what a page does between its load events: on its way, moved within itself, stayed
pub mod picker;
pub mod quit_prompt;
pub mod registry;
pub mod satellite; // Fledge: one Mini app in a process of its own (docs/design/fledge.md)
pub mod screen_picture; // a picture of the screen for the menu bar window's box, only on a press
pub mod scripts;
pub mod shortcuts;
pub mod start_message; // what the person reads when Mini does not start
pub mod sysapp_icons;
pub mod sysapps;
pub mod titlebar;
pub mod window_state;
pub mod winlook; // Windows: what its windows, icons and menus look like, decided without Win32

#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod cef_surface;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod native;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod platform;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
pub mod capabilities;
#[cfg(target_os = "macos")]
mod auto_mac;
#[cfg(target_os = "macos")]
mod auto_mac_ui;
#[cfg(target_os = "macos")]
mod desktop_mac;
#[cfg(target_os = "macos")]
mod lift;
#[cfg(target_os = "macos")]
mod unfold_dock_mac;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod touch_id;
#[cfg(target_os = "linux")]
mod auto_gtk;
#[cfg(target_os = "linux")]
mod lift_gtk;
#[cfg(target_os = "linux")]
mod tips_gtk;
#[cfg(target_os = "linux")]
mod print_gtk;
#[cfg(target_os = "linux")]
mod polkit;
#[cfg(target_os = "linux")]
mod gtk_cookies;
#[cfg(target_os = "linux")]
mod gtk_appearance;
#[cfg(target_os = "linux")]
mod gtk_compositing;
#[cfg(target_os = "linux")]
mod gtk_window;
#[cfg(target_os = "linux")]
#[doc(hidden)] // for tests/closed_pages_x11.rs
pub use gtk_window::free_when_closed;
#[cfg(windows)]
mod auto_win;
#[cfg(windows)]
mod win;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod icon;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod bgrun;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod tray;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod tray_motion;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod app;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod second_launch;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
mod unsaved;
mod way_out;
#[cfg(any(target_os = "macos", target_os = "linux", windows))]
pub use app::{run, run_with, Ready};

#[cfg(all(feature = "desktop-rehearsal", target_os = "macos"))]
pub use app::run_rehearsal;

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
pub fn run(_builder: mini_host::HostBuilder, _opts: DesktopOptions) -> anyhow::Result<()> {
    anyhow::bail!("The Mini desktop window supports macOS, Linux and Windows. Use `mini serve` and open the shell in a browser.")
}

/// What the desktop needs from the binary.
#[derive(Debug, Clone)]
pub struct DesktopOptions {
    /// Window title (macOS hides it; the title bar is part of the shell).
    pub title: String,
    /// Enable the web inspector for the shell, the context menu and View > Reload.
    pub dev_tools: bool,
}

impl Default for DesktopOptions {
    fn default() -> Self {
        DesktopOptions { title: "Mini".into(), dev_tools: false }
    }
}

/// Is there a display to open a window on? Linux needs `DISPLAY` or `WAYLAND_DISPLAY`; macOS and Windows
/// always have one (a Windows session without a desktop cannot run a window at all, and says so itself).
pub fn display_available_with(os: mini_host::os::Os, get: impl Fn(&str) -> Option<String>) -> bool {
    if !os.is_linux() {
        return true;
    }
    ["DISPLAY", "WAYLAND_DISPLAY"].iter().any(|k| get(k).is_some_and(|v| !v.is_empty()))
}

/// The error shown when there is no display.
pub const NO_DISPLAY_MESSAGE: &str =
    "There is no display to open the Mini window on (DISPLAY and WAYLAND_DISPLAY are not set). Run `mini serve` and open the address it prints in a browser.";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_detection() {
        let none = |_: &str| None;
        let x11 = |k: &str| (k == "DISPLAY").then(|| ":0".to_string());
        let wayland = |k: &str| (k == "WAYLAND_DISPLAY").then(|| "wayland-0".to_string());
        let empty = |_: &str| Some(String::new());
        use mini_host::os::Os;
        for os in [Os::Mac, Os::Windows] {
            assert!(display_available_with(os, none), "{os:?}");
            assert!(display_available_with(os, empty), "{os:?}");
        }
        assert!(!display_available_with(Os::Linux, none));
        assert!(!display_available_with(Os::Linux, empty));
        assert!(display_available_with(Os::Linux, x11));
        assert!(display_available_with(Os::Linux, wayland));
    }

    #[test]
    fn options_default_to_a_plain_window() {
        let o = DesktopOptions::default();
        assert_eq!(o.title, "Mini");
        assert!(!o.dev_tools);
    }
}
