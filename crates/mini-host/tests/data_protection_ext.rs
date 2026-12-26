//! Data protection, second half (docs/design/data-protection.md § 11, DP8 to DP14): the vault on the keyring,
//! encrypted backups that restore on another machine, the CLI approval for backup and restore, the shell lock,
//! apps' declared retention, the agent run name on history, and a scan of every log line for secrets.
//!
//! Every test registers the secrets it handles (`secret(..)`) and ends with `logs_are_clean()`: the whole log of
//! this test binary (all levels, every host in it) must not contain any of them.

use base64::Engine;
use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, MiniResult, WorkerExecutor};
use mini_host::seal::osstore::MemoryKeyStore;
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;

/// Look inside, choose, restore and undo, with this file's harness.
#[path = "support/restore_cases.rs"]
mod restore_cases;
/// What else a backup brings to a new computer: settings, pictures, skills, the list of apps, one workspace.
#[path = "support/newpc_cases.rs"]
mod newpc_cases;

const CANARY: &str = "CANARY-5d1e88-never-in-logs-or-files";
const VAULT_PW: &str = "VAULT-PASSWORD-b27c41-hunter2";
const PASSPHRASE: &str = "backup phrase 9c3e71 for tests";

// ---------------------------------------------------------------- log capture

static LOG: Mutex<Vec<u8>> = Mutex::new(Vec::new());
static SECRETS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static INIT: Once = Once::new();
/// The same events also go to a real rotating log file through the scrubbing sink (docs/dev/LOGS.md). The memory
/// capture above is unscrubbed on purpose: a secret must never be logged at all; the file is the second wall.
static LOG_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Clone, Copy)]
struct LogWriter;
impl Write for LogWriter {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        LOG.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for LogWriter {
    type Writer = LogWriter;
    fn make_writer(&'a self) -> LogWriter {
        LogWriter
    }
}

fn capture_logs() {
    INIT.call_once(|| {
        use tracing_subscriber::layer::SubscriberExt;
        use tracing_subscriber::util::SubscriberInitExt;
        let dir = tempfile::tempdir().unwrap().keep();
        *LOG_DIR.lock().unwrap() = Some(dir.clone());
        let file = mini_host::logfile::RollingFile::new(&dir, mini_host::logfile::Kind::Mini, mini_host::logfile::Limits::default());
        let _ = tracing_subscriber::registry()
            .with(tracing_subscriber::fmt::layer().with_ansi(false).with_writer(LogWriter))
            .with(tracing_subscriber::fmt::layer().with_ansi(false).with_writer(mini_host::logfile::FileSink(file)))
            .with(tracing_subscriber::filter::LevelFilter::TRACE)
            .try_init();
    });
}

fn secret(s: &str) {
    SECRETS.lock().unwrap().push(s.to_string());
}

fn logs_are_clean() {
    let mut log = LOG.lock().unwrap().clone();
    // the rotating log file of this test binary counts as a log too
    if let Some(dir) = LOG_DIR.lock().unwrap().clone() {
        for (name, _) in mini_host::logfile::list_files(&dir) {
            let bytes = std::fs::read(dir.join(name)).unwrap();
            log.extend_from_slice(&bytes);
        }
    }
    let mut all = vec![CANARY.to_string(), VAULT_PW.to_string(), PASSPHRASE.to_string()];
    all.extend(SECRETS.lock().unwrap().iter().cloned());
    for s in all {
        assert!(
            !contains(&log, &s),
            "a secret reached the log: {}...",
            s.chars().take(6).collect::<String>()
        );
        // a recovery key may be logged in neither the grouped nor the plain form
        let plain = s.replace('-', "");
        if plain.len() >= 24 {
            assert!(!contains(&log, &plain), "a recovery key (plain form) reached the log");
        }
    }
    assert!(!contains(&log, "mini-seal:1:"), "a sealed envelope reached the log");
}

// ---------------------------------------------------------------- harness

struct Echo;
impl WorkerExecutor for Echo {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "app": app.id, "action": action, "input": input, "actor": actor })) })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(120))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &token).call(),
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
                "PATCH" => a.patch(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
                _ => a.post(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
            };
            match res {
                Ok(r) => break r,
                Err(_e) if attempts < 5 => {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                Err(e) => panic!("call {method} {url} failed after {attempts} attempts: {e}"),
            }
        };
        let status = resp.status().as_u16();
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        (status, serde_json::from_str(&text).unwrap_or(Value::String(text)))
    })
    .await
    .unwrap()
}

struct T {
    dir: tempfile::TempDir,
    host: Option<RunningHost>,
    keys: MemoryKeyStore,
    shell: String,
}

impl T {
    fn profile(&self) -> PathBuf {
        self.dir.path().join("profile")
    }
    fn new_with_keys(keys: MemoryKeyStore) -> T {
        capture_logs();
        T { dir: tempfile::tempdir().unwrap(), host: None, keys, shell: String::new() }
    }
    async fn start() -> T {
        let mut t = Self::new_with_keys(MemoryKeyStore::new());
        t.boot().await;
        t
    }
    async fn boot(&mut self) {
        let host = HostBuilder::new(self.profile()).os_keystore(self.keys.clone()).port(0).dev(true).ui_dir(None).write_runtime_file(false).worker(Arc::new(Echo)).build().unwrap().serve().await.unwrap();
        self.shell = host.shell_token.clone();
        self.host = Some(host);
    }
    async fn stop(&mut self) {
        if let Some(h) = self.host.take() {
            h.stop().await.unwrap();
        }
    }
    fn host(&self) -> &RunningHost {
        self.host.as_ref().unwrap()
    }
    async fn get(&self, p: &str) -> (u16, Value) {
        call("GET", format!("{}{p}", self.host().url()), &self.shell, None).await
    }
    async fn post(&self, p: &str, b: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host().url()), &self.shell, Some(b)).await
    }
    async fn put(&self, p: &str, b: Value) -> (u16, Value) {
        call("PUT", format!("{}{p}", self.host().url()), &self.shell, Some(b)).await
    }
    async fn call_patch(&self, p: &str, b: Value) -> (u16, Value) {
        call("PATCH", format!("{}{p}", self.host().url()), &self.shell, Some(b)).await
    }
    async fn status(&self) -> Value {
        let (s, v) = self.get("/api/v1/data-protection/status").await;
        assert_eq!(s, 200, "{v}");
        v
    }
    /// The recovery key of this profile, acknowledged (so the first-run migration may proceed).
    async fn recovery_key(&self) -> String {
        let (s, r) = self.get("/api/v1/data-protection/recovery-key").await;
        assert_eq!(s, 200, "{r}");
        let key = r["recovery"]["key"].as_str().expect("recovery key is shown once").to_string();
        secret(&key);
        let (s, _) = self.post("/api/v1/data-protection/recovery-key/acknowledge", json!({})).await;
        assert_eq!(s, 200);
        key
    }
}

/// Every file under the profile (the database and WAL, the vault, the keyring), as one byte string.
fn profile_bytes(dir: &Path) -> Vec<u8> {
    let mut all = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if let Ok(b) = std::fs::read(&p) {
                all.extend(b);
            }
        }
    }
    all
}

fn contains(hay: &[u8], needle: &str) -> bool {
    !needle.is_empty() && hay.windows(needle.len()).any(|w| w == needle.as_bytes())
}

const AGENT_NS: &str = "app:dev.mini.agent:local:ws_1";

fn write_things(env: &Arc<dyn HostEnv>) {
    env.kv_set(AGENT_NS, "conv:a", &json!({ "title": "t", "text": format!("{CANARY} chat") })).unwrap();
    env.kv_set("app:dev.mini.notes:local:ws_1", "note:1", &json!({ "text": format!("{CANARY} note") })).unwrap();
    env.log_activity(mini_contract::ActivityEvent {
        id: "act_ext_1".into(),
        at: mini_contract::now_ms(),
        actor: Actor::User,
        app_id: None,
        kind: "test.write".into(),
        action: None,
        summary: format!("summary {CANARY}"),
        result: "ok".into(),
        detail: json!({ "d": CANARY }),
        task: None,
        context: None,
    });
}

async fn vault_save(t: &T) -> String {
    let (s, r) = t.post("/api/v1/vault/items", json!({ "kind": "login", "title": "Bank", "site": "bank.example", "username": "me", "secret": VAULT_PW })).await;
    assert_eq!(s, 200, "{r}");
    assert!(!r.to_string().contains(VAULT_PW), "metadata never carries the secret");
    r["id"].as_str().unwrap().to_string()
}

async fn vault_reveal(t: &T, id: &str) -> (u16, Value) {
    t.post(&format!("/api/v1/vault/items/{id}/reveal"), json!({})).await
}

fn b64(v: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(v)
}
fn unb64(s: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(s).unwrap()
}

// ---------------------------------------------------------------- vault

#[tokio::test]
async fn the_vault_follows_the_keyring_and_leaves_no_plaintext() {
    let mut t = T::start().await;
    let id = vault_save(&t).await;
    let (s, r) = vault_reveal(&t, &id).await;
    assert_eq!((s, r["secret"].as_str()), (200, Some(VAULT_PW)), "{r}");
    assert!(!contains(&profile_bytes(&t.profile()), VAULT_PW), "vault password on disk while running");
    let key = t.recovery_key().await;

    // Locking Mini locks the vault in the same moment.
    let (s, r) = t.post("/api/v1/data-protection/lock", json!({})).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["state"], "locked");
    assert_eq!(r["reason"], "user_locked");
    let (s, r) = vault_reveal(&t, &id).await;
    assert!(s == 403 || s == 409, "a locked vault refuses: {s} {r}");
    assert!(!r.to_string().contains(VAULT_PW));
    // Unlocking Mini opens it again, with no second prompt.
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": key })).await;
    assert_eq!(s, 200, "{r}");
    let (s, r) = vault_reveal(&t, &id).await;
    assert_eq!((s, r["secret"].as_str()), (200, Some(VAULT_PW)), "{r}");

    // A restart with the same keychain finds the item.
    t.stop().await;
    assert!(!contains(&profile_bytes(&t.profile()), VAULT_PW), "vault password on disk after stop");
    t.boot().await;
    let (s, r) = vault_reveal(&t, &id).await;
    assert_eq!((s, r["secret"].as_str()), (200, Some(VAULT_PW)), "{r}");
    t.stop().await;

    // The keychain entry is gone: the vault is locked with everything else and the data is not touched.
    t.keys = MemoryKeyStore::new();
    t.boot().await;
    assert_eq!(t.status().await["state"], "locked");
    let (s, r) = vault_reveal(&t, &id).await;
    assert!(s == 403 || s == 409, "{s} {r}");
    let (s, _) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": key })).await;
    assert_eq!(s, 200);
    let (s, r) = vault_reveal(&t, &id).await;
    assert_eq!((s, r["secret"].as_str()), (200, Some(VAULT_PW)), "{r}");
    t.stop().await;
    logs_are_clean();
}

// ---------------------------------------------------------------- backup and restore

#[tokio::test]
async fn a_backup_restores_on_another_machine_and_only_with_its_secret() {
    use mini_seal::backup::{self, BackupSecret};

    let mut a = T::start().await;
    let env = a.host().env();
    write_things(&env);
    let source_folder = a.dir.path().join("source-only");
    std::fs::create_dir(&source_folder).unwrap();
    let (status, workspace) = a.post("/api/v1/local/workspaces", json!({ "name": "Writing", "folder": source_folder })).await;
    assert_eq!(status, 200, "{workspace}");
    let workspace_id = workspace["id"].as_str().unwrap();
    let notes_ns = format!("app:dev.mini.notes:{workspace_id}");
    env.kv_set(&notes_ns, "draft", &json!(CANARY)).unwrap();
    let vid = vault_save(&a).await;
    let (s, _) = a.post("/api/v1/history", json!({ "url": "https://agent-visit.example/", "title": "Found", "actor": { "kind": "agent", "run": "run_9", "app": "dev.mini.agent", "runName": "Find a flight" } })).await;
    assert_eq!(s, 200);
    a.recovery_key().await;
    secret(PASSPHRASE);

    // Needs exactly one secret.
    let (s, r) = a.post("/api/v1/data/backup", json!({})).await;
    assert_eq!(s, 400, "{r}");
    let (s, r) = a.post("/api/v1/data/backup", json!({ "passphrase": PASSPHRASE, "recoveryKey": "x" })).await;
    assert_eq!(s, 400, "{r}");
    // A recovery key that is not this computer's is refused up front.
    let (s, r) = a.post("/api/v1/data/backup", json!({ "recoveryKey": "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1" })).await;
    assert_eq!(s, 400, "{r}");

    let (s, r) = a.post("/api/v1/data/backup", json!({ "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{r}");
    let file = unb64(r["file"].as_str().unwrap());
    assert!(r["counts"]["kv"].as_i64().unwrap() >= 2, "{r}");
    assert_eq!(r["counts"]["vault"], 1, "{r}");
    let contents = backup::open(&file, &BackupSecret::Passphrase(PASSPHRASE)).unwrap();
    assert!(!contains(&contents, source_folder.to_str().unwrap()));
    let doc: Value = serde_json::from_slice(&contents).unwrap();
    let archived_workspace = doc["workspaces"].as_array().unwrap().iter().find(|w| w["id"] == workspace_id).unwrap();
    assert_eq!(*archived_workspace, json!({ "id": workspace_id, "name": "Writing", "createdAt": workspace["createdAt"] }));
    for needle in [CANARY, VAULT_PW, "bank.example", "agent-visit.example", "Find a flight"] {
        assert!(!contains(&file, needle), "{needle} is readable in the backup file");
    }
    assert_eq!(&file[..11], &mini_seal::backup::MAGIC[..], "magic bytes");

    // Inspect says what it is without any secret, and rejects a file that is not a backup.
    let (s, r) = a.post("/api/v1/data/backup/inspect", json!({ "file": b64(&file) })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["version"], 1);
    assert_eq!(r["wrap"], "passphrase");
    let (s, _) = a.post("/api/v1/data/backup/inspect", json!({ "file": b64(b"not a backup at all") })).await;
    assert_eq!(s, 400);

    // A new machine: fresh profile, fresh keychain.
    let mut b = T::start().await;
    assert_eq!(b.status().await["state"], "ready");
    let (s, existing) = b.post("/api/v1/local/workspaces", json!({ "name": "Writing" })).await;
    assert_eq!(s, 200, "{existing}");
    assert_ne!(existing["id"], workspace_id);
    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": b64(&file), "passphrase": "not the phrase at all" })).await;
    assert!(s == 400 || s == 401 || s == 403, "wrong passphrase must not restore: {s} {r}");
    assert!(!r.to_string().contains(PASSPHRASE));
    assert!(b.host().env().kv_get(AGENT_NS, "conv:a").unwrap().is_none(), "nothing restored by a failed attempt");
    // A damaged file fails the integrity check and writes nothing.
    let mut bad = file.clone();
    let mid = bad.len() / 2;
    bad[mid] ^= 0x01;
    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": b64(&bad), "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 400, "{r}");
    assert!(b.host().env().kv_get(AGENT_NS, "conv:a").unwrap().is_none());
    let mut cut = file.clone();
    cut.truncate(file.len() - 40);
    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": b64(&cut), "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 400, "a truncated file is refused: {r}");

    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": b64(&file), "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{r}");
    assert!(r["restored"]["kv"]["restored"].as_i64().unwrap() >= 2, "{r}");
    let env_b = b.host().env();
    assert_eq!(env_b.kv_get(AGENT_NS, "conv:a").unwrap().unwrap()["text"], format!("{CANARY} chat"));
    assert_eq!(env_b.kv_get("app:dev.mini.notes:local:ws_1", "note:1").unwrap().unwrap()["text"], format!("{CANARY} note"));
    let (s, contexts) = b.get("/api/v1/contexts").await;
    assert_eq!(s, 200, "{contexts}");
    assert!(contexts["local"].as_array().unwrap().contains(archived_workspace));
    assert!(contexts["local"].as_array().unwrap().contains(&existing));
    let (s, active) = b.put("/api/v1/contexts/active", json!({ "workspace": workspace_id })).await;
    assert_eq!(s, 200, "{active}");
    assert_eq!(active["active"]["workspace"], workspace_id);
    let active_notes_ns = format!("app:dev.mini.notes:{}", b.host().current_workspace().unwrap());
    assert_eq!(env_b.kv_get(&active_notes_ns, "draft").unwrap(), Some(json!(CANARY)));
    // The vault item came along and opens with machine B's own keys.
    let (s, r) = vault_reveal(&b, &vid).await;
    assert_eq!((s, r["secret"].as_str()), (200, Some(VAULT_PW)), "{r}");
    // History came with its actor and run name.
    let (_, h) = b.get("/api/v1/history?actor=agent").await;
    assert_eq!(h["entries"][0]["actor"]["run"], "run_9", "{h}");
    assert_eq!(h["entries"][0]["actor"]["runName"], "Find a flight", "{h}");
    // Restoring again adds nothing and overwrites nothing.
    env_b.kv_set(AGENT_NS, "conv:a", &json!({ "title": "newer", "text": "newer" })).unwrap();
    let (s, renamed) = call("PATCH", format!("{}/api/v1/local/workspaces/{workspace_id}", b.host().url()), &b.shell,
        Some(json!({ "name": "Renamed", "folder": b.dir.path() }))).await;
    assert_eq!(s, 200, "{renamed}");
    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": b64(&file), "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["restored"]["kv"]["restored"], 0, "{r}");
    assert_eq!(r["restored"]["workspaces"]["restored"], 0, "{r}");
    let (_, contexts) = b.get("/api/v1/contexts").await;
    assert!(contexts["local"].as_array().unwrap().contains(&renamed));
    assert_eq!(env_b.kv_get(AGENT_NS, "conv:a").unwrap().unwrap()["title"], "newer", "a restore never overwrites newer data");
    let (_, h) = b.get("/api/v1/history?actor=agent").await;
    assert_eq!(h["entries"].as_array().unwrap().len(), 1, "no duplicate history: {h}");

    // Nothing sealed was left in plaintext on either machine, and B's data is sealed under B's own keys.
    b.stop().await;
    a.stop().await;
    for t in [&a, &b] {
        let disk = profile_bytes(&t.profile());
        for needle in [CANARY, VAULT_PW] {
            assert!(!contains(&disk, needle), "{needle} on disk");
        }
    }
    logs_are_clean();
}

#[tokio::test]
async fn backup_keeps_all_history_and_activity_at_a_tied_page_boundary() {
    use mini_seal::backup::{self, BackupSecret};
    use mini_store::{HistoryActor, HistoryEntry, Store};

    let mut t = T::new_with_keys(MemoryKeyStore::new());
    let at = mini_contract::now_ms();
    let ids: Vec<_> = (0..1001).map(|n| format!("tied-{n:04}")).collect();
    {
        let store = Store::open_protected(&t.profile().join("mini.db")).unwrap();
        let _protection = mini_host::protect::DataProtection::start(&store, &t.profile(), Box::new(t.keys.clone()));
        for (n, id) in ids.iter().enumerate() {
            store.history_insert(&HistoryEntry {
                id: id.clone(),
                url: "https://history.example/".into(),
                title: if n == 0 { "Sentinel visit" } else { "Tied visit" }.into(),
                visited_at: at,
                actor: HistoryActor { kind: "person".into(), run: None, app: None, profile: None },
                workspace: None,
            }).unwrap();
            store.activity_insert(&mini_contract::ActivityEvent {
                id: id.clone(),
                at,
                actor: Actor::User,
                app_id: None,
                kind: "test.tied".into(),
                action: None,
                summary: format!("Event {n}"),
                result: "ok".into(),
                detail: json!({}),
                task: None,
                context: None,
            }).unwrap();
        }
    }
    t.boot().await;
    secret(PASSPHRASE);
    let (status, response) = t.post("/api/v1/data/backup", json!({ "passphrase": PASSPHRASE, "includeVault": false })).await;
    assert_eq!(status, 200);
    let file = unb64(response["file"].as_str().unwrap());
    let contents = backup::open(&file, &BackupSecret::Passphrase(PASSPHRASE)).unwrap();
    let doc: Value = serde_json::from_slice(&contents).unwrap();
    let expected_ids: Vec<_> = ids.iter().rev().map(String::as_str).collect();
    for section in ["history", "activity"] {
        let rows = doc[section].as_array().unwrap();
        assert_eq!(response["counts"][section], rows.len());
        let actual_ids: Vec<_> = rows.iter()
            .map(|e| e["id"].as_str().unwrap())
            .filter(|id| id.starts_with("tied-"))
            .collect();
        assert_eq!(actual_ids, expected_ids, "{section}");
    }

    let (status, before) = t.get(&format!("/api/v1/history?before={at}")).await;
    assert_eq!(status, 200);
    assert_eq!(before["entries"], json!([]));
    let (status, matching) = t.get(&format!("/api/v1/history?since={at}&q=sentinel&actor=person&profile=personal")).await;
    assert_eq!(status, 200);
    assert_eq!(matching["entries"].as_array().unwrap().len(), 1);
    assert_eq!(matching["entries"][0]["id"], ids[0]);
    t.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn a_v1_backup_restores_unnamed_local_workspace_data_under_its_original_id() {
    use mini_seal::backup::{self, BackupSecret, SealOptions};
    use sha2::{Digest, Sha256};

    let kv = json!([
        { "namespace": AGENT_NS, "key": "conv:a", "value": "chat", "updatedAt": 1 },
        { "namespace": "app:dev.mini.notes:local:ws_1", "key": "note:1", "value": "note", "updatedAt": 1 },
        { "namespace": "app:dev.mini.notes:ws_remote", "key": "note:2", "value": "remote", "updatedAt": 1 },
    ]);
    let doc = json!({
        "format": "mini-backup-data", "version": 1, "kv": kv,
        "counts": { "kv": 3 },
        "digests": { "kv": hex::encode(Sha256::digest(serde_json::to_vec(&kv).unwrap())) },
    });
    secret(PASSPHRASE);
    let file = backup::seal(&serde_json::to_vec(&doc).unwrap(), &BackupSecret::Passphrase(PASSPHRASE), &SealOptions::new("v1 fixture")).unwrap();
    let mut t = T::start().await;
    let (s, report) = t.post("/api/v1/data/restore", json!({ "file": b64(&file), "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{report}");
    assert_eq!(report["restored"]["workspaces"]["restored"], 1, "{report}");
    let (_, contexts) = t.get("/api/v1/contexts").await;
    let recovered = contexts["local"].as_array().unwrap().iter().find(|w| w["id"] == "local:ws_1").unwrap();
    assert_eq!(recovered["name"], "Recovered workspace (ws_1)");
    assert!(recovered.get("folder").is_none());
    assert_eq!(t.put("/api/v1/contexts/active", json!({ "workspace": "local:ws_1" })).await.0, 200);
    let env = t.host().env();
    assert_eq!(env.kv_get(AGENT_NS, "conv:a").unwrap(), Some(json!("chat")));
    assert_eq!(env.kv_get("app:dev.mini.notes:local:ws_1", "note:1").unwrap(), Some(json!("note")));
    t.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn a_backup_sealed_with_the_recovery_key_opens_with_it_alone() {
    let mut a = T::start().await;
    write_things(&a.host().env());
    let key = a.recovery_key().await;
    let (s, r) = a.post("/api/v1/data/backup", json!({ "recoveryKey": key, "includeVault": false })).await;
    assert_eq!(s, 200, "{r}");
    assert!(r["counts"].get("vault").map(|v| v == 0 || v.is_null()).unwrap_or(true), "the vault was left out: {r}");
    let file = r["file"].as_str().unwrap().to_string();
    let (_, i) = a.post("/api/v1/data/backup/inspect", json!({ "file": file })).await;
    assert_eq!(i["wrap"], "recovery", "{i}");
    a.stop().await;

    let mut b = T::start().await;
    // a passphrase is not the recovery key
    let (s, _) = b.post("/api/v1/data/restore", json!({ "file": file, "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 400);
    // the key, in a different spelling
    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": file, "recoveryKey": key.to_lowercase().replace('-', " ") })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(b.host().env().kv_get(AGENT_NS, "conv:a").unwrap().unwrap()["text"], format!("{CANARY} chat"));
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn backup_and_restore_need_an_approval_from_the_cli_and_are_refused_to_apps() {
    let mut t = T::start().await;
    write_things(&t.host().env());
    secret(PASSPHRASE);
    let cli = t.host().cli_token.clone();
    let url = format!("{}/api/v1/data/backup", t.host().url());
    let body = json!({ "passphrase": PASSPHRASE, "waitMs": 0 });
    let (s, r) = call("POST", url.clone(), &cli, Some(body.clone())).await;
    assert_eq!((s, r["status"].as_str()), (202, Some("pending")), "{r}");
    assert!(r.get("file").is_none());
    let rid = r["request"].as_str().unwrap().to_string();
    let (_, req) = t.get(&format!("/api/v1/requests/{rid}")).await;
    assert_eq!(req["via"], "cli");
    assert_eq!(req["risk"], "high", "{req}");
    assert!(!req.to_string().contains(PASSPHRASE), "the approval card never carries the passphrase");
    // the CLI cannot approve itself
    let (s, _) = call("POST", format!("{}/api/v1/requests/{rid}/decide", t.host().url()), &cli, Some(json!({ "decision": "allow_once" }))).await;
    assert_eq!(s, 403);
    let (s, _) = t.post(&format!("/api/v1/requests/{rid}/decide"), json!({ "decision": "allow_once" })).await;
    assert_eq!(s, 200);
    let (s, r) = call("POST", url.clone(), &cli, Some(body.clone())).await;
    assert_eq!(s, 200, "{r}");
    let file = r["file"].as_str().unwrap().to_string();
    // once only
    let (s, _) = call("POST", url.clone(), &cli, Some(body.clone())).await;
    assert_eq!(s, 202);

    // restore: the same, bound to this file
    let rurl = format!("{}/api/v1/data/restore", t.host().url());
    let rbody = json!({ "file": file, "passphrase": PASSPHRASE, "waitMs": 0 });
    let (s, r) = call("POST", rurl.clone(), &cli, Some(rbody.clone())).await;
    assert_eq!((s, r["status"].as_str()), (202, Some("pending")), "{r}");
    let rid2 = r["request"].as_str().unwrap().to_string();
    let (s, _) = t.post(&format!("/api/v1/requests/{rid2}/decide"), json!({ "decision": "allow_once" })).await;
    assert_eq!(s, 200);
    // an allowance for this file is not one for another
    let other = b64(b"MINIBACKUP\nbut something else");
    let (s, _) = call("POST", rurl.clone(), &cli, Some(json!({ "file": other, "passphrase": PASSPHRASE, "waitMs": 0 }))).await;
    assert_eq!(s, 400, "not a backup: refused before any approval is raised");
    let (s, r) = call("POST", rurl.clone(), &cli, Some(rbody.clone())).await;
    assert_eq!(s, 200, "{r}");

    // the person's setting can close the channel
    let (s, _) = t.put("/api/v1/settings", json!({ "privacy.release.cli": "deny" })).await;
    assert_eq!(s, 200);
    let (s, _) = call("POST", url, &cli, Some(body)).await;
    assert_eq!(s, 403);
    t.stop().await;
    logs_are_clean();
}

// ---------------------------------------------------------------- lock

#[tokio::test]
async fn locking_by_hand_refuses_sealed_reads_and_the_keychain_does_not_undo_it() {
    let mut t = T::start().await;
    write_things(&t.host().env());
    let key = t.recovery_key().await;

    let st = t.status().await;
    assert_eq!(st["autoLock"]["idleMinutes"], 0, "off by default with an OS slot: {st}");
    assert_eq!(st["autoLock"]["onSleep"], false, "{st}");
    let (s, r) = t.put("/api/v1/data-protection/auto-lock", json!({ "idleMinutes": 15, "onSleep": true })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["autoLock"]["idleMinutes"], 15);
    assert_eq!(r["autoLock"]["onSleep"], true);
    for bad in [json!({ "idleMinutes": -1 }), json!({ "idleMinutes": 100000 }), json!({ "idleMinutes": "soon" }), json!({ "onSleep": "yes" })] {
        let (s, _) = t.put("/api/v1/data-protection/auto-lock", bad).await;
        assert_eq!(s, 400);
    }

    let (s, r) = t.post("/api/v1/data-protection/lock", json!({ "reason": "idle" })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!((r["state"].as_str(), r["reason"].as_str()), (Some("locked"), Some("user_locked")));
    assert_eq!(r["canRetryOs"], false, "the keychain must not undo a deliberate lock: {r}");
    assert_eq!(r["canUseRecovery"], true);
    let e = t.host().env().kv_get(AGENT_NS, "conv:a").unwrap_err();
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "sealed_locked");
    let (s, h) = t.get("/api/v1/history").await;
    assert_eq!((s, h["error"]["detail"]["reason"].as_str()), (409, Some("sealed_locked")), "{h}");
    // the activity log records who locked it and why, never anything sealed
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1" })).await;
    assert!(s == 400 || s == 409, "{s} {r}");
    assert_eq!(t.status().await["state"], "locked");
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": key })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["state"], "ready");
    assert_eq!(t.host().env().kv_get(AGENT_NS, "conv:a").unwrap().unwrap()["text"], format!("{CANARY} chat"));
    // a lock is not remembered across a restart: the keychain opens it, as before
    t.post("/api/v1/data-protection/lock", json!({})).await;
    t.stop().await;
    t.boot().await;
    assert_eq!(t.status().await["state"], "ready");
    assert_eq!(t.status().await["autoLock"]["idleMinutes"], 15, "the setting is kept");
    t.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn a_passphrase_only_profile_locks_on_sleep_by_default() {
    let keys = MemoryKeyStore::new();
    keys.set_unavailable(Some("no Secret Service is running"));
    let mut t = T::new_with_keys(keys);
    t.boot().await;
    let (s, r) = t.post("/api/v1/data-protection/setup", json!({ "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{r}");
    let st = t.status().await;
    assert_eq!(st["autoLock"]["onSleep"], true, "no OS slot, so sleep locks by default: {st}");
    assert_eq!(st["autoLock"]["idleMinutes"], 0);
    let (s, r) = t.post("/api/v1/data-protection/lock", json!({ "reason": "sleep" })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["canUsePassphrase"], true);
    assert_eq!(r["hasOsSlot"], false);
    let (s, _) = t.post("/api/v1/data-protection/unlock", json!({ "passphrase": "wrong wrong wrong" })).await;
    assert_eq!(s, 400);
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{r}");
    t.stop().await;
    logs_are_clean();
}

// ---------------------------------------------------------------- retention declared by apps

fn pkg(dir: &Path, manifest: &Value) -> PathBuf {
    let out = dir.join("t.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html><title>x</title>".into()), ("worker.js", "export default {};".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into())] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

async fn install(t: &T, manifest: Value) {
    let p = pkg(t.dir.path(), &manifest);
    let (st, r) = t.post("/api/v1/apps/install", json!({ "source": { "kind": "file", "path": p }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = t.post("/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv"] })).await;
        assert_eq!(st, 200, "{r}");
    }
}

fn manifest_with(retention: Value) -> Value {
    json!({
        "schema": "mini.app/v1", "id": "dev.test.ret", "name": "Ret", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane", "full-page"]}],
        "capabilities": [{"id": "storage.kv", "reason": "x"}],
        "actions": [{"id": "ret.ping.v1", "title": "Ping", "sideEffect": "none", "handler": "worker"}],
        "retention": retention
    })
}

#[tokio::test]
async fn an_app_declares_how_long_its_data_is_kept_and_the_sweep_honours_it() {
    let mut t = T::start().await;
    install(&t, manifest_with(json!([{ "prefix": "chat:", "class": "transcripts", "days": 7 }, { "prefix": "visits:", "class": "history" }]))).await;
    let env = t.host().env();
    let ns = "app:dev.test.ret:local:ws_1";
    env.kv_set(ns, "chat:old", &json!("x")).unwrap();
    env.kv_set(ns, "other:old", &json!("y")).unwrap();
    env.kv_set(AGENT_NS, "conv:eight-days", &json!("z")).unwrap();
    let day = 86_400_000i64;
    let now = mini_contract::now_ms();
    // The first sweep after an upgrade waits for the person's answer.
    let (s, _) = t.post("/api/v1/data-protection/retention/answer", json!({ "choice": "delete" })).await;
    assert_eq!(s, 200);
    let (_, r) = t.post("/api/v1/data-protection/retention/sweep", json!({ "now": now + 6 * day })).await;
    assert_eq!(r["report"]["transcripts"], 0, "six days old: within the app's seven: {r}");
    assert!(env.kv_get(ns, "chat:old").unwrap().is_some());
    let (_, r) = t.post("/api/v1/data-protection/retention/sweep", json!({ "now": now + 8 * day })).await;
    assert_eq!(r["report"]["transcripts"], 1, "only the declared prefix, only past the app's period: {r}");
    assert!(env.kv_get(ns, "chat:old").unwrap().is_none(), "declared and past its period");
    assert!(env.kv_get(ns, "other:old").unwrap().is_some(), "other keys are not covered by the declaration");
    assert!(env.kv_get(AGENT_NS, "conv:eight-days").unwrap().is_some(), "the person's 30 days still protects built-in transcripts");

    // The person's setting is a ceiling the app cannot raise.
    let (s, _) = t.put("/api/v1/data-protection/retention", json!({ "transcripts": 3 })).await;
    assert_eq!(s, 200);
    env.kv_set(ns, "chat:new", &json!("x")).unwrap();
    let (_, r) = t.post("/api/v1/data-protection/retention/sweep", json!({ "now": now + 4 * day })).await;
    assert_eq!(r["report"]["transcripts"], 2, "the declared key and the built-in transcript, both past three days: {r}");
    assert!(env.kv_get(ns, "chat:new").unwrap().is_none(), "three days beats the app's seven");
    t.stop().await;

    // An invalid declaration does not install.
    let t2 = T::start().await;
    let p = pkg(t2.dir.path(), &manifest_with(json!([{ "prefix": "a:", "class": "audit" }])));
    let (st, r) = t2.post("/api/v1/apps/install", json!({ "source": { "kind": "file", "path": p }, "scope": { "kind": "user" } })).await;
    assert_ne!(st, 200, "{r}");
    assert!(r.to_string().contains("retention"), "{r}");
    logs_are_clean();
}

// ---------------------------------------------------------------- history run names

#[tokio::test]
async fn agent_visits_carry_the_run_name_and_private_tabs_never_appear() {
    let mut t = T::start().await;
    let (_, r) = t.post("/api/v1/history", json!({ "url": "https://a.example/x", "title": "Mine" })).await;
    assert_eq!(r["entry"]["actor"], json!({ "kind": "person" }));
    let (_, r) = t.post("/api/v1/history", json!({ "url": "https://b.example/y", "title": "Theirs", "actor": { "kind": "agent", "run": "run_7", "app": "dev.mini.agent", "runName": "Compare laptops" } })).await;
    assert_eq!(r["recorded"], true, "{r}");
    let (_, r) = t.post("/api/v1/history", json!({ "url": "https://private.example/", "title": "P", "private": true, "actor": { "kind": "agent", "run": "run_7", "app": "dev.mini.agent" } })).await;
    assert_eq!(r["recorded"], false);

    let (_, h) = t.get("/api/v1/history?limit=10").await;
    let rows = h["entries"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{h}");
    let agent = rows.iter().find(|e| e["actor"]["kind"] == "agent").unwrap();
    assert_eq!(agent["actor"]["runName"], "Compare laptops", "{h}");
    assert!(rows.iter().find(|e| e["actor"]["kind"] == "person").unwrap()["actor"].get("runName").is_none());
    assert!(!h.to_string().contains("private.example"));
    // search narrows by actor and by text
    let (_, h) = t.get("/api/v1/history?actor=agent&q=Theirs").await;
    assert_eq!(h["entries"].as_array().unwrap().len(), 1);
    // run names are stored sealed with the rest of the profile, not as plaintext
    t.stop().await;
    assert!(!contains(&profile_bytes(&t.profile()), "Compare laptops"), "the run name is on disk in plaintext");
    assert!(!contains(&profile_bytes(&t.profile()), "b.example"));
    logs_are_clean();
}

#[tokio::test]
async fn the_browser_app_mirrors_visits_with_its_own_token_and_other_apps_cannot() {
    let mut t = T::start().await;
    let mut browser = manifest_with(json!([]));
    browser["id"] = json!("dev.mini.browser");
    browser["name"] = json!("Browser");
    browser["actions"][0]["id"] = json!("browser.ping.v1");
    install(&t, browser).await;
    let (s, r) = t.post("/api/v1/apps/dev.mini.browser/token", json!({})).await;
    assert_eq!(s, 200, "{r}");
    let tok = r["token"].as_str().unwrap().to_string();
    let url = |p: &str| format!("{}{p}", t.host().url());

    let (s, r) = call("POST", url("/api/v1/history"), &tok, Some(json!({ "url": "https://fares.example/", "title": "Fares", "actor": { "kind": "agent", "run": "run_5", "runName": "Find a flight" } }))).await;
    assert_eq!((s, r["recorded"].as_bool()), (200, Some(true)), "{r}");
    let id = r["entry"]["id"].as_str().unwrap().to_string();
    let (s, r) = call("POST", url("/api/v1/history"), &tok, Some(json!({ "url": "https://mine.example/", "title": "Mine" }))).await;
    assert_eq!(s, 200, "{r}");
    let (s, r) = call("POST", url("/api/v1/history"), &tok, Some(json!({ "url": "https://secret.example/", "private": true }))).await;
    assert_eq!((s, r["recorded"].as_bool()), (200, Some(false)));

    let (s, r) = call("GET", url("/api/v1/history?limit=10"), &tok, None).await;
    assert_eq!(s, 200, "{r}");
    let rows = r["entries"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{r}");
    let agent = rows.iter().find(|e| e["actor"]["kind"] == "agent").unwrap();
    assert_eq!((agent["actor"]["run"].as_str(), agent["actor"]["runName"].as_str()), (Some("run_5"), Some("Find a flight")));
    assert!(!r.to_string().contains("secret.example"));

    // one row, then everything
    let (s, r) = call("DELETE", url(&format!("/api/v1/history?id={id}")), &tok, None).await;
    assert_eq!((s, r["cleared"].as_i64()), (200, Some(1)), "{r}");
    let (s, r) = call("POST", url("/api/v1/data/clear-browsing"), &tok, Some(json!({}))).await;
    assert_eq!(s, 200, "{r}");
    let (_, r) = t.get("/api/v1/history").await;
    assert!(r["entries"].as_array().unwrap().is_empty());

    // another app: no history at all
    let (_, r) = t.post("/api/v1/apps/dev.test.ret/token", json!({})).await;
    assert!(r.get("token").is_none(), "not installed: {r}");
    install(&t, manifest_with(json!([]))).await;
    let (_, r) = t.post("/api/v1/apps/dev.test.ret/token", json!({})).await;
    let other = r["token"].as_str().unwrap().to_string();
    for (m, p) in [("GET", "/api/v1/history"), ("POST", "/api/v1/history"), ("POST", "/api/v1/data/clear-browsing")] {
        let (s, r) = call(m, url(p), &other, Some(json!({ "url": "https://x.example/" }))).await;
        assert_eq!(s, 403, "{m} {p}: {r}");
    }
    t.stop().await;
    logs_are_clean();
}

// ---------------------------------------------------------------- history per Browser profile (Prompt 33)

#[tokio::test]
async fn each_browser_profile_has_its_own_history_and_one_project_clears_alone() {
    let mut t = T::start().await;
    for (url, profile) in [("https://site.example/me", Value::Null), ("https://site.example/acme", json!("project-acme")), ("https://site.example/beta", json!("project-beta"))] {
        let (s, r) = t.post("/api/v1/history", json!({ "url": url, "title": "t", "profile": profile })).await;
        assert_eq!(s, 200, "{r}");
    }
    let urls = |h: &Value| -> Vec<String> { h["entries"].as_array().unwrap().iter().map(|e| e["url"].as_str().unwrap().to_string()).collect() };
    assert_eq!(urls(&t.get("/api/v1/history?profile=personal").await.1), ["https://site.example/me"]);
    let (_, h) = t.get("/api/v1/history?profile=project-acme").await;
    assert_eq!(urls(&h), ["https://site.example/acme"]);
    assert_eq!(h["entries"][0]["actor"]["profile"], "project-acme");
    assert_eq!(t.get("/api/v1/history").await.1["entries"].as_array().unwrap().len(), 3, "the unfiltered list has every profile");
    // a profile that is not a store is refused, never matched
    assert_eq!(t.post("/api/v1/history", json!({ "url": "https://x.example/", "profile": "agent" })).await.0, 400);
    assert_eq!(t.get("/api/v1/history?profile=project-../x").await.0, 400);
    // clearing one project's history leaves the other profiles alone
    let (s, r) = call("DELETE", format!("{}/api/v1/history?profile=project-acme", t.host().url()), &t.host().shell_token, None).await;
    assert_eq!((s, r["cleared"].clone()), (200, json!(1)), "{r}");
    assert!(urls(&t.get("/api/v1/history?profile=project-acme").await.1).is_empty());
    assert_eq!(urls(&t.get("/api/v1/history?profile=project-beta").await.1), ["https://site.example/beta"]);
    assert_eq!(urls(&t.get("/api/v1/history?profile=personal").await.1), ["https://site.example/me"]);
    // the profile survives a restart (reopening Mini)
    t.stop().await;
    t.boot().await;
    assert_eq!(t.get("/api/v1/history?profile=project-beta").await.1["entries"][0]["actor"]["profile"], "project-beta");
    t.stop().await;
}

// ---------------------------------------------------------------- history by workspace (Labs)

/// A token of one agent run of `app`, as the dispatcher mints it.
fn agent_token(t: &T, app: &str) -> String {
    use sha2::{Digest, Sha256};
    let hash = |s: &str| hex::encode(Sha256::digest(s.as_bytes()));
    let store = mini_store::Store::open(&t.profile().join("mini.db")).unwrap();
    let mut row = store.token_lookup(&hash(&t.shell)).unwrap().unwrap();
    let token = format!("fixture-agent-run-of-{app}");
    row.hash = hash(&token);
    row.kind = mini_store::TokenKind::AgentRun;
    row.app_id = Some(app.into());
    row.meta = json!({ "runId": "run_7" });
    store.token_insert(&row).unwrap();
    token
}

#[tokio::test]
async fn a_visit_says_its_workspace_to_the_browser_and_never_to_an_agent() {
    let mut t = T::start().await;
    let mut browser = manifest_with(json!([]));
    browser["id"] = json!("dev.mini.browser");
    browser["name"] = json!("Browser");
    browser["actions"][0]["id"] = json!("browser.ping.v1");
    install(&t, browser).await;
    let tok = t.post("/api/v1/apps/dev.mini.browser/token", json!({})).await.1["token"].as_str().unwrap().to_string();
    let url = |p: &str| format!("{}{p}", t.host().url());
    let (s, r) = call("POST", url("/api/v1/history"), &tok, Some(json!({ "url": "https://work.example/", "title": "W", "workspace": "local:ws_work" }))).await;
    assert_eq!((s, r["entry"]["workspace"].as_str()), (200, Some("local:ws_work")), "{r}");
    // An older Browser says nothing of it, and the row says nothing either.
    let (_, r) = call("POST", url("/api/v1/history"), &tok, Some(json!({ "url": "https://old.example/", "title": "O" }))).await;
    assert!(r["entry"].get("workspace").is_none(), "{r}");
    for bad in [json!(""), json!(7), json!("a\nb"), json!("x".repeat(201))] {
        assert_eq!(call("POST", url("/api/v1/history"), &tok, Some(json!({ "url": "https://x.example/", "workspace": bad }))).await.0, 400);
    }
    let (_, mine) = call("GET", url("/api/v1/history"), &tok, None).await;
    assert!(mine.to_string().contains("local:ws_work"), "{mine}");
    // An agent reads what it could before: the pages, not where they were opened, with a search or without. The Browser's own
    // agent runs are agents too.
    for app in ["dev.mini.agent", "dev.mini.browser"] {
        let agent = agent_token(&t, app);
        for p in ["/api/v1/history", "/api/v1/history?q=work", "/api/v1/history?workspace=local:ws_work"] {
            let (s, r) = call("GET", url(p), &agent, None).await;
            assert_eq!(s, 200, "{r}");
            assert!(r.to_string().contains("work.example") && !r.to_string().contains("ws_work"), "{app} {p}: {r}");
        }
        assert_eq!(call("GET", url("/api/v1/history"), &agent, None).await.1["entries"].as_array().unwrap().len(), mine["entries"].as_array().unwrap().len() + usize::from(app == "dev.mini.browser"), "the field never narrows an agent's list");
        // Nor can it say one, or delete one workspace's history.
        let (s, r) = call("POST", url("/api/v1/history"), &agent, Some(json!({ "url": "https://agent.example/", "workspace": "local:ws_work" }))).await;
        assert_eq!(s, 200, "{r}");
        assert!(r["entry"].get("workspace").is_none(), "{r}");
        assert_eq!(call("DELETE", url("/api/v1/history?workspace=local:ws_work"), &agent, None).await.0, 403);
    }
    let (_, r) = t.get("/api/v1/history?limit=50").await;
    assert_eq!(r.to_string().matches("ws_work").count(), 1, "only the Browser's own visit says it: {r}");
    t.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn clearing_one_workspace_takes_its_visits_and_says_what_is_left() {
    let mut t = T::start().await;
    let visit = |url: &str, at: i64, ws: Value| json!({ "url": url, "title": "t", "visitedAt": at, "workspace": ws });
    // Two visits from before the workspace was kept: the Browser's list of Work holds one of them.
    for v in [
        visit("https://old-work.example/", 10, Value::Null),
        visit("https://old-unknown.example/", 11, Value::Null),
        visit("https://work.example/", 20, json!("local:ws_work")),
        visit("https://home.example/", 21, json!("local:ws_home")),
    ] {
        assert_eq!(t.post("/api/v1/history", v).await.0, 200);
    }
    let list = |url: &str, at: i64| json!({ "url": url, "title": "t", "visitedAt": at, "by": "you" });
    let env = t.host().env();
    env.kv_set("app:dev.mini.browser:local:ws_work", "browser.history", &json!([list("https://old-work.example/", 10), list("https://work.example/", 20)])).unwrap();
    env.kv_set("app:dev.mini.browser:local:ws_home", "browser.history", &json!([list("https://home.example/", 21)])).unwrap();
    let del = |q: &str| call("DELETE", format!("{}/api/v1/history?workspace={q}", t.host().url()), &t.shell, None);
    // Nothing is deleted on a request that does not read.
    for bad in ["", "local:ws_work&since=soon"] {
        assert_eq!(del(bad).await.0, 400);
    }
    let count = |h: &Value| h["entries"].as_array().unwrap().len();
    assert_eq!(count(&t.get("/api/v1/history").await.1), 4);
    let (s, r) = del("local:ws_work&since=15").await;
    assert_eq!((s, r["host"].as_i64(), r["browserApp"].as_i64(), r["left"].as_i64()), (200, Some(1), Some(1), Some(0)), "{r}");
    let (s, r) = del("local:ws_work").await;
    assert_eq!((s, r["host"].as_i64(), r["browserApp"].as_i64(), r["left"].as_i64()), (200, Some(1), Some(1), Some(1)), "{r}");
    let (_, h) = t.get("/api/v1/history").await;
    let left: Vec<&str> = h["entries"].as_array().unwrap().iter().map(|e| e["url"].as_str().unwrap()).collect();
    assert_eq!(left, ["https://home.example/", "https://old-unknown.example/"]);
    assert_eq!(env.kv_get("app:dev.mini.browser:local:ws_home", "browser.history").unwrap().unwrap().as_array().unwrap().len(), 1);
    t.stop().await;
    logs_are_clean();
}
