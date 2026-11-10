//! Discover supported local model servers without exposing environment secrets.
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    pub kind: String,
    pub label: String,
    pub base_url: String,
    pub reachable: bool,
    pub models: Vec<String>,
}

pub fn targets() -> Vec<Runtime> {
    [
        ("ollama", "Ollama", "http://127.0.0.1:11434"),
        ("lm_studio", "LM Studio", "http://127.0.0.1:1234/v1"),
        (
            "llama_cpp",
            "Local OpenAI-compatible",
            "http://127.0.0.1:8080/v1",
        ),
    ]
    .into_iter()
    .map(|(kind, label, url)| Runtime {
        kind: kind.into(),
        label: label.into(),
        base_url: url.into(),
        reachable: false,
        models: vec![],
    })
    .collect()
}

pub async fn discover(targets: Vec<Runtime>) -> Vec<Runtime> {
    futures_util::future::join_all(targets.into_iter().map(|mut target| async move {
        let fallback = target.clone();
        tokio::task::spawn_blocking(move || {
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .timeout_global(Some(Duration::from_millis(300)))
                .build()
                .into();
            let url = format!(
                "{}/{}",
                target.base_url.trim_end_matches('/'),
                if target.kind == "ollama" {
                    "api/tags"
                } else {
                    "models"
                }
            );
            if let Ok(mut response) = agent.get(&url).call() {
                if response.status().is_success() {
                    if let Ok(body) = response.body_mut().read_json::<Value>() {
                        let (array, field) = if target.kind == "ollama" {
                            (&body["models"], "name")
                        } else {
                            (&body["data"], "id")
                        };
                        if let Some(models) = array.as_array() {
                            target.reachable = true;
                            target.models = models
                                .iter()
                                .filter_map(|m| m[field].as_str().map(str::to_owned))
                                .collect();
                        }
                    }
                }
            }
            target
        })
        .await
        .unwrap_or(fallback)
    }))
    .await
}

pub const ENV_KEYS: [(&str, &str); 4] = [
    ("OPENAI_API_KEY", "openai"),
    ("ANTHROPIC_API_KEY", "anthropic"),
    ("GEMINI_API_KEY", "gemini"),
    ("GOOGLE_API_KEY", "gemini"),
];
pub fn env_hints() -> Value {
    Value::Array(ENV_KEYS.iter().map(|(key, provider)| json!({"envVar": key, "provider": provider, "present": std::env::var_os(key).is_some_and(|v| !v.is_empty())})).collect())
}
