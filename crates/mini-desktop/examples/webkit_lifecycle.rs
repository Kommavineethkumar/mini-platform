//! macOS smoke test using Mini's actual native page container and Wry webview.
//! No Mini host, clipboard, global shortcuts, production profile, or network pages.
//! Run: cargo run --release -p mini-desktop --example webkit_lifecycle

#[cfg(target_os = "macos")]
use mini_desktop::{geometry, ops};
#[cfg(target_os = "macos")]
#[path = "../src/macos/page_container.rs"]
mod page_container;

#[cfg(target_os = "macos")]
fn main() -> anyhow::Result<()> {
    use anyhow::ensure;
    use objc2::MainThreadOnly;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSUserInterfaceItemIdentification, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{ns_string, MainThreadMarker, NSPoint, NSRect, NSSize};
    use ops::Bounds;
    use wry::{WebViewBuilder, WebViewExtMacOS};

    let mtm = MainThreadMarker::new().ok_or_else(|| anyhow::anyhow!("the fixture must start on the main thread"))?;
    let app = NSApplication::sharedApplication(mtm);
    // An unregistered CLI process may not have a LaunchServices activation policy.
    // The fixture never orders its windows front or asks Wry to focus a view.
    let _ = app.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
    ensure!(!app.isActive(), "the fixture must not take desktop focus");

    let make_window = || unsafe {
        let w = NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(700.0, 500.0)),
            NSWindowStyleMask::Titled | NSWindowStyleMask::FullSizeContentView,
            NSBackingStoreType::Buffered, false,
        );
        w.setReleasedWhenClosed(false);
        w
    };
    let windows = [make_window(), make_window()];
    for cycle in 0..24 {
        // Exercise the same create/close path in each window without reparenting a live WKWebView.
        let window = &windows[cycle % windows.len()];
        let root = window.contentView().ok_or_else(|| anyhow::anyhow!("missing fixture content view"))?;
        let bounds = Bounds { x: 27.0, y: 43.0, w: 360.0, h: 240.0 };
        let container = page_container::ChildContainer::new(&root, bounds, false, ns_string!("mini.fixture.page"));
        let view = WebViewBuilder::new().with_incognito(true).with_visible(false).with_focused(false)
            .with_html("<!doctype html><textarea autocorrect=off>fixture</textarea>")
            .with_bounds(Bounds { x: 0.0, y: 0.0, ..bounds }.to_rect())
            .build_as_child(&container)?;
        let wk = view.webview();
        let parent = unsafe { wk.superview() }.ok_or_else(|| anyhow::anyhow!("missing native clipping view"))?;
        ensure!(parent.identifier().as_deref() == Some(ns_string!("mini.fixture.page")), "Wry mounted outside Mini’s clipping view");
        ensure!(wk.window().is_some_and(|owner| owner == *window), "Wry mounted in the other fixture’s window");
        let expected_y = if root.isFlipped() { bounds.y } else { root.bounds().size.height - bounds.y - bounds.h };
        ensure!(parent.frame().origin == NSPoint::new(bounds.x, expected_y), "the clip did not start at the requested window position");
        ensure!(wk.frame().origin == NSPoint::new(0.0, 0.0), "Wry applied the window offset a second time");
        container.fit(&wk);
        let resized = Bounds { x: 40.0, w: 432.0, h: 288.0, ..bounds };
        container.place(&wk, resized);
        ensure!(wk.frame().size.width == resized.w && wk.frame().size.height == resized.h, "resize did not reach the webview");
        ensure!(wk.isHiddenOrHasHiddenAncestor(), "a hidden page was visible");
        view.set_visible(true)?;
        container.set_visible(true);
        container.sync_layout(&wk);
        ensure!(!wk.isHiddenOrHasHiddenAncestor(), "show did not reach the webview");
        ensure!(wk.frame().origin == NSPoint::new(0.0, 0.0) && wk.frame().size.width == resized.w && wk.frame().size.height == resized.h,
            "revealing the page moved or resized the webview");
        container.set_visible(false);
        ensure!(wk.isHiddenOrHasHiddenAncestor(), "a hidden page was visible");
        drop(wk);
        drop(view);
        ensure!(parent.subviews().count() == 0, "Wry left a child after closing");
        drop(container);
        ensure!(unsafe { parent.superview() }.is_none(), "Mini left a clipping view after closing");
        ensure!(!app.isActive() && !window.isVisible(), "the fixture must leave the desktop untouched");
    }
    println!("Verified 24 Mini + Wry native page lifecycles across two hidden AppKit windows.");
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("This WKWebView smoke test is macOS-only.");
}
