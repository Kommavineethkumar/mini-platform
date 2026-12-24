//! Test doubles: a fake `HostEnv` with in-memory kv and captured events.
use mini_contract::*;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub type CapRecord = (Actor, String, Context, String, String, Value);

pub struct FakeEnv {
    pub profile: PathBuf,
    pub workspace: Mutex<Option<PathBuf>>,
    /// What the host answers for a personal workspace whose record names no folder.
    pub personal_unbound: Mutex<bool>,
    pub downloads: Mutex<Option<PathBuf>>,
    pub events: Mutex<Vec<Event>>,
    pub kv: Mutex<HashMap<String, BTreeMap<String, Value>>>,
    pub secrets: Mutex<HashMap<(String, String), String>>,
    pub cap_calls: Mutex<Vec<CapRecord>>,
    /// The folders programs are looked for in, when a test names them.
    pub path: Mutex<Option<std::ffi::OsString>>,
    /// Own-network addresses the person says yes to, and every one they were asked about.
    pub local_yes: Mutex<Vec<(String, u16)>>,
    pub local_asked: Mutex<Vec<LocalReach>>,
    /// The saved secret the host lends once the person said yes, and every send it was asked about.
    pub lends: Mutex<Option<LentSecret>>,
    pub sends_asked: Mutex<Vec<SecretSend>>,
    _tmp: Option<tempfile::TempDir>,
}

impl FakeEnv {
    pub fn new(profile: PathBuf, workspace: Option<PathBuf>) -> Arc<FakeEnv> {
        Arc::new(FakeEnv {
            profile,
            workspace: Mutex::new(workspace),
            personal_unbound: Mutex::new(false),
            downloads: Mutex::default(),
            events: Mutex::default(),
            kv: Mutex::default(),
            secrets: Mutex::default(),
            cap_calls: Mutex::default(),
            path: Mutex::default(),
            local_yes: Mutex::default(),
            local_asked: Mutex::default(),
            lends: Mutex::default(),
            sends_asked: Mutex::default(),
            _tmp: None,
        })
    }

    /// Env with its own temp profile dir (kept alive by the env).
    pub fn temp() -> Arc<FakeEnv> {
        let tmp = tempfile::tempdir().unwrap();
        Arc::new(FakeEnv {
            profile: tmp.path().to_path_buf(),
            workspace: Mutex::new(None),
            personal_unbound: Mutex::new(false),
            downloads: Mutex::default(),
            events: Mutex::default(),
            kv: Mutex::default(),
            secrets: Mutex::default(),
            cap_calls: Mutex::default(),
            path: Mutex::default(),
            local_yes: Mutex::default(),
            local_asked: Mutex::default(),
            lends: Mutex::default(),
            sends_asked: Mutex::default(),
            _tmp: Some(tmp),
        })
    }

    pub fn events_of(&self, kind: &str) -> Vec<Event> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e.kind == kind)
            .cloned()
            .collect()
    }

    pub fn wait_event(&self, kind: &str, timeout: Duration) -> Option<Event> {
        let t = Instant::now();
        while t.elapsed() < timeout {
            if let Some(e) = self.events_of(kind).into_iter().next() {
                return Some(e);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        None
    }
}

pub fn ctx(ws: &str) -> Context {
    Context {
        account: None,
        org: None,
        workspace: ws.into(),
        project: None,
    }
}

impl HostEnv for FakeEnv {
    fn profile_dir(&self) -> PathBuf {
        self.profile.clone()
    }
    fn workspace_folder(&self, _context: &Context) -> Option<PathBuf> {
        self.workspace.lock().unwrap().clone()
    }
    fn personal_workspace_unbound(&self, _context: &Context) -> bool {
        *self.personal_unbound.lock().unwrap()
    }
    fn program_path(&self) -> Option<std::ffi::OsString> {
        self.path.lock().unwrap().clone()
    }
    fn downloads_dir(&self) -> Option<PathBuf> {
        self.downloads.lock().unwrap().clone()
    }
    fn emit(&self, event: Event) {
        self.events.lock().unwrap().push(event);
    }
    fn log_activity(&self, _event: ActivityEvent) {}
    /// Tests publish an org policy by writing `kv_set("test:org", "policy", {area: {key: value}})`.
    fn org_policy(&self, _context: &Context) -> Value {
        self.kv_get("test:org", "policy").ok().flatten().unwrap_or_else(|| serde_json::json!({}))
    }
    fn kv_get(&self, ns: &str, key: &str) -> MiniResult<Option<Value>> {
        Ok(self
            .kv
            .lock()
            .unwrap()
            .get(ns)
            .and_then(|m| m.get(key))
            .cloned())
    }
    fn kv_set(&self, ns: &str, key: &str, value: &Value) -> MiniResult<()> {
        self.kv
            .lock()
            .unwrap()
            .entry(ns.into())
            .or_default()
            .insert(key.into(), value.clone());
        Ok(())
    }
    fn kv_compare_exchange(&self, ns: &str, key: &str, expected: Option<&Value>, value: Option<&Value>) -> MiniResult<bool> {
        let mut all = self.kv.lock().unwrap();
        let map = all.entry(ns.into()).or_default();
        if map.get(key) != expected { return Ok(false); }
        if let Some(value) = value { map.insert(key.into(), value.clone()); } else { map.remove(key); }
        Ok(true)
    }
    fn kv_delete(&self, ns: &str, key: &str) -> MiniResult<()> {
        if let Some(m) = self.kv.lock().unwrap().get_mut(ns) {
            m.remove(key);
        }
        Ok(())
    }
    fn kv_list(&self, ns: &str, prefix: &str) -> MiniResult<Vec<String>> {
        Ok(self
            .kv
            .lock()
            .unwrap()
            .get(ns)
            .map(|m| {
                m.keys()
                    .filter(|k| k.starts_with(prefix))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default())
    }
    fn vault_secret(&self, item_id: &str, field: &str) -> MiniResult<String> {
        self.secrets
            .lock()
            .unwrap()
            .get(&(item_id.to_string(), field.to_string()))
            .cloned()
            .ok_or_else(|| MiniError::not_found("no such secret"))
    }
    fn allow_local_reach(&self, ask: LocalReach) -> BoxFuture<'static, MiniResult<()>> {
        let yes = self.local_yes.lock().unwrap().contains(&(ask.host.clone(), ask.port));
        self.local_asked.lock().unwrap().push(ask);
        Box::pin(async move { if yes { Ok(()) } else { Err(MiniError::new(ErrorCode::RequestDenied, "The request was denied.")) } })
    }
    fn secret_for_request(&self, ask: SecretSend) -> BoxFuture<'static, MiniResult<LentSecret>> {
        let lent = self.lends.lock().unwrap().clone();
        self.sends_asked.lock().unwrap().push(ask);
        Box::pin(async move { lent.ok_or_else(|| MiniError::new(ErrorCode::RequestDenied, "The request was denied.")) })
    }
    fn invoke(
        &self,
        _actor: Actor,
        _request: InvokeRequest,
    ) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        Box::pin(async { Err(MiniError::internal("not available in tests")) })
    }
    fn cap(
        &self,
        actor: Actor,
        app_id: String,
        context: Context,
        capability: String,
        op: String,
        args: Value,
    ) -> BoxFuture<'static, MiniResult<CapOutput>> {
        self.cap_calls
            .lock()
            .unwrap()
            .push((actor, app_id, context, capability, op, args));
        Box::pin(async { Ok(CapOutput::Json(serde_json::json!({ "ok": true }))) })
    }
    fn ask(
        &self,
        _request: ApprovalRequest,
        _wait_ms: u64,
    ) -> BoxFuture<'static, MiniResult<ApprovalRequest>> {
        Box::pin(async { Err(MiniError::internal("not available in tests")) })
    }
}

/// Call a capability and unwrap its JSON output.
pub async fn call_cap(
    env: &Arc<FakeEnv>,
    cap: &dyn Capability,
    app: Option<&str>,
    ws: &str,
    op: &str,
    args: Value,
    constraints: Value,
) -> MiniResult<Value> {
    match call_raw(env, cap, app, ws, op, args, constraints).await? {
        CapOutput::Json(v) => Ok(v),
        CapOutput::Stream(_) => panic!("unexpected stream"),
    }
}

pub async fn call_raw(
    env: &Arc<FakeEnv>,
    cap: &dyn Capability,
    app: Option<&str>,
    ws: &str,
    op: &str,
    args: Value,
    constraints: Value,
) -> MiniResult<CapOutput> {
    let env_dyn: Arc<dyn HostEnv> = env.clone();
    cap.call(CapCall {
        actor: match app {
            Some(a) => Actor::App { app_id: a.into() },
            None => Actor::User,
        },
        app_id: app.map(String::from),
        context: ctx(ws),
        op: op.into(),
        args,
        constraints,
        env: env_dyn,
    })
    .await
}
