//! The state automation keeps per page and per store, apart from the engine: the console and network ring
//! buffers (CONTRACT § 3.1.1), the table of pending prompts with their timeouts, and the remembered
//! permission decisions. Plain Rust, unit tested without a display.

use crate::automation::{normalize_origin, AnswerArgs, PromptKind};
use crate::ops::Store;
pub use mini_contract::now_ms;
pub use mini_host::engines::autolog::{clip, Ring, MAX_TEXT, RING};
pub use mini_host::engines::autostate::{DOM_EVENT_GAP, GRAB_EVENT_GAP, MAX_HOLD, WATCH_MAX};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// Whether this engine reports every request with method and status (`network` result `complete`): WebKitGTK
/// (resource-load signals) and WebView2 (CDP `Network.*`) do; WKWebView only has resource timing.
pub const NETWORK_COMPLETE: bool = !mini_host::os::Os::current().is_mac();

#[derive(Debug, Clone, PartialEq)]
pub struct ConsoleEntry {
    pub level: String,
    pub text: String,
    pub source: Option<String>,
    pub line: Option<u32>,
    /// Unix milliseconds.
    pub ts: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NetEntry {
    pub method: String,
    pub url: String,
    pub status: Option<u16>,
    /// document, script, stylesheet, image, font, media, fetch, xhr, websocket, other
    pub kind: String,
    pub ms: Option<u64>,
    pub bytes: Option<u64>,
    pub ts: i64,
    pub failed: bool,
}

impl ConsoleEntry {
    pub fn new(level: &str, text: &str, source: Option<&str>, line: Option<u32>, ts: i64) -> ConsoleEntry {
        ConsoleEntry {
            level: normalize_level(level).to_string(),
            text: clip(text, MAX_TEXT),
            source: source.filter(|s| !s.is_empty()).map(|s| clip(s, 500)),
            line: line.filter(|l| *l > 0),
            ts,
        }
    }
}

/// The `type` of a network entry from the response's MIME type: document, script, stylesheet, image, font,
/// media, fetch (data), websocket, other. `main` is the top-level document.
pub fn kind_of_mime(mime: &str, main: bool) -> &'static str {
    if main {
        return "document";
    }
    let m = mime.split(';').next().unwrap_or("").trim();
    // By its bytes: a site may send any letters in this header, and cutting in the middle of one would end Mini.
    let starts = |with: &str| m.as_bytes().get(..with.len()).is_some_and(|b| b.eq_ignore_ascii_case(with.as_bytes()));
    if m.eq_ignore_ascii_case("text/html") || m.eq_ignore_ascii_case("application/xhtml+xml") {
        return "document";
    }
    if m.eq_ignore_ascii_case("text/css") {
        return "stylesheet";
    }
    if m.eq_ignore_ascii_case("text/javascript")
        || m.eq_ignore_ascii_case("application/javascript")
        || m.eq_ignore_ascii_case("application/x-javascript")
        || m.eq_ignore_ascii_case("application/ecmascript")
        || m.eq_ignore_ascii_case("text/ecmascript")
    {
        return "script";
    }
    if m.eq_ignore_ascii_case("application/json")
        || m.eq_ignore_ascii_case("application/xml")
        || m.eq_ignore_ascii_case("text/xml")
        || m.eq_ignore_ascii_case("text/plain")
        || m.as_bytes().last_chunk::<5>().is_some_and(|b| b.eq_ignore_ascii_case(b"+json"))
    {
        return "fetch";
    }
    if starts("image/") {
        return "image";
    }
    if starts("font/") || m.as_bytes().windows(4).any(|w| w.eq_ignore_ascii_case(b"font")) {
        return "font";
    }
    if starts("audio/") || starts("video/") {
        return "media";
    }
    "other"
}

/// `warn` → `warning`, anything unknown → `log`.
pub fn normalize_level(l: &str) -> &'static str {
    if l.eq_ignore_ascii_case("error") || l.eq_ignore_ascii_case("fatal") || l.eq_ignore_ascii_case("exception") {
        "error"
    } else if l.eq_ignore_ascii_case("warning") || l.eq_ignore_ascii_case("warn") {
        "warning"
    } else if l.eq_ignore_ascii_case("info") || l.eq_ignore_ascii_case("information") {
        "info"
    } else if l.eq_ignore_ascii_case("debug") || l.eq_ignore_ascii_case("verbose") || l.eq_ignore_ascii_case("trace") {
        "debug"
    } else {
        "log"
    }
}

/// The two logs of one page. Kept across navigations; dropped when the page closes.
#[derive(Debug, Clone)]
pub struct PageLogs {
    pub console: Ring<ConsoleEntry>,
    pub network: Ring<NetEntry>,
    /// `false`: only resource timing is available (no method or status for subresources).
    pub network_complete: bool,
    last_error_event: Option<Instant>,
    /// Until when a `watch` (a pending wait) accepts the page's DOM-change notices.
    watch_until: Option<Instant>,
    last_dom_event: Option<Instant>,
    /// Whether the page's overlay asked for presses on the agent's cursor (Visible hands, `overlay {grab: true}`).
    grab: bool,
    last_grab_event: Option<Instant>,
    /// Gathered highlights: the marks asked for presses.
    mark_press: bool,
    last_mark_event: Option<Instant>,
    /// X-ray: the other origins the current top-level document sent requests to (`origins`).
    sites: mini_host::engines::sites::SiteCounts,
    /// Look again: the current top document's `Cache-Control` (`docCache`); `None` until the engine reports its response,
    /// `Some(None)` when the response had none.
    doc_cache: Option<Option<String>>,
}

impl PageLogs {
    pub fn new(network_complete: bool) -> PageLogs {
        PageLogs { console: Ring::default(), network: Ring::default(), network_complete, last_error_event: None, watch_until: None, last_dom_event: None, grab: false, last_grab_event: None, mark_press: false, last_mark_event: None, sites: Default::default(), doc_cache: None }
    }

    /// The overlay asked for presses on the agent's cursor (`true`), or stopped asking or went (`false`).
    pub fn set_grab(&mut self, on: bool) {
        self.grab = on;
    }

    /// A press on the agent's cursor arrived: whether to send an `overlayGrab` event. Only while the overlay asks for
    /// presses, at most one per [`GRAB_EVENT_GAP`]; a press is answered once, so the page must ask again for the next.
    pub fn grab_notice(&mut self, now: Instant) -> bool {
        let emit = self.grab && self.last_grab_event.is_none_or(|t| now.duration_since(t) >= GRAB_EVENT_GAP);
        if emit {
            self.last_grab_event = Some(now);
            self.grab = false;
        }
        emit
    }

    /// The page's marks asked for presses (`true`), or were set without them, cleared or went (`false`).
    pub fn set_mark_press(&mut self, on: bool) {
        self.mark_press = on;
    }

    /// A press on a mark arrived: whether to send a `marksPressed` event. Only while the marks ask for presses, at most
    /// one per [`GRAB_EVENT_GAP`]; the marks stay pressable.
    pub fn mark_notice(&mut self, now: Instant) -> bool {
        let emit = self.mark_press && self.last_mark_event.is_none_or(|t| now.duration_since(t) >= GRAB_EVENT_GAP);
        if emit {
            self.last_mark_event = Some(now);
        }
        emit
    }

    /// Arm (`Some(lease)`, capped at [`WATCH_MAX`]) or disarm (`None`) the page's DOM-change notices.
    pub fn watch(&mut self, lease: Option<std::time::Duration>, now: Instant) {
        self.watch_until = lease.map(|l| now + l.min(WATCH_MAX));
    }

    /// A DOM-change notice arrived: whether to send a `domChanged` event (the page is armed and the last event is at
    /// least [`DOM_EVENT_GAP`] old). Notices of a page nobody is waiting on are dropped.
    pub fn dom_notice(&mut self, now: Instant) -> bool {
        let armed = self.watch_until.is_some_and(|u| now < u);
        let emit = armed && self.last_dom_event.is_none_or(|t| now.duration_since(t) >= DOM_EVENT_GAP);
        if emit {
            self.last_dom_event = Some(now);
        }
        emit
    }

    /// Add a console entry; returns its seq and whether a `console` event should be sent (errors only, at
    /// most one a second).
    pub fn push_console(&mut self, e: ConsoleEntry, now: Instant) -> (u64, bool) {
        let is_error = e.level == "error";
        let seq = self.console.push(e);
        let emit = is_error && self.last_error_event.is_none_or(|t| now.duration_since(t) >= std::time::Duration::from_secs(1));
        if emit {
            self.last_error_event = Some(now);
        }
        (seq, emit)
    }

    pub fn push_network(&mut self, e: NetEntry) -> u64 {
        self.sites.note(&e.url, &e.kind, e.failed);
        self.network.push(e)
    }

    /// A new top-level document started loading at `url`: X-ray counts its other origins afresh.
    pub fn page_started(&mut self, url: &str) {
        self.sites.start(url, now_ms());
        self.doc_cache = None;
    }

    /// The top document's own response arrived, with this `Cache-Control` (`None`: it had none).
    pub fn doc_response(&mut self, cache_control: Option<String>) {
        self.doc_cache = Some(cache_control);
    }

    /// `docCache` result (CONTRACT § 3.1.1): `{top, noStore, private}`, `null`s while the response is unknown (an engine
    /// that does not report it, or a page restored without a response).
    pub fn doc_cache_result(&self) -> Value {
        let top = self.sites.result(self.network_complete)["top"].as_str().map(str::to_string);
        mini_host::engines::sites::doc_cache_result(top.as_deref(), self.doc_cache.as_ref().map(Option::as_deref))
    }

    /// `origins` result (CONTRACT § 3.1.1): `{top, origins:[{origin, count, failed, kinds}], other, since, complete}`.
    pub fn sites_result(&self) -> Value {
        self.sites.result(self.network_complete)
    }

    /// The hosts of the current document and of the other origins it reached (X-ray's "Stored about you").
    pub fn site_hosts(&self) -> (Option<String>, Vec<String>) {
        let r = self.sites.result(self.network_complete);
        (r["top"].as_str().map(str::to_string), self.sites.hosts())
    }

    /// `console` result: `{entries:[{seq, level, text, source?, line?, ts}], next}`.
    pub fn console_result(&self, since: Option<u64>, levels: &[String], limit: usize) -> Value {
        let (rows, next) = self.console.read(since, limit, |e| levels.is_empty() || levels.contains(&e.level));
        let entries: Vec<Value> = rows
            .into_iter()
            .map(|(seq, e)| {
                let mut v = json!({ "seq": seq, "level": e.level, "text": e.text, "ts": e.ts });
                if let Some(s) = e.source {
                    v["source"] = json!(s);
                }
                if let Some(l) = e.line {
                    v["line"] = json!(l);
                }
                v
            })
            .collect();
        json!({ "entries": entries, "next": next })
    }

    /// `network` result: `{entries:[{seq, method, url, status?, type, ms?, bytes?, ts, failed?}], next, complete}`.
    pub fn network_result(&self, since: Option<u64>, limit: usize) -> Value {
        let (rows, next) = self.network.read(since, limit, |_| true);
        let entries: Vec<Value> = rows
            .into_iter()
            .map(|(seq, e)| {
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
            })
            .collect();
        json!({ "entries": entries, "next": next, "complete": self.network_complete })
    }
}

/// Messages of the page-world hooks (`assets/automation/page-hooks.js`): `{n: nonce, b: [event…]}`.
#[derive(Debug, Clone, PartialEq)]
pub enum HookEvent {
    Console(ConsoleEntry),
    Net(NetEntry),
    /// The person pressed the mouse (or a pen, a finger) in the page.
    Press,
    /// The top document changed while a wait was pending (the agent's `watch`).
    Dom,
    /// The person pressed the agent's cursor (Visible hands).
    Grab,
    /// The person pressed one of their marks (Gathered highlights).
    Mark,
    /// A link pressed with Ctrl, Cmd or the middle button (with Shift too: `front`).
    OpenTab { url: String, front: bool },
    PeekLink(String),
    PeekDismiss,
    /// The person pressed one of the shell's shortcuts in a Browser page (`assets/automation/page-peek.js`), one of
    /// [`PAGE_SHELL_KEYS`].
    ShellKey(&'static str),
    /// The person pressed Ctrl+Tab, let go of Control or pressed Escape in a Browser page with the recent-tabs list in play
    /// (`page-peek.js`), one of [`PAGE_RECENT_ACTS`].
    RecentTabs(&'static str),
    /// The person pressed one of the shell's run keys in a Browser page, one of [`PAGE_RUN_KEYS`].
    ShellRun(&'static str),
    /// The person pressed one of the Browser's own keys in one of its pages, one of [`PAGE_BROWSER_KEYS`].
    BrowserKey(&'static str),
    /// The person pressed a run key they moved to a chord of their own, by the chord's name. Only a name the shell of the page's
    /// window told ([`crate::autoshared::Shared::set_page_keys`]) goes any further.
    ShellChord(String),
}

/// A run key the person moved, as what a press of it looks like: `RunChord` of `sdk/types/shellKeys.ts`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PageKey {
    /// The chord in the shell's own spelling, a name only the shell reads.
    pub key: String,
    /// The physical key (`KeyboardEvent.code`).
    pub code: String,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub meta: bool,
}
/// The longest chord name and key code, as `isRunChord` has them.
pub const MAX_PAGE_KEY_NAME: usize = 40;
pub const MAX_PAGE_KEY_CODE: usize = 24;

/// What a native page may say of the Browser's Ctrl+Tab list: `RECENT_ACTS` of `sdk/types/shellKeys.ts`.
pub const PAGE_RECENT_ACTS: [&str; 4] = ["next", "back", "release", "cancel"];

/// The run keys a native page may hand to the shell on this platform, in the shell's chord spelling: the macOS window's
/// jumps are Ctrl+1..9 and Ctrl+Cmd+N; elsewhere Alt+1..9, Ctrl+Shift+S and F11 (`RUN_KEYS` of `sdk/types/shellKeys.ts`). The
/// page names what it sees by modifiers alone and the other platform's names are dropped here.
#[cfg(target_os = "macos")]
pub const PAGE_RUN_KEYS: [&str; 12] =
    ["Ctrl+1", "Ctrl+2", "Ctrl+3", "Ctrl+4", "Ctrl+5", "Ctrl+6", "Ctrl+7", "Ctrl+8", "Ctrl+9", "Ctrl+Mod+N", "Ctrl+`", "Ctrl+Shift+`"];
#[cfg(not(target_os = "macos"))]
pub const PAGE_RUN_KEYS: [&str; 13] =
    ["Alt+1", "Alt+2", "Alt+3", "Alt+4", "Alt+5", "Alt+6", "Alt+7", "Alt+8", "Alt+9", "Mod+Shift+S", "F11", "Ctrl+`", "Ctrl+Shift+`"];

/// The shell shortcuts a native page may hand to the shell, in the shell's shortcut-table spelling: `SHELL_KEYS` and
/// `LAB_KEYS` of `sdk/types/shellKeys.ts`. A page names one of these and nothing else, so no other keystroke leaves it.
pub const PAGE_SHELL_KEYS: [&str; 11] =
    ["Mod+K", "Mod+Shift+K", "Mod+Shift+A", "Mod+,", "Mod+/", "Mod+\\", "Mod+;", "Mod+Shift+;", "Mod+Shift+G", "Mod+Shift+H", "Mod+Shift+D"];

/// The Browser's own keys a native page may hand on, by what they do: `BROWSER_KEYS` of `sdk/types/shellKeys.ts`.
pub const PAGE_BROWSER_KEYS: [&str; 37] = [
    "newTab", "closeTab", "reopenClosedTab", "newPrivateTab", "prevTab", "nextTab", "tab1", "tab2", "tab3", "tab4", "tab5", "tab6", "tab7", "tab8", "tab9",
    "focusAddress", "find", "findInTabs", "reload", "back", "forward", "zoomIn", "zoomOut", "zoomReset", "bookmark", "history", "downloads", "savePdf",
    "reader", "readLater", "pinTab", "inspect", "inspectPick", "reopenWindow", "copyMarkdownLink", "sendPage", "agentStorage",
];

/// Parse a hook message. Messages without the right nonce, or malformed, yield nothing; the page can send
/// anything to the handler, so nothing here is trusted beyond being data.
pub fn parse_hook_message(body: &str, nonce: &str) -> Vec<HookEvent> {
    if body.len() > 512 * 1024 {
        return vec![];
    }
    // Fast-path for standard compact hook messages (`{"n":"<nonce>","b":[...]}`):
    // 1) Reject forged/untrusted messages without parsing JSON (~15 ns, 0 allocations).
    // 2) Recognize single press notices (`{"n":"...","b":[{"k":"p","ts":...}]}`) in ~30 ns without JSON parsing.
    if let Some(after_n) = body.strip_prefix(r#"{"n":""#) {
        if let Some(rest) = after_n.strip_prefix(nonce) {
            if let Some(after_b) = rest.strip_prefix(r#"","b":[{"k":"p","ts":"#) {
                if let Some(ts_str) = after_b.strip_suffix("}]}") {
                    if !ts_str.is_empty() && ts_str.bytes().all(|b| b.is_ascii_digit()) {
                        return vec![HookEvent::Press];
                    }
                }
            }
        } else if !after_n.contains('\\') {
            return vec![];
        }
    }
    let Ok(v) = serde_json::from_str::<Value>(body) else { return vec![] };
    if v.get("n").and_then(|n| n.as_str()) != Some(nonce) {
        return vec![];
    }
    let Some(batch) = v.get("b").and_then(|b| b.as_array()) else { return vec![] };
    let mut out = Vec::new();
    for ev in batch.iter().take(100) {
        let ts = ev.get("ts").and_then(|t| t.as_i64()).unwrap_or_else(now_ms);
        match ev.get("k").and_then(|k| k.as_str()) {
            Some("c") => {
                let text = ev.get("t").and_then(|t| t.as_str()).unwrap_or_default();
                let level = ev.get("l").and_then(|l| l.as_str()).unwrap_or("log");
                let line = ev.get("ln").and_then(|l| l.as_u64()).map(|l| l.min(u32::MAX as u64) as u32);
                out.push(HookEvent::Console(ConsoleEntry::new(level, text, ev.get("s").and_then(|s| s.as_str()), line, ts)));
            }
            Some("n") => {
                let Some(url) = ev.get("u").and_then(|u| u.as_str()).filter(|u| !u.is_empty()) else { continue };
                out.push(HookEvent::Net(NetEntry {
                    method: ev.get("m").and_then(|m| m.as_str()).map(|m| clip(&m.to_ascii_uppercase(), 16)).unwrap_or_default(),
                    url: clip(url, 2000),
                    status: ev.get("st").and_then(|s| s.as_u64()).filter(|s| (100..600).contains(s)).map(|s| s as u16),
                    kind: ev.get("ty").and_then(|t| t.as_str()).map(|t| clip(t, 24)).unwrap_or_else(|| "other".into()),
                    ms: ev.get("ms").and_then(|m| m.as_f64()).filter(|m| m.is_finite() && *m >= 0.0).map(|m| m as u64),
                    bytes: ev.get("by").and_then(|b| b.as_f64()).filter(|b| b.is_finite() && *b >= 0.0).map(|b| b as u64),
                    ts,
                    failed: ev.get("f").and_then(|f| f.as_bool()).unwrap_or(false),
                }));
            }
            Some("p") => out.push(HookEvent::Press),
            Some("peekLink") if batch.len() == 1 => {
                if let Some(url) = ev["url"].as_str().and_then(|url| crate::ops::validate_external_url(url).ok()) {
                    out.push(HookEvent::PeekLink(url));
                }
            }
            Some("openTab") if batch.len() == 1 => {
                if let Some(url) = ev["url"].as_str().and_then(|url| crate::ops::validate_external_url(url).ok()) {
                    out.push(HookEvent::OpenTab { url, front: ev["front"] == true });
                }
            }
            Some("peekDismiss") if batch.len() == 1 => out.push(HookEvent::PeekDismiss),
            Some("shellKey") if batch.len() == 1 => {
                if let Some(combo) = ev["combo"].as_str().and_then(|c| PAGE_SHELL_KEYS.iter().copied().find(|k| *k == c)) {
                    out.push(HookEvent::ShellKey(combo));
                }
            }
            Some("recentTabs") if batch.len() == 1 => {
                if let Some(act) = ev["act"].as_str().and_then(|a| PAGE_RECENT_ACTS.iter().copied().find(|k| *k == a)) {
                    out.push(HookEvent::RecentTabs(act));
                }
            }
            Some("shellRun") if batch.len() == 1 => {
                if let Some(key) = ev["key"].as_str().and_then(|c| PAGE_RUN_KEYS.iter().copied().find(|k| *k == c)) {
                    out.push(HookEvent::ShellRun(key));
                }
            }
            Some("browserKey") if batch.len() == 1 => {
                if let Some(key) = ev["key"].as_str().and_then(|c| PAGE_BROWSER_KEYS.iter().copied().find(|k| *k == c)) {
                    out.push(HookEvent::BrowserKey(key));
                }
            }
            Some("shellChord") if batch.len() == 1 => {
                if let Some(key) = ev["key"].as_str().filter(|k| !k.is_empty() && k.len() <= MAX_PAGE_KEY_NAME) {
                    out.push(HookEvent::ShellChord(key.to_string()));
                }
            }
            // One per message counts: a batch of them says no more than one.
            Some("d") if !out.contains(&HookEvent::Dom) => out.push(HookEvent::Dom),
            Some("g") if !out.contains(&HookEvent::Grab) => out.push(HookEvent::Grab),
            Some("m") if !out.contains(&HookEvent::Mark) => out.push(HookEvent::Mark),
            _ => {}
        }
    }
    out
}

// ------------------------------------------------------------------------------------------------- prompts

/// A prompt waiting for `answer*` (or its timeout). `R` is whatever finishes the prompt on the engine side
/// (a closure holding the dialog, the decision handler…); the table never calls it, its caller does.
pub struct Pending<R> {
    pub page: String,
    pub kind: PromptKind,
    /// When it was raised (`holdPrompt` never keeps a prompt past [`MAX_HOLD`] after this).
    pub created: Instant,
    pub deadline: Instant,
    pub responder: R,
}

pub struct Prompts<R> {
    next: u64,
    pending: HashMap<String, Pending<R>>,
}

impl<R> Default for Prompts<R> {
    fn default() -> Self {
        Prompts { next: 1, pending: HashMap::new() }
    }
}

/// Why a prompt could not be answered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unanswerable {
    /// No such request on this page (never existed, already answered, timed out, or another page's).
    NotFound,
    /// The request is of another kind (`answerDialog` for a permission request).
    WrongKind(PromptKind),
}

impl<R> Prompts<R> {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register a prompt; returns its `requestId`.
    pub fn add(&mut self, page: &str, kind: PromptKind, now: Instant, responder: R) -> String {
        let id = format!("rq_{}", self.next);
        self.next += 1;
        self.pending.insert(id.clone(), Pending { page: page.to_string(), kind, created: now, deadline: now + kind.timeout(), responder });
        id
    }

    /// Does `page` wait for an answer of this kind?
    pub fn any(&self, page: &str, kind: PromptKind) -> bool {
        self.pending.values().any(|p| p.page == page && p.kind == kind)
    }

    /// `holdPrompt`: push the backstop of `request_id` (of `page`) one full period past `now`, never later than
    /// [`MAX_HOLD`] after it was raised and never earlier than it was.
    pub fn hold(&mut self, request_id: &str, page: &str, now: Instant) -> Result<Instant, Unanswerable> {
        match self.pending.get_mut(request_id) {
            Some(p) if p.page == page => {
                p.deadline = p.deadline.max((now + p.kind.timeout()).min(p.created + MAX_HOLD));
                Ok(p.deadline)
            }
            _ => Err(Unanswerable::NotFound),
        }
    }

    /// Take the prompt `request_id` of `page`, if it is there and of `kind`. A wrong kind leaves it pending.
    pub fn take(&mut self, request_id: &str, page: &str, kind: PromptKind) -> Result<R, Unanswerable> {
        match self.pending.get(request_id) {
            Some(p) if p.page == page => {
                if p.kind != kind {
                    return Err(Unanswerable::WrongKind(p.kind));
                }
                Ok(self.pending.remove(request_id).expect("just seen").responder)
            }
            _ => Err(Unanswerable::NotFound),
        }
    }

    /// Prompts whose time ran out: `(request id, kind, responder)`. They are removed.
    pub fn expired(&mut self, now: Instant) -> Vec<(String, PromptKind, R)> {
        let ids: Vec<String> = self.pending.iter().filter(|(_, p)| p.deadline <= now).map(|(id, _)| id.clone()).collect();
        self.drain(ids)
    }

    /// Every prompt of a page that is going away (it gets the safe answer too).
    pub fn drop_page(&mut self, page: &str) -> Vec<(String, PromptKind, R)> {
        let ids: Vec<String> = self.pending.iter().filter(|(_, p)| p.page == page).map(|(id, _)| id.clone()).collect();
        self.drain(ids)
    }

    pub fn drain_all(&mut self) -> Vec<(String, PromptKind, R)> {
        let ids: Vec<String> = self.pending.keys().cloned().collect();
        self.drain(ids)
    }

    fn drain(&mut self, mut ids: Vec<String>) -> Vec<(String, PromptKind, R)> {
        ids.sort();
        ids.into_iter().filter_map(|id| self.pending.remove(&id).map(|p| (id, p.kind, p.responder))).collect()
    }

    pub fn next_deadline(&self) -> Option<Instant> {
        self.pending.values().map(|p| p.deadline).min()
    }

    pub fn len(&self) -> usize {
        self.pending.len()
    }

    pub fn is_empty(&self) -> bool {
        self.pending.is_empty()
    }

    pub fn has_page(&self, page: &str) -> bool {
        self.pending.values().any(|p| p.page == page)
    }
}

/// The answer an unanswered prompt gets, as the arguments `answer*` would have carried.
pub fn safe_answer(kind: PromptKind) -> AnswerArgs {
    kind.default_answer()
}

// ------------------------------------------------------------------------------------------- permissions

/// Remembered permission decisions, per store: `store → origin → permission → allow`. Personal and agent
/// decisions are written to a file in the profile; private ones live in memory for the session.
pub struct PermStore {
    path: Option<PathBuf>,
    map: HashMap<String, HashMap<String, HashMap<String, bool>>>,
}

/// The store's name: `personal`, `agent`, `private` or `project-<key>` (each project profile decides on its own).
fn scope_key(store: Store) -> String {
    store.as_str().to_string()
}

impl PermStore {
    /// A store backed by `<profile>/webdata/site-permissions.json` (read now; a missing or broken file is empty).
    pub fn load(profile: &Path) -> PermStore {
        let path = profile.join("webdata").join("site-permissions.json");
        let mut s = PermStore { path: Some(path.clone()), map: HashMap::new() };
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(Value::Object(root)) = serde_json::from_str::<Value>(&text) {
                for (scope, origins) in &root {
                    let Ok(store) = Store::parse_name(scope) else { continue };
                    if store == Store::Private {
                        continue;
                    }
                    if let Value::Object(origins) = origins {
                        let entry = s.map.entry(scope_key(store)).or_default();
                        for (origin, perms) in origins {
                            if let (Some(origin), Value::Object(perms)) = (normalize_origin(origin), perms) {
                                let m = entry.entry(origin).or_default();
                                for (name, v) in perms {
                                    if let Some(b) = v.as_bool() {
                                        m.insert(name.clone(), b);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        s
    }

    pub fn in_memory() -> PermStore {
        PermStore { path: None, map: HashMap::new() }
    }

    /// The remembered decision, if any.
    pub fn get(&self, store: Store, origin: &str, permission: &str) -> Option<bool> {
        let origin = normalize_origin(origin)?;
        self.map.get(&scope_key(store))?.get(&origin)?.get(permission).copied()
    }

    /// Remember a decision (and write the file for personal and agent pages).
    pub fn set(&mut self, store: Store, origin: &str, permission: &str, allow: bool) {
        let Some(origin) = normalize_origin(origin) else { return };
        self.map.entry(scope_key(store)).or_default().entry(origin).or_default().insert(permission.to_string(), allow);
        if store != Store::Private {
            self.save();
        }
    }

    /// Forget every decision of one store (clearing a project profile).
    pub fn forget_store(&mut self, store: Store) {
        if self.map.remove(&scope_key(store)).is_some() && store != Store::Private {
            self.save();
        }
    }

    pub fn forget_origin(&mut self, store: Store, origin: &str) {
        if let Some(o) = normalize_origin(origin) {
            if let Some(m) = self.map.get_mut(&scope_key(store)) {
                m.remove(&o);
            }
            if store != Store::Private {
                self.save();
            }
        }
    }

    fn save(&self) {
        let Some(path) = &self.path else { return };
        let mut root = serde_json::Map::new();
        for (scope, origins) in &self.map {
            if scope != "private" {
                root.insert(scope.clone(), serde_json::to_value(origins).unwrap_or(Value::Null));
            }
        }
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(&Value::Object(root)).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(&tmp, path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn a_held_prompt_moves_its_deadline_but_never_past_thirty_minutes() {
        let t0 = Instant::now();
        let mut p: Prompts<u8> = Prompts::new();
        let id = p.add("wv_1", PromptKind::Dialog, t0, 1);
        let first = p.hold(&id, "wv_1", t0 + Duration::from_secs(50)).unwrap();
        assert_eq!(first, t0 + Duration::from_secs(50) + PromptKind::Dialog.timeout(), "a full period from the hold");
        // a hold never shortens
        assert_eq!(p.hold(&id, "wv_1", t0 + Duration::from_secs(1)).unwrap(), first);
        // and stops at MAX_HOLD after the prompt was raised
        assert_eq!(p.hold(&id, "wv_1", t0 + MAX_HOLD).unwrap(), t0 + MAX_HOLD);
        // another page's prompt, or none at all, is not found
        assert!(matches!(p.hold(&id, "wv_2", t0), Err(Unanswerable::NotFound)));
        assert!(matches!(p.hold("nope", "wv_1", t0), Err(Unanswerable::NotFound)));
    }

    #[test]
    fn ring_keeps_the_newest_and_sequences_only_grow() {
        let mut r: Ring<u32> = Ring::with_capacity(5);
        assert_eq!(r.read(None, 10, |_| true), (vec![], 0));
        for i in 1..=8u32 {
            assert_eq!(r.push(i * 10), i as u64);
        }
        assert_eq!(r.len(), 5);
        assert_eq!(r.head(), 8);
        let (rows, next) = r.read(None, 100, |_| true);
        assert_eq!(rows.iter().map(|(n, _)| *n).collect::<Vec<_>>(), [4, 5, 6, 7, 8]);
        assert_eq!(next, 8);
        // without `since` the newest `limit`, oldest first
        let (rows, next) = r.read(None, 2, |_| true);
        assert_eq!(rows, vec![(7, 70), (8, 80)]);
        assert_eq!(next, 8);
        // with `since`: continue where the last read ended, at most `limit`
        let (rows, next) = r.read(Some(4), 2, |_| true);
        assert_eq!(rows, vec![(5, 50), (6, 60)]);
        assert_eq!(next, 6);
        let (rows, next) = r.read(Some(next), 10, |_| true);
        assert_eq!(rows.iter().map(|(n, _)| *n).collect::<Vec<_>>(), [7, 8]);
        assert_eq!(next, 8);
        // caught up: nothing new, the cursor stays
        assert_eq!(r.read(Some(8), 10, |_| true), (vec![], 8));
        // a cursor older than the ring starts at the oldest kept entry
        let (rows, _) = r.read(Some(1), 100, |_| true);
        assert_eq!(rows.first().map(|(n, _)| *n), Some(4));
    }

    #[test]
    fn filtered_reads_skip_what_does_not_match_and_still_advance() {
        let mut r: Ring<u32> = Ring::default();
        for i in 1..=6u32 {
            r.push(i);
        }
        let even = |v: &u32| v.is_multiple_of(2);
        let (rows, next) = r.read(Some(0), 2, even);
        assert_eq!(rows, vec![(2, 2), (4, 4)]);
        assert_eq!(next, 4);
        let (rows, next) = r.read(Some(next), 2, even);
        assert_eq!(rows, vec![(6, 6)]);
        assert_eq!(next, 6);
        // everything after the cursor is filtered out: the cursor jumps to the head, so it is not re-scanned
        r.push(7);
        r.push(9);
        let (rows, next) = r.read(Some(6), 5, even);
        assert!(rows.is_empty());
        assert_eq!(next, r.head());
    }

    #[test]
    fn console_entries_are_normalised_and_shaped() {
        assert_eq!(normalize_level("warn"), "warning");
        assert_eq!(normalize_level("ERROR"), "error");
        assert_eq!(normalize_level("verbose"), "debug");
        assert_eq!(normalize_level("whatever"), "log");
        let long = "x".repeat(5000);
        let e = ConsoleEntry::new("warn", &long, Some("https://a.test/app.js"), Some(0), 1);
        assert_eq!(e.text.chars().count(), 2000);
        assert_eq!(e.level, "warning");
        assert_eq!(e.line, None, "line 0 means unknown");
        let mut logs = PageLogs::new(false);
        let t0 = Instant::now();
        let (s1, ev1) = logs.push_console(ConsoleEntry::new("error", "boom", Some("https://a.test/app.js"), Some(12), 100), t0);
        assert_eq!((s1, ev1), (1, true));
        // error events are rate-limited to one a second, the entries are all kept
        let (s2, ev2) = logs.push_console(ConsoleEntry::new("error", "again", None, None, 101), t0 + Duration::from_millis(400));
        assert_eq!((s2, ev2), (2, false));
        let (_, ev3) = logs.push_console(ConsoleEntry::new("error", "later", None, None, 102), t0 + Duration::from_millis(1100));
        assert!(ev3);
        let (_, ev4) = logs.push_console(ConsoleEntry::new("log", "hi", None, None, 103), t0 + Duration::from_secs(9));
        assert!(!ev4, "only errors raise events");
        let r = logs.console_result(None, &[], 100);
        assert_eq!(r["entries"].as_array().unwrap().len(), 4);
        assert_eq!(r["entries"][0], json!({"seq": 1, "level": "error", "text": "boom", "ts": 100, "source": "https://a.test/app.js", "line": 12}));
        assert_eq!(r["next"], 4);
        let only = logs.console_result(None, &["error".to_string()], 100);
        assert_eq!(only["entries"].as_array().unwrap().len(), 3);
        let after = logs.console_result(Some(3), &[], 100);
        assert_eq!(after["entries"].as_array().unwrap().len(), 1);
        assert_eq!(after["entries"][0]["text"], "hi");
    }

    #[test]
    fn network_results_say_whether_they_are_complete() {
        let mut logs = PageLogs::new(false);
        logs.push_network(NetEntry { method: "GET".into(), url: "https://a.test/".into(), status: Some(200), kind: "document".into(), ms: Some(12), bytes: Some(1024), ts: 5, failed: false });
        logs.push_network(NetEntry { method: "".into(), url: "https://a.test/x.png".into(), status: None, kind: "image".into(), ms: None, bytes: None, ts: 6, failed: true });
        let r = logs.network_result(None, 100);
        assert_eq!(r["complete"], false);
        assert_eq!(r["next"], 2);
        assert_eq!(r["entries"][0], json!({"seq": 1, "method": "GET", "url": "https://a.test/", "status": 200, "type": "document", "ms": 12, "bytes": 1024, "ts": 5}));
        assert_eq!(r["entries"][1]["failed"], true);
        assert!(r["entries"][1].get("status").is_none());
        assert_eq!(PageLogs::new(true).network_result(None, 1)["complete"], true);
    }

    #[test]
    fn hook_messages_need_the_nonce_and_are_sanitised() {
        let msg = json!({"n": "secret", "b": [
            {"k": "c", "l": "error", "t": "Uncaught x", "s": "https://a.test/a.js", "ln": 7, "ts": 10},
            {"k": "c", "l": "warning", "t": "w", "ts": 11},
            {"k": "n", "m": "post", "u": "https://a.test/api", "st": 201, "ty": "fetch", "ms": 31.7, "by": 12, "ts": 12},
            {"k": "n", "u": "", "ts": 13},
            {"k": "n", "u": "https://a.test/b.js", "st": 999, "ty": "script", "f": true, "ts": 14},
            {"k": "zzz"}
        ]})
        .to_string();
        assert!(parse_hook_message(&msg, "wrong").is_empty(), "a page without the nonce cannot add entries");
        assert!(parse_hook_message("not json", "secret").is_empty());
        assert!(parse_hook_message(&json!({"b": []}).to_string(), "secret").is_empty());
        let ev = parse_hook_message(&msg, "secret");
        assert_eq!(ev.len(), 4);
        match &ev[0] {
            HookEvent::Console(c) => assert_eq!((c.level.as_str(), c.text.as_str(), c.line, c.ts), ("error", "Uncaught x", Some(7), 10)),
            o => panic!("{o:?}"),
        }
        match &ev[2] {
            HookEvent::Net(n) => assert_eq!((n.method.as_str(), n.status, n.kind.as_str(), n.ms, n.bytes), ("POST", Some(201), "fetch", Some(31), Some(12))),
            o => panic!("{o:?}"),
        }
        match &ev[3] {
            HookEvent::Net(n) => assert_eq!((n.status, n.failed), (None, true), "an impossible status is dropped"),
            o => panic!("{o:?}"),
        }
        // oversized messages are ignored outright
        let huge = format!("{{\"n\":\"secret\",\"b\":[],\"pad\":\"{}\"}}", "x".repeat(600_000));
        assert!(parse_hook_message(&huge, "secret").is_empty());
    }

    #[test]
    fn a_press_in_the_page_is_a_hook_event_only_with_the_nonce() {
        let msg = json!({"n": "secret", "b": [{"k": "p", "ts": 5}, {"k": "p"}]}).to_string();
        assert_eq!(parse_hook_message(&msg, "secret"), vec![HookEvent::Press, HookEvent::Press]);
        assert!(parse_hook_message(&msg, "guess").is_empty(), "a page cannot close the shell's menus without the nonce");
    }

    #[test]
    fn dom_notices_need_the_nonce_and_count_once_per_message() {
        let msg = json!({"n": "secret", "b": [{"k": "d", "ts": 5}, {"k": "d"}, {"k": "p"}, {"k": "d", "junk": [1, 2]}]}).to_string();
        assert_eq!(parse_hook_message(&msg, "secret"), vec![HookEvent::Dom, HookEvent::Press]);
        assert!(parse_hook_message(&msg, "guess").is_empty());
    }

    #[test]
    fn dom_notices_reach_the_app_only_while_armed_and_at_most_every_40_ms() {
        let t0 = Instant::now();
        let mut logs = PageLogs::new(false);
        assert!(!logs.dom_notice(t0), "nobody is waiting: dropped");
        logs.watch(Some(Duration::from_secs(5)), t0);
        assert!(logs.dom_notice(t0));
        assert!(!logs.dom_notice(t0 + Duration::from_millis(10)), "inside the gap");
        assert!(logs.dom_notice(t0 + DOM_EVENT_GAP));
        assert!(!logs.dom_notice(t0 + Duration::from_secs(5)), "the lease ran out");
        logs.watch(Some(Duration::from_secs(3600)), t0);
        assert!(!logs.dom_notice(t0 + WATCH_MAX + Duration::from_millis(1)), "a lease is capped");
        logs.watch(Some(Duration::from_secs(5)), t0);
        logs.watch(None, t0);
        assert!(!logs.dom_notice(t0 + Duration::from_secs(1)), "disarmed");
    }

    #[test]
    fn x_ray_counts_other_origins_of_the_current_document_and_says_when_it_may_miss_some() {
        let net = |url: &str, failed: bool| NetEntry { method: "".into(), url: url.into(), status: None, kind: "image".into(), ms: None, bytes: None, ts: 1, failed };
        let mut logs = PageLogs::new(false);
        logs.page_started("https://a.test/");
        logs.push_network(net("https://a.test/logo.png", false));
        logs.push_network(net("https://px.test/1.gif", false));
        logs.push_network(net("https://px.test/2.gif", true));
        let v = logs.sites_result();
        assert_eq!(v["origins"], json!([{"origin": "https://px.test", "count": 2, "failed": 1, "kinds": ["image"]}]));
        assert_eq!(v["complete"], false, "timing-only engines may miss requests");
        assert_eq!(logs.network.read(None, 10, |_| true).0.len(), 3, "every request still reaches the network log");
        logs.page_started("https://b.test/");
        assert_eq!(logs.sites_result()["origins"], json!([]));
        assert_eq!(logs.sites_result()["top"], "https://b.test");
    }

    #[test]
    fn grab_notices_need_the_nonce_and_count_once_per_message() {
        let msg = json!({"n": "secret", "b": [{"k": "g", "ts": 5}, {"k": "g"}, {"k": "d"}]}).to_string();
        assert_eq!(parse_hook_message(&msg, "secret"), vec![HookEvent::Grab, HookEvent::Dom]);
        assert!(parse_hook_message(&msg, "guess").is_empty());
    }

    #[test]
    fn a_press_on_the_cursor_reaches_the_app_only_while_the_overlay_asks_and_once() {
        let t0 = Instant::now();
        let mut logs = PageLogs::new(false);
        assert!(!logs.grab_notice(t0), "the overlay did not ask for presses: dropped");
        logs.set_grab(true);
        assert!(logs.grab_notice(t0));
        assert!(!logs.grab_notice(t0 + GRAB_EVENT_GAP), "one press is answered once; the overlay asks again for the next");
        logs.set_grab(true);
        assert!(!logs.grab_notice(t0 + Duration::from_millis(10)), "inside the gap");
        assert!(logs.grab_notice(t0 + GRAB_EVENT_GAP));
        logs.set_grab(true);
        logs.set_grab(false);
        assert!(!logs.grab_notice(t0 + Duration::from_secs(5)), "stopped asking");
    }

    #[test]
    fn a_press_on_a_mark_reaches_the_app_only_while_the_marks_ask_and_stays_pressable() {
        let msg = json!({"n": "secret", "b": [{"k": "m", "ts": 5}, {"k": "m"}]}).to_string();
        assert_eq!(parse_hook_message(&msg, "secret"), vec![HookEvent::Mark]);
        let t0 = Instant::now();
        let mut logs = PageLogs::new(false);
        assert!(!logs.mark_notice(t0), "the marks did not ask for presses: dropped");
        logs.set_mark_press(true);
        assert!(logs.mark_notice(t0));
        assert!(!logs.mark_notice(t0 + Duration::from_millis(10)), "inside the gap");
        assert!(logs.mark_notice(t0 + GRAB_EVENT_GAP), "the marks stay pressable");
        logs.set_mark_press(false);
        assert!(!logs.mark_notice(t0 + Duration::from_secs(5)), "cleared");
    }

    #[test]
    fn a_page_names_only_a_known_shell_key_alone_and_with_the_nonce() {
        let key = |combo: &Value| json!({"n": "secret", "b": [{"k": "shellKey", "combo": combo}]}).to_string();
        for combo in PAGE_SHELL_KEYS {
            assert_eq!(parse_hook_message(&key(&json!(combo)), "secret"), vec![HookEvent::ShellKey(combo)]);
        }
        assert!(parse_hook_message(&key(&json!("Mod+K")), "guess").is_empty());
        for combo in [json!("Mod+W"), json!("mod+k"), json!("Mod+K "), json!(""), json!(1), Value::Null] {
            assert!(parse_hook_message(&key(&combo), "secret").is_empty(), "{combo}");
        }
        let two = json!({"n": "secret", "b": [{"k": "shellKey", "combo": "Mod+K"}, {"k": "shellKey", "combo": "Mod+,"}]});
        assert!(parse_hook_message(&two.to_string(), "secret").is_empty(), "one press, one message");
    }

    #[test]
    fn a_page_names_only_a_known_recent_tabs_step_or_run_key_alone_and_with_the_nonce() {
        let msg = |k: &str, field: &str, v: &Value| json!({"n": "secret", "b": [{"k": k, field: v}]}).to_string();
        for act in PAGE_RECENT_ACTS {
            assert_eq!(parse_hook_message(&msg("recentTabs", "act", &json!(act)), "secret"), vec![HookEvent::RecentTabs(act)]);
        }
        for key in PAGE_RUN_KEYS {
            assert_eq!(parse_hook_message(&msg("shellRun", "key", &json!(key)), "secret"), vec![HookEvent::ShellRun(key)]);
        }
        assert!(parse_hook_message(&msg("recentTabs", "act", &json!("next")), "guess").is_empty());
        for act in [json!("open"), json!("Next"), json!(""), json!(1), Value::Null] {
            assert!(parse_hook_message(&msg("recentTabs", "act", &act), "secret").is_empty(), "{act}");
        }
        // The other platform's keys, a key that is no run key, and a number are dropped.
        let other = if cfg!(target_os = "macos") { ["Alt+3", "Mod+Shift+S", "F11"] } else { ["Ctrl+3", "Ctrl+Mod+N", "Mod+K"] };
        for key in other.iter().map(|k| json!(k)).chain([json!("Alt+0"), json!(""), json!(3), Value::Null]) {
            assert!(parse_hook_message(&msg("shellRun", "key", &key), "secret").is_empty(), "{key}");
        }
        for key in PAGE_BROWSER_KEYS {
            assert_eq!(parse_hook_message(&msg("browserKey", "key", &json!(key)), "secret"), vec![HookEvent::BrowserKey(key)]);
        }
        for key in [json!("browser.find"), json!("tab0"), json!(""), json!(1), Value::Null] {
            assert!(parse_hook_message(&msg("browserKey", "key", &key), "secret").is_empty(), "{key}");
        }
        let two = json!({"n": "secret", "b": [{"k": "recentTabs", "act": "next"}, {"k": "recentTabs", "act": "release"}]});
        assert!(parse_hook_message(&two.to_string(), "secret").is_empty(), "one press, one message");
    }

    #[test]
    fn the_page_run_keys_and_steps_are_the_sdk_tables_and_page_peek_names_each() {
        let sdk = include_str!("../../../sdk/types/shellKeys.ts");
        for key in PAGE_RUN_KEYS {
            // Digit keys are generated in the SDK from 1..9; the others are written out.
            let named = sdk.contains(&format!("\"{key}\""));
            let digit = key.rsplit_once('+').is_some_and(|(m, d)| d.len() == 1 && d != "N" && d != "S" && sdk.contains(&format!("`{m}+${{n}}`")));
            assert!(named || digit, "{key}");
        }
        let acts = PAGE_RECENT_ACTS.map(|a| json!(a).to_string()).join(", ");
        assert!(sdk.contains(&format!("export const RECENT_ACTS = [{acts}] as const;")), "RECENT_ACTS");
        let peek = include_str!("../../../assets/automation/page-peek.js");
        for act in PAGE_RECENT_ACTS {
            assert!(peek.contains(&format!("'{act}'")), "{act}");
        }
        for key in PAGE_RUN_KEYS.iter().filter(|k| !k.chars().last().is_some_and(|c| c.is_ascii_digit())) {
            assert!(peek.contains(&format!("'{key}'")), "{key}");
        }
        assert!(peek.contains("`Alt+${") && peek.contains("`Ctrl+${"), "the digit jumps");
    }

    #[test]
    fn the_page_browser_keys_are_the_sdk_table_and_page_peek_names_each() {
        let sdk = include_str!("../../../sdk/types/shellKeys.ts");
        let table = sdk.split("export const BROWSER_KEYS = [").nth(1).and_then(|s| s.split("] as const").next()).unwrap();
        let named: Vec<&str> = table.split('"').skip(1).step_by(2).collect();
        assert_eq!(named, PAGE_BROWSER_KEYS);
        let peek = include_str!("../../../assets/automation/page-peek.js");
        for key in PAGE_BROWSER_KEYS.iter().filter(|k| !k.starts_with("tab")) {
            assert!(peek.contains(&format!("'{key}'")), "{key}");
        }
        assert!(peek.contains("`tab${k}`"));
    }

    #[test]
    fn the_page_shell_keys_are_the_sdk_tables_and_page_peek_names_each() {
        // One table kept in three places: the SDK's two lists, page-peek.js that names a press, and this list that
        // accepts one. A key added to the SDK and not here would be dropped without a word.
        let sdk = include_str!("../../../sdk/types/shellKeys.ts");
        let quoted = |keys: &[&str]| keys.iter().map(|k| json!(k).to_string()).collect::<Vec<_>>().join(", ");
        let (shell, lab) = PAGE_SHELL_KEYS.split_at(8);
        assert!(sdk.contains(&format!("export const SHELL_KEYS = [{}] as const;", quoted(shell))), "SHELL_KEYS");
        assert!(sdk.contains(&format!("export const LAB_KEYS = [{}] as const;", quoted(lab))), "LAB_KEYS");
        let peek = include_str!("../../../assets/automation/page-peek.js");
        for combo in PAGE_SHELL_KEYS {
            assert!(peek.contains(&format!("'{}'", combo.replace('\\', "\\\\"))), "{combo}");
        }
    }

    #[test]
    fn prompts_are_answered_once_by_the_right_page_and_kind() {
        let mut p: Prompts<&'static str> = Prompts::new();
        let t0 = Instant::now();
        let a = p.add("wv_1", PromptKind::Dialog, t0, "dialog-a");
        let b = p.add("wv_1", PromptKind::Permission, t0, "perm-b");
        let c = p.add("wv_2", PromptKind::Auth, t0, "auth-c");
        assert_ne!(a, b);
        assert_eq!(p.len(), 3);
        // another page cannot answer, and nothing is consumed
        assert_eq!(p.take(&a, "wv_2", PromptKind::Dialog).err(), Some(Unanswerable::NotFound));
        // the wrong kind says what it is, and the prompt stays
        assert_eq!(p.take(&a, "wv_1", PromptKind::Permission).err(), Some(Unanswerable::WrongKind(PromptKind::Dialog)));
        assert_eq!(p.take("rq_999", "wv_1", PromptKind::Dialog).err(), Some(Unanswerable::NotFound));
        assert_eq!(p.take(&a, "wv_1", PromptKind::Dialog).ok(), Some("dialog-a"));
        // answered once only
        assert_eq!(p.take(&a, "wv_1", PromptKind::Dialog).err(), Some(Unanswerable::NotFound));
        // a closing page hands back its prompts for the safe answer
        let gone = p.drop_page("wv_1");
        assert_eq!(gone.iter().map(|(id, k, r)| (id.as_str(), *k, *r)).collect::<Vec<_>>(), vec![(b.as_str(), PromptKind::Permission, "perm-b")]);
        assert!(p.has_page("wv_2") && !p.has_page("wv_1"));
        assert_eq!(p.take(&c, "wv_2", PromptKind::Auth).ok(), Some("auth-c"));
        assert!(p.is_empty());
    }

    #[test]
    fn prompts_time_out_at_their_own_limit() {
        let mut p: Prompts<u8> = Prompts::new();
        let t0 = Instant::now();
        let d = p.add("w", PromptKind::Dialog, t0, 1);
        let perm = p.add("w", PromptKind::Permission, t0, 2);
        let auth = p.add("w", PromptKind::Auth, t0, 3);
        let fc = p.add("w", PromptKind::FileChooser, t0, 4);
        assert_eq!(p.next_deadline(), Some(t0 + Duration::from_secs(60)));
        assert!(p.expired(t0 + Duration::from_secs(59)).is_empty());
        let out = p.expired(t0 + Duration::from_secs(60));
        assert_eq!(out.iter().map(|(id, k, _)| (id.clone(), *k)).collect::<Vec<_>>(), vec![(d.clone(), PromptKind::Dialog), (perm.clone(), PromptKind::Permission)]);
        assert_eq!(p.next_deadline(), Some(t0 + Duration::from_secs(120)));
        assert!(p.expired(t0 + Duration::from_secs(119)).is_empty());
        let out = p.expired(t0 + Duration::from_secs(121));
        assert_eq!(out.iter().map(|(id, _, r)| (id.clone(), *r)).collect::<Vec<_>>(), vec![(auth, 3), (fc, 4)]);
        assert_eq!(p.take(&d, "w", PromptKind::Dialog).err(), Some(Unanswerable::NotFound), "too late");
        assert_eq!(p.next_deadline(), None);
        assert_eq!(safe_answer(PromptKind::Auth), AnswerArgs::Auth { creds: None });
    }

    #[test]
    fn remembered_permissions_are_per_store_and_origin_and_persist() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = PermStore::load(dir.path());
        assert_eq!(s.get(Store::Personal, "https://a.test", "camera"), None);
        s.set(Store::Personal, "https://A.test:443/page", "camera", true);
        s.set(Store::Personal, "https://a.test", "microphone", false);
        s.set(Store::Agent, "https://a.test", "camera", false);
        s.set(Store::Private, "https://a.test", "geolocation", true);
        assert_eq!(s.get(Store::Personal, "https://a.test", "camera"), Some(true), "origins are normalised");
        assert_eq!(s.get(Store::Personal, "https://a.test", "microphone"), Some(false));
        assert_eq!(s.get(Store::Agent, "https://a.test", "camera"), Some(false), "personal and agent do not share");
        assert_eq!(s.get(Store::Personal, "http://a.test", "camera"), None, "another scheme is another origin");
        assert_eq!(s.get(Store::Personal, "https://b.test", "camera"), None);
        assert_eq!(s.get(Store::Private, "https://a.test", "geolocation"), Some(true));
        // a restart: personal and agent come back, private does not
        let again = PermStore::load(dir.path());
        assert_eq!(again.get(Store::Personal, "https://a.test", "camera"), Some(true));
        assert_eq!(again.get(Store::Agent, "https://a.test", "camera"), Some(false));
        assert_eq!(again.get(Store::Private, "https://a.test", "geolocation"), None);
        let text = std::fs::read_to_string(dir.path().join("webdata/site-permissions.json")).unwrap();
        assert!(!text.contains("geolocation"), "private decisions are never written: {text}");
        // forgetting
        let mut again = again;
        again.forget_origin(Store::Personal, "https://a.test");
        assert_eq!(PermStore::load(dir.path()).get(Store::Personal, "https://a.test", "camera"), None);
        // junk on disk is an empty store
        std::fs::write(dir.path().join("webdata/site-permissions.json"), "{ nope").unwrap();
        assert_eq!(PermStore::load(dir.path()).get(Store::Personal, "https://a.test", "camera"), None);
        // an unusable origin is ignored
        let mut m = PermStore::in_memory();
        m.set(Store::Personal, "file:///x", "camera", true);
        assert_eq!(m.get(Store::Personal, "file:///x", "camera"), None);
    }

    #[test]
    fn each_project_profile_remembers_its_own_permissions_and_clears_alone() {
        let dir = tempfile::tempdir().unwrap();
        let (acme, beta) = (Store::parse_name("project-acme").unwrap(), Store::parse_name("project-beta").unwrap());
        let mut s = PermStore::load(dir.path());
        s.set(acme, "https://a.test", "camera", true);
        s.set(beta, "https://a.test", "camera", false);
        s.set(Store::Personal, "https://a.test", "camera", true);
        let mut again = PermStore::load(dir.path());
        assert_eq!(again.get(acme, "https://a.test", "camera"), Some(true));
        assert_eq!(again.get(beta, "https://a.test", "camera"), Some(false));
        again.forget_store(acme);
        let after = PermStore::load(dir.path());
        assert_eq!(after.get(acme, "https://a.test", "camera"), None);
        assert_eq!(after.get(beta, "https://a.test", "camera"), Some(false), "the other project keeps its decision");
        assert_eq!(after.get(Store::Personal, "https://a.test", "camera"), Some(true), "and so does personal");
        // a scope on disk that is not a store is ignored
        std::fs::write(dir.path().join("webdata/site-permissions.json"), r#"{"project-../x": {"https://a.test": {"camera": true}}, "private": {"https://a.test": {"camera": true}}}"#).unwrap();
        assert_eq!(PermStore::load(dir.path()).get(Store::Private, "https://a.test", "camera"), None);
    }

    #[test]
    fn mime_types_map_to_entry_types() {
        assert_eq!(kind_of_mime("text/html; charset=utf-8", false), "document");
        assert_eq!(kind_of_mime("application/octet-stream", true), "document");
        assert_eq!(kind_of_mime("application/javascript", false), "script");
        assert_eq!(kind_of_mime("TEXT/CSS", false), "stylesheet");
        assert_eq!(kind_of_mime("image/png", false), "image");
        assert_eq!(kind_of_mime("font/woff2", false), "font");
        assert_eq!(kind_of_mime("application/vnd.api+json", false), "fetch");
        assert_eq!(kind_of_mime("video/mp4", false), "media");
        assert_eq!(kind_of_mime("", false), "other");
        // Letters of more than one byte where the known types end.
        for odd in ["imageé", "éjson", "aaaaé", "aéjson", "日本"] {
            assert_eq!(kind_of_mime(odd, false), "other", "{odd}");
        }
    }

    #[test]
    fn look_again_hears_the_top_document_s_cache_rules_and_forgets_them_with_the_document() {
        let mut logs = PageLogs::new(true);
        logs.page_started("https://a.test/");
        assert_eq!(logs.doc_cache_result(), json!({"top": "https://a.test", "noStore": null, "private": null}));
        logs.doc_response(Some("private, max-age=0".into()));
        assert_eq!(logs.doc_cache_result(), json!({"top": "https://a.test", "noStore": false, "private": true}));
        logs.page_started("https://b.test/");
        assert_eq!(logs.doc_cache_result()["private"], json!(null));
        logs.doc_response(None);
        assert_eq!(logs.doc_cache_result(), json!({"top": "https://b.test", "noStore": false, "private": false}));
    }
}
