//! Find the coding-agent CLIs installed on this machine and whether each looks signed in.
//!
//! Detection is read-only and cheap: it looks for executables on the effective PATH (process PATH
//! plus the login shell's, see [`crate::shell_env`]) and a few well-known install dirs, and for
//! sign-in evidence by *presence* — an auth file existing, or a macOS keychain item existing. It
//! never reads a credential, never runs an agent CLI, and never prints a secret. The one file it
//! parses is Claude's `.claude.json`, and only to see whether an `oauthAccount` entry exists.
//!
//! Each row carries the launch form the host already runs (see `acp_registration`): bare
//! `claude` (stream-JSON), `codex app-server`, and ACP for Gemini CLI and OpenCode. `command`,
//! `args` and `profile` are exactly a `Registration`'s fields.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentStatus {
    /// Installed with sign-in evidence (auth file, keychain item, or a known API key).
    SignedIn,
    /// Installed with no sign-in evidence at all.
    NeedsSignIn,
    /// Installed and configured some other way we can't judge (e.g. an OpenCode config that may
    /// name its own providers).
    Installed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedAgent {
    /// Stable id: `claude`, `claude:<suffix>`, `codex`, `gemini`, `opencode`.
    pub id: String,
    pub name: String,
    /// Agent family: `claude` | `codex` | `gemini` | `opencode`.
    pub agent: &'static str,
    pub status: AgentStatus,
    /// Bare name when the host's own resolver finds it, else the absolute path found here.
    pub command: String,
    pub args: Vec<String>,
    /// `(env var, absolute dir)`, the same shape as `Registration::profile`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<(String, String)>,
    /// The executable that `command` runs.
    pub binary_path: String,
}

/// Everything detection reads from the outside world, so tests can fake all of it.
pub struct Probe<'a> {
    pub home: PathBuf,
    /// Search order: the effective PATH, then [`default_extra_dirs`].
    pub dirs: Vec<PathBuf>,
    pub env: &'a dyn Fn(&str) -> Option<String>,
    /// Does a generic-password keychain item with this service name exist? (macOS)
    pub keychain: &'a dyn Fn(&str) -> bool,
    /// Where the host's runtime resolver would find a bare command name, if anywhere.
    pub host_resolves: &'a dyn Fn(&str) -> Option<PathBuf>,
}

/// Detect against the real machine. Blocking (file stats and a few bounded `security` calls).
pub fn detect() -> Vec<DetectedAgent> {
    let Some(home) = std::env::home_dir() else { return Vec::new() };
    let mut dirs = crate::shell_env::effective_path();
    dirs.extend(default_extra_dirs(&home));
    let probe = Probe {
        home,
        dirs,
        env: &crate::shell_env::effective_env,
        keychain: &keychain_item_exists,
        host_resolves: &|name| {
            let path = crate::acp_registration::resolve_executable(name);
            (path.is_absolute() && is_executable(&path)).then_some(path)
        },
    };
    let rows = detect_with(&probe);
    if let Ok(mut g) = DETECT_CACHE.get_or_init(|| std::sync::Mutex::new(None)).lock() {
        *g = Some((std::time::Instant::now(), rows.clone()));
    }
    rows
}

static DETECT_CACHE: std::sync::OnceLock<std::sync::Mutex<Option<(std::time::Instant, Vec<DetectedAgent>)>>> =
    std::sync::OnceLock::new();

/// Cached `detect()` with a 60s TTL so repeated Settings › Models opens do not spawn keychain
/// probes or re-stat every PATH directory on each load. Explicit rescans call [`detect`] directly
/// and refresh this cache.
pub fn detect_cached() -> Vec<DetectedAgent> {
    const TTL: std::time::Duration = std::time::Duration::from_secs(60);
    if let Ok(g) = DETECT_CACHE.get_or_init(|| std::sync::Mutex::new(None)).lock() {
        if let Some((at, ref rows)) = *g {
            if at.elapsed() < TTL {
                return rows.clone();
            }
        }
    }
    detect()
}

/// Install dirs agent CLIs commonly use that a GUI-launched process's PATH may lack.
pub fn default_extra_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = [
        ".local/bin",
        ".opencode/bin",
        ".bun/bin",
        ".npm-global/bin",
        ".volta/bin",
        ".cargo/bin",
    ]
    .iter()
    .map(|d| home.join(d))
    .collect();
    #[cfg(unix)]
    dirs.extend([PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")]);
    // nvm keeps one bin dir per installed Node; newest-looking versions first.
    if let Ok(entries) = std::fs::read_dir(home.join(".nvm/versions/node")) {
        let mut nvm: Vec<PathBuf> = entries.flatten().map(|e| e.path().join("bin")).collect();
        nvm.sort();
        dirs.extend(nvm.into_iter().rev());
    }
    dirs
}

pub fn detect_with(p: &Probe) -> Vec<DetectedAgent> {
    let mut rows = claude_rows(p);
    rows.extend(codex_row(p));
    rows.extend(gemini_row(p));
    rows.extend(opencode_row(p));
    rows
}

const CLAUDE_KEYCHAIN_SERVICE: &str = "Claude Code-credentials";

fn claude_rows(p: &Probe) -> Vec<DetectedAgent> {
    let Some(binary) = find_binary(p, "claude") else { return Vec::new() };
    let (command, binary_path) = launch_command(p, "claude", &binary);
    let row = |id: String, name: String, status, profile| DetectedAgent {
        id,
        name,
        agent: "claude",
        status,
        command: command.clone(),
        args: Vec::new(),
        profile,
        binary_path: binary_path.clone(),
    };
    // The default profile: `~/.claude` for files, `~/.claude.json` for the account, and the
    // unsuffixed keychain item.
    let default_signed_in = p.home.join(".claude/.credentials.json").is_file()
        || has_oauth_account(&p.home.join(".claude.json"))
        || (p.keychain)(CLAUDE_KEYCHAIN_SERVICE);
    let mut rows = vec![row(
        "claude".into(),
        "Claude Code".into(),
        if default_signed_in { AgentStatus::SignedIn } else { AgentStatus::NeedsSignIn },
        None,
    )];
    // Every `~/.claude-<suffix>` dir that holds credentials is its own account, run with
    // `CLAUDE_CONFIG_DIR`. Claude keys a non-default dir's keychain item by a hash of the dir.
    let mut profiles: Vec<(String, PathBuf)> = std::fs::read_dir(&p.home)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let suffix = name.strip_prefix(".claude-")?;
            let valid = !suffix.is_empty()
                && suffix.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
            (valid && entry.path().is_dir()).then(|| (suffix.to_owned(), entry.path()))
        })
        .collect();
    profiles.sort();
    for (suffix, dir) in profiles {
        let Some(dir_str) = dir.to_str() else { continue };
        let signed_in = dir.join(".credentials.json").is_file()
            || has_oauth_account(&dir.join(".claude.json"))
            || (p.keychain)(&claude_keychain_service(dir_str));
        if signed_in {
            rows.push(row(
                format!("claude:{suffix}"),
                format!("Claude Code · {suffix}"),
                AgentStatus::SignedIn,
                Some(("CLAUDE_CONFIG_DIR".into(), dir_str.to_owned())),
            ));
        }
    }
    rows
}

/// Claude Code's keychain service for a custom `CLAUDE_CONFIG_DIR`: the default service name plus
/// the first 8 hex chars of the dir's SHA-256.
pub fn claude_keychain_service(config_dir: &str) -> String {
    let digest = Sha256::digest(config_dir.as_bytes());
    let hex: String = digest.iter().take(4).map(|b| format!("{b:02x}")).collect();
    format!("{CLAUDE_KEYCHAIN_SERVICE}-{hex}")
}

/// Whether Claude's account file names a signed-in account. Only the key's presence is checked.
fn has_oauth_account(path: &Path) -> bool {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|v| v.get("oauthAccount").map(|a| a.is_object()))
        .unwrap_or(false)
}

fn codex_row(p: &Probe) -> Option<DetectedAgent> {
    let binary = find_binary(p, "codex")?;
    let codex_home = (p.env)("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| p.home.join(".codex"));
    let status = if codex_home.join("auth.json").is_file() { AgentStatus::SignedIn } else { AgentStatus::NeedsSignIn };
    Some(simple_row(p, "codex", "Codex", &binary, &["app-server"], status))
}

fn gemini_row(p: &Probe) -> Option<DetectedAgent> {
    let binary = find_binary(p, "gemini")?;
    let dir = p.home.join(".gemini");
    let status = if dir.join("oauth_creds.json").is_file()
        || (p.env)("GEMINI_API_KEY").is_some()
        || (p.env)("GOOGLE_API_KEY").is_some()
    {
        AgentStatus::SignedIn
    } else if dir.join("settings.json").is_file() {
        AgentStatus::Installed
    } else {
        AgentStatus::NeedsSignIn
    };
    Some(simple_row(p, "gemini", "Gemini CLI", &binary, &["--experimental-acp"], status))
}

fn opencode_row(p: &Probe) -> Option<DetectedAgent> {
    let binary = find_binary(p, "opencode")?;
    let xdg = |var: &str, fallback: &str| (p.env)(var).map(PathBuf::from).unwrap_or_else(|| p.home.join(fallback));
    let config = xdg("XDG_CONFIG_HOME", ".config").join("opencode");
    let status = if xdg("XDG_DATA_HOME", ".local/share").join("opencode/auth.json").is_file() {
        AgentStatus::SignedIn
    } else if ["opencode.json", "opencode.jsonc"].iter().any(|f| config.join(f).is_file()) {
        AgentStatus::Installed
    } else {
        AgentStatus::NeedsSignIn
    };
    Some(simple_row(p, "opencode", "OpenCode", &binary, &["acp"], status))
}

fn simple_row(p: &Probe, agent: &'static str, name: &str, binary: &Path, args: &[&str], status: AgentStatus) -> DetectedAgent {
    let (command, binary_path) = launch_command(p, agent, binary);
    DetectedAgent {
        id: agent.into(),
        name: name.into(),
        agent,
        status,
        command,
        args: args.iter().map(|a| (*a).to_owned()).collect(),
        profile: None,
        binary_path,
    }
}

/// Prefer the bare name (survives upgrades that move the binary) when the host's resolver finds
/// it; otherwise launch the exact file detection found.
fn launch_command(p: &Probe, name: &str, found: &Path) -> (String, String) {
    match (p.host_resolves)(name) {
        Some(resolved) => (name.to_owned(), resolved.to_string_lossy().into_owned()),
        None => {
            let path = found.to_string_lossy().into_owned();
            (path.clone(), path)
        }
    }
}

fn find_binary(p: &Probe, name: &str) -> Option<PathBuf> {
    p.dirs
        .iter()
        .filter(|d| d.is_absolute())
        .map(|d| d.join(name))
        .find(|candidate| is_executable(candidate))
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else { return false };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

/// `security find-generic-password -s <service>` without `-w`: exit status says whether the
/// item exists; the secret is never requested or printed. Bounded to 2 seconds.
#[cfg(target_os = "macos")]
fn keychain_item_exists(service: &str) -> bool {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let Ok(mut child) = Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", service])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn keychain_item_exists(_service: &str) -> bool {
    false
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::collections::{HashMap, HashSet};
    use std::os::unix::fs::PermissionsExt;

    struct Fixture {
        _root: tempfile::TempDir,
        home: PathBuf,
        bin: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let home = root.path().join("home");
            let bin = root.path().join("bin");
            std::fs::create_dir_all(&home).unwrap();
            std::fs::create_dir_all(&bin).unwrap();
            Fixture { _root: root, home, bin }
        }
        fn stub(&self, dir: &Path, name: &str) {
            std::fs::create_dir_all(dir).unwrap();
            let path = dir.join(name);
            // A stub that would make noise if detection ever ran it.
            std::fs::write(&path, "#!/bin/sh\necho ran >&2; exit 99\n").unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        fn file(&self, rel: &str, body: &str) {
            let path = self.home.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, body).unwrap();
        }
        fn detect(&self, env: HashMap<&str, &str>, keychain: HashSet<String>) -> Vec<DetectedAgent> {
            let env = move |k: &str| env.get(k).map(|v| v.to_string());
            let keychain = move |s: &str| keychain.contains(s);
            let probe = Probe {
                home: self.home.clone(),
                dirs: vec![self.bin.clone(), self.home.join(".opencode/bin")],
                env: &env,
                keychain: &keychain,
                host_resolves: &|_| None,
            };
            detect_with(&probe)
        }
    }

    fn by_id<'a>(rows: &'a [DetectedAgent], id: &str) -> Option<&'a DetectedAgent> {
        rows.iter().find(|r| r.id == id)
    }

    #[test]
    fn nothing_installed_means_no_rows_even_with_auth_files() {
        let f = Fixture::new();
        f.file(".codex/auth.json", "{}");
        f.file(".claude/.credentials.json", "{}");
        f.file(".gemini/oauth_creds.json", "{}");
        // A non-executable file named like an agent doesn't count.
        std::fs::write(f.bin.join("codex"), "not executable").unwrap();
        assert!(f.detect(HashMap::new(), HashSet::new()).is_empty());
    }

    #[test]
    fn signed_in_and_needs_sign_in_per_agent() {
        let f = Fixture::new();
        for name in ["claude", "codex", "gemini"] {
            f.stub(&f.bin, name);
        }
        f.stub(&f.home.join(".opencode/bin"), "opencode");
        let rows = f.detect(HashMap::new(), HashSet::new());
        let ids: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["claude", "codex", "gemini", "opencode"]);
        assert!(rows.iter().all(|r| r.status == AgentStatus::NeedsSignIn), "{rows:#?}");

        f.file(".codex/auth.json", "{\"tokens\":\"secret-codex\"}");
        f.file(".gemini/oauth_creds.json", "{}");
        f.file(".local/share/opencode/auth.json", "{}");
        f.file(".claude/.credentials.json", "{\"secret\":\"secret-claude\"}");
        let rows = f.detect(HashMap::new(), HashSet::new());
        assert!(rows.iter().all(|r| r.status == AgentStatus::SignedIn), "{rows:#?}");

        let codex = by_id(&rows, "codex").unwrap();
        assert_eq!((codex.command.as_str(), codex.args.as_slice()), (f.bin.join("codex").to_str().unwrap(), &["app-server".to_owned()][..]));
        assert_eq!(by_id(&rows, "opencode").unwrap().args, ["acp"]);
        assert_eq!(by_id(&rows, "gemini").unwrap().args, ["--experimental-acp"]);
        let claude = by_id(&rows, "claude").unwrap();
        assert!(claude.args.is_empty() && claude.profile.is_none());
        let json = serde_json::to_string(&rows).unwrap();
        assert!(!json.contains("secret-"), "no credential content in rows: {json}");
        assert!(json.contains("\"status\":\"signedIn\"") && json.contains("\"binaryPath\""));
    }

    #[test]
    fn env_and_config_evidence() {
        let f = Fixture::new();
        f.stub(&f.bin, "gemini");
        f.stub(&f.bin, "opencode");
        f.stub(&f.bin, "codex");
        // Gemini signs in through an API key; OpenCode has only a config.
        f.file(".config/opencode/opencode.jsonc", "{}");
        let codex_home = f.home.join("elsewhere/codex");
        f.file("elsewhere/codex/auth.json", "{}");
        let rows = f.detect(
            HashMap::from([("GEMINI_API_KEY", "g"), ("CODEX_HOME", codex_home.to_str().unwrap())]),
            HashSet::new(),
        );
        assert_eq!(by_id(&rows, "gemini").unwrap().status, AgentStatus::SignedIn);
        assert_eq!(by_id(&rows, "opencode").unwrap().status, AgentStatus::Installed);
        assert_eq!(by_id(&rows, "codex").unwrap().status, AgentStatus::SignedIn);
    }

    #[test]
    fn claude_profiles_with_credentials_become_their_own_rows() {
        let f = Fixture::new();
        f.stub(&f.bin, "claude");
        f.file(".claude.json", r#"{"oauthAccount":{"emailAddress":"a@b.c"}}"#);
        f.file(".claude-naga/.claude.json", r#"{"oauthAccount":{"accountUuid":"x"}}"#);
        f.file(".claude-work/.credentials.json", "{}");
        f.file(".claude-empty/.claude.json", r#"{"numStartups":3}"#);
        f.file(".claude-kc/settings.json", "{}");
        f.file(".claude-notadir", "file");
        let kc_dir = f.home.join(".claude-kc");
        let keychain = HashSet::from([claude_keychain_service(kc_dir.to_str().unwrap())]);
        let rows = f.detect(HashMap::new(), keychain);
        let ids: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["claude", "claude:kc", "claude:naga", "claude:work"]);
        assert_eq!(rows[0].status, AgentStatus::SignedIn, "~/.claude.json oauthAccount");
        let naga = by_id(&rows, "claude:naga").unwrap();
        assert_eq!(naga.name, "Claude Code · naga");
        assert_eq!(
            naga.profile,
            Some(("CLAUDE_CONFIG_DIR".into(), f.home.join(".claude-naga").to_str().unwrap().into()))
        );
        assert!(rows.iter().all(|r| r.command == f.bin.join("claude").to_str().unwrap()));
    }

    #[test]
    fn default_claude_keychain_probe_decides_sign_in() {
        let f = Fixture::new();
        f.stub(&f.bin, "claude");
        let out = f.detect(HashMap::new(), HashSet::new());
        assert_eq!(out[0].status, AgentStatus::NeedsSignIn);
        let out = f.detect(HashMap::new(), HashSet::from([CLAUDE_KEYCHAIN_SERVICE.to_owned()]));
        assert_eq!(out[0].status, AgentStatus::SignedIn);
    }

    #[test]
    fn keychain_service_matches_claude_codes_hash() {
        // sha256("/Users/a/.claude-naga")[..8], computed independently with `shasum -a 256`.
        let expected = {
            let d = Sha256::digest(b"/Users/a/.claude-naga");
            format!("Claude Code-credentials-{:02x}{:02x}{:02x}{:02x}", d[0], d[1], d[2], d[3])
        };
        assert_eq!(claude_keychain_service("/Users/a/.claude-naga"), expected);
        assert_eq!(claude_keychain_service("/x").len(), "Claude Code-credentials-".len() + 8);
    }

    #[test]
    fn host_resolvable_names_launch_bare() {
        let f = Fixture::new();
        f.stub(&f.bin, "codex");
        let env = |_: &str| None;
        let probe = Probe {
            home: f.home.clone(),
            dirs: vec![f.bin.clone()],
            env: &env,
            keychain: &|_| false,
            host_resolves: &|name| Some(PathBuf::from("/opt/homebrew/bin").join(name)),
        };
        let rows = detect_with(&probe);
        assert_eq!(rows[0].command, "codex");
        assert_eq!(rows[0].binary_path, "/opt/homebrew/bin/codex");
    }
}
