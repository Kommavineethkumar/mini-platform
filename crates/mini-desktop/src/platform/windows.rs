//! WebView2 prerequisites, optional Windows composition, and the frame of Mini's windows (`win_frame.rs`).
use super::*;
use std::cell::RefCell;
use tao::event_loop::EventLoopProxy;
use tao::monitor::MonitorHandle;

thread_local! {
    /// Where a window says that it came to the front or left it: the event loop of this (the main) thread.
    static EVENTS: RefCell<Option<EventLoopProxy<UserEvent>>> = const { RefCell::new(None) };
}

pub(crate) struct Windows;
impl Backend for Windows {
    const ENGINE: Engine = Engine::WebView2;
    fn prepare(_: &Path) -> Self {
        // Before the first window: Windows files a window under the name its process has when it opens.
        crate::win_start::take_taskbar_name();
        Self
    }
    fn configure_loop(events: &mut EventLoop<UserEvent>, _services: bool) {
        EVENTS.with(|e| *e.borrow_mut() = Some(events.create_proxy()));
    }
    fn display() -> Display {
        Display::Win32
    }
    fn check_runtime(opts: &DesktopOptions) -> anyhow::Result<()> {
        crate::win::require_webview2()?;
        if !opts.dev_tools && std::env::var_os("MINI_KEEP_CONSOLE").is_none() {
            crate::win::detach_console_if_alone();
        }
        Ok(())
    }
    fn backdrop(profile: &Path) -> Backdrop {
        crate::win::wanted_backdrop(profile)
    }
    fn apply_backdrop(window: &Window, wanted: Backdrop) -> Backdrop {
        crate::win::apply_backdrop(window, wanted)
    }
    fn window_built(window: &Window, top_edge: bool) {
        let id = window.id();
        crate::win_frame::attach(window, top_edge, move |on| {
            EVENTS.with(|e| {
                if let Some(events) = e.borrow().as_ref() {
                    let _ = events.send_event(UserEvent::WindowActive(id, on));
                }
            });
        });
        crate::win_frame::set_mini_icons(window);
    }
    fn window_ground(window: &Window, [r, g, b]: [u8; 3]) {
        window.set_background_color(Some((r, g, b, 255)));
    }
    fn scale_changed(window: &Window) {
        crate::win_frame::set_mini_icons(window);
    }
    fn window_active(window: &Window) -> bool {
        crate::win_frame::in_front(window)
    }
    fn shell_maximized(window: &Window) -> Option<bool> {
        Some(window.is_maximized())
    }
    fn monitor_rect(m: &MonitorHandle) -> MonitorRect {
        crate::win_frame::room(m)
    }
    fn first_min(min: (f64, f64), room: Option<MonitorRect>) -> (f64, f64) {
        crate::winlook::fitted_min(min, room)
    }
    fn first_place(state: WindowState, room: Option<MonitorRect>) -> WindowState {
        crate::winlook::placed_first(state, room)
    }
}
