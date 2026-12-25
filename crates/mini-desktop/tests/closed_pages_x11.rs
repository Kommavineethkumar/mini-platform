//! A closed page leaves the engine for good. A watched page is opened in a private view of its own at every check, so a view that
//! stayed cost a thread and half a megabyte each time, for as long as Mini ran. Runs under a virtual display:
//!
//!   xvfb-run -a cargo test -p mini-desktop --test closed_pages_x11
//!
//! Without a display it says so and passes. A test file of its own: GTK wants a process where no other test runs beside it.
#![cfg(target_os = "linux")]

use gtk::prelude::*;
use std::time::{Duration, Instant};
use webkit2gtk::WebViewExt as _;
use wry::{WebViewBuilder, WebViewBuilderExtUnix as _, WebViewExtUnix as _};

#[test]
fn a_closed_page_is_freed_with_its_private_session() {
    if gtk::init().is_err() {
        eprintln!("skipped: needs a display (run under xvfb-run)");
        return;
    }
    let window = gtk::Window::new(gtk::WindowType::Toplevel);
    let layer = gtk::Overlay::new();
    window.add(&layer);
    let view = WebViewBuilder::new().with_incognito(true).with_html("<p>Hello</p>").with_ipc_handler(|_| {}).build_gtk(&layer).expect("a page");
    mini_desktop::free_when_closed(&view);
    let session = view.webview().context().expect("its session").downgrade();
    drop(view);
    let end = Instant::now() + Duration::from_secs(10);
    while session.upgrade().is_some() && Instant::now() < end {
        gtk::main_iteration_do(false);
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(session.upgrade().is_none(), "the closed page still holds its session");
}
