//! Local provider registrations and on-demand model and quota discovery.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{process::Stdio, time::Duration};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

pub(crate) mod proc_guard;

/// The protocol a registered runtime speaks on its standard input and output.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Protocol {
    /// Agent Client Protocol. Every runtime speaks this unless it is one of the three below, and it is
    /// the only one that keeps its session, reports its tool calls and asks before acting.
    Acp,
    /// Claude Code's stream-json, when `claude` is registered with no arguments.
    Claude,
    /// Pi's RPC mode (`--mode rpc`).
    Pi,
    /// Codex's app server (`app-server`).
    Codex,
}

#[derive(Deserialize, Serialize)]
pub struct Registration {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub profile: Option<(String, String)>,
    #[serde(default, rename = "allowTurns")]
    pub allow_turns: bool,
}

impl Registration {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.name.trim().is_empty() || self.name.len() > 100 {
            return Err("Enter an account name of up to 100 bytes.");
        }
        if self.command.trim().is_empty()
            || self.command.len() > 4096
            || self.command.contains('\0')
        {
            return Err("Enter an executable name or absolute path.");
        }
        if self.args.len() > 32
            || self
                .args
                .iter()
                .any(|arg| arg.len() > 4096 || arg.contains('\0'))
        {
            return Err("Enter up to 32 valid command arguments.");
        }
        if let Some((key, path)) = &self.profile {
            if !matches!(
                key.as_str(),
                "CODEX_HOME"
                    | "CLAUDE_CONFIG_DIR"
                    | "PI_CODING_AGENT_DIR"
                    | "HERMES_HOME"
                    | "GEMINI_HOME"
                    | "OPENCODE_XDG"
            ) || !std::path::Path::new(path).is_absolute()
                || path.contains('\0')
            {
                return Err("Enter an absolute profile directory for this runtime.");
            }
        }
        Ok(())
    }

    pub async fn check(&self) -> Result<Status, &'static str> {
        self.validate()?;
        let mut status = tokio::time::timeout(Duration::from_secs(8), self.inspect())
            .await
            .map_err(|_| "The runtime did not finish the refresh within eight seconds.")??;
        if status.usage.is_none() {
            status.usage = crate::provider_quota::read(self).await;
        }
        Ok(status)
    }

    pub(crate) fn profile_environment(&self) -> Vec<(String, String)> {
        let Some((key, path)) = &self.profile else {
            return Vec::new();
        };
        match key.as_str() {
            "OPENCODE_XDG" => ["CONFIG", "DATA", "CACHE", "STATE"]
                .into_iter()
                .map(|area| {
                    (
                        format!("XDG_{area}_HOME"),
                        std::path::Path::new(path)
                            .join(area.to_ascii_lowercase())
                            .to_string_lossy()
                            .into_owned(),
                    )
                })
                .collect(),
            "GEMINI_HOME" => vec![
                (key.clone(), path.clone()),
                ("AGY_ACP_FORCE_FILE_STORAGE".into(), "1".into()),
            ],
            _ => vec![(key.clone(), path.clone())],
        }
    }

    pub(crate) fn executable_name(&self) -> Option<&str> {
        let name = std::path::Path::new(&self.command).file_name()?.to_str()?;
        Some(name.strip_suffix(".exe").unwrap_or(name))
    }

    /// Which protocol this runtime speaks, decided here and nowhere else, from how it is started.
    pub(crate) fn protocol(&self) -> Protocol {
        if self.executable_name() == Some("claude") && self.args.is_empty() {
            Protocol::Claude
        } else if self.args.windows(2).any(|args| args == ["--mode", "rpc"]) {
            Protocol::Pi
        } else if self.args.first().is_some_and(|arg| arg == "app-server") {
            Protocol::Codex
        } else {
            Protocol::Acp
        }
    }

    pub(crate) fn configured_command(&self) -> Command {
        let mut command = Command::new(resolve_executable(&self.command));
        if self.profile.is_some() {
            // Preserve process plumbing without inheriting another account's API keys or runtime overrides.
            command.env_clear();
            for key in [
                "PATH",
                "HOME",
                "USERPROFILE",
                "USER",
                "LOGNAME",
                "SHELL",
                "LANG",
                "LC_ALL",
                "TERM",
                "TMPDIR",
                "TMP",
                "TEMP",
                "SystemRoot",
                "APPDATA",
                "LOCALAPPDATA",
                "SSL_CERT_FILE",
                "SSL_CERT_DIR",
                "HTTPS_PROXY",
                "HTTP_PROXY",
                "NO_PROXY",
            ] {
                if let Some(value) = std::env::var_os(key) {
                    command.env(key, value);
                }
            }
            command.envs(self.profile_environment());
        } else {
            // Mini started from inside another agent's session carries that session's markers.
            // An agent that inherits them takes itself for a child of that session.
            for key in SESSION_MARKERS {
                command.env_remove(key);
            }
        }
        if let Ok(path) = std::env::join_paths(search_path()) {
            command.env("PATH", path);
        }
        command
    }

    pub(crate) fn command(&self) -> Command {
        let mut command = self.configured_command();
        command
            .args(&self.args)
            .args(self.profile_args())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        command
    }

    pub(crate) fn profile_args(&self) -> Vec<String> {
        if let Some((key, dir)) = &self.profile {
            if key == "GEMINI_HOME" && matches!(self.executable_name(), Some("agy" | "antigravity"))
            {
                return vec![
                    "--app-data-dir".into(),
                    dir.clone(),
                    "--gemini-dir".into(),
                    std::path::Path::new(dir)
                        .join(".gemini")
                        .to_string_lossy()
                        .into_owned(),
                ];
            }
        }
        Vec::new()
    }

    async fn inspect(&self) -> Result<Status, &'static str> {
        let protocol = self.protocol();
        let mut command = self.command();
        command.current_dir(std::env::temp_dir());
        match protocol {
            Protocol::Claude => crate::claude_runtime::configure(&mut command),
            Protocol::Pi => crate::pi_runtime::configure(&mut command),
            Protocol::Codex | Protocol::Acp => {}
        }
        proc_guard::lead_group(&mut command);
        let mut child = command.spawn().map_err(|_| {
            "Could not start the ACP executable. Check that it is installed and on the host's PATH."
        })?;
        // Ends the runtime's whole process tree when the probe returns or is cancelled.
        let _group = proc_guard::track(child.id());
        let mut input = child.stdin.take().ok_or("Could not open ACP input.")?;
        let stdout = child.stdout.take().ok_or("Could not open ACP output.")?;
        let mut output = BufReader::new(stdout).take(4 * 1024 * 1024);
        if protocol == Protocol::Claude {
            return crate::claude_runtime::inspect(&mut input, &mut output).await;
        }
        if protocol == Protocol::Pi {
            input
                .write_all(b"{\"id\":1,\"type\":\"get_available_models\"}\n")
                .await
                .map_err(|_| "Pi stopped accepting input.")?;
            loop {
                let mut line = String::new();
                if output
                    .read_line(&mut line)
                    .await
                    .map_err(|_| "Could not read Pi output.")?
                    == 0
                {
                    return Err("Pi closed without a model catalog.");
                }
                let message: Value =
                    serde_json::from_str(&line).map_err(|_| "Pi sent invalid JSON.")?;
                if message["type"] != "response" || message["command"] != "get_available_models" {
                    continue;
                }
                if message["success"] != true {
                    return Err("Pi could not load models for this account.");
                }
                let inventory = message["data"]["models"]
                    .as_array()
                    .ok_or("Pi returned an invalid catalog.")?;
                let models = inventory
                    .iter()
                    .filter_map(|model| {
                        Some(format!(
                            "{}/{}",
                            model["provider"].as_str()?,
                            model["id"].as_str()?
                        ))
                    })
                    .collect();
                return Ok(Status {
                    auth_methods_offered: false,
                    models,
                    usage: None,
                });
            }
        }
        let cwd = std::env::temp_dir();
        if protocol == Protocol::Codex {
            rpc(
                &mut input,
                &mut output,
                1,
                "initialize",
                json!({
                    "clientInfo": {"name":"mini","version":env!("CARGO_PKG_VERSION")}
                }),
            )
            .await?;
            input
                .write_all(b"{\"method\":\"initialized\"}\n")
                .await
                .map_err(|_| "The runtime stopped accepting input.")?;
            let mut models = Vec::new();
            let mut cursor = Value::Null;
            loop {
                let page = rpc(
                    &mut input,
                    &mut output,
                    2,
                    "model/list",
                    json!({"cursor":cursor}),
                )
                .await?;
                append_models(&mut models, &page["data"], "id");
                cursor = page["nextCursor"].clone();
                if cursor.is_null() {
                    break;
                }
            }
            let limits = tokio::time::timeout(
                Duration::from_secs(3),
                rpc(
                    &mut input,
                    &mut output,
                    3,
                    "account/rateLimits/read",
                    Value::Null,
                ),
            )
            .await
            .ok()
            .and_then(Result::ok);
            let usage = limits.map(|limits| crate::provider_quota::codex(&limits));
            return Ok(Status {
                auth_methods_offered: false,
                models,
                usage,
            });
        }

        let initialized = rpc(
            &mut input,
            &mut output,
            1,
            "initialize",
            json!({
                "protocolVersion": 1, "clientCapabilities": {}
            }),
        )
        .await?;
        if initialized["protocolVersion"] != 1 {
            return Err("The ACP agent did not negotiate protocol version 1.");
        }
        let auth_methods_offered = initialized["authMethods"]
            .as_array()
            .is_some_and(|methods| !methods.is_empty());
        let session = rpc(
            &mut input,
            &mut output,
            2,
            "session/new",
            json!({
                "cwd": cwd, "mcpServers": []
            }),
        )
        .await?;
        let mut models = Vec::new();
        append_models(
            &mut models,
            &session["models"]["availableModels"],
            "modelId",
        );
        if let Some(options) = session["configOptions"].as_array() {
            for option in options
                .iter()
                .filter(|option| option["category"] == "model")
            {
                append_models(&mut models, &option["options"], "value");
                if let Some(groups) = option["options"].as_array() {
                    for group in groups {
                        append_models(&mut models, &group["options"], "value");
                    }
                }
            }
        }
        models.sort_unstable();
        models.dedup();
        if models.is_empty() && session["sessionId"].is_string() {
            models.push("default".into());
        }
        Ok(Status {
            auth_methods_offered,
            models,
            usage: None,
        })
    }
}

fn append_models(models: &mut Vec<String>, values: &Value, key: &str) {
    if let Some(values) = values.as_array() {
        models.extend(
            values
                .iter()
                .filter_map(|value| value[key].as_str())
                .map(str::to_owned),
        );
    }
}

pub(crate) async fn rpc(
    input: &mut tokio::process::ChildStdin,
    output: &mut (impl AsyncBufRead + Unpin),
    id: u64,
    method: &str,
    params: Value,
) -> Result<Value, &'static str> {
    let request = json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
    input
        .write_all(format!("{request}\n").as_bytes())
        .await
        .map_err(|_| "The runtime stopped accepting input.")?;
    loop {
        let mut line = String::new();
        if output
            .read_line(&mut line)
            .await
            .map_err(|_| "Could not read runtime output.")?
            == 0
        {
            return Err("The runtime closed without a response.");
        }
        let message: Value =
            serde_json::from_str(&line).map_err(|_| "The runtime sent invalid JSON.")?;
        if message["id"] != id || message.get("method").is_some() {
            continue;
        }
        if message["error"]["code"] == -32000 && method == "session/new" {
            return Err("The agent could not open a session. Check its sign-in and configuration.");
        }
        return message.get("result").cloned().ok_or(
            "The runtime rejected the request. Check its setup and protocol compatibility.",
        );
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub(crate) auth_methods_offered: bool,
    pub(crate) models: Vec<String>,
    pub(crate) usage: Option<Vec<Window>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Window {
    pub(crate) label: Option<String>,
    pub(crate) used_percent: f64,
    pub(crate) duration_minutes: Option<u64>,
    pub(crate) resets_at: Option<u64>,
}

/// Variables a running agent session sets for its own children. They say nothing about the
/// person's account, so an agent Mini starts is better off without them.
const SESSION_MARKERS: [&str; 5] = [
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SSE_PORT",
    "ELECTRON_RUN_AS_NODE",
];

pub(crate) fn resolve_executable(command: &str) -> std::path::PathBuf {
    find_executable(command).unwrap_or_else(|| command.into())
}

/// Where a bare program name is found on [`search_path`]; `None` when it is not there (or is a path, not a name).
pub(crate) fn find_executable(command: &str) -> Option<std::path::PathBuf> {
    if std::path::Path::new(command).components().count() != 1 {
        return None;
    }
    // Windows starts `npx` as `npx.cmd` and `python3` as `python3.exe`.
    let names: &[&str] = if cfg!(windows) { &["", ".exe", ".cmd", ".bat"] } else { &[""] };
    search_path().into_iter().flat_map(|dir| names.iter().map(move |ext| dir.join(format!("{command}{ext}")))).find(|path| is_runnable(path))
}

#[cfg(unix)]
fn is_runnable(path: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_runnable(path: &std::path::Path) -> bool {
    path.is_file()
}

/// Where an agent and the programs it starts are looked for: the process PATH, the login shell's
/// additions to it, then the places agent CLIs are commonly installed. An app opened from the
/// desktop has a PATH without the person's shell setup, so the process PATH alone finds neither
/// the agent nor the `node` its script asks for.
fn search_path() -> Vec<std::path::PathBuf> {
    use std::path::PathBuf;
    let mut dirs = crate::shell_env::effective_path();
    if let Some(home) = std::env::home_dir() {
        dirs.extend([
            home.join(".local/bin"),
            home.join(".opencode/bin"),
            home.join(".cargo/bin"),
        ]);
    }
    #[cfg(unix)]
    dirs.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|dir| dir.is_absolute() && seen.insert(dir.clone()));
    dirs
}

/// A point in time as epoch seconds. Providers send it as a whole or fractional number, as that
/// number in a string, or as an RFC 3339 string, and some count in milliseconds.
pub(crate) fn parse_timestamp(raw: &Value) -> Option<u64> {
    /// Epoch seconds only reach this value in the year 5138, so anything this large is milliseconds.
    const MILLISECONDS_FROM: u64 = 100_000_000_000;
    let seconds = |value: u64| {
        if value >= MILLISECONDS_FROM {
            value / 1000
        } else {
            value
        }
    };
    // The cast truncates the fraction; the guard keeps out what it would otherwise turn into 0.
    let whole = |value: f64| (value.is_finite() && value >= 0.).then(|| seconds(value as u64));
    match raw {
        Value::Number(number) => number
            .as_u64()
            .map(seconds)
            .or_else(|| whole(number.as_f64()?)),
        Value::String(text) => {
            let text = text.trim();
            if let Ok(number) = text.parse::<u64>() {
                return Some(seconds(number));
            }
            if let Ok(number) = text.parse::<f64>() {
                return whole(number);
            }
            let time =
                time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339)
                    .ok()?;
            time.unix_timestamp().try_into().ok()
        }
        _ => None,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_program_is_found_by_its_bare_name_only_when_it_is_installed_and_runnable() {
        assert!(find_executable("sh").is_some());
        assert!(find_executable("mini-no-such-program-4f1c").is_none());
        assert!(find_executable("/bin/sh").is_none(), "a path is not a program name");
        assert_eq!(resolve_executable("/bin/sh"), std::path::PathBuf::from("/bin/sh"));
        assert_eq!(resolve_executable("mini-no-such-program-4f1c"), std::path::PathBuf::from("mini-no-such-program-4f1c"));
    }

    #[test]
    fn an_agent_is_started_with_the_search_path_and_without_session_markers() {
        let registration: Registration =
            serde_json::from_value(json!({"name":"Claude Code","command":"claude","args":[]})).unwrap();
        let command = registration.configured_command();
        let set: std::collections::HashMap<_, _> = command.as_std().get_envs().collect();
        let path = set[std::ffi::OsStr::new("PATH")].expect("the agent is given a PATH");
        assert_eq!(
            std::env::split_paths(path).collect::<Vec<_>>(),
            search_path()
        );
        for key in SESSION_MARKERS {
            assert_eq!(set[std::ffi::OsStr::new(key)], None, "{key} is passed on");
        }
    }

    #[test]
    fn claude_code_and_its_acp_adapter_sign_in_the_same_way() {
        let login = |command, args: &[String]| {
            crate::provider_login::for_registration(command, args, None)
                .map(|login| (login.command.to_owned(), login.args))
        };
        let expected = Some(("claude".to_owned(), &["auth", "login"][..]));
        assert_eq!(login("claude", &[]), expected);
        assert_eq!(login("claude-agent-acp", &[]), expected);
        assert_eq!(login("claude", &["--print".to_owned()]), None);
    }

    #[test]
    fn the_protocol_is_decided_by_how_the_runtime_is_started() {
        let started = |command: &str, args: &[&str]| {
            Registration {
                name: "Example account".into(),
                profile: None,
                allow_turns: false,
                command: command.into(),
                args: args.iter().map(|arg| arg.to_string()).collect(),
            }
            .protocol()
        };
        assert_eq!(started("claude", &[]), Protocol::Claude);
        assert_eq!(started("/usr/local/bin/claude", &[]), Protocol::Claude);
        assert_eq!(started("pi", &["--mode", "rpc"]), Protocol::Pi);
        assert_eq!(started("codex", &["app-server"]), Protocol::Codex);
        // Anything else is an ACP agent, and so is Claude Code started through an ACP adapter.
        assert_eq!(started("claude", &["--acp"]), Protocol::Acp);
        assert_eq!(started("gemini", &["--experimental-acp"]), Protocol::Acp);
        assert_eq!(started("my-harness", &[]), Protocol::Acp);
        // The words have to be where the runtime reads them, not merely present.
        assert_eq!(started("pi", &["rpc", "--mode"]), Protocol::Acp);
        assert_eq!(
            started("codex", &["--verbose", "app-server"]),
            Protocol::Acp
        );
    }

    #[tokio::test]
    async fn negotiates_acp_and_reports_offered_authentication() {
        let registration = Registration {
            name: "Example account".into(),
            profile: None,
            allow_turns: false,
            command: "/bin/sh".into(),
            args: vec!["-c".into(), r#"IFS= read -r request
case "$request" in
  *'"method":"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"authMethods":[{"id":"setup","name":"Setup"}]}}' ;;
esac
IFS= read -r request
printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"test","models":{"availableModels":[{"modelId":"test-model"}]}}}' "#.into()],
        };
        let status = registration.check().await.unwrap();
        assert!(status.auth_methods_offered);
        assert_eq!(status.models, ["test-model"]);

        let missing = Registration {
            command: "/nonexistent/mini-acp-test".into(),
            ..registration
        };
        assert!(missing
            .check()
            .await
            .err()
            .unwrap()
            .contains("Could not start"));
    }
}
