//! Lifecycle of a portal process started by this host.
use serde::{Deserialize, Serialize};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    process::{Child, Command},
    sync::Mutex,
};

use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOptions {
    pub listen: Option<String>,
    pub data_dir: Option<PathBuf>,
    pub seed_demo: Option<bool>,
}
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DemoLogin {
    pub email: String,
    pub role: String,
    /// `None` when the account already existed and its password was not changed.
    pub password: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    running: bool,
    listen_url: Option<String>,
    data_dir: PathBuf,
    pid: Option<u32>,
    last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    setup_code: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    demo_accounts: Vec<DemoLogin>,
}
const DEMO_HEADER: &str = "Mini portal demo accounts";

/// One line of the `--seed-demo` table: `  email  role  password`. A password of
/// `(unchanged…` means the account already existed.
fn parse_demo_line(line: &str) -> Option<DemoLogin> {
    if !line.starts_with(' ') {
        return None;
    }
    let (email, after) = line.trim().split_once(char::is_whitespace)?;
    let (role, rest) = after.trim_start().split_once(char::is_whitespace)?;
    let rest = rest.trim();
    if !email.contains('@') || role.is_empty() || rest.is_empty() {
        return None;
    }
    Some(DemoLogin {
        email: email.to_string(),
        role: role.to_string(),
        password: if rest.starts_with("(unchanged") { None } else { Some(rest.to_string()) },
    })
}

struct Inner {
    child: Option<Child>,
    listen_url: Option<String>,
    data_dir: PathBuf,
    last_error: Option<String>,
    setup_code: Arc<std::sync::Mutex<Option<String>>>,
    demo_accounts: Arc<std::sync::Mutex<Vec<DemoLogin>>>,
}
pub struct LocalPortal {
    inner: Mutex<Inner>,
    home: PathBuf,
    profile: PathBuf,
    executable: Option<PathBuf>,
    /// The portal exits when this host does, however the host ends (see `personal`).
    exits_with_host: bool,
}
/// The personal portal's usual loopback port. Another free port is used when it is taken.
const PERSONAL_PORT: u16 = 7421;

impl LocalPortal {
    pub fn new(profile: &Path) -> Self {
        Self::at(profile, "portal", false)
    }
    /// The portal behind personal workspaces. It has its own data directory, so a team portal started on this computer
    /// (`new`) keeps its own accounts and setup code, and it never outlives the host.
    pub fn personal(profile: &Path) -> Self {
        Self::at(profile, "portal-personal", true)
    }
    fn at(profile: &Path, dir: &str, exits_with_host: bool) -> Self {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| profile.to_path_buf());
        Self {
            inner: Mutex::new(Inner {
                child: None,
                listen_url: None,
                data_dir: profile.join(dir),
                last_error: None,
                setup_code: Arc::new(std::sync::Mutex::new(None)),
                demo_accounts: Arc::new(std::sync::Mutex::new(Vec::new())),
            }),
            home,
            profile: profile.to_path_buf(),
            executable: None,
            exits_with_host,
        }
    }
    pub fn with_executable(mut self, executable: PathBuf) -> Self {
        self.executable = Some(executable);
        self
    }
    fn snapshot(inner: &mut Inner) -> Status {
        if let Some(child) = inner.child.as_mut() {
            if let Ok(Some(exit)) = child.try_wait() {
                inner.last_error = Some(format!("Portal exited: {exit}"));
                inner.child = None;
                inner.listen_url = None;
            }
        }
        let running = inner.child.is_some();
        let setup_code = if running {
            inner.setup_code.lock().ok().and_then(|g| g.clone())
        } else {
            None
        };
        Status {
            running,
            listen_url: inner.listen_url.clone(),
            data_dir: inner.data_dir.clone(),
            pid: inner.child.as_ref().and_then(Child::id),
            last_error: inner.last_error.clone(),
            setup_code,
            // Passwords are shown once: only the response to `start` carries them.
            demo_accounts: Vec::new(),
        }
    }
    pub async fn status(&self) -> Status {
        Self::snapshot(&mut *self.inner.lock().await)
    }
    pub async fn stop(&self) -> Status {
        let mut inner = self.inner.lock().await;
        if let Some(mut child) = inner.child.take() {
            #[cfg(unix)]
            if let Some(pid) = child.id() {
                unsafe {
                    libc::kill(pid as i32, libc::SIGINT);
                }
            }
            #[cfg(not(unix))]
            let _ = child.start_kill();
            if tokio::time::timeout(Duration::from_secs(3), child.wait())
                .await
                .is_err()
            {
                let _ = child.kill().await;
                let _ = child.wait().await;
            }
        }
        inner.listen_url = None;
        inner.last_error = None;
        if let Ok(mut g) = inner.setup_code.lock() {
            *g = None;
        }
        Self::snapshot(&mut inner)
    }
    /// Starts the personal portal unless it is running, on `PERSONAL_PORT` or on a free port when that one is taken.
    pub async fn start_personal(&self) -> Result<Status, String> {
        let status = self.status().await;
        if status.running {
            return Ok(status);
        }
        let loopback = std::net::Ipv4Addr::LOCALHOST;
        let listen = std::net::TcpListener::bind((loopback, PERSONAL_PORT))
            .or_else(|_| std::net::TcpListener::bind((loopback, 0)))
            .and_then(|free| free.local_addr())
            .map_err(|_| "No free loopback port for the personal portal".to_owned())?;
        let options = StartOptions { listen: Some(listen.to_string()), ..Default::default() };
        self.start(options).await
    }
    pub async fn start(&self, options: StartOptions) -> Result<Status, String> {
        let mut inner = self.inner.lock().await;
        if Self::snapshot(&mut inner).running {
            return Ok(Self::snapshot(&mut inner));
        }
        let addr: SocketAddr = options
            .listen
            .as_deref()
            .unwrap_or("127.0.0.1:7420")
            .parse()
            .map_err(|_| "listen must be a loopback IP address and port".to_owned())?;
        if !addr.ip().is_loopback() || addr.port() == 0 {
            return Err("listen must be a loopback address with a nonzero port".into());
        }
        let available = std::net::TcpListener::bind(addr)
            .map_err(|_| "listen address is already in use".to_owned())?;
        drop(available);
        // A demo seeds an Acme org, so by default it gets its own data dir and never touches real team data.
        let wants_demo_dir = options.seed_demo.unwrap_or(false);
        let path = options.data_dir.unwrap_or_else(|| {
            if wants_demo_dir { self.profile.join("portal-demo") } else { inner.data_dir.clone() }
        });
        // Canonicalize the nearest existing ancestor to reject traversal and symlink escapes.
        let root = self
            .home
            .canonicalize()
            .map_err(|_| "Home directory is unavailable".to_owned())?;
        if !path.is_absolute()
            || path
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("dataDir must be an absolute path inside home".into());
        }
        let mut ancestor = path.as_path();
        while !ancestor.exists() {
            ancestor = ancestor.parent().ok_or("Invalid dataDir")?;
        }
        let resolved = ancestor.canonicalize().map_err(|_| "Invalid dataDir")?;
        let profile = self.profile.canonicalize().ok();
        if !resolved.starts_with(&root)
            && !profile.as_ref().is_some_and(|p| resolved.starts_with(p))
        {
            return Err("dataDir must be inside home".into());
        }
        let executable = match &self.executable {
            Some(path) => path.clone(),
            None => std::env::current_exe()
                .map_err(|_| "Cannot locate mini executable")?
                .with_file_name(if cfg!(windows) { "mini.exe" } else { "mini" }),
        };
        let mut command = Command::new(executable);
        command
            .arg("portal")
            .arg("--data")
            .arg(&path)
            .arg("--listen")
            .arg(addr.to_string())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        if self.exits_with_host {
            // The portal reads this pipe until it closes, which also happens when the host is killed.
            command.arg("--exit-with-parent").stdin(Stdio::piped());
        }
        if options.seed_demo.unwrap_or(false) {
            command.arg("--seed-demo");
        }
        let mut child = command.spawn().map_err(|e| {
            let message = format!("Could not start mini portal: {e}");
            inner.last_error = Some(message.clone());
            message
        })?;
        let code_slot = Arc::new(std::sync::Mutex::new(None));
        let demo_slot: Arc<std::sync::Mutex<Vec<DemoLogin>>> = Arc::new(std::sync::Mutex::new(Vec::new()));
        if let Some(stdout) = child.stdout.take() {
            let slot = Arc::clone(&code_slot);
            let demo = Arc::clone(&demo_slot);
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                let mut in_demo = false;
                while let Ok(Some(line)) = lines.next_line().await {
                    if line.starts_with(DEMO_HEADER) {
                        in_demo = true;
                        continue;
                    }
                    if in_demo {
                        match parse_demo_line(&line) {
                            Some(login) => {
                                if let Ok(mut g) = demo.lock() {
                                    g.push(login);
                                }
                                continue;
                            }
                            None => in_demo = false,
                        }
                    }
                    if let Some(rest) = line.trim().strip_prefix("Setup code:") {
                        let code = rest.trim();
                        if !code.is_empty() {
                            if let Ok(mut g) = slot.lock() {
                                *g = Some(code.to_string());
                            }
                        }
                    }
                }
            });
        }
        inner.setup_code = code_slot;
        inner.demo_accounts = Arc::clone(&demo_slot);
        let url = format!("http://{addr}");
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        loop {
            if let Ok(Some(exit)) = child.try_wait() {
                let message = format!("Portal exited before readiness: {exit}");
                inner.last_error = Some(message.clone());
                return Err(message);
            }
            let health = format!("{url}/portal/v1/health");
            let ready = tokio::task::spawn_blocking(move || {
                let agent: ureq::Agent = ureq::Agent::config_builder()
                    .proxy(None)
                    .max_redirects(0)
                    .timeout_global(Some(Duration::from_millis(200)))
                    .build()
                    .into();
                agent.get(&health).call().ok().is_some_and(|mut response| {
                    response.status().is_success()
                        && response
                            .body_mut()
                            .read_json::<serde_json::Value>()
                            .ok()
                            .is_some_and(|v| v["service"] == "mini-portal" && v["ok"] == true)
                })
            })
            .await
            .unwrap_or(false);
            if ready && child.try_wait().ok().flatten().is_none() {
                // Give stdout line reader a brief moment if setup code was printed right before bind.
                let wants_demo = options.seed_demo.unwrap_or(false);
                let printed = if wants_demo {
                    demo_slot.lock().is_ok_and(|g| !g.is_empty())
                } else {
                    inner.setup_code.lock().ok().and_then(|g| g.clone()).is_some()
                };
                if !printed {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                }
                inner.child = Some(child);
                inner.listen_url = Some(url);
                inner.data_dir = path;
                inner.last_error = None;
                let mut status = Self::snapshot(&mut inner);
                if wants_demo {
                    status.demo_accounts = demo_slot.lock().map(|g| g.clone()).unwrap_or_default();
                }
                return Ok(status);
            }
            if tokio::time::Instant::now() >= deadline {
                let _ = child.kill().await;
                let _ = child.wait().await;
                let message = "Portal did not become ready".to_owned();
                inner.last_error = Some(message.clone());
                return Err(message);
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

/// Keeps the personal portal running while the host runs and stops it with the host. A host built without one does nothing.
pub fn spawn(state: crate::state::S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        let Some(portal) = state.personal_portal.as_ref() else { return };
        // Failed tries in a row. The first retries come quickly: two hosts started together can ask for the same port.
        let mut failures = 0u32;
        // The portal process whose account is known to work; a restarted portal is checked again.
        let mut ready = None;
        loop {
            let result = match portal.start_personal().await {
                Ok(status) if status.pid == ready => Ok(()),
                Ok(status) => {
                    let url = status.listen_url.as_deref().unwrap_or_default();
                    let ensured = crate::portal::ensure_personal(&state, url, status.setup_code.as_deref()).await;
                    ensured.map(|()| ready = status.pid).map_err(|e| e.message)
                }
                Err(error) => Err(error),
            };
            match result {
                Ok(()) => failures = 0,
                Err(error) => {
                    // Logged once per outage, not on every retry.
                    if failures == 0 {
                        tracing::warn!(%error, "the personal portal is not ready; retrying");
                    }
                    failures += 1;
                }
            }
            let wait = if failures == 0 { 30 } else { (1u64 << failures.min(5)).min(30) };
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(wait)) => {}
                _ = stop.changed() => break,
            }
        }
        portal.stop().await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn real_seed_output_parses_into_logins() {
        use mini_portal::seed::{DemoAccount, DemoCredentials};
        let creds = DemoCredentials {
            org_id: "org".into(),
            accounts: vec![
                DemoAccount { email: "admin@acme.test".into(), name: "Acme Admin".into(), role: "operator".into(), password: Some("pw-one two".into()) },
                DemoAccount { email: "sara@acme.test".into(), name: "Sara".into(), role: "approver".into(), password: None },
            ],
        };
        let logins: Vec<DemoLogin> = creds.to_string().lines().filter_map(parse_demo_line).collect();
        assert_eq!(logins.len(), 2, "header must not parse, every account line must: {creds}");
        assert_eq!(logins[0], DemoLogin { email: "admin@acme.test".into(), role: "operator".into(), password: Some("pw-one two".into()) });
        assert_eq!(logins[1].password, None);
    }

    #[test]
    fn demo_table_lines_parse_into_logins() {
        let op = parse_demo_line("  priya@acme.test        operator   a1b2 c3d4").unwrap();
        assert_eq!(op, DemoLogin { email: "priya@acme.test".into(), role: "operator".into(), password: Some("a1b2 c3d4".into()) });
        let old = parse_demo_line("  sara@acme.test         approver   (unchanged: account already existed)").unwrap();
        assert_eq!(old.password, None);
    }

    #[test]
    fn other_lines_are_not_demo_rows() {
        assert!(parse_demo_line("").is_none());
        assert!(parse_demo_line("Setup code: ABCD-1234").is_none());
        assert!(parse_demo_line("  no-at-sign operator pw").is_none());
        assert!(parse_demo_line("  a@b.test operator").is_none());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_demo_start_returns_the_seeded_logins_once() {
        use std::os::unix::fs::PermissionsExt;
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let dir = tempfile::tempdir_in(&home).unwrap();
        // A stand-in for `mini portal --seed-demo`: print the table, then answer the health check.
        let script = dir.path().join("fake-mini");
        std::fs::write(
            &script,
            r#"#!/usr/bin/env python3
import sys, http.server
args = sys.argv
listen = args[args.index("--listen") + 1]
host, port = listen.rsplit(":", 1)
if "--seed-demo" in args:
    print("Mini portal demo accounts (passwords are shown once):", flush=True)
    print("  admin@acme.test        operator   pw-one", flush=True)
    print("  priya@acme.test        admin      (unchanged: account already existed)", flush=True)
    print("", flush=True)
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b'{"service":"mini-portal","ok":true}'
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a): pass
http.server.HTTPServer((host, int(port)), H).serve_forever()
"#,
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let portal = LocalPortal::new(dir.path()).with_executable(script);
        let started = portal
            .start(StartOptions { listen: Some(format!("127.0.0.1:{port}")), data_dir: None, seed_demo: Some(true) })
            .await
            .unwrap();
        let json = serde_json::to_value(&started).unwrap();
        assert!(json["dataDir"].as_str().unwrap().ends_with("portal-demo"), "a demo never seeds the real portal dir: {json}");
        assert_eq!(json["demoAccounts"][0]["email"], "admin@acme.test");
        assert_eq!(json["demoAccounts"][0]["role"], "operator");
        assert_eq!(json["demoAccounts"][0]["password"], "pw-one");
        assert!(json["demoAccounts"][1]["password"].is_null());
        let later = serde_json::to_value(portal.status().await).unwrap();
        assert!(later.get("demoAccounts").is_none(), "the passwords are not served again");
        portal.stop().await;
    }
}
