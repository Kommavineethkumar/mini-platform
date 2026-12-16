//! `mini completions bash|zsh|fish`: print a completion script for the shell.
//!
//! The command line is parsed by hand (lexopt), so nothing can derive the scripts. They are generated from [`VERBS`], and a
//! test reads the help text (`USAGE` in main.rs) and fails when a verb there is missing here, or the other way round.
use anyhow::{bail, Result};
use lexopt::prelude::*;
use std::fmt::Write as _;

/// A command (`mini app`) and the words that may follow it (`mini app check`).
pub struct Verb {
    pub name: &'static str,
    pub subs: &'static [&'static str],
}

const fn verb(name: &'static str, subs: &'static [&'static str]) -> Verb {
    Verb { name, subs }
}

/// Every command the help text lists, in its order.
pub const VERBS: &[Verb] = &[
    verb("doctor", &[]),
    verb("relay", &["status", "start", "stop", "test", "sessions", "pair", "revoke"]),
    verb("accounts", &["list", "disconnect"]),
    verb("update", &[]),
    verb("open", &[]),
    verb("tabs", &[]),
    verb("snapshot", &[]),
    verb("click", &[]),
    verb("text", &[]),
    verb("ask", &[]),
    verb("runs", &["get", "stop", "pause", "resume", "steer"]),
    verb("usage", &[]),
    verb("chats", &[]),
    verb("activity", &[]),
    verb("requests", &["wait"]),
    verb("approve", &[]),
    verb("deny", &[]),
    verb("skills", &["list", "get", "stub"]),
    verb("repl", &[]),
    verb("serve", &[]),
    verb("call", &[]),
    verb("export", &[]),
    verb("backup", &[]),
    verb("restore", &[]),
    verb("app", &["install", "new", "check", "test", "schema", "pack", "sign", "publish", "dev"]),
    verb("skill", &["install"]),
    verb("portal", &["recover-account", "setup-code", "import-bundle", "federation-key"]),
    verb("mcp", &[]),
    verb("logs", &[]),
    verb("completions", SHELLS),
];

pub const SHELLS: &[&str] = &["bash", "zsh", "fish"];

/// What may stand where a command would: the options of `mini` itself.
const OPTIONS: &[&str] = &["--profile", "--dev", "--version", "--help", "--licenses"];

fn first_words() -> String {
    VERBS.iter().map(|v| v.name).chain(OPTIONS.iter().copied()).collect::<Vec<_>>().join(" ")
}

fn bash() -> String {
    let mut s = String::from("# Completions for mini. Load them with:  source <(mini completions bash)\n_mini() {\n");
    s.push_str("  local cur=\"${COMP_WORDS[COMP_CWORD]}\"\n  COMPREPLY=()\n");
    let _ = writeln!(s, "  if [ \"$COMP_CWORD\" -eq 1 ]; then\n    COMPREPLY=($(compgen -W \"{}\" -- \"$cur\"))\n    return\n  fi", first_words());
    s.push_str("  if [ \"$COMP_CWORD\" -eq 2 ]; then\n    case \"${COMP_WORDS[1]}\" in\n");
    for v in VERBS.iter().filter(|v| !v.subs.is_empty()) {
        let _ = writeln!(s, "      {}) COMPREPLY=($(compgen -W \"{}\" -- \"$cur\")); return ;;", v.name, v.subs.join(" "));
    }
    // Anything else (a file, a folder, an id): the shell's own completion, through `-o default`.
    s.push_str("    esac\n  fi\n}\ncomplete -o default -F _mini mini\n");
    s
}

fn zsh() -> String {
    let mut s = String::from("#compdef mini\n# Completions for mini. Load them with:  source <(mini completions zsh)\n# or save this as _mini in a folder of $fpath.\n_mini() {\n");
    let _ = writeln!(s, "  if (( CURRENT == 2 )); then\n    compadd -- {}\n    return\n  fi", first_words());
    s.push_str("  if (( CURRENT == 3 )); then\n    case \"${words[2]}\" in\n");
    for v in VERBS.iter().filter(|v| !v.subs.is_empty()) {
        let _ = writeln!(s, "      {}) compadd -- {}; return ;;", v.name, v.subs.join(" "));
    }
    s.push_str("    esac\n  fi\n  _files\n}\n");
    // As a file in $fpath zsh runs this text as the function itself; sourced, it only has to register it.
    s.push_str("if [ \"${funcstack[1]}\" = \"_mini\" ]; then\n  _mini \"$@\"\nelse\n  compdef _mini mini\nfi\n");
    s
}

fn fish() -> String {
    let mut s = String::from("# Completions for mini. Load them with:  mini completions fish | source\n");
    let _ = writeln!(s, "complete -c mini -n __fish_use_subcommand -f -a '{}'", VERBS.iter().map(|v| v.name).collect::<Vec<_>>().join(" "));
    for o in OPTIONS {
        let _ = writeln!(s, "complete -c mini -n __fish_use_subcommand -l {}", o.trim_start_matches("--"));
    }
    for v in VERBS.iter().filter(|v| !v.subs.is_empty()) {
        let subs = v.subs.join(" ");
        let _ = writeln!(s, "complete -c mini -n '__fish_seen_subcommand_from {}; and not __fish_seen_subcommand_from {subs}' -f -a '{subs}'", v.name);
    }
    s
}

/// The script for `shell`, or `None` when it is not one of [`SHELLS`].
pub fn script(shell: &str) -> Option<String> {
    match shell {
        "bash" => Some(bash()),
        "zsh" => Some(zsh()),
        "fish" => Some(fish()),
        _ => None,
    }
}

const USAGE: &str = "usage: mini completions bash|zsh|fish";

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let shell = match p.next()? {
        Some(Value(v)) => v.string()?,
        _ => bail!("{USAGE}"),
    };
    if let Some(extra) = p.next()? {
        return Err(extra.unexpected().into());
    }
    match script(&shell) {
        Some(s) => {
            print!("{s}");
            Ok(())
        }
        None => bail!("mini has no completions for `{shell}`.\n\n{USAGE}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};

    /// A command and its second words.
    type Verbs = BTreeMap<String, BTreeSet<String>>;

    fn word(w: &str) -> bool {
        w.starts_with(|c: char| c.is_ascii_lowercase()) && w.chars().all(|c| c.is_ascii_lowercase() || c == '-')
    }

    /// `a|b` or `[a]` when every part is a plain lowercase word; nothing for `<id>`, `--flag`, `FILE` or `[--flag]`.
    fn words(token: &str) -> Vec<&str> {
        let inner = token.strip_prefix('[').and_then(|t| t.strip_suffix(']')).unwrap_or(token);
        let parts: Vec<&str> = inner.split('|').collect();
        if parts.iter().all(|p| word(p)) { parts } else { vec![] }
    }

    /// The commands the help text shows: each `  mini <verb> [<word>]` line, with its `a|b|c` and `x | y` alternatives.
    /// A word after ` | ` may be another command (`mini open <url> | tabs`) or another second word
    /// (`mini accounts list | disconnect <id>`); the help does not say which, so those are returned apart.
    fn help_verbs(usage: &str) -> (Verbs, Vec<(String, String)>) {
        let mut verbs = Verbs::new();
        let mut either = Vec::new();
        for line in usage.lines() {
            let Some(rest) = line.strip_prefix("  mini ") else { continue };
            // The explanation starts after a run of spaces.
            let command = rest.split("  ").next().unwrap_or(rest);
            let tokens: Vec<&str> = command.split_whitespace().collect();
            let names = words(tokens.first().copied().unwrap_or(""));
            let first = names.first().map(|n| n.to_string());
            for name in &names {
                verbs.entry(name.to_string()).or_default();
            }
            let seconds = tokens.get(1).map_or(vec![], |t| words(t));
            for name in &names {
                verbs.entry(name.to_string()).or_default().extend(seconds.iter().map(|s| s.to_string()));
            }
            for pair in tokens.windows(2).filter(|w| w[0] == "|") {
                if let (Some(first), true) = (&first, word(pair[1])) {
                    either.push((first.clone(), pair[1].to_string()));
                }
            }
        }
        (verbs, either)
    }

    fn table() -> Verbs {
        VERBS.iter().map(|v| (v.name.to_string(), v.subs.iter().map(|s| s.to_string()).collect())).collect()
    }

    #[test]
    fn the_help_parser_reads_the_shapes_the_help_uses() {
        let (verbs, either) = help_verbs("Usage:\n  mini relay status|start [--json]   manage\n  mini relay pair [--scope full|read-only]\n  mini open <url> | tabs | click <ref>  browser\n  mini skills [list] [--builtin]\n  mini call <action> [json-input]\n  mini [--profile DIR]\n  mini --version | --help\n  mini app test|sign|publish   later");
        assert_eq!(verbs["relay"].iter().map(String::as_str).collect::<Vec<_>>(), ["pair", "start", "status"]);
        assert_eq!(verbs["skills"].iter().map(String::as_str).collect::<Vec<_>>(), ["list"]);
        assert_eq!(verbs["app"].iter().map(String::as_str).collect::<Vec<_>>(), ["publish", "sign", "test"]);
        assert!(verbs["call"].is_empty() && verbs["open"].is_empty());
        assert_eq!(verbs.len(), 5, "{verbs:?}");
        assert_eq!(either, [("open".to_string(), "tabs".to_string()), ("open".to_string(), "click".to_string())]);
    }

    #[test]
    fn every_verb_in_the_help_is_in_the_completions() {
        let (help, either) = help_verbs(crate::USAGE);
        let table = table();
        assert!(help.len() > 20, "the help parser found too little: {help:?}");
        for (name, subs) in &help {
            let known = table.get(name).unwrap_or_else(|| panic!("`mini {name}` is in the help but not in completions::VERBS"));
            for sub in subs {
                assert!(known.contains(sub), "`mini {name} {sub}` is in the help but not in completions::VERBS");
            }
        }
        for (first, w) in &either {
            assert!(table.contains_key(w) || table[first].contains(w), "`{w}` (after `mini {first} ... |` in the help) is not in completions::VERBS");
        }
    }

    #[test]
    fn every_completed_verb_is_in_the_help() {
        let (help, either) = help_verbs(crate::USAGE);
        let after_bar = |first: &str, w: &str| either.iter().any(|(f, x)| x == w && (first.is_empty() || f == first));
        for v in VERBS {
            assert!(help.contains_key(v.name) || after_bar("", v.name), "completions offer `mini {}`, which the help does not list", v.name);
            for sub in v.subs {
                assert!(help.get(v.name).is_some_and(|s| s.contains(*sub)) || after_bar(v.name, sub), "completions offer `mini {} {sub}`, which the help does not list", v.name);
            }
        }
    }

    #[test]
    fn each_script_offers_every_verb_and_second_word() {
        for shell in SHELLS {
            let s = script(shell).unwrap();
            let offered: BTreeSet<&str> = s.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).collect();
            for v in VERBS {
                assert!(offered.contains(v.name), "{shell}: {} is missing", v.name);
                for sub in v.subs {
                    assert!(offered.contains(sub), "{shell}: {} {sub} is missing", v.name);
                }
            }
        }
        assert!(script("powershell").is_none());
    }
}
