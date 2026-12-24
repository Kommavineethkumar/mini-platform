//! Statically selected desktop operations. Toolkit calls stay on the event loop thread.
use crate::app::UserEvent;
use crate::capabilities::{Display, Engine};
use crate::window_state::{Backdrop, MonitorRect, Reveal, RevealCause, WindowState};
use crate::DesktopOptions;
use std::path::Path;
use tao::event_loop::{EventLoop, EventLoopBuilder};
use tao::window::{Window, WindowBuilder};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "linux")]
pub(crate) use linux::Linux as Current;
#[cfg(target_os = "macos")]
pub(crate) use macos::Mac as Current;
#[cfg(windows)]
pub(crate) use windows::Windows as Current;

/// Defaults are Tao operations shared by all platforms. Overrides own the native exceptions.
pub(crate) trait Backend: Sized {
    const ENGINE: Engine;
    const GLASS: bool = false;
    fn display() -> Display;
    fn separate_stores() -> bool {
        false
    }
    fn check_runtime(_opts: &DesktopOptions) -> anyhow::Result<()> {
        Ok(())
    }
    fn prepare(profile: &Path) -> Self;
    fn configure_loop(_events: &mut EventLoop<UserEvent>, _services: bool) {}
    fn window_up(self, _profile: &Path) {}
    fn install_services() {}
    fn backdrop(_profile: &Path) -> Backdrop {
        Backdrop::None
    }
    fn apply_backdrop(_window: &Window, _wanted: Backdrop) -> Backdrop {
        Backdrop::None
    }
    /// Called once for every window Mini makes, right after it is built. `top_edge`: it has Mini's own title bar.
    fn window_built(_window: &Window, _top_edge: bool) {}
    /// The colour the shell paints: what shows of the window itself while its web view is not there yet or lags behind a resize.
    fn window_ground(_window: &Window, _rgb: [u8; 3]) {}
    /// The window moved to a display with another scale.
    fn scale_changed(_window: &Window) {}
    /// Is this the window the person is working in?
    fn window_active(window: &Window) -> bool {
        window.is_focused()
    }
    /// Whether the window is maximized, where the shell is told so (it draws the caption buttons there).
    fn shell_maximized(_window: &Window) -> Option<bool> {
        None
    }
    /// The part of a screen windows are placed in, in logical units.
    fn monitor_rect(m: &tao::monitor::MonitorHandle) -> MonitorRect {
        let sf = m.scale_factor();
        let p = m.position().to_logical::<f64>(sf);
        let s = m.size().to_logical::<f64>(sf);
        (p.x, p.y, s.width, s.height)
    }
    /// The smallest size of a window that opens on this screen.
    fn first_min(min: (f64, f64), _room: Option<MonitorRect>) -> (f64, f64) {
        min
    }
    /// Where the main window opens. `room`: the main screen's.
    fn first_place(state: WindowState, _room: Option<MonitorRect>) -> WindowState {
        state
    }
    fn title_double_click(w: &Window) {
        w.set_maximized(!w.is_maximized());
    }
    fn set_pop_title(w: &Window, title: &str) {
        w.set_title(title);
    }
    fn after_reveal(_window: &Window, _reveal: &Reveal) {}
    fn mouse_released() -> Option<bool> {
        None
    }
    fn focus_os_window(window: &Window) {
        window.set_focus();
    }
    fn occluded(_window: &Window) -> bool {
        false
    }
    fn app_active() -> bool {
        true
    }
    fn full_screen(window: &Window) -> bool {
        window.fullscreen().is_some()
    }
    /// The size of the window's content in logical pixels: what the shell fills, and what `with_inner_size` takes.
    fn content_size(window: &Window) -> tao::dpi::LogicalSize<f64> {
        window.inner_size().to_logical(window.scale_factor())
    }
    /// Whether the desktop tells an app where its windows are and lets it place them.
    fn places_windows() -> bool {
        true
    }
    /// The icon a window is built with.
    fn builder_icon() -> Option<tao::window::Icon> {
        crate::icon::window_icon()
    }
    /// Finish a window of Mini's own (main or pop-out) right after it is built.
    fn dress(_window: &Window) {}
    /// The shell in one of Mini's windows painted a new ground.
    fn ground(_ground: crate::window_state::Ground) {}
    /// Enter or leave full screen. Borderless on the window's own monitor, so the title bar goes and nothing changes video mode.
    fn set_full_screen(window: &Window, on: bool) {
        window.set_fullscreen(on.then_some(tao::window::Fullscreen::Borderless(None)));
    }
}

pub(crate) fn check_runtime(opts: &DesktopOptions) -> anyhow::Result<()> {
    if !crate::display_available_with(mini_host::os::Os::current(), |k| std::env::var(k).ok()) {
        anyhow::bail!(crate::NO_DISPLAY_MESSAGE);
    }
    Current::check_runtime(opts)
}

pub(crate) fn event_loop(
    profile: &Path,
    desktop_services: bool,
) -> (EventLoop<UserEvent>, Current) {
    let startup = Current::prepare(profile);
    let mut events = EventLoopBuilder::<UserEvent>::with_user_event().build();
    Current::configure_loop(&mut events, desktop_services);
    (events, startup)
}

pub(crate) fn configure_window(wb: WindowBuilder, desktop_services: bool) -> WindowBuilder {
    if desktop_services {
        Current::install_services();
    }
    wb.with_window_icon(Current::builder_icon())
}

/// Transparency precedes creation. Pop-outs reuse only the effect the OS actually applied.
pub(crate) struct WindowEffects {
    pub wanted: Backdrop,
    pub active: Backdrop,
}

impl WindowEffects {
    pub(crate) fn prepare(wb: WindowBuilder, profile: &Path) -> (WindowBuilder, Self) {
        let wanted = Current::backdrop(profile);
        let wb = if Current::GLASS || wanted != Backdrop::None {
            wb.with_transparent(true)
        } else {
            wb
        };
        (
            wb,
            Self {
                wanted,
                active: Backdrop::None,
            },
        )
    }

    pub(crate) fn apply(self, window: &Window) -> Self {
        Self {
            active: Current::apply_backdrop(window, self.wanted),
            ..self
        }
    }

    pub(crate) fn vibrant(&self) -> bool {
        Current::GLASS || self.active != Backdrop::None
    }

    pub(crate) fn build_pop(
        &self,
        wb: WindowBuilder,
        target: &tao::event_loop::EventLoopWindowTarget<UserEvent>,
    ) -> Result<Window, tao::error::OsError> {
        let wb = if self.vibrant() {
            wb.with_transparent(true)
        } else {
            wb
        };
        let window = wb.build(target)?;
        Current::window_built(&window, true);
        Current::apply_backdrop(&window, self.active);
        Ok(window)
    }
}

/// Owned by the event loop. Keep the native menu alive until the loop exits.
#[derive(Default)]
pub(crate) struct SystemMenu {
    #[cfg(target_os = "macos")]
    controller: Option<crate::macos::MenuController>,
    #[cfg(any(target_os = "macos", windows))]
    badge: Option<String>,
}

impl SystemMenu {
    pub(crate) fn install(
        &mut self,
        proxy: &tao::event_loop::EventLoopProxy<UserEvent>,
        opts: &DesktopOptions,
    ) {
        #[cfg(target_os = "macos")]
        if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
            self.controller = Some(crate::macos::install(
                mtm,
                proxy.clone(),
                &opts.title,
                opts.dev_tools,
            ));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (proxy, opts);
    }

    pub(crate) fn update(&self, title: &str, items: &[crate::ipc::AppMenuItem]) {
        #[cfg(target_os = "macos")]
        if let Some(controller) = &self.controller {
            controller.update_app_menu(title, items);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (title, items);
    }

    /// How many requests wait, on Mini's Dock icon (macOS) or on the main window's taskbar button (Windows).
    pub(crate) fn update_badge(&mut self, main: &Window, read: impl FnOnce() -> Option<String>) {
        #[cfg(target_os = "macos")]
        {
            let badge = read();
            if badge != self.badge {
                crate::macos::set_dock_badge(badge.as_deref());
                self.badge = badge;
            }
            let _ = main;
        }
        #[cfg(windows)]
        {
            let badge = read();
            if badge != self.badge {
                crate::win_frame::set_taskbar_mark(main, badge.as_deref());
                self.badge = badge;
            }
        }
        #[cfg(target_os = "linux")]
        let _ = (main, read);
    }

    pub(crate) fn uninstall(self) {
        #[cfg(target_os = "macos")]
        drop(self.controller);
    }
}

pub(crate) fn reveal_main(
    window: &Window,
    reveal: &Reveal,
    cause: RevealCause,
    since: &dyn Fn(&str),
) {
    window.set_visible(true);
    since(cause.milestone());
    Current::after_reveal(window, reveal);
}

pub(crate) fn on_screen(window: &Window) -> bool {
    window.is_visible() && !window.is_minimized() && !Current::occluded(window)
}

#[cfg(any(target_os = "linux", test))]
fn gdk_display(name: &str) -> Display {
    match name {
        "GdkX11Display" => Display::X11,
        "GdkWaylandDisplay" => Display::Wayland,
        _ => Display::Unknown,
    }
}

#[test]
fn only_known_gdk_backends_enable_display_specific_behavior() {
    assert_eq!(gdk_display("GdkX11Display"), Display::X11);
    assert_eq!(gdk_display("GdkWaylandDisplay"), Display::Wayland);
    assert_eq!(gdk_display("GdkBroadwayDisplay"), Display::Unknown);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a live display and GDK_BACKEND=x11 or wayland"]
fn opened_display_matches_requested_backend() {
    let expected = match std::env::var("GDK_BACKEND").as_deref() {
        Ok("x11") => Display::X11,
        Ok("wayland") => Display::Wayland,
        _ => panic!("Set GDK_BACKEND to x11 or wayland"),
    };
    gtk::init().expect("open GTK display");
    use gtk::prelude::*;
    let window = gtk::Window::new(gtk::WindowType::Toplevel);
    window.show();
    assert!(window.is_realized());
    assert_eq!(Current::display(), expected);
    window.close();
}
