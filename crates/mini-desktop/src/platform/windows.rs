//! WebView2 prerequisites and optional Windows composition.
use super::*;

pub(crate) struct Windows;
impl Backend for Windows {
    const ENGINE: Engine = Engine::WebView2;
    fn prepare(_: &Path) -> Self {
        Self
    }
    fn install_services() {
        mini_host::biometric::install(std::sync::Arc::new(crate::windows_hello::HelloGate));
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
    fn reduces_motion() -> bool {
        !crate::win::animation_effects()
    }
    fn saves_power() -> bool {
        crate::win::battery_saver()
    }
}
