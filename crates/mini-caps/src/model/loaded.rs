//! The context window an Ollama server is running a model with.
//!
//! Ollama decides the window when it loads a model (its own setting, the Modelfile, or its default) and cuts a
//! longer prompt down without saying so. The provider list often names no window for a local model, and the
//! host never guesses one to send as `num_ctx`, so without this the caller has no window to compact against.
//! `GET /api/ps` lists the loaded models with the `context_length` each was loaded with; that is what `models`
//! reports when the provider list gives nothing.
//!
//! A window is known only once the server has loaded the model. The last one seen is kept for the life of the
//! process, since a server unloads an idle model after a few minutes and loads it the same way again.

use crate::util::lock;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long one answer (or one failure to answer) stands before the server is asked again.
const FRESH_FOR: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_millis(400);
const TOTAL_TIMEOUT: Duration = Duration::from_millis(1500);
const MAX_BODY: u64 = 256 * 1024;

#[derive(Default)]
struct Server {
    asked: Option<Instant>,
    windows: BTreeMap<String, u64>,
}

/// Loaded windows per server (by base URL), remembered across calls.
#[derive(Default)]
pub struct LoadedWindows {
    servers: Mutex<HashMap<String, Server>>,
}

impl LoadedWindows {
    /// The windows `base` has loaded its models with, by model name. Blocking: one short request at most every
    /// [`FRESH_FOR`]; a server that does not answer leaves what was last seen.
    pub fn of(&self, base: &str, key: Option<&str>) -> BTreeMap<String, u64> {
        {
            let mut servers = lock(&self.servers);
            let s = servers.entry(base.to_string()).or_default();
            if s.asked.is_some_and(|t| t.elapsed() < FRESH_FOR) {
                return s.windows.clone();
            }
            // Claimed before the request, so callers arriving meanwhile use what is known instead of asking too.
            s.asked = Some(Instant::now());
        }
        let seen = fetch(base, key);
        let mut servers = lock(&self.servers);
        let s = servers.entry(base.to_string()).or_default();
        if let Some(seen) = seen {
            s.windows.extend(seen);
        }
        s.windows.clone()
    }
}

/// The window for `model` among `windows`. A name without a tag is the `latest` tag, as Ollama reads it.
pub fn window_for(windows: &BTreeMap<String, u64>, model: &str) -> Option<u64> {
    windows.get(model).copied().or_else(|| {
        let last = model.rsplit('/').next().unwrap_or(model);
        if last.contains(':') {
            model.strip_suffix(":latest").and_then(|bare| windows.get(bare).copied())
        } else {
            windows.get(&format!("{model}:latest")).copied()
        }
    })
}

/// The loaded models of an `/api/ps` answer with a usable `context_length`, under both names Ollama gives them.
pub fn parse_ps(body: &Value) -> BTreeMap<String, u64> {
    let mut out = BTreeMap::new();
    for m in body["models"].as_array().into_iter().flatten() {
        let Some(n) = m["context_length"].as_u64().filter(|n| *n > 0) else { continue };
        for name in [m["name"].as_str(), m["model"].as_str()].into_iter().flatten() {
            out.insert(name.to_string(), n);
        }
    }
    out
}

fn fetch(base: &str, key: Option<&str>) -> Option<BTreeMap<String, u64>> {
    let url = format!("{}/api/ps", base.trim_end_matches('/'));
    let host = url.parse::<ureq::http::Uri>().ok().and_then(|u| u.host().map(String::from)).unwrap_or_default();
    let config = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(CONNECT_TIMEOUT))
        .timeout_global(Some(TOTAL_TIMEOUT))
        .user_agent("Mini/0.1");
    // Loopback and LAN servers are reached directly, as `complete` reaches them.
    let config = if crate::net::is_local_host(host.trim_matches(|c| c == '[' || c == ']')) { config.proxy(None) } else { config };
    let agent: ureq::Agent = config.build().into();
    let mut req = agent.get(&url);
    if let Some(k) = key {
        req = req.header("authorization", format!("Bearer {k}"));
    }
    let mut resp = req.call().ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.body_mut().with_config().limit(MAX_BODY).read_json().ok()?;
    Some(parse_ps(&body))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_loaded_windows_and_skips_models_without_one() {
        let ps = json!({"models": [
            {"name": "qwen4:35b-a3b", "model": "qwen4:35b-a3b", "context_length": 65536},
            {"name": "old:latest", "model": "old:latest"},
            {"name": "zero:latest", "context_length": 0},
        ]});
        let w = parse_ps(&ps);
        assert_eq!(w.get("qwen4:35b-a3b"), Some(&65536));
        assert_eq!(w.len(), 1);
        assert!(parse_ps(&json!({})).is_empty());
        assert!(parse_ps(&json!({"models": "no"})).is_empty());
    }

    #[test]
    fn a_bare_name_is_the_latest_tag() {
        let w = BTreeMap::from([("llama3:latest".to_string(), 8192), ("qwen4:35b-a3b".to_string(), 65536)]);
        assert_eq!(window_for(&w, "llama3"), Some(8192));
        assert_eq!(window_for(&w, "llama3:latest"), Some(8192));
        assert_eq!(window_for(&w, "qwen4:35b-a3b"), Some(65536));
        assert_eq!(window_for(&w, "qwen4"), None);
        assert_eq!(window_for(&w, "llama3:8b"), None);
        let bare = BTreeMap::from([("llama3".to_string(), 4096)]);
        assert_eq!(window_for(&bare, "llama3:latest"), Some(4096));
    }

    #[test]
    fn a_server_that_does_not_answer_gives_nothing_and_is_not_asked_again_at_once() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        drop(l);
        let loaded = LoadedWindows::default();
        assert!(loaded.of(&base, None).is_empty());
        let started = Instant::now();
        assert!(loaded.of(&base, None).is_empty());
        assert!(started.elapsed() < Duration::from_millis(100));
    }
}
