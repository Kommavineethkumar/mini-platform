//! How far one entry of `net.fetch` `hosts` reaches (CONTRACT § 3). `*.example.com` is one site and what belongs to it. `*.com`
//! and `*.co.uk` look the same and are every site under an ending anyone can register a name in, so the install review and the
//! portal's scan say so, as they do for `*`.
//!
//! This only words and marks an entry; what it matches is `check_host` in `mini-caps`. The TypeScript twin is `wideHost` in
//! `sdk/types/capabilities.ts`: both run `sdk/js/contract/host-range.cases.json`. Change the three together.
//!
//! The endings under a country are the common ones, not the whole public suffix list: a place where a company hands out names
//! (`*.github.io`) is not among them.
//!
//! No I/O here (docs/dev/CONVENTIONS.md).

use serde_json::{Map, Value};

/// Second parts under which a country's names are registered (`co.uk`, `com.au`, `or.jp`).
const SECOND: &[&str] = &["ac", "co", "com", "edu", "go", "gob", "gouv", "gov", "ltd", "mil", "ne", "net", "nom", "or", "org", "plc", "sch"];
/// Endings of one country only, whose second part is an ordinary name elsewhere (`id.me` is a company).
const EXACT: &[&str] = &["me.uk", "nhs.uk", "id.au", "asn.au", "firm.in", "gen.in", "ind.in", "my.id", "web.id"];
/// A wildcard never matches these (`is_local_host` in mini-caps), so `*.local` reaches nothing.
const LOCAL: &[&str] = &["internal", "local", "localhost"];

/// An entry that reaches further than one site.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Wide {
    /// Every public site.
    Anywhere,
    /// Every site whose name ends so (`com`, `co.uk`).
    Ending(String),
}

impl Wide {
    /// "any website", "any website ending in .com".
    pub fn words(&self) -> String {
        match self {
            Wide::Anywhere => "any website".into(),
            Wide::Ending(end) => format!("any website ending in .{end}"),
        }
    }
}

/// What `entry` reaches when that is more than one site; `None` for a named host and for one site's subdomains.
pub fn wide(entry: &str) -> Option<Wide> {
    let entry = entry.trim().to_ascii_lowercase();
    let host = match entry.rsplit_once(':') {
        Some((host, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => host,
        _ => entry.as_str(),
    };
    if host == "*" || host == "*.*" {
        return Some(Wide::Anywhere);
    }
    let end = host.strip_prefix("*.")?.trim_end_matches('.');
    let parts: Vec<&str> = end.split('.').collect();
    let registry = match parts[..] {
        [one] => !one.is_empty() && !LOCAL.contains(&one),
        [second, country] => (country.len() == 2 && SECOND.contains(&second)) || EXACT.contains(&end),
        _ => false,
    };
    registry.then(|| Wide::Ending(end.to_string()))
}

/// The wide entries of a `net.fetch` request, in words and in the order declared, each once. Empty when every entry is one site.
pub fn wide_words(constraints: &Map<String, Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in constraints.get("hosts").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).filter_map(wide) {
        if w == Wide::Anywhere {
            return vec![w.words()];
        }
        if !out.contains(&w.words()) {
            out.push(w.words());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/host-range.cases.json");
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() > 20);
        for c in cases {
            let host = c["host"].as_str().unwrap();
            assert_eq!(wide(host).map(|w| w.words()).as_deref(), c["wide"].as_str(), "{host}");
        }
    }

    #[test]
    fn the_wide_entries_of_a_list_are_said_once() {
        let of = |hosts: Value| wide_words(serde_json::json!({ "hosts": hosts }).as_object().unwrap());
        assert!(of(serde_json::json!(["api.example.com", "*.example.com"])).is_empty());
        assert_eq!(of(serde_json::json!(["api.example.com", "*.com", "*.COM:443", "*.co.uk"])), ["any website ending in .com", "any website ending in .co.uk"]);
        assert_eq!(of(serde_json::json!(["*.com", "*"])), ["any website"], "any website covers the rest");
        assert!(wide_words(&Map::new()).is_empty());
    }
}
