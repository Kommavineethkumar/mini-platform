//! Small native requests from the shell (`window.ipc.postMessage(JSON.stringify(msg))`).

use crate::ops::validate_external_url;
use mini_contract::{MiniError, MiniResult};
use serde_json::Value;

const MAX_BODY: usize = 8 * 1024;
/// The largest `params` (as JSON text) a window request may carry: they travel in the new window's URL.
pub const MAX_WINDOW_PARAMS: usize = 6 * 1024;
const MAX_TITLE: usize = 200;
const MAX_LOG_TEXT: usize = 1000;

fn is_id(s: &str, allow_slash: bool) -> bool {
    let mut chars = s.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && s.len() <= 128
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') || (allow_slash && c == '/'))
}

fn parse_window_request(v: &Value) -> MiniResult<WindowRequest> {
    let app_id = v.get("appId").and_then(|x| x.as_str()).filter(|x| is_id(x, false)).ok_or_else(|| MiniError::invalid("appId is not a valid app id."))?;
    let view_id = v.get("viewId").and_then(|x| x.as_str()).filter(|x| is_id(x, false)).ok_or_else(|| MiniError::invalid("viewId is not a valid view id."))?;
    let nonce = v
        .get("nonce")
        .and_then(|x| x.as_str())
        .filter(|x| !x.is_empty() && x.len() <= 64 && x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-')))
        .ok_or_else(|| MiniError::invalid("nonce must be 1 to 64 letters, digits, _ or -."))?;
    let params = match v.get("params") {
        None | Some(Value::Null) => None,
        Some(p) => {
            if p.to_string().len() > MAX_WINDOW_PARAMS {
                return Err(MiniError::invalid("The view's parameters are too large for a new window."));
            }
            Some(p.clone())
        }
    };
    let title: String = v.get("title").and_then(|x| x.as_str()).unwrap_or("").chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect();
    let title = if title.trim().is_empty() { app_id.to_string() } else { title };
    let new_instance = match v.get("newInstance") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(MiniError::invalid("newInstance must be a boolean.")),
    };
    let instance = match v.get("instance") {
        None | Some(Value::Null) => None,
        Some(x) => Some(
            x.as_str()
                .filter(|s| is_id(s, false))
                .ok_or_else(|| MiniError::invalid("instance is not a valid view instance."))?
                .to_string(),
        ),
    };
    Ok(WindowRequest { app_id: app_id.to_string(), view_id: view_id.to_string(), params, title, nonce: nonce.to_string(), new_instance, instance })
}

/// Percent-encode everything but the RFC 3986 unreserved characters.
pub fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The shell address a pop-out window loads: `<host>/?pop=<app>%2F<view>[&params=<json>]` (the shell's
/// `popMode`). The token is never in it; the desktop injects that.
pub fn pop_url(host_url: &str, req: &WindowRequest) -> String {
    let mut url = format!("{}/?pop={}%2F{}", host_url.trim_end_matches('/'), percent_encode(&req.app_id), percent_encode(&req.view_id));
    if let Some(p) = &req.params {
        url.push_str("&params=");
        url.push_str(&percent_encode(&p.to_string()));
    }
    url
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WindowOp {
    Minimize,
    Zoom,
    /// The main window: quit. A pop-out: close just that window (and its view).
    Close,
    StartDrag,
    /// A pop-out only: close it and open its view again in the main window.
    MoveBack,
    /// A pop-out only: the native window title follows the view's title.
    Title(String),
    /// Follow the shell's theme (macOS: the window's `NSAppearance`, so vibrancy and the traffic lights match).
    Appearance(Appearance),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Appearance {
    System,
    Light,
    Dark,
}

/// `{type:"window.open", appId, viewId, params, title, nonce, newInstance?, instance?}`: open a view in its own native window.
#[derive(Debug, Clone, PartialEq)]
pub struct WindowRequest {
    pub app_id: String,
    pub view_id: String,
    pub params: Option<Value>,
    pub title: String,
    /// Chosen by the shell; the desktop's answer (`__MINI_SHELL__.windowResult`) carries it back.
    pub nonce: String,
    pub new_instance: bool,
    pub instance: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ShellIpc {
    Window(WindowOp),
    /// Only the main window's shell may ask; see [`WindowRequest`].
    OpenWindow(WindowRequest),
    /// `{type:"windows"}`: send me the list of open pop-outs (`__MINI_SHELL__.windows`). The desktop also pushes it
    /// to every window whenever a pop-out opens or closes.
    Windows,
    OpenExternal(String),
    /// CONTRACT § 5 "Pop-ups over native pages": hold (`on`, repeated as a heartbeat) or release occlusion.
    Occlude { on: bool },
    /// The shell painted the snapshots of generation `seq`.
    OcclusionPainted { seq: u64 },
    /// The shell's viewport in CSS pixels (`innerWidth`, `innerHeight`), sent on load and on resize.
    Viewport { w: f64, h: f64 },
    /// `{type:"shortcut.register", name, accelerator}` / `{type:"shortcut.unregister", name}`: a system-wide shortcut (CR IS1).
    /// Only the main window's shell may ask.
    Shortcut(ShortcutIpc),
    /// `{type:"log", level:"warn"|"error", text}`: a console warning or error of the shell itself (never of an app
    /// frame: those lack the nonce) for the log file. The text is capped, and the log writer scrubs it.
    Log { error: bool, text: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShortcutIpc {
    Register { name: String, accelerator: String },
    Unregister { name: String },
}

/// Parse one message: `{"type":"window","op":"minimize|zoom|close|startDrag|moveBack"}`,
/// `{"type":"window","op":"title","value":"…"}`, `{"type":"window.open","appId","viewId","params"?,"title"?,"nonce"}`,
/// `{"type":"window","op":"appearance","value":"system|light|dark"}`, `{"type":"openExternal","url":"https://…"}`,
/// `{"type":"occlude","on":bool}`, `{"type":"occlusionPainted","seq":n}` or `{"type":"viewport","w":n,"h":n}`.
/// Anything else is an error (and is ignored).
pub fn parse(body: &str) -> MiniResult<ShellIpc> {
    if body.len() > MAX_BODY {
        return Err(MiniError::invalid("That message is too large."));
    }
    let v: Value = serde_json::from_str(body).map_err(|_| MiniError::invalid("That message is not JSON."))?;
    match v.get("type").and_then(|t| t.as_str()) {
        Some("window") => match v.get("op").and_then(|o| o.as_str()) {
            Some("minimize") => Ok(ShellIpc::Window(WindowOp::Minimize)),
            Some("zoom") => Ok(ShellIpc::Window(WindowOp::Zoom)),
            Some("close") => Ok(ShellIpc::Window(WindowOp::Close)),
            Some("startDrag") => Ok(ShellIpc::Window(WindowOp::StartDrag)),
            Some("moveBack") => Ok(ShellIpc::Window(WindowOp::MoveBack)),
            Some("title") => {
                let t: String = v.get("value").and_then(|x| x.as_str()).ok_or_else(|| MiniError::invalid("value must be text."))?.chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect();
                Ok(ShellIpc::Window(WindowOp::Title(t)))
            }
            Some("appearance") => match v.get("value").and_then(|o| o.as_str()) {
                Some("system") => Ok(ShellIpc::Window(WindowOp::Appearance(Appearance::System))),
                Some("light") => Ok(ShellIpc::Window(WindowOp::Appearance(Appearance::Light))),
                Some("dark") => Ok(ShellIpc::Window(WindowOp::Appearance(Appearance::Dark))),
                _ => Err(MiniError::invalid("appearance must be system, light or dark.")),
            },
            _ => Err(MiniError::invalid("Unknown window operation.")),
        },
        Some("log") => {
            let error = match v.get("level").and_then(|l| l.as_str()) {
                Some("error") => true,
                Some("warn") => false,
                _ => return Err(MiniError::invalid("level must be warn or error.")),
            };
            let text: String = v.get("text").and_then(|t| t.as_str()).ok_or_else(|| MiniError::invalid("text must be text."))?.chars().map(|c| if c.is_control() { ' ' } else { c }).take(MAX_LOG_TEXT).collect();
            Ok(ShellIpc::Log { error, text })
        }
        Some("windows") => Ok(ShellIpc::Windows),
        Some("window.open") => Ok(ShellIpc::OpenWindow(parse_window_request(&v)?)),
        Some("occlude") => match v.get("on").and_then(|o| o.as_bool()) {
            Some(on) => Ok(ShellIpc::Occlude { on }),
            None => Err(MiniError::invalid("on must be true or false.")),
        },
        Some("occlusionPainted") => match v.get("seq").and_then(|o| o.as_u64()) {
            Some(seq) => Ok(ShellIpc::OcclusionPainted { seq }),
            None => Err(MiniError::invalid("seq must be a whole number.")),
        },
        Some("viewport") => {
            let n = |k: &str| v.get(k).and_then(|x| x.as_f64()).filter(|x| x.is_finite() && *x > 0.0 && *x < 100_000.0);
            match (n("w"), n("h")) {
                (Some(w), Some(h)) => Ok(ShellIpc::Viewport { w, h }),
                _ => Err(MiniError::invalid("w and h must be positive numbers.")),
            }
        }
        Some(t @ ("shortcut.register" | "shortcut.unregister")) => {
            let name = v.get("name").and_then(|x| x.as_str()).filter(|x| !x.is_empty() && x.len() <= 32 && x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))).ok_or_else(|| MiniError::invalid("name is not a valid shortcut name."))?.to_string();
            if t == "shortcut.unregister" {
                return Ok(ShellIpc::Shortcut(ShortcutIpc::Unregister { name }));
            }
            let accelerator = v.get("accelerator").and_then(|x| x.as_str()).filter(|x| !x.is_empty() && x.len() <= 64 && !x.chars().any(|c| c.is_control())).ok_or_else(|| MiniError::invalid("accelerator must be a short text."))?.to_string();
            Ok(ShellIpc::Shortcut(ShortcutIpc::Register { name, accelerator }))
        }
        Some("openExternal") => {
            let url = v.get("url").and_then(|u| u.as_str()).ok_or_else(|| MiniError::invalid("url is required."))?;
            Ok(ShellIpc::OpenExternal(validate_external_url(url)?))
        }
        _ => Err(MiniError::invalid("Unknown message type.")),
    }
}

/// A fresh per-launch IPC nonce (32 random bytes, hex).
pub fn new_nonce() -> String {
    let mut b = [0u8; 32];
    #[cfg(windows)]
    let ok = crate::win::fill_random(&mut b);
    #[cfg(not(windows))]
    let ok = {
        use std::io::Read;
        std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_ok()
    };
    if !ok {
        // Fallback: std's randomly seeded hasher, several rounds.
        use std::hash::{BuildHasher, Hasher};
        for chunk in b.chunks_mut(8) {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
            chunk.copy_from_slice(&h.finish().to_le_bytes()[..chunk.len()]);
        }
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Unwrap `{"n": nonce, "m": message}` as sent by the shell's init script (main frame only). Messages
/// without the right nonce (from app iframes, which can reach WebKit's handler directly) are `None`.
pub fn open_envelope(body: &str, nonce: &str) -> Option<String> {
    if body.len() > MAX_BODY + 256 || nonce.is_empty() {
        return None;
    }
    let v: Value = serde_json::from_str(body).ok()?;
    let n = v.get("n")?.as_str()?;
    let m = v.get("m")?.as_str()?;
    // Constant-time compare.
    let (a, b) = (n.as_bytes(), nonce.as_bytes());
    if a.len() != b.len() || a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) != 0 {
        return None;
    }
    Some(m.to_string())
}

/// Program and arguments that open `url` in the system browser. `url` must already be validated.
/// (Windows opens links with `ShellExecute` instead, which takes no command line.)
#[cfg(not(windows))]
pub fn external_command(url: &str) -> (&'static str, Vec<String>) {
    if cfg!(target_os = "macos") {
        ("open", vec![url.to_string()])
    } else {
        ("xdg-open", vec![url.to_string()])
    }
}

/// Open an http(s) link in the system browser. No shell is involved.
pub fn open_external(url: &str) -> MiniResult<()> {
    let url = validate_external_url(url)?;
    #[cfg(windows)]
    return crate::win::open_external(&url).map_err(|e| MiniError::internal(format!("Could not open the link: {e}")));
    #[cfg(not(windows))]
    open_with_command(&url)
}

#[cfg(not(windows))]
fn open_with_command(url: &str) -> MiniResult<()> {
    let (program, args) = external_command(url);
    let mut child = std::process::Command::new(program)
        .args(&args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| MiniError::internal(format!("Could not open the link ({program}): {e}")))?;
    // Reap the child so it does not linger as a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_ops_parse() {
        for (op, want) in [("minimize", WindowOp::Minimize), ("zoom", WindowOp::Zoom), ("close", WindowOp::Close), ("startDrag", WindowOp::StartDrag), ("moveBack", WindowOp::MoveBack)] {
            assert_eq!(parse(&format!(r#"{{"type":"window","op":"{op}"}}"#)).unwrap(), ShellIpc::Window(want));
        }
        assert!(parse(r#"{"type":"window","op":"fullscreen"}"#).is_err());
        assert!(parse(r#"{"type":"window"}"#).is_err());
    }

    #[test]
    fn shell_console_lines_parse() {
        assert_eq!(parse(r#"{"type":"log","level":"warn","text":"a b"}"#).unwrap(), ShellIpc::Log { error: false, text: "a b".into() });
        assert_eq!(parse(r#"{"type":"log","level":"error","text":"x\ny"}"#).unwrap(), ShellIpc::Log { error: true, text: "x y".into() });
        let long = format!(r#"{{"type":"log","level":"warn","text":"{}"}}"#, "z".repeat(9000));
        assert!(matches!(parse(&long), Err(_)), "over the message limit");
        let capped = format!(r#"{{"type":"log","level":"warn","text":"{}"}}"#, "z".repeat(3000));
        match parse(&capped).unwrap() {
            ShellIpc::Log { text, .. } => assert_eq!(text.len(), MAX_LOG_TEXT),
            other => panic!("{other:?}"),
        }
        for bad in [r#"{"type":"log","level":"info","text":"x"}"#, r#"{"type":"log","text":"x"}"#, r#"{"type":"log","level":"warn","text":7}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn shortcut_requests_parse() {
        assert_eq!(
            parse(r#"{"type":"shortcut.register","name":"voice","accelerator":"Control+Alt+Shift+Super+KeyM"}"#).unwrap(),
            ShellIpc::Shortcut(ShortcutIpc::Register { name: "voice".into(), accelerator: "Control+Alt+Shift+Super+KeyM".into() })
        );
        assert_eq!(parse(r#"{"type":"shortcut.unregister","name":"voice"}"#).unwrap(), ShellIpc::Shortcut(ShortcutIpc::Unregister { name: "voice".into() }));
        for bad in [r#"{"type":"shortcut.register","name":"voice"}"#, r#"{"type":"shortcut.register","accelerator":"Control+KeyM"}"#, r#"{"type":"shortcut.register","name":"a b","accelerator":"Control+KeyM"}"#, r#"{"type":"shortcut.register","name":"v","accelerator":7}"#] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn open_external_accepts_only_web_links() {
        assert_eq!(parse(r#"{"type":"openExternal","url":"https://example.com/a"}"#).unwrap(), ShellIpc::OpenExternal("https://example.com/a".into()));
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "mailto:a@b.c", "--help", "https://a b"] {
            let msg = serde_json::json!({"type": "openExternal", "url": bad}).to_string();
            assert!(parse(&msg).is_err(), "{bad}");
        }
        assert!(parse(r#"{"type":"openExternal"}"#).is_err());
    }

    #[test]
    fn only_messages_with_the_nonce_are_accepted() {
        let nonce = new_nonce();
        assert_eq!(nonce.len(), 64);
        assert_ne!(nonce, new_nonce());
        let inner = r#"{"type":"window","op":"close"}"#;
        let env = serde_json::json!({"n": nonce, "m": inner}).to_string();
        assert_eq!(open_envelope(&env, &nonce).as_deref(), Some(inner));
        // what an app iframe can send: the bare message, or a guessed nonce
        assert!(open_envelope(inner, &nonce).is_none());
        assert!(open_envelope(&serde_json::json!({"n": "0".repeat(64), "m": inner}).to_string(), &nonce).is_none());
        assert!(open_envelope(&serde_json::json!({"m": inner}).to_string(), &nonce).is_none());
        assert!(open_envelope(&serde_json::json!({"n": "", "m": inner}).to_string(), "").is_none());
    }

    #[test]
    fn occlusion_and_viewport_messages_parse() {
        assert_eq!(parse(r#"{"type":"occlude","on":true}"#).unwrap(), ShellIpc::Occlude { on: true });
        assert_eq!(parse(r#"{"type":"occlude","on":false}"#).unwrap(), ShellIpc::Occlude { on: false });
        assert!(parse(r#"{"type":"occlude","on":"yes"}"#).is_err());
        assert!(parse(r#"{"type":"occlude"}"#).is_err());
        assert_eq!(parse(r#"{"type":"occlusionPainted","seq":3}"#).unwrap(), ShellIpc::OcclusionPainted { seq: 3 });
        assert!(parse(r#"{"type":"occlusionPainted","seq":-1}"#).is_err());
        assert_eq!(parse(r#"{"type":"viewport","w":1280,"h":772.5}"#).unwrap(), ShellIpc::Viewport { w: 1280.0, h: 772.5 });
        assert!(parse(r#"{"type":"viewport","w":0,"h":10}"#).is_err());
        assert_eq!(parse(r#"{"type":"window","op":"appearance","value":"dark"}"#).unwrap(), ShellIpc::Window(WindowOp::Appearance(Appearance::Dark)));
        assert!(parse(r#"{"type":"window","op":"appearance","value":"pink"}"#).is_err());
    }

    #[test]
    fn junk_is_rejected() {
        assert!(parse("").is_err());
        assert!(parse("null").is_err());
        assert!(parse(r#"{"type":"shell","cmd":"rm -rf /"}"#).is_err());
        assert!(parse(&"x".repeat(MAX_BODY + 1)).is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn external_command_passes_the_url_as_a_single_argument() {
        let (prog, args) = external_command("https://example.com/?a=1&b=$(id)");
        assert!(prog == "open" || prog == "xdg-open");
        assert_eq!(args, vec!["https://example.com/?a=1&b=$(id)".to_string()]);
    }

    #[test]
    fn window_open_is_validated() {
        let ok = parse(r#"{"type":"window.open","appId":"dev.mini.notes","viewId":"main","params":{"note":"n_1"},"title":"Notes","nonce":"w-1_a"}"#).unwrap();
        assert_eq!(
            ok,
            ShellIpc::OpenWindow(WindowRequest {
                app_id: "dev.mini.notes".into(),
                view_id: "main".into(),
                params: Some(serde_json::json!({"note": "n_1"})),
                title: "Notes".into(),
                nonce: "w-1_a".into(),
                new_instance: false,
                instance: None,
            })
        );
        let targeted = parse(r#"{"type":"window.open","appId":"dev.mini.browser","viewId":"main","params":{"tabId":"t1"},"title":"Browser","nonce":"w-2","newInstance":true,"instance":"pop_win_2"}"#).unwrap();
        assert_eq!(
            targeted,
            ShellIpc::OpenWindow(WindowRequest {
                app_id: "dev.mini.browser".into(),
                view_id: "main".into(),
                params: Some(serde_json::json!({"tabId": "t1"})),
                title: "Browser".into(),
                nonce: "w-2".into(),
                new_instance: true,
                instance: Some("pop_win_2".into()),
            })
        );
        // params and title are optional; the title falls back to the app id, control characters go
        let min = parse(r#"{"type":"window.open","appId":"core","viewId":"settings","nonce":"n1","title":"  \u0007 "}"#).unwrap();
        let ShellIpc::OpenWindow(r) = min else { panic!("not a window request") };
        assert_eq!((r.params, r.title.as_str(), r.new_instance, r.instance), (None, "core", false, None));
        let long = format!(r#"{{"type":"window.open","appId":"a","viewId":"v","nonce":"n","title":"{}"}}"#, "x".repeat(500));
        let ShellIpc::OpenWindow(r) = parse(&long).unwrap() else { panic!() };
        assert_eq!(r.title.len(), 200);
        // everything the desktop puts in a URL or a window table is checked
        for bad in [
            r#"{"type":"window.open","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v"}"#,
            r#"{"type":"window.open","appId":"a/../b","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a b","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"x/y","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":"bad nonce"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":""}"#,
            r#"{"type":"window.open","appId":"-a","viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":1,"viewId":"v","nonce":"n"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":"n","newInstance":"yes"}"#,
            r#"{"type":"window.open","appId":"a","viewId":"v","nonce":"n","instance":"bad id"}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        let big = serde_json::json!({"type":"window.open","appId":"a","viewId":"v","nonce":"n","params":{"x":"y".repeat(MAX_WINDOW_PARAMS)}}).to_string();
        assert!(big.len() > MAX_BODY || parse(&big).is_err());
        assert!(parse(&big).is_err());
    }

    #[test]
    fn the_window_list_can_be_asked_for() {
        assert_eq!(parse(r#"{"type":"windows"}"#).unwrap(), ShellIpc::Windows);
    }

    #[test]
    fn window_title_and_move_back_parse() {
        assert_eq!(parse(r#"{"type":"window","op":"title","value":"Notes \u0000 two"}"#).unwrap(), ShellIpc::Window(WindowOp::Title("Notes  two".into())));
        assert!(parse(r#"{"type":"window","op":"title"}"#).is_err());
        assert!(parse(r#"{"type":"window","op":"title","value":3}"#).is_err());
    }

    #[test]
    fn pop_urls_hold_the_view_and_params_but_never_a_token() {
        let req = |params| WindowRequest { app_id: "dev.mini.notes".into(), view_id: "main".into(), params, title: "Notes".into(), nonce: "n".into(), new_instance: false, instance: None };
        assert_eq!(pop_url("http://127.0.0.1:7410", &req(None)), "http://127.0.0.1:7410/?pop=dev.mini.notes%2Fmain");
        assert_eq!(pop_url("http://127.0.0.1:7410/", &req(Some(serde_json::json!({"a": "b c&d"})))), "http://127.0.0.1:7410/?pop=dev.mini.notes%2Fmain&params=%7B%22a%22%3A%22b%20c%26d%22%7D");
        assert_eq!(percent_encode("é/?#"), "%C3%A9%2F%3F%23");
        assert!(!pop_url("http://h", &req(None)).contains("token"));
    }
}
