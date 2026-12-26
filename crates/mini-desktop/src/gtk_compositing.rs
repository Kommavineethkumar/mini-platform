//! View transitions are off where WebKitGTK draws without accelerated compositing (Linux).
//!
//! WebKitGTK can run with compositing off: someone set `WEBKIT_DISABLE_COMPOSITING_MODE=1` (a common way round a blank window
//! on some graphics drivers, and what our checks use under Xvfb), or the engine found no usable graphics itself. A view
//! transition needs it all the same, and in WebKitGTK 2.52 starting one there crashes the process that owns the window, which
//! is Mini: Settings › Appearance › Dark (a cross-fade, ui/shell/src/state/crossfade.ts) closed the app, and so could any
//! web page. So on such a machine every web view is told the engine has none. Mini's shell and web pages already ask before
//! they use one, and change at once instead. With compositing on, nothing here changes anything.
//!
//! The pinned `webkit2gtk` 2.0.2 bindings do not have the feature list (WebKitGTK 2.42+, the floor wry's own symbols set
//! already, see `gtk_cookies.rs`), so it is declared here.

use gtk::glib::translate::ToGlibPtr;
use std::ffi::{c_char, CStr};
use webkit2gtk::{ffi::WebKitSettings, HardwareAccelerationPolicy, SettingsExt, WebViewExt};

#[repr(C)]
struct WebKitFeature {
    _opaque: [u8; 0],
}
#[repr(C)]
struct WebKitFeatureList {
    _opaque: [u8; 0],
}

unsafe extern "C" {
    fn webkit_settings_get_all_features() -> *mut WebKitFeatureList;
    fn webkit_feature_list_get_length(list: *mut WebKitFeatureList) -> usize;
    fn webkit_feature_list_get(list: *mut WebKitFeatureList, index: usize) -> *mut WebKitFeature;
    fn webkit_feature_list_unref(list: *mut WebKitFeatureList);
    fn webkit_feature_get_identifier(feature: *mut WebKitFeature) -> *const c_char;
    fn webkit_settings_set_feature_enabled(settings: *mut WebKitSettings, feature: *mut WebKitFeature, enabled: gtk::glib::ffi::gboolean);
}

/// Whether an engine feature is a kind of view transition: in a page, between two pages, and any later kind.
fn is_view_transition(identifier: &str) -> bool {
    identifier.contains("ViewTransition")
}

/// Whether the engine draws `view` with accelerated compositing. Read back from the engine rather than from the
/// environment: with compositing off it answers `Never`.
pub fn composited(view: &webkit2gtk::WebView) -> bool {
    WebViewExt::settings(view).is_none_or(|s| s.hardware_acceleration_policy() != HardwareAccelerationPolicy::Never)
}

/// Turn view transitions off in `view` when the engine draws without accelerated compositing. Call it on every new web view,
/// before its first page has loaded.
pub fn guard(view: &wry::WebView) {
    use wry::WebViewExtUnix as _;
    let view = view.webview();
    if composited(&view) {
        return;
    }
    let Some(settings) = WebViewExt::settings(&view) else { return };
    let raw: *mut WebKitSettings = settings.to_glib_none().0;
    // SAFETY: the list is ours until the unref; its features and their identifiers live as long as it does; `settings` is
    // alive for the whole block, and this runs on the GTK main thread, as every use of a web view does.
    unsafe {
        let list = webkit_settings_get_all_features();
        if list.is_null() {
            return;
        }
        for i in 0..webkit_feature_list_get_length(list) {
            let feature = webkit_feature_list_get(list, i);
            let id = webkit_feature_get_identifier(feature);
            if !id.is_null() && is_view_transition(&CStr::from_ptr(id).to_string_lossy()) {
                webkit_settings_set_feature_enabled(raw, feature, gtk::glib::ffi::GFALSE);
            }
        }
        webkit_feature_list_unref(list);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The engine really lists view transitions under a name the check knows: a rename would bring the crash back.
    #[test]
    fn the_engine_names_its_view_transitions() {
        // SAFETY: as in `guard`; the list does not need a display.
        let names: Vec<String> = unsafe {
            let list = webkit_settings_get_all_features();
            let names = (0..webkit_feature_list_get_length(list)).map(|i| CStr::from_ptr(webkit_feature_get_identifier(webkit_feature_list_get(list, i))).to_string_lossy().into_owned()).collect();
            webkit_feature_list_unref(list);
            names
        };
        let found: Vec<_> = names.iter().filter(|n| is_view_transition(n)).collect();
        // WebKitGTK gained them after 2.42: an engine with none has nothing to turn off.
        assert!(!found.is_empty() || !names.iter().any(|n| n.to_lowercase().contains("transition")), "no view transition among {names:?}");
        println!("view transition features: {found:?}");
    }

    /// Each place that makes a web view on Linux guards it: one that does not can close the whole app.
    #[test]
    fn every_linux_web_view_is_guarded() {
        for (name, source) in [
            ("native/shell.rs", include_str!("native/shell.rs")),
            ("native/pages.rs", include_str!("native/pages.rs")),
            ("satellite.rs", include_str!("satellite.rs")),
        ] {
            let built = source.matches(".build_gtk(").count();
            assert!(built > 0, "{name} no longer makes a web view: update this list");
            assert_eq!(source.matches("gtk_compositing::guard(").count(), built, "{name}: a web view without the guard");
        }
    }
}
