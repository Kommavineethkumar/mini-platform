//! The title bar of every shell window, main and pop-out (NU11; `developer/ui-guidelines.md`, "Windows and title bars").
//!
//! macOS: the title bar is transparent and the shell runs under it. The traffic lights sit on the sidebar's first row
//! (`macos::place_traffic_lights`) and the shell keeps that corner free for them (`.shell.traffic`, `html.mini-macos`).
//!
//! Windows: no native frame, as on macOS: the shell draws the drag strip and the minimize, maximize and close buttons
//! (`ui/shell/src/frame/WindowCaption.tsx`). Windows keeps the shadow, the rounded corners, the thin border that follows
//! light and dark, the resize edges and Aero Snap, because tao leaves the window its usual styles and only makes the
//! frame part of the inside. What tao cannot do under a web view (the top resize edge, knowing which window is in front)
//! is in `win_frame.rs`.
//!
//! Linux: the window manager draws the title bar and its controls, with its own keyboard moves, and Mini never replaces them.

use mini_host::os::Os;
use tao::window::WindowBuilder;

/// How a platform's windows draw their title bar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TitleBar {
    /// macOS: transparent, with the content full size beneath it and no title text; the traffic lights float over the shell.
    Overlay,
    /// Linux: the window manager's own title bar and caption buttons, untouched.
    Native,
    /// Windows: no native frame. The shell draws its own drag strip and minimize, maximize and close buttons, the way
    /// macOS' traffic lights sit in the content. Edge resize and Alt+F4 stay with the OS.
    Frameless,
}

impl TitleBar {
    /// The title bar for a platform as the shell names it (`window.__MINI__.platform`: `macos`, `windows` or `linux`).
    pub fn for_platform(platform: &str) -> Self {
        match platform {
            "macos" => Self::Overlay,
            "windows" => Self::Frameless,
            _ => Self::Native,
        }
    }

    /// The title bar a system's windows get.
    pub const fn for_os(os: Os) -> Self {
        match os {
            Os::Mac => Self::Overlay,
            Os::Windows => Self::Frameless,
            Os::Linux => Self::Native,
        }
    }

    /// This build's title bar.
    pub fn current() -> Self {
        Self::for_os(Os::current())
    }

    /// Whether the shell must leave the window's top-left corner to the traffic lights: only macOS draws window controls
    /// over the content.
    pub fn reserves_traffic_lights(self) -> bool {
        self == Self::Overlay
    }

    /// Give a window being built this title bar. Decorations are the traffic lights on macOS and the whole native frame on
    /// Linux; on Windows they are off.
    pub fn apply(self, wb: WindowBuilder) -> WindowBuilder {
        match self {
            Self::Native => wb.with_decorations(true),
            Self::Overlay => overlay(wb.with_decorations(true)),
            Self::Frameless => wb.with_decorations(false),
        }
    }
}

#[cfg(target_os = "macos")]
fn overlay(wb: WindowBuilder) -> WindowBuilder {
    use tao::platform::macos::WindowBuilderExtMacOS;
    wb.with_titlebar_transparent(true).with_fullsize_content_view(true).with_title_hidden(true).with_automatic_window_tabbing(false)
}

/// Only macOS can draw an overlay title bar; elsewhere the window keeps the native one.
#[cfg(not(target_os = "macos"))]
fn overlay(wb: WindowBuilder) -> WindowBuilder {
    wb
}

/// Borderless floating utility panel (used only for transient overlays like the global palette and menu bar popover;
/// never for main or pop-out shell windows, which must go through [`TitleBar::apply`]).
pub fn floating_panel_builder(title: &str, width: f64, height: f64) -> WindowBuilder {
    WindowBuilder::new()
        .with_title(title)
        .with_inner_size(tao::dpi::LogicalSize::new(width, height))
        .with_decorations(false)
        .with_transparent(true)
        .with_visible(false)
        .with_always_on_top(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_macos_draws_over_the_content() {
        assert_eq!(TitleBar::for_platform("macos"), TitleBar::Overlay);
        assert_eq!(TitleBar::for_platform("windows"), TitleBar::Frameless);
        for platform in ["linux", "ios", "android", ""] {
            assert_eq!(TitleBar::for_platform(platform), TitleBar::Native, "{platform}");
        }
        assert!(TitleBar::Overlay.reserves_traffic_lights());
        assert!(!TitleBar::Native.reserves_traffic_lights());
        assert!(!TitleBar::Frameless.reserves_traffic_lights());
    }

    #[test]
    fn every_system_gets_its_title_bar() {
        assert_eq!(TitleBar::for_os(Os::Mac), TitleBar::Overlay);
        assert_eq!(TitleBar::for_os(Os::Windows), TitleBar::Frameless);
        assert_eq!(TitleBar::for_os(Os::Linux), TitleBar::Native);
        for os in Os::ALL {
            // The shell picks its layout from the same name the host picks the frame from.
            assert_eq!(TitleBar::for_platform(os.id()), TitleBar::for_os(os), "{os:?}");
            assert_eq!(TitleBar::for_os(os).apply(WindowBuilder::new()).window.decorations, !os.is_windows(), "{os:?}");
        }
    }

    #[test]
    fn native_controls_stay_on_whatever_the_builder_asked_before() {
        for title_bar in [TitleBar::Overlay, TitleBar::Native] {
            let wb = title_bar.apply(WindowBuilder::new().with_decorations(false));
            assert!(wb.window.decorations, "{title_bar:?} must keep the native window controls");
            assert!(!wb.window.transparent, "{title_bar:?}: transparency is the caller's choice (glass), not the title bar's");
        }
    }

    #[test]
    fn windows_is_frameless_and_only_there() {
        let wb = TitleBar::Frameless.apply(WindowBuilder::new());
        assert!(!wb.window.decorations, "Frameless draws no native frame; the shell draws the caption buttons");
    }

    /// `setAppearance:` makes AppKit lay the title bar out again, which moves the window buttons off the row
    /// `place_traffic_lights` put them on (seen on the real window: 18 pt up, flush with the top edge, until the next
    /// resize). A shell window's appearance is therefore never changed without placing them again.
    #[test]
    fn a_light_dark_change_puts_the_window_buttons_back() {
        let src = include_str!("native/appearance.rs");
        let sets: Vec<usize> = src.match_indices("crate::macos::set_appearance(&w.window").map(|(i, _)| i).collect();
        assert_eq!(sets.len(), 1, "the one place a shell window's appearance changes");
        for at in sets {
            let after = &src[at..(at + 900).min(src.len())];
            let end = after.find("\n        }").unwrap_or(after.len());
            assert!(after[..end].contains("crate::macos::place_traffic_lights(&w.window"), "set_appearance must be followed by place_traffic_lights");
        }
    }

    /// A standalone app's window (Fledge's satellite) has Mini's title bar too, so the same holds there: every change of
    /// its appearance is followed by placing the traffic lights again.
    #[test]
    fn a_standalone_apps_light_dark_change_puts_the_window_buttons_back() {
        let src = include_str!("satellite.rs");
        let sets: Vec<usize> = src.match_indices("crate::macos::set_appearance(").map(|(i, _)| i).collect();
        assert!(!sets.is_empty(), "the standalone window follows the shell's theme");
        for at in sets {
            // The very next statement.
            let next = src[at..].lines().nth(1).unwrap_or("");
            assert!(next.trim() == "crate::macos::place_traffic_lights(window, true);", "set_appearance must be followed by place_traffic_lights");
        }
    }

    /// Every window Mini makes is looked after on Windows (`win_frame::attach`): without it its shell never learns that another
    /// program is in front, a press outside does not close the palette, and Mini tells the host that nobody is looking at it.
    #[test]
    fn every_window_is_followed_on_windows() {
        for (name, src, windows) in [
            ("app.rs", include_str!("app.rs"), 1),
            ("platform.rs", include_str!("platform.rs"), 1),
            ("native/auxiliary.rs", include_str!("native/auxiliary.rs"), 1),
            ("native/inspector.rs", include_str!("native/inspector.rs"), 1),
        ] {
            assert_eq!(src.matches("Current::window_built(&window, ").count(), windows, "{name}");
        }
        assert!(include_str!("satellite.rs").contains("win_frame::attach(&window, true,"));
        // tao's own idea of focus is the web view's there: it is dropped, and never asked for either.
        assert!(include_str!("app.rs").contains("WindowEvent::Focused(_), .. } if cfg!(windows) => {}"));
        for (name, src) in [("native.rs", include_str!("native.rs")), ("native/auxiliary.rs", include_str!("native/auxiliary.rs")), ("native/inspector.rs", include_str!("native/inspector.rs"))] {
            assert!(!src.contains("window.is_focused()"), "{name} asks tao instead of Current::window_active");
        }
    }

    /// Window creation needs an event loop, so the call sites are checked as source: every shell window takes its title bar
    /// from here, and nothing in the crate turns the native frame or its buttons off.
    #[test]
    fn no_window_hides_the_native_controls() {
        let sources = [("platform.rs", include_str!("platform.rs")), ("native/auxiliary.rs", include_str!("native/auxiliary.rs")),
            ("native/shell.rs", include_str!("native/shell.rs")), ("native/appearance.rs", include_str!("native/appearance.rs")), ("app.rs", include_str!("app.rs")), ("native.rs", include_str!("native.rs")), ("win.rs", include_str!("win.rs")), ("macos.rs", include_str!("macos.rs")),
            ("satellite.rs", include_str!("satellite.rs"))];
        for (name, src) in sources {
            for banned in ["with_decorations(false)", "set_decorations(false)", "with_titlebar_hidden(true)", "with_titlebar_buttons_hidden(true)", "with_undecorated_shadow("] {
                assert!(!src.contains(banned), "{name} calls {banned}");
            }
        }
        assert_eq!(include_str!("app.rs").matches("TitleBar::current().apply(").count(), 1, "the main window");
        assert_eq!(include_str!("native.rs").matches("TitleBar::current().apply(").count(), 1, "pop-out windows");
        assert_eq!(include_str!("satellite.rs").matches("TitleBar::current().apply(").count(), 1, "a standalone app's window (Fledge)");
        for (name, src) in [("app.rs", include_str!("app.rs")), ("native.rs", include_str!("native.rs")), ("satellite.rs", include_str!("satellite.rs"))] {
            assert!(!src.contains("with_titlebar_transparent("), "{name} sets the title bar itself instead of through titlebar.rs");
        }
    }
}
