//! `host.webview` op `data.clear` (CONTRACT § 3.1.1, PAR10): clear one data store's cookies, cache or site storage,
//! for every site or for the sites named, from a time on or for all time.
//!
//! [`DataClear::parse`] is the one check of the arguments. The host runs it before any engine sees the call, so every
//! engine gets the same validated plan. An engine that cannot do what the plan asks refuses with `unsupported` and a
//! `detail.reason` from [`reason`]; it never answers a made-up success.

use crate::{MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const OP: &str = "data.clear";
/// The most sites one call may name.
pub const ORIGINS_MAX: usize = 100;
/// `since` past this is not a time in milliseconds (the year 5138).
const SINCE_MAX: u64 = 100_000_000_000_000;

/// What `data.clear` can clear. `storage` is what sites keep on the device themselves: local storage, IndexedDB,
/// service workers, the Cache API and file systems. `cache` is the engine's own HTTP cache.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DataKind {
    Cookies,
    Cache,
    Storage,
}

impl DataKind {
    pub const ALL: [DataKind; 3] = [DataKind::Cookies, DataKind::Cache, DataKind::Storage];
    pub fn as_str(&self) -> &'static str {
        match self {
            DataKind::Cookies => "cookies",
            DataKind::Cache => "cache",
            DataKind::Storage => "storage",
        }
    }
    pub fn parse(s: &str) -> Option<DataKind> {
        DataKind::ALL.into_iter().find(|k| k.as_str() == s)
    }
}

/// Why an engine refused a `data.clear` it was given (`detail.reason`, with `detail.code: "unsupported"`).
pub mod reason {
    /// The engine cannot clear data at all yet.
    pub const UNSUPPORTED: &str = "unsupported";
    /// The engine cannot clear from a time on, only all time.
    pub const SINCE: &str = "since";
    /// The engine keeps one cache for every site and cannot clear one site's part of it.
    pub const CACHE_BY_SITE: &str = "cache_by_site";
    /// The engine can clear site storage only for sites it is told.
    pub const STORAGE_ALL_SITES: &str = "storage_all_sites";
}

/// The validated arguments of `data.clear`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataClear {
    /// `personal`, `agent`, `private` or `project-<key>`.
    pub store: String,
    /// Normalised http(s) origins, none twice. `None`: every site.
    pub origins: Option<Vec<String>>,
    /// Milliseconds since the epoch. `None` (or `0` in the call): all time.
    pub since: Option<u64>,
    /// At least one, none twice, in the order given.
    pub kinds: Vec<DataKind>,
}

impl DataClear {
    pub fn parse(args: &Value) -> MiniResult<DataClear> {
        let store = match args.get("store") {
            Some(Value::String(s)) if valid_store(s) => s.clone(),
            Some(Value::String(_)) => return Err(MiniError::invalid("store must be personal, agent, private or project-<key>.")),
            _ => return Err(MiniError::invalid("store is required: personal, agent, private or project-<key>.")),
        };
        let origins = match args.get("origins") {
            None | Some(Value::Null) => None,
            Some(Value::Array(list)) => {
                if list.is_empty() {
                    return Err(MiniError::invalid("origins must name at least one site. Leave it out to clear every site."));
                }
                if list.len() > ORIGINS_MAX {
                    return Err(MiniError::invalid(format!("At most {ORIGINS_MAX} sites at a time.")));
                }
                let mut out: Vec<String> = Vec::with_capacity(list.len());
                for v in list {
                    let o = v.as_str().ok_or_else(|| MiniError::invalid("Each origin must be text such as https://example.com."))?;
                    let o = parse_origin(o)?;
                    if !out.contains(&o) {
                        out.push(o);
                    }
                }
                Some(out)
            }
            Some(_) => return Err(MiniError::invalid("origins must be a list such as [\"https://example.com\"].")),
        };
        let since = match args.get("since") {
            None | Some(Value::Null) => None,
            Some(v) => match v.as_u64() {
                Some(0) => None,
                Some(ms) if ms <= SINCE_MAX => Some(ms),
                _ => return Err(MiniError::invalid("since must be a time in milliseconds since 1970, or left out for all time.")),
            },
        };
        let list = args.get("kinds").and_then(Value::as_array).ok_or_else(|| MiniError::invalid("kinds is required: a list of cookies, cache and storage."))?;
        let mut kinds: Vec<DataKind> = Vec::with_capacity(3);
        for v in list {
            let k = v.as_str().and_then(DataKind::parse).ok_or_else(|| MiniError::invalid("Each kind must be cookies, cache or storage."))?;
            if !kinds.contains(&k) {
                kinds.push(k);
            }
        }
        if kinds.is_empty() {
            return Err(MiniError::invalid("kinds must name at least one of cookies, cache and storage."));
        }
        Ok(DataClear { store, origins, since, kinds })
    }

    pub fn has(&self, kind: DataKind) -> bool {
        self.kinds.contains(&kind)
    }

    /// The canonical arguments, as passed on to an engine.
    pub fn to_args(&self) -> Value {
        let mut v = json!({ "store": self.store, "kinds": self.kinds });
        if let Some(o) = &self.origins {
            v["origins"] = json!(o);
        }
        if let Some(s) = self.since {
            v["since"] = json!(s);
        }
        v
    }
}

/// The answer of `data.clear`. `cleared` is `false` when the engine had nothing of that store to clear (it was never
/// used there), `true` when it cleared what was asked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataClearResult {
    pub cleared: bool,
    pub engine: String,
    pub store: String,
    pub kinds: Vec<DataKind>,
}

/// A store name `data.clear` takes: `personal`, `agent`, `private` or `project-<key>` (1 to 32 of `a-z 0-9 -`, not
/// starting or ending with `-`; the same rule as a project profile's key in `create`).
pub fn valid_store(s: &str) -> bool {
    match s {
        "personal" | "agent" | "private" => true,
        _ => s.strip_prefix("project-").is_some_and(|k| {
            !k.is_empty()
                && k.len() <= 32
                && k.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !k.starts_with('-')
                && !k.ends_with('-')
        }),
    }
}

/// An http(s) origin, normalised: `scheme://host[:port]` in lower case, a default port dropped, one trailing `/`
/// allowed. A path, query, fragment, user name, other scheme or non-ASCII host is refused (send an IDN host in its
/// `xn--` form, as `URL.origin` gives it).
pub fn parse_origin(s: &str) -> MiniResult<String> {
    let bad = || MiniError::invalid(format!("{} is not a web site origin such as https://example.com.", shown(s)));
    let lower = s.trim().to_ascii_lowercase();
    let (scheme, rest) = if let Some(r) = lower.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = lower.strip_prefix("http://") {
        ("http", r)
    } else {
        return Err(bad());
    };
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    if rest.is_empty() || rest.contains(['/', '?', '#', '@', '\\']) || !rest.is_ascii() {
        return Err(bad());
    }
    let (host, port) = if let Some(r) = rest.strip_prefix('[') {
        let (h, after) = r.split_once(']').ok_or_else(bad)?;
        if h.is_empty() || !h.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.') {
            return Err(bad());
        }
        let port = match after {
            "" => None,
            p => Some(p.strip_prefix(':').ok_or_else(bad)?),
        };
        (format!("[{h}]"), port)
    } else {
        let (h, port) = match rest.split_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (rest, None),
        };
        let ok = !h.is_empty()
            && h.len() <= 253
            && h.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
        if !ok {
            return Err(bad());
        }
        (h.to_string(), port)
    };
    let port = match port {
        None => None,
        Some(p) => {
            if p.is_empty() || p.len() > 5 || !p.bytes().all(|b| b.is_ascii_digit()) {
                return Err(bad());
            }
            match p.parse::<u16>() {
                Ok(0) | Err(_) => return Err(bad()),
                Ok(n) if (scheme == "https" && n == 443) || (scheme == "http" && n == 80) => None,
                Ok(n) => Some(n),
            }
        }
    };
    Ok(match port {
        Some(n) => format!("{scheme}://{host}:{n}"),
        None => format!("{scheme}://{host}"),
    })
}

/// A caller's text in an error, cut short and without control characters.
fn shown(s: &str) -> String {
    let t: String = s.chars().filter(|c| !c.is_control()).take(80).collect();
    if t.is_empty() {
        "That".into()
    } else {
        format!("\"{t}\"")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_whole_shape() {
        let p = DataClear::parse(&json!({
            "store": "personal", "origins": ["https://Example.com/", "http://a.test:8080", "https://example.com:443"],
            "since": 1_700_000_000_000u64, "kinds": ["cookies", "storage", "cookies"]
        }))
        .unwrap();
        assert_eq!(p.store, "personal");
        assert_eq!(p.origins, Some(vec!["https://example.com".to_string(), "http://a.test:8080".to_string()]));
        assert_eq!(p.since, Some(1_700_000_000_000));
        assert_eq!(p.kinds, vec![DataKind::Cookies, DataKind::Storage]);
        assert!(p.has(DataKind::Storage) && !p.has(DataKind::Cache));
        assert_eq!(
            p.to_args(),
            json!({ "store": "personal", "origins": ["https://example.com", "http://a.test:8080"], "since": 1_700_000_000_000u64, "kinds": ["cookies", "storage"] })
        );
    }

    #[test]
    fn every_site_and_all_time_are_the_defaults() {
        let p = DataClear::parse(&json!({ "store": "project-acme", "kinds": ["cache"], "origins": null, "since": 0 })).unwrap();
        assert_eq!(p.origins, None);
        assert_eq!(p.since, None);
        assert_eq!(p.to_args(), json!({ "store": "project-acme", "kinds": ["cache"] }));
    }

    #[test]
    fn refuses_bad_arguments() {
        let bad = [
            json!({ "kinds": ["cookies"] }),
            json!({ "store": "default", "kinds": ["cookies"] }),
            json!({ "store": "project-../x", "kinds": ["cookies"] }),
            json!({ "store": "project-", "kinds": ["cookies"] }),
            json!({ "store": 3, "kinds": ["cookies"] }),
            json!({ "store": "personal" }),
            json!({ "store": "personal", "kinds": [] }),
            json!({ "store": "personal", "kinds": ["history"] }),
            json!({ "store": "personal", "kinds": "cookies" }),
            json!({ "store": "personal", "kinds": ["cookies"], "origins": [] }),
            json!({ "store": "personal", "kinds": ["cookies"], "origins": "https://a.test" }),
            json!({ "store": "personal", "kinds": ["cookies"], "origins": [7] }),
            json!({ "store": "personal", "kinds": ["cookies"], "origins": ["file:///etc"] }),
            json!({ "store": "personal", "kinds": ["cookies"], "since": -1 }),
            json!({ "store": "personal", "kinds": ["cookies"], "since": 1.5 }),
            json!({ "store": "personal", "kinds": ["cookies"], "since": "yesterday" }),
            json!({ "store": "personal", "kinds": ["cookies"], "since": SINCE_MAX + 1 }),
        ];
        for args in bad {
            let e = DataClear::parse(&args).expect_err(&args.to_string());
            assert_eq!(e.code, crate::ErrorCode::InvalidInput, "{args}");
        }
        let many: Vec<String> = (0..=ORIGINS_MAX).map(|i| format!("https://s{i}.test")).collect();
        assert!(DataClear::parse(&json!({ "store": "personal", "kinds": ["cookies"], "origins": many })).is_err());
    }

    #[test]
    fn origins_are_http_or_https_and_nothing_more() {
        assert_eq!(parse_origin("HTTPS://WWW.Example.COM").unwrap(), "https://www.example.com");
        assert_eq!(parse_origin("http://localhost:80/").unwrap(), "http://localhost");
        assert_eq!(parse_origin("https://localhost:80").unwrap(), "https://localhost:80");
        assert_eq!(parse_origin("http://127.0.0.1:3000").unwrap(), "http://127.0.0.1:3000");
        assert_eq!(parse_origin("https://[::1]:8443").unwrap(), "https://[::1]:8443");
        assert_eq!(parse_origin("https://xn--bcher-kva.example").unwrap(), "https://xn--bcher-kva.example");
        for bad in [
            "", "example.com", "ftp://example.com", "javascript:alert(1)", "https://", "https:///", "https://a.test/path",
            "https://a.test?x", "https://a.test#x", "https://user@a.test", "https://a..test", "https://.a.test",
            "https://a.test:", "https://a.test:0", "https://a.test:65536", "https://a.test:8a", "https://bücher.example",
            "https://[::1", "https://[zz]", "https://a.test//", "https://a test",
        ] {
            assert!(parse_origin(bad).is_err(), "{bad} must be refused");
        }
    }

    #[test]
    fn stores_follow_the_project_key_rule() {
        for ok in ["personal", "agent", "private", "project-acme", "project-a-1"] {
            assert!(valid_store(ok), "{ok}");
        }
        for bad in ["", "default", "Personal", "project-", "project--a", "project-a-", "project-A", "project-a/b", &format!("project-{}", "a".repeat(33))] {
            assert!(!valid_store(bad), "{bad}");
        }
    }

    #[test]
    fn the_answer_is_camel_case_json() {
        let r = DataClearResult { cleared: true, engine: "system".into(), store: "personal".into(), kinds: vec![DataKind::Cookies] };
        assert_eq!(serde_json::to_value(&r).unwrap(), json!({ "cleared": true, "engine": "system", "store": "personal", "kinds": ["cookies"] }));
    }
}
