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
}
struct Inner {
    child: Option<Child>,
    listen_url: Option<String>,
    data_dir: PathBuf,
    last_error: Option<String>,
    setup_code: Arc<std::sync::Mutex<Option<String>>>,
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
        let path = options.data_dir.unwrap_or_else(|| inner.data_dir.clone());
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
        if let Some(stdout) = child.stdout.take() {
            let slot = Arc::clone(&code_slot);
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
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
                if inner.setup_code.lock().ok().and_then(|g| g.clone()).is_none() {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                }
                inner.child = Some(child);
                inner.listen_url = Some(url);
                inner.data_dir = path;
                inner.last_error = None;
                return Ok(Self::snapshot(&mut inner));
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
