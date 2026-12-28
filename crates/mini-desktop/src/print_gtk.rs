//! Linux printing (CONTRACT § 3.1 `print`): GTK's print dialog over the page's window, or the page as a PDF.
//!
//! WebKit's own `run_dialog` runs a loop of its own until the person answers, and Mini's event loop would stand still under
//! it: no menus, no other page, no answers to apps. So the dialog here is GTK's, opened like any other window, and WebKit
//! only prints once the person has chosen. Main thread only.

use crate::ops::PdfOptions;
use gtk::glib::translate::{from_glib_full, from_glib_none, ToGlibPtr};
use gtk::prelude::*;
use mini_contract::{MiniError, MiniResult};
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::Rc;
use webkit2gtk::{PrintOperation, PrintOperationExt as _, UserContentManagerExt as _, WebView, WebViewExt as _};

/// GTK's "Unix print" part, which the gtk crate does not wrap. It lives in libgtk-3 itself.
mod ffi {
    use gtk::ffi::{GtkPageSetup, GtkPrintSettings, GtkWidget, GtkWindow};
    #[link(name = "gtk-3")]
    extern "C" {
        pub fn gtk_print_unix_dialog_new(title: *const std::ffi::c_char, parent: *mut GtkWindow) -> *mut GtkWidget;
        pub fn gtk_print_unix_dialog_set_manual_capabilities(dialog: *mut GtkWidget, capabilities: u32);
        pub fn gtk_print_unix_dialog_set_embed_page_setup(dialog: *mut GtkWidget, embed: i32);
        /// Transfer full, with the chosen printer's name in it.
        pub fn gtk_print_unix_dialog_get_settings(dialog: *mut GtkWidget) -> *mut GtkPrintSettings;
        /// Transfer none.
        pub fn gtk_print_unix_dialog_get_page_setup(dialog: *mut GtkWidget) -> *mut GtkPageSetup;
    }
    /// What WebKit does itself, so the dialog can offer it: page set, copies, collate, reverse, scale, pages per sheet.
    pub const CAPABILITIES: u32 = 1 | 1 << 1 | 1 << 2 | 1 << 3 | 1 << 4 | 1 << 8;
}

const POINTS_PER_INCH: f64 = 72.0;

/// Open the print dialog. Returns once it is on screen; printing goes on by itself after the person's answer.
pub fn dialog(page: &WebView) -> MiniResult<()> {
    let parent = page.toplevel().and_then(|w| w.downcast::<gtk::Window>().ok());
    // SAFETY: plain GTK calls on the main thread; a null title is GTK's own ("Print"), a null parent is allowed.
    let dialog: gtk::Dialog = unsafe {
        let raw = ffi::gtk_print_unix_dialog_new(std::ptr::null(), parent.to_glib_none().0);
        if raw.is_null() {
            return Err(MiniError::internal("Could not open the print dialog."));
        }
        ffi::gtk_print_unix_dialog_set_manual_capabilities(raw, ffi::CAPABILITIES);
        ffi::gtk_print_unix_dialog_set_embed_page_setup(raw, 1);
        from_glib_none(raw.cast())
    };
    dialog.set_modal(true);
    // A page can close under its dialog (its app was removed, an agent closed the tab): there is nothing left to print.
    let open = dialog.downgrade();
    page.connect_destroy(move |_| {
        if let Some(dialog) = open.upgrade() {
            // SAFETY: as in the answer below.
            unsafe { dialog.destroy() };
        }
    });
    let page = page.clone();
    dialog.connect_response(move |dialog, answer| {
        if answer == gtk::ResponseType::Ok {
            let raw: *mut gtk::ffi::GtkDialog = dialog.to_glib_none().0;
            // SAFETY: the dialog is alive while it answers; the settings are ours to free, the page setup is not.
            let (settings, setup): (gtk::PrintSettings, gtk::PageSetup) =
                unsafe { (from_glib_full(ffi::gtk_print_unix_dialog_get_settings(raw.cast())), from_glib_none(ffi::gtk_print_unix_dialog_get_page_setup(raw.cast()))) };
            print(&page, &settings, &setup, |result| {
                if let Err(e) = result {
                    tracing::warn!(error = %e, "the page was not printed");
                }
            });
        }
        // SAFETY: nothing else holds this window; GTK drops its own references with it.
        unsafe { dialog.destroy() };
    });
    dialog.show();
    Ok(())
}

/// What a page says just before it prints a wide list (`window.webkit.messageHandlers.miniPaper`), since WebKit here does not take
/// `@page { size: landscape }`.
const TURN_HANDLER: &str = "miniPaper";

/// `window.print()` in one of Mini's own windows, an app's frame included: WebKit's print window opens as always, with the paper on
/// its side when the page asked for that right before. It only chooses what stands there first; the person sees it and can change it.
pub fn let_pages_turn_the_paper(view: &WebView) {
    let Some(manager) = view.user_content_manager() else { return };
    let sideways = Rc::new(Cell::new(false));
    let asked = sideways.clone();
    manager.connect_script_message_received(Some(TURN_HANDLER), move |_, said| {
        asked.set(said.js_value().is_some_and(|v| v.to_string() == "landscape"));
    });
    if !manager.register_script_message_handler(TURN_HANDLER) {
        return;
    }
    view.connect_print(move |_, operation| {
        save_landscape_whole(operation);
        // Asked for once: the next print, of another page perhaps, starts upright again.
        if sideways.take() {
            let setup = gtk::PageSetup::new();
            setup.set_orientation(gtk::PageOrientation::Landscape);
            operation.set_page_setup(&setup);
        }
        false
    });
}

/// WebKit's print window leaves out what kind of file it writes, and then every page on its side is saved empty, also when the
/// person turned the paper there. Its settings can be completed at one moment only, by a part of the window that is made for
/// something else ("apply" comes after Print and before the first page). Nothing of it is seen. WebKit advises against such parts since GTK 4 and
/// offers nothing in their place here.
#[allow(deprecated)]
fn save_landscape_whole(operation: &PrintOperation) {
    use webkit2gtk::{PrintCustomWidget, PrintCustomWidgetExt as _};
    operation.connect_create_custom_widget(|operation| {
        let nothing = gtk::Label::new(None);
        // The print window shows what it is given, with a tab for it.
        nothing.connect_show(|it| it.hide());
        let part = PrintCustomWidget::new(&nothing, "");
        let operation = operation.downgrade();
        part.connect_apply(move |_| {
            let Some(settings) = operation.upgrade().and_then(|o| o.print_settings()) else { return };
            if !settings.has_key(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT) {
                settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
            }
        });
        part
    });
}

/// The page as a PDF. GTK's "Print to File" printer writes it into a private folder that is removed once it is read.
pub fn pdf(page: &WebView, options: PdfOptions, done: Box<dyn FnOnce(MiniResult<Vec<u8>>)>) {
    let dir = match private_dir() {
        Ok(dir) => dir,
        Err(e) => return done(Err(MiniError::internal(format!("Could not make the PDF: {e}")))),
    };
    let file = dir.join("page.pdf");
    let settings = gtk::PrintSettings::new();
    settings.set_printer(&file_printer());
    settings.set("output-file-format", Some("pdf"));
    settings.set("output-uri", Some(gtk::gio::File::for_path(&file).uri().as_str()));
    print(page, &settings, &page_setup(&options), move |result| {
        let bytes = result.and_then(|()| std::fs::read(&file).map_err(|e| MiniError::internal(format!("Could not read the PDF: {e}"))));
        let _ = std::fs::remove_dir_all(&dir);
        done(bytes.and_then(|b| if b.starts_with(b"%PDF-") { Ok(b) } else { Err(MiniError::internal("Printing made no PDF.")) }));
    });
}

/// `failed` comes before `finished`, so the first of them decides. The operation lives until then.
fn print(page: &WebView, settings: &gtk::PrintSettings, setup: &gtk::PageSetup, done: impl FnOnce(MiniResult<()>) + 'static) {
    type Pending = Option<(PrintOperation, Box<dyn FnOnce(MiniResult<()>)>)>;
    let operation = PrintOperation::new(page);
    operation.set_print_settings(settings);
    operation.set_page_setup(setup);
    let pending: Rc<RefCell<Pending>> = Rc::new(RefCell::new(Some((operation.clone(), Box::new(done)))));
    let answer = move |result: MiniResult<()>| {
        let taken = pending.borrow_mut().take();
        if let Some((_operation, done)) = taken {
            done(result);
        }
    };
    let failed = answer.clone();
    operation.connect_failed(move |_, e| failed(Err(MiniError::internal(format!("Could not print the page: {}", e.message())))));
    operation.connect_finished(move |_| answer(Ok(())));
    operation.print();
}

/// The name GTK gives its file printer, in the language GTK itself runs in: printers are found by this name.
fn file_printer() -> String {
    gtk::glib::dgettext(Some("gtk30"), "Print to File").to_string()
}

/// Paper, margins and direction, on top of the paper this computer's language uses.
fn page_setup(options: &PdfOptions) -> gtk::PageSetup {
    let setup = gtk::PageSetup::new();
    if let Some((w, h)) = options.page_size {
        let paper = gtk::PaperSize::new_custom("mini-page", "Page", w * POINTS_PER_INCH, h * POINTS_PER_INCH, gtk::Unit::Points);
        setup.set_paper_size(&paper);
    }
    if options.landscape {
        setup.set_orientation(gtk::PageOrientation::Landscape);
    }
    if let Some([top, right, bottom, left]) = options.margins {
        setup.set_top_margin(top, gtk::Unit::Inch);
        setup.set_right_margin(right, gtk::Unit::Inch);
        setup.set_bottom_margin(bottom, gtk::Unit::Inch);
        setup.set_left_margin(left, gtk::Unit::Inch);
    }
    setup
}

/// A folder only this person can read, under the temporary folder: the page may be private.
fn private_dir() -> std::io::Result<PathBuf> {
    use std::os::unix::fs::DirBuilderExt as _;
    let dir = std::env::temp_dir().join(format!("mini-print-{:032x}", rand::random::<u128>()));
    std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pdfs_folder_is_private_and_never_shared() {
        use std::os::unix::fs::PermissionsExt as _;
        let (a, b) = (private_dir().unwrap(), private_dir().unwrap());
        assert_ne!(a, b);
        assert_eq!(std::fs::metadata(&a).unwrap().permissions().mode() & 0o777, 0o700);
        std::fs::remove_dir(a).unwrap();
        std::fs::remove_dir(b).unwrap();
    }
}
