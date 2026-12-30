//! Owned cloudflared connector. Quick tunnels do not support SSE; named tunnels
//! support HTTP, WebSocket and SSE, subject to the account's ingress settings.
//! Named-token ingress must target the dedicated, stable localhost origin port.
//! `--edge` and the local provisioning proxy cover data-plane/provisioning DNS;
//! cloudflared's ancillary management/feature lookups may still use system DNS.

use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::collections::{HashSet, VecDeque};
use std::io::{Read, Write};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

#[path = "bootstrap.rs"]
mod bootstrap;
pub use bootstrap::ensure_cloudflared;

const MAX_LINE: usize = 8192;
const LOG_LINES: usize = 64;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(90);
/// The supervisor sleeps until an exit, a phase change, a stop, a retry or the connect deadline wakes it; this only
/// bounds how stale it can get if a wake were ever lost (on Windows, which has no exit watcher, it is the poll).
const SUPERVISE_BACKSTOP: Duration = Duration::from_secs(if cfg!(unix) { 5 } else { 1 });
/// How long the connector must stay connected before its restart budget refills; shortened so tests can cross it.
/// How long a link that worked before waits between tries, once the quick ones are used up. An outage can last hours, and the
/// person may be away from this computer: that is what the link is for.
const LONG_RETRY: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(60) };
const STABLE_AFTER: Duration = if cfg!(test) {
    Duration::from_millis(300)
} else {
    Duration::from_secs(60)
};

#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TunnelProtocol {
    Auto,
    Quic,
    #[default]
    Http2,
}

impl TunnelProtocol {
    fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Quic => "quic",
            Self::Http2 => "http2",
        }
    }
}

// Intentionally no Debug/Serialize: credentials are write-only.
pub enum TunnelMode {
    Quick,
    Named { token: String, public_url: String },
}

pub struct TunnelConfig {
    pub binary: PathBuf,
    pub profile_dir: PathBuf,
    pub origin_port: u16,
    pub protocol: TunnelProtocol,
    pub mode: TunnelMode,
    /// Resolve region1/region2.v2.argotunnel.com with the scoped DNS engine.
    pub edge_addrs: Vec<SocketAddr>,
    /// Owned by the parent; keep its provisioning server alive with the tunnel.
    pub quick_service: Option<SocketAddr>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TunnelPhase {
    Starting,
    Running,
    Reconnecting,
    Stopped,
    Failed,
}

impl TunnelPhase {
    /// The connector is up or coming up (not stopped or failed).
    pub fn is_up(self) -> bool {
        matches!(
            self,
            TunnelPhase::Starting | TunnelPhase::Running | TunnelPhase::Reconnecting
        )
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelSnapshot {
    pub phase: TunnelPhase,
    pub public_url: Option<String>,
    pub pid: Option<u32>,
    pub logs: Vec<String>,
    pub error: Option<String>,
    pub supports_sse: bool,
}

struct State {
    view: TunnelSnapshot,
    connected: HashSet<u64>,
    logs: VecDeque<String>,
    secret: Zeroizing<String>,
    origin: String,
    wake: Arc<Wake>,
}

/// Wakes the supervisor thread when something it acts on happens (the child exited, the phase or address changed,
/// the manager stopped), and tells the relay's status loop, once it listens, that the tunnel's status moved.
#[derive(Default)]
struct Wake {
    pending: Mutex<bool>,
    ready: Condvar,
    status: OnceLock<Arc<tokio::sync::Notify>>,
    /// Tests only: how many times the supervisor woke.
    #[cfg(test)]
    wakes: std::sync::atomic::AtomicU64,
}

impl Wake {
    fn signal(&self) {
        *self.pending.lock().unwrap() = true;
        self.ready.notify_one();
        if let Some(status) = self.status.get() {
            status.notify_one();
        }
    }

    /// Sleep until signalled or `timeout`; holds no lock but its own while asleep.
    fn wait(&self, timeout: Duration) {
        let pending = self.pending.lock().unwrap();
        let (mut pending, _) = self
            .ready
            .wait_timeout_while(pending, timeout, |p| !*p)
            .unwrap();
        *pending = false;
    }
}

/// Block, holding no lock, until `pid` exits; leave it for `Child::try_wait` to reap, then wake the supervisor.
#[cfg(unix)]
fn watch_exit(pid: u32, wake: std::sync::Weak<Wake>) {
    // If the thread cannot start, the supervisor's backstop still notices the exit.
    let _ = std::thread::Builder::new()
        .name("relay-exit".into())
        .spawn(move || {
            loop {
                // SAFETY: waitid only writes the zeroed siginfo_t it is given; WNOWAIT leaves the child unreaped.
                let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
                let r = unsafe {
                    libc::waitid(
                        libc::P_PID,
                        pid as libc::id_t,
                        &mut info,
                        libc::WEXITED | libc::WNOWAIT,
                    )
                };
                if r == 0 || std::io::Error::last_os_error().raw_os_error() != Some(libc::EINTR) {
                    break;
                }
            }
            if let Some(wake) = wake.upgrade() {
                wake.signal();
            }
        });
}

#[cfg(not(unix))]
fn watch_exit(_pid: u32, _wake: std::sync::Weak<Wake>) {}

pub struct TunnelManager {
    child: Arc<Mutex<Child>>,
    state: Arc<Mutex<State>>,
    run_dir: PathBuf,
}

impl TunnelManager {
    /// Returns in Starting state. Only a registered edge connection means Running.
    pub async fn start(config: TunnelConfig) -> Result<Self> {
        if config.origin_port == 0 {
            bail!("tunnel origin port must be bound before starting");
        }
        if config
            .quick_service
            .is_some_and(|a| !a.ip().is_loopback() || a.port() == 0)
        {
            bail!("quick provisioning service must be a bound loopback address");
        }
        if config
            .edge_addrs
            .iter()
            .any(|a| a.port() != 7844 || a.ip().is_unspecified() || a.ip().is_loopback())
        {
            bail!("edge addresses must be resolved public connector endpoints on port 7844");
        }
        let (secret, public_url, supports_sse) = match &config.mode {
            TunnelMode::Quick => (String::new(), None, false),
            TunnelMode::Named { token, public_url } => {
                if token.trim().is_empty()
                    || token.len() > 16 * 1024
                    || token.contains(['\n', '\r', '\0'])
                {
                    bail!("invalid named tunnel token");
                }
                (token.clone(), Some(validate_public_url(public_url)?), true)
            }
        };
        let root = config.profile_dir.join("relay");
        private_dir(&root)?;
        let run_dir = root.join(format!("connector-{:016x}", rand::random::<u64>()));
        private_dir(&run_dir)?;
        let result = (|| -> Result<Self> {
            let config_path = run_dir.join("config.yml");
            private_file(&config_path, b"{}\n")?;
            let origin = format!("http://127.0.0.1:{}", config.origin_port);
            let mut command = command_for(&config, &config_path, &origin)?;
            let mut child = command.spawn().context("start cloudflared connector")?;
            let stdout = child.stdout.take().expect("piped stdout");
            let stderr = child.stderr.take().expect("piped stderr");
            let state = Arc::new(Mutex::new(State {
                view: TunnelSnapshot {
                    phase: TunnelPhase::Starting,
                    public_url,
                    pid: Some(child.id()),
                    logs: vec![],
                    error: None,
                    supports_sse,
                },
                connected: HashSet::new(),
                logs: VecDeque::new(),
                secret: Zeroizing::new(secret),
                origin,
                wake: Arc::default(),
            }));
            let wake = state.lock().unwrap().wake.clone();
            watch_exit(child.id(), Arc::downgrade(&wake));
            let manager = Self {
                child: Arc::new(Mutex::new(child)),
                state: state.clone(),
                run_dir: run_dir.clone(),
            };
            // If a thread cannot start, manager's Drop still kills and reaps the child.
            for reader in [Box::new(stdout) as Box<dyn Read + Send>, Box::new(stderr)] {
                let state = state.clone();
                std::thread::Builder::new()
                    .name("relay-log".into())
                    .spawn(move || read_logs(reader, state))?;
            }
            let child = Arc::downgrade(&manager.child);
            let state = Arc::downgrade(&manager.state);
            std::thread::Builder::new()
                .name("relay-watch".into())
                .spawn(move || supervise(child, state, wake, command))?;
            Ok(manager)
        })();
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&run_dir);
        }
        result
    }

    /// Notify `status` whenever the phase or public address changes (the relay's status loop waits on it).
    pub fn notify_status(&self, status: Arc<tokio::sync::Notify>) {
        let _ = self.state.lock().unwrap().wake.status.set(status);
    }

    pub fn snapshot(&self) -> TunnelSnapshot {
        let state = self.observed();
        let mut view = state.view.clone();
        view.logs = state.logs.iter().cloned().collect();
        view
    }

    /// Phase and public address without copying the log tail, for the relay's 250 ms timer and route checks.
    pub fn status(&self) -> (TunnelPhase, Option<String>) {
        let state = self.observed();
        (state.view.phase, state.view.public_url.clone())
    }

    /// Hot-path public URL read for `gateway::guard`: skips `child.try_wait()` (`waitpid` syscall) and the
    /// `child` mutex because `supervise()` watches process exit continuously and updates `state.view.phase`.
    pub fn public_url_fast(&self) -> Option<String> {
        let state = self.state.lock().unwrap();
        state.view.phase.is_up().then(|| state.view.public_url.clone()).flatten()
    }

    fn observed(&self) -> std::sync::MutexGuard<'_, State> {
        // Observe exit on every read: a dead process must never report Running.
        let mut child = self.child.lock().unwrap();
        let mut state = self.state.lock().unwrap();
        if state.view.phase.is_up() {
            if let Ok(Some(status)) = child.try_wait() {
                state.view.phase = TunnelPhase::Reconnecting;
                state.view.pid = None;
                state.view.error = Some(format!("cloudflared exited ({status}); reconnecting"));
                state.wake.signal();
            }
        }
        state
    }

    pub async fn stop(&mut self) -> Result<()> {
        let child = self.child.clone();
        let state = self.state.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            let mut child = child.lock().unwrap();
            kill_wait(&mut child)?;
            let mut state = state.lock().unwrap();
            state.view.phase = TunnelPhase::Stopped;
            state.view.pid = None;
            state.connected.clear();
            state.wake.signal();
            Ok(())
        })
        .await??;
        Ok(())
    }
}

impl Drop for TunnelManager {
    fn drop(&mut self) {
        // std::process::Child does not kill on drop; do both even without a Tokio runtime.
        let _ = kill_wait(&mut self.child.lock().unwrap());
        let mut state = self.state.lock().unwrap();
        state.view.phase = TunnelPhase::Stopped;
        state.view.pid = None;
        state.wake.signal();
        let _ = std::fs::remove_dir_all(&self.run_dir);
    }
}

/// The supervisor: restarts an exited connector (up to 3 times in a row, backing off), fails one that never connects
/// or keeps exiting before it ever connected (one that did connect is tried again every [`LONG_RETRY`]), and kills the child once the phase is stopped or failed. A
/// connection that stays up for [`STABLE_AFTER`] refills the restart budget. It sleeps until woken; it never holds the
/// child or state lock while it waits or while it spawns.
fn supervise(
    child: std::sync::Weak<Mutex<Child>>,
    state: std::sync::Weak<Mutex<State>>,
    wake: Arc<Wake>,
    mut command: Command,
) {
    let mut started = Instant::now();
    let mut restarts = 0u32;
    let mut retry_at: Option<Instant> = None;
    let mut running_since: Option<Instant> = None;
    let mut worked = false;
    // `None`: look again at once (a decision above changed what to do next).
    let mut sleep = Some(SUPERVISE_BACKSTOP);
    loop {
        if let Some(timeout) = sleep {
            wake.wait(timeout);
        }
        #[cfg(test)]
        wake.wakes
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (Some(child), Some(state)) = (child.upgrade(), state.upgrade()) else {
            break;
        };
        let mut respawn = false;
        {
            let mut child = child.lock().unwrap();
            let mut state = state.lock().unwrap();
            let before = (state.view.phase, state.view.public_url.is_some());
            if matches!(state.view.phase, TunnelPhase::Stopped | TunnelPhase::Failed) {
                // Kill without waiting under the lock: the exit wakes this thread again to reap it.
                let _ = child.kill();
                if !matches!(child.try_wait(), Ok(None)) {
                    state.view.pid = None;
                    break;
                }
                sleep = Some(SUPERVISE_BACKSTOP);
                continue;
            }
            // A connection that held for STABLE_AFTER earns the whole budget back, before any exit is counted.
            if state.view.phase == TunnelPhase::Running {
                worked = true;
                let since = *running_since.get_or_insert_with(Instant::now);
                if since.elapsed() >= STABLE_AFTER {
                    restarts = 0;
                    retry_at = None;
                }
            } else {
                running_since = None;
            }
            match child.try_wait() {
                Ok(Some(status)) => {
                    state.view.pid = None;
                    if restarts >= 3 && !worked {
                        state.view.phase = TunnelPhase::Failed;
                        state.view.error = Some(format!("cloudflared exited ({status}); restart limit reached. Start Relay again."));
                        state.wake.signal();
                        break;
                    }
                    state.view.phase = TunnelPhase::Reconnecting;
                    state.connected.clear();
                    let wait = if restarts >= 3 { LONG_RETRY } else { Duration::from_secs(1 << restarts) };
                    let due = *retry_at.get_or_insert_with(|| Instant::now() + wait);
                    if Instant::now() >= due {
                        restarts = restarts.saturating_add(1);
                        retry_at = None;
                        respawn = true;
                    }
                }
                Err(_) => {
                    state.view.phase = TunnelPhase::Failed;
                    state.view.error = Some("could not observe cloudflared process".into());
                }
                Ok(None) => {}
            }
            if state.view.phase == TunnelPhase::Starting && started.elapsed() > CONNECT_TIMEOUT {
                if worked {
                    // Its exit wakes this thread, which starts the next one in its turn.
                    let _ = child.kill();
                    state.view.phase = TunnelPhase::Reconnecting;
                } else {
                    state.view.phase = TunnelPhase::Failed;
                    state.view.error = Some("cloudflared did not connect within 90 seconds".into());
                }
            }
            if (state.view.phase, state.view.public_url.is_some()) != before {
                state.wake.signal();
            }
            let now = Instant::now();
            let mut next = SUPERVISE_BACKSTOP;
            if let Some(due) = retry_at {
                next = next.min(due.saturating_duration_since(now));
            }
            if state.view.phase == TunnelPhase::Starting {
                next = next.min((started + CONNECT_TIMEOUT).saturating_duration_since(now));
            }
            // Refill on time, so a later drop to Reconnecting and exit still finds the full budget.
            if let (Some(since), true) = (running_since, restarts > 0) {
                next = next.min((since + STABLE_AFTER).saturating_duration_since(now));
            }
            sleep =
                (!respawn && !matches!(state.view.phase, TunnelPhase::Failed) && !next.is_zero())
                    .then_some(next);
        }
        if !respawn {
            continue;
        }
        // Spawn with no lock held; the new child replaces the old one only if nothing stopped the tunnel meanwhile.
        match command.spawn() {
            Ok(mut next) => {
                let readers = [
                    next.stdout
                        .take()
                        .map(|r| Box::new(r) as Box<dyn Read + Send>),
                    next.stderr
                        .take()
                        .map(|r| Box::new(r) as Box<dyn Read + Send>),
                ];
                let pid = next.id();
                let mut held = child.lock().unwrap();
                let mut shared = state.lock().unwrap();
                if matches!(
                    shared.view.phase,
                    TunnelPhase::Stopped | TunnelPhase::Failed
                ) {
                    drop((held, shared));
                    let _ = kill_wait(&mut next);
                    continue;
                }
                shared.view.pid = Some(pid);
                shared.view.phase = TunnelPhase::Starting;
                shared.view.error = Some(match restarts {
                    1..=3 => format!("Reconnecting, attempt {restarts} of 3"),
                    _ => "This computer could not be reached. Mini tries again every minute.".into(),
                });
                if !shared.view.supports_sse {
                    // Every run of a quick tunnel has an address of its own: the one from before leads nowhere now.
                    shared.view.public_url = None;
                }
                shared.wake.signal();
                *held = next;
                drop((held, shared));
                started = Instant::now();
                watch_exit(pid, Arc::downgrade(&wake));
                for reader in readers.into_iter().flatten() {
                    let state = state.clone();
                    let _ = std::thread::Builder::new()
                        .name("relay-log".into())
                        .spawn(move || read_logs(reader, state));
                }
            }
            Err(error) => {
                state.lock().unwrap().view.error =
                    Some(format!("Could not restart cloudflared: {error}"));
            }
        }
    }
}

fn kill_wait(child: &mut Child) -> std::io::Result<()> {
    if child.try_wait()?.is_none() {
        child.kill()?;
    }
    child.wait()?;
    Ok(())
}

fn command_for(config: &TunnelConfig, config_path: &Path, origin: &str) -> Result<Command> {
    let mut command = super::sandbox::command(config)?;
    command.env_clear();
    for name in [
        "PATH",
        "SystemRoot",
        "WINDIR",
        "TEMP",
        "TMP",
        "TMPDIR",
        "LANG",
    ] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command.env("HOME", config_path.parent().unwrap());
    // Connectivity prechecks duplicate our scoped probes and flood useful logs.
    // An environment option is harmless on older connectors without prechecks.
    command.env("TUNNEL_NO_PRECHECKS", "true");
    command.args(["tunnel", "--config"]).arg(config_path).args([
        "--no-autoupdate",
        "--loglevel",
        "info",
        "--output",
        "json",
        "--protocol",
        config.protocol.as_str(),
        "--retries",
        "2",
        // This separate retry budget gates Auto's QUIC -> HTTP/2 fallback.
        // The default eight edge retries can exhaust our startup deadline.
        "--max-edge-addr-retries",
        "1",
        "--metrics",
        "127.0.0.1:0",
    ]);
    for addr in &config.edge_addrs {
        command.arg("--edge").arg(addr.to_string());
    }
    match &config.mode {
        TunnelMode::Quick => {
            if let Some(addr) = config.quick_service {
                command.arg("--quick-service").arg(format!("http://{addr}"));
            }
            command.args(["--url", origin]);
        }
        TunnelMode::Named { token, .. } => {
            command
                .args(["run", "--url", origin])
                .env("TUNNEL_TOKEN", token);
        }
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    Ok(command)
}

fn read_logs(mut reader: impl Read, state: Arc<Mutex<State>>) {
    let mut chunk = [0; 4096];
    let mut line = Vec::new();
    let mut oversized = false;
    loop {
        match reader.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                for byte in &chunk[..n] {
                    if *byte == b'\n' {
                        if !oversized {
                            observe(&state, &line);
                        }
                        line.clear();
                        oversized = false;
                    } else if line.len() < MAX_LINE {
                        line.push(*byte);
                    } else {
                        oversized = true;
                    }
                }
            }
        }
    }
    if !oversized && !line.is_empty() {
        observe(&state, &line);
    }
}

/// [`observe_line`], waking the supervisor and the relay when the line moved the phase or the public address.
fn observe(state: &Mutex<State>, line: &[u8]) {
    let mut state = state.lock().unwrap();
    let before = (state.view.phase, state.view.public_url.is_some());
    observe_line(&mut state, &String::from_utf8_lossy(line));
    if (state.view.phase, state.view.public_url.is_some()) != before {
        state.wake.signal();
    }
}

fn observe_line(state: &mut State, line: &str) {
    let value = serde_json::from_str::<serde_json::Value>(line).ok();
    let message = value
        .as_ref()
        .and_then(|v| v.get("message")?.as_str())
        .unwrap_or(line);
    if !matches!(state.view.phase, TunnelPhase::Failed | TunnelPhase::Stopped) {
        if !state.view.supports_sse && state.view.public_url.is_none() {
            state.view.public_url = parse_quick_url(message);
        }
        if let Some(index) = value.as_ref().and_then(|v| v.get("connIndex")?.as_u64()) {
            if message == "Registered tunnel connection" {
                state.connected.insert(index);
            } else if message == "Connection terminated"
                || message.starts_with("Retrying connection")
                || message == "Unregistered tunnel connection"
            {
                state.connected.remove(&index);
            }
            if !state.connected.is_empty() {
                state.view.phase = TunnelPhase::Running;
                state.view.error = None;
            } else if state.view.phase == TunnelPhase::Running {
                state.view.phase = TunnelPhase::Reconnecting;
            }
        }
        // Remote-managed tokens can override --url. Refuse routes to other local services.
        if message == "Updated to new configuration" {
            if let Some(config) = value
                .as_ref()
                .and_then(|v| v.get("config")?.as_str())
                .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
            {
                if config
                    .get("ingress")
                    .and_then(|v| v.as_array())
                    .is_some_and(|rules| {
                        rules.iter().any(|rule| {
                            rule.get("service")
                                .and_then(|s| s.as_str())
                                .is_some_and(|s| {
                                    s != state.origin && !s.starts_with("http_status:")
                                })
                        })
                    })
                {
                    state.view.phase = TunnelPhase::Failed;
                    state.view.error =
                        Some(format!("named tunnel ingress must target {}", state.origin));
                }
            }
        }
    }
    let detail = value
        .as_ref()
        .and_then(|v| v.get("error"))
        .and_then(|v| v.as_str());
    let log = scrub(
        &detail
            .map(|e| format!("{message}: {e}"))
            .unwrap_or_else(|| message.to_string()),
        &state.secret,
    );
    if !log.is_empty() && message != "precheck" {
        tracing::info!(message = %log, "relay connector");
        if state.logs.len() == LOG_LINES {
            state.logs.pop_front();
        }
        state.logs.push_back(log);
    }
}

pub(super) fn scrub(line: &str, secret: &str) -> String {
    let mut line = if secret.is_empty() {
        line.to_string()
    } else {
        line.replace(secret, "[redacted]")
    };
    let lower = line.to_ascii_lowercase();
    if [
        "token",
        "secret",
        "authorization",
        "credential",
        "cookie",
        "bearer",
        "settings:",
        "environment",
        "configuration",
        "password",
        "?",
    ]
    .iter()
    .any(|word| lower.contains(word))
    {
        return "[sensitive connector log omitted]".into();
    }
    line.retain(|c| !c.is_control() || c == '\t');
    line.chars().take(1024).collect()
}

fn parse_quick_url(message: &str) -> Option<String> {
    message
        .split(|c: char| c.is_whitespace() || "|\"'()<>".contains(c))
        .filter_map(|s| validate_public_url(s).ok())
        .find(|s| {
            let host = s.strip_prefix("https://").unwrap();
            host.strip_suffix(".trycloudflare.com")
                .is_some_and(|prefix| {
                    !prefix.is_empty()
                        && !prefix.starts_with('-')
                        && !prefix.ends_with('-')
                        && prefix
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
                })
        })
}

fn validate_public_url(input: &str) -> Result<String> {
    let url: reqwest::Url = input.parse().context("invalid public tunnel URL")?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || url.port().is_some()
    {
        bail!(
            "public tunnel URL must be an HTTPS hostname without credentials, path, query or port"
        );
    }
    let host = url
        .host_str()
        .context("public tunnel URL needs a hostname")?;
    if host.parse::<std::net::IpAddr>().is_ok() || !host.contains('.') {
        bail!("public tunnel URL needs a DNS hostname");
    }
    Ok(format!("https://{host}"))
}

fn private_dir(path: &Path) -> Result<()> {
    std::fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn private_file(path: &Path, contents: &[u8]) -> Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(contents)?;
    Ok(())
}

#[cfg(test)]
#[path = "tunnel_tests.rs"]
mod tests;
