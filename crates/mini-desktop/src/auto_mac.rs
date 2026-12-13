//! Automation on macOS (WKWebView), CONTRACT § 3.1.1: what WebKit's public API lets us do from outside.
//!
//! Done: scripts in a named `WKContentWorld` (the agent is also a user script of that world, which keeps the
//! world and its refs alive and starts it in every new document), so `snapshot`, `frames`, `overlay`, `fill`,
//! `select`, `check`, `focus` and the script path of `input` work; the console and the network timing log come
//! from the page hooks; the third-party cookie policy is a content rule list (`block-cookies` for third-party
//! loads) added to or removed from each page.
//!
//! Dialogs, permission prompts (camera, microphone, location), HTTP logins and the file panel are `auto_mac_ui.rs`: Mini's own
//! `WKUIDelegate` and `WKNavigationDelegate` in front of wry's, raising the same prompts as the other engines. Native input is
//! `NSEvent`s sent to the view (same file). The file chooser's `accept` list is unavailable through public WebKit API.
//!
//! Inspect (developer mode only): `isInspectable` (macOS 13.3+), the `developerExtrasEnabled` preference and WebKit's
//! `_inspector` object, the same private calls wry's `open_devtools` makes (wry compiles that one only in debug builds
//! or with its `devtools` feature, so the calls are made here). Never run on a Mac; compiled by `cargo check` only.
//!
//! This file and auto_mac_ui.rs are checked by the compiler only (`cargo check --target aarch64-apple-darwin`): they have not run.

use crate::automation::{CookiePolicy, PAGE_AGENT_JS, WORLD_NAME};
use block2::RcBlock;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send, sel};
use objc2::MainThreadOnly as _;
use objc2_foundation::{MainThreadMarker, NSError, NSString};
use objc2_web_kit::{WKContentRuleList, WKContentRuleListStore, WKContentWorld, WKUserScript, WKUserScriptInjectionTime, WKWebView};
use std::cell::RefCell;
use std::rc::Rc;
use wry::WebViewExtMacOS as _;

/// Third-party loads lose their cookies (sent and stored).
const BLOCK_THIRD_PARTY_COOKIES: &str = r#"[{"trigger":{"url-filter":".*","load-type":["third-party"]},"action":{"type":"block-cookies"}}]"#;
const RULE_LIST_ID: &str = "mini-block-third-party-cookies";

/// One page's automation handle.
pub struct Page {
    wk: Retained<WKWebView>,
    rules: Rc<RefCell<Option<Retained<WKContentRuleList>>>>,
    /// WebKit holds its delegates weakly: the page owns Mini's.
    _delegates: Option<crate::auto_mac_ui::Delegates>,
}

fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    // SAFETY: a class method taking a string; called on the main thread.
    unsafe { WKContentWorld::worldWithName(&NSString::from_str(WORLD_NAME), mtm) }
}

/// Install the agent as a user script of the automation world (every new document, main frame).
pub fn attach(view: &wry::WebView, shared: &Rc<crate::autoshared::Shared>, page: &str) -> Page {
    // wry's view is a subclass of WKWebView
    let wk: Retained<WKWebView> = view.webview().into_super();
    if let Some(mtm) = MainThreadMarker::new() {
        let w = world(mtm);
        // SAFETY: the script object is created and handed to the page's own user content controller.
        unsafe {
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                WKUserScript::alloc(mtm),
                &NSString::from_str(PAGE_AGENT_JS),
                WKUserScriptInjectionTime::AtDocumentStart,
                true,
                &w,
            );
            wk.configuration().userContentController().addUserScript(&script);
        }
    }
    let hub = Rc::new(crate::auto_mac_ui::Hub { shared: shared.clone(), page: page.to_string() });
    let delegates = MainThreadMarker::new().map(|mtm| crate::auto_mac_ui::install(mtm, &wk, hub));
    Page { wk, rules: Rc::new(RefCell::new(None)), _delegates: delegates }
}

/// Native input to any of Mini's views, the shell's included (tests and tools; a page uses [`Page::native_input`]).
pub fn input(view: &wry::WebView, events: &[crate::automation::RawEvent]) -> MiniResult<()> {
    let wk: Retained<WKWebView> = view.webview().into_super();
    crate::auto_mac_ui::send_input(&wk, events)
}

impl Page {
    /// Native input as `NSEvent`s; `unsupported` (nothing sent) tells the caller to run the page script.
    pub fn native_input(&self, events: &[crate::automation::RawEvent], done: Box<dyn FnOnce(MiniResult<()>)>) {
        done(crate::auto_mac_ui::send_input(&self.wk, events));
    }

    /// Run an agent expression in the automation world of the main frame; `done` gets the agent's JSON text.
    pub fn eval_isolated(&self, script: &str, done: Box<dyn FnOnce(MiniResult<String>)>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return done(Err(MiniError::internal("Page scripts must start on the main thread.")));
        };
        let slot = RefCell::new(Some(done));
        let handler = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
            let Some(done) = slot.borrow_mut().take() else { return };
            // SAFETY: WebKit passes either a live object or a live error for the duration of the call.
            let text = unsafe { result.as_ref() }.and_then(|o| o.downcast_ref::<NSString>()).map(|s| s.to_string());
            done(match text {
                Some(t) => Ok(t),
                None => {
                    let why = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_default();
                    Err(MiniError::new(ErrorCode::Conflict, if why.is_empty() { "The page could not run the script. It may still be loading, or it blocked scripts.".to_string() } else { format!("The page could not run the script: {why}") }))
                }
            });
        });
        let w = world(mtm);
        // SAFETY: the script string and the world outlive the call; no frame means the main frame.
        unsafe { self.wk.evaluateJavaScript_inFrame_inContentWorld_completionHandler(&NSString::from_str(script), None, &w, Some(&handler)) };
    }

    /// Third-party cookie policy: a content rule list on this page's controller; `done(false)` when it did not compile.
    pub fn set_policy(&self, policy: CookiePolicy, done: Box<dyn FnOnce(bool)>) {
        thread_local! {
            static CACHED_RULES: RefCell<Option<Retained<WKContentRuleList>>> = const { RefCell::new(None) };
        }
        // SAFETY: the controller belongs to this page.
        let ucc = unsafe { self.wk.configuration().userContentController() };
        if let Some(old) = self.rules.borrow_mut().take() {
            // SAFETY: removing a list this controller was given.
            unsafe { ucc.removeContentRuleList(&old) };
        }
        if policy == CookiePolicy::Allow {
            return done(true);
        }
        if let Some(cached) = CACHED_RULES.with(|c| c.borrow().clone()) {
            // SAFETY: adding a compiled rule list on the main thread.
            unsafe { ucc.addContentRuleList(&cached) };
            *self.rules.borrow_mut() = Some(cached);
            return done(true);
        }
        let Some(mtm) = MainThreadMarker::new() else { return done(false) };
        // SAFETY: the default store is a main-thread singleton.
        let Some(store) = (unsafe { WKContentRuleListStore::defaultStore(mtm) }) else { return done(false) };
        let (slot, rules) = (RefCell::new(Some(done)), self.rules.clone());
        let handler = RcBlock::new(move |list: *mut WKContentRuleList, _error: *mut NSError| {
            let Some(done) = slot.borrow_mut().take() else { return };
            // SAFETY: WebKit passes a live list or null.
            match unsafe { Retained::retain(list) } {
                Some(list) => {
                    CACHED_RULES.with(|c| *c.borrow_mut() = Some(list.clone()));
                    unsafe { ucc.addContentRuleList(&list) };
                    *rules.borrow_mut() = Some(list);
                    done(true);
                }
                None => done(false),
            }
        });
        // SAFETY: the strings and the block outlive the call.
        unsafe {
            store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
                Some(&NSString::from_str(RULE_LIST_ID)),
                Some(&NSString::from_str(BLOCK_THIRD_PARTY_COOKIES)),
                Some(&handler),
            )
        };
    }
}

/// Developer mode: allow (or stop allowing) Safari's Web Inspector on a view: `isInspectable` where the system has it
/// (macOS 13.3+) and the developer-extras preference, which also shows "Inspect Element" in the context menu.
pub fn set_devtools(view: &wry::WebView, enabled: bool) {
    let wk: Retained<WKWebView> = view.webview().into_super();
    // SAFETY: plain message sends on live objects, on the main thread; `setInspectable:` is only sent where it exists.
    unsafe {
        let has: bool = msg_send![&*wk, respondsToSelector: sel!(setInspectable:)];
        if has {
            let () = msg_send![&*wk, setInspectable: enabled];
        }
        let cfg: Retained<AnyObject> = msg_send![&*wk, configuration];
        let prefs: Retained<AnyObject> = msg_send![&*cfg, preferences];
        let yes: Retained<AnyObject> = msg_send![class!(NSNumber), numberWithBool: enabled];
        let () = msg_send![&*prefs, setValue: &*yes, forKey: &*NSString::from_str("developerExtrasEnabled")];
    }
}

/// Open the Web Inspector of the page. The caller has checked developer mode.
pub fn inspect(view: &wry::WebView, mode: Option<&str>) -> MiniResult<()> {
    set_devtools(view, true);
    let wk: Retained<WKWebView> = view.webview().into_super();
    // SAFETY: `_inspector` is the private object wry's own `open_devtools` uses; it is asked before it is used.
    unsafe {
        let has: bool = msg_send![&*wk, respondsToSelector: sel!(_inspector)];
        if !has {
            return Err(MiniError::new(ErrorCode::UnsupportedRole, "This version of macOS has no web inspector Mini can open.").with_detail(serde_json::json!({ "code": "unsupported", "reason": "unsupported" })));
        }
        let tool: Option<Retained<AnyObject>> = msg_send![&*wk, _inspector];
        let Some(tool) = tool else { return Err(crate::automation::err::unsupported("This page has no web inspector.")) };
        let can_show: bool = msg_send![&*tool, respondsToSelector: sel!(show)];
        if !can_show {
            return Err(crate::automation::err::unsupported("This web inspector cannot be opened."));
        }
        let () = msg_send![&*tool, show];
        if mode == Some("pick") {
            let can_pick: bool = msg_send![&*tool, respondsToSelector: sel!(toggleElementSelection)];
            if can_pick {
                let () = msg_send![&*tool, toggleElementSelection];
            }
        }
    }
    Ok(())
}

/// Native page audio mute covers cross-origin frames and survives document navigation.
/// Selectors and the audio bit are from WebKit's WKWebViewPrivate.h; unsupported versions use the script fallback.
pub fn set_audio_muted(view: &wry::WebView, muted: bool) -> bool {
    let wk: Retained<WKWebView> = view.webview().into_super();
    // SAFETY: a live WKWebView on the UI thread, guarded selectors, NSUInteger arguments/results.
    unsafe {
        let can_set: bool = msg_send![&*wk, respondsToSelector: sel!(_setPageMuted:)];
        let can_get: bool = msg_send![&*wk, respondsToSelector: sel!(_mediaMutedState)];
        if !can_set || !can_get { return false; }
        let state: usize = msg_send![&*wk, _mediaMutedState];
        let state = audio_mute_state(state, muted);
        let () = msg_send![&*wk, _setPageMuted: state];
    }
    true
}

fn audio_mute_state(state: usize, muted: bool) -> usize {
    // _WKMediaAudioMuted = 1 << 0; never clear camera, microphone or screen capture mute flags.
    if muted { state | 1 } else { state & !1 }
}

#[cfg(test)]
mod mute_tests {
    #[test]
    fn audio_mute_preserves_capture_flags_and_is_idempotent() {
        for capture in [0, 2, 4, 6] {
            assert_eq!(super::audio_mute_state(capture, true), capture | 1);
            assert_eq!(super::audio_mute_state(capture | 1, true), capture | 1);
            assert_eq!(super::audio_mute_state(capture | 1, false), capture);
            assert_eq!(super::audio_mute_state(capture, false), capture);
        }
    }
}
