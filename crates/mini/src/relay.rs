//! Relay management through the selected profile's authenticated loopback API.
use anyhow::{anyhow, bail, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

const USAGE: &str = "Usage:
  mini relay status|start|stop|test|sessions [--json] [--profile DIR]
  mini relay start --direct <https-url> [--account <id>] [--auto] [--json] [--profile DIR]
  mini relay pair [--scope full|read-only] [--json] [--profile DIR]
  mini relay revoke <id> [--json] [--profile DIR]

All commands print JSON. Pair prints a secret invitation; scope defaults to full.
Use sessions to list IDs for revoke. The host must be running.
--direct saves your own https address (served by your reverse proxy, no tunnel) as the
Relay connection, then starts Relay; --account picks the sign-in account by ID, and --auto
also starts Relay whenever Mini starts. Without --direct, start only starts Relay.
Profile defaults to $MINI_HOME or the platform data directory.";

#[derive(Debug, Default, PartialEq)]
struct Args {
    command: String,
    id: Option<String>,
    scope: Option<String>,
    profile: Option<PathBuf>,
    direct: Option<String>,
    account: Option<String>,
    auto: bool,
}

/// `None` means help was printed.
fn parse(mut p: lexopt::Parser) -> Result<Option<Args>> {
    let (mut command, mut id, mut scope) = (None::<String>, None::<String>, None::<String>);
    let mut profile = None::<PathBuf>;
    let (mut direct, mut account, mut auto) = (None::<String>, None::<String>, false);
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(p.value()?.into()),
            Long("json") => {}
            Long("direct") => direct = Some(p.value()?.string()?),
            Long("account") => account = Some(p.value()?.string()?),
            Long("auto") => auto = true,
            Long("scope") => {
                let value = p.value()?.string()?;
                if !matches!(value.as_str(), "full" | "read-only") {
                    bail!("--scope must be full or read-only");
                }
                scope = Some(value);
            }
            Long("help") | Short('h') => {
                println!("{USAGE}");
                return Ok(None);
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
    if (direct.is_some() || account.is_some() || auto) && command != "start" {
        bail!("--direct, --account and --auto are only valid for relay start");
    }
    if direct.is_none() && (account.is_some() || auto) {
        bail!("--account and --auto need --direct <https-url>\n\n{USAGE}");
    }
    if direct.as_deref().is_some_and(|url| {
        !url.get(..8)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("https://"))
    }) {
        bail!("--direct needs an https address, such as https://mini.example.com");
    }
    Ok(Some(Args {
        command: command.into(),
        id,
        scope,
        profile,
        direct,
        account,
        auto,
    }))
}

pub fn run(p: lexopt::Parser) -> Result<()> {
    let Some(Args {
        command,
        id,
        scope,
        profile,
        direct,
        account,
        auto,
    }) = parse(p)?
    else {
        return Ok(());
    };
    let command = command.as_str();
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
    if let Some(url) = &direct {
        // Direct mode replaces the whole saved config, so start from the current one and change only what was asked.
        let mut config = request(&runtime, "GET", "/api/v1/relay", None)?["config"].take();
        apply_direct(&mut config, url, account.as_deref(), auto)?;
        request(&runtime, "PUT", "/api/v1/relay", Some(&config))?;
    }
    let result = request(&runtime, method, &path, body.as_ref())?;
    // Pair intentionally includes the one-use invitation. Other output follows the management API contract.
    crate::print_json(&result);
    Ok(())
}

/// Sets direct mode on a config read from the host. `signInAccount` and `autoStart` are left as saved unless asked for.
pub(crate) fn apply_direct(config: &mut Value, url: &str, account: Option<&str>, auto: bool) -> Result<()> {
    let config = config
        .as_object_mut()
        .ok_or_else(|| anyhow!("the local Mini host returned an invalid relay response"))?;
    config.insert("mode".into(), json!("direct"));
    config.insert("publicUrl".into(), json!(url));
    if let Some(account) = account {
        config.insert("signInAccount".into(), json!(account));
    }
    if auto {
        config.insert("autoStart".into(), json!(true));
    }
    Ok(())
}

pub(crate) fn request(
    runtime: &mini_host::RuntimeInfo,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<Value> {
    let (status, text) = send(runtime, method, path, body)?;
    if !(200..300).contains(&status) {
        // The host explains a refused relay config itself (for example a bad public address). Other bodies stay unprinted.
        if status == 400 && method == "PUT" {
            if let Some(message) = host_error_message(&text) {
                bail!("relay request failed (HTTP 400): {message}");
            }
        }
        let hint = match status {
            401 | 403 => "check the selected profile and restart Mini if its credentials are stale",
            404 => "check the session ID and that the host supports this relay command",
            _ => "check relay status in Mini",
        };
        bail!("relay request failed (HTTP {status}); {hint}");
    }
    serde_json::from_str(&text)
        .map_err(|_| anyhow!("the local Mini host returned an invalid relay response"))
}

/// One authenticated request to the local host: the status and the raw body. Shared with `mini accounts`.
/// Transport errors never carry the underlying error text, which can contain credentials.
pub(crate) fn send(
    runtime: &mini_host::RuntimeInfo,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<(u16, String)> {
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
        "PUT" => agent
            .put(&url)
            .header("Authorization", &auth)
            .send_json(body),
        "POST" => agent
            .post(&url)
            .header("Authorization", &auth)
            .send_json(body),
        _ => unreachable!("host request method"),
    };
    let unreachable = || {
        anyhow!(
            "cannot reach the local Mini host; check that Mini is running for the selected profile"
        )
    };
    let mut response = response.map_err(|_| unreachable())?;
    let status = response.status().as_u16();
    let text = response
        .body_mut()
        .read_to_string()
        .map_err(|_| unreachable())?;
    Ok((status, text))
}

/// The host's own message from an error body shaped `{"error": {"code", "message"}}`, if it carries one.
fn host_error_message(body: &str) -> Option<String> {
    let value: Value = serde_json::from_str(body).ok()?;
    let message = value["error"]["message"].as_str()?.trim();
    (!message.is_empty()).then(|| message.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_400_body_with_a_message_gives_that_message() {
        let body =
            r#"{"error":{"code":"invalid_input","message":"The public address must be https."}}"#;
        assert_eq!(
            host_error_message(body).as_deref(),
            Some("The public address must be https.")
        );
    }

    #[test]
    fn a_400_body_without_a_message_gives_nothing() {
        for body in [
            r#"{"error":{"code":"invalid_input"}}"#,
            r#"{"error":{"code":"x","message":""}}"#,
            r#"{"error":{"message":7}}"#,
            r#"{"error":"plain text"}"#,
            r#"{"ok":false}"#,
            "[]",
        ] {
            assert_eq!(host_error_message(body), None, "{body}");
        }
    }

    #[test]
    fn a_body_that_is_not_json_gives_nothing() {
        assert_eq!(host_error_message("<html>Bad Request</html>"), None);
        assert_eq!(host_error_message(""), None);
    }

    fn args(list: &[&str]) -> Result<Option<Args>> {
        parse(lexopt::Parser::from_args(
            list.iter().map(|a| a.to_string()),
        ))
    }

    #[test]
    fn start_direct_parses_url_account_and_auto() {
        let a = args(&[
            "start",
            "--direct",
            "https://mini.example.com",
            "--account",
            "acct_1",
            "--auto",
        ])
        .unwrap()
        .unwrap();
        assert_eq!(a.command, "start");
        assert_eq!(a.direct.as_deref(), Some("https://mini.example.com"));
        assert_eq!(a.account.as_deref(), Some("acct_1"));
        assert!(a.auto);
        let a = args(&["start", "--direct", "https://mini.example.com"])
            .unwrap()
            .unwrap();
        assert_eq!((a.account, a.auto), (None, false));
    }

    #[test]
    fn start_direct_without_url_is_a_usage_error() {
        assert!(args(&["start", "--direct"]).is_err());
        assert!(args(&["start", "--direct", "http://mini.example.com"]).is_err());
        assert!(args(&["start", "--direct", ""]).is_err());
        assert!(args(&["start", "--direct", "--auto"]).is_err());
        // The host accepts any case in the scheme, so the CLI does too.
        let a = args(&["start", "--direct", "HTTPS://Mini.Example"])
            .unwrap()
            .unwrap();
        assert_eq!(a.direct.as_deref(), Some("HTTPS://Mini.Example"));
        assert!(args(&["start", "--account", "acct_1"]).is_err());
        assert!(args(&["start", "--auto"]).is_err());
        assert!(args(&["stop", "--direct", "https://mini.example.com"]).is_err());
    }

    #[test]
    fn plain_start_is_unchanged() {
        let a = args(&["start", "--profile", "/tmp/p"]).unwrap().unwrap();
        assert_eq!(
            (a.command.as_str(), a.direct, a.account, a.auto),
            ("start", None, None, false)
        );
    }

    #[test]
    fn direct_config_keeps_everything_it_was_not_asked_to_change() {
        let mut config = json!({"mode": "named", "publicHostname": "kept.example.com", "autoStart": false, "signInAccount": "acct_old", "tunnelProtocol": "http2"});
        apply_direct(&mut config, "https://mini.example.com", None, false).unwrap();
        assert_eq!(
            config,
            json!({"mode": "direct", "publicUrl": "https://mini.example.com", "publicHostname": "kept.example.com", "autoStart": false, "signInAccount": "acct_old", "tunnelProtocol": "http2"})
        );
        apply_direct(
            &mut config,
            "https://mini.example.com",
            Some("acct_1"),
            true,
        )
        .unwrap();
        assert_eq!(
            (&config["signInAccount"], &config["autoStart"]),
            (&json!("acct_1"), &json!(true))
        );
        assert!(apply_direct(&mut json!(null), "https://x", None, false).is_err());
    }
}
