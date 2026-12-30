//! macOS: Mini's own `WKUIDelegate` and `WKNavigationDelegate` in front of wry's, and native input as `NSEvent`s.
//!
//! wry sets a UI delegate (new windows, the file panel, a default media-capture grant) and a navigation delegate (policy,
//! commit/finish, downloads, process termination) on every view and never looks at who they are. Mini's delegates sit in front
//! of them on the *page* views (never the shell, which keeps wry's media grant for voice): they answer what wry leaves
//! unanswered (JavaScript dialogs, camera/microphone/location requests, HTTP logins, the file panel) by raising the same prompts
//! as the other engines (`dialog`, `permission`, `authRequest`, `fileChooser`), and forward every other selector to wry's object
//! (`respondsToSelector:` is true when either of the two answers it; `forwardingTargetForSelector:` hands the message over), so
//! navigation, downloads, new windows and the IPC are untouched. WebKit holds delegates weakly and caches what they respond to
//! when they are set, so [`install`] returns the owners and the page keeps them for its lifetime. The shell and the
//! inspector get only [`OpenPanelDelegate`] ([`install_open_panel`]): Mini's file panel, everything else wry's.
//!
//! Native input sends synthesized `NSEvent`s to the view. DOM `isTrusted` has not been verified. Hidden views and keys
//! without a hardware code are unsupported and use the page script.
//!
//! Compiled by `cargo check --target aarch64-apple-darwin` only: it has not run on a Mac (see crates/mini-desktop/README.md for
//! the checks to run there).

use crate::automation::{self, normalize_origin, AnswerArgs, Button, PromptKind, RawEvent};
use crate::autoshared::Shared;
use crate::autostate::clip;
use crate::mackeys;
use block2::{Block, RcBlock};
use mini_contract::MiniResult;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, Sel};
use objc2::{class, define_class, msg_send, DefinedClass, MainThreadOnly};
use objc2_foundation::{MainThreadMarker, NSArray, NSObject, NSObjectProtocol, NSPoint, NSString, NSURL};
use serde_json::json;
use std::ptr::null_mut;
use std::rc::Rc;

/// Where a page's prompts go.
pub struct Hub {
    pub shared: Rc<Shared>,
    pub page: String,
}

pub struct Ivars {
    inner: Option<Retained<AnyObject>>,
    hub: Rc<Hub>,
}

/// `https://host[:port]` of a `WKSecurityOrigin`.
fn origin_of(origin: &AnyObject) -> Option<String> {
    // SAFETY: WKSecurityOrigin's documented read-only properties.
    let (proto, host, port): (Retained<NSString>, Retained<NSString>, isize) = unsafe { (msg_send![origin, protocol], msg_send![origin, host], msg_send![origin, port]) };
    let url = if port > 0 { format!("{proto}://{host}:{port}") } else { format!("{proto}://{host}") };
    normalize_origin(&url)
}

/// Ask for `names` one after another (camera, then microphone): a remembered "no" ends it, a remembered "yes" skips the
/// question. `done(true)` only when every one was allowed.
fn ask(hub: &Rc<Hub>, origin: String, names: Vec<&'static str>, done: Box<dyn FnOnce(bool)>) {
    let Some((first, rest)) = names.split_first() else { return done(true) };
    let (name, rest) = (*first, rest.to_vec());
    match hub.shared.remembered(&hub.page, &origin, name) {
        Some(false) => return done(false),
        Some(true) => return ask(hub, origin, rest, done),
        None => {}
    }
    let (hub2, origin2) = (hub.clone(), origin.clone());
    hub.shared.raise(
        &hub.page,
        PromptKind::Permission,
        json!({ "origin": origin, "permission": name }),
        Box::new(move |ans, reply| {
            let (allow, remember) = match ans {
                AnswerArgs::Permission { allow, remember } => (allow, remember),
                _ => (false, false),
            };
            if remember {
                hub2.shared.remember(&hub2.page, &origin2, &[name], allow);
            }
            let _ = reply.send(Ok(json!({})));
            if allow {
                ask(&hub2, origin2, rest, done);
            } else {
                done(false);
            }
        }),
    );
}

fn dialog(hub: &Rc<Hub>, kind: &'static str, message: &NSString, default_text: Option<&NSString>, finish: Box<dyn FnOnce(bool, Option<String>)>) {
    let mut fields = json!({ "kind": kind, "message": clip(&message.to_string(), 10_000) });
    let default_text = default_text.map(|d| d.to_string()).unwrap_or_default();
    if kind == "prompt" {
        fields["defaultText"] = json!(clip(&default_text, 10_000));
    }
    hub.shared.raise(
        &hub.page,
        PromptKind::Dialog,
        fields,
        Box::new(move |ans, reply| {
            let (accept, text) = match ans {
                AnswerArgs::Dialog { accept, text } => (accept, text),
                _ => (false, None),
            };
            finish(accept, if kind == "prompt" { Some(text.unwrap_or(default_text)) } else { None });
            let _ = reply.send(Ok(json!({})));
        }),
    );
}

define_class!(
    /// The page's `WKUIDelegate`.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MiniPageUIDelegate"]
    #[ivars = Ivars]
    pub struct PageUiDelegate;

    unsafe impl NSObjectProtocol for PageUiDelegate {}

    impl PageUiDelegate {
        // Anything wry's delegate answers, this one answers too (and forwards).
        #[unsafe(method(respondsToSelector:))]
        fn responds_to_selector(&self, sel: Sel) -> Bool {
            // SAFETY: plain messages to NSObject and to wry's delegate.
            let own: Bool = unsafe { msg_send![super(self), respondsToSelector: sel] };
            if own.as_bool() {
                return Bool::YES;
            }
            self.ivars().inner.as_ref().map(|i| unsafe { msg_send![&**i, respondsToSelector: sel] }).unwrap_or(Bool::NO)
        }

        #[unsafe(method_id(forwardingTargetForSelector:))]
        fn forwarding_target(&self, _sel: Sel) -> Option<Retained<AnyObject>> {
            self.ivars().inner.clone()
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, _wv: &AnyObject, message: &NSString, _frame: &AnyObject, done: &Block<dyn Fn()>) {
            let done = done.copy();
            dialog(&self.ivars().hub, "alert", message, None, Box::new(move |_, _| done.call(())));
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(&self, _wv: &AnyObject, message: &NSString, _frame: &AnyObject, done: &Block<dyn Fn(Bool)>) {
            let done = done.copy();
            dialog(&self.ivars().hub, "confirm", message, None, Box::new(move |accept, _| done.call((Bool::new(accept),))));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(&self, _wv: &AnyObject, message: &NSString, default_text: Option<&NSString>, _frame: &AnyObject, done: &Block<dyn Fn(*mut NSString)>) {
            let done = done.copy();
            dialog(
                &self.ivars().hub,
                "prompt",
                message,
                default_text,
                Box::new(move |accept, text| {
                    let reply = if accept { text.map(|t| Retained::into_raw(NSString::from_str(&t))) } else { None };
                    // The block copies the string if it needs it past this call; the autorelease pool owns our reference.
                    done.call((reply.unwrap_or(null_mut()),));
                    if let Some(p) = reply {
                        // SAFETY: balances `into_raw` above.
                        drop(unsafe { Retained::from_raw(p) });
                    }
                }),
            );
        }

        // Camera and microphone (macOS 12+). `type`: 0 camera, 1 microphone, 2 both. Decision: 1 grant, 2 deny.
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media_capture(&self, _wv: &AnyObject, origin: &AnyObject, _frame: &AnyObject, kind: isize, decide: &Block<dyn Fn(isize)>) {
            let decide = decide.copy();
            let names: Vec<&'static str> = match kind {
                0 => vec!["camera"],
                1 => vec!["microphone"],
                _ => vec!["camera", "microphone"],
            };
            match origin_of(origin) {
                Some(o) => ask(&self.ivars().hub, o, names, Box::new(move |allow| decide.call((if allow { 1 } else { 2 },)))),
                None => decide.call((2,)),
            }
        }

        // Location: WebKit's private delegate method (the public one only arrived with macOS 15); asked about before it is used.
        #[unsafe(method(_webView:requestGeolocationPermissionForFrame:decisionHandler:))]
        fn geolocation(&self, _wv: &AnyObject, frame: &AnyObject, decide: &Block<dyn Fn(Bool)>) {
            let decide = decide.copy();
            // SAFETY: WKFrameInfo.securityOrigin is public API.
            let origin: Retained<AnyObject> = unsafe { msg_send![frame, securityOrigin] };
            match origin_of(&origin) {
                Some(o) => ask(&self.ivars().hub, o, vec!["geolocation"], Box::new(move |allow| decide.call((Bool::new(allow),)))),
                None => decide.call((Bool::NO,)),
            }
        }

        // Nothing else takes a page away that closed itself: it stayed on screen, dead.
        #[unsafe(method(webViewDidClose:))]
        fn did_close(&self, _wv: &AnyObject) {
            let hub = &self.ivars().hub;
            hub.shared.closes_itself(&hub.page);
        }

        // The file panel: a `fileChooser` prompt; only the person's `pick: true` opens the system panel (as a sheet on the window).
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn open_panel(&self, wv: &AnyObject, params: &AnyObject, _frame: &AnyObject, done: &Block<dyn Fn(*const NSArray<NSURL>)>) {
            let done = done.copy();
            let request = PanelRequest::read(wv, params);
            self.ivars().hub.shared.raise(
                &self.ivars().hub.page,
                PromptKind::FileChooser,
                json!({ "multiple": request.multiple, "accept": Vec::<String>::new() }),
                Box::new(move |ans, reply| match ans {
                    AnswerArgs::FileChooser { pick: true } => request.pick(done, move |picked| {
                        let _ = reply.send(Ok(json!({ "picked": picked })));
                    }),
                    _ => {
                        done.call((std::ptr::null(),));
                        let _ = reply.send(Ok(json!({ "picked": 0 })));
                    }
                }),
            );
        }
    }
);

/// What a `webView:runOpenPanelWithParameters:…` asks for, and the window the panel goes on.
struct PanelRequest {
    window: Option<Retained<objc2_app_kit::NSWindow>>,
    multiple: bool,
    directories: bool,
}

impl PanelRequest {
    fn read(wv: &AnyObject, params: &AnyObject) -> Self {
        // SAFETY: WKOpenPanelParameters' public properties, and NSView.window of the asking view.
        let (multiple, directories): (Bool, Bool) = unsafe { (msg_send![params, allowsMultipleSelection], msg_send![params, allowsDirectories]) };
        // SAFETY: as above.
        let window: Option<Retained<objc2_app_kit::NSWindow>> = unsafe { msg_send![wv, window] };
        Self { window, multiple: multiple.as_bool(), directories: directories.as_bool() }
    }

    /// The system panel, as a sheet on the view's window (free-standing without one). WebKit's `done` is called
    /// exactly once: with the chosen files' URLs, or with nil when the person cancels or macOS gives no panel (see
    /// [`crate::picker::pick_in`]). `picked` then gets how many files went to the page.
    fn pick(self, done: RcBlock<dyn Fn(*const NSArray<NSURL>)>, picked: impl FnOnce(usize) + 'static) {
        crate::picker::pick_in(
            self.window,
            self.multiple,
            if self.directories { crate::picker::Offer::FilesAndFolders } else { crate::picker::Offer::Files },
            // WKOpenPanelParameters has no accept list in its public API.
            &[],
            Box::new(move |paths| {
                if paths.is_empty() {
                    done.call((std::ptr::null(),));
                    return picked(0);
                }
                let urls: Vec<Retained<NSURL>> = paths.iter().map(|p| NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()))).collect();
                let list = NSArray::from_retained_slice(&urls);
                done.call((Retained::as_ptr(&list),));
                picked(urls.len());
            }),
        );
    }
}

pub struct PanelIvars {
    inner: Option<Retained<AnyObject>>,
}

define_class!(
    /// The `WKUIDelegate` of the views with no page delegate (the shell and the inspector): the file panel is Mini's,
    /// every other selector goes to wry's delegate. wry's own file panel panics when macOS gives no panel, and that
    /// panic aborts Mini because it happens inside a WebKit callback.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MiniOpenPanelUIDelegate"]
    #[ivars = PanelIvars]
    pub struct OpenPanelDelegate;

    unsafe impl NSObjectProtocol for OpenPanelDelegate {}

    impl OpenPanelDelegate {
        // Anything wry's delegate answers, this one answers too (and forwards).
        #[unsafe(method(respondsToSelector:))]
        fn responds_to_selector(&self, sel: Sel) -> Bool {
            // SAFETY: plain messages to NSObject and to wry's delegate.
            let own: Bool = unsafe { msg_send![super(self), respondsToSelector: sel] };
            let inner = self.ivars().inner.as_ref().map(|i| unsafe { msg_send![&**i, respondsToSelector: sel] }).unwrap_or(Bool::NO);
            Bool::new(own.as_bool() || inner.as_bool())
        }

        #[unsafe(method_id(forwardingTargetForSelector:))]
        fn forwarding_target(&self, _sel: Sel) -> Option<Retained<AnyObject>> {
            self.ivars().inner.clone()
        }

        // A person clicking a file input picks straight away: no prompt to an owning app, unlike the pages.
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn open_panel(&self, wv: &AnyObject, params: &AnyObject, _frame: &AnyObject, done: &Block<dyn Fn(*const NSArray<NSURL>)>) {
            PanelRequest::read(wv, params).pick(done.copy(), |_| {});
        }
    }
);

/// Put [`OpenPanelDelegate`] in front of wry's UI delegate on `wk`, a view with no page delegate. wry sets its
/// delegate once, when it builds the view. WebKit holds delegates weakly, so the view itself keeps this one (as an
/// associated object) for as long as the view lives.
pub fn install_open_panel(mtm: MainThreadMarker, wk: &AnyObject) {
    static KEEP: u8 = 0;
    // SAFETY: WKWebView's UI delegate property; the old value is wry's, kept as the forwarding target.
    let inner: Option<Retained<AnyObject>> = unsafe { msg_send![wk, UIDelegate] };
    let ui = mtm.alloc::<OpenPanelDelegate>().set_ivars(PanelIvars { inner });
    // SAFETY: NSObject's designated initializer.
    let ui: Retained<OpenPanelDelegate> = unsafe { msg_send![super(ui), init] };
    // SAFETY: `wk` is live; the key is a static's address, used only here; RETAIN_NONATOMIC makes the view hold the
    // delegate until the view is freed, so the delegate is owned before WebKit is given it.
    unsafe {
        objc2::ffi::objc_setAssociatedObject(
            (wk as *const AnyObject).cast_mut(),
            (&KEEP as *const u8).cast(),
            Retained::as_ptr(&ui).cast_mut().cast(),
            objc2::ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC,
        );
        let () = msg_send![wk, setUIDelegate: &*ui];
    }
}

define_class!(
    /// The page's `WKNavigationDelegate`: HTTP logins only; everything else is wry's.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MiniPageNavigationDelegate"]
    #[ivars = Ivars]
    pub struct PageNavDelegate;

    unsafe impl NSObjectProtocol for PageNavDelegate {}

    impl PageNavDelegate {
        #[unsafe(method(respondsToSelector:))]
        fn responds_to_selector(&self, sel: Sel) -> Bool {
            // SAFETY: plain messages to NSObject and to wry's delegate.
            let own: Bool = unsafe { msg_send![super(self), respondsToSelector: sel] };
            if own.as_bool() {
                return Bool::YES;
            }
            self.ivars().inner.as_ref().map(|i| unsafe { msg_send![&**i, respondsToSelector: sel] }).unwrap_or(Bool::NO)
        }

        #[unsafe(method_id(forwardingTargetForSelector:))]
        fn forwarding_target(&self, _sel: Sel) -> Option<Retained<AnyObject>> {
            self.ivars().inner.clone()
        }

        // Dispositions: 0 use the credential, 1 default handling, 2 cancel.
        #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
        fn challenge(&self, _wv: &AnyObject, challenge: &AnyObject, done: &Block<dyn Fn(isize, *mut AnyObject)>) {
            // Fast-path: 99.999% of calls are TLS `NSURLAuthenticationMethodServerTrust` on every HTTPS handshake.
            // Check the method via C-string pointer before copying the block or reading host/realm/proxy.
            // SAFETY: NSURLAuthenticationChallenge / NSURLProtectionSpace read-only properties on the main thread.
            let space: Retained<AnyObject> = unsafe { msg_send![challenge, protectionSpace] };
            let method: Retained<NSString> = unsafe { msg_send![&*space, authenticationMethod] };
            let scheme = {
                // SAFETY: UTF8String returns a valid NUL-terminated UTF-8 pointer valid for the lifetime of `method`.
                let ptr: *const std::ffi::c_char = unsafe { msg_send![&*method, UTF8String] };
                let m = if ptr.is_null() { "" } else { unsafe { std::ffi::CStr::from_ptr(ptr) }.to_str().unwrap_or("") };
                match m {
                    "NSURLAuthenticationMethodHTTPBasic" => "Basic",
                    "NSURLAuthenticationMethodHTTPDigest" => "Digest",
                    "NSURLAuthenticationMethodNTLM" => "NTLM",
                    // Server trust, client certificates and the rest return immediately on the stack block (0 allocs).
                    _ => return done.call((1, null_mut())),
                }
            };
            let done = done.copy();
            let (host, realm, proxy): (Retained<NSString>, Option<Retained<NSString>>, Option<Retained<NSString>>) = unsafe {
                (msg_send![&*space, host], msg_send![&*space, realm], msg_send![&*space, proxyType])
            };
            let mut fields = json!({ "host": host.to_string(), "scheme": automation::auth_scheme(scheme), "isProxy": proxy.is_some() });
            if let Some(r) = realm.map(|r| r.to_string()).filter(|r| !r.is_empty()) {
                fields["realm"] = json!(clip(&r, 200));
            }
            self.ivars().hub.shared.raise(
                &self.ivars().hub.page,
                PromptKind::Auth,
                fields,
                Box::new(move |ans, reply| {
                    // The password goes straight to the credential object and is not kept or logged here.
                    match ans {
                        AnswerArgs::Auth { creds: Some((user, pass)) } => {
                            // SAFETY: a class method taking two strings and an integer; persistence 0 = none.
                            let cred: Retained<AnyObject> = unsafe { msg_send![class!(NSURLCredential), credentialWithUser: &*NSString::from_str(&user), password: &*NSString::from_str(pass.0.as_str()), persistence: 0usize] };
                            done.call((0, Retained::as_ptr(&cred) as *mut AnyObject));
                        }
                        _ => done.call((2, null_mut())),
                    }
                    let _ = reply.send(Ok(json!({})));
                }),
            );
        }
    }
);

/// What the page must keep alive (WebKit holds delegates weakly).
pub struct Delegates {
    _ui: Retained<PageUiDelegate>,
    _nav: Retained<PageNavDelegate>,
}

/// Put Mini's delegates in front of wry's on `wk`.
pub fn install(mtm: MainThreadMarker, wk: &AnyObject, hub: Rc<Hub>) -> Delegates {
    // SAFETY: WKWebView's delegate properties; the old values are wry's, kept as the forwarding targets.
    let (old_ui, old_nav): (Option<Retained<AnyObject>>, Option<Retained<AnyObject>>) = unsafe { (msg_send![wk, UIDelegate], msg_send![wk, navigationDelegate]) };
    let ui = mtm.alloc::<PageUiDelegate>().set_ivars(Ivars { inner: old_ui, hub: hub.clone() });
    let ui: Retained<PageUiDelegate> = unsafe { msg_send![super(ui), init] };
    let nav = mtm.alloc::<PageNavDelegate>().set_ivars(Ivars { inner: old_nav, hub });
    let nav: Retained<PageNavDelegate> = unsafe { msg_send![super(nav), init] };
    // SAFETY: the delegates outlive the view's use of them (the page owns them).
    unsafe {
        let () = msg_send![wk, setUIDelegate: &*ui];
        let () = msg_send![wk, setNavigationDelegate: &*nav];
    }
    Delegates { _ui: ui, _nav: nav }
}

// ------------------------------------------------------------------------------------------------ native input

const LEFT_DOWN: usize = 1;
const LEFT_UP: usize = 2;
const RIGHT_DOWN: usize = 3;
const RIGHT_UP: usize = 4;
const MOUSE_MOVED: usize = 5;
const LEFT_DRAGGED: usize = 6;
const RIGHT_DRAGGED: usize = 7;
const KEY_DOWN: usize = 10;
const KEY_UP: usize = 11;
const FLAGS_CHANGED: usize = 12;
const OTHER_DOWN: usize = 25;
const OTHER_UP: usize = 26;
const OTHER_DRAGGED: usize = 27;

thread_local! {
    /// The button native input is holding down, kept between calls: a drag arrives as a press, moves and a release in separate batches.
    static HELD: std::cell::Cell<Option<Button>> = const { std::cell::Cell::new(None) };
}

/// The event AppKit sends for a pointer move: a drag of the held button, or a plain move with none held. WebKit reports a plain
/// move with no button pressed, so a page that draws or drags on `buttons` would see a press, nothing, and a release.
fn move_kind(held: Option<Button>) -> usize {
    match held {
        None => MOUSE_MOVED,
        Some(Button::Left) => LEFT_DRAGGED,
        Some(Button::Right) => RIGHT_DRAGGED,
        Some(Button::Middle) => OTHER_DRAGGED,
    }
}

/// The held button after a press or a release of `button`.
fn held_after(held: Option<Button>, button: Button, down: bool) -> Option<Button> {
    match (down, held) {
        (true, _) => Some(button),
        (false, Some(h)) if h == button => None,
        (false, h) => h,
    }
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventCreateScrollWheelEvent2(source: *const std::ffi::c_void, units: u32, count: u32, vertical: i32, horizontal: i32, third: i32) -> *mut std::ffi::c_void;
    fn CGEventSetLocation(event: *mut std::ffi::c_void, point: NSPoint);
    fn CGEventSetFlags(event: *mut std::ffi::c_void, flags: u64);
    fn CGEventCreateKeyboardEvent(source: *const std::ffi::c_void, virtual_key: u16, key_down: bool) -> *mut std::ffi::c_void;
    fn CGEventPostToPid(pid: i32, event: *mut std::ffi::c_void);
    fn CGPreflightPostEventAccess() -> bool;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(object: *const std::ffi::c_void);
}

/// Why [`post_os_key`] sent nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OsKeyRefusal {
    /// macOS has not let this process post events (Privacy & Security > Accessibility).
    NotPermitted,
    /// The key has no hardware code on a Mac keyboard.
    NoKeyCode(String),
    /// The OS did not make the event.
    NotCreated,
}

impl std::fmt::Display for OsKeyRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OsKeyRefusal::NotPermitted => f.write_str("macOS has not allowed this process to post key events (System Settings > Privacy & Security > Accessibility)."),
            OsKeyRefusal::NoKeyCode(code) => write!(f, "The key {code} has no hardware code on macOS."),
            OsKeyRefusal::NotCreated => f.write_str("macOS could not create the key event."),
        }
    }
}

/// Press and release one key through the OS, held modifiers included: a Quartz event posted to this process, which
/// arrives in the app's event queue like a key from the keyboard and takes AppKit's own route from there (key
/// equivalents, the menu bar, then the first responder). [`send_input`] cannot stand in for that: it decides the route
/// itself. Only this process receives the event, whatever is in front. Tests and tools only.
pub fn post_os_key(key: &automation::Key, mods: automation::Mods) -> Result<(), OsKeyRefusal> {
    let code = mackeys::key_code(&key.code).ok_or_else(|| OsKeyRefusal::NoKeyCode(key.code.clone()))?;
    // SAFETY: a plain query with no arguments.
    if !unsafe { CGPreflightPostEventAccess() } {
        return Err(OsKeyRefusal::NotPermitted);
    }
    let flags = mackeys::modifier_flags(mods.shift, mods.ctrl, mods.alt, mods.meta) as u64;
    let pid = std::process::id() as i32;
    for down in [true, false] {
        // SAFETY: a null source is allowed; the event is ours until released, and posting copies it.
        unsafe {
            let event = CGEventCreateKeyboardEvent(std::ptr::null(), code, down);
            if event.is_null() {
                return Err(OsKeyRefusal::NotCreated);
            }
            CGEventSetFlags(event, flags);
            CGEventPostToPid(pid, event);
            CFRelease(event.cast_const());
        }
    }
    Ok(())
}

fn wheel_delta(value: f64) -> Option<i32> {
    let value = -value;
    if value.is_finite() && value.fract() == 0.0 && value >= i32::MIN as f64 && value <= i32::MAX as f64 {
        Some(value as i32)
    } else {
        None
    }
}

fn uptime() -> f64 {
    // SAFETY: NSProcessInfo is thread-safe.
    unsafe {
        let info: Retained<AnyObject> = msg_send![class!(NSProcessInfo), processInfo];
        msg_send![&*info, systemUptime]
    }
}

fn unsupported(why: &str) -> mini_contract::MiniError {
    automation::err::unsupported(why)
}

/// Send `events` to `wk` as real `NSEvent`s. Everything is checked before the first event goes out, so a refused batch has
/// done nothing and the caller can run the page script instead.
pub fn send_input(wk: &AnyObject, events: &[RawEvent]) -> MiniResult<()> {
    for e in events {
        match e {
            RawEvent::Wheel { dx, dy, .. } if wheel_delta(*dx).is_none() || wheel_delta(*dy).is_none() => {
                return Err(unsupported("Native scrolling requires whole pixel deltas."));
            }
            RawEvent::KeyDown { key, .. } | RawEvent::KeyUp { key, .. } if mackeys::key_code(&key.code).is_none() => {
                return Err(unsupported("That key has no hardware code on macOS; the page script types it instead."));
            }
            _ => {}
        }
    }
    // SAFETY: NSView/NSWindow properties of a live view, on the main thread.
    let (window, hidden): (Option<Retained<AnyObject>>, Bool) = unsafe { (msg_send![wk, window], msg_send![wk, isHiddenOrHasHiddenAncestor]) };
    let Some(window) = window.filter(|_| !hidden.as_bool()) else { return Err(unsupported("The page is not on screen, so it cannot take native input.")) };
    // SAFETY: as above.
    let number: isize = unsafe { msg_send![&*window, windowNumber] };
    let at = |x: f64, y: f64| -> NSPoint {
        // SAFETY: coordinate conversion from the view (flipped, CSS pixels) to window coordinates.
        unsafe { msg_send![wk, convertPoint: NSPoint::new(x, y), toView: None::<&AnyObject>] }
    };
    let mouse = |kind: usize, x: f64, y: f64, count: isize, flags: usize| -> Option<Retained<AnyObject>> {
        // SAFETY: NSEvent's documented factory.
        unsafe { msg_send![class!(NSEvent), mouseEventWithType: kind, location: at(x, y), modifierFlags: flags, timestamp: uptime(), windowNumber: number, context: None::<&AnyObject>, eventNumber: 0isize, clickCount: count, pressure: 1.0f32] }
    };
    // SAFETY: first responder so keys reach the page.
    let focused: Bool = unsafe { msg_send![&*window, makeFirstResponder: wk] };
    if !focused.as_bool() && events.iter().any(|event| matches!(event, RawEvent::KeyDown { .. } | RawEvent::KeyUp { .. })) {
        return Err(unsupported("The page cannot receive keyboard focus."));
    }
    for e in events {
        match e {
            RawEvent::MouseMove { x, y, mods } => {
                let kind = move_kind(HELD.get());
                if let Some(ev) = mouse(kind, *x, *y, 0, mackeys::modifier_flags(mods.shift, mods.ctrl, mods.alt, mods.meta)) {
                    // SAFETY: the NSResponder move and drag methods take the event.
                    unsafe {
                        match kind {
                            LEFT_DRAGGED => msg_send![wk, mouseDragged: &*ev],
                            RIGHT_DRAGGED => msg_send![wk, rightMouseDragged: &*ev],
                            OTHER_DRAGGED => msg_send![wk, otherMouseDragged: &*ev],
                            _ => msg_send![wk, mouseMoved: &*ev],
                        }
                    }
                } else {
                    return Err(mini_contract::MiniError::internal("Could not create a native mouse event."));
                }
            }
            RawEvent::MouseDown { x, y, button, count, mods } | RawEvent::MouseUp { x, y, button, count, mods } => {
                let down = matches!(e, RawEvent::MouseDown { .. });
                let kind = match (button, down) {
                    (Button::Left, true) => LEFT_DOWN,
                    (Button::Left, false) => LEFT_UP,
                    (Button::Right, true) => RIGHT_DOWN,
                    (Button::Right, false) => RIGHT_UP,
                    (Button::Middle, true) => OTHER_DOWN,
                    (Button::Middle, false) => OTHER_UP,
                };
                if let Some(ev) = mouse(kind, *x, *y, *count as isize, mackeys::modifier_flags(mods.shift, mods.ctrl, mods.alt, mods.meta)) {
                    HELD.set(held_after(HELD.get(), *button, down));
                    // SAFETY: the NSResponder mouse methods take the event.
                    unsafe {
                        match kind {
                            LEFT_DOWN => msg_send![wk, mouseDown: &*ev],
                            LEFT_UP => msg_send![wk, mouseUp: &*ev],
                            RIGHT_DOWN => msg_send![wk, rightMouseDown: &*ev],
                            RIGHT_UP => msg_send![wk, rightMouseUp: &*ev],
                            OTHER_DOWN => msg_send![wk, otherMouseDown: &*ev],
                            _ => msg_send![wk, otherMouseUp: &*ev],
                        }
                    }
                } else {
                    return Err(mini_contract::MiniError::internal("Could not create a native mouse event."));
                }
            }
            RawEvent::KeyDown { key, mods } | RawEvent::KeyUp { key, mods } => {
                let Some(code) = mackeys::key_code(&key.code) else { continue };
                let down = matches!(e, RawEvent::KeyDown { .. });
                let text = key.text.clone().or_else(|| mackeys::special_chars(&key.code).map(String::from)).unwrap_or_else(|| if key.is_modifier() { String::new() } else { key.key.clone() });
                let plain = if mods.shift { text.to_lowercase() } else { text.clone() };
                let flags = mackeys::modifier_flags(mods.shift, mods.ctrl, mods.alt, mods.meta);
                // SAFETY: NSEvent's documented key factory.
                let ev: Option<Retained<AnyObject>> = unsafe {
                    msg_send![class!(NSEvent), keyEventWithType: if key.is_modifier() { FLAGS_CHANGED } else if down { KEY_DOWN } else { KEY_UP }, location: at(0.0, 0.0), modifierFlags: flags, timestamp: uptime(), windowNumber: number, context: None::<&AnyObject>, characters: &*NSString::from_str(&text), charactersIgnoringModifiers: &*NSString::from_str(&plain), isARepeat: Bool::NO, keyCode: code]
                };
                if let Some(ev) = ev {
                    unsafe {
                        if key.is_modifier() {
                            let () = msg_send![wk, flagsChanged: &*ev];
                        } else if down {
                            // A Command chord from a real keyboard is offered as a key
                            // equivalent first: to the window's views (the page gets it
                            // there), then to the menu bar, which is where Edit > Paste
                            // and the rest live. Only an unclaimed one is a plain key press.
                            // A window that is not the key window gets no key equivalents
                            // from the OS either, so there the chord goes to the page as is.
                            let mut claimed = false;
                            let key_window: Bool = msg_send![&*window, isKeyWindow];
                            if mods.meta && key_window.as_bool() {
                                let by_window: Bool = msg_send![&*window, performKeyEquivalent: &*ev];
                                claimed = by_window.as_bool();
                                if !claimed {
                                    let app: Retained<AnyObject> = msg_send![class!(NSApplication), sharedApplication];
                                    let menu: Option<Retained<AnyObject>> = msg_send![&*app, mainMenu];
                                    if let Some(menu) = menu {
                                        let by_menu: Bool = msg_send![&*menu, performKeyEquivalent: &*ev];
                                        claimed = by_menu.as_bool();
                                    }
                                }
                            }
                            if !claimed {
                                let () = msg_send![wk, keyDown: &*ev];
                            }
                        } else {
                            let () = msg_send![wk, keyUp: &*ev];
                        }
                    }
                } else {
                    return Err(mini_contract::MiniError::internal("Could not create a native key event."));
                }
            }
            RawEvent::Wheel { x, y, dx, dy, mods } => {
                // CGEvent locations use a top-left origin on the primary screen.
                let screen_point: NSPoint = unsafe { msg_send![&*window, convertPointToScreen: at(*x, *y)] };
                let screens: Retained<AnyObject> = unsafe { msg_send![class!(NSScreen), screens] };
                let screen: Retained<AnyObject> = unsafe { msg_send![&*screens, firstObject] };
                let frame: objc2_foundation::NSRect = unsafe { msg_send![&*screen, frame] };
                let point = NSPoint::new(screen_point.x, frame.size.height - screen_point.y);
                let cg = unsafe { CGEventCreateScrollWheelEvent2(std::ptr::null(), 0, 2, wheel_delta(*dy).unwrap(), wheel_delta(*dx).unwrap(), 0) };
                if cg.is_null() {
                    return Err(mini_contract::MiniError::internal("Could not create a native scroll event."));
                }
                unsafe {
                    CGEventSetLocation(cg, point);
                    CGEventSetFlags(cg, mackeys::modifier_flags(mods.shift, mods.ctrl, mods.alt, mods.meta) as u64);
                }
                let ev: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSEvent), eventWithCGEvent: cg] };
                unsafe { CFRelease(cg) };
                let Some(ev) = ev else { return Err(mini_contract::MiniError::internal("Could not convert a native scroll event.")) };
                unsafe { let () = msg_send![wk, scrollWheel: &*ev]; }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod input_tests {
    #[test]
    fn scroll_deltas_reverse_direction_without_rounding() {
        assert_eq!(super::wheel_delta(120.0), Some(-120));
        assert_eq!(super::wheel_delta(-25.0), Some(25));
        assert_eq!(super::wheel_delta(0.5), None);
        assert_eq!(super::wheel_delta(f64::INFINITY), None);
    }

    #[test]
    fn a_move_with_a_button_held_is_a_drag_of_that_button() {
        use super::{held_after, move_kind, Button, LEFT_DRAGGED, MOUSE_MOVED, OTHER_DRAGGED, RIGHT_DRAGGED};
        assert_eq!(move_kind(None), MOUSE_MOVED);
        let held = held_after(None, Button::Left, true);
        assert_eq!(move_kind(held), LEFT_DRAGGED);
        assert_eq!(move_kind(held_after(None, Button::Right, true)), RIGHT_DRAGGED);
        assert_eq!(move_kind(held_after(None, Button::Middle, true)), OTHER_DRAGGED);
        // Releasing another button leaves the drag going; releasing the held one ends it.
        assert_eq!(move_kind(held_after(held, Button::Right, false)), LEFT_DRAGGED);
        assert_eq!(move_kind(held_after(held, Button::Left, false)), MOUSE_MOVED);
    }
}
