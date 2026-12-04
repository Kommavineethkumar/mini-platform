//! The operating system's open-file dialog, shown over one Mini window. Used for `answerFileChooser {pick: true}`
//! on pages the host draws itself (the Chromium engine pack, `files.pick`) and by the Windows built-in engine; Linux
//! and macOS built-in pages use their toolkit's chooser request directly. The paths stay in the host process: the
//! caller of `answerFileChooser` (an app, an agent) is only told how many files were picked.
//!
//! The `accept` list of an `<input type=file>` (MIME types such as `image/*`, extensions such as `.txt`) is turned into
//! a file-type filter by [`filter_for`]; the dialog always lets the person switch to "All files", as browsers do.

use std::path::PathBuf;

/// What a dialog should offer: extensions without the dot (lower case), and MIME patterns kept for GTK.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Filter {
    pub extensions: Vec<String>,
    pub mime: Vec<String>,
}

impl Filter {
    pub fn is_empty(&self) -> bool {
        self.extensions.is_empty() && self.mime.is_empty()
    }
}

/// Extensions a MIME type stands for (the common ones; the dialog is a convenience, the page still checks the file).
fn extensions_of_mime(mime: &str) -> &'static [&'static str] {
    match mime {
        "image/*" => &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "tif", "tiff", "avif"],
        "video/*" => &["mp4", "mov", "m4v", "webm", "mkv", "avi"],
        "audio/*" => &["mp3", "m4a", "wav", "ogg", "flac", "aac", "opus"],
        "text/*" => &["txt", "md", "csv", "html", "css", "json", "xml", "log"],
        "image/png" => &["png"],
        "image/jpeg" => &["jpg", "jpeg"],
        "image/gif" => &["gif"],
        "image/webp" => &["webp"],
        "image/svg+xml" => &["svg"],
        "application/pdf" => &["pdf"],
        "application/json" => &["json"],
        "application/zip" => &["zip"],
        "text/plain" => &["txt"],
        "text/csv" => &["csv"],
        "text/html" => &["html", "htm"],
        "video/mp4" => &["mp4"],
        "audio/mpeg" => &["mp3"],
        _ => &[],
    }
}

/// Turn an `accept` list into a filter. Unknown MIME types add nothing (so a list made only of them means "no filter").
pub fn filter_for(accept: &[String]) -> Filter {
    let mut f = Filter::default();
    for a in accept {
        let a = a.trim().to_ascii_lowercase();
        if let Some(ext) = a.strip_prefix('.') {
            if !ext.is_empty() && ext.len() <= 16 && ext.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') && !f.extensions.contains(&ext.to_string()) {
                f.extensions.push(ext.to_string());
            }
        } else if a.contains('/') && a.len() <= 100 && a.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '*' | '+' | '.' | '-' | '_')) {
            if !f.mime.contains(&a) {
                f.mime.push(a.clone());
            }
            for e in extensions_of_mime(&a) {
                if !f.extensions.iter().any(|x| x == e) {
                    f.extensions.push((*e).to_string());
                }
            }
        }
    }
    f
}

/// Called once with the chosen paths (empty when the person cancelled).
pub type Done = Box<dyn FnOnce(Vec<PathBuf>) + 'static>;

// ------------------------------------------------------------------------------------------------ Linux

#[cfg(target_os = "linux")]
pub fn pick(window: &tao::window::Window, multiple: bool, accept: &[String], done: Done) {
    use gtk::prelude::*;
    use std::cell::RefCell;
    use std::rc::Rc;
    use tao::platform::unix::WindowExtUnix as _;
    let parent: &gtk::Window = window.gtk_window().upcast_ref();
    let chooser = gtk::FileChooserNative::new(Some("Choose a file"), Some(parent), gtk::FileChooserAction::Open, Some("Open"), Some("Cancel"));
    chooser.set_select_multiple(multiple);
    let f = filter_for(accept);
    if !f.is_empty() {
        let filter = gtk::FileFilter::new();
        filter.set_name(Some("Allowed files"));
        for m in &f.mime {
            filter.add_mime_type(m);
        }
        for e in &f.extensions {
            filter.add_pattern(&format!("*.{e}"));
            filter.add_pattern(&format!("*.{}", e.to_ascii_uppercase()));
        }
        chooser.add_filter(filter);
        let all = gtk::FileFilter::new();
        all.set_name(Some("All files"));
        all.add_pattern("*");
        chooser.add_filter(all);
    }
    let keep: Rc<RefCell<Option<gtk::FileChooserNative>>> = Rc::new(RefCell::new(Some(chooser.clone())));
    let done = RefCell::new(Some(done));
    chooser.connect_response(move |c, response| {
        let paths: Vec<PathBuf> = if response == gtk::ResponseType::Accept { c.filenames() } else { Vec::new() };
        if let Some(d) = done.borrow_mut().take() {
            d(paths);
        }
        keep.borrow_mut().take();
    });
    chooser.show();
}

// ------------------------------------------------------------------------------------------------ macOS

#[cfg(target_os = "macos")]
pub fn pick(window: &tao::window::Window, multiple: bool, accept: &[String], done: Done) {
    use objc2::rc::Retained;
    use objc2_app_kit::NSWindow;
    use tao::platform::macos::WindowExtMacOS as _;
    let ns = window.ns_window() as *mut NSWindow;
    // SAFETY: tao's window pointer is a live NSWindow for as long as the tao window is, and we are on the main thread.
    let ns: Option<Retained<NSWindow>> = unsafe { Retained::retain(ns) };
    pick_in(ns, multiple, false, accept, done)
}

/// The open panel as a sheet on `ns` (or free-standing when there is no window). `done` gets no paths when the person cancels.
#[cfg(target_os = "macos")]
pub fn pick_in(ns: Option<objc2::rc::Retained<objc2_app_kit::NSWindow>>, multiple: bool, directories: bool, accept: &[String], done: Done) {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2_app_kit::{NSModalResponse, NSModalResponseOK, NSOpenPanel};
    use objc2::{msg_send, ClassType as _};
    use objc2_foundation::{MainThreadMarker, NSArray, NSString};
    use std::cell::RefCell;
    if MainThreadMarker::new().is_none() {
        return done(Vec::new());
    }
    // Not `NSOpenPanel::openPanel`: the generated binding panics when macOS returns nil, and that panic aborts
    // the app when it happens inside a WebKit callback.
    // SAFETY: `+[NSOpenPanel openPanel]` takes nothing and is sent on the main thread (checked above).
    let Some(panel) = panel_or_retry::<Retained<NSOpenPanel>>(|| unsafe { msg_send![NSOpenPanel::class(), openPanel] }) else {
        tracing::warn!("macOS gave no file chooser (NSOpenPanel openPanel returned nil twice), so the pick is cancelled");
        return done(Vec::new());
    };
    panel.setCanChooseFiles(true);
    panel.setCanChooseDirectories(directories);
    panel.setAllowsMultipleSelection(multiple);
    let f = filter_for(accept);
    if !f.extensions.is_empty() {
        let list: Vec<Retained<NSString>> = f.extensions.iter().map(|e| NSString::from_str(e)).collect();
        let arr = NSArray::from_retained_slice(&list);
        // Deprecated in favour of content types, but it works on every supported macOS.
        #[allow(deprecated)]
        panel.setAllowedFileTypes(Some(&arr));
    }
    let slot = RefCell::new(Some(done));
    let p2 = panel.clone();
    let handler = RcBlock::new(move |response: NSModalResponse| {
        let Some(d) = slot.borrow_mut().take() else { return };
        let mut paths = Vec::new();
        if response == NSModalResponseOK {
            for url in p2.URLs().iter() {
                if let Some(p) = url.path() {
                    paths.push(PathBuf::from(p.to_string()));
                }
            }
        }
        d(paths);
    });
    // The block copies itself for the sheet.
    match &ns {
        Some(w) => panel.beginSheetModalForWindow_completionHandler(w, &handler),
        None => panel.beginWithCompletionHandler(&handler),
    }
}

/// macOS can hand back no open panel (`+[NSOpenPanel openPanel]` is nil when its out-of-process panel service
/// does not answer). Ask once more; `None` when the second try comes back empty too.
#[cfg(any(target_os = "macos", test))]
fn panel_or_retry<T>(mut make: impl FnMut() -> Option<T>) -> Option<T> {
    make().or_else(make)
}

// ------------------------------------------------------------------------------------------------ Windows

#[cfg(windows)]
pub fn pick(window: &tao::window::Window, multiple: bool, accept: &[String], done: Done) {
    use tao::platform::windows::WindowExtWindows as _;
    done(show_dialog(window.hwnd(), multiple, accept).unwrap_or_default());
}

/// The same dialog over a window known only by its handle (the WebView2 controller's parent), for the built-in engine's file chooser.
#[cfg(windows)]
pub fn pick_hwnd(hwnd: isize, multiple: bool, accept: &[String], done: Done) {
    done(show_dialog(hwnd, multiple, accept).unwrap_or_default());
}

/// The Windows common item dialog (`IFileOpenDialog`), modal to `hwnd`. Blocks until the person closes it.
#[cfg(windows)]
fn show_dialog(hwnd: isize, multiple: bool, accept: &[String]) -> windows::core::Result<Vec<PathBuf>> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, SIGDN_FILESYSPATH};
    // SAFETY: COM calls on the UI thread; every pointer handed over lives until the call returns.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dlg: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)?;
        let mut opts = dlg.GetOptions()?;
        opts |= FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST;
        if multiple {
            opts |= FOS_ALLOWMULTISELECT;
        }
        dlg.SetOptions(opts)?;
        let f = filter_for(accept);
        let patterns = f.extensions.iter().map(|e| format!("*.{e}")).collect::<Vec<_>>().join(";");
        let (allowed, allowed_pat, all, all_pat) = (HSTRING::from("Allowed files"), HSTRING::from(patterns), HSTRING::from("All files"), HSTRING::from("*.*"));
        if !f.extensions.is_empty() {
            let specs = [
                COMDLG_FILTERSPEC { pszName: PCWSTR(allowed.as_ptr()), pszSpec: PCWSTR(allowed_pat.as_ptr()) },
                COMDLG_FILTERSPEC { pszName: PCWSTR(all.as_ptr()), pszSpec: PCWSTR(all_pat.as_ptr()) },
            ];
            dlg.SetFileTypes(&specs)?;
            dlg.SetFileTypeIndex(1)?;
        }
        // Cancel comes back as an error (HRESULT_FROM_WIN32(ERROR_CANCELLED)): no files.
        if dlg.Show(Some(HWND(hwnd as *mut core::ffi::c_void))).is_err() {
            return Ok(Vec::new());
        }
        let items = dlg.GetResults()?;
        let mut out = Vec::new();
        for i in 0..items.GetCount()? {
            let name = items.GetItemAt(i)?.GetDisplayName(SIGDN_FILESYSPATH)?;
            out.push(PathBuf::from(name.to_string()?));
            CoTaskMemFree(Some(name.0 as *const _));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn l(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn accept_lists_become_filters() {
        let f = filter_for(&l(&["image/PNG", ".TXT", "application/pdf", ".txt"]));
        assert_eq!(f.extensions, ["png", "txt", "pdf"]);
        assert_eq!(f.mime, ["image/png", "application/pdf"]);
        let f = filter_for(&l(&["image/*"]));
        assert!(f.extensions.contains(&"jpg".into()) && f.mime == ["image/*"]);
        // Nothing usable, no filter: the dialog shows everything.
        assert!(filter_for(&l(&["x-unknown/thing", ".", "bad entry", ".a b"])).extensions.is_empty());
        assert!(filter_for(&[]).is_empty());
        // Odd entries never become patterns.
        let f = filter_for(&l(&[".a;b", ".x*y", "image/png;evil"]));
        assert!(f.extensions.is_empty() && f.mime.is_empty(), "{f:?}");
    }

    #[test]
    fn a_panel_on_the_first_try_is_asked_for_once() {
        let mut calls = 0;
        assert_eq!(panel_or_retry(|| { calls += 1; Some("panel") }), Some("panel"));
        assert_eq!(calls, 1);
    }

    #[test]
    fn no_panel_asks_once_more() {
        let mut calls = 0;
        let got = panel_or_retry(|| {
            calls += 1;
            (calls == 2).then_some("panel")
        });
        assert_eq!(got, Some("panel"));
        assert_eq!(calls, 2);
    }

    #[test]
    fn no_panel_twice_gives_up_after_the_second_try() {
        let mut calls = 0;
        assert_eq!(panel_or_retry(|| { calls += 1; None::<&str> }), None);
        assert_eq!(calls, 2);
    }
}
