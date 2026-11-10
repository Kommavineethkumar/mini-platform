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

fn offline(profile: &Path) -> (Value, Value, Value) {
    let db = profile.join("mini.db");
    if !db.is_file() {
        return (Value::Null, Value::Null, Value::Null);
    }
    // The store applies its normal migrations when opened, just as the host does.
    let Ok(store) = mini_host::mini_store::Store::open_protected(&db) else {
        return (Value::Null, Value::Null, Value::Null);
    };
    let apps = store
        .app_list()
        .ok()
        .and_then(|v| serde_json::to_value(v).ok())
        .unwrap_or(Value::Null);
    let accounts = store
        .account_list()
        .ok()
        .map(|a| {
            Value::Array(
                a.into_iter()
                    .map(|a| json!({"portalUrl": a.portal_url, "status": a.status}))
                    .collect(),
            )
        })
        .unwrap_or(Value::Null);
    let providers = store
        .kv_get("core:models", "providers")
        .ok()
        .flatten()
        .unwrap_or(Value::Null);
    (apps, accounts, providers)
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
                .build()
                .into();
            c
        });
    let running = client
        .as_ref()
        .and_then(|c| get(c, "/api/v1/status"))
        .is_some();
    let (offline_apps, offline_accounts, offline_providers) = offline(&profile);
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
    let mut result = json!({"profile": profile.display().to_string(), "databaseExists": profile.join("mini.db").is_file(), "runtime": {"exists": runtime.is_file(), "permissions0600": permissions, "hostRunning": running}, "apps": if apps.is_null() { Value::Null } else { json!(app_summary(&apps)) }, "engines": engines, "vault": vault, "portalAccounts": if accounts.is_null() { Value::Null } else { json!({"count":accounts.as_array().map_or(0, Vec::len)}) }});
    if egress {
        let mcp = query("/api/v1/mcp/servers")
            .map(|v| v["servers"].clone())
            .or_else(|| {
                std::fs::read(profile.join("mcp.json"))
                    .ok()
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    .map(|v| {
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
}
