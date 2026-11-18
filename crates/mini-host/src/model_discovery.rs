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

/// Fetch a catalog from the selected account without persisting its credential.
pub fn fetch_models(
    kind: &str,
    base: Option<&str>,
    key: Option<&str>,
) -> Result<Vec<String>, String> {
    let (default_base, path, array, field) = match kind {
        "anthropic" => ("https://api.anthropic.com", "v1/models", "data", "id"),
        "openai" => ("https://api.openai.com/v1", "models", "data", "id"),
        "ollama" => ("http://localhost:11434", "api/tags", "models", "name"),
        "openai_compatible" => ("", "models", "data", "id"),
        _ => return Err("Unknown model provider.".into()),
    };
    let base = base.unwrap_or(default_base);
    let url = format!("{}/{path}", base.trim_end_matches('/'));
    let uri = url
        .parse::<ureq::http::Uri>()
        .map_err(|_| "Enter a valid provider address.")?;
    if !matches!(uri.scheme_str(), Some("http" | "https"))
        || uri.host().is_none()
        || base.contains(['?', '#', '@'])
    {
        return Err("Enter a valid provider address.".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .into();
    let mut cursor: Option<String> = None;
    let mut seen = std::collections::HashSet::new();
    let mut ids = Vec::new();
    loop {
        let mut request = agent.get(uri.clone());
        if let Some(after) = &cursor {
            request = request.query("after_id", after);
        }
        if kind == "anthropic" {
            request = request.header("anthropic-version", "2023-06-01");
            if let Some(key) = key {
                request = request.header("x-api-key", key);
            }
        } else if let Some(key) = key {
            request = request.header("Authorization", format!("Bearer {key}"));
        }
        let mut response = request.call().map_err(|error| match error {
            ureq::Error::StatusCode(401 | 403) => {
                "The provider rejected this account's credentials.".into()
            }
            ureq::Error::StatusCode(429) => {
                "The provider rate-limited model discovery. Try again shortly.".into()
            }
            ureq::Error::StatusCode(status) => format!("The provider returned HTTP {status}."),
            _ => "Could not reach the provider's model catalog.".into(),
        })?;
        if !response.status().is_success() {
            return Err(format!(
                "The provider returned HTTP {}.",
                response.status().as_u16()
            ));
        }
        let body = response
            .body_mut()
            .with_config()
            .limit(2 * 1024 * 1024)
            .read_json::<Value>()
            .map_err(|_| "The provider returned an unreadable model catalog.")?;
        let models = body[array]
            .as_array()
            .ok_or("The provider returned an invalid model catalog.")?;
        ids.extend(
            models
                .iter()
                .filter_map(|model| model[field].as_str())
                .filter(|id| !id.trim().is_empty())
                .map(str::to_owned),
        );
        if kind != "anthropic" || body["has_more"] != true {
            break;
        }
        let next = body["last_id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("The provider did not return a catalog cursor.")?;
        if !seen.insert(next.to_owned()) || seen.len() >= 16 {
            return Err("The model catalog exceeded the pagination limit.".into());
        }
        cursor = Some(next.to_owned());
    }
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        return Err("The provider returned no models for this account.".into());
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    #[test]
    fn fetches_the_selected_accounts_catalog() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let headers: Vec<_> = BufReader::new(&stream)
                .lines()
                .map(Result::unwrap)
                .take_while(|line| !line.is_empty())
                .collect();
            assert!(headers[0].starts_with("GET /v1/models "));
            assert!(headers
                .iter()
                .any(|line| line.eq_ignore_ascii_case("authorization: Bearer test-account")));
            let body = r#"{"data":[{"id":"model-b"},{"id":"model-a"},{"id":"model-a"}]}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        });

        assert_eq!(
            fetch_models("openai_compatible", Some(&base), Some("test-account")).unwrap(),
            ["model-a", "model-b"]
        );
        server.join().unwrap();
    }
}
