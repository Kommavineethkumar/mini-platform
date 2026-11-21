//! The user's login-shell environment, imported once at startup.
//!
//! A GUI-launched host inherits launchd's bare environment, so it never sees the PATH or API keys a
//! person sets in `.zshrc`/`.bash_profile`. On macOS and Linux we run `$SHELL -ilc` once, in the
//! background, with a hard timeout and stdin closed, and keep what it prints in a process-wide
//! snapshot. The snapshot only *adds*: PATH entries the process doesn't already have, and the known
//! API-key variables the process doesn't already set. Nothing is written back into the process
//! environment; readers go through [`effective_env`] and [`effective_path`]. Any failure (no shell,
//! a slow rc file, garbage output) leaves the snapshot empty, so startup never depends on it.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::OnceLock;
#[cfg(unix)]
use std::{path::Path, time::Duration};

#[cfg(unix)]
const BEGIN: &str = "__MINI_SHELL_ENV_BEGIN__";
#[cfg(unix)]
const END: &str = "__MINI_SHELL_ENV_END__";
#[cfg(unix)]
const TIMEOUT: Duration = Duration::from_secs(3);
/// Upper bound on what we read from the shell, so a runaway rc file can't balloon memory.
#[cfg(unix)]
const MAX_OUTPUT: usize = 4 * 1024 * 1024;

/// What the login shell had that this process lacks.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Snapshot {
    /// Shell PATH entries missing from the process PATH, in shell order, deduplicated.
    pub path_extra: Vec<PathBuf>,
    /// Known API-key variables the process doesn't set (non-empty values only).
    pub vars: HashMap<String, String>,
}

static SNAPSHOT: OnceLock<Snapshot> = OnceLock::new();

/// The variables worth importing: the API keys model discovery knows about.
pub fn imported_vars() -> impl Iterator<Item = &'static str> {
    crate::model_discovery::ENV_KEYS.iter().map(|k| k.var)
}

/// Kick off the one-time import on a background thread. Idempotent and never fails; set
/// `MINI_SHELL_ENV=0` to skip it (tests, sandboxes). A no-op on Windows.
pub fn start() {
    #[cfg(unix)]
    {
        static STARTED: std::sync::Once = std::sync::Once::new();
        if std::env::var_os("MINI_SHELL_ENV").is_some_and(|v| v == "0") {
            return;
        }
        STARTED.call_once(|| {
            let Some(shell) = std::env::var_os("SHELL").filter(|s| !s.is_empty()) else {
                return;
            };
            let spawned = std::thread::Builder::new()
                .name("mini-shell-env".into())
                .spawn(move || {
                    let snapshot = capture(Path::new(&shell), TIMEOUT)
                        .map(|out| merge(&out, std::env::var_os("PATH"), process_has))
                        .unwrap_or_default();
                    let _ = SNAPSHOT.set(snapshot);
                });
            if let Err(e) = spawned {
                tracing::debug!("shell env import not started: {e}");
            }
        });
    }
}

/// The imported snapshot, if the import has finished.
pub fn snapshot() -> Option<&'static Snapshot> {
    SNAPSHOT.get()
}

fn process_has(var: &str) -> bool {
    std::env::var_os(var).is_some_and(|v| !v.is_empty())
}

/// A variable from the process environment, else from the login shell. Empty counts as unset.
pub fn effective_env(var: &str) -> Option<String> {
    lookup(var, snapshot())
}

fn lookup(var: &str, snapshot: Option<&Snapshot>) -> Option<String> {
    std::env::var(var)
        .ok()
        .filter(|v| !v.is_empty())
        .or_else(|| snapshot?.vars.get(var).cloned())
}

/// The process PATH followed by the login shell's extra entries, deduplicated.
pub fn effective_path() -> Vec<PathBuf> {
    join_paths(std::env::var_os("PATH"), snapshot())
}

fn join_paths(process_path: Option<OsString>, snapshot: Option<&Snapshot>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    process_path
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .chain(snapshot.map(|s| s.path_extra.clone()).unwrap_or_default())
        .filter(|p| !p.as_os_str().is_empty() && seen.insert(p.clone()))
        .collect()
}

/// Run `shell -ilc` and return the NUL-separated `env` block it printed between our sentinels.
/// `None` if the shell is missing, exits without the block, or misses the deadline (its whole
/// process group is then killed).
#[cfg(unix)]
pub(crate) fn capture(shell: &Path, timeout: Duration) -> Option<Vec<u8>> {
    use std::io::Read;
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    let script = format!("printf '\\n%s\\n' '{BEGIN}'; /usr/bin/env -0; printf '%s\\n' '{END}'");
    let mut child = Command::new(shell)
        .args(["-ilc", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .ok()?;
    let pid = child.id() as libc::pid_t;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    // Read until the end sentinel rather than EOF: a daemon started from an rc file may inherit
    // stdout and hold the pipe open long after the shell itself is done.
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            match stdout.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.len() > MAX_OUTPUT || contains(&buf, END.as_bytes()) {
                        break;
                    }
                }
            }
        }
        let _ = tx.send(buf);
    });
    let deadline = Instant::now() + timeout;
    let output = rx.recv_timeout(timeout).ok();
    // Give the shell until the deadline to exit on its own, then take the whole group down.
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline && output.is_some() => {
                std::thread::sleep(Duration::from_millis(10))
            }
            _ => {
                // SAFETY: plain kill(2) on the process group we created for this child.
                unsafe { libc::kill(-pid, libc::SIGKILL) };
                let _ = child.wait();
                break;
            }
        }
    }
    extract(&output?)
}

#[cfg(unix)]
fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// The bytes between the begin and end sentinels, if both are present.
#[cfg(unix)]
fn extract(output: &[u8]) -> Option<Vec<u8>> {
    let begin = format!("{BEGIN}\n");
    let start = output
        .windows(begin.len())
        .position(|w| w == begin.as_bytes())?
        + begin.len();
    let rest = &output[start..];
    let end = rest.windows(END.len()).position(|w| w == END.as_bytes())?;
    Some(rest[..end].to_vec())
}

/// Turn a NUL-separated `KEY=VALUE` block into a snapshot, given what the process already has.
pub(crate) fn merge(
    block: &[u8],
    process_path: Option<OsString>,
    process_has: impl Fn(&str) -> bool,
) -> Snapshot {
    let wanted: HashSet<&str> = imported_vars().collect();
    let mut snapshot = Snapshot::default();
    let mut shell_path = None;
    for entry in block.split(|b| *b == 0) {
        let Ok(entry) = std::str::from_utf8(entry) else { continue };
        let Some((key, value)) = entry.trim_start_matches('\n').split_once('=') else {
            continue;
        };
        if key == "PATH" {
            shell_path = Some(value.to_owned());
        } else if wanted.contains(key) && !value.is_empty() && !process_has(key) {
            snapshot.vars.insert(key.to_owned(), value.to_owned());
        }
    }
    if let Some(shell_path) = shell_path {
        let have: HashSet<PathBuf> = process_path
            .map(|p| std::env::split_paths(&p).collect())
            .unwrap_or_default();
        let mut seen = HashSet::new();
        snapshot.path_extra = std::env::split_paths(&shell_path)
            .filter(|p| p.is_absolute() && !have.contains(p) && seen.insert(p.clone()))
            .collect();
    }
    snapshot
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(entries: &[&str]) -> Vec<u8> {
        entries.join("\0").into_bytes()
    }

    #[test]
    fn merge_appends_new_path_entries_once_and_keeps_only_known_keys() {
        let out = block(&[
            "PATH=/usr/bin:/opt/homebrew/bin:/Users/x/.local/bin:/opt/homebrew/bin:relative",
            "OPENROUTER_API_KEY=sk-or-1",
            "GROQ_API_KEY=",
            "AWS_SECRET_ACCESS_KEY=nope",
            "HOME=/Users/x",
        ]);
        let s = merge(&out, Some("/usr/bin:/bin".into()), |_| false);
        assert_eq!(
            s.path_extra,
            vec![PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/Users/x/.local/bin")]
        );
        assert_eq!(s.vars.len(), 1, "only known, non-empty key vars: {:?}", s.vars.keys());
        assert_eq!(s.vars["OPENROUTER_API_KEY"], "sk-or-1");
    }

    #[test]
    fn merge_never_overrides_a_var_the_process_already_has() {
        let out = block(&["OPENAI_API_KEY=from-shell", "XAI_API_KEY=xai-shell"]);
        let s = merge(&out, None, |k| k == "OPENAI_API_KEY");
        assert!(!s.vars.contains_key("OPENAI_API_KEY"));
        assert_eq!(s.vars["XAI_API_KEY"], "xai-shell");
        assert!(s.path_extra.is_empty(), "no PATH in output means nothing to add");
    }

    #[test]
    fn effective_lookups_prefer_the_process_and_append_shell_path() {
        let mut s = Snapshot::default();
        s.vars.insert("MINI_TEST_ONLY_IN_SHELL".into(), "shell".into());
        s.vars.insert("PATH".into(), "ignored".into());
        s.path_extra = vec!["/usr/bin".into(), "/shell/extra".into()];
        assert_eq!(lookup("MINI_TEST_ONLY_IN_SHELL", Some(&s)).as_deref(), Some("shell"));
        assert_eq!(lookup("MINI_TEST_ONLY_IN_SHELL", None), None);
        // A var the process sets wins over the snapshot.
        let home = std::env::var("HOME").unwrap();
        s.vars.insert("HOME".into(), "/elsewhere".into());
        assert_eq!(lookup("HOME", Some(&s)), Some(home));
        assert_eq!(
            join_paths(Some("/usr/bin:/bin".into()), Some(&s)),
            vec![PathBuf::from("/usr/bin"), PathBuf::from("/bin"), PathBuf::from("/shell/extra")]
        );
    }

    #[cfg(unix)]
    fn stub_shell(dir: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("fake-shell");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn capture_reads_the_env_block_past_rc_file_noise() {
        let dir = tempfile::tempdir().unwrap();
        // `$2` is our script; run it under sh with a controlled environment, after rc-style noise.
        let shell = stub_shell(
            dir.path(),
            "echo 'Welcome back!'; exec env -i PATH=/stub/bin:/usr/bin GROQ_API_KEY=gsk-1 /bin/sh -c \"$2\"",
        );
        let out = capture(&shell, Duration::from_secs(5)).expect("env block");
        let s = merge(&out, Some("/usr/bin".into()), |_| false);
        assert_eq!(s.path_extra, vec![PathBuf::from("/stub/bin")]);
        assert_eq!(s.vars.get("GROQ_API_KEY").map(String::as_str), Some("gsk-1"));
    }

    #[cfg(unix)]
    #[test]
    fn a_hung_shell_times_out_and_yields_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let shell = stub_shell(dir.path(), "sleep 30");
        let started = std::time::Instant::now();
        assert!(capture(&shell, Duration::from_millis(300)).is_none());
        assert!(started.elapsed() < Duration::from_secs(5), "took {:?}", started.elapsed());
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_or_silent_shell_yields_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(capture(&dir.path().join("no-such-shell"), Duration::from_secs(1)).is_none());
        let shell = stub_shell(dir.path(), "echo no sentinels here; exit 1");
        assert!(capture(&shell, Duration::from_secs(5)).is_none());
    }
}
