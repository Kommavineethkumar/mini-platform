//! Automation on Windows (WebView2), CONTRACT § 3.1.1. WebView2 is Chromium, so most of it goes through the
//! DevTools protocol (`CallDevToolsProtocolMethod`): scripts in an isolated world (`Page.createIsolatedWorld`
//! plus `Runtime.evaluate` with that context), trusted input (`Input.dispatch*`, which also reaches a page that
//! is not shown), the console (`Runtime.consoleAPICalled`), the network log (`Network.*`) and captures with
//! areas (`Page.captureScreenshot`). Dialogs, permissions and Basic logins are the WebView2 events with
//! deferrals, so the page waits for the answer. Main (UI) thread only; completion handlers run on it later.
//!
//! The file chooser has no WebView2 event of its own, so it goes through the protocol too: `Page.setInterceptFileChooserDialog`
//! turns the page's chooser into `Page.fileChooserOpened`; that raises a `fileChooser` prompt, and when the person picks
//! (`answerFileChooser {pick:true}`, never an agent) the system's open dialog opens over the window and the chosen files go to the
//! input with `DOM.setFileInputFiles`. The app never sees the paths. Third-party cookies
//! use `Network.setCookieControls`, which is experimental; when the runtime refuses it, `setStorePolicy`
//! says `unsupported` instead of pretending.
//!
//! This file is checked by the compiler only (`cargo check --target x86_64-pc-windows-gnu`): it has not run.

use crate::automation::{self, err, normalize_origin, AnswerArgs, Button, CaptureArea, CookiePolicy, ImageFormat, Key, Mods, PromptKind, RawEvent, WORLD_NAME};
use crate::autoshared::Shared;
use crate::cap::{send_in_order, ChainError, OwnerTicket, SendFn};
use crate::autostate::{clip, now_ms, ConsoleEntry, NetEntry};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{take_pwstr, BasicAuthenticationRequestedEventHandler, CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler, ScriptDialogOpeningEventHandler, WindowCloseRequestedEventHandler};
use windows::core::{Interface, HSTRING, PWSTR};

type Done = Box<dyn FnOnce(Result<Value, String>)>;

#[derive(Default)]
struct State {
    /// The main frame's id, from `Page.frameNavigated`.
    frame: RefCell<Option<String>>,
    /// The isolated world's execution context in the main frame, while it exists.
    world: Cell<Option<i64>>,
    /// Requests in flight: `requestId` → entry so far.
    requests: RefCell<HashMap<String, NetEntry>>,
}

/// One page's automation handle.
#[derive(Clone)]
pub struct Page {
    wv: ICoreWebView2,
    st: Rc<State>,
}

fn pwstr_of(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match f(&mut p) {
        Ok(()) => take_pwstr(p),
        Err(_) => String::new(),
    }
}

/// `CallDevToolsProtocolMethod`; `done` gets the result object (`{}` when there is none) or the protocol's error text.
fn cdp(wv: &ICoreWebView2, method: &str, params: Value, done: Done) {
    let slot = Rc::new(RefCell::new(Some(done)));
    let handler = {
        let slot = slot.clone();
        CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
            if let Some(done) = slot.borrow_mut().take() {
                done(match result {
                    Ok(()) => Ok(serde_json::from_str(&json).unwrap_or(Value::Null)),
                    Err(e) => Err(if json.is_empty() { e.to_string() } else { json }),
                });
            }
            Ok(())
        }))
    };
    // SAFETY: strings outlive the call; the handler is a COM object kept alive by it.
    let started = unsafe { wv.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params.to_string()), &handler) };
    if let Err(e) = started {
        if let Some(done) = slot.borrow_mut().take() {
            done(Err(e.to_string()));
        }
    }
}

/// Subscribe to a DevTools protocol event; `f` gets its parameters.
fn on_event(wv: &ICoreWebView2, name: &str, mut f: impl FnMut(Value) + 'static) {
    // SAFETY: plain COM calls on a live interface; the registration lives as long as the page.
    unsafe {
        let Ok(rx) = wv.GetDevToolsProtocolEventReceiver(&HSTRING::from(name)) else { return };
        let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let json = pwstr_of(|p| args.ParameterObjectAsJson(p));
                if let Ok(v) = serde_json::from_str::<Value>(&json) {
                    f(v);
                }
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = rx.add_DevToolsProtocolEventReceived(&handler, &mut token);
    }
}

fn s<'a>(v: &'a Value, path: &[&str]) -> Option<&'a str> {
    let mut cur = v;
    for p in path {
        cur = cur.get(p)?;
    }
    cur.as_str()
}

/// Make the page ready for automation: CDP domains, the console and network feeds, prompts. Returns its handle.
fn set_devtools_of(wv: &ICoreWebView2, enabled: bool) {
    // SAFETY: calls on live interfaces; a refusal leaves the setting as it was.
    unsafe {
        if let Ok(settings) = wv.Settings() {
            let _ = settings.SetAreDevToolsEnabled(enabled);
        }
    }
}

/// Developer mode: allow (or stop allowing) WebView2's own Inspect Element and F12 on a view.
pub fn set_devtools(view: &wry::WebView, enabled: bool) {
    use wry::WebViewExtWindows as _;
    set_devtools_of(&view.webview(), enabled);
}

pub fn attach(view: &wry::WebView, shared: &Rc<Shared>, page: &str) -> Page {
    use wry::WebViewExtWindows as _;
    let wv = view.webview();
    let st = Rc::new(State::default());
    let p = Page { wv: wv.clone(), st: st.clone() };

    for (method, params) in [
        ("Page.enable", json!({})),
        ("Runtime.enable", json!({})),
        ("Network.enable", json!({ "maxTotalBufferSize": 0, "maxResourceBufferSize": 0, "maxPostDataSize": 0 })),
        // the agent is installed in the isolated world of every new document
        ("Page.addScriptToEvaluateOnNewDocument", json!({ "source": automation::PAGE_AGENT_JS, "worldName": WORLD_NAME })),
    ] {
        cdp(&wv, method, params, Box::new(|_| {}));
    }

    // frames and worlds
    on_event(&wv, "Page.frameNavigated", {
        let st = st.clone();
        move |v| {
            let frame = &v["frame"];
            if frame.get("parentId").is_none() {
                *st.frame.borrow_mut() = s(frame, &["id"]).map(String::from);
                st.world.set(None);
            }
        }
    });
    on_event(&wv, "Runtime.executionContextCreated", {
        let st = st.clone();
        move |v| {
            let ctx = &v["context"];
            let main = st.frame.borrow().clone();
            if s(ctx, &["name"]) == Some(WORLD_NAME) && main.is_some() && s(ctx, &["auxData", "frameId"]) == main.as_deref() {
                st.world.set(ctx["id"].as_i64());
            }
        }
    });
    on_event(&wv, "Runtime.executionContextDestroyed", {
        let st = st.clone();
        move |v| {
            if v["executionContextId"].as_i64() == st.world.get() {
                st.world.set(None);
            }
        }
    });
    on_event(&wv, "Runtime.executionContextsCleared", {
        let st = st.clone();
        move |_| st.world.set(None)
    });

    // console
    on_event(&wv, "Runtime.consoleAPICalled", {
        let (shared, page) = (shared.clone(), page.to_string());
        move |v| {
            let level = match s(&v, &["type"]).unwrap_or("log") {
                "error" | "assert" => "error",
                "warning" => "warning",
                "info" => "info",
                "debug" => "debug",
                _ => "log",
            };
            let text = v["args"]
                .as_array()
                .map(|a| a.iter().map(|x| x.get("value").map(|val| val.as_str().map(String::from).unwrap_or_else(|| val.to_string())).or_else(|| s(x, &["description"]).map(String::from)).unwrap_or_default()).collect::<Vec<_>>().join(" "))
                .unwrap_or_default();
            let frame = &v["stackTrace"]["callFrames"][0];
            shared.console(&page, ConsoleEntry::new(level, &text, s(frame, &["url"]), frame["lineNumber"].as_u64().map(|l| l as u32 + 1), now_ms()));
        }
    });
    on_event(&wv, "Runtime.exceptionThrown", {
        let (shared, page) = (shared.clone(), page.to_string());
        move |v| {
            let d = &v["exceptionDetails"];
            let text = s(d, &["exception", "description"]).map(|t| t.lines().next().unwrap_or("").to_string()).unwrap_or_else(|| s(d, &["text"]).unwrap_or("error").to_string());
            shared.console(&page, ConsoleEntry::new("error", &format!("Uncaught {text}"), s(d, &["url"]), d["lineNumber"].as_u64().map(|l| l as u32 + 1), now_ms()));
        }
    });

    // network
    on_event(&wv, "Network.requestWillBeSent", {
        let st = st.clone();
        move |v| {
            let (Some(id), Some(url)) = (s(&v, &["requestId"]), s(&v, &["request", "url"])) else { return };
            let kind = match s(&v, &["type"]).unwrap_or("Other") {
                "Document" => "document",
                "Stylesheet" => "stylesheet",
                "Image" => "image",
                "Media" => "media",
                "Font" => "font",
                "Script" => "script",
                "XHR" => "xhr",
                "Fetch" => "fetch",
                "WebSocket" => "websocket",
                _ => "other",
            };
            let ts = now_ms();
            st.requests.borrow_mut().insert(id.to_string(), NetEntry { method: s(&v, &["request", "method"]).unwrap_or("GET").to_string(), url: clip(url, 2000), status: None, kind: kind.into(), ms: None, bytes: None, ts, failed: false });
        }
    });
    on_event(&wv, "Network.responseReceived", {
        let st = st.clone();
        move |v| {
            let Some(id) = s(&v, &["requestId"]) else { return };
            if let Some(e) = st.requests.borrow_mut().get_mut(id) {
                e.status = v["response"]["status"].as_u64().map(|x| x.min(u16::MAX as u64) as u16);
            }
        }
    });
    for (event, failed) in [("Network.loadingFinished", false), ("Network.loadingFailed", true)] {
        on_event(&wv, event, {
            let (st, shared, page) = (st.clone(), shared.clone(), page.to_string());
            move |v| {
                let Some(id) = s(&v, &["requestId"]) else { return };
                if let Some(mut e) = st.requests.borrow_mut().remove(id) {
                    e.ms = Some((now_ms() - e.ts).max(0) as u64);
                    e.bytes = v["encodedDataLength"].as_f64().filter(|b| *b > 0.0).map(|b| b as u64);
                    e.failed = failed && v["canceled"].as_bool() != Some(true);
                    shared.net(&page, e);
                }
            }
        });
    }

    // A page that closed itself: wry destroys its window, so the app hears that the tab is left with nothing.
    let closes = WindowCloseRequestedEventHandler::create(Box::new({
        let (shared, page) = (shared.clone(), page.to_string());
        move |_, _| {
            shared.closes_itself(&page);
            Ok(())
        }
    }));
    let mut token = Default::default();
    // SAFETY: a COM call on a live interface; the registration keeps the handler alive for as long as the page.
    if let Err(error) = unsafe { wv.add_WindowCloseRequested(&closes, &mut token) } {
        tracing::warn!("a page that closes itself will not say so: {error}");
    }
    attach_prompts(&wv, shared, page);
    attach_file_chooser(view, &wv, shared, page);
    p
}

/// Tell when the process that draws `view` ended: WebView2 puts its own error page there, which the Browser's note covers. A frame's own
/// process, the graphics process and a page that is only slow are no reason to say that the page stopped.
pub fn on_process_ended(view: &wry::WebView, tell: impl Fn() + 'static) {
    use wry::WebViewExtWindows as _;
    let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        // SAFETY: a COM call on the live event arguments, on the UI thread.
        unsafe { args.ProcessFailedKind(&mut kind) }?;
        if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
            tell();
        }
        Ok(())
    }));
    let mut token = Default::default();
    // SAFETY: as above; the registration keeps the handler alive for as long as the page.
    if let Err(error) = unsafe { view.webview().add_ProcessFailed(&handler, &mut token) } {
        tracing::warn!("a page that stops will not say so: {error}");
    }
}

/// `Page.fileChooserOpened` → a `fileChooser` prompt → (the person picks) → the system dialog → `DOM.setFileInputFiles`.
fn attach_file_chooser(view: &wry::WebView, wv: &ICoreWebView2, shared: &Rc<Shared>, page: &str) {
    use wry::WebViewExtWindows as _;
    cdp(wv, "Page.setInterceptFileChooserDialog", json!({ "enabled": true }), Box::new(|_| {}));
    let controller = view.controller();
    on_event(wv, "Page.fileChooserOpened", {
        let (shared, page, wv) = (shared.clone(), page.to_string(), wv.clone());
        move |v| {
            let multiple = s(&v, &["mode"]) == Some("selectMultiple");
            let Some(node) = v["backendNodeId"].as_i64() else { return };
            // The input's `accept` list is not part of the event: read it from the node, then raise the prompt.
            let (shared, page, wv, controller) = (shared.clone(), page.clone(), wv.clone(), controller.clone());
            cdp(
                &wv.clone(),
                "DOM.resolveNode",
                json!({ "backendNodeId": node }),
                Box::new(move |resolved| {
                    let object = resolved.ok().and_then(|r| s(&r, &["object", "objectId"]).map(String::from));
                    let wv3 = wv.clone();
                    let finish = move |accept: Vec<String>| {
                        let wv2 = wv.clone();
                        shared.raise(
                            &page,
                            PromptKind::FileChooser,
                            json!({ "multiple": multiple, "accept": accept }),
                            Box::new(move |ans, reply| match ans {
                                AnswerArgs::FileChooser { pick: true } => {
                                    // SAFETY: the controller is live; its parent window is the Mini window.
                                    let mut parent = Default::default();
                                    let hwnd = if unsafe { controller.ParentWindow(&mut parent) }.is_ok() { parent.0 as isize } else { 0 };
                                    crate::picker::pick_hwnd(
                                        hwnd,
                                        multiple,
                                        &accept,
                                        Box::new(move |paths| {
                                            let files: Vec<String> = paths.iter().map(|p| p.display().to_string()).collect();
                                            let picked = files.len();
                                            // An empty list is how the page learns that nothing was chosen.
                                            cdp(&wv2, "DOM.setFileInputFiles", json!({ "files": files, "backendNodeId": node }), Box::new(move |r| {
                                                let _ = reply.send(match r {
                                                    Ok(_) => Ok(json!({ "picked": picked })),
                                                    Err(e) => Err(MiniError::new(ErrorCode::Internal, format!("The page did not take the files: {}", clip(&e, 200)))),
                                                });
                                            }));
                                        }),
                                    );
                                }
                                _ => {
                                    cdp(&wv2, "DOM.setFileInputFiles", json!({ "files": [], "backendNodeId": node }), Box::new(|_| {}));
                                    let _ = reply.send(Ok(json!({ "picked": 0 })));
                                }
                            }),
                        );
                    };
                    match object {
                        Some(object_id) => {
                            cdp(
                                &wv3,
                                "Runtime.callFunctionOn",
                                json!({ "objectId": object_id, "functionDeclaration": "function(){return this.accept||''}", "returnByValue": true }),
                                Box::new(move |r| {
                                    let accept = r.ok().and_then(|r| s(&r, &["result", "value"]).map(String::from)).unwrap_or_default();
                                    finish(accept.split(',').map(|a| a.trim().to_string()).filter(|a| !a.is_empty()).take(50).collect());
                                }),
                            );
                        }
                        None => finish(Vec::new()),
                    }
                }),
            );
        }
    });
}

fn attach_prompts(wv: &ICoreWebView2, shared: &Rc<Shared>, page: &str) {
    // SAFETY: COM calls on live interfaces from the UI thread; handlers are kept alive by their registrations.
    unsafe {
        // JavaScript dialogs
        if let Ok(settings) = wv.Settings() {
            let _ = settings.SetAreDefaultScriptDialogsEnabled(false);
        }
        let handler = ScriptDialogOpeningEventHandler::create(Box::new({
            let (shared, page) = (shared.clone(), page.to_string());
            move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let kind_raw = {
                    let mut k = COREWEBVIEW2_SCRIPT_DIALOG_KIND(0);
                    let _ = args.Kind(&mut k);
                    k
                };
                let kind = if kind_raw == COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT {
                    "alert"
                } else if kind_raw == COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM {
                    "confirm"
                } else if kind_raw == COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT {
                    "prompt"
                } else {
                    "beforeunload"
                };
                let message = pwstr_of(|p| args.Message(p));
                let default_text = pwstr_of(|p| args.DefaultText(p));
                let mut fields = json!({ "kind": kind, "message": clip(&message, 10_000) });
                if kind == "prompt" {
                    fields["defaultText"] = json!(clip(&default_text, 10_000));
                }
                let Ok(deferral) = args.GetDeferral() else { return Ok(()) };
                shared.raise(
                    &page,
                    PromptKind::Dialog,
                    fields,
                    Box::new(move |ans, reply| {
                        let (accept, text) = match ans {
                            AnswerArgs::Dialog { accept, text } => (accept, text),
                            _ => (false, None),
                        };
                        // (the args and the deferral are live COM objects)
                        if accept {
                            if kind == "prompt" {
                                let _ = args.SetResultText(&HSTRING::from(text.unwrap_or(default_text)));
                            }
                            let _ = args.Accept();
                        }
                        let _ = deferral.Complete();
                        let _ = reply.send(Ok(json!({})));
                    }),
                );
                Ok(())
            }
        }));
        let mut token = 0i64;
        let _ = wv.add_ScriptDialogOpening(&handler, &mut token);

        // Permissions (camera and microphone arrive as one request each)
        let handler = PermissionRequestedEventHandler::create(Box::new({
            let (shared, page) = (shared.clone(), page.to_string());
            move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PERMISSION_KIND(0);
                let _ = args.PermissionKind(&mut kind);
                let name = if kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA {
                    "camera"
                } else if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                    "microphone"
                } else if kind == COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION {
                    "geolocation"
                } else if kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS {
                    "notifications"
                } else if kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
                    "clipboard-read"
                } else if kind == COREWEBVIEW2_PERMISSION_KIND_MIDI_SYSTEM_EXCLUSIVE_MESSAGES {
                    "midi"
                } else {
                    // anything else keeps WebView2's own handling
                    return Ok(());
                };
                let uri = pwstr_of(|p| args.Uri(p));
                let Some(origin) = normalize_origin(&uri) else { return Ok(()) };
                match shared.remembered(&page, &origin, name) {
                    Some(true) => {
                        let _ = args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
                        return Ok(());
                    }
                    Some(false) => {
                        let _ = args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY);
                        return Ok(());
                    }
                    None => {}
                }
                let Ok(deferral) = args.GetDeferral() else { return Ok(()) };
                let (shared2, page2, origin2) = (shared.clone(), page.clone(), origin.clone());
                shared.raise(
                    &page,
                    PromptKind::Permission,
                    json!({ "origin": origin, "permission": name }),
                    Box::new(move |ans, reply| {
                        let (allow, remember) = match ans {
                            AnswerArgs::Permission { allow, remember } => (allow, remember),
                            _ => (false, false),
                        };
                        if remember {
                            shared2.remember(&page2, &origin2, &[name], allow);
                        }
                        let _ = args.SetState(if allow { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY });
                        let _ = deferral.Complete();
                        let _ = reply.send(Ok(json!({})));
                    }),
                );
                Ok(())
            }
        }));
        let mut token = 0i64;
        let _ = wv.add_PermissionRequested(&handler, &mut token);

        // Basic authentication (ICoreWebView2_10)
        if let Ok(wv10) = wv.cast::<ICoreWebView2_10>() {
            let handler = BasicAuthenticationRequestedEventHandler::create(Box::new({
                let (shared, page) = (shared.clone(), page.to_string());
                move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let uri = pwstr_of(|p| args.Uri(p));
                    let challenge = args.challenge_text();
                    let realm = challenge.split("realm=").nth(1).map(|r| r.trim().trim_matches('"').to_string()).filter(|r| !r.is_empty());
                    let host = uri.split("://").nth(1).and_then(|r| r.split(['/', '?', '#']).next()).unwrap_or("").to_string();
                    let mut fields = json!({ "host": host, "scheme": automation::auth_scheme(challenge.split_whitespace().next().unwrap_or("")), "isProxy": false });
                    if let Some(r) = realm {
                        fields["realm"] = json!(clip(&r, 200));
                    }
                    let Ok(deferral) = args.GetDeferral() else { return Ok(()) };
                    shared.raise(
                        &page,
                        PromptKind::Auth,
                        fields,
                        Box::new(move |ans, reply| {
                            // The password goes straight to WebView2 and is not kept or logged here.
                            match ans {
                                AnswerArgs::Auth { creds: Some((user, pass)) } => {
                                    if let Ok(resp) = args.Response() {
                                        let _ = resp.SetUserName(&HSTRING::from(user));
                                        let _ = resp.SetPassword(&HSTRING::from(pass.0.as_str()));
                                    }
                                }
                                _ => {
                                    let _ = args.SetCancel(true);
                                }
                            }
                            let _ = deferral.Complete();
                            let _ = reply.send(Ok(json!({})));
                        }),
                    );
                    Ok(())
                }
            }));
            let mut token = 0i64;
            let _ = wv10.add_BasicAuthenticationRequested(&handler, &mut token);
        }
    }
}

/// The challenge text of a Basic authentication request.
trait ChallengeText {
    fn challenge_text(&self) -> String;
}

impl ChallengeText for ICoreWebView2BasicAuthenticationRequestedEventArgs {
    fn challenge_text(&self) -> String {
        // SAFETY: a getter on a live interface; the string is taken and freed.
        pwstr_of(|p| unsafe { self.Challenge(p) })
    }
}

impl Page {
    /// Run an agent expression in the main frame's isolated world; `done` gets the agent's JSON text.
    ///
    /// The world lookup may answer from a later UI turn, so `ticket` is re-validated in the turn that issues the
    /// (possibly mutating) script: a page adopted away meanwhile never runs it.
    pub fn eval_isolated(&self, script: &str, ticket: OwnerTicket, done: Box<dyn FnOnce(MiniResult<String>)>) {
        let this = self.clone();
        let script = script.to_string();
        self.ensure_world(Box::new(move |ctx| match ctx {
            Err(e) => done(Err(e)),
            Ok(ctx) => {
                if let Err(e) = ticket.validate() {
                    return done(Err(e));
                }
                let st = this.st.clone();
                cdp(
                    &this.wv,
                    "Runtime.evaluate",
                    json!({ "expression": script, "contextId": ctx, "returnByValue": true }),
                    Box::new(move |r| {
                        done(match r {
                            Ok(v) => match v["result"]["value"].as_str() {
                                Some(text) => Ok(text.to_string()),
                                None => {
                                    st.world.set(None);
                                    Err(MiniError::new(ErrorCode::Conflict, "The page could not run the script. It may still be loading, or it blocked scripts."))
                                }
                            },
                            Err(e) => {
                                st.world.set(None);
                                Err(MiniError::new(ErrorCode::Conflict, format!("The page could not run the script: {}", clip(&e, 200))))
                            }
                        })
                    }),
                );
            }
        }));
    }

    /// The isolated world's context id: the one the events told us about, else a new world in the main frame.
    fn ensure_world(&self, done: Box<dyn FnOnce(MiniResult<i64>)>) {
        if let Some(c) = self.st.world.get() {
            return done(Ok(c));
        }
        let this = self.clone();
        cdp(
            &self.wv,
            "Page.getFrameTree",
            json!({}),
            Box::new(move |r| {
                let frame = r.ok().and_then(|v| s(&v, &["frameTree", "frame", "id"]).map(String::from));
                let Some(frame) = frame else { return done(Err(MiniError::new(ErrorCode::Conflict, "The page has no document yet."))) };
                *this.st.frame.borrow_mut() = Some(frame.clone());
                let st = this.st.clone();
                cdp(
                    &this.wv,
                    "Page.createIsolatedWorld",
                    json!({ "frameId": frame, "worldName": WORLD_NAME, "grantUniveralAccess": false }),
                    Box::new(move |r| match r.ok().and_then(|v| v["executionContextId"].as_i64()) {
                        Some(c) => {
                            st.world.set(Some(c));
                            done(Ok(c));
                        }
                        None => done(Err(MiniError::new(ErrorCode::Conflict, "The page could not make a script world."))),
                    }),
                );
            }),
        );
    }

    /// Native input through `Input.dispatch*`, in order; replies when the last one was handled.
    ///
    /// Each event is sent from the previous one's completion, a later UI turn, so `ticket` is re-validated before
    /// every send: once the page is adopted away, no further event of this command reaches it.
    pub fn native_input(&self, events: &[RawEvent], ticket: OwnerTicket, done: Box<dyn FnOnce(MiniResult<()>)>) {
        let mut calls: VecDeque<(&'static str, Value)> = VecDeque::new();
        let mut held: u32 = 0;
        for e in events {
            match e {
                RawEvent::MouseMove { x, y, mods } => calls.push_back(("Input.dispatchMouseEvent", json!({ "type": "mouseMoved", "x": x, "y": y, "buttons": held, "modifiers": modifiers(*mods) }))),
                RawEvent::MouseDown { x, y, button, count, mods } => {
                    held |= buttons_bit(*button);
                    calls.push_back(("Input.dispatchMouseEvent", json!({ "type": "mousePressed", "x": x, "y": y, "button": button_name(*button), "buttons": held, "clickCount": count, "modifiers": modifiers(*mods) })));
                }
                RawEvent::MouseUp { x, y, button, count, mods } => {
                    held &= !buttons_bit(*button);
                    calls.push_back(("Input.dispatchMouseEvent", json!({ "type": "mouseReleased", "x": x, "y": y, "button": button_name(*button), "buttons": held, "clickCount": count, "modifiers": modifiers(*mods) })));
                }
                RawEvent::Wheel { x, y, dx, dy, mods } => calls.push_back(("Input.dispatchMouseEvent", json!({ "type": "mouseWheel", "x": x, "y": y, "deltaX": dx, "deltaY": dy, "modifiers": modifiers(*mods) }))),
                RawEvent::KeyDown { key, mods } => calls.push_back(("Input.dispatchKeyEvent", key_event(true, key, *mods))),
                RawEvent::KeyUp { key, mods } => calls.push_back(("Input.dispatchKeyEvent", key_event(false, key, *mods))),
            }
        }
        let wv = self.wv.clone();
        let send: SendFn<(&'static str, Value)> = Rc::new(move |(method, params), sent| cdp(&wv, method, params, Box::new(move |r| sent(r.map(|_| ())))));
        send_in_order(
            calls,
            ticket,
            send,
            Box::new(move |r| {
                done(r.map_err(|e| match e {
                    ChainError::Ownership(e) => e,
                    ChainError::Engine(e) => MiniError::new(ErrorCode::Conflict, format!("The page did not take the input: {}", clip(&e, 200))),
                }))
            }),
        );
    }

    /// `capture` with an area and format.
    pub fn capture(&self, area: CaptureArea, format: ImageFormat, quality: u8, done: Box<dyn FnOnce(MiniResult<Value>)>) {
        let wv = self.wv.clone();
        let shoot = move |clip_box: Option<Value>, beyond: bool, done: Box<dyn FnOnce(MiniResult<Value>)>| {
            let mut params = json!({ "format": if format == ImageFormat::Jpeg { "jpeg" } else { "png" }, "captureBeyondViewport": beyond });
            if format == ImageFormat::Jpeg {
                params["quality"] = json!(quality.clamp(1, 100));
            }
            if let Some(c) = clip_box {
                params["clip"] = c;
            }
            cdp(
                &wv,
                "Page.captureScreenshot",
                params,
                Box::new(move |r| {
                    done(match r {
                        Ok(v) => match v["data"].as_str() {
                            Some(data) => automation::image_dimensions_b64(format.mime(), data)
                                .map(|(w, h)| automation::capture_result(format.mime(), data.to_string(), w, h, 1.0))
                                .ok_or_else(|| MiniError::internal("The capture could not be read.")),
                            None => Err(MiniError::internal("The page returned no image.")),
                        },
                        Err(e) => Err(MiniError::internal(format!("Could not capture the page: {}", clip(&e, 200)))),
                    })
                }),
            );
        };
        match area {
            CaptureArea::Viewport => shoot(None, false, done),
            CaptureArea::Rect(b) => shoot(Some(json!({ "x": b.x, "y": b.y, "width": b.w, "height": b.h, "scale": 1 })), false, done),
            CaptureArea::FullPage => {
                let wv2 = self.wv.clone();
                cdp(
                    &wv2,
                    "Page.getLayoutMetrics",
                    json!({}),
                    Box::new(move |r| match r.ok().map(|v| (v["cssContentSize"]["width"].as_f64(), v["cssContentSize"]["height"].as_f64())) {
                        Some((Some(w), Some(h))) if w > 0.0 && h > 0.0 => shoot(Some(json!({ "x": 0, "y": 0, "width": w, "height": h.min(16_384.0), "scale": 1 })), true, done),
                        _ => done(Err(MiniError::internal("Could not measure the page."))),
                    }),
                );
            }
            // resolved to a rectangle by the caller before it gets here
            CaptureArea::Ref(_) => done(Err(err::bad_args("A ref must be resolved before capture."))),
        }
    }

    pub fn inspect(&self) -> MiniResult<()> {
        // Pages are built with DevTools off (release builds); developer mode, checked by the caller, turns them on.
        set_devtools_of(&self.wv, true);
        // SAFETY: a call on a live interface.
        unsafe { self.wv.OpenDevToolsWindow() }.map_err(|e| MiniError::internal(format!("Could not open the web inspector: {e}")))
    }

    /// Third-party cookie policy of this page (`Network.setCookieControls`); `done(false)` when the runtime refuses.
    pub fn set_policy(&self, policy: CookiePolicy, done: Box<dyn FnOnce(bool)>) {
        cdp(
            &self.wv,
            "Network.setCookieControls",
            json!({ "enableThirdPartyCookieRestriction": policy == CookiePolicy::Block, "disableThirdPartyCookieMetadata": false, "disableThirdPartyCookieHeuristics": false }),
            Box::new(move |r| done(r.is_ok())),
        );
    }
}

fn modifiers(m: Mods) -> u32 {
    (m.alt as u32) | ((m.ctrl as u32) << 1) | ((m.meta as u32) << 2) | ((m.shift as u32) << 3)
}

fn button_name(b: Button) -> &'static str {
    match b {
        Button::Left => "left",
        Button::Middle => "middle",
        Button::Right => "right",
    }
}

fn buttons_bit(b: Button) -> u32 {
    match b {
        Button::Left => 1,
        Button::Right => 2,
        Button::Middle => 4,
    }
}

fn key_event(down: bool, key: &Key, mods: Mods) -> Value {
    let mut v = json!({
        "type": if !down { "keyUp" } else if key.text.is_some() { "keyDown" } else { "rawKeyDown" },
        "modifiers": modifiers(mods),
        "key": key.key,
        "code": key.code,
        "windowsVirtualKeyCode": key.vk,
        "nativeVirtualKeyCode": key.vk,
    });
    if down {
        if let Some(t) = &key.text {
            v["text"] = json!(t);
            v["unmodifiedText"] = json!(t);
        }
    }
    v
}
