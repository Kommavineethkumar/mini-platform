//! Zero-copy 120Hz CEF GPU surface presenter for `mini-desktop`.
//!
//! On macOS:
//! * Registers an ephemeral Mach service (`com.mini.cef.<pid>.<nonce>`) and receives `IOSurface` Mach send rights
//!   from `MiniCefHelper.app` at 120 FPS via `mach_msg`.
//! * Looks up the live GPU `IOSurfaceRef` with `IOSurfaceLookupFromMachPort` (falling back to `IOSurfaceLookup`)
//!   and assigns it directly to a native `CALayer.contents` inside an actionless `CATransaction` — zero JPEG,
//!   zero base64, zero CPU pixel copy, native Retina sharpness, locked 120Hz ProMotion.
//! * Mounts a layer-backed `MiniCefView` (`NSView` subclass) at the exact flipped AppKit `Bounds` over the shell
//!   webview, forwarding native 120Hz trackpad/mouse/keyboard `NSEvent`s directly to `MiniCefHelper`'s Unix socket.

use mini_contract::{MiniError, MiniResult};
use mini_host::engines::cef::{CefSurfacePresenter, CefTxMsg};
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use tao::event_loop::EventLoopProxy;

use crate::app::UserEvent;

/// Main-thread commands for CEF native surfaces.
pub(crate) enum CefUiCmd {
    Create {
        id: String,
        page_key: u64,
        window: String,
        bounds: (f64, f64, f64, f64),
        visible: bool,
        scale: f64,
        input_tx: Sender<CefTxMsg>,
    },
    SetBounds {
        id: String,
        bounds: (f64, f64, f64, f64),
        radius: f64,
    },
    SetVisible {
        id: String,
        visible: bool,
    },
    Close {
        id: String,
    },
}

/// Incoming zero-copy GPU frame wake signal delivered to the main thread.
/// Actual latest `IOSurfaceRef` pointers per `page_key` are coalesced in `LATEST_FRAMES`
/// so stale frames are released immediately with zero queueing lag.
#[allow(dead_code)]
pub(crate) struct CefGpuFrame {
    pub page_key: u64,
    pub surface_ptr: usize,
    pub scale: f64,
}

/// Thread-safe handle registered with `mini_host::engines::Engines::set_cef_presenter`.
pub(crate) struct DesktopCefPresenter {
    proxy: Mutex<EventLoopProxy<UserEvent>>,
    mach_service: Option<String>,
}

impl DesktopCefPresenter {
    pub fn start(proxy: EventLoopProxy<UserEvent>) -> Self {
        #[cfg(target_os = "macos")]
        let mach_service = mac_impl::start_mach_receiver(proxy.clone());
        #[cfg(not(target_os = "macos"))]
        let mach_service = None;
        Self { proxy: Mutex::new(proxy), mach_service }
    }
}

impl CefSurfacePresenter for DesktopCefPresenter {
    fn mach_service_name(&self) -> Option<String> {
        self.mach_service.clone()
    }

    fn create_surface(
        &self,
        id: &str,
        page_key: u64,
        window: &str,
        bounds: (f64, f64, f64, f64),
        visible: bool,
        scale: f64,
        input_tx: Sender<CefTxMsg>,
    ) -> MiniResult<()> {
        let cmd = CefUiCmd::Create {
            id: id.to_owned(),
            page_key,
            window: window.to_owned(),
            bounds,
            visible,
            scale,
            input_tx,
        };
        self.proxy
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send_event(UserEvent::CefCmd(cmd))
            .map_err(|_| MiniError::internal("Desktop event loop is closing."))
    }

    fn set_bounds(&self, id: &str, bounds: (f64, f64, f64, f64), radius: f64) {
        let _ = self
            .proxy
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send_event(UserEvent::CefCmd(CefUiCmd::SetBounds { id: id.to_owned(), bounds, radius }));
    }

    fn set_visible(&self, id: &str, visible: bool) {
        let _ = self
            .proxy
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send_event(UserEvent::CefCmd(CefUiCmd::SetVisible { id: id.to_owned(), visible }));
    }

    fn close_surface(&self, id: &str) {
        let _ = self
            .proxy
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send_event(UserEvent::CefCmd(CefUiCmd::Close { id: id.to_owned() }));
    }
}

/// Visible CEF surface rects (in window logical points) for `win`, used by `native/overlays.rs::lift_geometry`
/// so Command Palette, menus, and popovers float over live 120Hz CEF pages without blanking them.
#[cfg(target_os = "macos")]
pub(crate) fn visible_window_rects(win: &str) -> Vec<(f64, f64, f64, f64)> {
    mac_impl::visible_window_rects(win)
}

// ============================================================================
// macOS implementation: Mach IOSurface receiver + CALayer + MiniCefView NSView
// ============================================================================

#[cfg(target_os = "macos")]
pub(crate) mod mac_impl {
    use super::{CefGpuFrame, CefTxMsg, CefUiCmd};
    use mini_host::engines::cef::{
        encode_bin_cmd, CEF_BIN_EDIT, CEF_BIN_FOCUS, CEF_BIN_KEY, CEF_BIN_MOUSE, CEF_BIN_NAV, CEF_BIN_WHEEL,
    };
    use crate::app::UserEvent;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_app_kit::{NSEvent, NSUserInterfaceItemIdentification, NSView, NSWindow};
    use objc2_foundation::{ns_string, NSPoint, NSRect, NSSize};
    use std::collections::{HashMap, HashSet};
    use std::ffi::{c_char, c_void, CString};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::Sender;
    use std::sync::{Mutex, OnceLock};
    use tao::event_loop::EventLoopProxy;
    use tao::window::Window;

    #[link(name = "IOSurface", kind = "framework")]
    extern "C" {
        fn IOSurfaceLookupFromMachPort(port: u32) -> *mut c_void;
        fn IOSurfaceLookup(csid: u32) -> *mut c_void;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const c_void);
    }

    const MACH_PORT_RIGHT_RECEIVE: u32 = 1;
    const MACH_MSG_TYPE_MAKE_SEND: u32 = 20;
    const MACH_RCV_MSG: i32 = 0x0000_0002;
    const KERN_SUCCESS: i32 = 0;

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MachMsgHeader {
        msgh_bits: u32,
        msgh_size: u32,
        msgh_remote_port: u32,
        msgh_local_port: u32,
        msgh_voucher_port: u32,
        msgh_id: i32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MachMsgBody {
        msgh_descriptor_count: u32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MachMsgPortDescriptor {
        name: u32,
        pad1: u32,
        pad2: u16,
        disposition: u8,
        kind: u8,
    }

    #[repr(C)]
    struct MiniCefFrameRcvMsg {
        header: MachMsgHeader,
        body: MachMsgBody,
        surface_port: MachMsgPortDescriptor,
        page_key: u64,
        width: u32,
        height: u32,
        scale_x100: u32,
        surface_id: u32,
        _trailer: [u8; 64],
    }

    extern "C" {
        static mut mach_task_self_: u32;
        static bootstrap_port: u32;
        static _dispatch_main_q: c_void;
        fn dispatch_async_f(queue: *const c_void, context: *mut c_void, work: extern "C" fn(*mut c_void));
        fn mach_port_allocate(task: u32, right: u32, name: *mut u32) -> i32;
        fn mach_port_insert_right(task: u32, name: u32, poly: u32, poly_poly: u32) -> i32;
        fn mach_port_deallocate(task: u32, name: u32) -> i32;
        fn mach_msg(
            msg: *mut MachMsgHeader,
            option: i32,
            send_size: u32,
            rcv_size: u32,
            rcv_name: u32,
            timeout: u32,
            notify: u32,
        ) -> i32;
        fn bootstrap_register(bp: u32, service_name: *const c_char, sp: u32) -> i32;
    }

    /// Latest unpresented GPU `IOSurfaceRef` per `page_key` — coalesces bursts so stale frames are immediately
    /// released and at most one main-queue drain is scheduled at any instant.
    static LATEST_FRAMES: OnceLock<Mutex<HashMap<u64, (usize, f64)>>> = OnceLock::new();
    /// Active `MiniCefView` pointers by `page_key` (mutated & read strictly on the main thread).
    static ACTIVE_VIEWS: OnceLock<Mutex<HashMap<u64, usize>>> = OnceLock::new();
    static SEEN_FIRST_FRAME: OnceLock<Mutex<HashSet<u64>>> = OnceLock::new();
    /// Visible window-coordinate rects per CEF page id (`id -> (window, rect)`) for `lift.rs` transparent holes.
    static VISIBLE_RECTS: OnceLock<Mutex<HashMap<String, (String, (f64, f64, f64, f64))>>> = OnceLock::new();
    static WAKE_PENDING: AtomicBool = AtomicBool::new(false);

    fn latest_frames() -> &'static Mutex<HashMap<u64, (usize, f64)>> {
        LATEST_FRAMES.get_or_init(|| Mutex::new(HashMap::new()))
    }
    fn active_views() -> &'static Mutex<HashMap<u64, usize>> {
        ACTIVE_VIEWS.get_or_init(|| Mutex::new(HashMap::new()))
    }
    fn seen_first_frame() -> &'static Mutex<HashSet<u64>> {
        SEEN_FIRST_FRAME.get_or_init(|| Mutex::new(HashSet::new()))
    }
    fn visible_rects_map() -> &'static Mutex<HashMap<String, (String, (f64, f64, f64, f64))>> {
        VISIBLE_RECTS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    pub fn visible_window_rects(win: &str) -> Vec<(f64, f64, f64, f64)> {
        visible_rects_map()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .filter(|(w, _)| w == win)
            .map(|(_, r)| *r)
            .collect()
    }

    /// Direct main-queue `IOSurface` -> `CALayer.contents` swap: bypasses `tao` `UserEvent` and `MainEventsCleared`
    /// completely so 120Hz frames never trigger clipboard/occlusion ticks (~2 µs per swap).
    extern "C" fn drain_frames_on_main_queue(_ctx: *mut c_void) {
        WAKE_PENDING.store(false, Ordering::Release);
        let pending: Vec<(u64, (usize, f64))> = {
            let mut map = latest_frames().lock().unwrap_or_else(|e| e.into_inner());
            map.drain().collect()
        };
        if pending.is_empty() {
            return;
        }
        objc2_quartz_core::CATransaction::begin();
        objc2_quartz_core::CATransaction::setDisableActions(true);
        let views = active_views().lock().unwrap_or_else(|e| e.into_inner());
        for (page_key, (ptr, scale)) in pending {
            let surface_ptr = ptr as *mut c_void;
            if let Some(&view_ptr) = views.get(&page_key) {
                let view = view_ptr as *const NSView;
                if seen_first_frame().lock().unwrap_or_else(|e| e.into_inner()).insert(page_key) {
                    tracing::info!(page_key, scale, "CEF first 120Hz IOSurface frame presented to CALayer");
                }
                unsafe {
                    let layer: Option<Retained<AnyObject>> = msg_send![view, layer];
                    if let Some(layer) = layer {
                        let _: () = msg_send![&*layer, setContents: surface_ptr];
                        let _: () = msg_send![&*layer, setContentsScale: scale];
                    }
                }
            }
            unsafe { CFRelease(surface_ptr) };
        }
        objc2_quartz_core::CATransaction::commit();
    }

    /// Spawn the dedicated Mach receive thread for 120Hz zero-copy `IOSurface` frames.
    pub fn start_mach_receiver(_proxy: EventLoopProxy<UserEvent>) -> Option<String> {
        let mut rx_port: u32 = 0;
        let task = unsafe { mach_task_self_ };
        if unsafe { mach_port_allocate(task, MACH_PORT_RIGHT_RECEIVE, &mut rx_port) } != KERN_SUCCESS {
            return None;
        }
        if unsafe { mach_port_insert_right(task, rx_port, rx_port, MACH_MSG_TYPE_MAKE_SEND) } != KERN_SUCCESS {
            return None;
        }
        let service_name = format!("com.mini.cef.{}.{}", std::process::id(), mini_contract::new_id("m"));
        let c_name = CString::new(service_name.as_str()).ok()?;
        let kr = unsafe { bootstrap_register(bootstrap_port, c_name.as_ptr(), rx_port) };
        if kr != KERN_SUCCESS {
            tracing::warn!(kr, "Mach bootstrap_register failed for CEF IOSurface receiver");
            return None;
        }

        let _ = std::thread::Builder::new().name("mini-cef-mach-rx".into()).spawn(move || {
            let mut msg: MiniCefFrameRcvMsg = unsafe { std::mem::zeroed() };
            let rcv_size = std::mem::size_of::<MiniCefFrameRcvMsg>() as u32;
            loop {
                msg.header.msgh_local_port = rx_port;
                msg.header.msgh_size = rcv_size;
                let kr = unsafe { mach_msg(&mut msg.header, MACH_RCV_MSG, 0, rcv_size, rx_port, 0, 0) };
                if kr != KERN_SUCCESS {
                    break;
                }
                let surf_port = msg.surface_port.name;
                let mut surface_ptr = if surf_port != 0 {
                    let p = unsafe { IOSurfaceLookupFromMachPort(surf_port) };
                    unsafe { mach_port_deallocate(mach_task_self_, surf_port) };
                    p
                } else {
                    std::ptr::null_mut()
                };
                if surface_ptr.is_null() && msg.surface_id != 0 {
                    surface_ptr = unsafe { IOSurfaceLookup(msg.surface_id) };
                }
                if !surface_ptr.is_null() {
                    let scale = (msg.scale_x100 as f64 / 100.0).clamp(1.0, 4.0);
                    let prev = latest_frames()
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(msg.page_key, (surface_ptr as usize, scale));
                    if let Some((old_ptr, _)) = prev {
                        unsafe { CFRelease(old_ptr as *const c_void) };
                    }
                    if !WAKE_PENDING.swap(true, Ordering::AcqRel) {
                        unsafe {
                            dispatch_async_f(
                                &_dispatch_main_q as *const c_void,
                                std::ptr::null_mut(),
                                drain_frames_on_main_queue,
                            );
                        }
                    }
                }
            }
        });
        Some(service_name)
    }

    // ---- MiniCefView NSView subclass (native 120Hz zero-alloc NSEvent forwarding + context menu) ----

    struct ViewTarget {
        page_key: u64,
        tx: Sender<CefTxMsg>,
        rem_x: f64,
        rem_y: f64,
    }

    static VIEW_TARGETS: OnceLock<Mutex<HashMap<usize, ViewTarget>>> = OnceLock::new();
    static CEF_VIEW_CLASS: OnceLock<&'static AnyClass> = OnceLock::new();

    fn targets() -> &'static Mutex<HashMap<usize, ViewTarget>> {
        VIEW_TARGETS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    const EVENTFLAG_LEFT_MOUSE_BUTTON: u32 = 1 << 4;
    const EVENTFLAG_RIGHT_MOUSE_BUTTON: u32 = 1 << 6;

    fn cef_modifiers(flags: usize) -> u32 {
        let mut m = 0u32;
        if (flags & (1 << 17)) != 0 { m |= 1 << 1; } // Shift -> EVENTFLAG_SHIFT_DOWN
        if (flags & (1 << 18)) != 0 { m |= 1 << 2; } // Control -> EVENTFLAG_CONTROL_DOWN
        if (flags & (1 << 19)) != 0 { m |= 1 << 3; } // Option -> EVENTFLAG_ALT_DOWN
        if (flags & (1 << 20)) != 0 { m |= 1 << 7; } // Command -> EVENTFLAG_COMMAND_DOWN
        m
    }

    /// Map macOS hardware `keyCode` (+ UTF-16 character fallback) to Windows Virtual Key Code expected by Blink/CEF.
    fn macos_vk(kc: u16, ch: u16) -> i32 {
        match kc {
            0x24 | 0x4C => 0x0D, // Return / Numpad Enter
            0x30 => 0x09,        // Tab
            0x31 => 0x20,        // Space
            0x33 => 0x08,        // Backspace (Delete)
            0x35 => 0x1B,        // Escape
            0x75 => 0x2E,        // Forward Delete
            0x7B => 0x25,        // Left
            0x7C => 0x27,        // Right
            0x7D => 0x28,        // Down
            0x7E => 0x26,        // Up
            0x73 => 0x24,        // Home
            0x77 => 0x23,        // End
            0x74 => 0x21,        // PageUp
            0x79 => 0x22,        // PageDown
            0x7A => 0x70, 0x78 => 0x71, 0x63 => 0x72, 0x76 => 0x73, // F1-F4
            0x60 => 0x74, 0x61 => 0x75, 0x62 => 0x76, 0x64 => 0x77, // F5-F8
            0x65 => 0x78, 0x6D => 0x79, 0x67 => 0x7A, 0x6F => 0x7B, // F9-F12
            // Letters (ANSI layout)
            0x00 => 0x41, 0x0B => 0x42, 0x08 => 0x43, 0x02 => 0x44, 0x0E => 0x45, 0x03 => 0x46,
            0x05 => 0x47, 0x04 => 0x48, 0x22 => 0x49, 0x26 => 0x4A, 0x28 => 0x4B, 0x25 => 0x4C,
            0x2E => 0x4D, 0x2D => 0x4E, 0x1F => 0x4F, 0x23 => 0x50, 0x0C => 0x51, 0x0F => 0x52,
            0x01 => 0x53, 0x11 => 0x54, 0x20 => 0x55, 0x09 => 0x56, 0x0D => 0x57, 0x07 => 0x58,
            0x10 => 0x59, 0x06 => 0x5A,
            // Digits
            0x1D => 0x30, 0x12 => 0x31, 0x13 => 0x32, 0x14 => 0x33, 0x15 => 0x34,
            0x17 => 0x35, 0x16 => 0x36, 0x1A => 0x37, 0x1C => 0x38, 0x19 => 0x39,
            // Punctuation
            0x1B => 0xBD, 0x18 => 0xBB, 0x21 => 0xDB, 0x1E => 0xDD, 0x2A => 0xDC,
            0x29 => 0xBA, 0x27 => 0xDE, 0x2B => 0xBC, 0x2F => 0xBE, 0x2C => 0xBF, 0x32 => 0xC0,
            _ => {
                if (b'a' as u16..=b'z' as u16).contains(&ch) {
                    (ch - 32) as i32
                } else if (b'A' as u16..=b'Z' as u16).contains(&ch) || (b'0' as u16..=b'9' as u16).contains(&ch) {
                    ch as i32
                } else {
                    0
                }
            }
        }
    }

    unsafe fn local_xy(this: &NSView, event: &NSEvent) -> (i32, i32) {
        let win_pt: NSPoint = msg_send![event, locationInWindow];
        let pt: NSPoint = msg_send![this, convertPoint: win_pt, fromView: std::ptr::null::<AnyObject>()];
        let bounds: NSRect = this.bounds();
        let y = if this.isFlipped() { pt.y } else { bounds.size.height - pt.y };
        (pt.x.round() as i32, y.round() as i32)
    }

    #[inline]
    fn send_bin_for_view(this: *const NSView, op: u8, sub: u8, button: u8, x: i32, y: i32, dx: i32, dy: i32, modifiers: u32) {
        if let Ok(map) = targets().lock() {
            if let Some(t) = map.get(&(this as usize)) {
                let pkt = encode_bin_cmd(op, sub, button, t.page_key, x, y, dx, dy, modifiers);
                let _ = t.tx.send(CefTxMsg::Bin(pkt));
            }
        }
    }

    unsafe extern "C-unwind" fn accepts_first_responder(_this: &NSView, _sel: Sel) -> Bool {
        Bool::YES
    }

    unsafe extern "C-unwind" fn become_first_responder(this: &NSView, _sel: Sel) -> Bool {
        send_bin_for_view(this, CEF_BIN_FOCUS, 1, 0, 0, 0, 0, 0, 0);
        Bool::YES
    }

    unsafe extern "C-unwind" fn resign_first_responder(this: &NSView, _sel: Sel) -> Bool {
        send_bin_for_view(this, CEF_BIN_FOCUS, 0, 0, 0, 0, 0, 0, 0);
        Bool::YES
    }

    unsafe extern "C-unwind" fn on_scroll_wheel(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        let (x, y) = local_xy(this, event);
        let precise: Bool = msg_send![event, hasPreciseScrollingDeltas];
        let raw_dx: f64 = msg_send![event, scrollingDeltaX];
        let raw_dy: f64 = msg_send![event, scrollingDeltaY];
        let mult = if precise.as_bool() { 1.0 } else { 40.0 };
        let flags: usize = msg_send![event, modifierFlags];
        let mods = cef_modifiers(flags);
        if let Ok(mut map) = targets().lock() {
            if let Some(t) = map.get_mut(&((this as *const NSView) as usize)) {
                // Accumulate sub-pixel fractional trackpad deltas so slow 120Hz scrolling never loses pixels.
                t.rem_x += raw_dx * mult;
                t.rem_y += raw_dy * mult;
                let dx = t.rem_x.trunc() as i32;
                let dy = t.rem_y.trunc() as i32;
                t.rem_x -= dx as f64;
                t.rem_y -= dy as f64;
                if dx != 0 || dy != 0 {
                    let pkt = encode_bin_cmd(CEF_BIN_WHEEL, 0, 0, t.page_key, x, y, dx, dy, mods);
                    let _ = t.tx.send(CefTxMsg::Bin(pkt));
                }
            }
        }
    }

    unsafe fn send_mouse(this: &NSView, event: &NSEvent, sub: u8, button: u8, extra_mods: u32) {
        let (x, y) = local_xy(this, event);
        let flags: usize = msg_send![event, modifierFlags];
        let mut mods = (cef_modifiers(flags) | extra_mods) & 0x0FFF_FFFF;
        if sub != 0 {
            let clicks: isize = msg_send![event, clickCount];
            mods |= ((clicks.clamp(1, 3) as u32) & 0xF) << 28;
        }
        send_bin_for_view(this, CEF_BIN_MOUSE, sub, button, x, y, 0, 0, mods);
    }

    unsafe extern "C-unwind" fn on_mouse_down(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        if let Some(win) = this.window() {
            let _: Bool = msg_send![&*win, makeFirstResponder: this];
        }
        send_mouse(this, event, 1, 0, EVENTFLAG_LEFT_MOUSE_BUTTON);
    }
    unsafe extern "C-unwind" fn on_mouse_up(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        send_mouse(this, event, 2, 0, 0);
    }
    unsafe extern "C-unwind" fn on_mouse_dragged(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        send_mouse(this, event, 0, 0, EVENTFLAG_LEFT_MOUSE_BUTTON);
    }
    unsafe extern "C-unwind" fn on_right_mouse_down(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        if let Some(win) = this.window() {
            let _: Bool = msg_send![&*win, makeFirstResponder: this];
        }
        send_mouse(this, event, 1, 2, EVENTFLAG_RIGHT_MOUSE_BUTTON);
        // Show crisp native macOS NSMenu immediately without triggering shell occlusion or blanking the page.
        let menu_alloc: *mut AnyObject = msg_send![class!(NSMenu), alloc];
        let menu: *mut AnyObject = msg_send![menu_alloc, initWithTitle: ns_string!("")];
        if !menu.is_null() {
            let add = |title: &objc2_foundation::NSString, action: Sel| {
                let item: *mut AnyObject = msg_send![menu, addItemWithTitle: title, action: action, keyEquivalent: ns_string!("")];
                if !item.is_null() {
                    let _: () = msg_send![item, setTarget: this];
                }
            };
            add(ns_string!("Back"), sel!(miniCefBack:));
            add(ns_string!("Forward"), sel!(miniCefForward:));
            add(ns_string!("Reload"), sel!(miniCefReload:));
            let sep: *mut AnyObject = msg_send![class!(NSMenuItem), separatorItem];
            let _: () = msg_send![menu, addItem: sep];
            add(ns_string!("Cut"), sel!(miniCefCut:));
            add(ns_string!("Copy"), sel!(miniCefCopy:));
            add(ns_string!("Paste"), sel!(miniCefPaste:));
            add(ns_string!("Select All"), sel!(miniCefSelectAll:));
            let _: () = msg_send![class!(NSMenu), popUpContextMenu: menu, withEvent: event, forView: this];
            let _: () = msg_send![menu, release];
        }
    }
    unsafe extern "C-unwind" fn on_right_mouse_up(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        send_mouse(this, event, 2, 2, 0);
    }
    unsafe extern "C-unwind" fn on_right_mouse_dragged(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        send_mouse(this, event, 0, 0, EVENTFLAG_RIGHT_MOUSE_BUTTON);
    }
    unsafe extern "C-unwind" fn on_mouse_moved(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        send_mouse(this, event, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn on_mouse_exited(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        send_mouse(this, event, 0, 1, 0);
    }

    // Native NSMenu action targets
    unsafe extern "C-unwind" fn act_back(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_NAV, 1, 0, 0, 0, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn act_forward(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_NAV, 2, 0, 0, 0, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn act_reload(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_NAV, 3, 0, 0, 0, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn act_copy(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_EDIT, 1, 0, 0, 0, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn act_paste(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_EDIT, 2, 0, 0, 0, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn act_cut(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_EDIT, 3, 0, 0, 0, 0, 0, 0);
    }
    unsafe extern "C-unwind" fn act_select_all(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        send_bin_for_view(this, CEF_BIN_EDIT, 4, 0, 0, 0, 0, 0, 0);
    }

    unsafe extern "C-unwind" fn perform_key_equivalent(this: &NSView, _sel: Sel, event: *mut NSEvent) -> Bool {
        let Some(event) = event.as_ref() else { return Bool::NO };
        let flags: usize = msg_send![event, modifierFlags];
        let cmd = (flags & (1 << 20)) != 0;
        let shift = (flags & (1 << 17)) != 0;
        if !cmd {
            return Bool::NO;
        }
        let is_first = this.window().is_some_and(|win| {
            let fr: *const AnyObject = msg_send![&*win, firstResponder];
            std::ptr::eq(fr as *const NSView, this as *const NSView)
        });
        if !is_first {
            return Bool::NO;
        }
        let chars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, charactersIgnoringModifiers];
        let key = chars.map(|s| s.to_string().to_ascii_lowercase()).unwrap_or_default();
        let edit_op: u8 = match key.as_str() {
            "c" => 1,
            "v" => 2,
            "x" => 3,
            "a" => 4,
            "z" if !shift => 5,
            "z" if shift => 6,
            _ => 0,
        };
        if edit_op != 0 {
            send_bin_for_view(this, CEF_BIN_EDIT, edit_op, 0, 0, 0, 0, 0, 0);
            return Bool::YES;
        }
        Bool::NO
    }

    unsafe extern "C-unwind" fn on_key_down(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        let nk: u16 = msg_send![event, keyCode];
        let flags: usize = msg_send![event, modifierFlags];
        let mods = cef_modifiers(flags);
        let chars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, characters];
        let uchars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, charactersIgnoringModifiers];
        let ch = chars.as_ref().and_then(|s| s.to_string().encode_utf16().next()).unwrap_or(0);
        let uch = uchars.as_ref().and_then(|s| s.to_string().encode_utf16().next()).unwrap_or(ch);
        let vk = macos_vk(nk, uch);
        send_bin_for_view(this, CEF_BIN_KEY, 0, 0, vk, nk as i32, ch as i32, uch as i32, mods);
        let cmd_or_ctrl = (flags & ((1 << 20) | (1 << 18))) != 0;
        if !cmd_or_ctrl && ((ch >= 0x20 && ch != 0x7F && !(0xF700..=0xF8FF).contains(&ch)) || ch == 0x0D || ch == 0x09) {
            send_bin_for_view(this, CEF_BIN_KEY, 2, 0, ch as i32, nk as i32, ch as i32, uch as i32, mods);
        }
    }

    unsafe extern "C-unwind" fn on_key_up(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        let nk: u16 = msg_send![event, keyCode];
        let flags: usize = msg_send![event, modifierFlags];
        let mods = cef_modifiers(flags);
        let uchars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, charactersIgnoringModifiers];
        let uch = uchars.as_ref().and_then(|s| s.to_string().encode_utf16().next()).unwrap_or(0);
        let vk = macos_vk(nk, uch);
        send_bin_for_view(this, CEF_BIN_KEY, 1, 0, vk, nk as i32, 0, 0, mods);
    }

    fn cef_view_class() -> &'static AnyClass {
        CEF_VIEW_CLASS.get_or_init(|| {
            let mut b = ClassBuilder::new(c"MiniCefView", class!(NSView)).expect("MiniCefView class");
            unsafe {
                b.add_method(sel!(acceptsFirstResponder), accepts_first_responder as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(sel!(becomeFirstResponder), become_first_responder as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(sel!(resignFirstResponder), resign_first_responder as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(sel!(performKeyEquivalent:), perform_key_equivalent as unsafe extern "C-unwind" fn(_, _, _) -> _);
                b.add_method(sel!(scrollWheel:), on_scroll_wheel as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(mouseDown:), on_mouse_down as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(mouseUp:), on_mouse_up as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(mouseDragged:), on_mouse_dragged as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(rightMouseDown:), on_right_mouse_down as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(rightMouseUp:), on_right_mouse_up as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(rightMouseDragged:), on_right_mouse_dragged as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(mouseMoved:), on_mouse_moved as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(mouseExited:), on_mouse_exited as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(keyDown:), on_key_down as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(keyUp:), on_key_up as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefBack:), act_back as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefForward:), act_forward as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefReload:), act_reload as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefCut:), act_cut as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefCopy:), act_copy as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefPaste:), act_paste as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefSelectAll:), act_select_all as unsafe extern "C-unwind" fn(_, _, _));
            }
            b.register()
        })
    }

    struct MountedSurface {
        view: Retained<NSView>,
        page_key: u64,
        window: String,
        bounds: (f64, f64, f64, f64),
        visible: bool,
        scale: f64,
        input_tx: Sender<CefTxMsg>,
    }

    /// Main-thread manager of mounted `MiniCefView`s and their `CALayer` GPU contents.
    #[derive(Default)]
    pub struct CefViews {
        by_id: HashMap<String, MountedSurface>,
    }

    impl CefViews {
        fn sync_visible_rect(id: &str, s: &MountedSurface) {
            let mut map = visible_rects_map().lock().unwrap_or_else(|e| e.into_inner());
            if s.visible {
                map.insert(id.to_owned(), (s.window.clone(), s.bounds));
            } else {
                map.remove(id);
            }
        }

        fn apply_bounds(s: &MountedSurface, bounds: (f64, f64, f64, f64), radius: f64) {
            let Some(parent) = (unsafe { s.view.superview() }) else { return };
            let (x, y, bw, bh) = appkit_rect(bounds, parent.bounds().size.height, parent.isFlipped());
            objc2_quartz_core::CATransaction::begin();
            objc2_quartz_core::CATransaction::setDisableActions(true);
            s.view.setFrame(NSRect::new(NSPoint::new(x, y), NSSize::new(bw, bh)));
            if radius > 0.0 {
                unsafe {
                    let layer: Option<Retained<AnyObject>> = msg_send![&*s.view, layer];
                    if let Some(layer) = layer {
                        let _: () = msg_send![&*layer, setCornerRadius: radius];
                    }
                }
            }
            objc2_quartz_core::CATransaction::commit();
        }

        /// Direct IPC fast-path for `ShellIpc::WebviewBounds`: moves/resizes `MiniCefView` and tells `MiniCefHelper`
        /// directly over the Unix socket with zero HTTP round-trip.
        pub fn set_bounds_from_ipc(&mut self, id: &str, bounds: (f64, f64, f64, f64), radius: f64) {
            let Some(s) = self.by_id.get_mut(id) else { return };
            s.bounds = bounds;
            Self::apply_bounds(s, bounds, radius);
            Self::sync_visible_rect(id, s);
            let w = bounds.2.round().max(1.0) as i32;
            let h = bounds.3.round().max(1.0) as i32;
            let line = format!(r#"{{"op":"resize","id":"{id}","w":{w},"h":{h},"scale":{}}}"#, s.scale) + "\n";
            let _ = s.input_tx.send(CefTxMsg::Json(line));
        }

        pub fn handle_cmd(&mut self, cmd: CefUiCmd, win: Option<std::rc::Rc<Window>>) {
            match cmd {
                CefUiCmd::Create { id, page_key, window, bounds, visible, scale, input_tx } => {
                    let Some(w) = win.as_deref() else { return };
                    let Some(ns_win) = ns_window_of(w) else { return };
                    let Some(parent) = ns_win.contentView() else { return };
                    let (x, y, bw, bh) = appkit_rect(bounds, parent.bounds().size.height, parent.isFlipped());
                    let cls = cef_view_class();
                    let view: Retained<NSView> = unsafe {
                        let alloc: *mut AnyObject = msg_send![cls, alloc];
                        let init: *mut NSView = msg_send![alloc, initWithFrame: NSRect::new(NSPoint::new(x, y), NSSize::new(bw, bh))];
                        Retained::from_raw(init).expect("MiniCefView init")
                    };
                    view.setIdentifier(Some(ns_string!(crate::lift::PAGE_ID)));
                    unsafe {
                        view.setWantsLayer(true);
                        let layer: Option<Retained<AnyObject>> = msg_send![&*view, layer];
                        if let Some(layer) = layer {
                            let _: () = msg_send![&*layer, setOpaque: true];
                            let _: () = msg_send![&*layer, setMasksToBounds: true];
                            let _: () = msg_send![&*layer, setContentsScale: scale];
                            let _: () = msg_send![&*layer, setDrawsAsynchronously: true];
                            let _: () = msg_send![&*layer, setNeedsDisplayOnBoundsChange: false];
                            let _: () = msg_send![&*layer, setEdgeAntialiasingMask: 0u32];
                        }
                        let ta_opts: usize = 0x01 | 0x02 | 0x20 | 0x200;
                        let ta_alloc: *mut AnyObject = msg_send![class!(NSTrackingArea), alloc];
                        let ta: *mut AnyObject = msg_send![
                            ta_alloc,
                            initWithRect: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(0.0, 0.0)),
                            options: ta_opts,
                            owner: &*view,
                            userInfo: std::ptr::null::<AnyObject>()
                        ];
                        if !ta.is_null() {
                            let _: () = msg_send![&*view, addTrackingArea: ta];
                            let _: () = msg_send![ta, release];
                        }
                    }
                    view.setHidden(!visible);
                    parent.addSubview(&view);
                    crate::lift::restack_parent(&parent);
                    let view_ptr = (&*view as *const NSView) as usize;
                    targets().lock().unwrap().insert(view_ptr, ViewTarget { page_key, tx: input_tx.clone(), rem_x: 0.0, rem_y: 0.0 });
                    active_views().lock().unwrap_or_else(|e| e.into_inner()).insert(page_key, view_ptr);
                    let surf = MountedSurface { view, page_key, window, bounds, visible, scale, input_tx };
                    Self::sync_visible_rect(&id, &surf);
                    self.by_id.insert(id, surf);
                }
                CefUiCmd::SetBounds { id, bounds, radius } => {
                    let Some(s) = self.by_id.get_mut(&id) else { return };
                    s.bounds = bounds;
                    Self::apply_bounds(s, bounds, radius);
                    Self::sync_visible_rect(&id, s);
                }
                CefUiCmd::SetVisible { id, visible } => {
                    if let Some(s) = self.by_id.get_mut(&id) {
                        s.visible = visible;
                        s.view.setHidden(!visible);
                        Self::sync_visible_rect(&id, s);
                    }
                }
                CefUiCmd::Close { id } => {
                    if let Some(s) = self.by_id.remove(&id) {
                        visible_rects_map().lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                        active_views().lock().unwrap_or_else(|e| e.into_inner()).remove(&s.page_key);
                        seen_first_frame().lock().unwrap_or_else(|e| e.into_inner()).remove(&s.page_key);
                        targets().lock().unwrap().remove(&((&*s.view as *const NSView) as usize));
                        if let Some((ptr, _)) = latest_frames().lock().unwrap_or_else(|e| e.into_inner()).remove(&s.page_key) {
                            unsafe { CFRelease(ptr as *const c_void) };
                        }
                        s.view.removeFromSuperview();
                    }
                }
            }
        }

        pub fn present_frame(&mut self, _wake: CefGpuFrame) {
            drain_frames_on_main_queue(std::ptr::null_mut());
        }
    }

    fn appkit_rect(b: (f64, f64, f64, f64), parent_h: f64, flipped: bool) -> (f64, f64, f64, f64) {
        let y = if flipped { b.1 } else { (parent_h - b.1 - b.3).max(0.0) };
        (b.0, y, b.2.max(1.0), b.3.max(1.0))
    }

    fn ns_window_of(w: &Window) -> Option<&NSWindow> {
        use tao::platform::macos::WindowExtMacOS;
        let ptr = w.ns_window() as *const NSWindow;
        unsafe { ptr.as_ref() }
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) mod mac_impl {
    use super::{CefGpuFrame, CefUiCmd};
    use tao::window::Window;

    #[derive(Default)]
    pub struct CefViews;

    impl CefViews {
        pub fn set_bounds_from_ipc(&mut self, _id: &str, _bounds: (f64, f64, f64, f64), _radius: f64) {}
        pub fn handle_cmd(&mut self, _cmd: CefUiCmd, _win: Option<std::rc::Rc<Window>>) {}
        pub fn present_frame(&mut self, _frame: CefGpuFrame) {}
    }
}
