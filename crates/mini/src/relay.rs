//! Relay management through the selected profile's authenticated loopback API.
use anyhow::{anyhow, bail, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

const USAGE: &str = "Usage:
  mini relay status|start|stop|test|sessions [--json] [--profile DIR]
  mini relay pair [--scope full|read-only] [--json] [--profile DIR]
  mini relay revoke <id> [--json] [--profile DIR]

All commands print JSON. Pair prints a secret invitation; scope defaults to full.
Use sessions to list IDs for revoke. The host must be running.
Profile defaults to $MINI_HOME or the platform data directory.";

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let (mut command, mut id, mut scope) = (None::<String>, None::<String>, None::<String>);
    let mut profile = None::<PathBuf>;
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("json") => {}
            Long("scope") => {
                let value = p.value()?.string()?;
                if !matches!(value.as_str(), "full" | "read-only") {
                    bail!("--scope must be full or read-only");
                }
                scope = Some(value);
            }
            Long("help") | Short('h') => {
                println!("{USAGE}");
                return Ok(());
            }
            Value(v) if command.is_none() => command = Some(v.string()?),
            Value(v) if command.as_deref() == Some("revoke") && id.is_none() => {
                id = Some(v.string()?)
            }
            other => return Err(other.unexpected().into()),
        }
    }
    let command = command
        .as_deref()
        .ok_or_else(|| anyhow!("missing relay command\n\n{USAGE}"))?;
    if scope.is_some() && command != "pair" {
        bail!("--scope is only valid for relay pair");
    }
    let (method, path, body) = match command {
        "status" => ("GET", "/api/v1/relay".into(), None),
        "sessions" => ("GET", "/api/v1/relay/sessions".into(), None),
        "start" | "stop" | "test" => ("POST", format!("/api/v1/relay/{command}"), Some(json!({}))),
        "pair" => (
            "POST",
            "/api/v1/relay/pair".into(),
            Some(json!({"scope": scope.as_deref().unwrap_or("full")})),
        ),
        "revoke" => {
            let id = id.ok_or_else(|| {
                anyhow!("missing session <id>; use `mini relay sessions` to list IDs")
            })?;
            // Session IDs are opaque URL-safe identifiers, never paths or invitation tokens.
            if id.is_empty()
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                bail!("invalid session ID; use an ID from `mini relay sessions`");
            }
            ("DELETE", format!("/api/v1/relay/sessions/{id}"), None)
        }
        _ => bail!("unknown relay command\n\n{USAGE}"),
    };
    let profile = profile.unwrap_or_else(mini_host::default_profile_dir);
    let runtime = mini_host::read_runtime(&profile)
        .map_err(|_| anyhow!("cannot read the Mini host runtime; start Mini with the selected --profile or MINI_HOME"))?;
    let result = request(&runtime, method, &path, body.as_ref())?;
    // Pair intentionally includes the one-use invitation. Other output follows the management API contract.
    crate::print_json(&result);
    Ok(())
}

fn request(
    runtime: &mini_host::RuntimeInfo,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<Value> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into();
    let url = format!("http://127.0.0.1:{}{path}", runtime.port);
    let auth = format!("Bearer {}", runtime.cli_token);
    let response = match method {
        "GET" => agent.get(&url).header("Authorization", &auth).call(),
        "DELETE" => agent.delete(&url).header("Authorization", &auth).call(),
        "POST" => agent
            .post(&url)
            .header("Authorization", &auth)
            .send_json(body),
        _ => unreachable!("relay request method"),
    };
    // Never attach transport/parser errors or API bodies: they can contain credentials.
    let mut response = response.map_err(|_| {
        anyhow!(
            "cannot reach the local Mini host; check that Mini is running for the selected profile"
        )
    })?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        let hint = match status {
            401 | 403 => "check the selected profile and restart Mini if its credentials are stale",
            404 => "check the session ID and that the host supports this relay command",
            _ => "check relay status in Mini",
        };
        bail!("relay request failed (HTTP {status}); {hint}");
    }
    response
        .body_mut()
        .read_json()
        .map_err(|_| anyhow!("the local Mini host returned an invalid relay response"))
}
