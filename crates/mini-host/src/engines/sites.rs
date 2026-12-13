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

    /// The current document's origin (`scheme://host[:port]`), without sorting or building JSON.
    pub fn top(&self) -> Option<&str> {
        self.top.as_deref()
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

/// The host of an origin `scheme://host[:port]`, without the port (an IPv6 literal keeps its brackets).
pub fn host_of_origin(origin: &str) -> Option<&str> {
    let rest = origin.split_once("://")?.1;
    let host = if rest.starts_with('[') {
        &rest[..=rest.find(']')?]
    } else {
        match rest.rsplit_once(':') {
            Some((h, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => h,
            _ => rest,
        }
    };
    (!host.is_empty()).then_some(host)
}

impl SiteCounts {
    /// The hosts of this document: its own first, then those of the other origins it reached, each once.
    pub fn hosts(&self) -> Vec<String> {
        let mut seen = std::collections::HashSet::with_capacity(self.rows.len() + 1);
        let mut out: Vec<String> = Vec::with_capacity(self.rows.len() + 1);
        for o in self.top.iter().chain(self.rows.iter().map(|r| &r.origin)) {
            if let Some(h) = host_of_origin(o) {
                if seen.insert(h) {
                    out.push(h.to_string());
                }
            }
        }
        out
    }
}

/// When a CDP cookie ends, in ms since the epoch (`expires` is in seconds); `None` for a session cookie.
pub fn cdp_expires_ms(c: &Value) -> Option<i64> {
    if c["session"] == json!(true) {
        return None;
    }
    c["expires"].as_f64().filter(|e| *e > 0.0).map(|e| (e * 1000.0) as i64)
}

/// Cookie domains listed by [`cookie_summary`]; further ones only add to `otherDomains`.
pub const MAX_COOKIE_DOMAINS: usize = 60;
const DAY_MS: i64 = 86_400_000;

/// Whether a cookie for `domain` (a leading dot dropped, any case) is one `host` gets: the same host or a parent of it.
#[inline]
pub fn domain_matches(host: &str, domain: &str) -> bool {
    let d = domain.trim_start_matches('.');
    if d.is_empty() || host.len() < d.len() {
        return false;
    }
    let hb = host.as_bytes();
    let db = d.as_bytes();
    if hb.len() == db.len() {
        return host.eq_ignore_ascii_case(d);
    }
    hb[hb.len() - db.len() - 1] == b'.' && host[hb.len() - db.len()..].eq_ignore_ascii_case(d)
}

/// Build the set of all lowercase cookie domains that match at least one host in `hosts` (every host and every
/// dot-separated parent suffix), enabling O(1) lookups per cookie instead of O(cookies * hosts).
fn host_domain_set(hosts: &[String]) -> std::collections::HashSet<String> {
    let mut set = std::collections::HashSet::with_capacity(hosts.len().saturating_mul(3));
    for h in hosts {
        let low = h.to_ascii_lowercase();
        let mut s = low.as_str();
        while !s.is_empty() {
            if !set.insert(s.to_string()) {
                break;
            }
            match s.find('.') {
                Some(i) => s = &s[i + 1..],
                None => break,
            }
        }
    }
    set
}

#[derive(Default)]
struct Kept {
    count: u64,
    session: u64,
    longest: i64,
}

/// X-ray's "Stored about you": the cookies this device keeps for a page's hosts (`hosts`, the page's own first), as
/// counts per cookie domain and how long the longest of them lasts. Each cookie is `(domain, expires)`, `expires` in ms
/// since the epoch and `None` for one that ends with the session; expired ones are left out. Never a name or a value.
/// `{count, session, longestDays, domains:[{domain, count, session, longestDays, own}], otherDomains}`, the page's own
/// domains first, then most cookies first. `own`: the page's own host gets these cookies.
pub fn cookie_summary(cookies: impl IntoIterator<Item = (String, Option<i64>)>, hosts: &[String], now_ms: i64) -> Value {
    let allowed = host_domain_set(hosts);
    let mut by_map: std::collections::HashMap<String, Kept> = std::collections::HashMap::new();
    for (domain, expires) in cookies {
        if expires.is_some_and(|e| e <= now_ms) {
            continue;
        }
        let d_raw = domain.trim_start_matches('.');
        if d_raw.is_empty() {
            continue;
        }
        let d = d_raw.to_ascii_lowercase();
        if !allowed.contains(&d) {
            continue;
        }
        let k = by_map.entry(d).or_default();
        k.count += 1;
        match expires {
            None => k.session += 1,
            Some(e) => k.longest = k.longest.max(e - now_ms),
        }
    }
    let days = |ms: i64| if ms > 0 { (ms + DAY_MS - 1) / DAY_MS } else { 0 };
    let own_host = hosts.first().map(String::as_str);
    let mut by: Vec<(String, Kept, bool)> = by_map
        .into_iter()
        .map(|(d, k)| {
            let is_own = own_host.is_some_and(|h| domain_matches(h, &d));
            (d, k, is_own)
        })
        .collect();
    by.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| b.1.count.cmp(&a.1.count)).then_with(|| a.0.cmp(&b.0)));
    let (count, session, longest) = by.iter().fold((0, 0, 0), |(c, s, l), (_, k, _)| (c + k.count, s + k.session, l.max(k.longest)));
    let other = by.len().saturating_sub(MAX_COOKIE_DOMAINS);
    json!({
        "count": count,
        "session": session,
        "longestDays": days(longest),
        "domains": by.iter().take(MAX_COOKIE_DOMAINS).map(|(d, k, is_own)| json!({ "domain": d, "count": k.count, "session": k.session, "longestDays": days(k.longest), "own": is_own })).collect::<Vec<_>>(),
        "otherDomains": other,
    })
}

/// Kinds of other site data an engine may report, in the order they are listed: `databases` (IndexedDB, WebSQL),
/// `workers` (service workers, which can run while no page of the site is open), `caches` (the Cache API and offline
/// application caches) and `httpCache` (the engine's own cache of fetched files).
pub const DATA_KINDS: [&str; 4] = ["databases", "workers", "caches", "httpCache"];

/// X-ray's "Kept on this device", beyond cookies and the page's own storage: which other kinds of data this device keeps
/// for a page's hosts (`hosts`, the page's own first). Each entry is `(domain, kinds, bytes)`, a kind outside
/// [`DATA_KINDS`] dropped and `bytes` `None` where the engine does not know the size. Entries for one domain are merged;
/// a domain none of `hosts` belongs to is left out. `{sites:[{domain, own, kinds, bytes}], otherDomains}`, the page's
/// own domains first, then the largest. Never a database's, worker's or cache's name.
pub fn data_summary(entries: impl IntoIterator<Item = (String, Vec<String>, Option<u64>)>, hosts: &[String]) -> Value {
    let allowed = host_domain_set(hosts);
    let mut by_map: std::collections::HashMap<String, (Vec<&'static str>, Option<u64>)> = std::collections::HashMap::new();
    for (domain, kinds, bytes) in entries {
        let d_raw = domain.trim_start_matches('.');
        if d_raw.is_empty() {
            continue;
        }
        let d = d_raw.to_ascii_lowercase();
        if !allowed.contains(&d) {
            continue;
        }
        let kinds: Vec<&'static str> = DATA_KINDS.iter().copied().filter(|k| kinds.iter().any(|x| x == k)).collect();
        if kinds.is_empty() {
            continue;
        }
        match by_map.get_mut(&d) {
            Some((ks, total)) => {
                *ks = DATA_KINDS.iter().copied().filter(|k| ks.contains(k) || kinds.contains(k)).collect();
                *total = match (*total, bytes) {
                    (Some(a), Some(b)) => Some(a.saturating_add(b)),
                    (a, b) => a.or(b),
                };
            }
            None => {
                by_map.insert(d, (kinds, bytes));
            }
        }
    }
    let own_host = hosts.first().map(String::as_str);
    let mut by: Vec<(String, Vec<&'static str>, Option<u64>, bool)> = by_map
        .into_iter()
        .map(|(d, (ks, b))| {
            let is_own = own_host.is_some_and(|h| domain_matches(h, &d));
            (d, ks, b, is_own)
        })
        .collect();
    by.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| b.2.unwrap_or(0).cmp(&a.2.unwrap_or(0))).then_with(|| a.0.cmp(&b.0)));
    let other = by.len().saturating_sub(MAX_COOKIE_DOMAINS);
    json!({
        "sites": by.iter().take(MAX_COOKIE_DOMAINS).map(|(d, k, b, is_own)| json!({ "domain": d, "own": is_own, "kinds": k, "bytes": b })).collect::<Vec<_>>(),
        "otherDomains": other,
    })
}

/// The kinds a Chromium `Storage.getUsageAndQuota` answer shows in use, and their size (`usageBreakdown`, bytes).
pub fn cdp_usage_kinds(r: &Value) -> (Vec<String>, Option<u64>) {
    let mut kinds: Vec<String> = Vec::new();
    let mut bytes = 0u64;
    for part in r["usageBreakdown"].as_array().into_iter().flatten() {
        let used = part["usage"].as_f64().unwrap_or(0.0);
        let kind = match part["storageType"].as_str().unwrap_or("") {
            "indexeddb" | "websql" | "file_systems" | "storage_buckets" => "databases",
            "service_workers" => "workers",
            "cache_storage" | "appcache" => "caches",
            _ => continue,
        };
        if used > 0.0 {
            bytes = bytes.saturating_add(used as u64);
            if !kinds.iter().any(|k| k == kind) {
                kinds.push(kind.to_string());
            }
        }
    }
    let known = !kinds.is_empty();
    (kinds, known.then_some(bytes))
}

// ---------------------------------------------------------------------------------------------- blocking (BRW-20)

/// Hosts one page may block (`setBlocked`).
pub const MAX_BLOCKED_HOSTS: usize = 200;

/// `setBlocked`'s `hosts`: host names, lower-cased, each once. Letters, digits, `-` and `.` only (no scheme, port, path
/// or wildcard), 1–253 characters, no empty label; at most [`MAX_BLOCKED_HOSTS`]. `Err` says what is wrong, for the
/// caller to answer `invalidArgument` with.
pub fn parse_block_hosts(v: &Value) -> Result<Vec<String>, String> {
    let Some(list) = v.as_array() else { return Err("hosts must be a list of host names.".into()) };
    let mut out: Vec<String> = Vec::new();
    for h in list {
        let Some(h) = h.as_str() else { return Err("hosts must be a list of host names.".into()) };
        let h = h.to_ascii_lowercase();
        let ok = !h.is_empty()
            && h.len() <= 253
            && h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
            && h.split('.').all(|l| !l.is_empty() && l.len() <= 63);
        if !ok {
            return Err(format!("{h:?} is not a host name."));
        }
        if !out.contains(&h) {
            out.push(h);
        }
    }
    if out.len() > MAX_BLOCKED_HOSTS {
        return Err(format!("A page can block at most {MAX_BLOCKED_HOSTS} hosts."));
    }
    Ok(out)
}

/// WebKit content-blocker rules (macOS `WKContentRuleList`, WebKitGTK `WebKitUserContentFilter`) that block every
/// third-party load from `hosts` and the hosts under them. Hosts come from [`parse_block_hosts`], so only letters,
/// digits, `-` and `.` reach the pattern. WebKit's `url-filter` takes no alternation, hence the bare `[a-z]+` scheme.
pub fn webkit_block_rules(hosts: &[String]) -> String {
    let rules: Vec<Value> = hosts
        .iter()
        .map(|h| {
            json!({
                "trigger": { "url-filter": format!("^[a-z]+://([^/:]+\\.)?{}[:/]", h.replace('.', "\\.")), "load-type": ["third-party"] },
                "action": { "type": "block" }
            })
        })
        .collect();
    Value::Array(rules).to_string()
}

/// Whether a request to `url` is one `blocked` cuts on a page whose top-level host is `top`: its host is a blocked
/// host or under one, and the page's own host is not (a page is never cut off from itself). Engines that have no
/// notion of third-party loads (CDP) ask this for every subresource; the main document is never asked.
pub fn blocks(url: &str, top: Option<&str>, blocked: &[String]) -> bool {
    let Some(origin) = origin_of(url) else { return false };
    let Some(host) = host_of_origin(&origin) else { return false };
    blocked.iter().any(|b| domain_matches(host, b) && !top.is_some_and(|t| domain_matches(t, b) || domain_matches(b, t)))
}

// ------------------------------------------------------------------------------------- the document's cache rules

/// What the top document's own response said about keeping it (CONTRACT § 3.1.1 `docCache`): `no-store` (the site
/// asked that no copy be kept) and `private` (meant for one person only, so likely signed in). `cache_control` is the
/// response's `Cache-Control` header, `None` when it had none. A `private` that names fields (`private="set-cookie"`)
/// keeps only those fields to one person, not the page, so it does not count.
pub fn cache_policy(cache_control: Option<&str>) -> (bool, bool) {
    let mut no_store = false;
    let mut private = false;
    for d in cache_control.unwrap_or("").split(',') {
        let (name, value) = d.split_once('=').map_or((d, None), |(n, v)| (n, Some(v.trim())));
        match name.trim().to_ascii_lowercase().as_str() {
            "no-store" => no_store = true,
            "private" if value.is_none_or(|v| v.trim_matches('"').is_empty()) => private = true,
            _ => {}
        }
    }
    (no_store, private)
}

/// The `docCache` result: `{top, noStore, private}`, each `null` when the engine does not know the document's response.
pub fn doc_cache_result(top: Option<&str>, cache_control: Option<Option<&str>>) -> Value {
    match cache_control {
        Some(cc) => {
            let (no_store, private) = cache_policy(cc);
            json!({ "top": top, "noStore": no_store, "private": private })
        }
        None => json!({ "top": top, "noStore": null, "private": null }),
    }
}

/// The Chromium packs see a document's response before the frame commits it: kept here by loader, the latest few,
/// until the main frame commits one of them. Only the header's value is kept, never the response.
#[derive(Debug, Default)]
pub struct DocCache {
    recent: std::collections::VecDeque<(String, Option<String>)>,
    current: Option<Option<String>>,
}

const DOC_CACHE_RECENT: usize = 8;

impl DocCache {
    /// A main-frame document response arrived for `loader`.
    pub fn response(&mut self, loader: &str, cache_control: Option<&str>) {
        self.recent.retain(|(l, _)| l != loader);
        if self.recent.len() >= DOC_CACHE_RECENT {
            self.recent.pop_front();
        }
        self.recent.push_back((loader.to_string(), cache_control.map(str::to_string)));
    }
    /// The main frame committed the document of `loader`: its response's rules are now the page's, or unknown if the
    /// response was not seen (a page from the back-forward cache, a `data:` document).
    pub fn commit(&mut self, loader: Option<&str>) {
        self.current = loader.and_then(|l| self.recent.iter().find(|(x, _)| x == l)).map(|(_, cc)| cc.clone());
    }
    /// The current document's `Cache-Control`: `None` when unknown, `Some(None)` when its response had none.
    pub fn current(&self) -> Option<Option<&str>> {
        self.current.as_ref().map(Option::as_deref)
    }
}

/// The `Cache-Control` value from a CDP `headers` object, whose names come in any case.
pub fn cdp_cache_control(headers: &Value) -> Option<String> {
    headers.as_object()?.iter().find(|(k, _)| k.eq_ignore_ascii_case("cache-control")).and_then(|(_, v)| v.as_str()).map(str::to_string)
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

    #[test]
    fn hosts_are_the_page_s_own_first_then_each_other_origin_once() {
        let mut s = SiteCounts::default();
        s.start("https://news.test/a", 1);
        s.note("https://px.ads.test:8443/p", "image", false);
        s.note("http://px.ads.test/q", "image", false);
        s.note("https://[::1]:9000/x", "fetch", false);
        assert_eq!(s.hosts(), vec!["news.test", "px.ads.test", "[::1]"]);
        assert_eq!(SiteCounts::default().hosts(), Vec::<String>::new());
    }

    #[test]
    fn a_cookie_domain_matches_its_own_host_and_hosts_under_it_only() {
        assert!(domain_matches("news.test", ".news.test"));
        assert!(domain_matches("www.News.test", "news.test"));
        assert!(!domain_matches("badnews.test", "news.test"));
        assert!(!domain_matches("news.test", "www.news.test"));
        assert!(!domain_matches("news.test", "."));
    }

    #[test]
    fn other_site_data_is_listed_by_kind_for_the_page_s_hosts_only() {
        let hosts = vec!["www.news.test".to_string(), "px.ads.test".to_string()];
        let e = |d: &str, k: &[&str], b: Option<u64>| (d.to_string(), k.iter().map(|s| s.to_string()).collect::<Vec<_>>(), b);
        let v = data_summary(
            [
                e("ads.test", &["httpCache"], Some(9000)),
                e("news.test", &["databases"], None),
                e("news.test", &["workers", "httpCache"], Some(300)),
                e("other.test", &["databases"], Some(5)),
                e("www.news.test", &["cookies"], None),
            ],
            &hosts,
        );
        assert_eq!(v["sites"][0], json!({"domain": "news.test", "own": true, "kinds": ["databases", "workers", "httpCache"], "bytes": 300}));
        assert_eq!(v["sites"][1], json!({"domain": "ads.test", "own": false, "kinds": ["httpCache"], "bytes": 9000}));
        assert_eq!(v["sites"].as_array().unwrap().len(), 2, "unrelated domains and unknown kinds are left out");
        assert_eq!(v["otherDomains"], 0);
        let usage = json!({"usage": 70, "usageBreakdown": [
            {"storageType": "indexeddb", "usage": 50}, {"storageType": "cache_storage", "usage": 20},
            {"storageType": "service_workers", "usage": 0}, {"storageType": "shader_cache", "usage": 99}
        ]});
        assert_eq!(cdp_usage_kinds(&usage), (vec!["databases".to_string(), "caches".to_string()], Some(70)));
        assert_eq!(cdp_usage_kinds(&json!({"usageBreakdown": []})), (vec![], None));
    }

    #[test]
    fn stored_cookies_are_counted_per_domain_with_lifetimes_and_never_named() {
        let now = 1_000 * DAY_MS;
        let hosts = vec!["www.news.test".to_string(), "px.ads.test".to_string()];
        let c = |d: &str, e: Option<i64>| (d.to_string(), e);
        let v = cookie_summary(
            [
                c(".news.test", Some(now + 400 * DAY_MS)),
                c("www.news.test", None),
                c(".ads.test", Some(now + DAY_MS / 2)),
                c(".ads.test", Some(now - 1)),
                c("other.test", Some(now + DAY_MS)),
            ],
            &hosts,
            now,
        );
        assert_eq!(v["count"], 3, "expired and unrelated cookies are left out");
        assert_eq!(v["session"], 1);
        assert_eq!(v["longestDays"], 400);
        assert_eq!(v["domains"][0], json!({"domain": "news.test", "count": 1, "session": 0, "longestDays": 400, "own": true}));
        assert_eq!(v["domains"][1]["domain"], "www.news.test");
        assert_eq!(v["domains"][2], json!({"domain": "ads.test", "count": 1, "session": 0, "longestDays": 1, "own": false}));
        assert_eq!(v["otherDomains"], 0);
        assert!(!v.to_string().contains("value"), "no names or values");
        assert_eq!(cdp_expires_ms(&json!({"expires": 1700000000.5, "session": false})), Some(1_700_000_000_500));
        assert_eq!(cdp_expires_ms(&json!({"expires": -1, "session": true})), None);
        let none = cookie_summary(Vec::new(), &hosts, now);
        assert_eq!(none["count"], 0);
        assert_eq!(none["longestDays"], 0);
    }
    #[test]
    fn hosts_to_block_are_plain_host_names_lower_cased_once_each() {
        assert_eq!(parse_block_hosts(&json!(["Ads.Example.com", "ads.example.com", "t.co"])).unwrap(), vec!["ads.example.com", "t.co"]);
        assert_eq!(parse_block_hosts(&json!([])).unwrap(), Vec::<String>::new());
        for bad in [json!("ads.com"), json!([1]), json!(["*.ads.com"]), json!(["ads.com/x"]), json!(["ads.com:443"]), json!(["a..b"]), json!([".ads.com"]), json!([""]), json!(["a\"b"])] {
            assert!(parse_block_hosts(&bad).is_err(), "{bad}");
        }
        let many: Vec<String> = (0..=MAX_BLOCKED_HOSTS).map(|i| format!("h{i}.com")).collect();
        assert!(parse_block_hosts(&json!(many)).is_err());
    }

    #[test]
    fn webkit_rules_block_third_party_loads_from_a_host_and_hosts_under_it() {
        let rules: Value = serde_json::from_str(&webkit_block_rules(&["ads.example.com".into()])).unwrap();
        assert_eq!(rules[0]["action"]["type"], "block");
        assert_eq!(rules[0]["trigger"]["load-type"], json!(["third-party"]));
        assert_eq!(rules[0]["trigger"]["url-filter"], "^[a-z]+://([^/:]+\\.)?ads\\.example\\.com[:/]");
        assert_eq!(webkit_block_rules(&[]), "[]");
    }

    #[test]
    fn a_request_is_cut_when_its_host_is_blocked_and_the_page_is_not_that_site() {
        let b = vec!["ads.example.com".to_string(), "tracker.net".to_string()];
        assert!(blocks("https://ads.example.com/a.js", Some("news.org"), &b));
        assert!(blocks("https://px.tracker.net:8443/p?x=1", Some("news.org"), &b));
        assert!(blocks("wss://tracker.net/s", Some("news.org"), &b));
        assert!(!blocks("https://example.com/", Some("news.org"), &b));
        assert!(!blocks("https://nottracker.net/", Some("news.org"), &b));
        assert!(!blocks("https://cdn.news.org/x?u=https://tracker.net/", Some("news.org"), &b));
        assert!(!blocks("https://tracker.net/", Some("tracker.net"), &b));
        assert!(!blocks("https://px.tracker.net/", Some("www.tracker.net"), &b));
        assert!(!blocks("https://ads.example.com/", Some("example.com"), &b));
        assert!(!blocks("data:text/plain,x", Some("news.org"), &b));
        assert!(blocks("https://tracker.net/", None, &b));
    }

    #[test]
    fn the_document_s_cache_rules_say_whether_a_copy_may_be_kept() {
        use super::{cache_policy, cdp_cache_control, doc_cache_result, DocCache};
        assert_eq!(cache_policy(None), (false, false));
        assert_eq!(cache_policy(Some("public, max-age=60")), (false, false));
        assert_eq!(cache_policy(Some("No-Store")), (true, false));
        assert_eq!(cache_policy(Some("private, max-age=0")), (false, true));
        assert_eq!(cache_policy(Some("max-age=0, PRIVATE , no-store")), (true, true));
        assert_eq!(cache_policy(Some("private=\"set-cookie\", max-age=300")), (false, false));
        assert_eq!(cache_policy(Some("no-storey, privately")), (false, false));
        assert_eq!(doc_cache_result(Some("https://a.test"), Some(Some("no-store"))), json!({"top": "https://a.test", "noStore": true, "private": false}));
        assert_eq!(doc_cache_result(None, None), json!({"top": null, "noStore": null, "private": null}));
        assert_eq!(cdp_cache_control(&json!({"cache-control": "private"})).as_deref(), Some("private"));
        assert_eq!(cdp_cache_control(&json!({"Cache-Control": "no-store"})).as_deref(), Some("no-store"));
        assert_eq!(cdp_cache_control(&json!({"content-type": "text/html"})), None);

        let mut d = DocCache::default();
        assert_eq!(d.current(), None);
        d.response("L1", Some("private"));
        d.response("L2", None);
        d.commit(Some("L2"));
        assert_eq!(d.current(), Some(None));
        d.commit(Some("L1"));
        assert_eq!(d.current(), Some(Some("private")));
        d.commit(Some("unseen"));
        assert_eq!(d.current(), None);
        for i in 0..20 {
            d.response(&format!("X{i}"), Some("no-store"));
        }
        d.commit(Some("L1"));
        assert_eq!(d.current(), None, "old responses are dropped");
    }
}
