//! Small native requests from the shell (`window.ipc.postMessage(JSON.stringify(msg))`).

use crate::ops::validate_external_url;
use mini_contract::{MiniError, MiniResult};
use serde_json::Value;

const MAX_BODY: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowOp {
    Minimize,
    Zoom,
    Close,
    StartDrag,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShellIpc {
    Window(WindowOp),
    OpenExternal(String),
}

/// Parse one message: `{"type":"window","op":"minimize|zoom|close|startDrag"}` or
/// `{"type":"openExternal","url":"https://…"}`. Anything else is an error (and is ignored).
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
            _ => Err(MiniError::invalid("Unknown window operation.")),
        },
        Some("openExternal") => {
            let url = v.get("url").and_then(|u| u.as_str()).ok_or_else(|| MiniError::invalid("url is required."))?;
            Ok(ShellIpc::OpenExternal(validate_external_url(url)?))
        }
        _ => Err(MiniError::invalid("Unknown message type.")),
    }
}

/// A fresh per-launch IPC nonce (32 random bytes, hex).
pub fn new_nonce() -> String {
    use std::io::Read;
    let mut b = [0u8; 32];
    let ok = std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_ok();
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
    let (program, args) = external_command(&url);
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
        for (op, want) in [("minimize", WindowOp::Minimize), ("zoom", WindowOp::Zoom), ("close", WindowOp::Close), ("startDrag", WindowOp::StartDrag)] {
            assert_eq!(parse(&format!(r#"{{"type":"window","op":"{op}"}}"#)).unwrap(), ShellIpc::Window(want));
        }
        assert!(parse(r#"{"type":"window","op":"fullscreen"}"#).is_err());
        assert!(parse(r#"{"type":"window"}"#).is_err());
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
    fn junk_is_rejected() {
        assert!(parse("").is_err());
        assert!(parse("null").is_err());
        assert!(parse(r#"{"type":"shell","cmd":"rm -rf /"}"#).is_err());
        assert!(parse(&"x".repeat(MAX_BODY + 1)).is_err());
    }

    #[test]
    fn external_command_passes_the_url_as_a_single_argument() {
        let (prog, args) = external_command("https://example.com/?a=1&b=$(id)");
        assert!(prog == "open" || prog == "xdg-open");
        assert_eq!(args, vec!["https://example.com/?a=1&b=$(id)".to_string()]);
    }
}
