//! Chromium automation, pure part 3: the console and network logs fed by CDP events, and the frame
//! model (CONTRACT § 3.1.1 `console`, `network`, `frames`). Plain data in, plain data out.

use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};

pub const RING: usize = 500;
pub const MAX_TEXT: usize = 2000;

/// The newest [`RING`] entries with a sequence number that only grows.
#[derive(Debug, Clone)]
pub struct Ring<T> {
    items: VecDeque<(u64, T)>,
    seq: u64,
    cap: usize,
}

impl<T: Clone> Default for Ring<T> {
    fn default() -> Self {
        Ring { items: VecDeque::new(), seq: 0, cap: RING }
    }
}

impl<T: Clone> Ring<T> {
    pub fn with_capacity(cap: usize) -> Self {
        Ring { items: VecDeque::new(), seq: 0, cap }
    }
    pub fn push(&mut self, item: T) -> u64 {
        self.seq += 1;
        self.items.push_back((self.seq, item));
        while self.items.len() > self.cap {
            self.items.pop_front();
        }
        self.seq
    }
    pub fn len(&self) -> usize {
        self.items.len()
    }
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
    /// The sequence number of the newest entry ever added (0: none yet).
    pub fn head(&self) -> u64 {
        self.seq
    }
    /// Entries after `since` (oldest first, at most `limit`) that pass `keep`; without `since`, the newest `limit`.
    /// Also the cursor for next time: the last entry returned when the limit cut the list short, else the head.
    pub fn read(&self, since: Option<u64>, limit: usize, keep: impl Fn(&T) -> bool) -> (Vec<(u64, T)>, u64) {
        let limit = limit.max(1);
        match since {
            Some(s) => {
                let out: Vec<(u64, T)> = self.items.iter().filter(|(n, t)| *n > s && keep(t)).take(limit).cloned().collect();
                let next = if out.len() == limit { out.last().map(|(n, _)| *n).unwrap_or(s) } else { self.seq.max(s) };
                (out, next)
            }
            None => {
                let mut out: Vec<(u64, T)> = self.items.iter().rev().filter(|(_, t)| keep(t)).take(limit).cloned().collect();
                out.reverse();
                (out, self.seq)
            }
        }
    }
    pub fn clear(&mut self) {
        self.items.clear();
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ConsoleEntry {
    pub level: &'static str,
    pub text: String,
    pub source: Option<String>,
    pub line: Option<u32>,
    pub ts: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NetEntry {
    pub method: String,
    pub url: String,
    pub status: Option<u16>,
    pub kind: &'static str,
    pub ms: Option<u64>,
    pub bytes: Option<u64>,
    pub ts: i64,
    pub failed: bool,
}

pub fn clip(s: &str, n: usize) -> String {
    if s.len() <= n || s.chars().count() <= n {
        s.to_string()
    } else {
        s.chars().take(n).collect()
    }
}

// ---------------------------------------------------------------------------------------------- console

fn preview_value(p: &Value) -> String {
    let v = p["value"].as_str().unwrap_or("");
    match p["type"].as_str() {
        Some("string") => format!("{v:?}"),
        Some("object") | Some("function") if p["subtype"].as_str() != Some("null") => p["value"].as_str().filter(|s| !s.is_empty()).unwrap_or("…").to_string(),
        _ => v.to_string(),
    }
}

/// How a CDP `RemoteObject` reads in the console.
pub fn remote_text(o: &Value) -> String {
    if let Some(v) = o.get("value") {
        return match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
    }
    if let Some(u) = o["unserializableValue"].as_str() {
        return u.to_string();
    }
    if o["type"].as_str() == Some("undefined") {
        return "undefined".into();
    }
    if o["subtype"].as_str() == Some("error") {
        return o["description"].as_str().unwrap_or("Error").lines().next().unwrap_or("Error").to_string();
    }
    if let Some(p) = o.get("preview").filter(|p| p["properties"].is_array()) {
        let items: Vec<String> = p["properties"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|x| {
                        let val = preview_value(x);
                        if p["subtype"].as_str() == Some("array") {
                            val
                        } else {
                            format!("{}: {}", x["name"].as_str().unwrap_or(""), val)
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        let more = if p["overflow"].as_bool() == Some(true) { ", …" } else { "" };
        return if p["subtype"].as_str() == Some("array") { format!("[{}{more}]", items.join(", ")) } else { format!("{{{}{more}}}", items.join(", ")) };
    }
    o["description"].as_str().unwrap_or("").to_string()
}

fn level_of_api(t: &str) -> Option<&'static str> {
    Some(match t {
        "clear" | "endGroup" => return None,
        "error" | "assert" => "error",
        "warning" => "warning",
        "info" => "info",
        "debug" => "debug",
        _ => "log",
    })
}

fn frame0(p: &Value) -> (Option<String>, Option<u32>) {
    let f = &p["stackTrace"]["callFrames"][0];
    (f["url"].as_str().filter(|u| !u.is_empty()).map(|u| clip(u, 500)), f["lineNumber"].as_u64().map(|l| l as u32 + 1))
}

/// `Runtime.consoleAPICalled`.
pub fn console_from_api(p: &Value, now: i64) -> Option<ConsoleEntry> {
    let ty = p["type"].as_str().unwrap_or("log");
    let level = level_of_api(ty)?;
    let args: Vec<String> = p["args"].as_array().map(|a| a.iter().map(remote_text).collect()).unwrap_or_default();
    let text = if ty == "assert" { format!("Assertion failed{}{}", if args.is_empty() { "" } else { ": " }, args.join(" ")) } else { args.join(" ") };
    let (source, line) = frame0(p);
    Some(ConsoleEntry { level, text: clip(&text, MAX_TEXT), source, line, ts: now })
}

/// `Runtime.exceptionThrown`.
pub fn console_from_exception(p: &Value, now: i64) -> ConsoleEntry {
    let d = &p["exceptionDetails"];
    let desc = d["exception"]["description"].as_str().map(|s| s.lines().next().unwrap_or(s).to_string());
    let text = format!("Uncaught {}", desc.unwrap_or_else(|| d["text"].as_str().unwrap_or("error").to_string()));
    ConsoleEntry {
        level: "error",
        text: clip(&text, MAX_TEXT),
        source: d["url"].as_str().filter(|u| !u.is_empty()).map(|u| clip(u, 500)),
        line: d["lineNumber"].as_u64().map(|l| l as u32 + 1),
        ts: now,
    }
}

/// `Log.entryAdded`: what the browser itself reports (network failures, security, deprecations). Messages the page
/// logged itself arrive through the Runtime events and are not repeated here.
pub fn console_from_log(p: &Value, now: i64) -> Option<ConsoleEntry> {
    let e = &p["entry"];
    if matches!(e["source"].as_str(), Some("javascript") | Some("console-api")) {
        return None;
    }
    let level = match e["level"].as_str() {
        Some("error") => "error",
        Some("warning") => "warning",
        Some("verbose") => "debug",
        _ => "info",
    };
    Some(ConsoleEntry {
        level,
        text: clip(e["text"].as_str().unwrap_or(""), MAX_TEXT),
        source: e["url"].as_str().filter(|u| !u.is_empty()).map(|u| clip(u, 500)),
        line: e["lineNumber"].as_u64().map(|l| l as u32 + 1),
        ts: now,
    })
}

// ---------------------------------------------------------------------------------------------- network

pub fn kind_of(t: &str) -> &'static str {
    match t {
        "Document" => "document",
        "Stylesheet" => "stylesheet",
        "Image" => "image",
        "Media" => "media",
        "Font" => "font",
        "Script" => "script",
        "XHR" => "xhr",
        "Fetch" => "fetch",
        "WebSocket" => "websocket",
        _ => "other",
    }
}

#[derive(Debug, Clone)]
struct Req {
    method: String,
    url: String,
    kind: &'static str,
    t0: f64,
    wall_ms: i64,
    status: Option<u16>,
    /// When the response head arrived (`Network` timestamp, our wall clock): a body nobody reads never finishes.
    responded: Option<(f64, i64)>,
}

/// Turns `Network.*` events into finished entries. Keyed by session → request id so lookups and removals
/// take `&str` without allocating `(String, String)` keys on every network event.
#[derive(Debug, Default)]
pub struct NetTracker {
    live: HashMap<String, HashMap<String, Req>>,
    count: usize,
}

const MAX_LIVE: usize = 2000;

fn finish(r: Req, t1: f64, bytes: Option<u64>, failed: bool) -> NetEntry {
    let url = if r.url.len() <= 2000 { r.url } else { clip(&r.url, 2000) };
    NetEntry {
        method: r.method,
        url,
        status: r.status,
        kind: r.kind,
        ms: Some(((t1 - r.t0) * 1000.0).max(0.0) as u64),
        bytes,
        ts: r.wall_ms,
        failed,
    }
}

impl NetTracker {
    /// `fetch()` whose body the page never reads gets no `loadingFinished`. A request answered more than a second
    /// ago is reported as it stands (status known, size not).
    pub fn flush_answered(&mut self, now: i64) -> Vec<NetEntry> {
        let mut out = Vec::new();
        for map in self.live.values_mut() {
            let stale: Vec<String> = map
                .iter()
                .filter(|(_, r)| r.responded.is_some_and(|(_, at)| now - at > 1000))
                .map(|(k, _)| k.clone())
                .collect();
            for k in stale {
                if let Some(r) = map.remove(&k) {
                    self.count = self.count.saturating_sub(1);
                    let t1 = r.responded.map_or(r.t0, |x| x.0);
                    out.push(finish(r, t1, None, false));
                }
            }
        }
        out
    }

    /// A cross-origin iframe's document is requested on the parent's session and finishes on the iframe's own
    /// session (it is attached after the request started). Navigation request ids are globally unique, so a finish
    /// event with no match on its own session may complete a live *document* of another session of the same page.
    fn take_other_session_document(&mut self, session: &str, request: &str) -> Option<Req> {
        // Loader ids are 32 hex digits; the ids of other requests are short counters ("1000.1") that repeat per process.
        if request.len() < 16 || !request.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        for (s, map) in &mut self.live {
            if s != session && map.get(request).is_some_and(|q| q.kind == "document") {
                self.count = self.count.saturating_sub(1);
                return map.remove(request);
            }
        }
        None
    }

    fn other_session_document_mut(&mut self, session: &str, request: &str) -> Option<&mut Req> {
        if request.len() < 16 || !request.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        for (s, map) in &mut self.live {
            if s != session {
                if let Some(q) = map.get_mut(request) {
                    if q.kind == "document" {
                        return Some(q);
                    }
                }
            }
        }
        None
    }

    /// Feed one event; returns the entries it completed.
    pub fn event(&mut self, session: &str, method: &str, p: &Value, now: i64) -> Vec<NetEntry> {
        let rid = p["requestId"].as_str().unwrap_or("");
        let mut out = Vec::new();
        match method {
            "Network.requestWillBeSent" => {
                let url = p["request"]["url"].as_str().unwrap_or("");
                if let Some(rr) = p.get("redirectResponse").filter(|r| r.is_object()) {
                    if let Some(mut old) = self.live.get_mut(session).and_then(|m| m.remove(rid)) {
                        self.count = self.count.saturating_sub(1);
                        old.status = rr["status"].as_u64().map(|s| s as u16);
                        let t1 = p["timestamp"].as_f64().unwrap_or(old.t0);
                        out.push(finish(old, t1, None, false));
                    }
                }
                if self.count > MAX_LIVE {
                    self.live.clear();
                    self.count = 0;
                }
                if url.starts_with("data:") || url.starts_with("blob:") {
                    if self.live.get_mut(session).and_then(|m| m.remove(rid)).is_some() {
                        self.count = self.count.saturating_sub(1);
                    }
                } else {
                    let wall = p["wallTime"].as_f64().map(|w| (w * 1000.0) as i64).unwrap_or(now);
                    let req = Req {
                        method: p["request"]["method"].as_str().unwrap_or("GET").to_string(),
                        url: url.to_string(),
                        kind: kind_of(p["type"].as_str().unwrap_or("Other")),
                        t0: p["timestamp"].as_f64().unwrap_or(0.0),
                        wall_ms: wall,
                        status: None,
                        responded: None,
                    };
                    let map = match self.live.get_mut(session) {
                        Some(m) => m,
                        None => self.live.entry(session.to_string()).or_default(),
                    };
                    if map.insert(rid.to_string(), req).is_none() {
                        self.count += 1;
                    }
                }
            }
            "Network.responseReceived" => {
                let target = match self.live.get_mut(session).and_then(|m| m.get_mut(rid)) {
                    Some(r) => Some(r),
                    None => self.other_session_document_mut(session, rid),
                };
                if let Some(r) = target {
                    r.status = p["response"]["status"].as_u64().map(|s| s as u16);
                    r.responded = Some((p["timestamp"].as_f64().unwrap_or(r.t0), now));
                    if let Some(t) = p["type"].as_str() {
                        r.kind = kind_of(t);
                    }
                }
            }
            "Network.loadingFinished" => {
                let removed = match self.live.get_mut(session).and_then(|m| m.remove(rid)) {
                    Some(r) => {
                        self.count = self.count.saturating_sub(1);
                        Some(r)
                    }
                    None => self.take_other_session_document(session, rid),
                };
                if let Some(r) = removed {
                    let t1 = p["timestamp"].as_f64().unwrap_or(r.t0);
                    out.push(finish(r, t1, p["encodedDataLength"].as_f64().map(|b| b as u64), false));
                }
            }
            "Network.loadingFailed" => {
                let removed = match self.live.get_mut(session).and_then(|m| m.remove(rid)) {
                    Some(r) => {
                        self.count = self.count.saturating_sub(1);
                        Some(r)
                    }
                    None => self.take_other_session_document(session, rid),
                };
                if let Some(r) = removed {
                    let t1 = p["timestamp"].as_f64().unwrap_or(r.t0);
                    out.push(finish(r, t1, None, true));
                }
            }
            _ => {}
        }
        out
    }
}

// ------------------------------------------------------------------------------------------------ rows

pub fn console_row(seq: u64, e: &ConsoleEntry) -> Value {
    let mut v = json!({ "seq": seq, "level": e.level, "text": e.text, "ts": e.ts });
    if let Some(s) = &e.source {
        v["source"] = json!(s);
    }
    if let Some(l) = e.line {
        v["line"] = json!(l);
    }
    v
}

pub fn net_row(seq: u64, e: &NetEntry) -> Value {
    let mut v = json!({ "seq": seq, "method": e.method, "url": e.url, "type": e.kind, "ts": e.ts });
    if let Some(s) = e.status {
        v["status"] = json!(s);
    }
    if let Some(m) = e.ms {
        v["ms"] = json!(m);
    }
    if let Some(b) = e.bytes {
        v["bytes"] = json!(b);
    }
    if e.failed {
        v["failed"] = json!(true);
    }
    v
}

// ------------------------------------------------------------------------------------------- frame model

#[derive(Debug, Clone, PartialEq)]
pub struct FrameRec {
    pub id: String,
    pub parent: Option<String>,
    pub url: String,
    pub origin: String,
    pub name: String,
    /// The CDP session that owns the frame ("" = the page's own).
    pub session: String,
}

fn origin_of(f: &Value) -> String {
    match f["securityOrigin"].as_str() {
        Some(o) if !o.is_empty() && o != "://" => o.to_string(),
        _ => "null".into(),
    }
}

/// `Page.getFrameTree` result → frames, parents first. `fallback_parent` is the owner frame of a tree's root
/// (an out-of-process frame's tree does not always name it).
pub fn flatten_tree(tree: &Value, session: &str, fallback_parent: Option<&str>) -> Vec<FrameRec> {
    fn walk(t: &Value, session: &str, parent: Option<String>, out: &mut Vec<FrameRec>) {
        let f = &t["frame"];
        let Some(id) = f["id"].as_str() else { return };
        let url = format!("{}{}", f["url"].as_str().unwrap_or(""), f["urlFragment"].as_str().unwrap_or(""));
        out.push(FrameRec {
            id: id.to_string(),
            parent: parent.or_else(|| f["parentId"].as_str().map(String::from)),
            url,
            origin: origin_of(f),
            name: f["name"].as_str().unwrap_or("").to_string(),
            session: session.to_string(),
        });
        for c in t["childFrames"].as_array().into_iter().flatten() {
            walk(c, session, Some(id.to_string()), out);
        }
    }
    let mut out = Vec::new();
    let t = &tree["frameTree"];
    let root = if t.is_object() { t } else { tree };
    walk(root, session, fallback_parent.map(String::from), &mut out);
    out
}

/// The contract's `frames` rows.
pub fn frames_json(frames: &[FrameRec]) -> Vec<Value> {
    frames
        .iter()
        .map(|f| {
            let parent_origin = f.parent.as_ref().and_then(|p| frames.iter().find(|x| &x.id == p)).map(|p| p.origin.as_str());
            let mut v = json!({ "frameId": f.id, "url": f.url, "origin": f.origin, "crossOrigin": parent_origin.is_some_and(|po| po != f.origin) });
            if let Some(p) = &f.parent {
                v["parentId"] = json!(p);
            }
            if !f.name.is_empty() {
                v["name"] = json!(f.name);
            }
            v
        })
        .collect()
}

fn strip_fragment(u: &str) -> &str {
    u.split('#').next().unwrap_or(u)
}

/// The page agent numbers the frames it sees `f0` (itself), `f1`… . Map them to CDP frame ids, given the CDP frame
/// that runs this instance (`root`), by walking down: the children of a frame are matched by name and URL.
pub fn match_local(cdp: &[FrameRec], root: &str, local: &[Value]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    map.insert("f0".to_string(), root.to_string());
    let mut used: Vec<String> = Vec::new();
    for l in local {
        let Some(lid) = l["frameId"].as_str().filter(|i| *i != "f0") else { continue };
        let Some(parent) = l["parentId"].as_str().and_then(|p| map.get(p)).cloned() else { continue };
        let name = l["name"].as_str().unwrap_or("");
        let url = strip_fragment(l["url"].as_str().unwrap_or(""));
        let kids: Vec<&FrameRec> = cdp.iter().filter(|f| f.parent.as_deref() == Some(parent.as_str()) && !used.contains(&f.id)).collect();
        let pick = kids
            .iter()
            .find(|f| f.name == name && strip_fragment(&f.url) == url)
            .or_else(|| kids.iter().find(|f| !name.is_empty() && f.name == name))
            .or_else(|| kids.iter().find(|f| strip_fragment(&f.url) == url))
            .or_else(|| kids.first());
        if let Some(f) = pick {
            used.push(f.id.clone());
            map.insert(lid.to_string(), f.id.clone());
        }
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ring_keeps_the_newest_and_hands_out_cursors() {
        let mut r: Ring<u32> = Ring::default();
        for i in 0..520 {
            r.push(i);
        }
        assert_eq!(r.len(), RING);
        let (rows, next) = r.read(None, 3, |_| true);
        assert_eq!(rows.iter().map(|x| x.1).collect::<Vec<_>>(), [517, 518, 519]);
        assert_eq!(next, 520);
        let (rows, next) = r.read(Some(10), 2, |_| true);
        assert_eq!(rows[0].0, 21, "the oldest 20 are gone");
        assert_eq!(next, rows[1].0, "cut short: continue after the last one");
        let (rows, next) = r.read(Some(519), 5, |_| true);
        assert_eq!((rows.len(), next), (1, 520));
        let (rows, next) = r.read(Some(0), 5, |x| *x > 1000);
        assert_eq!((rows.len(), next), (0, 520), "a filter that matches nothing still moves the cursor");
    }

    #[test]
    fn console_text_reads_like_devtools() {
        let p = json!({ "type": "error", "args": [
            { "type": "string", "value": "mini-test-error" },
            { "type": "object", "preview": { "type": "object", "properties": [{ "name": "a", "type": "number", "value": "1" }, { "name": "s", "type": "string", "value": "x" }] } },
            { "type": "number", "value": 42 }, { "type": "undefined" }
        ], "stackTrace": { "callFrames": [{ "url": "http://x/page.js", "lineNumber": 6 }] } });
        let e = console_from_api(&p, 5).unwrap();
        assert_eq!(e.level, "error");
        assert_eq!(e.text, "mini-test-error {a: 1, s: \"x\"} 42 undefined");
        assert_eq!((e.source.as_deref(), e.line), (Some("http://x/page.js"), Some(7)));
        let arr = json!({ "type": "log", "args": [{ "type": "object", "preview": { "subtype": "array", "overflow": true, "properties": [{ "name": "0", "type": "number", "value": "1" }] } }] });
        assert_eq!(console_from_api(&arr, 0).unwrap().text, "[1, …]");
        assert!(console_from_api(&json!({ "type": "clear", "args": [] }), 0).is_none());
        assert_eq!(console_from_api(&json!({ "type": "warning", "args": [{ "type": "string", "value": "w" }] }), 0).unwrap().level, "warning");
        assert_eq!(console_from_api(&json!({ "type": "assert", "args": [{ "type": "string", "value": "nope" }] }), 0).unwrap().text, "Assertion failed: nope");
        let long = json!({ "type": "log", "args": [{ "type": "string", "value": "x".repeat(5000) }] });
        assert_eq!(console_from_api(&long, 0).unwrap().text.chars().count(), MAX_TEXT);
    }

    #[test]
    fn exceptions_and_browser_messages() {
        let e = console_from_exception(&json!({ "exceptionDetails": { "text": "Uncaught", "lineNumber": 3, "url": "http://x/", "exception": { "description": "Error: uncaught boom\n    at http://x/:4:9" } } }), 1);
        assert_eq!((e.level, e.text.as_str(), e.line), ("error", "Uncaught Error: uncaught boom", Some(4)));
        let l = console_from_log(&json!({ "entry": { "source": "network", "level": "error", "text": "Failed to load resource: 404", "url": "http://x/y" } }), 1).unwrap();
        assert_eq!((l.level, l.source.as_deref()), ("error", Some("http://x/y")));
        assert!(console_from_log(&json!({ "entry": { "source": "console-api", "level": "info", "text": "dup" } }), 1).is_none());
    }

    #[test]
    fn unread_bodies_are_reported_once_answered() {
        let mut t = NetTracker::default();
        t.event("s", "Network.requestWillBeSent", &json!({ "requestId": "1", "request": { "url": "http://x/p", "method": "GET" }, "type": "Fetch", "timestamp": 5.0 }), 1000);
        t.event("s", "Network.responseReceived", &json!({ "requestId": "1", "response": { "status": 200 }, "timestamp": 5.5 }), 1100);
        assert!(t.flush_answered(1500).is_empty(), "not yet");
        let d = t.flush_answered(2200);
        assert_eq!((d.len(), d[0].status, d[0].ms, d[0].bytes), (1, Some(200), Some(500), None));
        assert!(t.flush_answered(9000).is_empty());
    }

    #[test]
    fn requests_complete_with_status_size_and_time() {
        let mut t = NetTracker::default();
        let s = "s1";
        assert!(t.event(s, "Network.requestWillBeSent", &json!({ "requestId": "1", "request": { "url": "http://x/a.js", "method": "GET" }, "type": "Script", "timestamp": 10.0, "wallTime": 1700000000.5 }), 0).is_empty());
        assert!(t.event(s, "Network.responseReceived", &json!({ "requestId": "1", "response": { "status": 200 }, "type": "Script" }), 0).is_empty());
        let done = t.event(s, "Network.loadingFinished", &json!({ "requestId": "1", "timestamp": 10.25, "encodedDataLength": 321.0 }), 0);
        assert_eq!(done.len(), 1);
        assert_eq!((done[0].status, done[0].kind, done[0].ms, done[0].bytes, done[0].ts, done[0].failed), (Some(200), "script", Some(250), Some(321), 1_700_000_000_500, false));
        // failure
        t.event(s, "Network.requestWillBeSent", &json!({ "requestId": "2", "request": { "url": "http://x/b", "method": "POST" }, "type": "Fetch", "timestamp": 1.0 }), 9);
        let f = t.event(s, "Network.loadingFailed", &json!({ "requestId": "2", "timestamp": 1.5, "errorText": "net::ERR_FAILED" }), 9);
        assert_eq!((f[0].failed, f[0].method.as_str(), f[0].kind, f[0].status, f[0].ts), (true, "POST", "fetch", None, 9));
        // redirect: the first hop completes with its 302
        t.event(s, "Network.requestWillBeSent", &json!({ "requestId": "3", "request": { "url": "http://x/old", "method": "GET" }, "type": "Document", "timestamp": 2.0 }), 0);
        let r = t.event(s, "Network.requestWillBeSent", &json!({ "requestId": "3", "request": { "url": "http://x/new", "method": "GET" }, "type": "Document", "timestamp": 2.1, "redirectResponse": { "status": 302 } }), 0);
        assert_eq!((r[0].url.as_str(), r[0].status), ("http://x/old", Some(302)));
        // data URLs are not requests anyone cares about; the same id on another session is another request
        t.event(s, "Network.requestWillBeSent", &json!({ "requestId": "4", "request": { "url": "data:text/plain,hi", "method": "GET" }, "type": "Other", "timestamp": 3.0 }), 0);
        assert!(t.event(s, "Network.loadingFinished", &json!({ "requestId": "4", "timestamp": 3.1 }), 0).is_empty());
        assert!(t.event("s2", "Network.loadingFinished", &json!({ "requestId": "3", "timestamp": 3.1 }), 0).is_empty());
    }

    #[test]
    fn an_iframe_document_requested_by_its_parent_finishes_on_its_own_session() {
        let mut t = NetTracker::default();
        t.event("page", "Network.requestWillBeSent", &json!({ "requestId": "3B9E9C9FB3DF47E4245D1589DDD8DD17", "request": { "url": "http://other/inner.html", "method": "GET" }, "type": "Document", "timestamp": 1.0 }), 0);
        t.event("page", "Network.responseReceived", &json!({ "requestId": "3B9E9C9FB3DF47E4245D1589DDD8DD17", "response": { "status": 200 }, "type": "Document", "timestamp": 1.1 }), 0);
        let done = t.event("frame", "Network.loadingFinished", &json!({ "requestId": "3B9E9C9FB3DF47E4245D1589DDD8DD17", "timestamp": 1.2, "encodedDataLength": 229.0 }), 0);
        assert_eq!((done.len(), done[0].url.as_str(), done[0].status, done[0].bytes), (1, "http://other/inner.html", Some(200), Some(229)));
        // A subresource id that merely repeats on another session is not borrowed.
        t.event("page", "Network.requestWillBeSent", &json!({ "requestId": "1000.1", "request": { "url": "http://x/a.js", "method": "GET" }, "type": "Script", "timestamp": 2.0 }), 0);
        assert!(t.event("frame", "Network.loadingFinished", &json!({ "requestId": "1000.1", "timestamp": 2.1 }), 0).is_empty());
    }

    fn tree() -> Value {
        json!({ "frameTree": { "frame": { "id": "T", "url": "http://a/", "securityOrigin": "http://a" }, "childFrames": [
            { "frame": { "id": "S", "parentId": "T", "url": "http://a/inner.html", "securityOrigin": "http://a", "name": "same" } },
            { "frame": { "id": "B", "parentId": "T", "url": "about:blank", "securityOrigin": "://", "name": "" } }
        ] } })
    }

    #[test]
    fn frames_have_origins_and_cross_origin_flags() {
        let mut frames = flatten_tree(&tree(), "", None);
        frames.extend(flatten_tree(&json!({ "frameTree": { "frame": { "id": "O", "url": "http://b/inner.html", "securityOrigin": "http://b", "name": "other" } } }), "child1", Some("T")));
        assert_eq!(frames.len(), 4);
        let rows = frames_json(&frames);
        assert_eq!(rows[0]["crossOrigin"], false);
        assert!(rows[0].get("parentId").is_none());
        assert_eq!((rows[1]["parentId"].as_str(), rows[1]["name"].as_str(), rows[1]["crossOrigin"].as_bool()), (Some("T"), Some("same"), Some(false)));
        assert_eq!(rows[2]["origin"], "null");
        assert_eq!(rows[2]["crossOrigin"], true, "an opaque origin is not the parent's");
        assert_eq!((rows[3]["frameId"].as_str(), rows[3]["parentId"].as_str(), rows[3]["crossOrigin"].as_bool()), (Some("O"), Some("T"), Some(true)));
        assert_eq!(frames[3].session, "child1");
    }

    #[test]
    fn the_page_agents_frame_ids_map_onto_cdp_frames() {
        let frames = flatten_tree(&tree(), "", None);
        let local = vec![
            json!({ "frameId": "f0", "url": "http://a/" }),
            json!({ "frameId": "f1", "parentId": "f0", "url": "about:blank" }),
            json!({ "frameId": "f2", "parentId": "f0", "url": "http://a/inner.html", "name": "same" }),
        ];
        let m = match_local(&frames, "T", &local);
        assert_eq!((m["f0"].as_str(), m["f1"].as_str(), m["f2"].as_str()), ("T", "B", "S"));
        // An instance that runs in a child frame: its f0 is that frame.
        let m = match_local(&frames, "S", &[json!({ "frameId": "f0" })]);
        assert_eq!(m.len(), 1);
        assert_eq!(m["f0"], "S");
    }
}
