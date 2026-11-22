//! Cookies of the built-in engine, carried between engines (CONTRACT § 3.6): the `host.webview` ops
//! `cookies.export {store}` → `{cookies}` and `cookies.import {store, cookies}` → `{imported, skipped}`.
//!
//! This file is the part that touches no engine: the cookie shape, validation of what comes in, and the
//! conversions to and from what each engine's API uses (kept as plain data, so they are unit tested on
//! every platform). The engine calls live next to the engine code: `macos.rs` (`WKHTTPCookieStore`),
//! `gtk_cookies.rs` (the WebKitGTK cookie manager) and `win.rs` (`CoreWebView2CookieManager`).
//!
//! **Shapes.** Mini's own shape (what `cookies.export` returns) is `expires` in milliseconds, `sameSite` in lower
//! case and `partitionKey` a string. `cookies.import` also reads the shape of the host's engine layer
//! (`mini-host/src/engines/cookies.rs`, which carries cookies between engines): `expires` in unix seconds
//! (a number below 1e11 is seconds, since no milliseconds value that is still in the future is that small),
//! `-1` or absent for a session cookie, `sameSite` in any case (`Lax`, `no_restriction`) and `partitionKey` as an
//! object `{topLevelSite}`. Unknown fields are ignored.
//!
//! Cookie values are credentials. They are never logged and never part of an error message; `Debug`
//! prints the name and domain only.

use crate::ops::Store;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::fmt;

/// Most cookies one call may carry (browsers keep far fewer; this bounds memory and time).
pub const MAX_COOKIES: usize = 20_000;
const MAX_NAME: usize = 1024;
const MAX_VALUE: usize = 8192;
const MAX_DOMAIN: usize = 253;
const MAX_PATH: usize = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SameSite {
    Strict,
    Lax,
    None,
}

impl SameSite {
    pub fn as_str(self) -> &'static str {
        match self {
            SameSite::Strict => "strict",
            SameSite::Lax => "lax",
            SameSite::None => "none",
        }
    }

    pub fn parse(s: &str) -> Option<SameSite> {
        match s {
            "strict" => Some(SameSite::Strict),
            "lax" => Some(SameSite::Lax),
            "none" => Some(SameSite::None),
            _ => None,
        }
    }

    /// Any case, and the other spellings engines use: `Some(None)` is "no policy".
    pub fn parse_lenient(s: &str) -> Option<Option<SameSite>> {
        match s.to_ascii_lowercase().as_str() {
            "no_restriction" => Some(Some(SameSite::None)),
            "unspecified" | "" => Some(None),
            other => SameSite::parse(other).map(Some),
        }
    }
}

/// `expires` of an incoming cookie as milliseconds: zero or negative is a session cookie; below 1e11 the
/// number is unix seconds (see the module docs), otherwise it is milliseconds.
fn expiry_ms(f: f64) -> Option<i64> {
    if f <= 0.0 {
        None
    } else if f < 1.0e11 {
        Some((f * 1000.0).round() as i64)
    } else {
        Some(f.round() as i64)
    }
}

/// One cookie as the engines exchange it. `domain` is kept exactly as the engine reports it: a leading dot
/// means "this domain and its subdomains" (all three engines use that convention), none means host-only.
#[derive(Clone, PartialEq)]
pub struct Cookie {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub path: String,
    /// Milliseconds since the Unix epoch; `None` is a session cookie.
    pub expires: Option<i64>,
    pub http_only: bool,
    pub secure: bool,
    /// `None` when the engine does not say (macOS reports "no policy" this way).
    pub same_site: Option<SameSite>,
    /// CHIPS partition key (the top-level site). The three built-in engines cannot read or write it.
    pub partition_key: Option<String>,
}

impl fmt::Debug for Cookie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Cookie({} @ {}{}, value <redacted>)", self.name, self.domain, self.path)
    }
}

/// Why a cookie was not imported (it is counted in `skipped`, never an error for the whole call).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    /// Already expired.
    Expired,
    /// Name, value, domain or path that no engine would accept.
    Invalid,
    /// Carries a partition key, which the built-in engines cannot store (importing it unpartitioned
    /// would make it visible to every site).
    Partitioned,
}

impl Cookie {
    pub fn to_json(&self) -> Value {
        let mut o = Map::new();
        o.insert("name".into(), json!(self.name));
        o.insert("value".into(), json!(self.value));
        o.insert("domain".into(), json!(self.domain));
        o.insert("path".into(), json!(self.path));
        o.insert("expires".into(), self.expires.map_or(Value::Null, |ms| json!(ms)));
        o.insert("httpOnly".into(), json!(self.http_only));
        o.insert("secure".into(), json!(self.secure));
        o.insert("sameSite".into(), self.same_site.map_or(Value::Null, |s| json!(s.as_str())));
        if let Some(k) = &self.partition_key {
            o.insert("partitionKey".into(), json!(k));
        }
        Value::Object(o)
    }

    /// Parse one cookie of an import. Wrong types are an error (the message names the field, never a value).
    pub fn from_json(v: &Value) -> Result<Cookie, String> {
        let o = v.as_object().ok_or("is not an object")?;
        let text = |k: &str| -> Result<String, String> {
            match o.get(k) {
                Some(Value::String(s)) => Ok(s.clone()),
                Some(_) => Err(format!("{k} must be a string")),
                None => Err(format!("{k} is required")),
            }
        };
        let flag = |k: &str| -> Result<bool, String> {
            match o.get(k) {
                None | Some(Value::Null) => Ok(false),
                Some(Value::Bool(b)) => Ok(*b),
                Some(_) => Err(format!("{k} must be true or false")),
            }
        };
        let expires = match o.get("expires") {
            None | Some(Value::Null) => None,
            Some(Value::Number(n)) => {
                let f = n.as_f64().filter(|f| f.is_finite()).ok_or("expires must be a finite number")?;
                if f.abs() > 1.0e15 {
                    return Err("expires is out of range".into());
                }
                expiry_ms(f)
            }
            Some(_) => return Err("expires must be a number of milliseconds or null".into()),
        };
        let same_site = match o.get("sameSite") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => SameSite::parse_lenient(s).ok_or("sameSite must be strict, lax, none or null")?,
            Some(_) => return Err("sameSite must be strict, lax, none or null".into()),
        };
        let partition_key = match o.get("partitionKey") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => Some(s.clone()).filter(|s| !s.is_empty()),
            // the engine layer's CHIPS key: {topLevelSite, hasCrossSiteAncestor}
            Some(Value::Object(k)) => k.get("topLevelSite").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
            Some(_) => return Err("partitionKey must be a string".into()),
        };
        Ok(Cookie {
            name: text("name")?,
            value: text("value")?,
            domain: text("domain")?,
            path: text("path")?,
            expires,
            http_only: flag("httpOnly")?,
            secure: flag("secure")?,
            same_site,
            partition_key,
        })
    }

    /// Can this cookie be imported now? (`now_ms` is the current time.)
    pub fn check(&self, now_ms: i64) -> Result<(), Skip> {
        if self.partition_key.is_some() {
            return Err(Skip::Partitioned);
        }
        if !valid_token(&self.name, MAX_NAME, true) || !valid_token(&self.value, MAX_VALUE, false) {
            return Err(Skip::Invalid);
        }
        let host = self.domain.strip_prefix('.').unwrap_or(&self.domain);
        let host_ok = !host.is_empty()
            && self.domain.len() <= MAX_DOMAIN
            && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']'));
        if !host_ok || !self.path.starts_with('/') || !valid_token(&self.path, MAX_PATH, false) {
            return Err(Skip::Invalid);
        }
        if let Some(ms) = self.expires {
            if ms <= now_ms {
                return Err(Skip::Expired);
            }
        }
        Ok(())
    }
}

/// Cookie names, values and paths: no control characters and no `;` (it would end the cookie in the
/// `Cookie:` header); names may not be empty or contain `=`.
fn valid_token(s: &str, max: usize, is_name: bool) -> bool {
    if s.len() > max || (is_name && (s.is_empty() || s.contains('='))) {
        return false;
    }
    !s.chars().any(|c| c.is_control() || c == ';')
}

/// What an import did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Report {
    pub imported: usize,
    pub skipped: usize,
}

impl Report {
    pub fn to_json(self) -> Value {
        json!({ "imported": self.imported, "skipped": self.skipped })
    }
}

/// Keep the importable cookies; count the others.
pub fn partition_importable(cookies: Vec<Cookie>, now_ms: i64) -> (Vec<Cookie>, usize) {
    let total = cookies.len();
    let ok: Vec<Cookie> = cookies.into_iter().filter(|c| c.check(now_ms).is_ok()).collect();
    let skipped = total - ok.len();
    (ok, skipped)
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// `{store}` of both ops. `private` has no cookies to carry (CONTRACT § 3.6: it is never migrated).
pub fn parse_store(args: &Value) -> MiniResult<Store> {
    match args.get("store").and_then(|s| s.as_str()) {
        Some("personal") => Ok(Store::Personal),
        Some("agent") => Ok(Store::Agent),
        Some("private") => Err(MiniError::invalid("Private browsing is never carried between engines.")),
        Some(s) if s.starts_with(mini_host::engines::PROJECT_PREFIX) => Store::parse_name(s),
        Some(_) => Err(MiniError::invalid("store must be personal, agent or project-<key>.")),
        None => Err(MiniError::invalid("store is required.")),
    }
}

/// `cookies` of an import.
pub fn parse_cookies(args: &Value) -> MiniResult<Vec<Cookie>> {
    let list = args.get("cookies").and_then(|c| c.as_array()).ok_or_else(|| MiniError::invalid("cookies must be a list."))?;
    if list.len() > MAX_COOKIES {
        return Err(MiniError::invalid(format!("At most {MAX_COOKIES} cookies can be imported at once.")));
    }
    list.iter()
        .enumerate()
        .map(|(i, v)| Cookie::from_json(v).map_err(|e| MiniError::invalid(format!("cookies[{i}] {e}."))))
        .collect()
}

/// `{cookies}`, in a stable order.
pub fn export_json(mut cookies: Vec<Cookie>) -> Value {
    cookies.sort_by(|a, b| (&a.domain, &a.path, &a.name).cmp(&(&b.domain, &b.path, &b.name)));
    json!({ "cookies": cookies.iter().map(Cookie::to_json).collect::<Vec<_>>() })
}

// ---------------------------------------------------------------------------------------------------
// Conversions to and from the engines' own units. Pure, so they run in the unit tests everywhere; each
// platform's glue only moves the fields between these and the engine's objects.
// ---------------------------------------------------------------------------------------------------

/// Unix seconds, rounded up, for APIs that count whole seconds (libsoup): a cookie never expires early.
#[allow(dead_code)] // used by the Linux glue and the tests
pub fn expires_to_secs_ceil(ms: i64) -> i64 {
    ms.div_euclid(1000) + i64::from(ms.rem_euclid(1000) != 0)
}

/// Seconds as a float, for the APIs that take one (`NSDate`, WebView2).
#[allow(dead_code)] // used by the macOS and Windows glue and the tests
pub fn expires_to_secs_f64(ms: i64) -> f64 {
    ms as f64 / 1000.0
}

/// The other way round: a float of seconds (or whole seconds) back to milliseconds.
#[allow(dead_code)]
pub fn secs_f64_to_expires(secs: f64) -> Option<i64> {
    (secs.is_finite() && secs > 0.0).then(|| (secs * 1000.0).round() as i64)
}

/// The keys of an `NSHTTPCookie` property dictionary that Mini sets (the macOS glue maps each to the
/// matching `NSHTTPCookie…` constant; `HttpOnly` and `SameSite` are the literal keys Apple documents
/// for them).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)] // macOS glue and tests
pub enum NsKey {
    Name,
    Value,
    Domain,
    Path,
    Expires,
    Secure,
    Version,
    HttpOnly,
    SameSite,
}

#[derive(Debug, Clone, PartialEq)]
#[allow(dead_code)]
pub enum NsValue {
    Text(String),
    /// Seconds since 1970 (an `NSDate`).
    Date(f64),
}

/// The property dictionary for `+[NSHTTPCookie cookieWithProperties:]`. `Secure` and `HttpOnly` are set
/// only when true (their mere presence turns them on). No `SameSite` for `none` or unknown: the
/// property only knows `lax` and `strict`, and an absent policy is how WebKit stores "none".
#[allow(dead_code)]
pub fn ns_properties(c: &Cookie) -> Vec<(NsKey, NsValue)> {
    let mut p = vec![
        (NsKey::Name, NsValue::Text(c.name.clone())),
        (NsKey::Value, NsValue::Text(c.value.clone())),
        (NsKey::Domain, NsValue::Text(c.domain.clone())),
        (NsKey::Path, NsValue::Text(c.path.clone())),
        (NsKey::Version, NsValue::Text("0".into())),
    ];
    if let Some(ms) = c.expires {
        p.push((NsKey::Expires, NsValue::Date(expires_to_secs_f64(ms))));
    }
    if c.secure {
        p.push((NsKey::Secure, NsValue::Text("TRUE".into())));
    }
    if c.http_only {
        p.push((NsKey::HttpOnly, NsValue::Text("TRUE".into())));
    }
    match c.same_site {
        Some(SameSite::Lax) => p.push((NsKey::SameSite, NsValue::Text("lax".into()))),
        Some(SameSite::Strict) => p.push((NsKey::SameSite, NsValue::Text("strict".into()))),
        Some(SameSite::None) | None => {}
    }
    p
}

/// An `NSHTTPCookie` read back: `policy` is `sameSitePolicy` (`"lax"`, `"strict"` or nothing).
#[allow(dead_code)]
#[allow(clippy::too_many_arguments)]
pub fn from_ns(name: &str, value: &str, domain: &str, path: &str, expires_secs: Option<f64>, secure: bool, http_only: bool, policy: Option<&str>) -> Cookie {
    Cookie {
        name: name.into(),
        value: value.into(),
        domain: domain.into(),
        path: path.into(),
        expires: expires_secs.and_then(secs_f64_to_expires),
        http_only,
        secure,
        // Compared as text: the constants' type changed between SDKs (wry issue 1616).
        same_site: match policy {
            Some("lax") => Some(SameSite::Lax),
            Some("strict") => Some(SameSite::Strict),
            _ => None,
        },
        partition_key: None,
    }
}

/// `COREWEBVIEW2_COOKIE_SAME_SITE_KIND`: none 0, lax 1, strict 2.
#[allow(dead_code)]
pub fn webview2_same_site(s: Option<SameSite>) -> i32 {
    match s {
        Some(SameSite::Lax) => 1,
        Some(SameSite::Strict) => 2,
        Some(SameSite::None) | None => 0,
    }
}

/// WebView2 cannot tell "no SameSite" from `None`, so kind 0 is reported as `none`.
#[allow(dead_code)]
pub fn same_site_from_webview2(kind: i32) -> SameSite {
    match kind {
        1 => SameSite::Lax,
        2 => SameSite::Strict,
        _ => SameSite::None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Cookie {
        Cookie {
            name: "sid".into(),
            value: "s3cr3t-value".into(),
            domain: ".example.com".into(),
            path: "/".into(),
            expires: Some(4_102_444_800_000),
            http_only: true,
            secure: true,
            same_site: Some(SameSite::Lax),
            partition_key: None,
        }
    }

    #[test]
    fn json_round_trip_uses_the_contract_shape() {
        let c = sample();
        let v = c.to_json();
        assert_eq!(
            v,
            json!({"name":"sid","value":"s3cr3t-value","domain":".example.com","path":"/","expires":4102444800000i64,"httpOnly":true,"secure":true,"sameSite":"lax"})
        );
        assert_eq!(Cookie::from_json(&v).unwrap(), c);
        // a session cookie and an unspecified SameSite are null; a partition key is carried when present
        let s = Cookie { expires: None, same_site: None, partition_key: Some("https://top.example".into()), ..sample() };
        let v = s.to_json();
        assert_eq!(v["expires"], Value::Null);
        assert_eq!(v["sameSite"], Value::Null);
        assert_eq!(v["partitionKey"], "https://top.example");
        assert_eq!(Cookie::from_json(&v).unwrap(), s);
    }

    #[test]
    fn the_engine_layers_shape_is_read_too() {
        // mini-host/src/engines/cookies.rs: expires in unix seconds (float), "Lax", partitionKey as an object
        let c = Cookie::from_json(&json!({
            "name": "sid", "value": "v", "domain": ".example.com", "path": "/", "expires": 2000000000.5,
            "httpOnly": true, "secure": true, "sameSite": "Lax", "priority": "Medium", "size": 4
        }))
        .unwrap();
        assert_eq!((c.expires, c.same_site), (Some(2_000_000_000_500), Some(SameSite::Lax)));
        for (v, want) in [(json!(-1), None), (json!(0), None), (json!(null), None), (json!(1_794_068_835_000i64), Some(1_794_068_835_000i64)), (json!(1_794_068_835), Some(1_794_068_835_000))] {
            let c = Cookie::from_json(&json!({"name":"n","value":"v","domain":"a.test","path":"/","expires": v})).unwrap();
            assert_eq!(c.expires, want, "{v}");
        }
        for (s, want) in [("Strict", Some(SameSite::Strict)), ("LAX", Some(SameSite::Lax)), ("None", Some(SameSite::None)), ("no_restriction", Some(SameSite::None)), ("unspecified", None)] {
            let c = Cookie::from_json(&json!({"name":"n","value":"v","domain":"a.test","path":"/","sameSite": s})).unwrap();
            assert_eq!(c.same_site, want, "{s}");
        }
        let keyed = Cookie::from_json(&json!({"name":"n","value":"v","domain":"a.test","path":"/","partitionKey": {"topLevelSite": "https://top.test", "hasCrossSiteAncestor": false}})).unwrap();
        assert_eq!(keyed.partition_key.as_deref(), Some("https://top.test"));
        assert_eq!(keyed.check(0), Err(Skip::Partitioned));
        // a missing value is an error here, as it is for Mini's own shape
        assert!(Cookie::from_json(&json!({"name":"n","domain":"a.test","path":"/"})).is_err());
    }

    #[test]
    fn from_json_names_the_field_and_never_the_value() {
        for (v, want) in [
            (json!(5), "is not an object"),
            (json!({"value":"v","domain":"a.b","path":"/"}), "name is required"),
            (json!({"name":1,"value":"v","domain":"a.b","path":"/"}), "name must be a string"),
            (json!({"name":"n","value":"hunter2","domain":"a.b","path":"/","secure":"yes"}), "secure must be true or false"),
            (json!({"name":"n","value":"hunter2","domain":"a.b","path":"/","expires":"soon"}), "expires must be a number"),
            (json!({"name":"n","value":"hunter2","domain":"a.b","path":"/","sameSite":"sideways"}), "sameSite must be"),
            (json!({"name":"n","value":"hunter2","domain":"a.b","path":"/","expires":1e300}), "out of range"),
        ] {
            let e = Cookie::from_json(&v).unwrap_err();
            assert!(e.contains(want), "{e}");
            assert!(!e.contains("hunter2"));
        }
    }

    #[test]
    fn import_arguments_are_validated() {
        let ok = json!({"store":"personal","cookies":[sample().to_json()]});
        assert_eq!(parse_store(&ok).unwrap(), Store::Personal);
        assert_eq!(parse_store(&json!({"store":"agent"})).unwrap(), Store::Agent);
        for bad in [json!({}), json!({"store":"private"}), json!({"store":"work"}), json!({"store":3})] {
            assert_eq!(parse_store(&bad).unwrap_err().code, mini_contract::ErrorCode::InvalidInput, "{bad}");
        }
        assert_eq!(parse_cookies(&ok).unwrap().len(), 1);
        assert!(parse_cookies(&json!({})).is_err());
        assert!(parse_cookies(&json!({"cookies":"x"})).is_err());
        let e = parse_cookies(&json!({"cookies":[sample().to_json(), {"name":"x"}]})).unwrap_err();
        assert!(e.message.contains("cookies[1]"), "{}", e.message);
        let many = json!({"cookies": vec![sample().to_json(); MAX_COOKIES + 1]});
        assert!(parse_cookies(&many).is_err());
    }

    #[test]
    fn semantic_problems_skip_the_cookie_instead_of_failing_the_call() {
        let now = 1_700_000_000_000;
        assert_eq!(sample().check(now), Ok(()));
        assert_eq!(Cookie { expires: Some(now), ..sample() }.check(now), Err(Skip::Expired));
        assert_eq!(Cookie { expires: Some(1), ..sample() }.check(now), Err(Skip::Expired));
        assert_eq!(Cookie { expires: None, ..sample() }.check(now), Ok(()));
        assert_eq!(Cookie { partition_key: Some("https://a.example".into()), ..sample() }.check(now), Err(Skip::Partitioned));
        for bad in [
            Cookie { name: String::new(), ..sample() },
            Cookie { name: "a=b".into(), ..sample() },
            Cookie { name: "a;b".into(), ..sample() },
            Cookie { value: "x\r\nSet-Cookie: y=1".into(), ..sample() },
            Cookie { value: "a;b".into(), ..sample() },
            Cookie { value: "v".repeat(MAX_VALUE + 1), ..sample() },
            Cookie { domain: String::new(), ..sample() },
            Cookie { domain: ".".into(), ..sample() },
            Cookie { domain: "exa mple.com".into(), ..sample() },
            Cookie { domain: "a/b".into(), ..sample() },
            Cookie { path: "no-slash".into(), ..sample() },
            Cookie { path: "/a;b".into(), ..sample() },
        ] {
            assert_eq!(bad.check(now), Err(Skip::Invalid), "{bad:?}");
        }
        // host-only, IPv6 and localhost domains are fine
        for d in ["example.com", ".example.com", "localhost", "127.0.0.1", "[::1]"] {
            assert_eq!(Cookie { domain: d.into(), ..sample() }.check(now), Ok(()), "{d}");
        }
        let (ok, skipped) = partition_importable(vec![sample(), Cookie { path: "x".into(), ..sample() }, Cookie { expires: Some(5), ..sample() }], now);
        assert_eq!((ok.len(), skipped), (1, 2));
    }

    #[test]
    fn debug_and_errors_never_show_the_value() {
        let c = sample();
        let d = format!("{c:?} {:?}", vec![c.clone()]);
        assert!(!d.contains("s3cr3t-value"), "{d}");
        assert!(d.contains("sid") && d.contains(".example.com"));
        assert_eq!(Report { imported: 2, skipped: 1 }.to_json(), json!({"imported":2,"skipped":1}));
    }

    #[test]
    fn export_is_sorted_and_stable() {
        let a = Cookie { domain: "b.example".into(), ..sample() };
        let b = Cookie { domain: "a.example".into(), name: "z".into(), ..sample() };
        let c = Cookie { domain: "a.example".into(), name: "y".into(), ..sample() };
        let v = export_json(vec![a, b, c]);
        let names: Vec<_> = v["cookies"].as_array().unwrap().iter().map(|c| format!("{}:{}", c["domain"].as_str().unwrap(), c["name"].as_str().unwrap())).collect();
        assert_eq!(names, ["a.example:y", "a.example:z", "b.example:sid"]);
    }

    #[test]
    fn expiry_units() {
        assert_eq!(expires_to_secs_ceil(1_000), 1);
        assert_eq!(expires_to_secs_ceil(1_001), 2);
        assert_eq!(expires_to_secs_ceil(1_999), 2);
        assert_eq!(expires_to_secs_ceil(0), 0);
        assert_eq!(expires_to_secs_f64(1_500), 1.5);
        assert_eq!(secs_f64_to_expires(1.5), Some(1_500));
        assert_eq!(secs_f64_to_expires(1_700_000_000.123), Some(1_700_000_000_123));
        // an engine's "no expiry" markers (0, negative, NaN) are session cookies
        assert_eq!(secs_f64_to_expires(0.0), None);
        assert_eq!(secs_f64_to_expires(-1.0), None);
        assert_eq!(secs_f64_to_expires(f64::NAN), None);
    }

    #[test]
    fn nshttpcookie_properties_keep_every_attribute() {
        let p = ns_properties(&sample());
        let get = |k: NsKey| p.iter().find(|(key, _)| *key == k).map(|(_, v)| v.clone());
        assert_eq!(get(NsKey::Name), Some(NsValue::Text("sid".into())));
        assert_eq!(get(NsKey::Domain), Some(NsValue::Text(".example.com".into())));
        assert_eq!(get(NsKey::Path), Some(NsValue::Text("/".into())));
        assert_eq!(get(NsKey::Expires), Some(NsValue::Date(4_102_444_800.0)));
        assert_eq!(get(NsKey::Secure), Some(NsValue::Text("TRUE".into())));
        assert_eq!(get(NsKey::HttpOnly), Some(NsValue::Text("TRUE".into())));
        assert_eq!(get(NsKey::SameSite), Some(NsValue::Text("lax".into())));
        // strict, and the flags that are off are simply absent
        let q = ns_properties(&Cookie { secure: false, http_only: false, expires: None, same_site: Some(SameSite::Strict), ..sample() });
        assert!(q.iter().all(|(k, _)| !matches!(k, NsKey::Secure | NsKey::HttpOnly | NsKey::Expires)));
        assert!(q.contains(&(NsKey::SameSite, NsValue::Text("strict".into()))));
        // none: no policy property
        let n = ns_properties(&Cookie { same_site: Some(SameSite::None), ..sample() });
        assert!(n.iter().all(|(k, _)| *k != NsKey::SameSite));
    }

    #[test]
    fn nshttpcookie_read_back() {
        let c = from_ns("sid", "v", ".example.com", "/p", Some(4_102_444_800.0), true, true, Some("strict"));
        assert_eq!(c.expires, Some(4_102_444_800_000));
        assert_eq!((c.secure, c.http_only, c.same_site), (true, true, Some(SameSite::Strict)));
        assert_eq!(from_ns("a", "b", "x.test", "/", None, false, false, None).expires, None);
        assert_eq!(from_ns("a", "b", "x.test", "/", None, false, false, None).same_site, None);
        assert_eq!(from_ns("a", "b", "x.test", "/", None, false, false, Some("lax")).same_site, Some(SameSite::Lax));
        assert_eq!(from_ns("a", "b", "x.test", "/", None, false, false, Some("whatever")).same_site, None);
        // what we write is what we read
        let back = {
            let p = ns_properties(&sample());
            let text = |k: NsKey| p.iter().find_map(|(key, v)| (*key == k).then(|| if let NsValue::Text(t) = v { t.clone() } else { String::new() }));
            let date = p.iter().find_map(|(k, v)| (*k == NsKey::Expires).then_some(if let NsValue::Date(d) = v { *d } else { 0.0 }));
            from_ns(&text(NsKey::Name).unwrap(), &text(NsKey::Value).unwrap(), &text(NsKey::Domain).unwrap(), &text(NsKey::Path).unwrap(), date, text(NsKey::Secure).is_some(), text(NsKey::HttpOnly).is_some(), text(NsKey::SameSite).as_deref())
        };
        assert_eq!(back, sample());
    }

    #[test]
    fn webview2_same_site_kinds() {
        for (s, k) in [(Some(SameSite::Lax), 1), (Some(SameSite::Strict), 2), (Some(SameSite::None), 0), (None, 0)] {
            assert_eq!(webview2_same_site(s), k);
        }
        assert_eq!((same_site_from_webview2(0), same_site_from_webview2(1), same_site_from_webview2(2)), (SameSite::None, SameSite::Lax, SameSite::Strict));
        assert_eq!(same_site_from_webview2(9), SameSite::None);
    }
}
