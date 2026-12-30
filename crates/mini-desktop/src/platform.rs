//! Statically selected desktop operations. Toolkit calls stay on the event loop thread.
use crate::app::UserEvent;
use crate::capabilities::{Display, Engine};
use crate::window_state::{Backdrop, Reveal, RevealCause};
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

/// Whether this system draws its windows with the large corner: 16 points for a window without a toolbar, since macOS 26 (10
/// before it). The shell then gives its page card the corner that runs beside the window's (`html.mini-round`, styles.css).
pub(crate) fn round_windows() -> bool {
    #[cfg(target_os = "macos")]
    return objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion().majorVersion >= 26;
    #[cfg(not(target_os = "macos"))]
    false
}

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
    /// How much of `window` can be seen, 0 to 1. Windows has no way for a window with a web page in it, and shows it.
    fn set_alpha(_window: &Window, _alpha: f64) {}
    /// The system asks apps to keep movement down.
    fn reduces_motion() -> bool {
        false
    }
    /// The computer saves its battery.
    fn saves_power() -> bool {
        false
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
        Current::apply_backdrop(&window, self.active);
        Ok(window)
    }
}

/// Owned by the event loop. Keep the native menu alive until the loop exits.
#[derive(Default)]
pub(crate) struct SystemMenu {
    #[cfg(target_os = "macos")]
    controller: Option<crate::macos::MenuController>,
    #[cfg(target_os = "macos")]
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

    pub(crate) fn update_badge(&mut self, read: impl FnOnce() -> Option<String>) {
        #[cfg(target_os = "macos")]
        {
            let badge = read();
            if badge != self.badge {
                crate::macos::set_dock_badge(badge.as_deref());
                self.badge = badge;
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = read;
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

/// Whether what the lab `labs.unfold` moves outside Mini's main window (the menu bar icon and its window) may move now.
pub(crate) fn may_move(pref: crate::unfold_dock::Pref) -> bool {
    pref.flies(Current::reduces_motion()) && !Current::saves_power()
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
