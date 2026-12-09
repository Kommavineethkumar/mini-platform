//! Terminal sign-in descriptors for known local agent registrations.

use serde::Serialize;
use std::path::Path;

#[derive(Debug, Serialize)]
pub(crate) struct LoginDescriptor<'a> {
    pub(crate) command: &'a str,
    pub(crate) args: &'static [&'static str],
    pub(crate) instruction: Option<&'static str>,
}

/// Resolve the sign-in command for a validated registration with a known invocation.
/// Run it in an interactive terminal on the host as the same OS user as the agent.
pub(crate) fn for_registration<'a>(
    command: &'a str,
    args: &[String],
    profile: Option<(&'a str, &'a str)>,
) -> Option<LoginDescriptor<'a>> {
    let executable = Path::new(command).file_name()?.to_str()?;
    let (login_command, login_args, profile_key, instruction): (_, &[_], _, _) = match executable
        .strip_suffix(".exe")
        .unwrap_or(executable)
    {
        "claude-agent-acp" if args.is_empty() => (
            "claude",
            &["auth", "login"],
            Some("CLAUDE_CONFIG_DIR"),
            None,
        ),
        // Claude Code itself, which Mini drives over its stream-JSON transport.
        "claude" if args.is_empty() => (
            command,
            &["auth", "login"],
            Some("CLAUDE_CONFIG_DIR"),
            None,
        ),
        "agy" | "antigravity" if args == ["acp"] => {
            (command, &["acp", "--login"], Some("GEMINI_HOME"), None)
        }
        "opencode" if args == ["acp"] => (command, &["auth", "login"], Some("OPENCODE_XDG"), None),
        "pi" if args == ["--mode", "rpc", "--no-session", "--no-extensions"] => (
            command,
            &["--no-session", "--no-extensions"],
            Some("PI_CODING_AGENT_DIR"),
            Some("Enter /login, choose a model provider, and follow Pi's prompts."),
        ),
        "hermes" if args == ["acp"] => (command, &["model"], Some("HERMES_HOME"), None),
        "codex" if args == ["app-server"] => (command, &["login"], Some("CODEX_HOME"), None),
        _ => return None,
    };

    if let Some((key, path)) = profile {
        if Some(key) != profile_key || !Path::new(path).is_absolute() || path.contains('\0') {
            return None;
        }
    }

    Some(LoginDescriptor {
        command: login_command,
        args: login_args,
        instruction,
    })
}
