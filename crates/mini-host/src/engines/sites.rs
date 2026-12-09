//! X-ray, first step: which other origins a page's requests went to, as counts (CONTRACT § 3.1.1 `origins`).
//!
//! Pure and shared: the Chromium packs (`autostate`) and the built-in engines (crates/mini-desktop `PageLogs`) feed it
//! every finished request of a page and start it over at each new top-level document. It keeps origins and counts only,
//! never a path, a query or anything the request carried, in memory, and forgets them with the page. Whether the
//! origins are the same *site* (a registrable domain) is the Browser's call, which already has the rule for that.

use serde_json::{json, Value};

/// Distinct origins kept per document; further ones only add to `other`.
pub const MAX_ORIGINS: usize = 200;
/// Distinct request types kept per origin.
const MAX_KINDS: usize = 8;

#[derive(Debug, Clone, Default)]
struct Row {
    origin: String,
    count: u64,
    failed: u64,
    kinds: Vec<String>,
}

/// The other origins of one top-level document.
#[derive(Debug, Clone, Default)]
pub struct SiteCounts {
    top: Option<String>,
    rows: Vec<Row>,
    /// Requests to origins past [`MAX_ORIGINS`].
    other: u64,
    /// When this document started (ms since the epoch), 0 before the first.
    since: i64,
}

/// `https://Host:443/x?y` → `https://host`; `ws(s)` count as the web origins they are. Anything else (data:, blob:,
/// about:, file:, chrome extensions) is not an origin a page can be tracked through and gives `None`.
pub fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default = match scheme.as_str() {
        "https" | "wss" => ":443",
        "http" | "ws" => ":80",
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority).to_ascii_lowercase();
    if authority.is_empty() || authority.len() > 255 {
        return None;
    }
    let authority = authority.strip_suffix(default).unwrap_or(&authority);
    Some(format!("{scheme}://{authority}"))
}

impl SiteCounts {
    /// A new top-level document at `url` started: what was counted belonged to the one before.
    pub fn start(&mut self, url: &str, now_ms: i64) {
        *self = SiteCounts { top: origin_of(url), rows: Vec::new(), other: 0, since: now_ms };
    }

    /// One finished request of this page. Requests to the page's own origin are not counted.
    pub fn note(&mut self, url: &str, kind: &str, failed: bool) {
        let Some(origin) = origin_of(url) else { return };
        if self.top.as_deref() == Some(origin.as_str()) {
            return;
        }
        let row = match self.rows.iter().position(|r| r.origin == origin) {
            Some(i) => &mut self.rows[i],
            None if self.rows.len() >= MAX_ORIGINS => {
                self.other += 1;
                return;
            }
            None => {
                self.rows.push(Row { origin, ..Row::default() });
                self.rows.last_mut().expect("just pushed")
            }
        };
        row.count += 1;
        if failed {
            row.failed += 1;
        }
        if !kind.is_empty() && row.kinds.len() < MAX_KINDS && !row.kinds.iter().any(|k| k == kind) {
            row.kinds.push(kind.chars().take(16).collect());
        }
    }

    /// The `origins` result: `{top, origins:[{origin, count, failed, kinds}], other, since, complete}`, most requests
    /// first. `complete: false` where the engine sees only resource timing (some requests may be missing).
    pub fn result(&self, complete: bool) -> Value {
        let mut rows: Vec<&Row> = self.rows.iter().collect();
        rows.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.origin.cmp(&b.origin)));
        json!({
            "top": self.top,
            "origins": rows.iter().map(|r| json!({ "origin": r.origin, "count": r.count, "failed": r.failed, "kinds": r.kinds })).collect::<Vec<_>>(),
            "other": self.other,
            "since": self.since,
            "complete": complete,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_keep_only_scheme_host_and_a_port_that_is_not_the_default() {
        assert_eq!(origin_of("https://Ads.Example.com:443/p?id=1#x").as_deref(), Some("https://ads.example.com"));
        assert_eq!(origin_of("http://a.test:8080/").as_deref(), Some("http://a.test:8080"));
        assert_eq!(origin_of("wss://live.test/socket").as_deref(), Some("wss://live.test"));
        assert_eq!(origin_of("https://user:secret@a.test/").as_deref(), Some("https://a.test"));
        for u in ["data:image/png;base64,AA", "blob:https://a.test/1", "about:blank", "file:///etc/passwd", "chrome-extension://x/y", "https:///x", ""] {
            assert_eq!(origin_of(u), None, "{u}");
        }
    }

    #[test]
    fn a_page_counts_other_origins_by_request_and_starts_over_at_a_new_document() {
        let mut s = SiteCounts::default();
        s.start("https://news.test/story", 10);
        s.note("https://news.test/app.js", "script", false);
        s.note("https://cdn.news.test/logo.png", "image", false);
        s.note("https://ads.test/px?u=1", "image", false);
        s.note("https://ads.test/tag.js", "script", false);
        s.note("https://ads.test/tag.js", "script", true);
        s.note("data:image/gif;base64,R0", "image", false);
        let v = s.result(true);
        assert_eq!(v["top"], "https://news.test");
        assert_eq!(v["since"], 10);
        assert_eq!(v["complete"], true);
        assert_eq!(v["origins"], json!([
            { "origin": "https://ads.test", "count": 3, "failed": 1, "kinds": ["image", "script"] },
            { "origin": "https://cdn.news.test", "count": 1, "failed": 0, "kinds": ["image"] },
        ]));
        assert!(!v.to_string().contains("px?u"), "no path or query is kept");
        s.start("https://other.test/", 20);
        let v = s.result(false);
        assert_eq!(v["origins"], json!([]));
        assert_eq!(v["top"], "https://other.test");
        assert_eq!(v["complete"], false);
    }

    #[test]
    fn origins_past_the_cap_only_add_to_other() {
        let mut s = SiteCounts::default();
        s.start("https://a.test/", 0);
        for i in 0..MAX_ORIGINS + 5 {
            s.note(&format!("https://h{i}.test/"), "image", false);
        }
        s.note("https://h0.test/again", "image", false);
        let v = s.result(true);
        assert_eq!(v["origins"].as_array().unwrap().len(), MAX_ORIGINS);
        assert_eq!(v["other"], 5);
        assert_eq!(v["origins"][0]["origin"], "https://h0.test");
        assert_eq!(v["origins"][0]["count"], 2);
    }

    #[test]
    fn before_any_document_nothing_is_the_page_s_own() {
        let mut s = SiteCounts::default();
        s.note("https://a.test/x", "other", false);
        let v = s.result(true);
        assert_eq!(v["top"], Value::Null);
        assert_eq!(v["origins"][0]["origin"], "https://a.test");
    }
}
