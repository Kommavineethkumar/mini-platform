//! JavaScript the desktop injects into pages, built as strings. Pure, so it is tested without a webview.
//!
//! Every script returns a JSON *string* (never a bare object): wry's macOS callback panics on values
//! that are not plain JSON (for example a `Date`), so we always hand back text we serialized ourselves.

use crate::ops::Secret;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Value};

pub const MAX_EVAL_RESULT: usize = 1024 * 1024;

/// A JavaScript string literal for `s` (JSON, plus the two line separators older engines reject). `<` is
/// escaped too, so a value (an environment name, say) can never close a `<script>` the text ends up inside.
pub fn js_string(s: &str) -> String {
    serde_json::to_string(s)
        .unwrap_or_else(|_| "\"\"".into())
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
        .replace('<', "\\u003c")
}

/// Wrap an expression so its value comes back as `{"ok":true,"v":…}` or `{"ok":false,"error":"…"}`.
pub fn eval_wrapper(expression: &str) -> String {
    format!(
        "(function(){{try{{var __r=(\n{expression}\n);return JSON.stringify({{ok:true,v:(__r===undefined?null:__r)}});}}catch(e){{return JSON.stringify({{ok:false,error:String((e&&e.message)||e)}});}}}})()"
    )
}

/// Turn what wry's callback gave us for an [`eval_wrapper`] script into the op result `{result}`.
/// `raw` is the JSON text of the string the script returned (so a JSON string containing JSON).
pub fn parse_eval_reply(raw: &str) -> MiniResult<Value> {
    if raw.trim().is_empty() {
        return Err(MiniError::invalid("The script could not run. It may have a syntax error, or the page blocked it."));
    }
    let inner: String = serde_json::from_str(raw).map_err(|_| MiniError::invalid("The script returned something that cannot be sent back."))?;
    if inner.len() > MAX_EVAL_RESULT {
        return Err(MiniError::invalid("The script's result is too large."));
    }
    let v: Value = serde_json::from_str(&inner).map_err(|_| MiniError::invalid("The script returned something that cannot be sent back."))?;
    if v.get("ok").and_then(|o| o.as_bool()) == Some(true) {
        Ok(json!({ "result": v.get("v").cloned().unwrap_or(Value::Null) }))
    } else {
        let msg = v.get("error").and_then(|e| e.as_str()).unwrap_or("The script failed.");
        Err(MiniError::invalid(format!("The script failed: {}", msg.chars().take(300).collect::<String>())))
    }
}

/// `window.find` as a fallback for in-page search (Linux, or macOS before 11).
pub fn find_script(text: &str, backwards: bool) -> String {
    eval_wrapper(&format!("window.find({}, false, {}, true, false, false, false)", js_string(text), backwards))
}

/// Fill a login form in the top frame: the password field that has focus, else the first visible
/// password field; the username goes into the nearest visible text/email field before it (or the
/// focused one). When the page only shows a username step, only that is filled.
/// Returns `{"ok":true,"v":{"user":bool,"pass":bool}}`. The secrets are embedded as string
/// literals and are not echoed back.
pub fn fill_script(username: &Secret, password: &Secret) -> String {
    let body = format!(
        r#"(function(u,p){{
  function vis(el){{ return !!(el && (el.offsetWidth||el.offsetHeight||el.getClientRects().length)) && !el.disabled && !el.readOnly; }}
  function setv(el,v){{
    var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
    if(d&&d.set){{d.set.call(el,v);}}else{{el.value=v;}}
    el.dispatchEvent(new Event('input',{{bubbles:true}}));
    el.dispatchEvent(new Event('change',{{bubbles:true}}));
  }}
  function kind(el){{ return (el.getAttribute('type')||'text').toLowerCase(); }}
  var a=document.activeElement, pw=null, user=null;
  var inputs=Array.prototype.slice.call(document.querySelectorAll('input'));
  if(a&&a.tagName==='INPUT'&&kind(a)==='password'&&vis(a)) pw=a;
  if(!pw) pw=inputs.filter(function(i){{return kind(i)==='password'&&vis(i);}})[0]||null;
  var isUser=function(i){{ var k=kind(i); return (k==='text'||k==='email'||k==='tel'||k==='search')&&vis(i); }};
  if(a&&a.tagName==='INPUT'&&isUser(a)) user=a;
  if(!user){{
    var looksLikeLogin=function(i){{ return /user|login|e-?mail|account|ident/i.test((i.name||'')+' '+(i.id||'')+' '+(i.getAttribute('autocomplete')||'')); }};
    var pool=pw?inputs.filter(function(i){{return (!pw.form||i.form===pw.form)&&isUser(i)&&(i.compareDocumentPosition(pw)&Node.DOCUMENT_POSITION_FOLLOWING);}}):inputs.filter(function(i){{return isUser(i)&&looksLikeLogin(i);}});
    user=pw?(pool[pool.length-1]||null):(pool[0]||null);
  }}
  var r={{user:false,pass:false}};
  if(user){{ setv(user,u); r.user=true; }}
  if(pw){{ setv(pw,p); r.pass=true; }}
  return JSON.stringify({{ok:true,v:r}});
}})({},{})"#,
        js_string(&username.0),
        js_string(&password.0)
    );
    body
}

/// What `fill_script` reports back, as the op result `{filled}`.
pub fn parse_fill_reply(raw: &str) -> MiniResult<Value> {
    if raw.trim().is_empty() {
        return Err(MiniError::invalid("The page could not be filled. It may still be loading."));
    }
    let inner: String = serde_json::from_str(raw).map_err(|_| MiniError::invalid("The page gave an unexpected answer."))?;
    let v: Value = serde_json::from_str(&inner).map_err(|_| MiniError::invalid("The page gave an unexpected answer."))?;
    let r = v.get("v").cloned().unwrap_or(Value::Null);
    let filled = r.get("user").and_then(|b| b.as_bool()).unwrap_or(false) || r.get("pass").and_then(|b| b.as_bool()).unwrap_or(false);
    Ok(json!({ "filled": filled }))
}

/// The initialization script of the main (shell) webview: `window.__MINI__`, the IPC nonce wrapper
/// and, outside dev mode, no context menu. Main frame only, so app iframes never see the token or
/// the nonce.
///
/// IPC: wry's frozen `window.ipc.postMessage(x)` looks up `window.webkit.messageHandlers.ipc` at
/// call time, and in WebKit that handler is reachable from every frame, so the desktop cannot tell
/// the shell from an app iframe by the message alone. This script (main frame only) shadows
/// `window.webkit.messageHandlers` in the shell's window with one whose `ipc` handler wraps each message as
/// `{"n": <nonce>, "m": <message>}`; the desktop drops messages without the per-launch nonce
/// (see [`crate::ipc::open_envelope`]).
///
/// `vibrant`: the window is glass (macOS `NSVisualEffectView` behind a transparent shell); the shell then
/// keeps its chrome transparent and paints only its cards. Also reported as `window.__MINI__.vibrant`.
pub fn shell_init_script(token: &str, host_url: &str, platform: &str, dev: bool, ipc_nonce: &str, vibrant: bool) -> String {
    shell_init_script_for(&WindowInit { window_id: crate::registry::MAIN_WINDOW, pop: false, runtime_id: MAIN_RUNTIME_PLACEHOLDER }, token, host_url, platform, dev, ipc_nonce, vibrant, &EnvInit::local())
}

/// The environment a window's shell shows: `window.__MINI__.environment` (`kind` is `"local"` or `"remote"`).
pub struct EnvInit<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub kind: &'a str,
}

impl EnvInit<'static> {
    /// The running host itself.
    pub fn local() -> EnvInit<'static> {
        EnvInit { id: crate::ipc::LOCAL_ENVIRONMENT, name: mini_host::environments::local_name(), kind: "local" }
    }
}

/// The runtime id [`shell_init_script`] gives the main window when the caller has none (tests and tools; the desktop
/// makes a real one per launch and calls [`shell_init_script_for`]).
pub const MAIN_RUNTIME_PLACEHOLDER: &str = "rt_main";

/// Which window an init script is for: `window.__MINI__.windowId` (a pop-out's shell names its frames after
/// it, so the desktop can tell which window a native page belongs in), `window.__MINI__.runtimeId` (the window's
/// runtime, made by the desktop) and the `mini-pop` class.
pub struct WindowInit<'a> {
    pub window_id: &'a str,
    pub pop: bool,
    pub runtime_id: &'a str,
}

/// [`shell_init_script`] for any window (the main window or a pop-out). Every window gets the token the same
/// way, with its own IPC nonce, and the same top-frame guard on Windows; the token is never in a URL.
/// For a remote environment `token` is the endpoint's window token and `host_url` the endpoint's URL.
#[allow(clippy::too_many_arguments)]
pub fn shell_init_script_for(win: &WindowInit<'_>, token: &str, host_url: &str, platform: &str, dev: bool, ipc_nonce: &str, vibrant: bool, env: &EnvInit<'_>) -> String {
    let mut s = format!(
        "window.__MINI__ = Object.freeze({{ token: {}, hostUrl: {}, desktop: true, platform: {}, vibrant: {}, windowId: {}, windows: true, stageResize: true, runtimeId: {}, environment: Object.freeze({{ id: {}, name: {}, kind: {} }}) }});",
        js_string(token),
        js_string(host_url),
        js_string(platform),
        vibrant,
        js_string(win.window_id),
        js_string(win.runtime_id),
        js_string(env.id),
        js_string(env.name),
        js_string(env.kind)
    );
    // Class on <html> before the first paint, so a glass window never flashes an opaque sidebar. At document
    // start the root element may not exist yet (WebView2): then it is added as soon as the parser creates it.
    s.push_str(&format!(
        "(function(c){{var add=function(){{var h=document.documentElement;if(!h)return false;h.classList.add.apply(h.classList,c);return true;}};if(!add()){{var o=new MutationObserver(function(){{if(add())o.disconnect();}});o.observe(document,{{childList:true}});}}}})([{}]);",
        ["mini-desktop".to_string(), format!("mini-{platform}")]
            .into_iter()
            .chain(vibrant.then(|| "mini-vibrant".to_string()))
            .chain(win.pop.then(|| "mini-pop".to_string()))
            .map(|c| js_string(&c))
            .collect::<Vec<_>>()
            .join(",")
    ));
    s.push_str(&ipc_nonce_script_for(platform, ipc_nonce));
    if !dev {
        s.push_str("window.addEventListener('contextmenu', function (e) { e.preventDefault(); }, true);");
    }
    if platform == "windows" {
        // WRY adds initialization scripts to every frame on Windows, whatever the builder says. The token and
        // the nonce must never reach an app's iframe: only the top-level document runs this.
        s = top_frame_only(&s);
    }
    s
}

/// Run `js` only in the top-level document. (Reading `window.top` is allowed from any frame, also a
/// sandboxed one; comparing the two references reveals nothing.)
pub fn top_frame_only(js: &str) -> String {
    format!("(function(){{if(window.top!==window.self)return;\n{js}\n}})();")
}

/// The nonce wrapper for the platform's IPC channel: WebKit's `messageHandlers.ipc`, or WebView2's
/// `chrome.webview.postMessage` (which wry's `window.ipc.postMessage` calls at call time).
pub fn ipc_nonce_script_for(platform: &str, nonce: &str) -> String {
    if platform == "windows" {
        ipc_nonce_script_webview2(nonce)
    } else {
        ipc_nonce_script(nonce)
    }
}

/// WebView2: replace `window.chrome.webview.postMessage` in the shell's realm with one that wraps each
/// message as `{"n": nonce, "m": message}`. App iframes are other realms (and cross-origin: they cannot reach
/// this one), so their messages carry no nonce and are dropped.
pub fn ipc_nonce_script_webview2(nonce: &str) -> String {
    format!(
        r#"(function(n){{
  var install = function () {{
    var w = window.chrome && window.chrome.webview;
    if (!w || typeof w.postMessage !== 'function') return false;
    var orig = w.postMessage.bind(w);
    var wrapped = function (x) {{ return orig(JSON.stringify({{ n: n, m: String(x) }})); }};
    try {{ Object.defineProperty(w, 'postMessage', {{ value: wrapped, writable: false, configurable: false }}); return true; }} catch (e) {{}}
    try {{ w.postMessage = wrapped; }} catch (e) {{}}
    return true;
  }};
  if (!install()) document.addEventListener('DOMContentLoaded', install, {{ once: true }});
}})({});"#,
        js_string(nonce)
    )
}

/// See [`shell_init_script`]. The wrapper goes on `UserMessageHandler.prototype.postMessage` of the shell's
/// own realm: WebKit may hand out a fresh `window.webkit.messageHandlers` namespace (after a garbage
/// collection), so patching that object alone silently stops working after a while. App iframes are other
/// realms and keep the unwrapped prototype, so their messages still lack the nonce.
pub fn ipc_nonce_script(nonce: &str) -> String {
    format!(
        r#"(function(n){{
  var w = window.webkit, mh = w && w.messageHandlers, h = mh && mh.ipc;
  if (!h) return;
  var wrap = function (post) {{ return function (x) {{ return post.call(this, JSON.stringify({{ n: n, m: String(x) }})); }}; }};
  var proto = Object.getPrototypeOf(h), orig = proto && proto.postMessage;
  if (typeof orig === 'function') {{
    try {{ Object.defineProperty(proto, 'postMessage', {{ value: wrap(orig), writable: false, configurable: false }}); return; }} catch (e) {{}}
  }}
  // Fallback: shadow this namespace's handler.
  var ipc = Object.freeze({{ postMessage: wrap(h.postMessage.bind(h)) }});
  try {{ Object.defineProperty(mh, 'ipc', {{ value: ipc, writable: false, configurable: false }}); }} catch (e) {{}}
}})({});"#,
        js_string(nonce)
    )
}

/// Hand occlusion snapshots (or the end of occlusion) to the shell: `window.__MINI_SHELL__.occlusion(msg)`.
/// `msg` is `{seq, pages:[{id,x,y,w,h,png}], done?}` (CONTRACT § 5). JSON is valid JavaScript, and the
/// separators older engines reject in string literals are escaped.
pub fn occlusion_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.occlusion && window.__MINI_SHELL__.occlusion({})", js_json(msg))
}

/// A page moved while occluded: `window.__MINI_SHELL__.occlusionMove({seq, id, x, y, w, h})`.
pub fn occlusion_move_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.occlusionMove && window.__MINI_SHELL__.occlusionMove({})", js_json(msg))
}

fn js_json(v: &Value) -> String {
    v.to_string().replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")
}

/// The answer to a `window.open` request, to the shell that asked: `window.__MINI_SHELL__.windowResult(msg)`
/// with `{nonce, ok, windowId?, reused?, error?}`.
pub fn window_result_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.windowResult && window.__MINI_SHELL__.windowResult({})", js_json(msg))
}

/// The answer to an `environment.switch`, to the shell that asked: `window.__MINI_SHELL__.environmentResult(msg)`
/// with `{ok, code?, message?}`.
pub fn environment_result_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.environmentResult && window.__MINI_SHELL__.environmentResult({})", js_json(msg))
}

/// The open pop-outs, to a shell: `window.__MINI_SHELL__.windows([{id, appId, viewId, runtimeId, title}], {mainVisible, primary})`,
/// one row per view a window shows. Shells use the list to decide which window answers an app's UI-handled actions (the
/// pop-out that shows the app, else the main window), and `meta` to know whether the main window is on screen and which
/// window was focused last. A shell that takes one argument ignores the second.
pub fn windows_script(list: &Value, meta: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.windows && window.__MINI_SHELL__.windows({}, {})", js_json(list), js_json(meta))
}

/// Proximity to another window: `window.__MINI_SHELL__.magnet({role, peer, peerTitle, side, gap, armed?})`, or `null`
/// when the windows are no longer near.
pub fn magnet_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.magnet && window.__MINI_SHELL__.magnet({})", js_json(msg))
}

/// Views arriving from another window: `window.__MINI_SHELL__.runtimeAbsorb({from, edge, nonce, views})`. The shell
/// answers with `runtime.absorbed`.
pub fn runtime_absorb_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeAbsorb && window.__MINI_SHELL__.runtimeAbsorb({})", js_json(msg))
}

/// What became of a `runtime.send`, to the shell that sent it: `window.__MINI_SHELL__.runtimeSent({nonce, accepted, reason?})`.
pub fn runtime_sent_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeSent && window.__MINI_SHELL__.runtimeSent({})", js_json(msg))
}

/// Another window asked for everything this one holds (`runtime.pull`): `window.__MINI_SHELL__.runtimeSendAll({to, edge})`.
/// The shell then sends its views with the normal `runtime.send`.
pub fn runtime_send_all_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeSendAll && window.__MINI_SHELL__.runtimeSendAll({})", js_json(msg))
}

/// A pop-out asked to go back: the main window's shell opens its view again, `window.__MINI_SHELL__.popBack(msg)`
/// with `{appId, viewId, params?}`.
pub fn pop_back_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.popBack && window.__MINI_SHELL__.popBack({})", js_json(msg))
}

/// Deliver warm `params` to an already-open pop-out window (`window.__MINI_SHELL__.popParams(params)`).
pub fn pop_params_script(params: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.popParams && window.__MINI_SHELL__.popParams({})", js_json(params))
}

/// The hook the shell exposes for native menu commands.
pub fn shell_command_script(name: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.command && window.__MINI_SHELL__.command({})", js_string(name))
}

/// Update the shell's selected view on every press. Only menu dismissal is debounced.
pub fn native_page_press_script(instance: &str, dismiss: bool) -> String {
    let mut script = format!("window.__MINI_SHELL__?.nativePageFocus?.({})", js_string(instance));
    if dismiss {
        script.push_str("; ");
        script.push_str(&hook_script("nativeClick"));
    }
    script
}

/// The window lost the keyboard: `window.__MINI_SHELL__.windowBlur()` closes the shell's open pop-up menus.
pub fn window_blur_script() -> String {
    hook_script("windowBlur")
}

/// `window.__MINI_SHELL__.<name>()`, guarded, with one debug line (visible with `MINI_WEBVIEW_CONSOLE=1`) so that
/// `tools/desktop-check.sh` and a person reading the console can count how often the desktop calls the shell.
fn hook_script(name: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.{name} && (console.debug(\"[mini] shell hook {name}\"), window.__MINI_SHELL__.{name}())")
}

/// A system-wide shortcut went down or up: `window.__MINI_SHELL__.shortcut(name, "down" | "up")`.
pub fn shortcut_script(name: &str, phase: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.shortcut && window.__MINI_SHELL__.shortcut({}, {})", js_string(name), js_string(phase))
}

/// The answer to `shortcut.register`: `window.__MINI_SHELL__.shortcutResult({name, ok, reason?})`.
pub fn shortcut_result_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.shortcutResult && window.__MINI_SHELL__.shortcutResult({})", js_json(msg))
}

/// Whether system-wide shortcuts can work in this session: `window.__MINI_SHELL__.globalShortcuts({supported, reason?})`.
pub fn global_shortcuts_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.globalShortcuts && window.__MINI_SHELL__.globalShortcuts({})", js_json(msg))
}

/// Notify the floating palette window when shown or hidden: `window.__MINI_SHELL__.paletteShown({shown, locked})`.
pub fn palette_shown_script(shown: bool, locked: bool) -> String {
    let msg = json!({ "shown": shown, "locked": locked });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.paletteShown && window.__MINI_SHELL__.paletteShown({})", js_json(&msg))
}

/// Dispatch an action selected in the floating palette into the main shell: `window.__MINI_SHELL__.paletteDispatch(payload)`.
pub fn palette_dispatch_script(payload: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.paletteDispatch && window.__MINI_SHELL__.paletteDispatch({})", js_json(payload))
}

/// Push clipboard history entries to the floating palette / shell: `window.__MINI_SHELL__.clipboardHistory(list)`.
pub fn clipboard_history_script(entries: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.clipboardHistory && window.__MINI_SHELL__.clipboardHistory({})", js_json(entries))
}

/// Push installed OS applications list to the floating palette / shell: `window.__MINI_SHELL__.systemApps(list)`.
pub fn system_apps_script(apps: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.systemApps && window.__MINI_SHELL__.systemApps({})", js_json(apps))
}

/// Hand the glance model to a presenter (menu bar popover, notch island): `window.__MINI_SHELL__.glance(model)`.
pub fn glance_script(model: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glance && window.__MINI_SHELL__.glance({})", js_json(model))
}

/// Hand a presenter's press to the main shell, which performs it: `window.__MINI_SHELL__.glanceDispatch({from, id, act})`.
pub fn glance_dispatch_script(from: &str, id: &str, act: &Value) -> String {
    let msg = json!({ "from": from, "id": id, "act": act });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glanceDispatch && window.__MINI_SHELL__.glanceDispatch({})", js_json(&msg))
}

/// The main shell's answer to a press, for the presenter that asked: `window.__MINI_SHELL__.glanceResult({id, ok, message?})`.
pub fn glance_result_script(id: &str, ok: bool, message: Option<&str>) -> String {
    let mut msg = json!({ "id": id, "ok": ok });
    if let Some(m) = message {
        msg["message"] = json!(m);
    }
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glanceResult && window.__MINI_SHELL__.glanceResult({})", js_json(&msg))
}

/// Tell the main shell whether the menu bar popover is on screen, and (`resend`) that native has no model to show yet:
/// `window.__MINI_SHELL__.glanceWatch({open, resend?})`.
pub fn glance_watch_script(open: bool, resend: bool) -> String {
    let mut msg = json!({ "open": open });
    if resend {
        msg["resend"] = json!(true);
    }
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glanceWatch && window.__MINI_SHELL__.glanceWatch({})", js_json(&msg))
}

/// Tell the island page its shape: whether it sits in a notch, how tall the notch is, and whether it is expanded.
/// `window.__MINI_SHELL__.islandShape({notch, safeTop, expanded})`.
pub fn island_shape_script(notch: bool, safe_top: f64, expanded: bool) -> String {
    let msg = json!({ "notch": notch, "safeTop": safe_top, "expanded": expanded });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.islandShape && window.__MINI_SHELL__.islandShape({})", js_json(&msg))
}

/// Notify the menu bar popover of visibility and latest background glance snapshot.
pub fn menubar_shown_script(shown: bool, snapshot: &Value) -> String {
    let msg = json!({ "shown": shown, "snapshot": snapshot });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.menubarShown && window.__MINI_SHELL__.menubarShown({})", js_json(&msg))
}

/// Trigger a dynamic focused-app command from the native macOS App Menu.
pub fn app_menu_command_script(command_id: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.appMenuCommand && window.__MINI_SHELL__.appMenuCommand({})", js_string(command_id))
}

/// Injected at document start into every frame of a window bound to another computer's shell: page script gets
/// no clipboard. `Clipboard.prototype` read/readText/write/writeText reject with `NotAllowedError` (as a denied
/// permission would) and `document.execCommand("copy"|"cut"|"paste")` returns false; both are fixed in place
/// (non-writable, non-configurable) so the page cannot put the originals back. WebKit runs no user script in
/// `about:blank`/`srcdoc`/`blob:` frames, each a fresh realm with clipboard originals of its own, so the guard
/// also guards every same-origin frame it can reach before the page gets it: through `contentWindow`/
/// `contentDocument`/`frames`/`length`, after DOM insertion, after `window.open`, and from a mutation observer
/// for frames the parser inserts. The person's own copy/cut/paste (keys, Edit menu) are native actions and their
/// DOM events are untouched: nothing here listens to, cancels or swallows them.
pub const CLIPBOARD_GUARD: &str = r#"(function () {
  "use strict";
  var O = Object, define = O.defineProperty, describe = O.getOwnPropertyDescriptor, create = O.create;
  var keys = O.keys, apply = Reflect.apply, Str = String, lower = Str.prototype.toLowerCase;
  var PromiseC = Promise, reject = Promise.reject, DOMEx = DOMException;
  var seen = new WeakSet(), seenAdd = WeakSet.prototype.add, seenHas = WeakSet.prototype.has;
  var CLIPBOARD = ["read", "readText", "write", "writeText"];
  var REFUSED = ["copy", "cut", "paste"];
  var INSERTS = {
    "Node": ["appendChild", "insertBefore", "replaceChild"],
    "Element": ["append", "prepend", "before", "after", "replaceWith", "replaceChildren", "insertAdjacentElement", "insertAdjacentHTML", "setHTMLUnsafe"],
    "CharacterData": ["before", "after", "replaceWith"],
    "DocumentType": ["before", "after", "replaceWith"],
    "Document": ["append", "prepend", "replaceChildren", "write", "writeln"],
    "DocumentFragment": ["append", "prepend", "replaceChildren"],
    "ShadowRoot": ["setHTMLUnsafe"],
    "Range": ["insertNode", "surroundContents"]
  };
  var HTML_SETTERS = { "Element": ["innerHTML", "outerHTML"], "ShadowRoot": ["innerHTML"], "HTMLElement": ["innerText", "outerText"] };
  var FRAMES = ["HTMLIFrameElement", "HTMLFrameElement", "HTMLObjectElement"];

  // A descriptor with no prototype: nothing the page puts on `Object.prototype` (a `get`, a `writable`) changes it.
  function descriptor(fields) {
    var d = create(null), names = keys(fields);
    for (var i = 0; i < names.length; i++) d[names[i]] = fields[names[i]];
    return d;
  }
  function fixValue(target, name, value) {
    try { define(target, name, descriptor({ value: value, writable: false, enumerable: false, configurable: false })); } catch (e) {}
  }
  function fixAccessor(target, name, get, set) {
    try { define(target, name, descriptor({ get: get, set: set, enumerable: true, configurable: false })); } catch (e) {}
  }
  function refuse() {
    return apply(reject, PromiseC, [new DOMEx("Clipboard access is not available in a remote window", "NotAllowedError")]);
  }

  // Every same-origin child frame of `w`, at any depth. A cross-origin one throws and is skipped: it is a
  // document of its own that WebKit gives the guard to as a user script. A sweep reads `length`, whose getter
  // sweeps: `busy` keeps that from recursing.
  var busy = false;
  function sweepAll(w) {
    if (busy) return;
    busy = true;
    try { sweep(w, 0); } finally { busy = false; }
  }
  function sweep(w, depth) {
    if (depth > 32) return;
    var n = 0;
    try { n = w.length; } catch (e) { return; }
    for (var i = 0; i < n; i++) {
      try { guard(w[i]); sweep(w[i], depth + 1); } catch (e) {}
    }
  }
  function sweepFrom(node) {
    try {
      var d = node && (node.ownerDocument || node), w = d && d.defaultView;
      if (w) sweepAll(w);
    } catch (e) {}
  }

  function wrapInsert(proto, name) {
    var d = describe(proto, name);
    if (!d || typeof d.value !== "function") return;
    var original = d.value;
    fixValue(proto, name, function () {
      try { return apply(original, this, arguments); } finally { sweepFrom(this); }
    });
  }
  function wrapSetter(proto, name) {
    var d = describe(proto, name);
    if (!d || typeof d.set !== "function") return;
    var get = d.get, set = d.set;
    fixAccessor(proto, name, get, function (v) {
      try { return apply(set, this, [v]); } finally { sweepFrom(this); }
    });
  }
  function wrapFrameGetter(proto, name) {
    var d = describe(proto, name);
    if (!d || typeof d.get !== "function") return;
    var get = d.get;
    fixAccessor(proto, name, function () {
      var v = apply(get, this, []);
      try { if (v) guard(name === "contentDocument" ? v.defaultView : v); } catch (e) {}
      return v;
    }, d.set);
  }
  function wrapWindowGetter(w, name) {
    var d = describe(w, name) || (w.Window && describe(w.Window.prototype, name));
    if (!d || typeof d.get !== "function") return;
    var get = d.get;
    fixAccessor(w, name, function () { sweepAll(w); return apply(get, this, []); }, d.set);
  }

  function guard(w) {
    if (!w || apply(seenHas, seen, [w])) return;
    apply(seenAdd, seen, [w]);
    try {
      var C = w["Clipboard"];
      if (C && C.prototype) {
        for (var i = 0; i < CLIPBOARD.length; i++) {
          if (describe(C.prototype, CLIPBOARD[i])) fixValue(C.prototype, CLIPBOARD[i], function () { return refuse(); });
        }
      }
      var D = w.Document;
      var exec = D && describe(D.prototype, "execCommand");
      if (exec && typeof exec.value === "function") {
        var original = exec.value;
        fixValue(D.prototype, "execCommand", function execCommand(command) {
          var c = apply(lower, Str(command), []);
          for (var j = 0; j < REFUSED.length; j++) if (c === REFUSED[j]) return false;
          return apply(original, this, arguments);
        });
      }
      for (var k = 0; k < FRAMES.length; k++) {
        var F = w[FRAMES[k]];
        if (!F || !F.prototype) continue;
        wrapFrameGetter(F.prototype, "contentWindow");
        wrapFrameGetter(F.prototype, "contentDocument");
      }
      var types = keys(INSERTS);
      for (var t = 0; t < types.length; t++) {
        var T = w[types[t]];
        if (!T || !T.prototype) continue;
        for (var m = 0; m < INSERTS[types[t]].length; m++) wrapInsert(T.prototype, INSERTS[types[t]][m]);
      }
      var setters = keys(HTML_SETTERS);
      for (var s = 0; s < setters.length; s++) {
        var S = w[setters[s]];
        if (!S || !S.prototype) continue;
        for (var p = 0; p < HTML_SETTERS[setters[s]].length; p++) wrapSetter(S.prototype, HTML_SETTERS[setters[s]][p]);
      }
      wrapWindowGetter(w, "frames");
      wrapWindowGetter(w, "length");
      var open = describe(w, "open") || (w.Window && describe(w.Window.prototype, "open"));
      if (open && typeof open.value === "function") {
        var openWindow = open.value;
        fixValue(w, "open", function () {
          var opened = apply(openWindow, this, arguments);
          try { guard(opened); } catch (e) {}
          return opened;
        });
      }
      // Frames the parser inserts: guarded at the next microtask, and on any earlier reach above.
      var MO = w.MutationObserver;
      if (MO && w.document) new MO(function () { sweepAll(w); }).observe(w.document, { childList: true, subtree: true });
    } catch (e) {}
    sweepAll(w);
  }

  guard(window);
})();
"#;

#[cfg(test)]
mod tests {
    use super::*;

    // The guard is not executed here (the crate has no JavaScript engine): this checks that it covers every API
    // of the rule, the way it installs itself, and that it leaves the person's own copy/paste events alone.
    #[test]
    fn the_clipboard_guard_names_every_api_in_the_rule() {
        let g = CLIPBOARD_GUARD;
        for api in ["read", "readText", "write", "writeText", "Clipboard", "execCommand", "copy", "cut", "paste"] {
            assert!(g.contains(&format!("\"{api}\"")), "{api}");
        }
        // Prototypes, not instances; fixed in place; refused like a denied permission.
        assert!(g.contains("prototype") && g.contains("Document"), "patches the prototypes");
        assert!(g.contains("writable: false") && g.contains("configurable: false"), "cannot be put back");
        assert!(g.contains("NotAllowedError"), "rejects like a denied permission");
        // Descriptors have no prototype, so a page that patches `Object.prototype` cannot turn them into others.
        assert!(g.contains("create(null)"), "{g}");
        // Child frames are guarded as soon as they can be reached.
        assert!(g.contains("contentWindow") && g.contains("frames"), "guards child frames");
        // The person's own copy/cut/paste events are never cancelled or swallowed.
        assert!(!g.contains("preventDefault") && !g.contains("stopPropagation") && !g.contains("addEventListener"), "{g}");
        // Runs once per realm, and every guarded call goes through functions captured before the page runs.
        assert!(g.starts_with("(function () {") && g.trim_end().ends_with("})();"), "{g}");
    }

    #[test]
    fn menu_hooks_are_guarded_calls_of_the_shells_hooks() {
        for (script, name) in [(hook_script("nativeClick"), "nativeClick"), (window_blur_script(), "windowBlur")] {
            assert!(script.starts_with(&format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.{name} && (")), "{script}");
            assert!(script.ends_with(&format!("window.__MINI_SHELL__.{name}())")), "{script}");
            assert_eq!(script.matches(&format!("{name}(")).count(), 1, "one call: {script}");
        }
    }

    #[test]
    fn each_press_selects_its_owner_even_when_menu_dismissal_is_debounced() {
        let owner = "pop_win_2.view_b";
        let focus = format!("window.__MINI_SHELL__?.nativePageFocus?.({})", js_string(owner));
        assert_eq!(native_page_press_script(owner, false), focus);
        assert_eq!(native_page_press_script(owner, true), format!("{focus}; {}", hook_script("nativeClick")));
    }

    #[test]
    fn js_strings_are_safe_literals() {
        assert_eq!(js_string("a\"b\\c\n"), "\"a\\\"b\\\\c\\n\"");
        let s = js_string("x\u{2028}y\u{2029}z</script>");
        assert!(!s.contains('\u{2028}') && !s.contains('\u{2029}'));
        assert!(s.contains("\\u2028") && s.contains("\\u2029"));
    }

    #[test]
    fn eval_wrapper_embeds_the_script_and_survives_trailing_comments() {
        let w = eval_wrapper("document.title // trailing");
        assert!(w.contains("document.title // trailing\n)"));
        assert!(w.starts_with("(function(){try{"));
    }

    #[test]
    fn eval_replies_are_decoded() {
        // what wry hands back: JSON text of the string the script returned
        let ok = serde_json::to_string(&r#"{"ok":true,"v":{"a":[1,2]}}"#).unwrap();
        assert_eq!(parse_eval_reply(&ok).unwrap(), json!({"result": {"a": [1, 2]}}));
        let null = serde_json::to_string(r#"{"ok":true,"v":null}"#).unwrap();
        assert_eq!(parse_eval_reply(&null).unwrap(), json!({"result": null}));
        let err = serde_json::to_string(r#"{"ok":false,"error":"boom"}"#).unwrap();
        let e = parse_eval_reply(&err).unwrap_err();
        assert!(e.message.contains("boom"));
        // empty means the script did not run at all (syntax error / blocked)
        assert!(parse_eval_reply("").is_err());
        assert!(parse_eval_reply("not json").is_err());
    }

    #[test]
    fn fill_script_embeds_secrets_as_literals_only() {
        let s = fill_script(&Secret("me\"; alert(1); \"".into()), &Secret("p\u{2028}w".into()));
        // quotes are escaped, so the injected text stays inside the literal
        assert!(s.contains(r#"\"; alert(1); \""#));
        assert!(!s.contains('\u{2028}'));
        assert!(s.ends_with(")"));
    }

    #[test]
    fn fill_reply_never_echoes_values() {
        let raw = serde_json::to_string(r#"{"ok":true,"v":{"user":true,"pass":true}}"#).unwrap();
        assert_eq!(parse_fill_reply(&raw).unwrap(), json!({"filled": true}));
        let none = serde_json::to_string(r#"{"ok":true,"v":{"user":false,"pass":false}}"#).unwrap();
        assert_eq!(parse_fill_reply(&none).unwrap(), json!({"filled": false}));
        assert!(parse_fill_reply("").is_err());
    }

    #[test]
    fn shell_init_script_sets_the_global_and_gates_the_context_menu() {
        let prod = shell_init_script("msh_abc", "http://127.0.0.1:7410", "macos", false, "nonce123", true);
        assert!(prod.contains("window.__MINI__ = Object.freeze({ token: \"msh_abc\", hostUrl: \"http://127.0.0.1:7410\", desktop: true, platform: \"macos\", vibrant: true, windowId: \"main\", windows: true, stageResize: true, runtimeId: \"rt_main\", environment: Object.freeze({ id: \"local\", "));
        assert!(prod.contains(", kind: \"local\" }) });"));
        assert!(prod.contains("contextmenu"));
        assert!(prod.contains("mini-vibrant") && prod.contains("\"mini-macos\""));
        let dev = shell_init_script("t", "h", "linux", true, "nonce123", false);
        assert!(!dev.contains("contextmenu"));
        assert!(!dev.contains("mini-vibrant") && dev.contains("vibrant: false"));
        // the IPC wrapper carries the nonce
        assert!(prod.contains("\"nonce123\"") && prod.contains("messageHandlers"));
        // not wrapped in the top-frame guard on the platforms whose scripts are main-frame only
        assert!(!prod.contains("window.top"));
    }

    #[test]
    fn windows_script_runs_in_the_top_frame_only_and_wraps_webview2_ipc() {
        let s = shell_init_script("msh_abc", "http://127.0.0.1:7410", "windows", false, "nonce123", true);
        // WRY puts initialization scripts into every frame on Windows: the guard keeps the token out of app iframes
        assert!(s.starts_with("(function(){if(window.top!==window.self)return;"), "{s}");
        assert!(s.ends_with("})();"));
        assert!(s.contains("platform: \"windows\"") && s.contains("\"mini-windows\"") && s.contains("\"mini-vibrant\""));
        // the nonce goes onto WebView2's channel, not WebKit's
        assert!(s.contains("chrome.webview") && s.contains("\"nonce123\""));
        assert!(!s.contains("messageHandlers"));
        let plain = shell_init_script("t", "h", "windows", true, "n", false);
        assert!(!plain.contains("mini-vibrant") && !plain.contains("contextmenu"));
        // the other platforms keep WebKit's channel
        assert!(ipc_nonce_script_for("macos", "n1").contains("messageHandlers"));
        assert!(ipc_nonce_script_for("linux", "n1").contains("messageHandlers"));
        assert!(ipc_nonce_script_for("windows", "n1").contains("chrome.webview"));
    }

    #[test]
    fn root_classes_wait_for_the_document_element() {
        let s = shell_init_script("t", "h", "linux", false, "n", false);
        assert!(s.contains("MutationObserver") && s.contains("\"mini-desktop\",\"mini-linux\""));
    }

    #[test]
    fn occlusion_scripts_call_the_shell_hooks_with_json() {
        let s = occlusion_script(&json!({"seq": 2, "pages": [{"id": "wv_1", "x": 1, "y": 2, "w": 3, "h": 4, "png": "iVBO\u{2028}"}]}));
        assert!(s.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.occlusion && window.__MINI_SHELL__.occlusion({"));
        assert!(s.contains("\"seq\":2") && !s.contains('\u{2028}'));
        let m = occlusion_move_script(&json!({"seq": 2, "id": "wv_1", "x": 5, "y": 6, "w": 7, "h": 8}));
        assert!(m.contains("occlusionMove({") && m.contains("\"id\":\"wv_1\""));
    }

    #[test]
    fn shortcut_scripts_call_the_shell_hooks() {
        assert_eq!(shortcut_script("voice", "down"), "window.__MINI_SHELL__ && window.__MINI_SHELL__.shortcut && window.__MINI_SHELL__.shortcut(\"voice\", \"down\")");
        let r = shortcut_result_script(&json!({"name": "voice", "ok": false, "reason": "taken \u{2028}"}));
        assert!(r.contains("shortcutResult({") && r.contains("\"ok\":false") && !r.contains('\u{2028}'));
        assert!(global_shortcuts_script(&json!({"supported": false, "reason": "x"})).contains("globalShortcuts({"));
    }

    #[test]
    fn shell_command_uses_the_documented_hook() {
        assert_eq!(
            shell_command_script("toggleSidebar"),
            "window.__MINI_SHELL__ && window.__MINI_SHELL__.command && window.__MINI_SHELL__.command(\"toggleSidebar\")"
        );
    }

    #[test]
    fn menu_accelerator_commands_are_dotted_shell_commands() {
        // The View menu's "Edit Layout…" (⇧⌘E) and "Appearance & Layout…" (⇧⌘L) call these by name; a dot or a quote must stay a plain string.
        for name in ["layoutEdit.toggle", "quickStyle.toggle"] {
            assert_eq!(shell_command_script(name), format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.command && window.__MINI_SHELL__.command(\"{name}\")"));
        }
    }

    #[test]
    fn pop_out_windows_get_their_own_id_class_and_nonce() {
        let pop = shell_init_script_for(&WindowInit { window_id: "win_2", pop: true, runtime_id: "rt_0a1b2c3d4e" }, "msh_abc", "http://127.0.0.1:7410", "linux", false, "nonce-pop", false, &EnvInit::local());
        assert!(pop.contains("windowId: \"win_2\", windows: true, stageResize: true, runtimeId: \"rt_0a1b2c3d4e\", environment: "));
        assert!(pop.contains("\"mini-desktop\",\"mini-linux\",\"mini-pop\""));
        assert!(pop.contains("\"nonce-pop\"") && pop.contains("msh_abc"));
        let main = shell_init_script("msh_abc", "http://127.0.0.1:7410", "linux", false, "n", false);
        assert!(main.contains("windowId: \"main\"") && !main.contains("mini-pop"));
        // on Windows the pop-out is guarded against app iframes exactly like the main window
        let win = shell_init_script_for(&WindowInit { window_id: "win_2", pop: true, runtime_id: "rt_0a1b2c3d4e" }, "t", "h", "windows", false, "n", true, &EnvInit::local());
        assert!(win.starts_with("(function(){if(window.top!==window.self)return;") && win.contains("mini-pop"));
        // a window id is data, not code
        let odd = shell_init_script_for(&WindowInit { window_id: "x\"});alert(1);({\"", pop: true, runtime_id: "y\"});alert(2);({\"" }, "t", "h", "linux", false, "n", false, &EnvInit::local());
        assert!(!odd.contains("x\"});alert") && !odd.contains("y\"});alert"));
    }

    #[test]
    fn init_script_carries_the_environment_and_the_given_token_and_host_url() {
        let env = EnvInit { id: "env_0123456789ab", name: "Studio Mini", kind: "remote" };
        let s = shell_init_script_for(&WindowInit { window_id: "main", pop: false, runtime_id: "rt_1" }, "wtok_remote", "http://127.0.0.1:53111", "macos", false, "n", false, &env);
        assert!(s.contains("token: \"wtok_remote\""), "{s}");
        assert!(s.contains("hostUrl: \"http://127.0.0.1:53111\""), "{s}");
        assert!(s.contains("environment: Object.freeze({ id: \"env_0123456789ab\", name: \"Studio Mini\", kind: \"remote\" })"), "{s}");
        let local = shell_init_script("msh_abc", "http://127.0.0.1:7410", "linux", false, "n", false);
        assert!(local.contains("id: \"local\"") && local.contains("kind: \"local\""), "{local}");
    }

    #[test]
    fn environment_names_are_escaped_in_the_init_script() {
        let env = EnvInit { id: "env_0123456789ab", name: "</script><script>alert(1)//\"", kind: "remote" };
        let s = shell_init_script_for(&WindowInit { window_id: "main", pop: false, runtime_id: "rt_1" }, "t", "h", "linux", false, "n", false, &env);
        assert!(!s.contains("</script>"), "{s}");
        let quote = EnvInit { id: "env_0123456789ab", name: "a\"}),alert(1),({\"", kind: "remote" };
        let q = shell_init_script_for(&WindowInit { window_id: "main", pop: false, runtime_id: "rt_1" }, "t", "h", "linux", false, "n", false, &quote);
        assert!(!q.contains("a\"}),alert"), "{q}");
    }

    #[test]
    fn magnet_and_runtime_scripts_call_the_shell_hooks_with_safe_json() {
        let odd = "a\u{2028}b\u{2029}c";
        let m = magnet_script(&json!({"role": "source", "peer": "main", "peerTitle": odd, "side": "right", "gap": 12.5, "armed": true}));
        assert!(m.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.magnet && window.__MINI_SHELL__.magnet({"), "{m}");
        assert!(m.contains("\"armed\":true") && m.contains("\"gap\":12.5"));
        assert_eq!(magnet_script(&Value::Null), "window.__MINI_SHELL__ && window.__MINI_SHELL__.magnet && window.__MINI_SHELL__.magnet(null)");
        let a = runtime_absorb_script(&json!({"from": "win_2", "edge": "right", "nonce": "s-1", "views": [{"appId": "a", "viewId": "v", "params": {"t": odd}}]}));
        assert!(a.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeAbsorb && window.__MINI_SHELL__.runtimeAbsorb({"), "{a}");
        assert!(a.contains("\"from\":\"win_2\"") && a.contains("\"nonce\":\"s-1\""));
        let s = runtime_sent_script(&json!({"nonce": "s-1", "accepted": [0, 1], "reason": odd}));
        assert!(s.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeSent && window.__MINI_SHELL__.runtimeSent({"), "{s}");
        assert!(s.contains("\"accepted\":[0,1]"));
        let p = runtime_send_all_script(&json!({"to": "main", "edge": "auto", "note": odd}));
        assert!(p.contains("runtimeSendAll({") && p.contains("\"to\":\"main\""));
        // the separators older engines reject in literals are escaped, exactly as `js_json` does everywhere
        for script in [m, a, s, p] {
            assert!(!script.contains('\u{2028}') && !script.contains('\u{2029}'), "{script}");
            assert!(script.contains("a\\u2028b\\u2029c"), "{script}");
        }
    }

    #[test]
    fn window_hooks_call_the_shell_with_json() {
        let r = window_result_script(&json!({"nonce": "w1", "ok": false, "error": "no\u{2028}pe"}));
        assert!(r.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.windowResult && window.__MINI_SHELL__.windowResult({"));
        assert!(r.contains("\"nonce\":\"w1\"") && !r.contains('\u{2028}'));
        let e = environment_result_script(&json!({"ok": false, "code": "port_in_use", "message": "</script>\u{2028}"}));
        assert!(e.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.environmentResult && window.__MINI_SHELL__.environmentResult({"));
        assert!(e.contains("\"code\":\"port_in_use\"") && !e.contains('\u{2028}'));
        let w = windows_script(&json!([{"id": "win_1", "appId": "dev.mini.notes", "viewId": "main", "title": "a\u{2029}b"}]), &json!({"mainVisible": false, "primary": "win_1"}));
        assert!(w.contains("windows([{") && w.contains("\"id\":\"win_1\"") && !w.contains('\u{2029}'));
        // the list stays the first argument (a shell that takes one argument still works); the facts follow
        assert!(w.ends_with("}], {\"mainVisible\":false,\"primary\":\"win_1\"})"), "{w}");
        let b = pop_back_script(&json!({"appId": "dev.mini.notes", "viewId": "main"}));
        assert!(b.contains("popBack({") && b.contains("\"appId\":\"dev.mini.notes\""));
        let p = pop_params_script(&json!({"tabId": "t1", "routedTo": "pop_win_2"}));
        assert!(p.contains("popParams({") && p.contains("\"tabId\":\"t1\""));
    }

    #[test]
    fn glance_scripts_call_the_shell_hooks_and_escape_their_payloads() {
        // Evaluated in the page, never written into an HTML <script>, so the line separators are what must not survive.
        let hostile = "a\"b\\c\u{2028}\u{2029}";
        let model = glance_script(&json!({ "v": 1, "requests": [{ "title": hostile }] }));
        assert!(model.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.glance && window.__MINI_SHELL__.glance({"));
        let dispatch = glance_dispatch_script("menubar", "g1", &json!({ "kind": "decide", "id": hostile, "decision": "allow" }));
        assert!(dispatch.contains("glanceDispatch({") && dispatch.contains("\"from\":\"menubar\"") && dispatch.contains("\"id\":\"g1\""));
        let result = glance_result_script("g1", false, Some(hostile));
        assert!(result.contains("glanceResult({") && result.contains("\"ok\":false"));
        for script in [&model, &dispatch, &result] {
            assert!(!script.contains('\u{2028}') && !script.contains('\u{2029}'), "{script}");
            assert!(script.contains("a\\\"b\\\\c"), "quotes and backslashes stay inside the string: {script}");
        }
        assert!(!glance_result_script("g1", true, None).contains("message"));
        assert_eq!(glance_watch_script(true, false), "window.__MINI_SHELL__ && window.__MINI_SHELL__.glanceWatch && window.__MINI_SHELL__.glanceWatch({\"open\":true})");
        let resend = glance_watch_script(false, true);
        assert!(resend.contains("\"open\":false") && resend.contains("\"resend\":true"));
    }

    #[test]
    fn palette_menubar_and_app_menu_scripts_call_the_shell_hooks() {
        let shown = palette_shown_script(true, false);
        assert!(shown.contains("paletteShown({") && shown.contains("\"shown\":true") && shown.contains("\"locked\":false"));
        let dispatch = palette_dispatch_script(&json!({"kind": "open", "appId": "dev.mini.notes\u{2028}"}));
        assert!(dispatch.contains("paletteDispatch({") && !dispatch.contains('\u{2028}'));
        let cb = clipboard_history_script(&json!([{"id": "cb_1", "text": "hello\u{2029}"}]));
        assert!(cb.contains("clipboardHistory([") && !cb.contains('\u{2029}'));
        let apps = system_apps_script(&json!([{"name": "Safari", "path": "/Applications/Safari.app", "category": "Applications"}]));
        assert!(apps.contains("systemApps([") && apps.contains("\"Safari\""));
        let mb = menubar_shown_script(true, &json!({"locked": false}));
        assert!(mb.contains("menubarShown({") && mb.contains("\"shown\":true"));
        let cmd = app_menu_command_script("newTab");
        assert_eq!(cmd, "window.__MINI_SHELL__ && window.__MINI_SHELL__.appMenuCommand && window.__MINI_SHELL__.appMenuCommand(\"newTab\")");
    }
}
