//! Cookies in one engine-neutral shape, so they can be carried from one engine to another
//! (CONTRACT § 3.6 "One profile, several engines").
//!
//! ```jsonc
//! { "name": "sid", "value": "…", "domain": ".example.com", "path": "/",
//!   "expires": 1767225600.5,          // unix seconds; absent or -1 = session cookie
//!   "httpOnly": true, "secure": true,
//!   "sameSite": "Lax",                // Strict | Lax | None; absent = the engine's default
//!   "partitionKey": { "topLevelSite": "https://example.com", "hasCrossSiteAncestor": false } }   // CHIPS, optional
//! ```

use super::cdp::Cdp;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Map, Value};

pub const MAX_COOKIES: usize = 20_000;
const MAX_VALUE: usize = 8192;

/// Any engine's cookie (CDP `Network.Cookie`, or the canonical shape) → the canonical shape.
/// `None` for something that is not a usable cookie.
pub fn normalize(v: &Value) -> Option<Value> {
    let o = v.as_object()?;
    let name = o.get("name")?.as_str()?;
    let value = o.get("value").and_then(Value::as_str).unwrap_or("");
    let domain = o.get("domain")?.as_str()?.trim();
    if domain.is_empty() || domain.len() > 253 || name.len() + value.len() > MAX_VALUE || name.contains([';', '\r', '\n']) {
        return None;
    }
    let mut c = Map::new();
    c.insert("name".into(), json!(name));
    c.insert("value".into(), json!(value));
    c.insert("domain".into(), json!(domain));
    c.insert("path".into(), json!(o.get("path").and_then(Value::as_str).filter(|p| p.starts_with('/')).unwrap_or("/")));
    let session = o.get("session").and_then(Value::as_bool).unwrap_or(false);
    if let Some(e) = o.get("expires").and_then(Value::as_f64) {
        // The built-in engines (mini-desktop) report milliseconds, CDP reports seconds. Any value past
        // the year 5138 in seconds is really milliseconds.
        let e = if e > 1e11 { e / 1000.0 } else { e };
        if !session && e > 0.0 {
            c.insert("expires".into(), json!(e));
        }
    }
    c.insert("httpOnly".into(), json!(o.get("httpOnly").and_then(Value::as_bool).unwrap_or(false)));
    c.insert("secure".into(), json!(o.get("secure").and_then(Value::as_bool).unwrap_or(false)));
    if let Some(s) = o.get("sameSite").and_then(Value::as_str) {
        let s = match s.to_ascii_lowercase().as_str() {
            "strict" => "Strict",
            "lax" => "Lax",
            "none" | "no_restriction" => "None",
            _ => "",
        };
        if !s.is_empty() {
            c.insert("sameSite".into(), json!(s));
        }
    }
    match o.get("partitionKey") {
        Some(Value::Object(p)) if p.get("topLevelSite").and_then(Value::as_str).is_some() => {
            c.insert(
                "partitionKey".into(),
                json!({ "topLevelSite": p["topLevelSite"], "hasCrossSiteAncestor": p.get("hasCrossSiteAncestor").and_then(Value::as_bool).unwrap_or(false) }),
            );
        }
        // Older Chromium builds report the key as a plain site string.
        Some(Value::String(s)) if !s.is_empty() => {
            c.insert("partitionKey".into(), json!({ "topLevelSite": s, "hasCrossSiteAncestor": false }));
        }
        _ => {}
    }
    Some(Value::Object(c))
}

fn expired(c: &Value) -> bool {
    c.get("expires").and_then(Value::as_f64).is_some_and(|e| e > 0.0 && e < mini_contract::now_ms() as f64 / 1000.0)
}

/// Canonical cookie → CDP `Network.CookieParam`.
pub fn to_cdp(c: &Value) -> Value {
    let mut p = json!({
        "name": c["name"], "value": c["value"], "domain": c["domain"], "path": c["path"],
        "httpOnly": c["httpOnly"], "secure": c["secure"],
    });
    if let Some(e) = c.get("expires").and_then(Value::as_f64) {
        p["expires"] = json!(e);
    }
    if let Some(s) = c.get("sameSite") {
        p["sameSite"] = s.clone();
    }
    if let Some(k) = c.get("partitionKey") {
        p["partitionKey"] = k.clone();
    }
    p
}

/// Every cookie of the browser's default context (`Storage.getCookies`).
pub async fn export(cdp: &Cdp) -> MiniResult<Vec<Value>> {
    let r = cdp.send("Storage.getCookies", json!({}), None).await?;
    Ok(r.get("cookies").and_then(Value::as_array).map(|a| a.iter().filter_map(normalize).collect()).unwrap_or_default())
}

/// Set cookies (`Storage.setCookies`). Returns `(imported, skipped)`. A batch the engine refuses is
/// retried one by one, so one bad cookie does not cost the rest.
pub async fn import(cdp: &Cdp, cookies: &[Value]) -> MiniResult<(usize, usize)> {
    if cookies.len() > MAX_COOKIES {
        return Err(MiniError::invalid(format!("At most {MAX_COOKIES} cookies at a time.")));
    }
    let mut skipped = 0;
    let mut good = Vec::new();
    for c in cookies {
        match normalize(c) {
            Some(n) if !expired(&n) => good.push(to_cdp(&n)),
            _ => skipped += 1,
        }
    }
    let mut imported = 0;
    for chunk in good.chunks(500) {
        if cdp.send("Storage.setCookies", json!({ "cookies": chunk }), None).await.is_ok() {
            imported += chunk.len();
            continue;
        }
        for one in chunk {
            if cdp.send("Storage.setCookies", json!({ "cookies": [one] }), None).await.is_ok() {
                imported += 1;
            } else {
                skipped += 1;
            }
        }
    }
    Ok((imported, skipped))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_cdp_cookies() {
        let c = normalize(&json!({
            "name": "sid", "value": "1", "domain": ".a.test", "path": "/x", "expires": 2000000000.5, "size": 4,
            "httpOnly": true, "secure": true, "session": false, "sameSite": "Strict", "priority": "Medium",
            "partitionKey": { "topLevelSite": "https://a.test", "hasCrossSiteAncestor": false }
        }))
        .unwrap();
        assert_eq!(c["httpOnly"], true);
        assert_eq!(c["sameSite"], "Strict");
        assert_eq!(c["expires"], 2000000000.5);
        assert_eq!(c["partitionKey"]["topLevelSite"], "https://a.test");
        assert!(c.get("priority").is_none());
        let p = to_cdp(&c);
        assert_eq!(p["path"], "/x");
        assert_eq!(p["partitionKey"]["hasCrossSiteAncestor"], false);
    }

    #[test]
    fn session_cookies_have_no_expiry_and_junk_is_dropped() {
        // mini-desktop's shape: milliseconds and lower-case SameSite.
        let d = normalize(&json!({ "name": "a", "value": "b", "domain": "x.test", "expires": 2000000000500.0, "sameSite": "lax", "httpOnly": true })).unwrap();
        assert_eq!(d["expires"], 2000000000.5);
        assert_eq!(d["sameSite"], "Lax");
        let c = normalize(&json!({ "name": "a", "value": "b", "domain": "x.test", "expires": -1, "session": true, "sameSite": "no_restriction" })).unwrap();
        assert!(c.get("expires").is_none());
        assert_eq!(c["sameSite"], "None");
        assert_eq!(c["path"], "/");
        assert!(normalize(&json!({ "name": "a", "value": "b" })).is_none());
        assert!(normalize(&json!({ "name": "a;b", "value": "b", "domain": "x" })).is_none());
        assert_eq!(normalize(&json!({ "name": "a", "domain": "x", "partitionKey": "https://x" })).unwrap()["partitionKey"]["topLevelSite"], "https://x");
        assert!(expired(&json!({ "expires": 1000.0 })));
        assert!(!expired(&json!({})));
    }
}
