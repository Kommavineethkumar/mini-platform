//! AppKit activation, title bar, fullscreen and window focus.
use super::*;
use crate::macos::{self as appkit, TitleDoubleClick};

pub(crate) struct Mac;
impl Backend for Mac {
    const ENGINE: Engine = Engine::WkWebView;
    const GLASS: bool = true;
    fn display() -> Display {
        Display::AppKit
    }
    fn separate_stores() -> bool {
        appkit::separate_stores()
    }
    fn prepare(_: &Path) -> Self {
        appkit::register_launch_defaults();
        Self
    }
    fn configure_loop(events: &mut EventLoop<UserEvent>, services: bool) {
        use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
        if !services {
            events.set_activation_policy(ActivationPolicy::Prohibited);
            events.set_activate_ignoring_other_apps(false);
        }
    }
    fn install_services() {
        crate::icon::set_macos_app_icon();
        mini_host::biometric::install(std::sync::Arc::new(crate::touch_id::MacGate));
    }
    fn title_double_click(w: &Window) {
        match appkit::title_double_click() {
            TitleDoubleClick::Zoom => w.set_maximized(!w.is_maximized()),
            TitleDoubleClick::Minimize => w.set_minimized(true),
            TitleDoubleClick::Nothing => {}
        }
    }
    fn set_pop_title(window: &Window, title: &str) {
        use tao::platform::macos::WindowExtMacOS;
        // Tao queues set_title asynchronously; set it here on the main thread so placement follows it.
        let ns = window.ns_window() as *const objc2_app_kit::NSWindow;
        // SAFETY: the live Tao window is used on the main thread.
        if let Some(ns) = unsafe { ns.as_ref() } {
            ns.setTitle(&objc2_foundation::NSString::from_str(title));
            crate::macos::place_traffic_lights(window, true);
        }
    }
    fn after_reveal(window: &Window, reveal: &Reveal) {
        if reveal.fullscreen() {
            appkit::enter_full_screen(window);
        }
    }
    fn mouse_released() -> Option<bool> {
        Some(objc2_app_kit::NSEvent::pressedMouseButtons() == 0)
    }
    fn focus_os_window(window: &Window) {
        appkit::focus_window(window);
    }
    fn set_alpha(window: &Window, alpha: f64) {
        appkit::set_alpha(window, alpha);
    }
    fn reduces_motion() -> bool {
        objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()
    }
    fn saves_power() -> bool {
        crate::engine_warmup::low_power_mode()
    }
    fn occluded(window: &Window) -> bool {
        appkit::window_occluded(window)
    }
    fn app_active() -> bool {
        appkit::app_active()
    }
    fn full_screen(window: &Window) -> bool {
        appkit::is_full_screen(window)
    }
    fn set_full_screen(window: &Window, on: bool) {
        appkit::set_full_screen(window, on);
    }
}
