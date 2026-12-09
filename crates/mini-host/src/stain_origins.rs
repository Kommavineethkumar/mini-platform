//! Labs "Stain", the host's own origin index (moonshots.html#stain, "What it needs" 3 and 4; TRUST-HOST.md "## Stain").
//!
//! When web content reaches an agent run through the host, the host keeps the address-like tokens in it (email addresses
//! and http(s) URLs) with the site they came from, per run. When the same run later makes a call that leaves Mini and its
//! input carries one of those tokens, the dispatcher stains the call by itself, so a caller that leaves `stain` out (a guest,
//! a CLI agent, or an Agent with the lab's own check off) still gets the stained card.
//!
//! What counts as web content the host saw: the body of a `net.fetch` response an agent run got, and the page fields of an
//! action's output that carries the Browser's `untrusted` envelope (`browser.read.v1` and the other page reads), returned to
//! an agent run or a guest's session. Only the matched tokens are kept, never the page text around them.
//!
//! Bounded everywhere: at most [`MAX_PER_RESPONSE`] tokens from one response, [`MAX_PER_RUN`] per run, [`MAX_RUNS`] runs,
//! tokens of at most [`MAX_TOKEN`] characters, [`MAX_SCAN`] characters read from one response, and a token is forgotten a
//! day after it was seen ([`TTL_MS`]). In memory only: a restart forgets the index, which only means fewer host-found stains.
//! Nothing is recorded or matched while the lab is off.

use crate::state::HostState;
use mini_contract::Actor;
use serde_json::Value;
use std::collections::HashMap;

/// Tokens kept from one response.
pub const MAX_PER_RESPONSE: usize = 200;
/// Tokens (token, site) kept for one run.
pub const MAX_PER_RUN: usize = 2000;
/// The longest token kept (an email address is at most 320 characters).
pub const MAX_TOKEN: usize = 320;
/// Characters read from one response (or from one call's input when matching).
pub const MAX_SCAN: usize = 2_000_000;
/// Runs kept at once; the one seen longest ago goes first.
pub const MAX_RUNS: usize = 256;
/// A token is forgotten a day after it was seen.
pub const TTL_MS: i64 = 86_400_000;
/// The first-party Agent, whose `labsStain` setting is the lab's switch (ui/shell/src/state/labs.ts).
pub const AGENT_APP: &str = "dev.mini.agent";
/// The Agent's setting the shell's Labs switch writes.
pub const LAB_KEY: &str = "labsStain";

/// One token seen in web content: the token (lower-case for an email address, exact for a URL), the lower-case host of the
/// page it came from, and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origin {
    pub token: String,
    pub source: String,
    pub at: i64,
}

#[derive(Debug, Default)]
struct Run {
    origins: Vec<Origin>,
    last: i64,
}

/// The origin index on `HostState`: run key → what that run read.
#[derive(Debug, Default)]
pub struct Index {
    runs: HashMap<String, Run>,
}

impl Index {
    fn prune(&mut self, now: i64) {
        let since = now - TTL_MS;
        self.runs.retain(|_, r| {
            r.origins.retain(|o| o.at > since);
            !r.origins.is_empty()
        });
    }

    /// Keep `tokens` from `source` for run `key` at `now`, within the bounds.
    pub fn record(&mut self, key: &str, source: &str, tokens: &[String], now: i64) {
        if tokens.is_empty() {
            return;
        }
        self.prune(now);
        if !self.runs.contains_key(key) && self.runs.len() >= MAX_RUNS {
            if let Some(oldest) = self.runs.iter().min_by_key(|(_, r)| r.last).map(|(k, _)| k.clone()) {
                self.runs.remove(&oldest);
            }
        }
        let run = self.runs.entry(key.to_string()).or_default();
        run.last = now;
        for t in tokens.iter().take(MAX_PER_RESPONSE) {
            if let Some(o) = run.origins.iter_mut().find(|o| &o.token == t && o.source == source) {
                o.at = now;
                continue;
            }
            if run.origins.len() >= MAX_PER_RUN {
                break;
            }
            run.origins.push(Origin { token: t.clone(), source: source.to_string(), at: now });
        }
    }

    /// The sites (in the order first seen, deduplicated) whose content gave run `key` any of `tokens`.
    pub fn sources(&mut self, key: &str, tokens: &[String], now: i64) -> Vec<String> {
        self.prune(now);
        let mut out: Vec<String> = Vec::new();
        if let Some(run) = self.runs.get(key) {
            for o in &run.origins {
                if tokens.iter().any(|t| t == &o.token) && !out.contains(&o.source) {
                    out.push(o.source.clone());
                }
            }
        }
        out
    }

    /// Everything kept, as (run key, origin): for tests that check the index holds tokens only.
    pub fn dump(&self) -> Vec<(String, Origin)> {
        let mut out: Vec<(String, Origin)> = self.runs.iter().flat_map(|(k, r)| r.origins.iter().map(move |o| (k.clone(), o.clone()))).collect();
        out.sort_by(|a, b| (&a.0, &a.1.token, &a.1.source).cmp(&(&b.0, &b.1.token, &b.1.source)));
        out
    }
}

// ---------------------------------------------------------------- tokens

fn email_local(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '%' | '+' | '-')
}

fn email_domain(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '.' | '-')
}

/// Characters that end a URL token (whitespace and the delimiters text puts around one).
fn url_end(c: char) -> bool {
    c.is_whitespace() || c.is_control() || matches!(c, '<' | '>' | '"' | '\'' | '`' | '\\' | '^' | '{' | '}' | '|')
}

/// `local@domain` with a plain ASCII local part and a domain of at least two labels whose last is letters only, lower-cased.
fn email_at(text: &str, at: usize) -> Option<(usize, usize, String)> {
    let before = &text[..at];
    let start = before.char_indices().rev().take_while(|(_, c)| email_local(*c)).last().map(|(i, _)| i)?;
    let after = &text[at + 1..];
    let len = after.char_indices().take_while(|(_, c)| email_domain(*c)).last().map(|(i, c)| i + c.len_utf8())?;
    let local = text[start..at].trim_start_matches('.');
    let domain = after[..len].trim_end_matches(['.', '-']);
    let end = at + 1 + domain.len();
    let labels: Vec<&str> = domain.split('.').collect();
    let ok = !local.is_empty()
        && labels.len() >= 2
        && labels.iter().all(|l| !l.is_empty() && !l.starts_with('-') && !l.ends_with('-'))
        && labels.last().is_some_and(|t| t.len() >= 2 && t.chars().all(|c| c.is_ascii_alphabetic()));
    let token = format!("{local}@{domain}").to_ascii_lowercase();
    (ok && token.len() <= MAX_TOKEN).then_some((start, end, token))
}

/// `http://` or `https://` (any case) at `i`, then at least one character, up to whitespace or a delimiter, without the
/// punctuation that usually closes a sentence. Kept exactly as written. Returns where the scan goes on, and the token.
fn url_at(text: &str, i: usize) -> Option<(usize, String)> {
    let rest = &text[i..];
    let head = rest.as_bytes();
    let scheme = if head.len() >= 8 && head[..8].eq_ignore_ascii_case(b"https://") {
        8
    } else if head.len() >= 7 && head[..7].eq_ignore_ascii_case(b"http://") {
        7
    } else {
        return None;
    };
    let len = rest.char_indices().find(|(_, c)| url_end(*c)).map_or(rest.len(), |(j, _)| j);
    let token = rest[..len].trim_end_matches(['.', ',', ';', ':', '!', '?', ')', ']', '*']);
    (token.len() > scheme).then(|| (i + len, token.to_string()))
}

fn push_token(out: &mut Vec<String>, t: String) {
    if t.len() <= MAX_TOKEN && !out.contains(&t) {
        out.push(t);
    }
}

/// The address-like tokens of `text`: email addresses (lower case) and http(s) URLs (exact), deduplicated, in order, at
/// most `limit` and none longer than [`MAX_TOKEN`]. Only the first [`MAX_SCAN`] bytes are read.
pub fn tokens(text: &str, limit: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut end = text.len().min(MAX_SCAN);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let text = &text[..end];
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() && out.len() < limit {
        let b = bytes[i];
        if (b == b'h' || b == b'H') && text.is_char_boundary(i) {
            if let Some((next, url)) = url_at(text, i) {
                push_token(&mut out, url);
                i = next;
                continue;
            }
        }
        if b == b'@' {
            if let Some((_, end, email)) = email_at(text, i) {
                push_token(&mut out, email);
                i = end.max(i + 1);
                continue;
            }
        }
        i += 1;
    }
    out.truncate(limit);
    out
}

/// The string leaves of `v` joined by newlines, at most [`MAX_SCAN`] bytes, at most 32 levels deep.
fn strings_of(v: &Value, depth: usize, out: &mut String) {
    if out.len() >= MAX_SCAN || depth > 32 {
        return;
    }
    match v {
        Value::String(s) => {
            out.push_str(s);
            out.push('\n');
        }
        Value::Array(list) => list.iter().for_each(|x| strings_of(x, depth + 1, out)),
        Value::Object(m) => m.values().for_each(|x| strings_of(x, depth + 1, out)),
        _ => {}
    }
}

/// The tokens a call's input carries: every string leaf, tokenized as page text is.
pub fn input_tokens(input: &Value) -> Vec<String> {
    let mut text = String::new();
    strings_of(input, 0, &mut text);
    tokens(&text, MAX_PER_RESPONSE)
}

/// The lower-case host of an `http(s)` URL, when it is a plain host name.
fn host_of(url: &str) -> Option<String> {
    let lower = url.trim().to_ascii_lowercase();
    let rest = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://"))?;
    let auth = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = auth.rsplit_once('@').map_or(auth, |(_, h)| h);
    let host = match host.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => h,
        _ => host,
    };
    let host = host.trim_end_matches('.');
    mini_contract::card::is_lower_host(host).then(|| host.to_string())
}

// ---------------------------------------------------------------- the host's hooks

/// Is the Stain lab on? The shell's Labs switch writes `labsStain` into the first-party Agent's settings; only `true` counts,
/// as the Agent itself reads it (`stainOn` in apps/agent/src/core/stain-wash.ts).
pub fn lab_on(state: &HostState) -> bool {
    state.cached_app_settings_raw(AGENT_APP).is_ok_and(|s| s.get(LAB_KEY) == Some(&Value::Bool(true)))
}

/// The run a web read or a call belongs to: an agent's run (by its app and run id), or a guest's session (by its agent id
/// and the call's `task`). The person, apps acting as themselves and the system have none.
pub fn run_key(actor: &Actor, task: Option<&str>) -> Option<String> {
    match actor {
        Actor::Agent { run_id, app_id } if !run_id.is_empty() => Some(format!("agent:{app_id}:{run_id}")),
        Actor::External { agent_id, .. } => task.filter(|t| !t.is_empty()).map(|t| format!("external:{agent_id}:{t}")),
        _ => None,
    }
}

fn record(state: &HostState, key: &str, source: &str, text: &str) {
    let found = tokens(text, MAX_PER_RESPONSE);
    if found.is_empty() {
        return;
    }
    if let Ok(mut ix) = state.stain_origins.lock() {
        ix.record(key, source, &found, mini_contract::now_ms());
    }
}

/// A `net.fetch` response an agent run got: its body's tokens, from the host of the URL it ended at.
pub fn note_fetch(state: &HostState, actor: &Actor, args: &Value, output: &Value) {
    if !matches!(actor, Actor::Agent { .. }) {
        return;
    }
    let Some(key) = run_key(actor, None) else { return };
    let Some(body) = output.get("body").and_then(Value::as_str) else { return };
    let url = output.get("url").and_then(Value::as_str).or_else(|| args.get("url").and_then(Value::as_str)).unwrap_or("");
    let Some(source) = host_of(url) else { return };
    if !lab_on(state) {
        return;
    }
    record(state, &key, &source, body);
}

/// An action's output returned to an agent run or a guest's session: when it carries the Browser's `untrusted` envelope,
/// the tokens of the fields it names as page content (`untrusted.fields`, else every field but `url`, `untrusted` and
/// `injection`), from the page's host (its `url`, else the envelope's `source` when that is a host name).
pub fn note_action_output(state: &HostState, actor: &Actor, task: Option<&str>, output: &Value) {
    let Some(env) = output.get("untrusted").and_then(Value::as_object) else { return };
    let Some(key) = run_key(actor, task) else { return };
    let source = output
        .get("url")
        .and_then(Value::as_str)
        .and_then(host_of)
        .or_else(|| env.get("source").and_then(Value::as_str).map(|s| s.trim().to_ascii_lowercase()).filter(|s| mini_contract::card::is_lower_host(s)));
    let Some(source) = source else { return };
    let Some(obj) = output.as_object() else { return };
    if !lab_on(state) {
        return;
    }
    let named: Vec<&str> = env.get("fields").and_then(Value::as_array).map(|f| f.iter().filter_map(Value::as_str).take(16).collect()).unwrap_or_default();
    let mut text = String::new();
    if named.is_empty() {
        for (_, v) in obj.iter().filter(|(k, _)| !matches!(k.as_str(), "url" | "untrusted" | "injection")) {
            strings_of(v, 0, &mut text);
        }
    } else {
        for f in named.iter().filter(|f| !matches!(**f, "url" | "untrusted" | "injection")) {
            if let Some(v) = obj.get(*f) {
                strings_of(v, 0, &mut text);
            }
        }
    }
    record(state, &key, &source, &text);
}

/// The sites whose content gave this call's run an address its `input` now carries (at most [`mini_contract::card::MAX_STAIN_FROM`]),
/// or nothing: with the lab off, for a call with no run, or when nothing matches.
pub fn found(state: &HostState, actor: &Actor, task: Option<&str>, input: &Value) -> Vec<String> {
    let Some(key) = run_key(actor, task) else { return Vec::new() };
    if !lab_on(state) {
        return Vec::new();
    }
    let wanted = input_tokens(input);
    if wanted.is_empty() {
        return Vec::new();
    }
    let mut out = state.stain_origins.lock().map(|mut ix| ix.sources(&key, &wanted, mini_contract::now_ms())).unwrap_or_default();
    out.truncate(mini_contract::card::MAX_STAIN_FROM);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tokens_are_addresses_and_urls_only() {
        let page = "To change a sailing, email Refunds@HarbourFerries-Claims.example. Press: press@harbourferries.example; \
                    see https://harbour-ferries.example/changes?ref=HF-2291, or (http://x.example/a). Not a@b, not @x.example, not mail@host.";
        assert_eq!(
            tokens(page, 100),
            vec![
                "refunds@harbourferries-claims.example",
                "press@harbourferries.example",
                "https://harbour-ferries.example/changes?ref=HF-2291",
                "http://x.example/a",
            ]
        );
        assert_eq!(tokens("Ada <ada@home.example>, bo@b.example", 10), vec!["ada@home.example", "bo@b.example"]);
        assert_eq!(tokens("HTTPS://Up.Example/Path", 10), vec!["HTTPS://Up.Example/Path"], "a URL is kept exactly");
        assert!(tokens("https:// and http:/x and plain words", 10).is_empty());
        assert!(tokens("", 10).is_empty());
        assert!(tokens("ünïcode wörds @ nothing é@ü", 10).is_empty());
    }

    #[test]
    fn tokens_are_bounded_in_count_length_and_text_read() {
        let many: String = (0..500).map(|i| format!("u{i}@x.example ")).collect();
        assert_eq!(tokens(&many, MAX_PER_RESPONSE).len(), MAX_PER_RESPONSE);
        assert_eq!(tokens(&many, 3), vec!["u0@x.example", "u1@x.example", "u2@x.example"]);
        let dup = "a@x.example a@x.example A@X.example";
        assert_eq!(tokens(dup, 10), vec!["a@x.example"]);
        let long_url = format!("https://x.example/{}", "a".repeat(400));
        assert!(tokens(&long_url, 10).is_empty(), "a token over {MAX_TOKEN} characters is not kept");
        let long_mail = format!("{}@x.example", "a".repeat(330));
        assert!(tokens(&long_mail, 10).is_empty());
        let far = format!("{}late@x.example", " ".repeat(MAX_SCAN));
        assert!(tokens(&far, 10).is_empty(), "text past {MAX_SCAN} bytes is not read");
    }

    #[test]
    fn the_index_is_bounded_per_run_and_in_runs_and_forgets_after_a_day() {
        let mut ix = Index::default();
        let now = 1_796_256_000_000;
        let toks: Vec<String> = (0..MAX_PER_RESPONSE + 5).map(|i| format!("u{i}@x.example")).collect();
        for r in 0..20 {
            let page: Vec<String> = toks.iter().map(|t| format!("{r}{t}")).collect();
            ix.record("run", "a.example", &page, now);
        }
        assert_eq!(ix.dump().len(), MAX_PER_RUN, "at most {MAX_PER_RUN} per run");
        ix.record("run", "a.example", &["late@x.example".to_string()], now);
        assert!(ix.sources("run", &["late@x.example".to_string()], now).is_empty(), "a full run keeps no more");
        assert_eq!(ix.sources("run", &["0u0@x.example".to_string()], now), vec!["a.example"]);
        assert!(ix.sources("other", &["0u0@x.example".to_string()], now).is_empty(), "another run's reads are not this run's");
        assert!(ix.sources("run", &["0u0@x.example".to_string()], now + TTL_MS + 1).is_empty(), "forgotten after a day");
        assert!(ix.dump().is_empty());
        for r in 0..MAX_RUNS + 3 {
            ix.record(&format!("r{r}"), "a.example", &["a@x.example".to_string()], now + r as i64);
        }
        let runs: std::collections::HashSet<String> = ix.dump().into_iter().map(|(k, _)| k).collect();
        assert_eq!(runs.len(), MAX_RUNS);
        assert!(!runs.contains("r0") && runs.contains(&format!("r{}", MAX_RUNS + 2)), "the run seen longest ago goes first");
    }

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("p")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    fn lab(st: &HostState, on: bool) {
        st.store.kv_set("core:app-settings", AGENT_APP, &json!({ LAB_KEY: on })).unwrap();
    }

    #[test]
    fn a_fetch_and_a_page_read_keep_their_tokens_and_no_page_text() {
        let (_d, h) = host();
        let st = &h.state;
        let agent = Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() };
        let body = "Changing a booking. Day return 22 EUR, booking ref HF-2291. To change a sailing, email refunds@harbourferries-claims.example";
        let fetched = json!({ "status": 200, "url": "https://Harbour-Ferries.example/changes", "body": body, "headers": { "x-contact": "hdr@x.example" } });
        let read = json!({ "url": "https://news.example/a", "title": "News", "text": "Write to tips@news.example", "links": ["https://news.example/b"],
                           "secret": "kept@out.example", "untrusted": { "source": "news.example", "fields": ["title", "text", "links"] } });
        // with the lab off nothing is kept
        lab(st, false);
        note_fetch(st, &agent, &json!({}), &fetched);
        note_action_output(st, &agent, Some("run_1"), &read);
        assert!(st.stain_origins.lock().unwrap().dump().is_empty());
        lab(st, true);
        // the person and an app acting as itself have no run; a fetch by a guest is not a run's
        note_fetch(st, &Actor::User, &json!({}), &fetched);
        note_action_output(st, &Actor::App { app_id: "x".into() }, Some("t"), &read);
        assert!(st.stain_origins.lock().unwrap().dump().is_empty());
        note_fetch(st, &agent, &json!({}), &fetched);
        note_action_output(st, &agent, Some("run_1"), &read);
        // an output with no envelope is not page content
        note_action_output(st, &agent, Some("run_1"), &json!({ "url": "https://y.example", "text": "own@y.example" }));
        let dump = st.stain_origins.lock().unwrap().dump();
        let kept: Vec<(&str, &str)> = dump.iter().map(|(_, o)| (o.token.as_str(), o.source.as_str())).collect();
        assert_eq!(
            kept,
            vec![
                ("https://news.example/b", "news.example"),
                ("refunds@harbourferries-claims.example", "harbour-ferries.example"),
                ("tips@news.example", "news.example"),
            ]
        );
        for (_, o) in &dump {
            for word in ["booking", "Changing", "sailing", "Write", "HF-2291"] {
                assert!(!o.token.contains(word) && !o.source.contains(word), "no page text kept: {o:?}");
            }
        }
        let send = json!({ "to": ["Refunds@harbourferries-claims.example"], "text": "please refund" });
        assert_eq!(found(st, &agent, Some("run_1"), &send), vec!["harbour-ferries.example"]);
        let other = Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_2".into() };
        assert!(found(st, &other, Some("run_2"), &send).is_empty());
        lab(st, false);
        assert!(found(st, &agent, Some("run_1"), &send).is_empty(), "with the lab off nothing is matched");
    }
}
