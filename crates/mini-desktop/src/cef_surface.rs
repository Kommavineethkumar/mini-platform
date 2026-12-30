//! Zero-copy 120Hz CEF GPU surface presenter for `mini-desktop`.
//!
//! On macOS:
//! * Registers an ephemeral Mach service (`com.mini.cef.<pid>.<nonce>`) and receives `IOSurface` Mach send rights
//!   from `MiniCefHelper.app` at adaptive 1–120 FPS via `mach_msg`.
//! * Looks up the owned GPU `IOSurfaceRef` with `IOSurfaceLookupFromMachPort`
//!   and assigns it directly to a native `CALayer.contents` inside an actionless `CATransaction` using a stack-allocated
//!   drain buffer — zero JPEG, zero base64, zero CPU pixel copy, zero per-frame heap allocation, locked 120Hz ProMotion.
//! * Anchors the page at its trailing edge inside a transparent `MiniCefView` over the shell
//!   webview, forwarding native 120Hz trackpad/mouse/keyboard/backspace/shortcut `NSEvent`s via lock-free main-thread
//!   lookup and 32-byte zero-allocation binary packets directly to `MiniCefHelper`'s Unix socket.

use mini_contract::{MiniError, MiniResult};
use mini_host::engines::cef::{CefSurfacePresenter, CefTxMsg};
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use tao::event_loop::EventLoopProxy;

use crate::app::UserEvent;
use crate::geometry::PageCorners;

pub(crate) const EVENTFLAG_SHIFT_DOWN: u32 = 1 << 1;
pub(crate) const EVENTFLAG_CONTROL_DOWN: u32 = 1 << 2;
pub(crate) const EVENTFLAG_ALT_DOWN: u32 = 1 << 3;
pub(crate) const EVENTFLAG_LEFT_MOUSE_BUTTON: u32 = 1 << 4;
pub(crate) const EVENTFLAG_RIGHT_MOUSE_BUTTON: u32 = 1 << 6;
pub(crate) const EVENTFLAG_COMMAND_DOWN: u32 = 1 << 7;
pub(crate) const EVENTFLAG_IS_REPEAT: u32 = 1 << 13;

/// Convert AppKit `NSEventModifierFlags` (+ `is_repeat`) to CEF `cef_event_flags_t` bitmask (branchless-friendly).
#[inline(always)]
pub(crate) const fn cef_modifiers(flags: usize, is_repeat: bool) -> u32 {
    let mut m = 0u32;
    if (flags & (1 << 17)) != 0 { m |= EVENTFLAG_SHIFT_DOWN; }
    if (flags & (1 << 18)) != 0 { m |= EVENTFLAG_CONTROL_DOWN; }
    if (flags & (1 << 19)) != 0 { m |= EVENTFLAG_ALT_DOWN; }
    if (flags & (1 << 20)) != 0 { m |= EVENTFLAG_COMMAND_DOWN; }
    if is_repeat { m |= EVENTFLAG_IS_REPEAT; }
    m
}

/// Map macOS hardware `keyCode` (+ UTF-16 character fallback) to Windows Virtual Key Code expected by Blink/CEF.
/// Constant-time lookup for Backspace (`0x33 -> 0x08`), Forward Delete (`0x75 -> 0x2E`), Enter, Tab, Arrows, F-keys, ASCII.
#[inline(always)]
pub(crate) const fn macos_vk(kc: u16, ch: u16) -> i32 {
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
            if ch >= b'a' as u16 && ch <= b'z' as u16 {
                (ch - 32) as i32
            } else if (ch >= b'A' as u16 && ch <= b'Z' as u16) || (ch >= b'0' as u16 && ch <= b'9' as u16) {
                ch as i32
            } else {
                0
            }
        }
    }
}

/// The characters a key event carries to the engine, never both zero for an ordinary key.
///
/// Chromium's macOS code rebuilds an `NSEvent` from each key event, and reads "no character and no unmodified character"
/// as a *modifier* event (`flagsChanged:`). For a key that is not a modifier it then decides the key went **down**. So a
/// key-up sent without its characters reached the page as a second keydown and no keyup at all: Backspace deleted two
/// characters, the arrows moved twice, Escape and Enter ran twice (closing what they had just opened), and a page that
/// waits for the key to come up never heard it. Every key event therefore names its characters; when AppKit gives none
/// (a key equivalent, an odd keyboard), the ones AppKit itself uses for that key stand in.
#[inline(always)]
pub(crate) const fn key_chars(kc: u16, ch: u16, uch: u16) -> (u16, u16) {
    if ch != 0 || uch != 0 {
        return (ch, uch);
    }
    let c = match kc {
        0x24 | 0x4C => 0x0D, // Return / Numpad Enter
        0x30 => 0x09,        // Tab
        0x33 => 0x7F,        // Backspace: NSDeleteCharacter
        0x35 => 0x1B,        // Escape
        0x75 => 0xF728,      // Forward Delete: NSDeleteFunctionKey
        0x7E => 0xF700,      // Up
        0x7D => 0xF701,      // Down
        0x7B => 0xF702,      // Left
        0x7C => 0xF703,      // Right
        0x73 => 0xF729,      // Home
        0x77 => 0xF72B,      // End
        0x74 => 0xF72C,      // Page Up
        0x79 => 0xF72D,      // Page Down
        0x7A => 0xF704, 0x78 => 0xF705, 0x63 => 0xF706, 0x76 => 0xF707, // F1-F4
        0x60 => 0xF708, 0x61 => 0xF709, 0x62 => 0xF70A, 0x64 => 0xF70B, // F5-F8
        0x65 => 0xF70C, 0x6D => 0xF70D, 0x67 => 0xF70E, 0x6F => 0xF70F, // F9-F12
        _ => {
            let vk = macos_vk(kc, 0);
            if vk >= 0x41 && vk <= 0x5A {
                (vk + 32) as u16 // a letter, as typed without Shift
            } else if vk >= 0x20 && vk <= 0x39 {
                vk as u16 // space and digits
            } else {
                // Any key the tables do not know still has to read as a key, not as a modifier.
                0xF8FF
            }
        }
    };
    (c, c)
}

/// The virtual key of a modifier key (`flagsChanged:`), by its macOS key code. Caps Lock is left out: it is a state,
/// not a key held down, and the engine is not told that state.
#[inline(always)]
pub(crate) const fn modifier_vk(kc: u16) -> Option<i32> {
    match kc {
        0x38 | 0x3C => Some(0x10), // Shift
        0x3B | 0x3E => Some(0x11), // Control
        0x3A | 0x3D => Some(0x12), // Option
        0x37 => Some(0x5B),        // Command (left)
        0x36 => Some(0x5C),        // Command (right)
        _ => None,
    }
}

/// What the system's text input (an input method, a dead key, the emoji picker) asked of the view while it looked at
/// one key press, in the order it asked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ImeEvent {
    /// `setMarkedText:`: the text being composed, shown in place but not yet final, with the selection inside it
    /// (UTF-16 offsets). Empty text means the composition was dropped.
    Marked { text: String, sel_start: u32, sel_end: u32 },
    /// `unmarkText`: keep what was composed as it is.
    Unmark,
    /// `insertText:`: final text. `replace` is how many characters before the caret it takes the place of (the accent
    /// menu shown by holding a letter replaces the letter already typed).
    Insert { text: String, replace: u32 },
    /// `doCommandBySelector:`: the key is not text (Return, Tab, an arrow, Backspace, Escape): the page gets the key.
    Command,
}

/// One message to the engine about composed text (the helper's `ime` op).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ImeSend {
    Compose { text: String, sel_start: u32, sel_end: u32 },
    Commit(String),
    Cancel,
    Finish,
    /// Delete this many characters before the caret, as Backspace would.
    Backspaces(u32),
}

/// What the page is told about the key itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum KeyAs {
    /// Nothing: the input method took the key (the page gets composed text, or the key moved through candidates).
    Nothing,
    /// The key, with no text: the input system swallowed its text (a letter repeating under the accent menu).
    Key,
    /// The key, with the characters the event carries (Return and Tab type; arrows and Escape do not).
    KeyAndChars,
    /// The key, then this text as characters: ordinary typing.
    Typed(String),
}

/// What to send for one key press once the text input system has looked at it: composed text first, then the key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct KeyPlan {
    pub sends: Vec<ImeSend>,
    pub key: KeyAs,
    /// Whether a composition is under way afterwards.
    pub composing: bool,
}

/// Decide what to send for one key press. `was_composing`: a composition was already under way when the key came.
pub(crate) fn plan_key(was_composing: bool, events: Vec<ImeEvent>) -> KeyPlan {
    if !was_composing {
        let key = match events.as_slice() {
            [] => Some(KeyAs::Key),
            [ImeEvent::Insert { text, replace: 0 }] => Some(KeyAs::Typed(text.clone())),
            all if all.iter().all(|e| *e == ImeEvent::Command) => Some(KeyAs::KeyAndChars),
            _ => None,
        };
        if let Some(key) = key {
            return KeyPlan { sends: Vec::new(), key, composing: false };
        }
    }
    let mut composing = was_composing;
    let mut command = false;
    let mut sends = Vec::with_capacity(events.len() + 1);
    for ev in events {
        match ev {
            ImeEvent::Marked { text, sel_start, sel_end } => {
                if text.is_empty() {
                    if composing {
                        sends.push(ImeSend::Cancel);
                    }
                    composing = false;
                } else {
                    sends.push(ImeSend::Compose { text, sel_start, sel_end });
                    composing = true;
                }
            }
            ImeEvent::Unmark => {
                if composing {
                    sends.push(ImeSend::Finish);
                }
                composing = false;
            }
            ImeEvent::Insert { text, replace } => {
                // Final text takes the place of the composition; with none, of the characters it names.
                if !composing && replace > 0 {
                    sends.push(ImeSend::Backspaces(replace));
                }
                sends.push(ImeSend::Commit(text));
                composing = false;
            }
            ImeEvent::Command => command = true,
        }
    }
    // A key the input method handed back once its composition was over (an arrow after a dead key) still reaches the
    // page; one it used itself does not.
    let key = if command && !composing { KeyAs::KeyAndChars } else { KeyAs::Nothing };
    KeyPlan { sends, key, composing }
}

/// The helper command for one [`ImeSend`] on page `id` (one JSON line); `None` for [`ImeSend::Backspaces`], which is
/// sent as keys.
pub(crate) fn ime_json(id: &str, send: &ImeSend) -> Option<String> {
    let v = match send {
        ImeSend::Compose { text, sel_start, sel_end } => {
            serde_json::json!({ "op": "ime", "id": id, "kind": "compose", "text": text, "selStart": sel_start, "selEnd": sel_end })
        }
        ImeSend::Commit(text) => serde_json::json!({ "op": "ime", "id": id, "kind": "commit", "text": text }),
        ImeSend::Cancel => serde_json::json!({ "op": "ime", "id": id, "kind": "cancel" }),
        ImeSend::Finish => serde_json::json!({ "op": "ime", "id": id, "kind": "finish" }),
        ImeSend::Backspaces(_) => return None,
    };
    let mut s = v.to_string();
    s.push('\n');
    Some(s)
}

/// What a focused CEF view does with a `Cmd+<char>` chord (see [`classify_cmd_shortcut`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CmdChord {
    /// Copy, paste, cut, select all, undo and redo. The page gets the keydown first, so a web editor with its own
    /// clipboard, selection or undo stack can take it; the helper's keyboard handler runs the native edit only when
    /// the page leaves the key alone.
    PageFirst,
    /// Back, forward, reload and hard reload: browser-level keys, sent as `CEF_BIN_NAV` with this sub.
    Nav(u8),
}

/// Classify a `Cmd+<char>` key equivalent when a CEF view has focus (zero allocations).
/// Returns `None` to let AppKit/Mini shell handle browser-level shortcuts (`Cmd+T`, `Cmd+W`, `Cmd+L`, `Cmd+F`, `Cmd+K`,
/// `Cmd+Option+I`, etc.).
#[inline(always)]
pub(crate) const fn classify_cmd_shortcut(ch_lower: u16, shift: bool, alt: bool, keycode: u16) -> Option<CmdChord> {
    if alt {
        return None;
    }
    match ch_lower {
        0x63 | 0x76 | 0x78 | 0x61 if !shift => Some(CmdChord::PageFirst), // Cmd+C, Cmd+V, Cmd+X, Cmd+A
        0x7A => Some(CmdChord::PageFirst),                                // Cmd+Z, Cmd+Shift+Z
        0x72 if !shift => Some(CmdChord::Nav(3)),                         // Cmd+R -> Reload
        0x72 if shift => Some(CmdChord::Nav(4)),                          // Cmd+Shift+R -> Hard Reload
        0x5B if !shift => Some(CmdChord::Nav(1)),                         // Cmd+[ -> Back
        0x5D if !shift => Some(CmdChord::Nav(2)),                         // Cmd+] -> Forward
        _ if keycode == 0x33 => None,                                     // Cmd+Backspace handled in keyDown with full modifiers
        _ => None,
    }
}

/// The packets that hand a page-first chord to the page: a raw keydown carrying the Command flag, then its keyup,
/// because AppKit sends no `keyUp:` for a Command key equivalent. There is no edit op: the helper runs the native edit
/// from `on_key_event`, which CEF calls only for a keydown the page did not handle.
#[inline(always)]
pub(crate) const fn page_first_chord_packets(page_key: u64, keycode: u16, ch: u16, modifiers: u32) -> [[u8; 32]; 2] {
    use mini_host::engines::cef::{encode_bin_cmd, CEF_BIN_KEY};
    let vk = macos_vk(keycode, ch);
    // The keyup names the same characters: without them the engine reads it as a second keydown (see `key_chars`),
    // and the chord would run twice (two pastes, two undos).
    let (ch, uch) = key_chars(keycode, ch, ch);
    [
        encode_bin_cmd(CEF_BIN_KEY, 0, 0, page_key, vk, keycode as i32, ch as i32, uch as i32, modifiers),
        encode_bin_cmd(CEF_BIN_KEY, 1, 0, page_key, vk, keycode as i32, ch as i32, uch as i32, modifiers & !EVENTFLAG_IS_REPEAT),
    ]
}

/// Main-thread commands for CEF native surfaces.
pub(crate) enum CefUiCmd {
    #[cfg(target_os = "macos")]
    ShellPainted { id: String, ticket: u64 },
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
        corners: PageCorners,
    },
    SetVisible {
        id: String,
        visible: bool,
    },
    Close {
        id: String,
    },
    /// The tab went to sleep: unmount its view but keep its last painted frame for the wake.
    Sleep {
        id: String,
    },
    /// Drop the frame kept for a sleeping tab (it is going to another address).
    ForgetSleeping {
        id: String,
    },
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
            .send_event(UserEvent::CefCmd(CefUiCmd::SetBounds { id: id.to_owned(), bounds, corners: PageCorners::bottom(radius) }));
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

    fn sleep_surface(&self, id: &str) {
        let _ = self
            .proxy
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send_event(UserEvent::CefCmd(CefUiCmd::Sleep { id: id.to_owned() }));
    }

    fn forget_sleeping_frame(&self, id: &str) {
        let _ = self
            .proxy
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send_event(UserEvent::CefCmd(CefUiCmd::ForgetSleeping { id: id.to_owned() }));
    }
}

/// Visible CEF surface rects (in window logical points) for `win`, used by `native/overlays.rs::lift_geometry`
/// so Command Palette, menus, and popovers float over live 120Hz CEF pages without blanking them.
#[cfg(target_os = "macos")]
pub(crate) fn visible_window_rects(win: &str) -> Vec<(f64, f64, f64, f64)> {
    mac_impl::visible_window_rects(win)
}

/// The window a mounted CEF page is in (`main`, a pop-out's id), or `None` when it has no view.
pub(crate) fn window_of(id: &str) -> Option<String> {
    #[cfg(target_os = "macos")]
    return mac_impl::window_of(id);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = id;
        None
    }
}

/// The ids of `win`'s visible CEF pages.
#[cfg(target_os = "macos")]
pub(crate) fn visible_page_ids(win: &str) -> Vec<String> {
    mac_impl::visible_page_ids(win)
}

/// Where visible CEF page `id` is, in its window's logical points.
#[cfg(target_os = "macos")]
pub(crate) fn visible_window_rect(id: &str) -> Option<(f64, f64, f64, f64)> {
    mac_impl::visible_window_rect(id)
}

/// Take a picture of CEF page `id` as it is on screen (base64 JPEG, see `macos::snapshot_surface`), for the shell to
/// show in the page's place under an overlay. `done` runs later on the main thread. `false` when `id` is not a
/// mounted CEF page (`done` is dropped).
#[cfg(target_os = "macos")]
pub(crate) fn snapshot(id: &str, done: Box<dyn FnOnce(Result<String, String>) + 'static>) -> bool {
    mac_impl::snapshot(id, done)
}

/// Hide or restore `win`'s CEF pages while an overlay that could not be lifted shows over hidden pages
/// (`native/overlays.rs`, `Effect::Hide` / `Effect::Show`). Without this the CEF surfaces stay above the shell.
#[cfg(target_os = "macos")]
pub(crate) fn hide_for_overlay(win: &str, hidden: bool) {
    mac_impl::hide_for_overlay(win, hidden);
}

// ============================================================================
// macOS implementation: Mach IOSurface receiver + CALayer + MiniCefView NSView
// ============================================================================

#[cfg(any(target_os = "macos", test))]
mod crop;
#[cfg(any(target_os = "macos", test))]
mod sleeping;

#[cfg(target_os = "macos")]
pub(crate) mod mac_impl {
    use super::{
        PageCorners,
        cef_modifiers, classify_cmd_shortcut, ime_json, key_chars, macos_vk, modifier_vk, page_first_chord_packets, plan_key,
        CefTxMsg, CefUiCmd, CmdChord, ImeEvent, ImeSend, KeyAs, EVENTFLAG_LEFT_MOUSE_BUTTON, EVENTFLAG_RIGHT_MOUSE_BUTTON,
    };
    use mini_host::engines::cef::{
        encode_bin_cmd, CEF_BIN_EDIT, CEF_BIN_FOCUS, CEF_BIN_INSPECT, CEF_BIN_KEY, CEF_BIN_MOUSE, CEF_BIN_NAV,
        CEF_BIN_RESIZE, CEF_BIN_WHEEL,
    };
    use crate::app::UserEvent;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, ClassBuilder, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_app_kit::{NSEvent, NSUserInterfaceItemIdentification, NSView, NSWindow};
    use objc2_foundation::{ns_string, NSPoint, NSRange, NSRect, NSSize};
    use std::cell::RefCell;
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
        content_rect: [i32; 4],
        _trailer: [u8; 64],
    }

    const FRAME_SIZE: usize = std::mem::offset_of!(MiniCefFrameRcvMsg, _trailer);
    const _: () = assert!(FRAME_SIZE == 80);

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

    struct PendingFrame {
        ptr: usize,
        scale: f64,
        crop: [f64; 4],
        width: f64,
    }

    // One lookup retain follows the frame through coalescing, staging and
    // presentation. CALayer takes its own reference when contents is set.
    impl Drop for PendingFrame {
        fn drop(&mut self) {
            unsafe { CFRelease(self.ptr as *const c_void) };
        }
    }

    struct ActiveView {
        preparing: Option<super::crop::Preparation<PendingFrame>>,
        layer: Retained<AnyObject>,
        width: f64,
        presentation: super::crop::Presentation,
        /// The frame on the layer (the layer retains the same surface), kept so it can outlive the view when the tab
        /// goes to sleep.
        last: Option<PendingFrame>,
    }

    impl ActiveView {
        fn present(&mut self, frame: PendingFrame) {
            let layer = &*self.layer;
            let Some([x, y, w, h]) = self.presentation.frame(frame.crop, frame.width, self.width, std::time::Instant::now()) else { return };
            let rect = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
            unsafe {
                let _: () = msg_send![layer, setContentsRect: rect];
                let _: () = msg_send![layer, setContents: frame.ptr as *mut c_void];
                let _: () = msg_send![layer, setContentsScale: frame.scale];
            }
            if !FIRST_FRAME_LOGGED.load(Ordering::Relaxed) && !FIRST_FRAME_LOGGED.swap(true, Ordering::Relaxed) {
                tracing::info!(scale = frame.scale, "CEF first 120Hz IOSurface frame presented to CALayer");
            }
            self.last = Some(frame);
        }
    }

    /// Latest unpresented GPU `IOSurfaceRef` per `page_key` — coalesces bursts so stale frames are immediately
    /// released and at most one main-queue drain is scheduled at any instant.
    static LATEST_FRAMES: OnceLock<Mutex<HashMap<u64, PendingFrame>>> = OnceLock::new();
    // AppKit layers never leave the main thread. Keep their ownership here
    // so a queued Mach frame can never dereference a removed view.
    thread_local! {
        static ACTIVE_VIEWS: RefCell<HashMap<u64, ActiveView>> = RefCell::new(HashMap::new());
        /// Every mounted surface view by pane id (`id -> (window, view)`), so the overlay code can hide a window's
        /// CEF pages without reaching into the event loop's `CefViews`.
        static MOUNTED_VIEWS: RefCell<HashMap<String, (String, Retained<NSView>)>> = RefCell::new(HashMap::new());
        /// Windows whose pages are swapped out for an overlay that could not be lifted (CONTRACT.md § 5).
        /// Last painted frames of sleeping tabs by pane id, shown again while the woken page loads.
        static SLEEPING_FRAMES: RefCell<super::sleeping::SleepingFrames<PendingFrame>> = RefCell::new(Default::default());
        static OVERLAY_HIDDEN: RefCell<HashSet<String>> = RefCell::new(HashSet::new());
    }

    fn hidden_for_overlay(win: &str) -> bool {
        OVERLAY_HIDDEN.with_borrow(|h| h.contains(win))
    }

    /// Hide (or restore) every CEF page of `win` while the shell shows an overlay over hidden pages. A restored page
    /// shows again only if it is still visible in its own right.
    pub fn hide_for_overlay(win: &str, hidden: bool) {
        let changed = OVERLAY_HIDDEN.with_borrow_mut(|h| if hidden { h.insert(win.to_owned()) } else { h.remove(win) });
        if !changed {
            return;
        }
        let visible = visible_rects_map().lock().unwrap_or_else(|e| e.into_inner()).clone();
        MOUNTED_VIEWS.with_borrow(|views| {
            for (id, (w, view)) in views.iter().filter(|(_, (w, _))| w == win) {
                view.setHidden(hidden || !visible.get(id).is_some_and(|(vw, _)| vw == w));
            }
        });
    }
    /// Visible window-coordinate rects per CEF page id (`id -> (window, rect)`) for `lift.rs` transparent holes.
    type VisibleRects = HashMap<String, (String, (f64, f64, f64, f64))>;
    static VISIBLE_RECTS: OnceLock<Mutex<VisibleRects>> = OnceLock::new();
    static WAKE_PENDING: AtomicBool = AtomicBool::new(false);
    static FIRST_FRAME_LOGGED: AtomicBool = AtomicBool::new(false);

    fn latest_frames() -> &'static Mutex<HashMap<u64, PendingFrame>> {
        LATEST_FRAMES.get_or_init(|| Mutex::new(HashMap::new()))
    }
    fn visible_rects_map() -> &'static Mutex<VisibleRects> {
        VISIBLE_RECTS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    pub fn window_of(id: &str) -> Option<String> {
        MOUNTED_VIEWS.with_borrow(|views| views.get(id).map(|(win, _)| win.clone()))
    }

    pub fn visible_page_ids(win: &str) -> Vec<String> {
        let map = visible_rects_map().lock().unwrap_or_else(|e| e.into_inner());
        map.iter().filter(|(_, (w, _))| w == win).map(|(id, _)| id.clone()).collect()
    }

    pub fn visible_window_rect(id: &str) -> Option<(f64, f64, f64, f64)> {
        visible_rects_map().lock().unwrap_or_else(|e| e.into_inner()).get(id).map(|(_, r)| *r)
    }

    /// The page's picture is the frame on its layer: the same pixels the person is looking at, with the part of the
    /// surface the layer shows (`contentsRect`).
    pub fn snapshot(id: &str, done: Box<dyn FnOnce(Result<String, String>) + 'static>) -> bool {
        let Some(view) = MOUNTED_VIEWS.with_borrow(|views| views.get(id).map(|(_, view)| (&**view as *const NSView) as usize)) else {
            return false;
        };
        let Some(page_key) = LOCAL_TARGETS.with_borrow(|m| m.get(&view).map(|t| t.page_key)) else { return false };
        let frame = ACTIVE_VIEWS.with_borrow(|views| {
            let active = views.get(&page_key)?;
            let last = active.last.as_ref()?;
            let shown: NSRect = unsafe { msg_send![&*active.layer, contentsRect] };
            Some((last.ptr, last.scale, [shown.origin.x, shown.origin.y, shown.size.width, shown.size.height]))
        });
        match frame {
            // The layer keeps the surface alive for the length of this call (main thread, like every change to it).
            Some((surface, scale, shown)) => crate::macos::snapshot_surface(surface as *mut c_void, shown, scale, done),
            None => done(Err("the page has not painted yet".into())),
        }
        true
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

    /// Zero-allocation main-queue `IOSurface` -> `CALayer.contents` swap: uses a stack array for up to 16
    /// simultaneous surfaces and bypasses `tao` `UserEvent`/`MainEventsCleared` completely (~1 µs per swap).
    extern "C" fn drain_frames_on_main_queue(_ctx: *mut c_void) {
        WAKE_PENDING.store(false, Ordering::Release);
        let mut stack_buf: [Option<(u64, PendingFrame)>; 16] = [const { None }; 16];
        let mut count = 0usize;
        let mut overflow: Option<Vec<(u64, PendingFrame)>> = None;
        {
            let mut map = latest_frames().lock().unwrap_or_else(|e| e.into_inner());
            if map.is_empty() {
                return;
            }
            for item in map.drain() {
                if count < stack_buf.len() {
                    stack_buf[count] = Some(item);
                    count += 1;
                } else {
                    overflow.get_or_insert_with(Vec::new).push(item);
                }
            }
        }
        objc2_quartz_core::CATransaction::begin();
        objc2_quartz_core::CATransaction::setDisableActions(true);
        ACTIVE_VIEWS.with_borrow_mut(|views| {
            let mut present = |(page_key, frame): (u64, PendingFrame)| {
                let Some(active) = views.get_mut(&page_key) else { return };
                if let Some(pending) = &mut active.preparing {
                    if !pending.expired(std::time::Instant::now()) {
                        let (width, crop) = (frame.width, frame.crop);
                        pending.receive(frame, width, crop);
                        return;
                    }
                    active.preparing = None;
                }
                active.present(frame);
            };
            for item in stack_buf.into_iter().take(count).flatten() {
                present(item);
            }
            if let Some(extra) = overflow {
                for item in extra {
                    present(item);
                }
            }
        });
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
                let crop = if msg.header.msgh_id == 0x4D434632 && msg.header.msgh_size as usize == FRAME_SIZE {
                    super::crop::normalized(msg.width, msg.height, msg.content_rect)
                } else {
                    None
                };
                // Keep the last complete frame if the capture has no valid page pixels.
                let Some(crop) = crop else {
                    if surf_port != 0 {
                        unsafe { mach_port_deallocate(mach_task_self_, surf_port) };
                    }
                    continue;
                };
                let surface_ptr = if surf_port != 0 {
                    let p = unsafe { IOSurfaceLookupFromMachPort(surf_port) };
                    unsafe { mach_port_deallocate(mach_task_self_, surf_port) };
                    p
                } else {
                    std::ptr::null_mut()
                };
                // Only accept the right sent with this paint. A numeric ID
                // can refer to a different surface after port release.
                if !surface_ptr.is_null() {
                    let scale = (msg.scale_x100 as f64 / 100.0).clamp(1.0, 4.0);
                    latest_frames()
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(msg.page_key, PendingFrame { ptr: surface_ptr as usize, scale, crop, width: msg.width as f64 / scale });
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

    // ---- MiniCefView NSView subclass (lock-free main-thread 120Hz zero-alloc NSEvent forwarding + DevTools) ----

    struct ViewTarget {
        /// The page's id, as the helper knows it (JSON commands name the page by it).
        id: String,
        page_key: u64,
        tx: Sender<CefTxMsg>,
        left: f64,
        hovering: bool,
        rem_x: f64,
        rem_y: f64,
        last_ctx_x: i32,
        last_ctx_y: i32,
    }

    // All AppKit NSView callbacks run strictly on the main thread: thread_local RefCell eliminates per-event mutexes!
    thread_local! {
        static LOCAL_TARGETS: RefCell<HashMap<usize, ViewTarget>> = RefCell::new(HashMap::new());
        /// Text input state per view. Kept apart from `LOCAL_TARGETS` because AppKit calls the text input methods back
        /// in the middle of `keyDown:`.
        static IME: RefCell<HashMap<usize, ImeState>> = RefCell::new(HashMap::new());
    }
    static CEF_VIEW_CLASS: OnceLock<&'static AnyClass> = OnceLock::new();

    fn page_left(view: &NSView) -> f64 {
        LOCAL_TARGETS.with_borrow(|m| m.get(&(view as *const NSView as usize)).map_or(0.0, |t| t.left))
    }

    // The transparent portion of the stationary host belongs to the sidebar
    // or another pane. AppKit passes hitTest: a point in parent coordinates.
    unsafe extern "C-unwind" fn hit_test(this: &NSView, _cmd: Sel, point: NSPoint) -> *mut NSView {
        if point.x < this.frame().origin.x + page_left(this) {
            return std::ptr::null_mut();
        }
        msg_send![super(this, class!(NSView)), hitTest: point]
    }

    #[inline(always)]
    unsafe fn local_xy(this: &NSView, event: &NSEvent) -> (i32, i32) {
        let win_pt: NSPoint = msg_send![event, locationInWindow];
        let pt: NSPoint = msg_send![this, convertPoint: win_pt, fromView: std::ptr::null::<AnyObject>()];
        let bounds: NSRect = this.bounds();
        let y = if this.isFlipped() { pt.y } else { bounds.size.height - pt.y };
        ((pt.x - page_left(this)).round() as i32, y.round() as i32)
    }

    /// Takes the same fields as `encode_bin_cmd` (the 32-byte wire packet), minus the page key it looks up.
    #[inline(always)]
    #[allow(clippy::too_many_arguments)]
    fn send_bin_for_view(this: *const NSView, op: u8, sub: u8, button: u8, x: i32, y: i32, dx: i32, dy: i32, modifiers: u32) {
        LOCAL_TARGETS.with(|cell| {
            let map = cell.borrow();
            if let Some(t) = map.get(&(this as usize)) {
                let pkt = encode_bin_cmd(op, sub, button, t.page_key, x, y, dx, dy, modifiers);
                let _ = t.tx.send(CefTxMsg::Bin(pkt));
            }
        });
    }

    /// Zero-allocation UTF-16 character read directly from an `NSString` (eliminates `String` heap alloc per keystroke).
    #[inline(always)]
    unsafe fn ns_utf16_len(s: &objc2_foundation::NSString) -> usize {
        msg_send![s, length]
    }
    #[inline(always)]
    unsafe fn ns_utf16_at(s: &objc2_foundation::NSString, idx: usize) -> u16 {
        msg_send![s, characterAtIndex: idx]
    }

    unsafe extern "C-unwind" fn accepts_first_responder(_this: &NSView, _sel: Sel) -> Bool {
        Bool::YES
    }

    unsafe extern "C-unwind" fn become_first_responder(this: &NSView, _sel: Sel) -> Bool {
        send_bin_for_view(this, CEF_BIN_FOCUS, 1, 0, 0, 0, 0, 0, 0);
        Bool::YES
    }

    unsafe extern "C-unwind" fn resign_first_responder(this: &NSView, _sel: Sel) -> Bool {
        end_composition(this);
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
        let mods = cef_modifiers(flags, false);
        LOCAL_TARGETS.with(|cell| {
            let mut map = cell.borrow_mut();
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
        });
    }

    #[inline(always)]
    unsafe fn send_mouse(this: &NSView, event: &NSEvent, sub: u8, button: u8, extra_mods: u32) {
        let (x, y) = local_xy(this, event);
        let flags: usize = msg_send![event, modifierFlags];
        let mut mods = (cef_modifiers(flags, false) | extra_mods) & 0x0FFF_FFFF;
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
        // A click ends a composition where it stands, and is where the input method's candidate list is anchored.
        end_composition(this);
        let at: NSPoint = msg_send![event, locationInWindow];
        ime_with(this, |st| st.anchor = Some((at.x, at.y)));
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
        let (cx, cy) = local_xy(this, event);
        LOCAL_TARGETS.with(|cell| {
            if let Some(t) = cell.borrow_mut().get_mut(&((this as *const NSView) as usize)) {
                t.last_ctx_x = cx;
                t.last_ctx_y = cy;
            }
        });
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
            let sep1: *mut AnyObject = msg_send![class!(NSMenuItem), separatorItem];
            let _: () = msg_send![menu, addItem: sep1];
            add(ns_string!("Cut"), sel!(miniCefCut:));
            add(ns_string!("Copy"), sel!(miniCefCopy:));
            add(ns_string!("Paste"), sel!(miniCefPaste:));
            add(ns_string!("Select All"), sel!(miniCefSelectAll:));
            let sep2: *mut AnyObject = msg_send![class!(NSMenuItem), separatorItem];
            let _: () = msg_send![menu, addItem: sep2];
            add(ns_string!("Inspect"), sel!(miniCefInspect:));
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
        let (x, y) = local_xy(this, event);
        // NSTrackingInVisibleRect covers the transparent host too. Send one
        // leave at the page edge and ignore motion over adjacent panes.
        let inside = x >= 0;
        let was_inside = LOCAL_TARGETS.with_borrow_mut(|targets| {
            targets.get_mut(&(this as *const NSView as usize))
                .is_some_and(|t| std::mem::replace(&mut t.hovering, inside))
        });
        if inside || was_inside {
            let flags: usize = msg_send![event, modifierFlags];
            send_bin_for_view(this, CEF_BIN_MOUSE, 0, u8::from(!inside), x, y, 0, 0, cef_modifiers(flags, false));
        }
    }
    unsafe extern "C-unwind" fn on_mouse_exited(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        let was_inside = LOCAL_TARGETS.with_borrow_mut(|targets| {
            targets.get_mut(&(this as *const NSView as usize))
                .is_some_and(|t| std::mem::take(&mut t.hovering))
        });
        if was_inside { send_mouse(this, event, 0, 1, 0); }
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
    unsafe extern "C-unwind" fn act_inspect(this: &NSView, _sel: Sel, _sender: *mut AnyObject) {
        LOCAL_TARGETS.with(|cell| {
            if let Some(t) = cell.borrow().get(&((this as *const NSView) as usize)) {
                let pkt = encode_bin_cmd(CEF_BIN_INSPECT, 2, 0, t.page_key, t.last_ctx_x, t.last_ctx_y, 0, 0, 0);
                let _ = t.tx.send(CefTxMsg::Bin(pkt));
            }
        });
    }

    unsafe extern "C-unwind" fn perform_key_equivalent(this: &NSView, _sel: Sel, event: *mut NSEvent) -> Bool {
        let Some(event) = event.as_ref() else { return Bool::NO };
        let flags: usize = msg_send![event, modifierFlags];
        let cmd = (flags & (1 << 20)) != 0;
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
        let shift = (flags & (1 << 17)) != 0;
        let alt = (flags & (1 << 19)) != 0;
        let nk: u16 = msg_send![event, keyCode];
        // Cmd+Backspace / Cmd+Arrows inside an editable field: forward directly with Command modifier.
        if nk == 0x33 || matches!(nk, 0x7B..=0x7E) {
            let is_rep: Bool = msg_send![event, isARepeat];
            let mods = cef_modifiers(flags, is_rep.as_bool());
            let vk = macos_vk(nk, 0);
            // With its characters, and with the keyup AppKit never sends for a Command key equivalent.
            let (ch, uch) = key_chars(nk, 0, 0);
            send_bin_for_view(this, CEF_BIN_KEY, 0, 0, vk, nk as i32, ch as i32, uch as i32, mods);
            send_bin_for_view(this, CEF_BIN_KEY, 1, 0, vk, nk as i32, ch as i32, uch as i32, mods & !super::EVENTFLAG_IS_REPEAT);
            return Bool::YES;
        }
        let chars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, charactersIgnoringModifiers];
        let ch_raw = chars
            .as_deref()
            .filter(|s| ns_utf16_len(s) > 0)
            .map(|s| ns_utf16_at(s, 0))
            .unwrap_or(0);
        let ch_lower = if (b'A' as u16..=b'Z' as u16).contains(&ch_raw) { ch_raw + 32 } else { ch_raw };
        // YES either way, so AppKit does not also run the Edit or View menu item for the same chord.
        match classify_cmd_shortcut(ch_lower, shift, alt, nk) {
            Some(CmdChord::PageFirst) => {
                let is_rep: Bool = msg_send![event, isARepeat];
                let mods = cef_modifiers(flags, is_rep.as_bool());
                LOCAL_TARGETS.with(|cell| {
                    if let Some(t) = cell.borrow().get(&((this as *const NSView) as usize)) {
                        for pkt in page_first_chord_packets(t.page_key, nk, ch_raw, mods) {
                            let _ = t.tx.send(CefTxMsg::Bin(pkt));
                        }
                    }
                });
                Bool::YES
            }
            Some(CmdChord::Nav(sub)) => {
                send_bin_for_view(this, CEF_BIN_NAV, sub, 0, 0, 0, 0, 0, 0);
                Bool::YES
            }
            None => Bool::NO,
        }
    }

    // ---- Text input: dead keys, accents, input methods, the emoji picker (NSTextInputClient) ----
    //
    // `keyDown:` hands the key to AppKit's text input system first. It calls back with composed ("marked") text, final
    // text, or a command; `plan_key` turns that into what the page is sent. The page's own text is not known here, so
    // the view answers the system's questions about it with a made-up caret position that only has to be consistent.

    #[derive(Default)]
    struct ImeState {
        /// A composition is under way in the page.
        composing: bool,
        /// UTF-16 length of the composed text.
        marked_len: usize,
        /// Inside `keyDown:`: callbacks are collected in `events` and acted on when the key has been looked at.
        handling: bool,
        events: Vec<ImeEvent>,
        /// The key whose keydown the input method took, so its keyup is not sent either.
        swallowed: Option<u16>,
        /// Where the last click landed (window coordinates): the candidate list opens there.
        anchor: Option<(f64, f64)>,
    }

    const NS_NOT_FOUND: usize = isize::MAX as usize;
    /// The made-up caret position (see above). Far from zero, so "the character before the caret" is a valid range.
    const IME_CARET: usize = 1 << 16;

    fn ime_with<R>(this: *const NSView, f: impl FnOnce(&mut ImeState) -> R) -> R {
        IME.with_borrow_mut(|m| f(m.entry(this as usize).or_default()))
    }

    fn send_ime(this: *const NSView, sends: &[ImeSend]) {
        LOCAL_TARGETS.with_borrow(|map| {
            let Some(t) = map.get(&(this as usize)) else { return };
            for send in sends {
                if let ImeSend::Backspaces(n) = send {
                    let (ch, uch) = key_chars(0x33, 0, 0);
                    let vk = macos_vk(0x33, uch);
                    for _ in 0..(*n).min(16) {
                        for sub in [0u8, 1] {
                            let pkt = encode_bin_cmd(CEF_BIN_KEY, sub, 0, t.page_key, vk, 0x33, ch as i32, uch as i32, 0);
                            let _ = t.tx.send(CefTxMsg::Bin(pkt));
                        }
                    }
                } else if let Some(line) = ime_json(&t.id, send) {
                    let _ = t.tx.send(CefTxMsg::Json(line));
                }
            }
        });
    }

    /// The text of an `NSString` or `NSAttributedString` argument.
    unsafe fn ime_text(obj: *mut AnyObject) -> String {
        let Some(obj_ref) = obj.as_ref() else { return String::new() };
        let attributed: Bool = msg_send![obj_ref, isKindOfClass: class!(NSAttributedString)];
        let s: *mut objc2_foundation::NSString = if attributed.as_bool() { msg_send![obj_ref, string] } else { obj.cast() };
        s.as_ref().map(|s| s.to_string()).unwrap_or_default()
    }

    /// One callback from the text input system. Inside `keyDown:` it is kept for `plan_key`; outside (the emoji picker,
    /// a click in the accent menu, dictation) it is acted on at once.
    fn ime_event(this: *const NSView, ev: ImeEvent) {
        let now = ime_with(this, |st| {
            match &ev {
                ImeEvent::Marked { text, .. } => st.marked_len = text.encode_utf16().count(),
                ImeEvent::Unmark | ImeEvent::Insert { .. } => st.marked_len = 0,
                ImeEvent::Command => {}
            }
            if st.handling {
                st.events.push(ev);
                None
            } else {
                let plan = plan_key(st.composing, vec![ev]);
                st.composing = plan.composing;
                Some(plan)
            }
        });
        if let Some(plan) = now {
            let mut sends = plan.sends;
            if let KeyAs::Typed(text) = plan.key {
                sends.push(ImeSend::Commit(text));
            }
            send_ime(this, &sends);
        }
    }

    /// Ends a composition where it stands (the page keeps the text) and tells the input method to forget it.
    unsafe fn end_composition(this: &NSView) {
        let was = ime_with(this, |st| {
            let was = st.composing;
            st.composing = false;
            st.marked_len = 0;
            was
        });
        if was {
            send_ime(this, &[ImeSend::Finish]);
            let ctx: *mut AnyObject = msg_send![this, inputContext];
            if !ctx.is_null() {
                let _: () = msg_send![ctx, discardMarkedText];
            }
        }
    }

    unsafe extern "C-unwind" fn ime_insert_text(this: &NSView, _sel: Sel, string: *mut AnyObject, replacement: NSRange) {
        let replace = if replacement.location == NS_NOT_FOUND { 0 } else { replacement.length.min(16) as u32 };
        ime_event(this, ImeEvent::Insert { text: ime_text(string), replace });
    }

    unsafe extern "C-unwind" fn ime_set_marked_text(this: &NSView, _sel: Sel, string: *mut AnyObject, selected: NSRange, _replacement: NSRange) {
        let text = ime_text(string);
        let len = text.encode_utf16().count();
        let start = if selected.location == NS_NOT_FOUND { len } else { selected.location.min(len) };
        let end = start.saturating_add(selected.length).min(len);
        ime_event(this, ImeEvent::Marked { text, sel_start: start as u32, sel_end: end as u32 });
    }

    unsafe extern "C-unwind" fn ime_unmark_text(this: &NSView, _sel: Sel) {
        ime_event(this, ImeEvent::Unmark);
    }

    unsafe extern "C-unwind" fn ime_do_command(this: &NSView, _sel: Sel, _command: Sel) {
        ime_event(this, ImeEvent::Command);
    }

    unsafe extern "C-unwind" fn ime_has_marked_text(this: &NSView, _sel: Sel) -> Bool {
        Bool::new(ime_with(this, |st| st.marked_len > 0))
    }

    unsafe extern "C-unwind" fn ime_marked_range(this: &NSView, _sel: Sel) -> NSRange {
        match ime_with(this, |st| st.marked_len) {
            0 => NSRange { location: NS_NOT_FOUND, length: 0 },
            len => NSRange { location: IME_CARET, length: len },
        }
    }

    unsafe extern "C-unwind" fn ime_selected_range(this: &NSView, _sel: Sel) -> NSRange {
        NSRange { location: IME_CARET + ime_with(this, |st| st.marked_len), length: 0 }
    }

    unsafe extern "C-unwind" fn ime_attributed_substring(_this: &NSView, _sel: Sel, _range: NSRange, _actual: *mut NSRange) -> *mut AnyObject {
        std::ptr::null_mut()
    }

    unsafe extern "C-unwind" fn ime_valid_attributes(_this: &NSView, _sel: Sel) -> *mut AnyObject {
        msg_send![class!(NSArray), array]
    }

    /// Where the candidate list goes (screen coordinates): just under the last click in the page, or near the page's
    /// top left corner when there was none.
    unsafe extern "C-unwind" fn ime_first_rect(this: &NSView, _sel: Sel, _range: NSRange, _actual: *mut NSRange) -> NSRect {
        let (x, y) = ime_with(this, |st| st.anchor).unwrap_or_else(|| {
            let f: NSRect = msg_send![this, convertRect: this.bounds(), toView: std::ptr::null::<AnyObject>()];
            (f.origin.x + page_left(this) + 24.0, f.origin.y + f.size.height - 48.0)
        });
        let rect = NSRect::new(NSPoint::new(x, y - 20.0), NSSize::new(1.0, 20.0));
        match this.window() {
            Some(win) => msg_send![&*win, convertRectToScreen: rect],
            None => rect,
        }
    }

    unsafe extern "C-unwind" fn ime_character_index(_this: &NSView, _sel: Sel, _point: NSPoint) -> usize {
        NS_NOT_FOUND
    }

    unsafe extern "C-unwind" fn on_key_down(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        let nk: u16 = msg_send![event, keyCode];
        let flags: usize = msg_send![event, modifierFlags];
        let is_rep: Bool = msg_send![event, isARepeat];
        let mods = cef_modifiers(flags, is_rep.as_bool());
        let chars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, characters];
        let uchars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, charactersIgnoringModifiers];
        let chars_ref = chars.as_deref();
        let c_len = chars_ref.map(|s| ns_utf16_len(s)).unwrap_or(0);
        let ch0 = chars_ref.filter(|_| c_len > 0).map(|s| ns_utf16_at(s, 0)).unwrap_or(0);
        let uch0 = uchars
            .as_deref()
            .filter(|s| ns_utf16_len(s) > 0)
            .map(|s| ns_utf16_at(s, 0))
            .unwrap_or(ch0);
        let vk = macos_vk(nk, uch0);
        let cmd_or_ctrl = (flags & ((1 << 20) | (1 << 18))) != 0;
        // The text input system looks at the key first (not at Command chords, which are never text): it may compose
        // (a dead key, an input method), type, or leave the key to the page.
        let key = if flags & (1 << 20) != 0 {
            KeyAs::KeyAndChars
        } else {
            let was_composing = ime_with(this, |st| {
                st.handling = true;
                st.events.clear();
                st.composing
            });
            let events_arr: *mut AnyObject = msg_send![class!(NSArray), arrayWithObject: event];
            let _: () = msg_send![this, interpretKeyEvents: events_arr];
            let events = ime_with(this, |st| {
                st.handling = false;
                std::mem::take(&mut st.events)
            });
            let plan = plan_key(was_composing, events);
            ime_with(this, |st| {
                st.composing = plan.composing;
                st.swallowed = (plan.key == KeyAs::Nothing).then_some(nk);
            });
            send_ime(this, &plan.sends);
            plan.key
        };
        if key == KeyAs::Nothing {
            return;
        }
        // A key with neither character would be read as a modifier (see `key_chars`).
        let (ch0, uch0) = key_chars(nk, ch0, uch0);
        // Printable characters, Enter (0x0D), Tab (0x09), and UTF-16 surrogates (emoji); skip Backspace 0x7F & PUA arrows.
        let types = |ch: u16| (ch >= 0x20 && ch != 0x7F && !(0xF700..=0xF8FF).contains(&ch)) || ch == 0x0D || ch == 0x09;

        // Single thread-local borrow sends RAWKEYDOWN + all UTF-16 CHAR units with zero locks.
        LOCAL_TARGETS.with(|cell| {
            let map = cell.borrow();
            let Some(t) = map.get(&((this as *const NSView) as usize)) else { return };
            let raw_pkt = encode_bin_cmd(CEF_BIN_KEY, 0, 0, t.page_key, vk, nk as i32, ch0 as i32, uch0 as i32, mods);
            let _ = t.tx.send(CefTxMsg::Bin(raw_pkt));
            if cmd_or_ctrl {
                return;
            }
            let send_char = |ch: u16| {
                if types(ch) {
                    let char_pkt = encode_bin_cmd(CEF_BIN_KEY, 2, 0, t.page_key, ch as i32, nk as i32, ch as i32, uch0 as i32, mods);
                    let _ = t.tx.send(CefTxMsg::Bin(char_pkt));
                }
            };
            match &key {
                KeyAs::Typed(text) => text.encode_utf16().for_each(send_char),
                KeyAs::KeyAndChars => {
                    if let Some(s) = chars_ref {
                        (0..c_len).for_each(|i| send_char(ns_utf16_at(s, i)));
                    }
                }
                KeyAs::Key | KeyAs::Nothing => {}
            }
        });
    }

    unsafe extern "C-unwind" fn on_key_up(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        let Some(event) = event.as_ref() else { return };
        let nk: u16 = msg_send![event, keyCode];
        // The input method took this key's keydown: the page never saw it go down.
        if ime_with(this, |st| st.swallowed.take_if(|k| *k == nk)).is_some() {
            return;
        }
        let flags: usize = msg_send![event, modifierFlags];
        let mods = cef_modifiers(flags, false);
        let chars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, characters];
        let uchars: Option<Retained<objc2_foundation::NSString>> = msg_send![event, charactersIgnoringModifiers];
        let first = |s: Option<&objc2_foundation::NSString>| s.filter(|s| ns_utf16_len(s) > 0).map(|s| ns_utf16_at(s, 0)).unwrap_or(0);
        let (ch, uch) = (first(chars.as_deref()), first(uchars.as_deref()));
        let vk = macos_vk(nk, uch);
        // The keyup carries its characters like the keydown did: without them the engine takes it for a second
        // keydown (see `key_chars`).
        let (ch, uch) = key_chars(nk, ch, uch);
        send_bin_for_view(this, CEF_BIN_KEY, 1, 0, vk, nk as i32, ch as i32, uch as i32, mods);
    }

    /// Shift, Control, Option or Command went down or up. The page hears it as a key of its own (a held Shift, a
    /// shortcut hint that shows while Command is down). Sent with no characters on purpose: that is how the engine
    /// tells a modifier from a key, and it reads down or up from the modifier flags. Passed on as well, so the shell
    /// and AppKit keep seeing modifier changes.
    unsafe extern "C-unwind" fn on_flags_changed(this: &NSView, _sel: Sel, event: *mut NSEvent) {
        if let Some(ev) = event.as_ref() {
            let nk: u16 = msg_send![ev, keyCode];
            let flags: usize = msg_send![ev, modifierFlags];
            if let Some(vk) = modifier_vk(nk) {
                send_bin_for_view(this, CEF_BIN_KEY, 0, 0, vk, nk as i32, 0, 0, cef_modifiers(flags, false));
            }
        }
        let next: *mut AnyObject = msg_send![this, nextResponder];
        if !next.is_null() {
            let _: () = msg_send![next, flagsChanged: event];
        }
    }

    fn cef_view_class() -> &'static AnyClass {
        CEF_VIEW_CLASS.get_or_init(|| {
            let mut b = ClassBuilder::new(c"MiniCefView", class!(NSView)).expect("MiniCefView class");
            unsafe {
                b.add_method(sel!(hitTest:), hit_test as unsafe extern "C-unwind" fn(_, _, _) -> _);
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
                b.add_method(sel!(flagsChanged:), on_flags_changed as unsafe extern "C-unwind" fn(_, _, _));
                // Text input (dead keys, accents, input methods): see `ImeState`.
                if let Some(proto) = AnyProtocol::get(c"NSTextInputClient") {
                    b.add_protocol(proto);
                }
                b.add_method(sel!(insertText:replacementRange:), ime_insert_text as unsafe extern "C-unwind" fn(_, _, _, _));
                b.add_method(
                    sel!(setMarkedText:selectedRange:replacementRange:),
                    ime_set_marked_text as unsafe extern "C-unwind" fn(_, _, _, _, _),
                );
                b.add_method(sel!(unmarkText), ime_unmark_text as unsafe extern "C-unwind" fn(_, _));
                b.add_method(sel!(doCommandBySelector:), ime_do_command as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(hasMarkedText), ime_has_marked_text as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(sel!(markedRange), ime_marked_range as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(sel!(selectedRange), ime_selected_range as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(
                    sel!(attributedSubstringForProposedRange:actualRange:),
                    ime_attributed_substring as unsafe extern "C-unwind" fn(_, _, _, _) -> _,
                );
                b.add_method(sel!(validAttributesForMarkedText), ime_valid_attributes as unsafe extern "C-unwind" fn(_, _) -> _);
                b.add_method(
                    sel!(firstRectForCharacterRange:actualRange:),
                    ime_first_rect as unsafe extern "C-unwind" fn(_, _, _, _) -> _,
                );
                b.add_method(sel!(characterIndexForPoint:), ime_character_index as unsafe extern "C-unwind" fn(_, _, _) -> _);
                b.add_method(sel!(miniCefBack:), act_back as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefForward:), act_forward as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefReload:), act_reload as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefCut:), act_cut as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefCopy:), act_copy as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefPaste:), act_paste as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefSelectAll:), act_select_all as unsafe extern "C-unwind" fn(_, _, _));
                b.add_method(sel!(miniCefInspect:), act_inspect as unsafe extern "C-unwind" fn(_, _, _));
            }
            b.register()
        })
    }

    struct MountedSurface {
        reveal: super::crop::Reveal,
        view: Retained<NSView>,
        page_key: u64,
        window: String,
        bounds: (f64, f64, f64, f64),
        last_w: i32,
        last_h: i32,
        visible: bool,
        scale: f64,
        /// The scale the engine was last told; a change alone re-sends the resize.
        sent_scale: f64,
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

        // AppKit only manages the transparent host. During a sidebar toggle
        // its frame is constant. The page layer has a right-edge anchor, so
        // changing its width cannot move the trailing edge even by one tick.
        fn host_frame(x: f64, y: f64, w: f64, h: f64) -> NSRect {
            let (origin, anchor) = super::crop::horizontal_host(x, w);
            NSRect::new(NSPoint::new(origin, y), NSSize::new(anchor, h))
        }

        unsafe fn layout_page(layer: &AnyObject, host: NSRect, width: f64) {
            let size = NSSize::new(width, host.size.height);
            let _: () = msg_send![layer, setPosition: NSPoint::new(host.size.width, 0.0)];
            let _: () = msg_send![layer, setBounds: NSRect::new(NSPoint::new(0.0, 0.0), size)];
        }

        fn apply_bounds(s: &MountedSurface, bounds: (f64, f64, f64, f64), corners: PageCorners, sliding: bool) {
            let Some(parent) = (unsafe { s.view.superview() }) else { return };
            let (x, y, bw, bh) = appkit_rect(bounds, parent.bounds().size.height, parent.isFlipped());
            objc2_quartz_core::CATransaction::begin();
            objc2_quartz_core::CATransaction::setDisableActions(true);
            let host = Self::host_frame(x, y, bw, bh);
            if s.view.frame() != host {
                s.view.setFrame(host);
            }
            LOCAL_TARGETS.with_borrow_mut(|targets| {
                if let Some(t) = targets.get_mut(&((&*s.view as *const NSView) as usize)) {
                    t.left = x - host.origin.x;
                }
            });
            ACTIVE_VIEWS.with_borrow_mut(|views| {
                let Some(active) = views.get_mut(&s.page_key) else { return };
                active.presentation.sliding = sliding;
                let width_changed = active.width != bw;
                active.width = bw;
                let staged = active.preparing.take().and_then(|pending| pending.finish(bw));
                let fallback = width_changed.then(|| active.presentation.resize(bw, std::time::Instant::now())).flatten();
                unsafe {
                    let layer = &*active.layer;
                    Self::layout_page(layer, host, bw);
                    crate::macos::round_layer(layer, corners);
                    if let Some(frame) = staged {
                        active.present(frame);
                    } else if let Some([u, v, w, h]) = fallback {
                        let rect = NSRect::new(NSPoint::new(u, v), NSSize::new(w, h));
                        let _: () = msg_send![layer, setContentsRect: rect];
                    }
                }
            });
            objc2_quartz_core::CATransaction::commit();
        }

        pub fn on_prepared(&self, id: &str, callback: impl FnOnce() + 'static) {
            let Some(s) = self.by_id.get(id) else { return };
            ACTIVE_VIEWS.with_borrow_mut(|views| {
                if let Some(pending) = views.get_mut(&s.page_key).and_then(|a| a.preparing.as_mut()) {
                    pending.ready = Some(Box::new(callback));
                }
            });
        }

        pub fn prepare_reveal(&mut self, id: &str, bounds: (f64, f64, f64, f64)) -> Option<u64> {
            let s = self.by_id.get_mut(id)?;
            s.reveal.cancel();
            (s.visible && bounds.0 > s.bounds.0).then(|| s.reveal.prepare(bounds))
        }

        fn shell_painted(&mut self, id: &str, ticket: u64) {
            let Some(s) = self.by_id.get_mut(id) else { return };
            if let Some((bounds, corners)) = s.reveal.painted(ticket) {
                self.set_bounds_from_ipc(id, bounds, corners, crate::ipc::PagePlacement::Commit);
            }
        }

        /// Direct IPC fast-path for `ShellIpc::WebviewBounds`: moves/resizes `MiniCefView` and sends a zero-alloc
        /// 32-byte `CEF_BIN_RESIZE` packet directly over the Unix socket ONLY when logical width/height changed.
        pub fn set_bounds_from_ipc(&mut self, id: &str, bounds: (f64, f64, f64, f64), corners: PageCorners, phase: crate::ipc::PagePlacement) {
            use crate::ipc::PagePlacement;
            let Some(s) = self.by_id.get_mut(id) else { return };
            if matches!(phase, PagePlacement::Preflight(_) | PagePlacement::Prepare) {
                s.reveal.cancel();
                ACTIVE_VIEWS.with_borrow_mut(|views| {
                    if let Some(active) = views.get_mut(&s.page_key) {
                        // The actual layout can confirm the preflight. Keep
                        // its image only if the measured target agrees.
                        if phase == PagePlacement::Prepare && active.preparing.as_ref().is_some_and(|p| p.matches(bounds.2)) {
                            return;
                        }
                        active.preparing = Some(super::crop::Preparation::new(bounds.2, std::time::Instant::now()));
                    }
                });
            } else {
                if phase == PagePlacement::Commit && s.reveal.defer(bounds, corners) { return; }
                s.reveal.cancel();
                s.bounds = bounds;
                Self::apply_bounds(s, bounds, corners, phase == PagePlacement::Slide);
                Self::sync_visible_rect(id, s);
            }
            // A zero or sliver pane (minimized, off-stage) keeps the engine at its last real size.
            let Some((w, h)) = super::crop::engine_size(bounds.2, bounds.3) else { return };
            // The window may have moved to a display with another backing scale (Stage Manager, a second monitor).
            if let Some(scale) = s.view.window().and_then(|win| super::crop::usable_scale(win.backingScaleFactor())) {
                s.scale = scale;
            }
            if super::crop::resize_needed((s.last_w, s.last_h, s.sent_scale), (w, h, s.scale)) {
                s.last_w = w;
                s.last_h = h;
                s.sent_scale = s.scale;
                let scale_x100 = (s.scale * 100.0).round() as i32;
                let pkt = encode_bin_cmd(CEF_BIN_RESIZE, 0, 0, s.page_key, w, h, scale_x100, 0, 0);
                let _ = s.input_tx.send(CefTxMsg::Bin(pkt));
            }
        }

        pub fn handle_cmd(&mut self, cmd: CefUiCmd, win: Option<std::rc::Rc<Window>>) {
            match cmd {
                CefUiCmd::ShellPainted { id, ticket } => self.shell_painted(&id, ticket),
                CefUiCmd::Create { id, page_key, window, bounds, visible, scale, input_tx } => {
                    let Some(w) = win.as_deref() else {
                        tracing::warn!(%id, "cef surface: no window to mount in; not created");
                        return;
                    };
                    let Some(ns_win) = ns_window_of(w) else { return };
                    let Some(parent) = ns_win.contentView() else { return };
                    // A second create for the same pane (a reloaded shell asking again) replaces the view; the old one
                    // must not stay in the window, nor its layer and tables.
                    self.remove_surface(&id, Some(page_key));
                    let (x, y, bw, bh) = appkit_rect(bounds, parent.bounds().size.height, parent.isFlipped());
                    let cls = cef_view_class();
                    let view: Retained<NSView> = unsafe {
                        let alloc: *mut AnyObject = msg_send![cls, alloc];
                        let init: *mut NSView = msg_send![alloc, initWithFrame: Self::host_frame(x, y, bw, bh)];
                        Retained::from_raw(init).expect("MiniCefView init")
                    };
                    view.setIdentifier(Some(ns_string!(crate::lift::PAGE_ID)));
                    let page_layer = unsafe {
                        // Host our own layer. An AppKit-created backing layer can
                        // redraw its contents independently when setFrame resizes it.
                        let layer: Retained<AnyObject> = msg_send![class!(CALayer), new];
                        let host: Retained<AnyObject> = msg_send![class!(CALayer), new];
                        let _: () = msg_send![&*view, setLayer: &*host];
                        view.setWantsLayer(true);
                        let _: () = msg_send![&*layer, setAnchorPoint: NSPoint::new(1.0, 0.0)];
                        Self::layout_page(&layer, view.frame(), bw);
                        let _: () = msg_send![&*host, addSublayer: &*layer];
                        let _: () = msg_send![&*layer, setOpaque: true];
                        let _: () = msg_send![&*layer, setMasksToBounds: true];
                        let _: () = msg_send![&*layer, setContentsScale: scale];
                        let _: () = msg_send![&*layer, setNeedsDisplayOnBoundsChange: false];
                        let _: () = msg_send![&*layer, setEdgeAntialiasingMask: 0u32];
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
                        layer
                    };
                    view.setHidden(!visible || hidden_for_overlay(&window));
                    MOUNTED_VIEWS.with_borrow_mut(|views| views.insert(id.clone(), (window.clone(), view.clone())));
                    parent.addSubview(&view);
                    crate::lift::restack_parent(&parent);
                    let view_ptr = (&*view as *const NSView) as usize;
                    LOCAL_TARGETS.with(|cell| {
                        cell.borrow_mut().insert(
                            view_ptr,
                            ViewTarget { id: id.clone(), page_key, left: x - view.frame().origin.x, hovering: false, tx: input_tx.clone(), rem_x: 0.0, rem_y: 0.0, last_ctx_x: 0, last_ctx_y: 0 },
                        );
                    });
                    ACTIVE_VIEWS.with_borrow_mut(|views| {
                        views.insert(page_key, ActiveView { layer: page_layer, width: bw, preparing: None, presentation: Default::default(), last: None });
                    });
                    // A tab waking from sleep shows its last frame until its first real one replaces it.
                    if let Some(frame) = SLEEPING_FRAMES.with_borrow_mut(|k| k.take(&id)) {
                        objc2_quartz_core::CATransaction::begin();
                        objc2_quartz_core::CATransaction::setDisableActions(true);
                        ACTIVE_VIEWS.with_borrow_mut(|views| {
                            if let Some(active) = views.get_mut(&page_key) {
                                active.present(frame);
                            }
                        });
                        objc2_quartz_core::CATransaction::commit();
                    }
                    let surf = MountedSurface {
                        reveal: Default::default(),
                        view,
                        page_key,
                        window,
                        bounds,
                        last_w: bounds.2.round().max(1.0) as i32,
                        last_h: bounds.3.round().max(1.0) as i32,
                        visible,
                        scale,
                        sent_scale: scale,
                        input_tx,
                    };
                    Self::sync_visible_rect(&id, &surf);
                    self.by_id.insert(id, surf);
                }
                CefUiCmd::SetBounds { id, bounds, corners } => {
                    let Some(s) = self.by_id.get_mut(&id) else { return };
                    s.reveal.cancel();
                    s.bounds = bounds;
                    if let Some((w, h)) = super::crop::engine_size(bounds.2, bounds.3) {
                        s.last_w = w;
                        s.last_h = h;
                    }
                    Self::apply_bounds(s, bounds, corners, false);
                    Self::sync_visible_rect(&id, s);
                }
                CefUiCmd::SetVisible { id, visible } => {
                    if let Some(s) = self.by_id.get_mut(&id) {
                        s.visible = visible;
                        if !visible {
                            s.reveal.cancel();
                            ACTIVE_VIEWS.with_borrow_mut(|views| {
                                if let Some(active) = views.get_mut(&s.page_key) {
                                    active.preparing = None;
                                }
                            });
                        }
                        s.view.setHidden(!visible || hidden_for_overlay(&s.window));
                        Self::sync_visible_rect(&id, s);
                    }
                }
                CefUiCmd::Close { id } => {
                    SLEEPING_FRAMES.with_borrow_mut(|k| k.forget(&id));
                    self.remove_surface(&id, None);
                }
                CefUiCmd::Sleep { id } => {
                    let last = self.by_id.get(&id).and_then(|s| ACTIVE_VIEWS.with_borrow_mut(|v| v.get_mut(&s.page_key).and_then(|a| a.last.take())));
                    if let Some(frame) = last {
                        SLEEPING_FRAMES.with_borrow_mut(|k| k.keep(&id, frame));
                    }
                    self.remove_surface(&id, None);
                }
                CefUiCmd::ForgetSleeping { id } => SLEEPING_FRAMES.with_borrow_mut(|k| k.forget(&id)),
            }
        }

        /// Unmount pane `id` and drop every table entry that points at it. `keep_frames_of` is the page key a replacing
        /// surface will take over: its not-yet-painted frame stays queued for the new view instead of being lost.
        fn remove_surface(&mut self, id: &str, keep_frames_of: Option<u64>) {
            if let Some(s) = self.by_id.remove(id) {
                visible_rects_map().lock().unwrap_or_else(|e| e.into_inner()).remove(id);
                MOUNTED_VIEWS.with_borrow_mut(|views| views.remove(id));
                ACTIVE_VIEWS.with_borrow_mut(|views| views.remove(&s.page_key));
                LOCAL_TARGETS.with(|cell| {
                    cell.borrow_mut().remove(&((&*s.view as *const NSView) as usize));
                    IME.with_borrow_mut(|m| m.remove(&((&*s.view as *const NSView) as usize)));
                });
                if keep_frames_of != Some(s.page_key) {
                    latest_frames().lock().unwrap_or_else(|e| e.into_inner()).remove(&s.page_key);
                }
                s.view.removeFromSuperview();
            }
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
    use super::{CefUiCmd, PageCorners};
    use tao::window::Window;

    #[derive(Default)]
    pub struct CefViews;

    impl CefViews {
        pub fn set_bounds_from_ipc(&mut self, _id: &str, _bounds: (f64, f64, f64, f64), _corners: PageCorners, _phase: crate::ipc::PagePlacement) {}
        pub fn handle_cmd(&mut self, _cmd: CefUiCmd, _win: Option<std::rc::Rc<Window>>) {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_host::engines::cef::{CEF_BIN_EDIT, CEF_BIN_KEY, CEF_BIN_MAGIC};

    fn le_i32(p: &[u8; 32], at: usize) -> i32 {
        i32::from_le_bytes([p[at], p[at + 1], p[at + 2], p[at + 3]])
    }

    #[test]
    fn maps_backspace_delete_arrows_and_repeat_modifiers_in_constant_time() {
        assert_eq!(macos_vk(0x33, 0x7F), 0x08); // Backspace -> VK_BACK
        assert_eq!(macos_vk(0x75, 0), 0x2E);    // Forward Delete -> VK_DELETE
        assert_eq!(macos_vk(0x24, 0x0D), 0x0D); // Return -> VK_RETURN
        assert_eq!(macos_vk(0x7B, 0), 0x25);    // Left
        assert_eq!(macos_vk(0x7C, 0), 0x27);    // Right
        assert_eq!(macos_vk(0x00, b'a' as u16), 0x41);

        let mods = cef_modifiers((1 << 17) | (1 << 20), true);
        assert_ne!(mods & EVENTFLAG_SHIFT_DOWN, 0);
        assert_ne!(mods & EVENTFLAG_COMMAND_DOWN, 0);
        assert_ne!(mods & EVENTFLAG_IS_REPEAT, 0);
    }

    #[test]
    fn every_ordinary_key_event_names_a_character_so_a_keyup_is_never_read_as_a_second_keydown() {
        // What AppKit gave is kept as it is, a dead key's lone unmodified character included.
        assert_eq!(key_chars(0x00, b'A' as u16, b'a' as u16), (b'A' as u16, b'a' as u16));
        assert_eq!(key_chars(0x0E, 0, b'e' as u16), (0, b'e' as u16));
        // With nothing given, the key's own AppKit character stands in.
        assert_eq!(key_chars(0x33, 0, 0), (0x7F, 0x7F)); // Backspace
        assert_eq!(key_chars(0x35, 0, 0), (0x1B, 0x1B)); // Escape
        assert_eq!(key_chars(0x24, 0, 0), (0x0D, 0x0D)); // Return
        assert_eq!(key_chars(0x7B, 0, 0), (0xF702, 0xF702)); // Left
        assert_eq!(key_chars(0x00, 0, 0), (b'a' as u16, b'a' as u16));
        // No key code at all leaves both characters zero.
        for kc in 0u16..=0x7F {
            let (ch, uch) = key_chars(kc, 0, 0);
            assert!(ch != 0 && uch != 0, "key code {kc:#x} would be read as a modifier");
        }
    }

    #[test]
    fn an_ordinary_key_stays_a_key_and_an_input_method_gets_composed_text_instead() {
        let ins = |t: &str, replace| ImeEvent::Insert { text: t.into(), replace };
        let marked = |t: &str| ImeEvent::Marked { text: t.into(), sel_start: t.len() as u32, sel_end: t.len() as u32 };
        let compose = |t: &str| ImeSend::Compose { text: t.into(), sel_start: t.len() as u32, sel_end: t.len() as u32 };
        let commit = |t: &str| ImeSend::Commit(t.into());
        let plan = |sends: Vec<ImeSend>, key, composing| KeyPlan { sends, key, composing };
        // Plain typing; Return, arrows, Backspace and Escape are commands and stay keys.
        assert_eq!(plan_key(false, vec![ins("a", 0)]), plan(vec![], KeyAs::Typed("a".into()), false));
        assert_eq!(plan_key(false, vec![ImeEvent::Command]), plan(vec![], KeyAs::KeyAndChars, false));
        // A letter repeating while the accent menu is up: the system swallows its text, so it types nothing more.
        assert_eq!(plan_key(false, vec![]), plan(vec![], KeyAs::Key, false));
        // A dead key starts a composition; the next letter ends it with the accented one. The page gets no raw keys.
        assert_eq!(plan_key(false, vec![marked("\u{b4}")]), plan(vec![compose("\u{b4}")], KeyAs::Nothing, true));
        assert_eq!(plan_key(true, vec![ins("\u{e9}", 0)]), plan(vec![commit("\u{e9}")], KeyAs::Nothing, false));
        // An input method: letters update the composition, a key it uses for itself sends nothing, Return commits.
        assert_eq!(plan_key(true, vec![marked("ni")]), plan(vec![compose("ni")], KeyAs::Nothing, true));
        assert_eq!(plan_key(true, vec![]), plan(vec![], KeyAs::Nothing, true));
        assert_eq!(plan_key(true, vec![ImeEvent::Command]), plan(vec![], KeyAs::Nothing, true));
        assert_eq!(
            plan_key(true, vec![marked("\u{4f60}"), ins("\u{4f60}", 0)]),
            plan(vec![compose("\u{4f60}"), commit("\u{4f60}")], KeyAs::Nothing, false)
        );
        // Escape drops the composition; losing the field keeps it.
        assert_eq!(plan_key(true, vec![marked("")]), plan(vec![ImeSend::Cancel], KeyAs::Nothing, false));
        assert_eq!(plan_key(true, vec![ImeEvent::Unmark]), plan(vec![ImeSend::Finish], KeyAs::Nothing, false));
        assert_eq!(plan_key(false, vec![ImeEvent::Unmark]), plan(vec![], KeyAs::Nothing, false));
        // The accent menu replaces the letter already typed.
        assert_eq!(plan_key(false, vec![ins("\u{e0}", 1)]), plan(vec![ImeSend::Backspaces(1), commit("\u{e0}")], KeyAs::Nothing, false));
        // Committing one word and starting the next in the same key press.
        assert_eq!(plan_key(true, vec![ins("\u{4f60}", 0), marked("h")]), plan(vec![commit("\u{4f60}"), compose("h")], KeyAs::Nothing, true));
        // An arrow after a dead key: the accent is kept and the arrow still moves the caret.
        assert_eq!(plan_key(true, vec![ins("\u{b4}", 0), ImeEvent::Command]), plan(vec![commit("\u{b4}")], KeyAs::KeyAndChars, false));
    }

    #[test]
    fn composed_text_goes_to_the_helper_as_one_json_line_per_message() {
        let line = ime_json("cef_1", &ImeSend::Compose { text: "a\"b\n".into(), sel_start: 1, sel_end: 2 }).unwrap();
        assert!(line.ends_with('\n') && line.matches('\n').count() == 1, "one line: the text's own newline is escaped");
        let v: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!((v["op"].as_str(), v["id"].as_str(), v["kind"].as_str(), v["text"].as_str()), (Some("ime"), Some("cef_1"), Some("compose"), Some("a\"b\n")));
        assert_eq!((v["selStart"].as_u64(), v["selEnd"].as_u64()), (Some(1), Some(2)));
        for (send, kind) in [(ImeSend::Commit("x".into()), "commit"), (ImeSend::Cancel, "cancel"), (ImeSend::Finish, "finish")] {
            let v: serde_json::Value = serde_json::from_str(&ime_json("cef_1", &send).unwrap()).unwrap();
            assert_eq!(v["kind"].as_str(), Some(kind));
        }
        assert_eq!(ime_json("cef_1", &ImeSend::Backspaces(2)), None);
    }

    #[test]
    fn modifier_keys_are_told_apart_from_ordinary_keys() {
        assert_eq!(modifier_vk(0x38), Some(0x10)); // Shift
        assert_eq!(modifier_vk(0x3C), Some(0x10)); // right Shift
        assert_eq!(modifier_vk(0x3B), Some(0x11)); // Control
        assert_eq!(modifier_vk(0x3A), Some(0x12)); // Option
        assert_eq!(modifier_vk(0x37), Some(0x5B)); // Command
        assert_eq!(modifier_vk(0x39), None); // Caps Lock
        assert_eq!(modifier_vk(0x33), None); // Backspace is not a modifier
    }

    #[test]
    fn classifies_cef_shortcuts_and_leaves_shell_shortcuts_free() {
        // Edit chords go to the page first; no direct edit op is sent from here.
        for (ch, shift, kc) in [(b'c', false, 0x08), (b'v', false, 0x09), (b'x', false, 0x07), (b'a', false, 0x00), (b'z', false, 0x06), (b'z', true, 0x06)] {
            assert_eq!(classify_cmd_shortcut(ch as u16, shift, false, kc), Some(CmdChord::PageFirst));
        }
        assert_eq!(classify_cmd_shortcut(b'r' as u16, false, false, 0x0F), Some(CmdChord::Nav(3)));
        assert_eq!(classify_cmd_shortcut(b'r' as u16, true, false, 0x0F), Some(CmdChord::Nav(4)));
        assert_eq!(classify_cmd_shortcut(b'[' as u16, false, false, 0x21), Some(CmdChord::Nav(1)));
        assert_eq!(classify_cmd_shortcut(b']' as u16, false, false, 0x1E), Some(CmdChord::Nav(2)));
        // Shell/browser-chrome shortcuts must NOT be swallowed by CEF:
        assert_eq!(classify_cmd_shortcut(b't' as u16, false, false, 0x11), None);
        assert_eq!(classify_cmd_shortcut(b'w' as u16, false, false, 0x0D), None);
        assert_eq!(classify_cmd_shortcut(b'l' as u16, false, false, 0x25), None);
        assert_eq!(classify_cmd_shortcut(b'i' as u16, false, true, 0x22), None);
    }

    #[test]
    fn page_first_chord_is_a_raw_keydown_then_keyup_with_command_and_no_edit_op() {
        let mods = cef_modifiers(1 << 20, true);
        let [down, up] = page_first_chord_packets(0xAB_CDEF, 0x08, b'c' as u16, mods);
        for p in [&down, &up] {
            assert_eq!(p[0], CEF_BIN_MAGIC);
            assert_eq!(p[1], CEF_BIN_KEY);
            assert_ne!(p[1], CEF_BIN_EDIT);
            assert_eq!(u64::from_le_bytes(p[4..12].try_into().unwrap()), 0xAB_CDEF);
            assert_eq!(le_i32(p, 12), macos_vk(0x08, b'c' as u16));
            assert_eq!(le_i32(p, 16), 0x08);
            assert_ne!(u32::from_le_bytes(p[28..32].try_into().unwrap()) & EVENTFLAG_COMMAND_DOWN, 0);
        }
        assert_eq!((down[2], up[2]), (0, 1)); // 0 = raw keydown, 1 = keyup
        assert_eq!(le_i32(&down, 20), b'c' as i32);
        // The keyup names its characters too, or the engine would run the chord a second time.
        assert_eq!((le_i32(&up, 20), le_i32(&up, 24)), (b'c' as i32, b'c' as i32));
        // A keyup is never a repeat, even when the keydown was.
        assert_ne!(u32::from_le_bytes(down[28..32].try_into().unwrap()) & EVENTFLAG_IS_REPEAT, 0);
        assert_eq!(u32::from_le_bytes(up[28..32].try_into().unwrap()) & EVENTFLAG_IS_REPEAT, 0);
    }
}
