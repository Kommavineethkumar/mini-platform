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

impl Linux {
    /// The part of a screen windows may use (no panels or docks), logical: the screen at `at`, or the one with the pointer. On
    /// Wayland the pointer is unknown outside Mini's windows and the compositor places windows itself, so any screen will do.
    pub(crate) fn work_area_at(at: Option<(f64, f64)>) -> Option<crate::window_state::MonitorRect> {
        use gtk::gdk;
        use gtk::prelude::*;
        let display = gdk::Display::default()?;
        let (x, y) = match at {
            Some((x, y)) => (x as i32, y as i32),
            None => display.default_seat().and_then(|s| s.pointer()).map_or((0, 0), |p| {
                let (_, x, y) = p.position();
                (x, y)
            }),
        };
        let r = display.monitor_at_point(x, y)?.workarea();
        (r.width() > 0 && r.height() > 0).then(|| (f64::from(r.x()), f64::from(r.y()), f64::from(r.width()), f64::from(r.height())))
    }
}
