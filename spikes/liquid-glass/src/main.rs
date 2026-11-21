//! THROWAWAY SPIKE. Layering, bottom to top:
//!   1. wallpaper  — a native layer (hidden = the real desktop shows through)
//!   2. glass host — one NSGlassEffectView per `[data-glass]` DOM element
//!   3. WKWebView  — transparent; draws only text, icons and controls
//! The page posts element rects over IPC; we move the native panels to match.

use std::{cell::RefCell, collections::HashMap, rc::Rc};

use objc2::{rc::Retained, runtime::AnyObject, AnyThread, MainThreadMarker};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSColor, NSGlassEffectView, NSGlassEffectViewStyle, NSImage,
    NSView, NSWindowOrderingMode,
};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
use objc2_quartz_core::{kCAGravityResizeAspectFill, CATransaction};
use serde::Deserialize;
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop},
    platform::macos::WindowBuilderExtMacOS,
    window::{Theme, WindowBuilder},
};
use wry::{http::Request, WebViewBuilder, WebViewExtMacOS};

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum Msg {
    Rects { items: Vec<Item> },
    Wallpaper { index: i32 },
}

#[derive(Deserialize)]
struct Item {
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    r: f64,
    /// rgba 0..1; alpha 0 = untinted
    tint: [f64; 4],
    clear: bool,
}

struct Native {
    wallpaper: Retained<NSView>,
    host: Retained<NSView>,
    panels: HashMap<String, Retained<NSGlassEffectView>>,
    images: Vec<String>,
    mtm: MainThreadMarker,
}

impl Native {
    fn apply_rects(&mut self, items: Vec<Item>) {
        let host_h = self.host.bounds().size.height;
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        let mut seen = Vec::with_capacity(items.len());
        for it in items {
            let frame = NSRect::new(
                NSPoint::new(it.x, host_h - it.y - it.h),
                NSSize::new(it.w, it.h),
            );
            let host = &self.host;
            let mtm = self.mtm;
            let panel = self.panels.entry(it.id.clone()).or_insert_with(|| {
                let p = NSGlassEffectView::initWithFrame(mtm.alloc(), frame);
                host.addSubview(&p);
                p
            });
            panel.setFrame(frame);
            panel.setCornerRadius(it.r);
            panel.setStyle(if it.clear {
                NSGlassEffectViewStyle::Clear
            } else {
                NSGlassEffectViewStyle::Regular
            });
            let [r, g, b, a] = it.tint;
            let tint = (a > 0.0).then(|| NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, a));
            panel.setTintColor(tint.as_deref());
            seen.push(it.id);
        }
        self.panels.retain(|id, p| {
            let keep = seen.contains(id);
            if !keep {
                p.removeFromSuperview();
            }
            keep
        });
        CATransaction::commit();
    }

    /// index < 0 → no wallpaper: the window is see-through to the desktop.
    fn set_wallpaper(&self, index: i32) {
        let Some(layer) = self.wallpaper.layer() else { return };
        let image = usize::try_from(index)
            .ok()
            .and_then(|i| self.images.get(i % self.images.len().max(1)))
            .and_then(|p| NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(p)));
        match image {
            Some(img) => unsafe {
                let obj: &AnyObject = &img;
                layer.setContents(Some(obj));
                self.wallpaper.setHidden(false);
            },
            None => self.wallpaper.setHidden(true),
        }
    }
}

fn main() -> wry::Result<()> {
    let mut images: Vec<String> = std::env::args().skip(1).collect();
    if images.is_empty() {
        images.push("/System/Library/Desktop Pictures/.thumbnails/Big Sur Graphic Dark.heic".into());
    }
    let image_count = images.len();

    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_title("Liquid Glass spike")
        .with_inner_size(LogicalSize::new(820.0, 980.0))
        .with_transparent(true)
        .with_titlebar_transparent(true)
        .with_fullsize_content_view(true)
        .with_title_hidden(true)
        .with_theme(Some(Theme::Dark))
        .build(&event_loop)
        .expect("window");

    let native: Rc<RefCell<Option<Native>>> = Rc::new(RefCell::new(None));
    let for_ipc = native.clone();

    let html = include_str!("page.html").replace("__IMAGE_COUNT__", &image_count.to_string());
    let webview = WebViewBuilder::new()
        .with_transparent(true)
        .with_html(html)
        .with_ipc_handler(move |req: Request<String>| {
            let Ok(msg) = serde_json::from_str::<Msg>(req.body()) else { return };
            if let Some(n) = for_ipc.borrow_mut().as_mut() {
                match msg {
                    Msg::Rects { items } => n.apply_rects(items),
                    Msg::Wallpaper { index } => n.set_wallpaper(index),
                }
            }
        })
        .build(&window)?;

    // Slide the wallpaper and the glass host in *under* the webview.
    let mtm = MainThreadMarker::new().expect("main thread");
    let wk = webview.webview();
    let wk_view: &NSView = &wk;
    let parent = unsafe { wk_view.superview() }.expect("webview has a superview");
    let fill = NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable;

    let wallpaper = NSView::initWithFrame(mtm.alloc(), parent.bounds());
    wallpaper.setAutoresizingMask(fill);
    wallpaper.setWantsLayer(true);
    if let Some(layer) = wallpaper.layer() {
        unsafe { layer.setContentsGravity(kCAGravityResizeAspectFill) };
        layer.setMasksToBounds(true);
    }
    let host = NSView::initWithFrame(mtm.alloc(), parent.bounds());
    host.setAutoresizingMask(fill);

    parent.addSubview_positioned_relativeTo(&wallpaper, NSWindowOrderingMode::Below, Some(wk_view));
    parent.addSubview_positioned_relativeTo(&host, NSWindowOrderingMode::Below, Some(wk_view));

    let n = Native { wallpaper, host, panels: HashMap::new(), images, mtm };
    n.set_wallpaper(0);
    *native.borrow_mut() = Some(n);

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let _ = &webview;
        if let Event::WindowEvent { event: WindowEvent::CloseRequested, .. } = event {
            *control_flow = ControlFlow::Exit;
        }
    });
}
