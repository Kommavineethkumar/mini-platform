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

/// `create {startGround}`: the page stands behind this ground until its app has looked at it (or for a moment, if none does).
/// `ground` is a `#rrggbb` checked by `ops.rs`.
pub fn dark_start_script(ground: &str) -> String {
    include_str!("../../../assets/automation/page-dark-start.js").replace("__MINI_GROUND__", ground)
}

/// `create {startHold}`: a page of one of these sites is not drawn until its app has looked at it (or for a moment, if none does).
/// `hosts` were checked by `ops.rs`.
pub fn hold_start_script(hosts: &[String]) -> String {
    include_str!("../../../assets/automation/page-hold-start.js").replace("__MINI_HOSTS__", &json!(hosts).to_string())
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
        "window.__MINI__ = Object.freeze({{ token: {}, hostUrl: {}, desktop: true, platform: {}, vibrant: {}, windowId: {}, windows: true, stageResize: true, liveCard: true, pickFolder: {}, runtimeId: {}, environment: Object.freeze({{ id: {}, name: {}, kind: {} }}) }});",
        js_string(token),
        js_string(host_url),
        js_string(platform),
        vibrant,
        js_string(win.window_id),
        // A folder field offers the system's folder dialog only for a folder of this computer.
        env.kind == "local",
        js_string(win.runtime_id),
        js_string(env.id),
        js_string(env.name),
        js_string(env.kind)
    );
    let classes: Vec<String> = ["mini-desktop".to_string(), format!("mini-{platform}")]
        .into_iter()
        .chain(vibrant.then(|| "mini-vibrant".to_string()))
        .chain(win.pop.then(|| "mini-pop".to_string()))
        .chain(crate::platform::round_windows().then(|| "mini-round".to_string()))
        .collect();
    s.push_str(&html_classes_script(&classes));
    s.push_str(&ipc_nonce_script_for(platform, ipc_nonce));
    if !dev {
        s.push_str(&context_menu_script(platform));
    }
    if platform == "windows" {
        // WRY adds initialization scripts to every frame on Windows, whatever the builder says. The token and
        // the nonce must never reach an app's iframe: only the top-level document runs this.
        s = top_frame_only(&s);
    }
    s
}

/// Put `classes` on `<html>` before the first paint, so a glass window never flashes an opaque sidebar and the shell's
/// platform styles apply from the first frame. At document start the root element may not exist yet (WebView2): then
/// they are added as soon as the parser creates it. Every shell window's init script uses it (also Fledge's satellite).
pub fn html_classes_script(classes: &[String]) -> String {
    format!(
        "(function(c){{var add=function(){{var h=document.documentElement;if(!h)return false;h.classList.add.apply(h.classList,c);return true;}};if(!add()){{var o=new MutationObserver(function(){{if(add())o.disconnect();}});o.observe(document,{{childList:true}});}}}})([{}]);",
        classes.iter().map(|c| js_string(c)).collect::<Vec<_>>().join(",")
    )
}

/// The shell's own `contextmenu` listener for release builds: the engine's default menu never shows over chrome. On
/// macOS editable text and selected text keep WKWebView's system menu (spelling, Look Up, Cut/Copy/Paste, Services);
/// elsewhere the menu is suppressed everywhere, as before.
pub fn context_menu_script(platform: &str) -> String {
    if platform == "macos" {
        format!("\n{}\n", TEXT_CONTEXT_MENU_JS)
    } else {
        "window.addEventListener('contextmenu', function (e) { e.preventDefault(); }, true);".to_string()
    }
}

/// The macOS decision of which right-clicks get the system menu (`assets/shell/text-context-menu.js`, tested there).
const TEXT_CONTEXT_MENU_JS: &str = include_str!("../../../assets/shell/text-context-menu.js");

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

/// Pages moved while occluded: `window.__MINI_SHELL__.occlusionMove({seq, id, x, y, w, h})` for each, in one script.
pub fn occlusion_moves_script(moves: &[Value]) -> String {
    format!(
        "(function(s,m){{if(s&&s.occlusionMove)for(var i=0;i<m.length;i++)s.occlusionMove(m[i]);}})(window.__MINI_SHELL__,{})",
        js_json(&Value::Array(moves.to_vec()))
    )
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

/// A Browser tab this window holds was pressed in another window's sidebar (`runtime.showTab`):
/// `window.__MINI_SHELL__.runtimeShowTab({id})`.
pub fn runtime_show_tab_script(msg: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeShowTab && window.__MINI_SHELL__.runtimeShowTab({})", js_json(msg))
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

/// The person pressed one of the shell's shortcuts while a native page had the keyboard (Windows, Linux):
/// `window.__MINI_SHELL__.shellKey(combo)`, which acts as the shell's own keydown handler would.
pub fn shell_key_script(combo: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.shellKey && window.__MINI_SHELL__.shellKey({})", js_string(combo))
}

/// The person pressed Ctrl+Tab (or let go of Control, or pressed Escape) while a native page had the keyboard:
/// `window.__MINI_SHELL__.recentTabs(act)`, which passes the step to the Browser's recent-tabs list.
pub fn recent_tabs_script(act: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.recentTabs && window.__MINI_SHELL__.recentTabs({})", js_string(act))
}

/// The person pressed one of the shell's run keys (a workspace jump, Make a stack, F11) while a native page had the keyboard:
/// `window.__MINI_SHELL__.shellRun(key)`, which runs it as a key pressed in an app frame would.
pub fn shell_run_script(key: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.shellRun && window.__MINI_SHELL__.shellRun({})", js_string(key))
}

/// The person pressed one of the Browser's own keys while one of its pages had the keyboard (Windows, Linux):
/// `window.__MINI_SHELL__.browserKey(key)`, which runs it in the Browser view that has the page.
pub fn browser_key_script(key: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.browserKey && window.__MINI_SHELL__.browserKey({})", js_string(key))
}

/// Tell a Browser page that is already open which run keys the person has moved. `event` is the random name its own script
/// listens for (`assets/automation/page-peek.js`); it is not the page's message nonce, and what it carries is no secret.
pub fn page_keys_script(event: &str, keys: &[crate::autostate::PageKey]) -> String {
    format!("window.dispatchEvent(new CustomEvent({}, {{ detail: {} }}))", js_string(event), page_keys_json(keys))
}

/// The keys as the page's script reads them, safe inside a script.
pub fn page_keys_json(keys: &[crate::autostate::PageKey]) -> String {
    serde_json::to_string(keys).unwrap_or_else(|_| "[]".into()).replace('<', "\\u003c")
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

/// The window came to the front: `window.__MINI_SHELL__.windowFocus()`. The shell's page gets no `focus` event of its own when
/// the keyboard was inside an app's frame.
pub fn window_focus_script() -> String {
    hook_script("windowFocus")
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

/// Some pictures of installed OS applications, by path: `window.__MINI_SHELL__.systemAppIcons(icons)`.
pub fn system_app_icons_script(icons: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.systemAppIcons && window.__MINI_SHELL__.systemAppIcons({})", js_json(icons))
}

/// Push installed OS applications list to the floating palette / shell: `window.__MINI_SHELL__.systemApps(list)`.
pub fn system_apps_script(apps: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.systemApps && window.__MINI_SHELL__.systemApps({})", js_json(apps))
}

/// Tell the shell an OS application picked in the palette did not open: `window.__MINI_SHELL__.systemAppFailed({name})`.
pub fn system_app_failed_script(name: &str) -> String {
    let msg = json!({ "name": name });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.systemAppFailed && window.__MINI_SHELL__.systemAppFailed({})", js_json(&msg))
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

/// The menu bar window the person keeps open lost the keyboard: it is still on screen, and the person is elsewhere:
/// `window.__MINI_SHELL__.glanceWatch({open: true, left: true})`.
pub fn glance_watch_left_script() -> String {
    let msg = json!({ "open": true, "left": true });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.glanceWatch && window.__MINI_SHELL__.glanceWatch({})", js_json(&msg))
}

/// The window became key (`true`) or resigned key (`false`): `window.__MINI_SHELL__.windowKey(on)` dims or restores the
/// shell's chrome (ui/shell/src/state/windowKey.ts).
pub fn window_key_script(on: bool) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.windowKey && window.__MINI_SHELL__.windowKey({on})")
}

/// The window was maximized (`true`) or restored (`false`), on Windows: `window.__MINI_SHELL__.maximized(on)`.
pub fn maximized_script(on: bool) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.maximized && window.__MINI_SHELL__.maximized({on})")
}

/// The window entered (`true`) or left full screen: `window.__MINI_SHELL__.fullScreen(on)`.
/// Linux: the desktop's accent colour (`#rrggbb`, or `null` when it has none), which the shell shows as its System accent.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn desktop_accent_script(hex: Option<&str>) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.desktopAccent && window.__MINI_SHELL__.desktopAccent({})", serde_json::json!(hex))
}

pub fn full_screen_script(on: bool) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.fullScreen && window.__MINI_SHELL__.fullScreen({on})")
}

/// Tell the island page its shape: whether it sits in a notch, how tall the notch is, how wide it is at rest (the window
/// is already bigger when the card opens), and whether it is expanded.
/// `window.__MINI_SHELL__.islandShape({notch, safeTop, width, expanded})`.
pub fn island_shape_script(notch: bool, safe_top: f64, width: f64, expanded: bool) -> String {
    let msg = json!({ "notch": notch, "safeTop": safe_top, "width": width, "expanded": expanded });
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.islandShape && window.__MINI_SHELL__.islandShape({})", js_json(&msg))
}

/// Tell the menu bar window whether it is on screen, whether it stays open by itself (`kept`), the latest background snapshot, and
/// the point it unfolds from (`crate::window_state::popover_origin`), if it is to; one that closes goes back into it.
pub fn menubar_shown_script(shown: bool, kept: bool, snapshot: &Value, unfold: Option<(f64, bool)>) -> String {
    let mut msg = json!({ "shown": shown, "kept": kept, "snapshot": snapshot });
    if let Some((x, below)) = unfold {
        msg["unfold"] = json!({ "x": x, "below": below });
    }
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.menubarShown && window.__MINI_SHELL__.menubarShown({})", js_json(&msg))
}

/// Tell the menu bar popover which pictures of the screen this computer can take (`crate::screen_picture::offered`), as a list of ids.
pub fn menubar_pictures_script(offered: &[crate::screen_picture::Want]) -> String {
    let ids: Vec<&str> = offered.iter().map(|w| w.id()).collect();
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.menubarPictures && window.__MINI_SHELL__.menubarPictures({})", js_json(&json!(ids)))
}

/// Hand the menu bar popover one part of what the person picked in the file dialog (`crate::menubar_files::answers`).
pub fn menubar_files_script(answer: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.menubarFiles && window.__MINI_SHELL__.menubarFiles({})", js_json(answer))
}

/// The answer to `folder.pick`: `window.__MINI_SHELL__.folderPicked({id, path})`, with a null path when the person cancelled.
pub fn folder_picked_script(id: &str, path: Option<&str>) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.folderPicked && window.__MINI_SHELL__.folderPicked({})", js_json(&json!({ "id": id, "path": path })))
}

/// Hand the menu bar popover the picture it asked for, or why there is none (`crate::screen_picture::answer`).
pub fn menubar_picture_script(answer: &Value) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.menubarPicture && window.__MINI_SHELL__.menubarPicture({})", js_json(answer))
}

/// Trigger a dynamic focused-app command from the native macOS App Menu.
pub fn app_menu_command_script(command_id: &str) -> String {
    format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.appMenuCommand && window.__MINI_SHELL__.appMenuCommand({})", js_string(command_id))
}

/// Injected at document start into every frame of a window bound to another computer's shell: page script gets
/// no clipboard. It is the second layer: on macOS the engine's own switches already remove the Async Clipboard
/// API from every realm of such a window (see `crate::macos::switch_off_script_clipboard`); on Linux and Windows
/// `with_clipboard(false)` is the engine layer. Here `Clipboard.prototype` read/readText/write/writeText reject
/// with `NotAllowedError` (as a denied permission would) and `document.execCommand("copy"|"cut"|"paste")`
/// returns false; the command is converted to a string once and that checked string is what is run. Both are
/// fixed in place (non-writable, non-configurable) so the page cannot put the originals back.
///
/// Reading is what the engine guarantees; writing is blocked by this script as far as it reaches. The limit: on
/// macOS a remote page may still be able to put text of its choosing on the clipboard during a click the person
/// makes in that window; it cannot read the clipboard. Two known write-only routes the script does not close:
/// a `srcdoc` frame's own inline script can run with its realm's original `execCommand` before the load-time
/// walk reaches it; and `iframe.src = "about:blank"` gives the frame a new document that is unguarded until its
/// `load` event (the `src`/`srcdoc` setters walk at once, but the new document may not exist yet).
///
/// Every hooked method and accessor is read-only in a remote window: shell code must not patch them there.
///
/// WebKit runs no user script in a frame's initial empty document, nor in `about:blank`/`srcdoc` ones: each is a
/// fresh realm with originals of its own. So the guard also guards every same-origin frame below the top window,
/// found by indexed access (`w[0]`, `w[1]`, …), which a page can neither hook nor redefine. That walk is done
/// after every DOM insertion, HTML setter (`document.body` included), iframe/frame `src`/`srcdoc` property, and
/// attribute write that can make a frame (`setAttribute(NS)`, `setAttributeNode(NS)`, `toggleAttribute`,
/// `Attr.value`, `setNamedItem(NS)` on an iframe/frame/object/embed, or of `src`/`srcdoc`/`data` in any case;
/// other attribute writes do not walk), after `execCommand` (`insertHTML`
/// in design mode), on reading `frames`/`length`/`contentWindow`/`contentDocument`/`getSVGDocument` of an iframe,
/// frame, object or embed, after `window.open`, from a mutation observer for frames the parser inserts and for
/// `src`/`srcdoc`/`data` changes (a frame layout made after an attribute changed by any path), and on
/// every frame `load` (a guarded frame that navigates). A frame is marked by its document, so a new document in
/// the same frame is guarded again. Every function and getter the guard calls was captured before the page ran.
/// The person's own copy/cut/paste (keys, Edit menu) are native actions and their DOM events are untouched:
/// nothing here listens to, cancels or swallows them (the only listener is a capture `load`, which only walks).
pub const CLIPBOARD_GUARD: &str = r#"(function () {
  "use strict";
  var O = Object, define = O.defineProperty, describe = O.getOwnPropertyDescriptor, create = O.create;
  var hasOwn = O.prototype.hasOwnProperty, apply = Reflect.apply;
  var Str = String, lower = Str.prototype.toLowerCase, indexOf = Str.prototype.indexOf, slice = Str.prototype.slice;
  var PromiseC = Promise, reject = PromiseC.reject, DOMEX = DOMException;
  var WS = WeakSet, seen = new WS(), seenAdd = WS.prototype.add, seenHas = WS.prototype.has;
  var MO = window.MutationObserver, observe = MO && MO.prototype.observe;
  var listen = window.EventTarget && window.EventTarget.prototype.addEventListener;
  var ROOT = window.top || window;
  var CLIPBOARD = ["read", "readText", "write", "writeText"];
  var REFUSED = ["copy", "cut", "paste"];
  var INSERTS = [
    ["Node", ["appendChild", "insertBefore", "replaceChild"]],
    ["Element", ["append", "prepend", "before", "after", "replaceWith", "replaceChildren", "insertAdjacentElement", "insertAdjacentHTML", "setHTMLUnsafe"]],
    ["CharacterData", ["before", "after", "replaceWith"]],
    ["DocumentType", ["before", "after", "replaceWith"]],
    ["Document", ["append", "prepend", "replaceChildren", "write", "writeln", "open"]],
    ["DocumentFragment", ["append", "prepend", "replaceChildren"]],
    ["ShadowRoot", ["setHTMLUnsafe"]],
    ["Range", ["insertNode", "surroundContents"]]
  ];
  var SETTERS = [
    ["Element", ["innerHTML", "outerHTML"]],
    ["ShadowRoot", ["innerHTML"]],
    ["HTMLElement", ["innerText", "outerText"]],
    ["Document", ["body"]],
    ["HTMLIFrameElement", ["src", "srcdoc"]],
    ["HTMLFrameElement", ["src"]],
    ["HTMLObjectElement", ["data"]],
    ["HTMLEmbedElement", ["src"]]
  ];
  // Attribute writes walk the frames only when they can make one: on a frame-like element, or to one of the
  // frame attributes (any case, any prefix). Where the name is read from: an argument's index, the Attr given
  // (-1, on `this` element), or the Attr given whose owner is known after the call (-2, a NamedNodeMap).
  var ATTR_CALLS = [
    ["Element", "setAttribute", 0], ["Element", "setAttributeNS", 1], ["Element", "toggleAttribute", 0],
    ["Element", "setAttributeNode", -1], ["Element", "setAttributeNodeNS", -1],
    ["NamedNodeMap", "setNamedItem", -2], ["NamedNodeMap", "setNamedItemNS", -2]
  ];
  var FRAME_TAGS = ["iframe", "frame", "object", "embed"];
  var FRAME_ATTRS = ["src", "srcdoc", "data"];
  var UNKNOWN = create(null);
  var FRAMES = ["HTMLIFrameElement", "HTMLFrameElement", "HTMLObjectElement", "HTMLEmbedElement"];
  var FRAME_GETTERS = ["contentWindow", "contentDocument"];
  var WINDOW_GETTERS = ["frames", "length"];

  // Descriptors have no prototype, so a page that patches `Object.prototype` cannot turn them into others.
  function fixed(v, enumerable) { var d = create(null); d.value = v; d.writable = false; d.enumerable = !!enumerable; d.configurable = false; return d; }
  function accessor(get, set, enumerable) { var d = create(null); d.get = get; d.set = set; d.enumerable = !!enumerable; d.configurable = false; return d; }
  function put(target, name, d) { try { define(target, name, d); } catch (e) {} }
  function own(o, k) { return o !== null && o !== void 0 && apply(hasOwn, o, [k]); }
  function slot(target, name) { try { return target ? describe(target, name) : void 0; } catch (e) { return void 0; } }
  function proto(w, name) { var C = w[name]; return C ? C.prototype : void 0; }
  function refuse() { return apply(reject, PromiseC, [new DOMEX("Clipboard access is not available in a remote window", "NotAllowedError")]); }

  // Every same-origin frame below `w`, at any depth, by indexed access only. A cross-origin one throws when it
  // is guarded and is skipped (its own frames are still walked: they may be same-origin with us).
  function sweep(w, depth) {
    if (depth > 32) return;
    for (var i = 0; i < 1000; i++) {
      var c;
      try { c = w[i]; } catch (e) { return; }
      if (c === void 0 || c === null) return;
      try { guard(c); } catch (e) {}
      sweep(c, depth + 1);
    }
  }
  function sweepAll() { sweep(ROOT, 0); }

  // Walk after the original ran (an insertion, a setter): the new frames exist by then.
  function after(target, name) {
    var d = slot(target, name);
    if (!own(d, "value") || typeof d.value !== "function") return;
    var f = d.value;
    put(target, name, fixed(function () { try { return apply(f, this, arguments); } finally { sweepAll(); } }, d.enumerable));
  }
  function afterSet(target, name, when) {
    var d = slot(target, name);
    if (!own(d, "set") || typeof d.set !== "function") return;
    var set = d.set;
    put(target, name, accessor(d.get, function (v) { try { apply(set, this, [v]); } finally { if (!when || when(this)) sweepAll(); } }, d.enumerable));
  }
  // The captured getters `G` of one realm: a value the page cannot fake. Anything not known reads as UNKNOWN.
  function getterOf(target, name) { var d = slot(target, name); return own(d, "get") ? d.get : void 0; }
  function read(get, o) { if (typeof get !== "function") return UNKNOWN; try { return apply(get, o, []); } catch (e) { return UNKNOWN; } }
  function among(list, v) { var k = apply(lower, v, []); for (var i = 0; i < list.length; i++) if (k === list[i]) return true; return false; }
  // Whether writing attribute `name` on element `el` can make a frame. A name that is not a string is never
  // converted here (its conversion could change between us and the original): it walks, as does an unknown element.
  function frameWrite(G, el, name) {
    if (typeof name !== "string") return true;
    var colon = apply(indexOf, name, [":"]);
    if (among(FRAME_ATTRS, colon < 0 ? name : apply(slice, name, [colon + 1]))) return true;
    if (el === null) return false;
    var tag = read(G.localName, el);
    return typeof tag !== "string" || among(FRAME_TAGS, tag);
  }
  function afterAttr(G, target, name, from) {
    var d = slot(target, name);
    if (!own(d, "value") || typeof d.value !== "function") return;
    var f = d.value;
    put(target, name, fixed(function () {
      var attr = arguments[0], key = from >= 0 ? arguments[from] : read(G.name, attr);
      var walk = from !== -2 && frameWrite(G, this, key);
      try { return apply(f, this, arguments); } finally { if (walk || (from === -2 && frameWrite(G, read(G.owner, attr), key))) sweepAll(); }
    }, d.enumerable));
  }
  // Walk before the original runs (a read that hands out a frame): what it returns is guarded already.
  function beforeGet(target, name) {
    var d = slot(target, name);
    if (!own(d, "get") || typeof d.get !== "function") return;
    var get = d.get;
    put(target, name, accessor(function () { sweepAll(); return apply(get, this, []); }, d.set, d.enumerable));
  }
  function beforeCall(target, name) {
    var d = slot(target, name);
    if (!own(d, "value") || typeof d.value !== "function") return;
    var f = d.value;
    put(target, name, fixed(function () { sweepAll(); return apply(f, this, arguments); }, d.enumerable));
  }

  function guard(w) {
    // Throws for a cross-origin window before anything is marked: it is tried again when next reached.
    var doc = w.document;
    if (!doc || apply(seenHas, seen, [doc])) return;
    apply(seenAdd, seen, [doc]);
    var i, j;
    var C = proto(w, "Clipboard");
    if (C) for (i = 0; i < CLIPBOARD.length; i++) if (own(C, CLIPBOARD[i])) put(C, CLIPBOARD[i], fixed(refuse, true));
    var D = proto(w, "Document"), ed = slot(D, "execCommand");
    if (own(ed, "value") && typeof ed.value === "function") {
      var exec = ed.value;
      put(D, "execCommand", fixed(function execCommand(command, showUI, arg) {
        var n = arguments.length;
        if (n === 0) return apply(exec, this, []);
        var name = Str(command);
        var key = apply(lower, name, []);
        for (var k = 0; k < REFUSED.length; k++) if (key === REFUSED[k]) return false;
        try { return apply(exec, this, n > 2 ? [name, showUI, arg] : n > 1 ? [name, showUI] : [name]); } finally { sweepAll(); }
      }, ed.enumerable));
    }
    for (i = 0; i < INSERTS.length; i++) for (j = 0; j < INSERTS[i][1].length; j++) after(proto(w, INSERTS[i][0]), INSERTS[i][1][j]);
    for (i = 0; i < SETTERS.length; i++) for (j = 0; j < SETTERS[i][1].length; j++) afterSet(proto(w, SETTERS[i][0]), SETTERS[i][1][j]);
    var A = proto(w, "Attr"), G = create(null);
    G.localName = getterOf(proto(w, "Element"), "localName");
    G.name = getterOf(A, "name");
    G.owner = getterOf(A, "ownerElement");
    for (i = 0; i < ATTR_CALLS.length; i++) afterAttr(G, proto(w, ATTR_CALLS[i][0]), ATTR_CALLS[i][1], ATTR_CALLS[i][2]);
    afterSet(A, "value", function (attr) { return frameWrite(G, read(G.owner, attr), read(G.name, attr)); });
    for (i = 0; i < FRAMES.length; i++) {
      var F = proto(w, FRAMES[i]);
      for (j = 0; j < FRAME_GETTERS.length; j++) beforeGet(F, FRAME_GETTERS[j]);
      beforeCall(F, "getSVGDocument");
    }
    var W = proto(w, "Window");
    for (i = 0; i < WINDOW_GETTERS.length; i++) beforeGet(own(w, WINDOW_GETTERS[i]) ? w : W, WINDOW_GETTERS[i]);
    var od = slot(own(w, "open") ? w : W, "open");
    if (own(od, "value") && typeof od.value === "function") {
      var open = od.value;
      put(own(w, "open") ? w : W, "open", fixed(function open() {
        var opened = apply(open, this, arguments);
        try { if (opened) guard(opened); } catch (e) {}
        sweepAll();
        return opened;
      }, od.enumerable));
    }
    // Frames the parser inserts, and frames that appear after a frame attribute changed (by whatever path, once
    // layout made the frame): walked at the next microtask, before the parser runs the next script.
    if (MO && observe) try {
      var o = create(null); o.childList = true; o.subtree = true; o.attributes = true; o.attributeFilter = ["src", "srcdoc", "data"];
      apply(observe, new MO(sweepAll), [doc, o]);
    } catch (e) {}
    // A frame that loads a new document (it navigated): walked as soon as it has loaded.
    if (listen) try { apply(listen, w, ["load", sweepAll, true]); } catch (e) {}
  }

  guard(window);
  sweepAll();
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
        assert!(g.contains("d.writable = false") && g.contains("d.configurable = false"), "cannot be put back");
        assert!(g.contains("NotAllowedError"), "rejects like a denied permission");
        // Descriptors have no prototype, so a page that patches `Object.prototype` cannot turn them into others.
        assert!(g.contains("create(null)"), "{g}");
        // Child frames are guarded as soon as they can be reached, found by indexed access the page cannot
        // redefine, never through getters it can (`ownerDocument`, `defaultView`).
        assert!(g.contains("c = w[i]") && !g.contains("ownerDocument") && !g.contains("defaultView"), "{g}");
        for reach in ["contentWindow", "frames", "\"length\"", "HTMLObjectElement", "HTMLEmbedElement", "\"body\"", "\"load\""] {
            assert!(g.contains(reach), "{reach}");
        }
        // The person's own copy/cut/paste events are never cancelled or swallowed: the one listener is `load`.
        assert!(!g.contains("preventDefault") && !g.contains("stopPropagation"), "{g}");
        assert_eq!(g.matches("addEventListener").count(), 1, "{g}");
        assert!(g.contains(r#"apply(listen, w, ["load", sweepAll, true])"#), "{g}");
        // Runs once per realm, and every guarded call goes through functions captured before the page runs.
        assert!(g.starts_with("(function () {") && g.trim_end().ends_with("})();"), "{g}");
    }

    // C2: the command is converted to a string once; that checked string, not the page's object, is what runs.
    // The guard is run in node when node is on PATH (with a minimal stand-in for `Document`); otherwise only
    // the construction is checked, and the test says so on stderr.
    #[test]
    fn a_command_that_changes_its_name_is_still_refused() {
        let harness = format!(
            r#"globalThis.window = globalThis; globalThis.document = {{}}; const calls = [];
function Document() {{}} Document.prototype.execCommand = function (c) {{ calls.push([typeof c, String(c)]); return true; }};
globalThis.Document = Document;
(0, eval)({guard});
let n = 0;
const changing = Document.prototype.execCommand.call(document, {{ toString() {{ return n++ ? "copy" : "bold"; }} }});
const upper = Document.prototype.execCommand.call(document, "COPY");
console.log(JSON.stringify({{ changing, upper, n, calls }}));"#,
            guard = serde_json::to_string(CLIPBOARD_GUARD).unwrap()
        );
        match run_in_node("a_command_that_changes_its_name_is_still_refused", &harness) {
            // Converted once ("bold"), and the original received that string, never the object.
            Some(out) => assert_eq!(out, r#"{"changing":true,"upper":false,"n":1,"calls":[["string","bold"]]}"#),
            None => {
                assert!(CLIPBOARD_GUARD.contains("var name = Str(command);"), "converted once");
                assert!(CLIPBOARD_GUARD.contains("[name, showUI, arg] : n > 1 ? [name, showUI] : [name]"), "the checked string goes on");
            }
        }
    }

    // The reviewer's attack: an `<object>` given its `data` through an attribute path, so its frame appears
    // without any hooked call. Each attribute path walks the frames after it ran, and a frame that appears
    // later (at layout) is walked from the change watcher, which reports `src`/`srcdoc`/`data` changes. Run in
    // node when node is on PATH (stand-ins for the DOM: each path makes a fresh frame at `window[0]`).
    #[test]
    fn an_object_given_its_data_later_is_swept() {
        let harness = format!(
            r#"globalThis.window = globalThis; globalThis.document = {{}};
function realm() {{ function Document() {{}} Document.prototype.execCommand = function () {{ return true; }}; return {{ document: {{}}, Document }}; }}
function Document() {{}} Document.prototype.execCommand = function () {{ return true; }}; globalThis.Document = Document;
const frame = () => {{ globalThis[0] = realm(); }};
function Element() {{}}
for (const m of ["setAttributeNode", "setAttributeNodeNS", "toggleAttribute"]) Element.prototype[m] = function () {{ frame(); }};
globalThis.Element = Element;
function Attr() {{}} Object.defineProperty(Attr.prototype, "name", {{ get() {{ return "data"; }}, configurable: true }});
Object.defineProperty(Attr.prototype, "value", {{ get() {{ return ""; }}, set(v) {{ frame(); }}, configurable: true, enumerable: true }});
globalThis.Attr = Attr;
function NamedNodeMap() {{}} NamedNodeMap.prototype.setNamedItem = function () {{ frame(); }}; NamedNodeMap.prototype.setNamedItemNS = function () {{ frame(); }};
globalThis.NamedNodeMap = NamedNodeMap;
const watchers = [];
function MutationObserver(cb) {{ this.cb = cb; watchers.push(this); }} MutationObserver.prototype.observe = function (t, o) {{ this.options = o; }};
globalThis.MutationObserver = MutationObserver;
(0, eval)({guard});
const copied = () => {{ const f = globalThis[0]; return f.Document.prototype.execCommand.call(f.document, "copy"); }};
const out = {{}};
const e = new Element(), a = new Attr(), m = new NamedNodeMap();
e.setAttributeNode(a); out.setAttributeNode = copied();
e.setAttributeNodeNS(a); out.setAttributeNodeNS = copied();
e.toggleAttribute("data"); out.toggleAttribute = copied();
a.value = "about:blank"; out.attrValue = copied();
m.setNamedItem(a); out.setNamedItem = copied();
m.setNamedItemNS(a); out.setNamedItemNS = copied();
frame(); for (const w of watchers) w.cb([{{ type: "attributes", attributeName: "data" }}]); out.atLayout = copied();
const o = watchers[0].options;
out.watched = {{ attributes: o.attributes === true, filter: Array.from(o.attributeFilter || []).sort() }};
console.log(JSON.stringify(out));"#,
            guard = serde_json::to_string(CLIPBOARD_GUARD).unwrap()
        );
        match run_in_node("an_object_given_its_data_later_is_swept", &harness) {
            // `false`: the new frame's own `execCommand("copy")` is the guard's, so it was swept.
            Some(out) => assert_eq!(
                out,
                r#"{"setAttributeNode":false,"setAttributeNodeNS":false,"toggleAttribute":false,"attrValue":false,"setNamedItem":false,"setNamedItemNS":false,"atLayout":false,"watched":{"attributes":true,"filter":["data","src","srcdoc"]}}"#
            ),
            None => {
                for name in ["\"setAttributeNode\", -1", "\"setAttributeNodeNS\", -1", "\"toggleAttribute\", 0", "\"setNamedItemNS\", -2", "afterSet(A, \"value\""] {
                    assert!(CLIPBOARD_GUARD.contains(name), "{name}");
                }
                assert!(CLIPBOARD_GUARD.contains(r#"["src", "srcdoc", "data"]"#), "the watcher reports frame attributes");
            }
        }
    }

    /// Runs `script` in node and returns its stdout. Without node on PATH it writes a skip line naming the test
    /// straight to stderr (past the test harness's output capture, so it shows even when the test passes) and
    /// returns `None`; the caller then checks the guard's construction only.
    fn run_in_node(test: &str, script: &str) -> Option<String> {
        use std::io::Write as _;
        match std::process::Command::new("node").arg("-e").arg(script).output() {
            Ok(out) => {
                assert!(out.status.success(), "node failed: {}", String::from_utf8_lossy(&out.stderr));
                Some(String::from_utf8_lossy(&out.stdout).trim().to_owned())
            }
            Err(e) => {
                // One write, so the line is not split by the harness's own lines.
                let line = format!("\nSKIPPED {test}: node is not on PATH ({e}); only the guard's construction is checked\n");
                let _ = std::io::stderr().lock().write_all(line.as_bytes());
                None
            }
        }
    }

    /// A stand-in DOM for the guard in node: elements with a local name, attributes with a name and an owner,
    /// an iframe with `src`/`srcdoc` properties, and `window[0]` counting reads (a sweep reads it).
    const STAND_IN_DOM: &str = r#"globalThis.window = globalThis; globalThis.document = {};
const execArgs = [];
function Document() {} Document.prototype.execCommand = function () { execArgs.push(arguments.length); return "original"; };
globalThis.Document = Document;
let reads = 0;
Object.defineProperty(globalThis, 0, { get() { reads++; return undefined; }, configurable: true });
function Element(tag) { this.tag = tag; }
Object.defineProperty(Element.prototype, "localName", { get() { return this.tag; }, configurable: true });
for (const m of ["setAttribute", "setAttributeNS", "toggleAttribute", "setAttributeNode", "setAttributeNodeNS"]) Element.prototype[m] = function () {};
globalThis.Element = Element;
function Attr(name, owner) { this.n = name; this.o = owner; }
Object.defineProperty(Attr.prototype, "name", { get() { return this.n; }, configurable: true });
Object.defineProperty(Attr.prototype, "ownerElement", { get() { return this.o; }, configurable: true });
Object.defineProperty(Attr.prototype, "value", { get() { return ""; }, set(v) {}, configurable: true });
globalThis.Attr = Attr;
function NamedNodeMap() {} NamedNodeMap.prototype.setNamedItem = function () {}; NamedNodeMap.prototype.setNamedItemNS = function () {};
globalThis.NamedNodeMap = NamedNodeMap;
function HTMLIFrameElement() { this.tag = "iframe"; } HTMLIFrameElement.prototype = Object.create(Element.prototype);
for (const p of ["src", "srcdoc"]) Object.defineProperty(HTMLIFrameElement.prototype, p, { get() { return ""; }, set(v) {}, configurable: true, enumerable: true });
globalThis.HTMLIFrameElement = HTMLIFrameElement;
const swept = (f) => { reads = 0; f(); return reads > 0; };
"#;

    fn with_guard(body: &str) -> String {
        [STAND_IN_DOM, "(0, eval)(", &serde_json::to_string(CLIPBOARD_GUARD).unwrap(), ");\n", body].concat()
    }

    // An attribute write walks the frames only when it can make one: on a frame-like element, or to
    // `src`/`srcdoc`/`data` in any case. A name that is not a string is not converted to decide: it walks.
    #[test]
    fn an_ordinary_attribute_write_does_not_sweep() {
        let script = with_guard(
            r#"const div = new Element("div"), frame = new Element("IFRAME");
console.log(JSON.stringify({
  divClass: swept(() => div.setAttribute("class", "x")),
  divToggle: swept(() => div.toggleAttribute("hidden")),
  divNS: swept(() => div.setAttributeNS(null, "title", "x")),
  divNode: swept(() => div.setAttributeNode(new Attr("title", div))),
  divValue: swept(() => { new Attr("title", div).value = "x"; }),
  divNamed: swept(() => new NamedNodeMap().setNamedItem(new Attr("title", div))),
  divSrc: swept(() => div.setAttribute("SRC", "x")),
  divNSData: swept(() => div.setAttributeNS(null, "x:data", "x")),
  divNodeSrcdoc: swept(() => div.setAttributeNode(new Attr("srcdoc", div))),
  frameClass: swept(() => frame.setAttribute("class", "x")),
  frameValue: swept(() => { new Attr("title", frame).value = "x"; }),
  frameNamed: swept(() => new NamedNodeMap().setNamedItem(new Attr("title", frame))),
  oddName: swept(() => div.setAttribute({ toString() { return "class"; } }, "x")),
}));"#,
        );
        match run_in_node("an_ordinary_attribute_write_does_not_sweep", &script) {
            Some(out) => assert_eq!(
                out,
                r#"{"divClass":false,"divToggle":false,"divNS":false,"divNode":false,"divValue":false,"divNamed":false,"divSrc":true,"divNSData":true,"divNodeSrcdoc":true,"frameClass":true,"frameValue":true,"frameNamed":true,"oddName":true}"#
            ),
            None => {
                assert!(CLIPBOARD_GUARD.contains(r#"var FRAME_TAGS = ["iframe", "frame", "object", "embed"];"#));
                assert!(CLIPBOARD_GUARD.contains(r#"var FRAME_ATTRS = ["src", "srcdoc", "data"];"#));
            }
        }
    }

    // A frame's `src`/`srcdoc` set through the property walks the frames after it, like the attribute does.
    #[test]
    fn a_frame_src_set_through_the_property_is_swept() {
        let script = with_guard(
            r#"const f = new HTMLIFrameElement();
console.log(JSON.stringify({ src: swept(() => { f.src = "about:blank"; }), srcdoc: swept(() => { f.srcdoc = "<p>"; }) }));"#,
        );
        match run_in_node("a_frame_src_set_through_the_property_is_swept", &script) {
            Some(out) => assert_eq!(out, r#"{"src":true,"srcdoc":true}"#),
            None => assert!(CLIPBOARD_GUARD.contains(r#"["HTMLIFrameElement", ["src", "srcdoc"]]"#)),
        }
    }

    // `execCommand()` with no arguments is passed through as it came: the original sees no arguments.
    #[test]
    fn exec_command_with_no_arguments_is_the_original() {
        let script = with_guard(r#"console.log(JSON.stringify([Document.prototype.execCommand.call(document), execArgs]));"#);
        match run_in_node("exec_command_with_no_arguments_is_the_original", &script) {
            Some(out) => assert_eq!(out, r#"["original",[0]]"#),
            None => assert!(CLIPBOARD_GUARD.contains("if (n === 0) return apply(exec, this, []);")),
        }
    }

    #[test]
    fn a_start_ground_goes_into_the_page_once_and_lets_go_by_itself() {
        let js = dark_start_script("#18181b");
        assert!(js.contains("background:#18181b!important") && !js.contains("__MINI_GROUND__"));
        assert!(js.contains("if(window!==window.top)return;"), "never in a frame");
        assert!(js.contains("setTimeout(off,900)"), "a page nobody looks at shows by itself");
        assert!(js.contains("(prefers-color-scheme: dark)"), "only while the look is dark");
    }

    #[test]
    fn a_start_hold_names_its_sites_and_lets_go_by_itself() {
        let js = hold_start_script(&["news.example".into(), "localhost:8080".into()]);
        assert!(js.contains(r#"["news.example","localhost:8080"].includes(location.host"#) && !js.contains("__MINI_HOSTS__"));
        assert!(js.contains("if(window!==window.top)return;"), "never in a frame");
        assert!(js.contains("setTimeout(off,500)"), "a page nobody looks at shows by itself");
    }

    #[test]
    fn menu_hooks_are_guarded_calls_of_the_shells_hooks() {
        for (script, name) in [(hook_script("nativeClick"), "nativeClick"), (window_blur_script(), "windowBlur"), (window_focus_script(), "windowFocus")] {
            assert!(script.starts_with(&format!("window.__MINI_SHELL__ && window.__MINI_SHELL__.{name} && (")), "{script}");
            assert!(script.ends_with(&format!("window.__MINI_SHELL__.{name}())")), "{script}");
            assert_eq!(script.matches(&format!("{name}(")).count(), 1, "one call: {script}");
        }
    }

    #[test]
    fn full_screen_is_a_guarded_call_with_a_boolean() {
        assert_eq!(full_screen_script(true), "window.__MINI_SHELL__ && window.__MINI_SHELL__.fullScreen && window.__MINI_SHELL__.fullScreen(true)");
        assert_eq!(maximized_script(true), "window.__MINI_SHELL__ && window.__MINI_SHELL__.maximized && window.__MINI_SHELL__.maximized(true)");
        assert_eq!(maximized_script(false), "window.__MINI_SHELL__ && window.__MINI_SHELL__.maximized && window.__MINI_SHELL__.maximized(false)");
        assert_eq!(window_key_script(true), "window.__MINI_SHELL__ && window.__MINI_SHELL__.windowKey && window.__MINI_SHELL__.windowKey(true)");
        assert_eq!(window_key_script(false), "window.__MINI_SHELL__ && window.__MINI_SHELL__.windowKey && window.__MINI_SHELL__.windowKey(false)");
        assert_eq!(full_screen_script(false), "window.__MINI_SHELL__ && window.__MINI_SHELL__.fullScreen && window.__MINI_SHELL__.fullScreen(false)");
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
        assert!(prod.contains("window.__MINI__ = Object.freeze({ token: \"msh_abc\", hostUrl: \"http://127.0.0.1:7410\", desktop: true, platform: \"macos\", vibrant: true, windowId: \"main\", windows: true, stageResize: true, liveCard: true, pickFolder: true, runtimeId: \"rt_main\", environment: Object.freeze({ id: \"local\", "));
        assert!(prod.contains(", kind: \"local\" }) });"));
        assert!(prod.contains("contextmenu"));
        assert!(prod.contains("mini-vibrant") && prod.contains("\"mini-macos\""));
        // macOS keeps the system menu for editable and selected text; the other platforms suppress it everywhere
        assert!(prod.contains("wantsSystemMenu") && !prod.contains("function (e) { e.preventDefault(); }, true);"));
        assert!(context_menu_script("linux").contains("e.preventDefault()") && !context_menu_script("linux").contains("wantsSystemMenu"));
        assert!(context_menu_script("windows").contains("'contextmenu'"));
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
        let m = occlusion_moves_script(&[json!({"seq": 2, "id": "wv_1", "x": 5, "y": 6, "w": 7, "h": 8}), json!({"seq": 2, "id": "wv_2", "x": 0, "y": 0, "w": 1, "h": 1})]);
        assert!(m.contains("s.occlusionMove(m[i])") && m.contains("\"id\":\"wv_1\"") && m.contains("\"id\":\"wv_2\""));
        assert!(m.ends_with("(window.__MINI_SHELL__,[{\"h\":8,\"id\":\"wv_1\",\"seq\":2,\"w\":7,\"x\":5,\"y\":6},{\"h\":1,\"id\":\"wv_2\",\"seq\":2,\"w\":1,\"x\":0,\"y\":0}])"), "{m}");
    }

    #[test]
    fn shortcut_scripts_call_the_shell_hooks() {
        assert_eq!(shortcut_script("voice", "down"), "window.__MINI_SHELL__ && window.__MINI_SHELL__.shortcut && window.__MINI_SHELL__.shortcut(\"voice\", \"down\")");
        let r = shortcut_result_script(&json!({"name": "voice", "ok": false, "reason": "taken \u{2028}"}));
        assert!(r.contains("shortcutResult({") && r.contains("\"ok\":false") && !r.contains('\u{2028}'));
        let folder = folder_picked_script("f_1", Some("/home/o'neil/a \"b\"\u{2028}"));
        assert!(folder.contains("folderPicked({") && folder.contains(r#"a \"b\""#) && !folder.contains('\u{2028}'), "{folder}");
        assert!(folder_picked_script("f_1", None).contains("\"path\":null"));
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
    fn a_recent_tabs_step_and_a_run_key_from_a_native_page_are_guarded_calls_with_a_plain_string() {
        assert_eq!(
            recent_tabs_script("next"),
            r#"window.__MINI_SHELL__ && window.__MINI_SHELL__.recentTabs && window.__MINI_SHELL__.recentTabs("next")"#
        );
        assert!(shell_run_script("Alt+3").ends_with(r#".shellRun("Alt+3")"#));
        assert!(shell_run_script("Mod+Shift+S").starts_with("window.__MINI_SHELL__ && "));
    }

    #[test]
    fn a_shell_key_from_a_native_page_is_a_guarded_call_with_a_plain_string() {
        // `Mod+\` carries a backslash: it must reach the shell as that one character, not end the string early.
        assert_eq!(
            shell_key_script("Mod+\\"),
            r#"window.__MINI_SHELL__ && window.__MINI_SHELL__.shellKey && window.__MINI_SHELL__.shellKey("Mod+\\")"#
        );
        assert!(shell_key_script("Mod+Shift+K").ends_with(r#".shellKey("Mod+Shift+K")"#));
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
        assert!(pop.contains("windowId: \"win_2\", windows: true, stageResize: true, liveCard: true, pickFolder: true, runtimeId: \"rt_0a1b2c3d4e\", environment: "));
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
        assert!(s.contains("pickFolder: false"), "another computer's folders are not in this one's dialog: {s}");
        let local = shell_init_script("msh_abc", "http://127.0.0.1:7410", "linux", false, "n", false);
        assert!(local.contains("pickFolder: true"), "{local}");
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
        let t = runtime_show_tab_script(&json!({"id": odd}));
        assert!(t.starts_with("window.__MINI_SHELL__ && window.__MINI_SHELL__.runtimeShowTab && window.__MINI_SHELL__.runtimeShowTab({"), "{t}");
        for script in [m, a, s, p, t] {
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
        let mb = menubar_shown_script(true, true, &json!({"locked": false}), None);
        assert!(!mb.contains("unfold"));
        assert!(menubar_shown_script(true, false, &json!({}), Some((180.0, true))).contains(r#""unfold":{"below":true,"x":180.0}"#));
        assert!(menubar_shown_script(false, false, &json!({}), Some((180.0, false))).contains(r#""shown":false"#) && glance_watch_left_script().contains(r#""left":true"#));
        assert!(mb.contains("menubarShown({") && mb.contains("\"shown\":true") && mb.contains("\"kept\":true"));
        let cmd = app_menu_command_script("newTab");
        assert_eq!(cmd, "window.__MINI_SHELL__ && window.__MINI_SHELL__.appMenuCommand && window.__MINI_SHELL__.appMenuCommand(\"newTab\")");
    }

    #[test]
    fn system_app_failed_script_passes_only_the_name_as_safe_json() {
        assert_eq!(
            system_app_failed_script("Calculator"),
            "window.__MINI_SHELL__ && window.__MINI_SHELL__.systemAppFailed && window.__MINI_SHELL__.systemAppFailed({\"name\":\"Calculator\"})"
        );
        let odd = system_app_failed_script("a\"b</script>\u{2028}");
        assert!(odd.contains("systemAppFailed({\"name\":\"a\\\"b") && !odd.contains('\u{2028}'), "{odd}");
    }

    #[test]
    fn the_island_is_told_how_wide_it_is_at_rest() {
        let s = island_shape_script(true, 32.0, 504.0, true);
        assert!(s.contains(r#""width":504"#) && s.contains(r#""expanded":true"#) && s.contains(r#""safeTop":32"#), "{s}");
    }
}
