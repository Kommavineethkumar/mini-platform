//! The one-time operator setup code (docs/PORTAL_API.md § Hosting).
//!
//! A portal with no operator yet would hand the server to whoever registers first. Instead the server
//! creates a setup code when it starts without an operator, prints it once on the console, and keeps only
//! its SHA-256 hash. Registering the first account needs that code; using it, or 24 hours, ends it. The
//! raw code is never stored, never logged and never returned by the API.

use crate::service::hash_token;
use crate::store::{Store, Tx};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::json;

/// How long a setup code stays valid.
pub const SETUP_CODE_TTL_MS: i64 = 24 * 3600 * 1000;
/// 32 symbols without 0/O and 1/I, so a code read from a terminal is hard to mistype.
const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUPS: usize = 5;
const GROUP_LEN: usize = 5;

/// A fresh code: 25 symbols of 5 bits (125 bits) as `ABCDE-FGHJK-...`.
pub fn generate() -> String {
    let mut bytes = [0u8; GROUPS * GROUP_LEN];
    rand::Rng::fill(&mut rand::rng(), &mut bytes);
    let mut out = String::with_capacity(GROUPS * (GROUP_LEN + 1));
    for (i, b) in bytes.iter().enumerate() {
        if i > 0 && i % GROUP_LEN == 0 {
            out.push('-');
        }
        out.push(ALPHABET[(*b & 31) as usize] as char);
    }
    out
}

/// What is hashed: upper case, without separators, so `abcde fghjk` and `ABCDE-FGHJK` are the same code.
fn normalise(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect()
}

pub fn hash_code(code: &str) -> String {
    hash_token(&normalise(code))
}

/// Compares two byte strings without stopping at the first difference. The length is not secret here
/// (both sides are SHA-256 hex digests), so a length mismatch may return early.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    std::hint::black_box(diff) == 0
}

/// Replaces any pending code with a new one and returns the raw code (shown once by the caller).
/// Fails when the portal already has an operator.
pub fn issue(tx: &mut dyn Tx) -> MiniResult<String> {
    if tx.user_count()? > 0 {
        return Err(MiniError::new(ErrorCode::Conflict, "This portal already has an operator, so it needs no setup code.")
            .with_detail(json!({"reason": "operator_exists"})));
    }
    let code = generate();
    let now = now_ms();
    tx.setup_code_put(&hash_code(&code), now, now + SETUP_CODE_TTL_MS)?;
    Ok(code)
}

/// Checks `given` against the pending code inside the registration transaction and, when it matches,
/// ends it (the caller creates the operator in the same transaction, so two requests cannot both win).
pub fn consume(tx: &mut dyn Tx, given: Option<&str>) -> MiniResult<()> {
    let need = |reason: &str, msg: &str| MiniError::forbidden(msg).with_detail(json!({"reason": reason}));
    let Some(given) = given.map(str::trim).filter(|g| !g.is_empty()) else {
        return Err(need(
            "setup_code_required",
            "This portal has no operator yet. Enter the setup code printed when the server started.",
        ));
    };
    if given.len() > 128 {
        return Err(need("setup_code_invalid", "That setup code is not right."));
    }
    let Some((hash, expires_at)) = tx.setup_code_get()? else {
        return Err(need(
            "setup_code_missing",
            "No setup code is active. On the server, run `mini portal setup-code --rotate` to get a new one.",
        ));
    };
    if !ct_eq(hash.as_bytes(), hash_code(given).as_bytes()) {
        return Err(need("setup_code_invalid", "That setup code is not right."));
    }
    if expires_at <= now_ms() {
        return Err(need(
            "setup_code_expired",
            "That setup code has expired. On the server, run `mini portal setup-code --rotate` to get a new one.",
        ));
    }
    tx.setup_code_delete()
}

/// Startup: when there is no operator, issues a code. Returns it for the one console line.
pub async fn issue_if_needed(store: &Store) -> MiniResult<Option<String>> {
    store
        .write(|tx| if tx.user_count()? == 0 { issue(tx).map(Some) } else { Ok(None) })
        .await
}

/// The text printed once at start (and by `mini portal setup-code --rotate`).
///
/// The link carries the code after `#`, which a browser never sends, so it stays out of every request and proxy log.
pub fn banner(code: &str, url: Option<&str>) -> String {
    let open = match url {
        Some(u) => {
            let u = u.trim_end_matches('/');
            // A loopback address opens only on this machine; say how to reach it from the person's own.
            let from_elsewhere = u.strip_prefix("http://127.0.0.1:").filter(|p| p.bytes().all(|b| b.is_ascii_digit())).map(|port| {
                format!("\n  From another computer, run `ssh -L {port}:127.0.0.1:{port} you@this-server` there first, then open the same link.")
            });
            format!("Open this link in a browser:\n\n    {u}/setup#code={code}\n{}", from_elsewhere.unwrap_or_default())
        }
        None => "Open this portal's address in a browser and enter the code there.".to_string(),
    };
    format!(
        "\nThis portal has no operator yet. {open}\n  Setup code: {code}\n  The first account you create runs the portal. The code works once and expires in 24 hours. It is shown only now; if you lose it, run `mini portal setup-code --rotate` on this server.\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_long_and_normalised() {
        let c = generate();
        assert_eq!(c.len(), 29);
        assert_eq!(hash_code(&c), hash_code(&c.to_lowercase().replace('-', " ")));
        assert_ne!(generate(), generate());
    }

    #[test]
    fn the_banner_leads_to_the_setup_page() {
        let public = banner("ABCDE-FGHJK", Some("https://portal.example.com/"));
        assert!(public.contains("    https://portal.example.com/setup#code=ABCDE-FGHJK\n"), "{public}");
        assert!(!public.contains("ssh"), "{public}");
        // The host that starts a portal on this computer reads the code from this line (`mini-host` local_portal.rs).
        assert!(public.lines().any(|l| l.trim() == "Setup code: ABCDE-FGHJK"), "{public}");
        let local = banner("ABCDE-FGHJK", Some("http://127.0.0.1:7420"));
        assert!(local.contains("http://127.0.0.1:7420/setup#code=ABCDE-FGHJK") && local.contains("ssh -L 7420:127.0.0.1:7420"), "{local}");
        assert!(!banner("ABCDE-FGHJK", None).contains("#code="));
    }

    #[test]
    fn ct_eq_compares_whole_strings() {
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"xbc"));
        assert!(!ct_eq(b"abc", b"ab"));
        assert!(ct_eq(b"", b""));
    }
}
