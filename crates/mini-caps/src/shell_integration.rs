//! Opt-in shell integration for `host.pty`: makes zsh, bash or fish load a small Mini bootstrap next to the person's
//! own startup files, without touching any of them.
//!
//! The bootstrap (the scripts in `shell_integration/`) marks prompts and commands (OSC 133), names the command about
//! to run (`OSC 7771;cmd` / `;alias`) and reports the folder (OSC 7). The scripts are written to a private folder made
//! for one terminal session and removed when it ends; the reference emitter `mini-agent-event` sits beside them and
//! the folder is appended to the session's PATH.
use std::path::{Path, PathBuf};

const ZSHENV: &str = include_str!("shell_integration/zshenv");
const ZSH: &str = include_str!("shell_integration/mini.zsh");
const BASH: &str = include_str!("shell_integration/mini.bash");
const FISH: &str = include_str!("shell_integration/mini.fish");
/// The reference emitter of the agent status protocol (POSIX sh).
pub const AGENT_EVENT: &str = include_str!("shell_integration/mini-agent-event");
pub const AGENT_EVENT_NAME: &str = "mini-agent-event";

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ShellKind {
    Zsh,
    Bash,
    Fish,
}

impl ShellKind {
    /// The shell a program path names (`/bin/zsh`, `-bash`), if it is one with a bootstrap.
    pub fn of(shell: &str) -> Option<Self> {
        let name = shell.rsplit('/').next().unwrap_or(shell).trim_start_matches('-');
        match name {
            "zsh" => Some(Self::Zsh),
            "bash" => Some(Self::Bash),
            "fish" => Some(Self::Fish),
            _ => None,
        }
    }

    /// The files the shell needs in its folder (the emitter is added for all).
    fn files(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Self::Zsh => &[(".zshenv", ZSHENV), ("mini.zsh", ZSH)],
            Self::Bash => &[("mini.bash", BASH)],
            Self::Fish => &[("mini.fish", FISH)],
        }
    }
}

/// How to start a shell so it loads the bootstrap in `dir`: the arguments to use and the variables to set on top of
/// everything else.
#[derive(Debug, PartialEq)]
pub struct Launch {
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

/// The launch for `kind` with the caller's `args`. `var` reads a variable as the shell would have inherited it.
/// `None` when the arguments ask for something other than an interactive shell bash can be redirected for (bash
/// only: its startup file is swapped on the command line, so anything but `-l` / `--login` / `-i` is left alone).
///
/// - zsh: `ZDOTDIR` points at `dir`, whose `.zshenv` restores the person's `ZDOTDIR` (kept in `MINI_ORIG_ZDOTDIR`)
///   before anything of theirs runs, so their files and child shells see what they always saw.
/// - bash: `--rcfile dir/mini.bash`, which first reads what bash would have read (as a login shell when
///   `MINI_BASH_LOGIN` says so: with `--rcfile` bash itself must not be one, or it would ignore the file).
/// - fish: `--init-command 'source dir/mini.fish'`, which runs after the person's config.
pub fn plan(kind: ShellKind, args: &[String], dir: &Path, var: impl Fn(&str) -> Option<String>) -> Option<Launch> {
    let dir_str = dir.to_string_lossy().into_owned();
    let file = |name: &str| dir.join(name).to_string_lossy().into_owned();
    let mut env = vec![
        ("MINI_SHELL_INTEGRATION_DIR".to_string(), dir_str.clone()),
        ("MINI_AGENT_EVENT".to_string(), file(AGENT_EVENT_NAME)),
        ("PATH".to_string(), match var("PATH").filter(|p| !p.is_empty()) {
            Some(path) => format!("{path}:{dir_str}"),
            None => dir_str.clone(),
        }),
    ];
    let args = match kind {
        ShellKind::Zsh => {
            if let Some(orig) = var("ZDOTDIR") {
                env.push(("MINI_ORIG_ZDOTDIR".into(), orig));
            }
            env.push(("ZDOTDIR".into(), dir_str));
            args.to_vec()
        }
        ShellKind::Bash => {
            if args.iter().any(|a| !matches!(a.as_str(), "-l" | "--login" | "-i")) {
                return None;
            }
            if args.iter().any(|a| a != "-i") {
                env.push(("MINI_BASH_LOGIN".into(), "1".into()));
            }
            vec!["--rcfile".into(), file("mini.bash"), "-i".into()]
        }
        ShellKind::Fish => {
            let quoted = file("mini.fish").replace('\\', "\\\\").replace('\'', "\\'");
            let mut all = vec!["--init-command".to_string(), format!("source '{quoted}'")];
            all.extend(args.iter().cloned());
            all
        }
    };
    Some(Launch { args, env })
}

/// A session's private bootstrap folder. Removed, with everything in it, when dropped.
#[derive(Debug)]
pub struct BootstrapDir(PathBuf);

impl BootstrapDir {
    /// Make a fresh folder only this user can enter (0700) and write `kind`'s scripts (0600) and the emitter (0700,
    /// it is run) into it.
    #[cfg(unix)]
    pub fn create(kind: ShellKind) -> std::io::Result<Self> {
        use std::io::Write;
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        // A name nobody can guess, created exclusively: an existing path (a planted folder or link) is an error.
        let path = std::env::temp_dir().join(format!("mini-shell-{:016x}{:016x}", rand::random::<u64>(), rand::random::<u64>()));
        std::fs::DirBuilder::new().mode(0o700).create(&path)?;
        let dir = Self(path);
        let emitter = [(AGENT_EVENT_NAME, AGENT_EVENT)];
        for (name, text) in kind.files().iter().chain(&emitter) {
            let mode = if *name == AGENT_EVENT_NAME { 0o700 } else { 0o600 };
            let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(mode).open(dir.0.join(name))?;
            f.write_all(text.as_bytes())?;
        }
        Ok(dir)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    /// Hand the folder over to whoever removes it later (the detached terminal host): it is no longer removed on drop.
    pub fn into_path(self) -> PathBuf {
        let this = std::mem::ManuallyDrop::new(self);
        this.0.clone()
    }
}

impl Drop for BootstrapDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_status::{private_mark, AgentEvent, Mark};
    use std::process::Command;

    fn strs(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    fn get<'a>(l: &'a Launch, key: &str) -> Option<&'a str> {
        l.env.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }

    #[test]
    fn shells_are_told_apart_by_name() {
        assert_eq!(ShellKind::of("/bin/zsh"), Some(ShellKind::Zsh));
        assert_eq!(ShellKind::of("/opt/homebrew/bin/fish"), Some(ShellKind::Fish));
        assert_eq!(ShellKind::of("-bash"), Some(ShellKind::Bash));
        for other in ["/bin/sh", "/usr/bin/nu", "zsh-5.9", "htop", ""] {
            assert_eq!(ShellKind::of(other), None, "{other}");
        }
    }

    #[test]
    fn each_shell_gets_its_own_launch() {
        let dir = Path::new("/tmp/mini-shell-x");
        let none = |_: &str| None;

        // zsh: its arguments stay, ZDOTDIR is redirected and the person's own is carried along.
        let l = plan(ShellKind::Zsh, &strs(&["-l"]), dir, |k| (k == "PATH").then(|| "/usr/bin:/bin".to_string())).unwrap();
        assert_eq!(l.args, strs(&["-l"]));
        assert_eq!(get(&l, "ZDOTDIR"), Some("/tmp/mini-shell-x"));
        assert_eq!(get(&l, "MINI_ORIG_ZDOTDIR"), None);
        assert_eq!(get(&l, "PATH"), Some("/usr/bin:/bin:/tmp/mini-shell-x"), "appended: the person's programs still win");
        assert_eq!(get(&l, "MINI_AGENT_EVENT"), Some("/tmp/mini-shell-x/mini-agent-event"));
        assert_eq!(get(&l, "MINI_SHELL_INTEGRATION_DIR"), Some("/tmp/mini-shell-x"));
        let l = plan(ShellKind::Zsh, &[], dir, |k| (k == "ZDOTDIR").then(|| "/Users/me/.config/zsh".to_string())).unwrap();
        assert_eq!(get(&l, "MINI_ORIG_ZDOTDIR"), Some("/Users/me/.config/zsh"));
        assert_eq!(get(&l, "PATH"), Some("/tmp/mini-shell-x"));

        // bash: a login shell becomes an interactive one whose startup file plays the login files itself.
        let l = plan(ShellKind::Bash, &strs(&["-l"]), dir, none).unwrap();
        assert_eq!(l.args, strs(&["--rcfile", "/tmp/mini-shell-x/mini.bash", "-i"]));
        assert_eq!(get(&l, "MINI_BASH_LOGIN"), Some("1"));
        for plain in [strs(&[]), strs(&["-i"])] {
            let l = plan(ShellKind::Bash, &plain, dir, none).unwrap();
            assert_eq!(l.args, strs(&["--rcfile", "/tmp/mini-shell-x/mini.bash", "-i"]));
            assert_eq!(get(&l, "MINI_BASH_LOGIN"), None);
        }
        // Anything else bash was asked to do is left exactly as it was.
        for other in [strs(&["-c", "make"]), strs(&["--norc"]), strs(&["script.sh"])] {
            assert_eq!(plan(ShellKind::Bash, &other, dir, none), None, "{other:?}");
        }

        // fish: one more option in front, the rest untouched; a quote in the path cannot end the string.
        let l = plan(ShellKind::Fish, &strs(&["-l"]), dir, none).unwrap();
        assert_eq!(l.args, strs(&["--init-command", "source '/tmp/mini-shell-x/mini.fish'", "-l"]));
        let l = plan(ShellKind::Fish, &[], Path::new("/tmp/it's"), none).unwrap();
        assert_eq!(l.args[1], "source '/tmp/it\\'s/mini.fish'");
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_is_private_and_goes_away() {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| p.metadata().unwrap().permissions().mode() & 0o777;
        for (kind, files) in [(ShellKind::Zsh, vec![".zshenv", "mini.zsh"]), (ShellKind::Bash, vec!["mini.bash"]), (ShellKind::Fish, vec!["mini.fish"])] {
            let dir = BootstrapDir::create(kind).unwrap();
            let path = dir.path().to_path_buf();
            assert_eq!(mode(&path), 0o700);
            for f in &files {
                assert_eq!(mode(&path.join(f)), 0o600, "{f}");
            }
            assert_eq!(mode(&path.join(AGENT_EVENT_NAME)), 0o700);
            assert_eq!(std::fs::read_dir(&path).unwrap().count(), files.len() + 1, "nothing but this shell's files");
            drop(dir);
            assert!(!path.exists());
        }
    }

    fn installed(program: &str) -> bool {
        crate::pty::find_on_path(program).is_some()
    }

    /// Every script parses in its own shell (skipped for a shell that is not installed).
    #[cfg(unix)]
    #[test]
    fn the_scripts_parse() {
        let mut checked = 0;
        for (kind, shell, flag) in [(ShellKind::Zsh, "zsh", "-n"), (ShellKind::Bash, "bash", "-n"), (ShellKind::Fish, "fish", "--no-execute")] {
            if !installed(shell) {
                eprintln!("{shell} is not installed: its bootstrap was not parsed");
                continue;
            }
            let dir = BootstrapDir::create(kind).unwrap();
            for (name, _) in kind.files() {
                let out = Command::new(shell).arg(flag).arg(dir.path().join(name)).output().unwrap();
                assert!(out.status.success(), "{shell} {flag} {name}: {}", String::from_utf8_lossy(&out.stderr));
                checked += 1;
            }
            let out = Command::new("sh").arg("-n").arg(dir.path().join(AGENT_EVENT_NAME)).output().unwrap();
            assert!(out.status.success(), "sh -n: {}", String::from_utf8_lossy(&out.stderr));
        }
        assert!(checked > 0, "no shell to check with");
    }

    /// Run the emitter and return what it wrote (to a file standing in for the terminal).
    #[cfg(unix)]
    fn emit(args: &[&str], env: &[(&str, &str)]) -> Vec<u8> {
        let dir = BootstrapDir::create(ShellKind::Bash).unwrap();
        let out = dir.path().join("out");
        let mut cmd = Command::new(dir.path().join(AGENT_EVENT_NAME));
        cmd.args(args).env_remove("MINI_AGENT_PROTOCOL").env_remove("TMUX").env("MINI_AGENT_EVENT_OUT", &out);
        for (k, v) in env {
            cmd.env(k, v);
        }
        let done = cmd.output().unwrap();
        assert!(done.status.success() && done.stdout.is_empty() && done.stderr.is_empty(), "{done:?}");
        std::fs::read(&out).unwrap_or_default()
    }

    #[cfg(unix)]
    #[test]
    fn the_emitter_writes_a_valid_event() {
        let on = [("MINI_AGENT_PROTOCOL", "1")];
        let bytes = emit(&["stop", "--title", "a \"quoted\" title", "--detail", "back\\slash\tand\nlines \u{1}é", "--pending", "0", "--agent", "claude", "--session", "s-1", "--plugin", "0.1", "--tool", "Bash", "--error", "none", "--bogus", "x"], &on);
        let text = String::from_utf8(bytes).unwrap();
        let body = text.strip_prefix("\u{1b}]7771;").and_then(|t| t.strip_suffix('\u{7}')).expect("one OSC 7771 ended by BEL");
        // The same bytes decode to valid JSON with every field in place ...
        let b64 = body.strip_prefix("agent;").unwrap();
        assert!(!b64.contains(['\n', '\r']), "one line");
        let json: serde_json::Value = serde_json::from_slice(&base64::Engine::decode(&base64::engine::general_purpose::STANDARD, b64).unwrap()).unwrap();
        assert_eq!(json, serde_json::json!({ "v": 1, "event": "stop", "title": "a \"quoted\" title", "detail": "back\\slash and lines é", "pending": 0, "agent": "claude", "session": "s-1", "plugin": "0.1", "tool": "Bash", "error": "none" }));
        // ... and the host reads them as the event they are.
        match private_mark(body) {
            Some(Mark::Agent(p)) => assert_eq!((p.event, p.title.as_deref(), p.agent.as_deref()), (AgentEvent::Stop, Some("a \"quoted\" title"), Some("claude"))),
            other => panic!("{other:?}"),
        }
        // A count that is not a number is left out, not passed on.
        let text = String::from_utf8(emit(&["stop", "--pending", "1;rm"], &on)).unwrap();
        assert!(matches!(private_mark(text.trim_start_matches("\u{1b}]7771;").trim_end_matches('\u{7}')), Some(Mark::Agent(p)) if p.pending == 0));
        // Outside Mini, or with no event, it writes nothing.
        assert!(emit(&["stop"], &[]).is_empty());
        assert!(emit(&[], &on).is_empty());
        // Inside tmux the sequence is wrapped for passthrough, with the inner ESC doubled.
        let text = String::from_utf8(emit(&["idle"], &[("MINI_AGENT_PROTOCOL", "1"), ("TMUX", "/tmp/tmux-1/default,1,0")])).unwrap();
        assert!(text.starts_with("\u{1b}Ptmux;\u{1b}\u{1b}]7771;agent;") && text.ends_with("\u{7}\u{1b}\\"), "{text:?}");
    }
}
