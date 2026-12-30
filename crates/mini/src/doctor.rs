use crate::{print_json, Client};
use anyhow::Result;
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

// Report only network origins: credentials, query parameters and paths can contain secrets.
fn origin(raw: &str) -> Option<String> {
    let (scheme, rest) = raw.split_once("://")?;
    if !matches!(scheme, "http" | "https") {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?.rsplit('@').next()?;
    if authority.is_empty() || authority.chars().any(char::is_whitespace) {
        return None;
    }
    Some(format!("{scheme}://{authority}"))
}

fn urls(value: &Value, field: &str) -> Vec<Value> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.get(field)?.as_str().and_then(origin))
        .map(Value::String)
        .collect()
}

fn provider_urls(value: &Value) -> Vec<Value> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| {
            let default = match v["kind"].as_str() {
                Some("anthropic") => Some("https://api.anthropic.com"),
                Some("openai") => Some("https://api.openai.com"),
                Some("ollama") => Some("http://127.0.0.1:11434"),
                _ => None,
            };
            v["baseUrl"]
                .as_str()
                .or(default)
                .and_then(origin)
                .map(Value::String)
        })
        .collect()
}

fn get(client: &Client, path: &str) -> Option<Value> {
    let (status, value) = client.send("GET", path, None).ok()?;
    (200..300).contains(&status).then_some(value)
}

fn app_summary(apps: &Value) -> Vec<Value> {
    apps.as_array().into_iter().flatten().map(|a| json!({"id": a["id"], "name": a["name"], "version": a["version"], "enabled": a["enabled"]})).collect()
}

fn app_hosts(apps: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    for app in apps.as_array().into_iter().flatten() {
        for cap in app["manifest"]["capabilities"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if cap["id"] != "net.fetch" {
                continue;
            }
            for host in cap["hosts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                // Host allowlists must not contain credentials or URL paths.
                if !host.contains(['@', '/', '?', '#']) && !host.chars().any(char::is_whitespace) {
                    out.push(json!({"app": app["id"], "host": host}));
                }
            }
        }
    }
    out
}

/// The model providers set up in Mini, by name and kind only: no address, no key and no key reference. Nothing here contacts
/// a provider.
fn provider_summary(providers: &Value) -> Vec<Value> {
    providers
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            let has_key = p["hasKey"]
                .as_bool()
                .unwrap_or_else(|| p.get("apiKeyItem").is_some_and(|k| !k.is_null()));
            let models = p["models"].as_array().map_or(0, Vec::len);
            json!({"id": p["id"], "name": p["name"], "kind": p["kind"], "default": p["default"].as_bool().unwrap_or(false), "models": models, "hasKey": has_key})
        })
        .collect()
}

/// The MCP servers Mini connects to, from the running host (`GET /api/v1/mcp/servers`) or else from `mcp.json`: the file's
/// path and each server's name, whether it is on and, from the host, its status. Never a command, an address, an argument,
/// a header or an environment value.
fn mcp_summary(profile: &Path, host: Option<&Value>, file: Option<&Value>) -> Value {
    let local = profile.join("mcp.json");
    let path = host
        .and_then(|v| v["path"].as_str().map(String::from))
        .unwrap_or_else(|| local.display().to_string());
    let mut out = json!({"path": path, "exists": local.is_file()});
    if let Some(v) = host {
        out["servers"] = json!(v["servers"].as_array().into_iter().flatten().map(|s| json!({"name": s["name"], "enabled": s["enabled"], "status": s["status"]})).collect::<Vec<_>>());
        if let Some(problem) = v["problem"].as_str() {
            out["problem"] = json!(problem);
        }
    } else if let Some(v) = file {
        out["servers"] = json!(v["mcpServers"].as_object().into_iter().flatten().map(|(name, s)| json!({"name": name, "enabled": !s["disabled"].as_bool().unwrap_or(false)})).collect::<Vec<_>>());
    } else if local.is_file() {
        out["servers"] = json!([]);
        out["problem"] = json!("mcp.json is not valid JSON.");
    } else {
        out["servers"] = json!([]);
    }
    out
}

fn offline(profile: &Path) -> (bool, Value, Value, Value) {
    mini_host::inspect_offline_profile(profile)
}

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut json_output, mut egress) = (None, false, false);
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("json") => json_output = true,
            Long("egress") => egress = true,
            other => return Err(other.unexpected().into()),
        }
    }
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    let runtime = profile.join("runtime.json");
    #[cfg(unix)]
    let permissions = {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(&runtime)
            .ok()
            .map(|m| m.permissions().mode() & 0o7777 == 0o600)
    };
    #[cfg(not(unix))]
    let permissions: Option<bool> = None;
    let client = Client::from_profile(Some(profile.clone()))
        .ok()
        .map(|mut c| {
            c.agent = ureq::Agent::config_builder()
                .http_status_as_error(false)
                .timeout_global(Some(std::time::Duration::from_secs(3)))
                .proxy(None)
                .build()
                .into();
            c
        });
    let running = client
        .as_ref()
        .and_then(|c| get(c, "/api/v1/status"))
        .is_some();
    let (db_exists, offline_apps, offline_accounts, offline_providers) = offline(&profile);
    let query = |path| {
        client
            .as_ref()
            .filter(|_| running)
            .and_then(|c| get(c, path))
    };
    let apps = query("/api/v1/apps?context=current").unwrap_or(offline_apps);
    let accounts = query("/api/v1/accounts")
        .or_else(|| {
            query("/api/v1/contexts")
                .map(|v| v["accounts"].clone())
                .filter(Value::is_array)
        })
        .unwrap_or(offline_accounts);
    let providers = query("/api/v1/models/providers").unwrap_or(offline_providers);
    let engines = query("/api/v1/engines").map(|v| json!({"current":v["current"],"engines":v["engines"].as_array().map(|es| es.iter().map(|e| json!({"id": e["id"], "status": e["status"]})).collect::<Vec<_>>())}));
    let vault =
        query("/api/v1/vault/status").map(|v| json!({"locked":v["locked"], "state":v["state"]}));
    let mcp_host = query("/api/v1/mcp/servers");
    let mcp_file = std::fs::read(profile.join("mcp.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let mut result = json!({"profile": profile.display().to_string(), "databaseExists": db_exists, "runtime": {"exists": runtime.is_file(), "readable": client.is_some(), "permissions0600": permissions, "hostRunning": running}, "apps": if apps.is_null() { Value::Null } else { json!(app_summary(&apps)) }, "engines": engines, "vault": vault, "portalAccounts": if accounts.is_null() { Value::Null } else { json!({"count":accounts.as_array().map_or(0, Vec::len)}) }, "providers": if providers.is_null() { Value::Null } else { json!(provider_summary(&providers)) }, "mcp": mcp_summary(&profile, mcp_host.as_ref(), mcp_file.as_ref())});
    if egress {
        let mcp = mcp_host
            .as_ref()
            .map(|v| v["servers"].clone())
            .or_else(|| {
                mcp_file.as_ref().map(|v| {
                    Value::Array(
                        v["mcpServers"]
                            .as_object()
                            .into_iter()
                            .flat_map(|o| o.values().cloned())
                            .collect(),
                    )
                })
            })
            .unwrap_or(Value::Null);
        result["egress"] = json!({"portals": if accounts.is_null() { Value::Null } else { json!(urls(&accounts, "portalUrl")) }, "modelProviders": if providers.is_null() { Value::Null } else { json!(provider_urls(&providers)) }, "mcpServers": if mcp.is_null() { Value::Null } else { json!(urls(&mcp, "url")) }, "appHosts": if apps.is_null() { Value::Null } else { json!(app_hosts(&apps)) }});
    }
    if json_output {
        print_json(&result);
    } else {
        println!("Mini profile diagnostics:");
        print_json(&result);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origins_strip_secrets() {
        assert_eq!(
            origin("https://user:pass@example.org:8443/path?key=secret"),
            Some("https://example.org:8443".into())
        );
        assert_eq!(origin("file:///etc/passwd"), None);
    }

    #[test]
    fn providers_show_no_address_or_key() {
        let stored = json!([
            {"id":"p1","name":"Work","kind":"openai","baseUrl":"https://k:secret@x.example","apiKeyItem":"item_secret","models":["a","b"],"default":true},
            {"id":"p2","kind":"ollama","apiKeyItem":null}
        ]);
        let shown = json!(provider_summary(&stored));
        assert_eq!(
            shown,
            json!([
                {"id":"p1","name":"Work","kind":"openai","default":true,"models":2,"hasKey":true},
                {"id":"p2","name":null,"kind":"ollama","default":false,"models":0,"hasKey":false}
            ])
        );
        assert!(!shown.to_string().contains("secret"));
    }

    #[test]
    fn mcp_shows_names_only() {
        let dir = tempfile::tempdir().unwrap();
        let file = json!({"mcpServers":{"files":{"command":"npx","args":["--token","secret"],"env":{"API_KEY":"secret"}},"off":{"url":"https://secret.example","disabled":true}}});
        let shown = mcp_summary(dir.path(), None, Some(&file));
        assert_eq!(shown["servers"], json!([{"name":"files","enabled":true},{"name":"off","enabled":false}]));
        assert!(!shown.to_string().contains("secret"));
        let host = json!({"path":"/p/mcp.json","servers":[{"name":"files","enabled":true,"status":"running","env":{"API_KEY":null},"command":"npx"}]});
        let shown = mcp_summary(dir.path(), Some(&host), None);
        assert_eq!(shown, json!({"path":"/p/mcp.json","exists":false,"servers":[{"name":"files","enabled":true,"status":"running"}]}));
        std::fs::write(dir.path().join("mcp.json"), "{not json").unwrap();
        assert_eq!(mcp_summary(dir.path(), None, None)["problem"], "mcp.json is not valid JSON.");
    }
}
