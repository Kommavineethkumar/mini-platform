//! Which command lines start a CLI coding agent (Claude Code, Codex, ...) inside a terminal session.
//!
//! Pure: [`detect`] reads one command line (and the alias its first word stands for, when the shell reported one)
//! and names the agent. Everything it knows is in [`AGENTS`]. Not to be confused with `mini-host`'s `agent_detect`,
//! which finds the CLIs installed on PATH; the ids are the same where both know an agent.
use serde_json::Value;

/// The id of a known agent (`claude`, `codex`, ...).
pub type AgentId = &'static str;

/// The id of an agent a person's own pattern matched without naming its kind.
pub const UNKNOWN_ID: &str = "unknown";
const UNKNOWN_LABEL: &str = "Agent";

/// One agent the terminal recognises.
pub struct KnownAgent {
    pub id: AgentId,
    pub label: &'static str,
    /// Program names (basenames) that start it.
    pub commands: &'static [&'static str],
    /// Package names a runner (`npx`, `bunx`, `pnpm dlx`, `uvx`) starts it by, where they differ from `commands`.
    pub packages: &'static [&'static str],
    /// First words after the program that are not a chat (they print or configure something and exit).
    pub rejects: &'static [&'static str],
}

/// Flags that make any agent print and exit.
const ANY_REJECTS: &[&str] = &["--version", "-v", "--help", "-h"];

const fn agent(id: AgentId, label: &'static str, commands: &'static [&'static str], packages: &'static [&'static str], rejects: &'static [&'static str]) -> KnownAgent {
    KnownAgent { id, label, commands, packages, rejects }
}

pub const AGENTS: &[KnownAgent] = &[
    agent("claude", "Claude Code", &["claude"], &["claude-code"], &["auth", "mcp", "config", "update", "doctor", "install"]),
    agent("codex", "Codex", &["codex"], &[], &["login", "logout", "mcp", "completion"]),
    agent("gemini", "Gemini CLI", &["gemini"], &["gemini-cli"], &["mcp", "extensions"]),
    agent("opencode", "OpenCode", &["opencode"], &["opencode-ai"], &["auth", "upgrade", "models"]),
    agent("amp", "Amp", &["amp"], &[], &[]),
    agent("copilot", "GitHub Copilot", &["copilot"], &[], &[]),
    agent("cursor", "Cursor Agent", &["cursor-agent"], &[], &[]),
    agent("aider", "Aider", &["aider"], &["aider-chat"], &[]),
    agent("goose", "Goose", &["goose"], &[], &[]),
    agent("droid", "Droid", &["droid"], &[], &[]),
    agent("pi", "Pi", &["pi"], &["pi-coding-agent"], &[]),
    agent("auggie", "Auggie", &["auggie"], &[], &[]),
    agent("kiro", "Kiro", &["kiro-cli", "kiro"], &[], &[]),
    agent("grok", "Grok", &["grok"], &[], &[]),
];

pub fn known(id: &str) -> Option<&'static KnownAgent> {
    AGENTS.iter().find(|a| a.id == id)
}

/// An agent as a session shows it: a table entry, or what a person's pattern named.
#[derive(Clone, Debug, PartialEq)]
pub struct AgentKind {
    pub id: String,
    pub label: String,
}

impl AgentKind {
    pub fn unknown() -> Self {
        Self { id: UNKNOWN_ID.into(), label: UNKNOWN_LABEL.into() }
    }

    /// The table entry called `name`, else an agent of the person's own naming (`None` or blank: kind unknown).
    pub fn named(name: Option<&str>) -> Self {
        let name = name.map(str::trim).unwrap_or("");
        if let Some(a) = known(name) {
            return Self { id: a.id.into(), label: a.label.into() };
        }
        let label: String = name.chars().filter(|c| !c.is_control()).take(ID_MAX).collect();
        let id: String = label.to_ascii_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect();
        if id.is_empty() || id == UNKNOWN_ID {
            return Self::unknown();
        }
        Self { id, label }
    }
}

const ID_MAX: usize = 40;

/// The agent `command_line` starts, if any. `alias` is what the line's first word expands to when it is a shell
/// alias (`cc` for `claude --resume`); it takes the first word's place.
///
/// Leading `NAME=value` assignments and the wrappers `env`, `command`, `exec` and `sudo` are skipped; after a
/// package runner (`npx`, `bunx`, `pnpm dlx`, `uvx`) the package's last path segment names the program. A line whose
/// first argument only prints or configures (see [`KnownAgent::rejects`]) is not a session.
pub fn detect(command_line: &str, alias: Option<&str>) -> Option<AgentId> {
    let mut words: Vec<&str> = command_line.split_whitespace().collect();
    if let Some(alias) = alias.map(str::trim).filter(|a| !a.is_empty()) {
        if words.is_empty() {
            return None;
        }
        words.splice(0..1, alias.split_whitespace());
    }
    let (agent, rest) = program(&words)?;
    (!rejected(agent, rest)).then_some(agent.id)
}

/// The agent the line runs and the words after its program name.
fn program<'a, 'w>(words: &'a [&'w str]) -> Option<(&'static KnownAgent, &'a [&'w str])> {
    let mut i = 0;
    while i < words.len() {
        let word = unquote(words[i]);
        if is_assignment(word) {
            i += 1;
            continue;
        }
        let name = basename(word);
        match name {
            "env" | "command" | "exec" => i = skip_flags(words, i + 1, &["-u", "-C", "-S", "-a"]),
            "sudo" => i = skip_flags(words, i + 1, &["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-r", "-t"]),
            "npx" | "bunx" | "uvx" => return package(words, i + 1),
            "pnpm" if words.get(i + 1).map(|w| unquote(w)) == Some("dlx") => return package(words, i + 2),
            _ => return by(|a| a.commands.contains(&name)).map(|a| (a, &words[i + 1..])),
        }
    }
    None
}

/// The first word at or after `from` that is not an option (`takes_value` options also swallow the next word).
fn skip_flags(words: &[&str], from: usize, takes_value: &[&str]) -> usize {
    let mut i = from;
    while i < words.len() && words[i].starts_with('-') && words[i] != "--" {
        i += if takes_value.contains(&words[i]) { 2 } else { 1 };
    }
    if words.get(i) == Some(&"--") {
        i += 1;
    }
    i
}

/// After a package runner: `@anthropic-ai/claude-code@latest` names the program `claude-code`.
fn package<'a, 'w>(words: &'a [&'w str], from: usize) -> Option<(&'static KnownAgent, &'a [&'w str])> {
    let i = skip_flags(words, from, &["-p", "--package", "--from", "--with", "-c", "--call"]);
    let spec = unquote(words.get(i)?);
    let last = spec.rsplit('/').next().unwrap_or(spec);
    let name = match last.split_once('@') {
        Some((n, _)) if !n.is_empty() => n,
        _ => last,
    };
    by(|a| a.commands.contains(&name) || a.packages.contains(&name)).map(|a| (a, &words[i + 1..]))
}

fn by(f: impl Fn(&KnownAgent) -> bool) -> Option<&'static KnownAgent> {
    AGENTS.iter().find(|a| f(a))
}

/// True when the words after the program make it print or configure and exit: one of [`ANY_REJECTS`] among the
/// leading options, or the agent's own non-chat subcommand as the first plain word.
fn rejected(agent: &KnownAgent, rest: &[&str]) -> bool {
    for word in rest {
        let word = unquote(word);
        if !word.starts_with('-') {
            return agent.rejects.contains(&word);
        }
        if ANY_REJECTS.contains(&word) {
            return true;
        }
    }
    false
}

fn is_assignment(word: &str) -> bool {
    match word.split_once('=') {
        Some((name, _)) => {
            !name.is_empty()
                && !name.starts_with(|c: char| c.is_ascii_digit())
                && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        }
        None => false,
    }
}

fn basename(word: &str) -> &str {
    word.rsplit('/').next().unwrap_or(word)
}

fn unquote(word: &str) -> &str {
    for q in ['"', '\''] {
        if word.len() >= 2 && word.starts_with(q) && word.ends_with(q) {
            return &word[1..word.len() - 1];
        }
    }
    word
}

// ------------------------------------------------------------------ the person's own patterns

/// Most patterns one session keeps, and the longest one it accepts.
pub const MAX_PATTERNS: usize = 32;
pub const MAX_PATTERN_LEN: usize = 200;

/// A command-line pattern the person marked as an agent. Matched against the whole (trimmed) command line: with
/// `*`, `?` or `[..]` it is a glob over the full line, otherwise the line must begin with it.
#[derive(Clone, Debug)]
pub struct UserPattern {
    text: String,
    glob: Option<glob::Pattern>,
    kind: AgentKind,
}

impl UserPattern {
    /// `None` when the pattern is blank, too long or not a valid glob.
    pub fn new(pattern: &str, agent: Option<&str>) -> Option<Self> {
        let text = pattern.trim();
        if text.is_empty() || text.len() > MAX_PATTERN_LEN || text.chars().any(char::is_control) {
            return None;
        }
        let glob = if text.contains(['*', '?', '[']) { Some(glob::Pattern::new(text).ok()?) } else { None };
        Some(Self { text: text.to_string(), glob, kind: AgentKind::named(agent) })
    }

    fn matches(&self, line: &str) -> bool {
        match &self.glob {
            Some(g) => g.matches(line),
            None => line.starts_with(&self.text),
        }
    }
}

/// Read `agentPatterns: [{ pattern, agent }]`. Entries that are malformed or invalid are left out, as is everything
/// past [`MAX_PATTERNS`]; `None` when the argument is absent (keep what the session has).
pub fn parse_patterns(args: &Value) -> Option<Vec<UserPattern>> {
    let list = match args.get("agentPatterns") {
        None => return None,
        Some(Value::Array(list)) => list.as_slice(),
        Some(_) => &[],
    };
    Some(
        list.iter()
            .filter_map(|p| UserPattern::new(p.get("pattern")?.as_str()?, p.get("agent").and_then(Value::as_str)))
            .take(MAX_PATTERNS)
            .collect(),
    )
}

/// [`detect`], after the person's own patterns (which win, so they can rename or add an agent).
pub fn detect_with(patterns: &[UserPattern], command_line: &str, alias: Option<&str>) -> Option<AgentKind> {
    let line = command_line.trim();
    if line.is_empty() {
        return None;
    }
    if let Some(p) = patterns.iter().find(|p| p.matches(line)) {
        return Some(p.kind.clone());
    }
    detect(line, alias).map(|id| AgentKind::named(Some(id)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_table_command_is_detected() {
        for a in AGENTS {
            for c in a.commands {
                assert_eq!(detect(c, None), Some(a.id), "{c}");
                assert_eq!(detect(&format!("  /opt/homebrew/bin/{c} --resume  "), None), Some(a.id), "{c} by path");
            }
        }
        assert_eq!(detect("cursor-agent", None), Some("cursor"));
        assert_eq!(detect("kiro-cli chat", None), Some("kiro"));
        for no in ["", "   ", "ls -la", "claudex", "vim claude", "echo claude", "git commit -m codex"] {
            assert_eq!(detect(no, None), None, "{no}");
        }
    }

    #[test]
    fn assignments_and_wrappers_are_skipped() {
        for line in [
            "FOO=1 claude",
            "FOO=1 BAR=two claude -c",
            "env claude",
            "env -i FOO=1 claude",
            "env -u HOME claude",
            "command claude",
            "exec claude",
            "exec -a name claude",
            "sudo claude",
            "sudo -u me -- claude",
            "sudo -E env FOO=1 command claude --continue",
            "\"claude\"",
        ] {
            assert_eq!(detect(line, None), Some("claude"), "{line}");
        }
        // An assignment needs a variable name; a wrapper with nothing after it starts nothing.
        assert_eq!(detect("1FOO=1 claude", None), None);
        assert_eq!(detect("FOO=1", None), None);
        assert_eq!(detect("sudo", None), None);
        assert_eq!(detect("env FOO=1", None), None);
    }

    #[test]
    fn package_runners_name_the_package() {
        for (line, id) in [
            ("npx claude", "claude"),
            ("npx @anthropic-ai/claude-code", "claude"),
            ("npx -y @anthropic-ai/claude-code@latest --resume", "claude"),
            ("bunx @openai/codex", "codex"),
            ("pnpm dlx @google/gemini-cli", "gemini"),
            ("npx opencode-ai@1.2.3", "opencode"),
            ("uvx aider-chat", "aider"),
            ("uvx --from aider-chat aider", "aider"),
            ("sudo npx codex", "codex"),
        ] {
            assert_eq!(detect(line, None), Some(id), "{line}");
        }
        for line in ["npx", "npx -y", "npx create-react-app claude", "pnpm claude", "pnpm install", "npx @anthropic-ai/sdk"] {
            assert_eq!(detect(line, None), None, "{line}");
        }
    }

    #[test]
    fn an_alias_takes_the_first_words_place() {
        assert_eq!(detect("cc", Some("claude")), Some("claude"));
        assert_eq!(detect("cc --resume", Some("claude --dangerously-skip-permissions")), Some("claude"));
        assert_eq!(detect("cc", Some("env FOO=1 /usr/local/bin/codex")), Some("codex"));
        assert_eq!(detect("cx", Some("npx @openai/codex")), Some("codex"));
        // The alias decides, not the word that was typed.
        assert_eq!(detect("claude", Some("ls")), None);
        assert_eq!(detect("cc", Some("  ")), None);
        assert_eq!(detect("cc", None), None);
        assert_eq!(detect("", Some("claude")), None);
        // Rejects still apply to what follows the alias.
        assert_eq!(detect("cc --version", Some("claude")), None);
        assert_eq!(detect("cm", Some("claude mcp")), None);
    }

    #[test]
    fn commands_that_are_not_a_chat_are_rejected() {
        for a in AGENTS {
            for flag in ANY_REJECTS {
                assert_eq!(detect(&format!("{} {flag}", a.commands[0]), None), None, "{} {flag}", a.id);
            }
            for sub in a.rejects {
                assert_eq!(detect(&format!("{} {sub}", a.commands[0]), None), None, "{} {sub}", a.id);
                assert_eq!(detect(&format!("{} --verbose {sub} list", a.commands[0]), None), None, "{} {sub}", a.id);
            }
        }
        for line in ["claude auth", "claude mcp add x", "claude config", "claude update", "claude doctor", "claude install", "codex login", "codex logout", "codex mcp", "codex completion zsh", "gemini mcp", "gemini extensions list", "opencode auth login", "opencode upgrade", "opencode models", "npx @anthropic-ai/claude-code --version"] {
            assert_eq!(detect(line, None), None, "{line}");
        }
        // One agent's subcommand is another's prompt, and a flag after the prompt begins belongs to the prompt.
        assert_eq!(detect("codex auth", None), Some("codex"));
        assert_eq!(detect("claude login", None), Some("claude"));
        assert_eq!(detect("claude -p explain -h please", None), Some("claude"));
        assert_eq!(detect("claude --model opus", None), Some("claude"));
    }

    #[test]
    fn the_persons_patterns_win_and_bad_ones_are_ignored() {
        let args = json!({ "agentPatterns": [
            { "pattern": "my-agent", "agent": null },
            { "pattern": "*run-claude.sh*", "agent": "claude" },
            { "pattern": "python -m swe*", "agent": "SWE Agent" },
            { "pattern": "claude", "agent": "codex" },
            { "pattern": "[", "agent": "claude" },
            { "pattern": "   " },
            { "pattern": 7 },
            { "agent": "claude" },
            "nonsense",
        ] });
        let pats = parse_patterns(&args).unwrap();
        assert_eq!(pats.len(), 4, "invalid entries are dropped");
        let kind = |line: &str| detect_with(&pats, line, None).map(|k| (k.id, k.label));
        assert_eq!(kind("my-agent --fast"), Some(("unknown".into(), "Agent".into())));
        assert_eq!(kind("  ./bin/run-claude.sh now"), Some(("claude".into(), "Claude Code".into())));
        assert_eq!(kind("python -m swe_agent run"), Some(("sweagent".into(), "SWE Agent".into())));
        assert_eq!(kind("claude"), Some(("codex".into(), "Codex".into())), "a pattern overrides the table");
        assert_eq!(kind("gemini"), Some(("gemini".into(), "Gemini CLI".into())), "the table still applies");
        assert_eq!(kind("run my-agent"), None, "no wildcard: the line must begin with the pattern");
        assert_eq!(kind("ls"), None);
        assert_eq!(kind(""), None);
        assert_eq!(detect_with(&pats, "cc", Some("gemini")).map(|k| k.id), Some("gemini".into()));

        assert!(parse_patterns(&json!({})).is_none(), "absent: keep what the session has");
        assert_eq!(parse_patterns(&json!({ "agentPatterns": "x" })).unwrap().len(), 0);
        assert_eq!(parse_patterns(&json!({ "agentPatterns": null })).unwrap().len(), 0);
        let many: Vec<_> = (0..MAX_PATTERNS + 9).map(|i| json!({ "pattern": format!("a{i}") })).collect();
        assert_eq!(parse_patterns(&json!({ "agentPatterns": many })).unwrap().len(), MAX_PATTERNS);
        assert!(UserPattern::new(&"x".repeat(MAX_PATTERN_LEN + 1), None).is_none());
        assert!(UserPattern::new(&"x".repeat(MAX_PATTERN_LEN), None).is_some());
    }
}
