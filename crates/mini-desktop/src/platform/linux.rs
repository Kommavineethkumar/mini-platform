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
    fn install_services() {
        mini_host::biometric::install(std::sync::Arc::new(crate::polkit::PolkitGate::default()));
    }
    fn display() -> Display {
        gtk::gdk::Display::default().map_or(Display::Unknown, |d| gdk_display(d.type_().name()))
    }
}
