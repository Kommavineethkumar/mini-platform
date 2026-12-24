//! The operating system's open-file dialog, shown over one Mini window. Used for `answerFileChooser {pick: true}`
//! on pages the host draws itself (the Chromium engine pack, `files.pick`) and by the Windows built-in engine; Linux
//! and macOS built-in pages use their toolkit's chooser request directly. The paths stay in the host process: the
//! caller of `answerFileChooser` (an app, an agent) is only told how many files were picked.
//!
//! The `accept` list of an `<input type=file>` (MIME types such as `image/*`, extensions such as `.txt`) is turned into
//! a file-type filter by [`filter_for`]; the dialog always lets the person switch to "All files", as browsers do.
//!
//! [`pick_folder`] is the same dialog for one folder: Browse beside a folder field of the shell's own pages (`folder.pick`, ipc.rs).
//! It opens nothing to anyone by itself; the path goes into the field, and the person saves it.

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

/// The dialog's title.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn title(multiple: bool) -> &'static str {
    if multiple {
        "Choose files"
    } else {
        "Choose a file"
    }
}

/// A filter for kinds of file that have no name people know.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const SOME_FILES: &str = "Supported files";

/// What the filter for an `accept` list is called: "Images", "PDF files", "Images, PDF files".
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn filter_name(accept: &[String]) -> String {
    let mut names: Vec<String> = Vec::new();
    for a in accept {
        // One entry at a time: what it brings to the filter is what it is named by.
        let one = filter_for(std::slice::from_ref(a));
        let group = ["image/*", "video/*", "audio/*"].into_iter().zip(["Images", "Videos", "Audio"]).find(|(kind, _)| {
            one.mime.iter().any(|m| m.starts_with(&kind[..kind.len() - 1])) || (one.mime.is_empty() && one.extensions.iter().any(|e| extensions_of_mime(kind).contains(&e.as_str())))
        });
        let name = match group {
            Some((_, name)) => name.to_string(),
            None if one.mime.iter().any(|m| m == "text/*" || m == "text/plain") || one.extensions == ["txt"] => "Text files".into(),
            None => match one.extensions.first() {
                Some(e) => format!("{} files", if e == "html" || e == "htm" { "HTML".into() } else { e.to_ascii_uppercase() }),
                None if one.is_empty() => continue,
                None => return SOME_FILES.into(),
            },
        };
        if !names.contains(&name) {
            names.push(name);
        }
    }
    match names.len() {
        1..=3 => names.join(", "),
        _ => SOME_FILES.into(),
    }
}

/// The folder dialog's title and the button that takes the folder.
#[cfg_attr(target_os = "macos", allow(dead_code))]
const FOLDER_TITLE: &str = "Choose a folder";
const FOLDER_TAKE: &str = "Choose";

/// Called once with the chosen paths (empty when the person cancelled).
pub type Done = Box<dyn FnOnce(Vec<PathBuf>) + 'static>;

/// The dialog by itself, for any files: the window that asked is off the screen (`crate::menubar_files`).
#[cfg(target_os = "linux")]
pub fn pick_alone(done: Done) {
    pick_gtk(None, true, None, done);
}

/// Mini comes forward first: the menu bar window takes the keyboard without making Mini the active app, and the panel of an app that is
/// not active opens behind the others.
#[cfg(target_os = "macos")]
pub fn pick_alone(done: Done) {
    if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
        #[allow(deprecated)]
        objc2_app_kit::NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
    }
    pick_in(None, true, Offer::Files, &[], done);
}

#[cfg(windows)]
pub fn pick_alone(done: Done) {
    pick_hwnd(0, true, &[], done);
}

// ------------------------------------------------------------------------------------------------ Linux

#[cfg(target_os = "linux")]
pub fn pick(window: &tao::window::Window, multiple: bool, accept: &[String], done: Done) {
    use gtk::prelude::*;
    use tao::platform::unix::WindowExtUnix as _;
    let parent: &gtk::Window = window.gtk_window().upcast_ref();
    let filter = filter_for(accept);
    let filter = (!filter.is_empty()).then(|| gtk_filter(&filter, &filter_name(accept)));
    pick_gtk(Some(parent), multiple, filter, done);
}

#[cfg(target_os = "linux")]
fn gtk_filter(f: &Filter, name: &str) -> gtk::FileFilter {
    let filter = gtk::FileFilter::new();
    filter.set_name(Some(name));
    // KDE's dialog knows no `image/*` and shows a filter with one as an empty line; the names say the same.
    let names_only = crate::linux_display::portal_dialogs() && !f.extensions.is_empty();
    for m in f.mime.iter().filter(|_| !names_only) {
        filter.add_mime_type(m);
    }
    for e in &f.extensions {
        filter.add_pattern(&format!("*.{e}"));
        filter.add_pattern(&format!("*.{}", e.to_ascii_uppercase()));
    }
    filter
}

/// The filter for a page WebKit draws: ours when the page's list says something, else what WebKit made of it (extensions
/// it keeps to itself), under a name, since a filter without one is an empty line in the dialog.
#[cfg(target_os = "linux")]
pub fn page_filter(accept: &[String], webkit: Option<gtk::FileFilter>) -> Option<gtk::FileFilter> {
    let own = filter_for(accept);
    if webkit.is_none() || accept.is_empty() || own.is_empty() {
        if let Some(f) = &webkit {
            f.set_name(Some(SOME_FILES));
        }
        return webkit;
    }
    Some(gtk_filter(&own, &filter_name(accept)))
}

#[cfg(target_os = "linux")]
thread_local! {
    /// Where the person last picked something, for as long as Mini runs. GTK would open "Recent" each time.
    static LAST_FOLDER: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

/// The desktop's open dialog over `parent`, starting where the person last picked something. With `filter` it also offers
/// all files. On KDE this is KDE's own dialog, through the portal ([`crate::linux_display::wants_portal_dialogs`]).
#[cfg(target_os = "linux")]
pub fn pick_gtk(parent: Option<&gtk::Window>, multiple: bool, filter: Option<gtk::FileFilter>, done: Done) {
    use gtk::prelude::*;
    use std::cell::RefCell;
    use std::rc::Rc;
    let chooser = gtk::FileChooserNative::new(Some(title(multiple)), parent, gtk::FileChooserAction::Open, Some("Open"), Some("Cancel"));
    chooser.set_modal(true);
    chooser.set_select_multiple(multiple);
    if let Some(filter) = filter {
        chooser.add_filter(filter.clone());
        let all = gtk::FileFilter::new();
        all.set_name(Some("All files"));
        all.add_pattern("*");
        chooser.add_filter(all);
        // GTK's dialog starts with the first by itself; the portal is only told when it is set.
        chooser.set_filter(&filter);
    }
    if let Some(dir) = LAST_FOLDER.with(|l| l.borrow().clone()).filter(|d| d.is_dir()) {
        chooser.set_current_folder(dir);
    }
    show_previews(&chooser);
    let keep: Rc<RefCell<Option<gtk::FileChooserNative>>> = Rc::new(RefCell::new(Some(chooser.clone())));
    let done = RefCell::new(Some(done));
    chooser.connect_response(move |c, response| {
        let paths: Vec<PathBuf> = if response == gtk::ResponseType::Accept { c.filenames() } else { Vec::new() };
        if let Some(dir) = paths.first().and_then(|p| p.parent()) {
            LAST_FOLDER.with(|l| *l.borrow_mut() = Some(dir.to_path_buf()));
        }
        if let Some(d) = done.borrow_mut().take() {
            d(paths);
        }
        keep.borrow_mut().take();
    });
    chooser.show();
}

/// One folder, in the desktop's own dialog, which can also make a new one.
#[cfg(target_os = "linux")]
pub fn pick_folder(window: &tao::window::Window, done: Done) {
    use gtk::prelude::*;
    use std::cell::RefCell;
    use std::rc::Rc;
    use tao::platform::unix::WindowExtUnix as _;
    let parent: &gtk::Window = window.gtk_window().upcast_ref();
    let chooser = gtk::FileChooserNative::new(Some(FOLDER_TITLE), Some(parent), gtk::FileChooserAction::SelectFolder, Some(FOLDER_TAKE), Some("Cancel"));
    chooser.set_modal(true);
    chooser.set_create_folders(true);
    // GTK would open on "Recent", which holds files.
    chooser.set_current_folder(gtk::glib::home_dir());
    let keep: Rc<RefCell<Option<gtk::FileChooserNative>>> = Rc::new(RefCell::new(Some(chooser.clone())));
    let done = RefCell::new(Some(done));
    chooser.connect_response(move |c, response| {
        let paths = if response == gtk::ResponseType::Accept { c.filename().into_iter().collect() } else { Vec::new() };
        if let Some(d) = done.borrow_mut().take() {
            d(paths);
        }
        keep.borrow_mut().take();
    });
    chooser.show();
}

/// The picture under the pointer at the side of the dialog, as other GTK apps show it. The desktop's own dialog (KDE) has
/// previews of its own and ignores this one.
#[cfg(target_os = "linux")]
fn show_previews(chooser: &gtk::FileChooserNative) {
    use gtk::prelude::*;
    const SIDE: i32 = 220;
    /// Reading a larger picture would hold the dialog up.
    const MAX_BYTES: u64 = 24 * 1024 * 1024;
    let image = gtk::Image::new();
    image.set_margin_end(12);
    image.set_margin_start(6);
    chooser.set_preview_widget(&image);
    chooser.set_preview_widget_active(false);
    chooser.connect_update_preview(move |c| {
        let picture = c.preview_filename().filter(|p| std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES)).and_then(|p| {
            // Only what is a picture by its header is decoded.
            gtk::gdk_pixbuf::Pixbuf::file_info(&p)?;
            gtk::gdk_pixbuf::Pixbuf::from_file_at_size(&p, SIDE, SIDE).ok()
        });
        let picture = picture.map(|p| p.apply_embedded_orientation().unwrap_or(p));
        image.set_from_pixbuf(picture.as_ref());
        c.set_preview_widget_active(picture.is_some());
    });
}

// ------------------------------------------------------------------------------------------------ macOS

/// What the open panel lets the person choose.
#[cfg(target_os = "macos")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Offer {
    Files,
    FilesAndFolders,
    /// One folder, which can be made in the panel.
    Folder,
}

#[cfg(target_os = "macos")]
fn ns_window_of(window: &tao::window::Window) -> Option<objc2::rc::Retained<objc2_app_kit::NSWindow>> {
    use tao::platform::macos::WindowExtMacOS as _;
    let ns = window.ns_window() as *mut objc2_app_kit::NSWindow;
    // SAFETY: tao's window pointer is a live NSWindow for as long as the tao window is, and we are on the main thread.
    unsafe { objc2::rc::Retained::retain(ns) }
}

#[cfg(target_os = "macos")]
pub fn pick(window: &tao::window::Window, multiple: bool, accept: &[String], done: Done) {
    pick_in(ns_window_of(window), multiple, Offer::Files, accept, done)
}

#[cfg(target_os = "macos")]
pub fn pick_folder(window: &tao::window::Window, done: Done) {
    pick_in(ns_window_of(window), false, Offer::Folder, &[], done)
}

/// The open panel as a sheet on `ns` (or free-standing when there is no window). `done` gets no paths when the person cancels.
#[cfg(target_os = "macos")]
pub fn pick_in(ns: Option<objc2::rc::Retained<objc2_app_kit::NSWindow>>, multiple: bool, offer: Offer, accept: &[String], done: Done) {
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
    panel.setCanChooseFiles(offer != Offer::Folder);
    panel.setCanChooseDirectories(offer != Offer::Files);
    if offer == Offer::Folder {
        panel.setCanCreateDirectories(true);
        panel.setPrompt(Some(&NSString::from_str(FOLDER_TAKE)));
    }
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
    done(show_dialog(window.hwnd(), multiple, false, accept).unwrap_or_default());
}

#[cfg(windows)]
pub fn pick_folder(window: &tao::window::Window, done: Done) {
    use tao::platform::windows::WindowExtWindows as _;
    done(show_dialog(window.hwnd(), false, true, &[]).unwrap_or_default());
}

/// The same dialog over a window known only by its handle (the WebView2 controller's parent), for the built-in engine's file chooser.
#[cfg(windows)]
pub fn pick_hwnd(hwnd: isize, multiple: bool, accept: &[String], done: Done) {
    done(show_dialog(hwnd, multiple, false, accept).unwrap_or_default());
}

/// The Windows common item dialog (`IFileOpenDialog`), for files or for one `folder`, modal to `hwnd`. Blocks until the person closes it.
#[cfg(windows)]
fn show_dialog(hwnd: isize, multiple: bool, folder: bool, accept: &[String]) -> windows::core::Result<Vec<PathBuf>> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH};
    // SAFETY: COM calls on the UI thread; every pointer handed over lives until the call returns.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dlg: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)?;
        let mut opts = dlg.GetOptions()?;
        opts |= FOS_FORCEFILESYSTEM | if folder { FOS_PICKFOLDERS } else { FOS_FILEMUSTEXIST };
        if multiple {
            opts |= FOS_ALLOWMULTISELECT;
        }
        dlg.SetOptions(opts)?;
        if folder {
            let (title, take) = (HSTRING::from(FOLDER_TITLE), HSTRING::from(FOLDER_TAKE));
            dlg.SetTitle(PCWSTR(title.as_ptr()))?;
            dlg.SetOkButtonLabel(PCWSTR(take.as_ptr()))?;
        }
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
        if dlg.Show((hwnd != 0).then_some(HWND(hwnd as *mut core::ffi::c_void))).is_err() {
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
    fn a_filter_says_what_it_shows() {
        let name = |list: &[&str]| filter_name(&list.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(name(&["image/*"]), "Images");
        assert_eq!(name(&["image/png", ".jpg", "image/webp"]), "Images");
        assert_eq!(name(&["application/pdf"]), "PDF files");
        assert_eq!(name(&[".pdf", "image/*"]), "PDF files, Images");
        assert_eq!(name(&[".txt"]), "Text files");
        assert_eq!(name(&["application/x-unheard-of"]), "Supported files");
        assert_eq!(name(&[".a", ".b", ".c", ".d"]), "Supported files", "a long list says nothing");
        assert_eq!((title(false), title(true)), ("Choose a file", "Choose files"));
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
