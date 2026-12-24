//! Select the recovery backend before GTK starts, then report the actual connection.
use super::*;
use gtk::prelude::*;

pub(crate) struct Linux(crate::linux_display::Plan);
impl Backend for Linux {
    const ENGINE: Engine = Engine::WebKitGtk;
    fn prepare(profile: &Path) -> Self {
        Self(crate::linux_display::prepare(profile))
    }
    fn window_up(self, profile: &Path) {
        crate::linux_display::window_up(profile, &self.0);
    }
    fn display() -> Display {
        gtk::gdk::Display::default().map_or(Display::Unknown, |d| gdk_display(d.type_().name()))
    }
    fn configure_loop(_events: &mut EventLoop<UserEvent>, _services: bool) {
        crate::icon::set_default_window_icons();
    }
    /// None: every window has the list `set_default_window_icons` gave, and one large icon here would replace it.
    fn builder_icon() -> Option<tao::window::Icon> {
        None
    }
    /// A maximized or tiled GTK window with its own title bar counts that bar in tao's `inner_size`.
    fn content_size(window: &Window) -> tao::dpi::LogicalSize<f64> {
        crate::gtk_window::content_size(window).into()
    }
    /// The window manager can leave full screen (or enter it) without Mini asking.
    fn full_screen(window: &Window) -> bool {
        crate::gtk_window::full_screen(window)
    }
    fn places_windows() -> bool {
        Self::display() != Display::Wayland
    }
    fn focus_os_window(window: &Window) {
        window.set_focus();
        crate::gtk_window::take_focus(window);
    }
    fn dress(window: &Window) {
        crate::gtk_window::dress(window);
    }
    fn ground(ground: crate::window_state::Ground) {
        crate::gtk_window::set_ground(ground);
    }
}
