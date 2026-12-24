//! Select the recovery backend before GTK starts, then report the actual connection.
use super::*;
use gtk::prelude::*;

pub(crate) struct Linux(crate::linux_display::Plan);
impl Backend for Linux {
    const ENGINE: Engine = Engine::WebKitGtk;
    fn prepare(profile: &Path) -> Self {
        crate::linux_display::prepare_dialogs();
        Self(crate::linux_display::prepare(profile))
    }
    fn configure_loop(_events: &mut EventLoop<UserEvent>, _services: bool) {
        crate::linux_display::dialogs_prepared();
    }
    fn window_up(self, profile: &Path) {
        crate::linux_display::window_up(profile, &self.0);
    }
    fn focus_os_window(window: &Window) {
        use tao::platform::unix::WindowExtUnix as _;
        // The desktop's word that the person asked for this window (`mini_host::linux_desktop::offer_activation`).
        if let Some(token) = mini_host::linux_desktop::take_activation() {
            window.gtk_window().set_startup_id(&token);
        }
        window.set_focus();
    }
    fn display() -> Display {
        gtk::gdk::Display::default().map_or(Display::Unknown, |d| gdk_display(d.type_().name()))
    }
}
