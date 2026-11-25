//! Shared host state: store, event bus, tokens, registries.

use crate::backends::{PtyApi, VaultApi};
use mini_contract::{
    new_id, now_ms, ActivityEvent, Actor, Capability, Context, Event, Grant, InstalledApp, MiniError, MiniResult, Rule, WorkerExecutor,
};
use mini_store::{LocalWorkspace, Store, TokenKind, TokenRow};
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;
use tokio::sync::{broadcast, oneshot};

pub type S = Arc<HostState>;

pub struct PendingUi {
    pub app_id: String,
    pub tx: oneshot::Sender<MiniResult<Value>>,
}

pub struct PendingReview {
    pub id: String,
    pub bytes: Vec<u8>,
    pub manifest: mini_contract::Manifest,
    pub sha256: String,
    pub scope: mini_contract::Scope,
    pub source: String,
    pub required: bool,
    pub created_at: i64,
    /// The existing install (another publisher or source) this one replaces, when the person asked.
    pub replaces: Option<serde_json::Value>,
    /// Set when this is an update of the installed version: what it adds (updates.rs).
    pub update: Option<crate::updates::UpdateInfo>,
}

pub(crate) const FRAME_EVENT: &str = "webview.frame";

/// A `webview.frame`, serialised once for the owning app's event sockets (ws.rs). Frames are large (a whole picture) and
/// come many times a second, so they skip the global bus, whose every subscriber (host tasks, the shell, each socket's
/// revocation watch) would deep-copy each picture only to drop it. Only the owning app's tokens ever see a frame.
pub struct Frame {
    pub app_id: String,
    /// The event as the socket sends it.
    pub text: axum::extract::ws::Utf8Bytes,
}

/// The settings cache: the store revision it was read at, and the settings.
type CachedSettings = Option<(u64, Arc<serde_json::Map<String, Value>>)>;
/// The rules cache: the store revision it was read at, the rules, and when the earliest one expires.
type CachedRules = Option<(u64, Arc<Vec<Rule>>, Option<i64>)>;

/// Versioned in-memory read-through caches on `HostState`, automatically invalidated by `Store`'s atomic revision counters.
#[derive(Default)]
pub struct HostCaches {
    pub apps: RwLock<Option<(u64, Arc<Vec<InstalledApp>>)>>,
    pub settings: RwLock<CachedSettings>,
    pub active: RwLock<Option<(u64, Context)>>,
    pub rules: RwLock<CachedRules>,
    #[allow(clippy::type_complexity)]
    pub grants: RwLock<(u64, HashMap<(String, String), (Arc<Vec<Grant>>, Option<i64>)>)>,
    #[allow(clippy::type_complexity)]
    pub tokens: RwLock<(u64, u64, HashMap<String, (crate::auth::Caller, Option<i64>, Instant)>)>,
    pub agent_touch: Mutex<HashMap<String, Instant>>,
    /// `(app_revision, (app_id, version) -> (canonical_root, csp_header, sha256, is_dev))`
    #[allow(clippy::type_complexity)]
    pub app_assets: RwLock<(u64, HashMap<(String, String), (PathBuf, String, String, bool)>)>,
}

pub struct HostState {
    /// This state's own `Arc`, for code reached through `&HostState` that must hand an owned `S` on (the data migration of an
    /// update gives the worker a `HostEnv`, Task 13). Set once at construction; upgrading fails only while the host shuts down.
    pub me: std::sync::Weak<HostState>,
    pub store: Arc<Store>,
    /// Keyring, lock state and the migration of sealed data (protect.rs).
    pub protection: Arc<crate::protect::DataProtection>,
    pub profile: PathBuf,
    pub local_portal: crate::local_portal::LocalPortal,
    pub relay: Arc<crate::relay::Relay>,
    pub model_discovery_targets: Vec<crate::model_discovery::Runtime>,
    /// Auto-register detected coding agents (see `agent_autoreg`).
    pub detect_agents: bool,
    pub port: AtomicU16,
    pub dev: bool,
    pub role: String,
    pub started: Instant,
    pub events: broadcast::Sender<Event>,
    /// `webview.frame` events, which [`HostState::emit`] keeps off `events` (see [`Frame`]).
    pub frames: broadcast::Sender<Arc<Frame>>,
    /// The engine whose pages send `frames`, asked for their newest when a socket lost some ([`HostState::frames_after_lag`]).
    pub frame_source: std::sync::OnceLock<std::sync::Weak<crate::engines::chromium::Chromium>>,
    /// Ids of requests that changed status (decided or expired).
    pub decided: broadcast::Sender<String>,
    pub caps: HashMap<String, Arc<dyn Capability>>,
    pub worker: Option<Arc<dyn WorkerExecutor>>,
    pub vault: Option<Arc<dyn VaultApi>>,
    pub pty: Option<Arc<dyn PtyApi>>,
    pub ui_pending: Mutex<HashMap<String, PendingUi>>,
    pub reviews: Mutex<HashMap<String, PendingReview>>,
    pub ended_tasks: Mutex<HashSet<String>>,
    /// Apps whose stored data is being moved to a new version or put back (Task 13): other writes to it are refused meanwhile.
    pub moving: crate::apps::migrate::Moving,
    /// Sessions apps publish with `notify/sessions` (chats, runs, anything with a view to reopen): app id → rows. In memory only: a
    /// session is a thing that is happening now, and an app republishes when it starts.
    pub app_sessions: Mutex<HashMap<String, Vec<Value>>>,
    /// Task id → owner (`app:<id>` or `external:<agentId>`), first agentic user wins (CR: endTask).
    pub task_owners: Mutex<HashMap<String, String>>,
    /// ACP agents kept for the next turn of their conversations (acp_session.rs).
    pub(crate) acp_sessions: crate::acp_session::Sessions,
    pub shell_token: String,
    pub cli_token: String,
    pub ui_dir: Option<PathBuf>,
    /// Published org policy and team skills of the connected portals (orgdata.rs).
    pub org_cache: Mutex<crate::orgdata::OrgCache>,
    /// MCP servers the host uses as a client (mcp_client.rs).
    pub mcp: Arc<crate::mcp_client::McpHub>,
    /// Background Mini: the pause, what the desktop reported, requests to show a window (background.rs).
    pub background: crate::background::Shared,
    /// The lightweight widget runtime: data, watchers and budgets of every widget on screen (widgetrt.rs).
    pub widgets: crate::widgetrt::Hub,
    /// Services and background tasks: triggers, runs, budgets (bgwork.rs).
    pub bgwork: crate::bgwork::Hub,
    /// Proactive top-bar activities: rate limits and what is live (proactive.rs, AK18).
    pub proactive: crate::proactive::Hub,
    /// Remote control plane, shell mirror and mobile/relay pairing (`dev.mini.remote`, remote.rs).
    pub remote: crate::remote::Hub,
    pub event_sync_started: std::sync::atomic::AtomicBool,
    pub watching_orgs: Mutex<HashSet<(String, String)>>,
    pub token_changed: tokio::sync::Notify,
    pub caches: HostCaches,
}

pub fn random_token(prefix: &str) -> String {
    let mut b = [0u8; 32];
    rand::rng().fill_bytes(&mut b);
    format!("{prefix}_{}", hex::encode(b))
}

pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

impl HostState {
    /// This state as an owned `S`; `None` only while the host is being dropped.
    pub fn arc(&self) -> Option<S> {
        self.me.upgrade()
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn set_port(&self, p: u16) {
        self.port.store(p, Ordering::Relaxed)
    }

    pub fn emit(&self, event: Event) {
        if event.kind == FRAME_EVENT {
            self.send_frame(&event);
            return;
        }
        if matches!(
            event.kind.as_str(),
            "relay.status" | "relay.sessions" | "relay.sessions.changed" | "apps.changed" | "agents.changed"
        ) {
            self.token_changed.notify_waiters();
        }
        let _ = self.events.send(event);
    }

    /// Send a `webview.frame` to its app's event sockets: the frame as sent, `None` when it went nowhere.
    pub(crate) fn send_frame(&self, event: &Event) -> Option<Arc<Frame>> {
        // Nobody is listening: not even the serialisation is needed. A frame without an owner has no app to go to.
        if self.frames.receiver_count() == 0 {
            return None;
        }
        let (Some(app_id), Ok(text)) = (event.app_id.clone(), serde_json::to_string(event)) else { return None };
        let frame = Arc::new(Frame { app_id, text: text.into() });
        self.frames.send(frame.clone()).ok().map(|_| frame)
    }

    /// An event socket of `app_id` fell behind `frames` (`rx`) and lost some. Returns the newest frame of each of the app's
    /// pages, to send in their place, with `rx` moved past every frame sent before them (see
    /// [`Chromium::latest_frames`](crate::engines::chromium::Chromium::latest_frames)). With no engine, nothing.
    pub fn frames_after_lag(&self, app_id: &str, rx: &mut broadcast::Receiver<Arc<Frame>>) -> Vec<Arc<Frame>> {
        self.frame_source.get().and_then(std::sync::Weak::upgrade).map(|source| source.latest_frames(app_id, rx)).unwrap_or_default()
    }

    /// Mint a token, store only its hash.
    pub fn mint_token(
        &self,
        kind: TokenKind,
        app_id: Option<&str>,
        agent_id: Option<&str>,
        meta: Value,
        ttl_ms: Option<i64>,
    ) -> MiniResult<(String, Option<i64>)> {
        let prefix = match kind {
            TokenKind::Shell => "msh",
            TokenKind::App => "mapp",
            TokenKind::AgentRun => "mrun",
            TokenKind::External => "mext",
            TokenKind::Cli => "mcli",
        };
        let token = random_token(prefix);
        let expires_at = ttl_ms.map(|t| now_ms() + t);
        self.store.token_insert(&TokenRow {
            hash: hash_token(&token),
            kind,
            app_id: app_id.map(Into::into),
            agent_id: agent_id.map(Into::into),
            meta,
            created_at: now_ms(),
            expires_at,
        })?;
        Ok((token, expires_at))
    }

    pub fn activity(&self, ev: ActivityEvent) {
        if let Err(e) = self.store.activity_insert(&ev) {
            tracing::warn!(error = %e, "could not write activity");
            return;
        }
        let mut event = Event::new("activity.appended", json!({ "activity": ev }));
        if let Actor::App { app_id } = &ev.actor {
            // app-originated rows are still visible to the shell; tag for filtering.
            event.payload.insert("appId".into(), Value::String(app_id.clone()));
        }
        self.emit(event);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn log(
        &self,
        actor: &Actor,
        app_id: Option<&str>,
        kind: &str,
        action: Option<&str>,
        summary: impl Into<String>,
        result: &str,
        detail: Value,
        task: Option<&str>,
        context: Option<&Context>,
    ) {
        self.activity(ActivityEvent {
            id: new_id("act"),
            at: now_ms(),
            actor: actor.clone(),
            app_id: app_id.map(Into::into),
            kind: kind.into(),
            action: action.map(Into::into),
            summary: summary.into(),
            result: result.into(),
            detail,
            task: task.map(Into::into),
            context: context.cloned(),
        });
    }

    /// Cached full app list, invalidated automatically on any app mutation in `Store`.
    pub fn cached_apps(&self) -> MiniResult<Arc<Vec<InstalledApp>>> {
        let rev = self.store.app_revision();
        if let Ok(g) = self.caches.apps.read() {
            if let Some((r, ref list)) = *g {
                if r == rev {
                    return Ok(list.clone());
                }
            }
        }
        let mut apps = self.store.app_list()?;
        for app in &mut apps {
            if app.enabled && crate::apps::legacy_package_mismatch(self, app) {
                app.enabled = false;
            }
        }
        let list = Arc::new(apps);
        if let Ok(mut g) = self.caches.apps.write() {
            *g = Some((rev, list.clone()));
        }
        Ok(list)
    }

    /// Cached core settings map, invalidated automatically on any setting mutation in `Store`.
    pub fn cached_settings(&self) -> MiniResult<Arc<serde_json::Map<String, Value>>> {
        let rev = self.store.settings_revision();
        if let Ok(g) = self.caches.settings.read() {
            if let Some((r, ref map)) = *g {
                if r == rev {
                    return Ok(map.clone());
                }
            }
        }
        let map = Arc::new(self.store.settings_all()?);
        if let Ok(mut g) = self.caches.settings.write() {
            *g = Some((rev, map.clone()));
        }
        Ok(map)
    }

    pub fn setting_cached(&self, key: &str) -> MiniResult<Option<Value>> {
        Ok(self.cached_settings()?.get(key).cloned())
    }

    /// Cached live grants for `app_id × capability`, invalidated on grant mutations or earliest expiry.
    pub fn cached_grants_for(&self, app_id: &str, capability: &str) -> MiniResult<Arc<Vec<Grant>>> {
        let rev = self.store.grants_revision();
        let now = now_ms();
        if let Ok(g) = self.caches.grants.read() {
            if g.0 == rev {
                if let Some((list, exp)) = g.1.get(&(app_id.to_string(), capability.to_string())) {
                    if exp.is_none_or(|e| now < e) {
                        return Ok(list.clone());
                    }
                }
            }
        }
        let list = self.store.grants_for(app_id, capability)?;
        let earliest_exp = list.iter().filter_map(|x| x.expires_at).min();
        let arc = Arc::new(list);
        if let Ok(mut g) = self.caches.grants.write() {
            if g.0 != rev || g.1.len() > 512 {
                g.0 = rev;
                g.1.clear();
            }
            g.1.insert((app_id.to_string(), capability.to_string()), (arc.clone(), earliest_exp));
        }
        Ok(arc)
    }

    /// The active context; creates the first local workspace ("Personal") on a fresh profile.
    pub fn current_context(&self) -> MiniResult<Context> {
        let rev = self.store.active_revision();
        if let Ok(g) = self.caches.active.read() {
            if let Some((r, ref ctx)) = *g {
                if r == rev {
                    return Ok(ctx.clone());
                }
            }
        }
        if let Some(c) = self.store.active_get()? {
            if let Ok(mut g) = self.caches.active.write() {
                *g = Some((rev, c.clone()));
            }
            return Ok(c);
        }
        let list = self.store.workspace_list()?;
        let ws = match list.into_iter().next() {
            Some(w) => w,
            None => self.create_local_workspace("Personal", None)?,
        };
        let ctx = Context { workspace: ws.id, ..Default::default() };
        self.store.active_set(&ctx)?;
        let rev2 = self.store.active_revision();
        if let Ok(mut g) = self.caches.active.write() {
            *g = Some((rev2, ctx.clone()));
        }
        Ok(ctx)
    }

    pub fn create_local_workspace(&self, name: &str, folder: Option<String>) -> MiniResult<LocalWorkspace> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err(MiniError::invalid("Workspace name must be 1–80 characters."));
        }
        if let Some(f) = &folder {
            validate_folder(f)?;
        }
        let ws = LocalWorkspace { id: format!("local:{}", new_id("ws")), name: name.into(), folder, created_at: now_ms() };
        self.store.workspace_insert(&ws)?;
        Ok(ws)
    }

    pub fn seed_starter_workspace(&self, ws_id: &str) -> MiniResult<LocalWorkspace> {
        let missing = || MiniError::new(mini_contract::ErrorCode::NotFound, "That workspace does not exist.");
        let ws = self.store.workspace_get(ws_id)?.ok_or_else(missing)?;
        if ws.folder.as_deref().is_some_and(|folder| std::path::Path::new(folder).is_dir()) {
            return Ok(ws);
        }
        let workspaces = self.profile.join("workspaces");
        let dir = workspaces.join("personal");
        let io_error = |e: std::io::Error| MiniError::new(mini_contract::ErrorCode::Internal, format!("Could not seed workspace: {e}"));
        for path in [&workspaces, &dir] {
            if !path.exists() {
                std::fs::create_dir_all(path).map_err(io_error)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).map_err(io_error)?;
                }
            }
        }
        let dir = dir.canonicalize().unwrap_or(dir);
        for (name, content) in [
            ("Welcome to Mini.md", "# Welcome to Mini\n\nYour workspace is ready. Make it your own!\n\n## Find anything\n\nOpen the Command Palette with ⌘K or Ctrl+K to launch apps, calculate, convert units, and open quicklinks.\n\n## Work with files\n\nEdit your files in Files and Editor, and restore earlier Checkpoints when you need them. Capture ideas and revisit revisions in Notes.\n\n## Get things done\n\nHand tasks to Agent and organize work on Team Board. Use Vault to generate credentials and 2FA codes, and Builder to prototype mini-apps.\n"),
            ("Scratchpad.md", "# Scratchpad\n\nA place for notes and ideas.\n\n- [ ] Try ⌘K Command Palette\n- [ ] Edit this file and create a Checkpoint in Files\n- [ ] Ask Agent to summarize Welcome to Mini.md\n"),
        ] {
            use std::io::Write;
            match std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(name)) {
                Ok(mut file) => file.write_all(content.as_bytes()).map_err(io_error)?,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {},
                Err(e) => return Err(io_error(e)),
            }
        }
        let folder = dir.to_string_lossy().into_owned();
        self.store.workspace_update(ws_id, None, Some(Some(folder.as_str())))?;
        self.store.workspace_get(ws_id)?.ok_or_else(missing)
    }

    pub fn agent_mode(&self) -> String {
        match self.setting_cached("agent.mode") {
            Ok(Some(Value::String(s))) if matches!(s.as_str(), "ask" | "full" | "read") => s,
            _ => "ask".into(),
        }
    }

    pub fn packages_dir(&self) -> PathBuf {
        self.profile.join("packages")
    }

    pub fn vault(&self) -> MiniResult<&Arc<dyn VaultApi>> {
        self.vault.as_ref().ok_or_else(crate::backends::vault_unavailable)
    }
}

pub fn validate_folder(f: &str) -> MiniResult<()> {
    let p = std::path::Path::new(f);
    if !p.is_absolute() {
        return Err(MiniError::invalid("Folder must be an absolute path."));
    }
    if !p.is_dir() {
        return Err(MiniError::invalid("Folder does not exist."));
    }
    Ok(())
}
