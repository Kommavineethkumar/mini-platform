//! Data protection end to end (docs/design/data-protection.md DP1 to DP7, DECISIONS D7, D9, D10, D13):
//! a fresh profile seals, an upgrade migrates and resumes, a lost key never overwrites, the recovery key
//! unlocks, rotation, retention by policy, history actor, CLI and MCP gates, and no canary on disk.

use mini_contract::{Actor, BoxFuture, Context, HostEnv, InstalledApp, InvokeRequest, InvokeResponse, MiniResult, WorkerExecutor};
use mini_host::protect::DataProtection;
use mini_host::seal::osstore::MemoryKeyStore;
use mini_host::{HostBuilder, RunningHost};
use mini_store::Store;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const CANARY: &str = "CANARY-7f3a9c-do-not-store-in-plaintext";

struct Echo;
impl WorkerExecutor for Echo {
    fn run(&self, app: InstalledApp, action: String, input: Value, actor: Actor, _c: Context, _t: Option<String>, _e: Arc<dyn HostEnv>) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async move { Ok(json!({ "app": app.id, "action": action, "input": input, "actor": actor, "secret": CANARY })) })
    }
}

async fn call(method: &str, url: String, token: &str, body: Option<Value>, extra: Option<(&str, &str)>) -> (u16, Value) {
    let (method, token) = (method.to_string(), format!("Bearer {token}"));
    let extra = extra.map(|(a, b)| (a.to_string(), b.to_string()));
    tokio::task::spawn_blocking(move || {
        let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
            let res = match method.as_str() {
                "GET" => {
                    let mut r = a.get(&url).header("Authorization", &token);
                    if let Some((k, v)) = &extra {
                        r = r.header(k, v);
                    }
                    r.call()
                }
                "DELETE" => a.delete(&url).header("Authorization", &token).call(),
                "PUT" => a.put(&url).header("Authorization", &token).header("Content-Type", "application/json").send(body_bytes.clone()),
                _ => {
                    let mut r = a.post(&url).header("Authorization", &token).header("Content-Type", "application/json");
                    if let Some((k, v)) = &extra {
                        r = r.header(k, v);
                    }
                    r.send(body_bytes.clone())
                }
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
        let dir = tempfile::tempdir().unwrap();
        T { dir, host: None, keys, shell: String::new() }
    }
    async fn start() -> T {
        let mut t = Self::new_with_keys(MemoryKeyStore::new());
        t.boot().await;
        t
    }
    async fn boot(&mut self) {
        let host = HostBuilder::new(self.profile()).os_keystore(self.keys.clone()).port(0).ui_dir(None).write_runtime_file(false).worker(Arc::new(Echo)).build().unwrap().serve().await.unwrap();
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
        call("GET", format!("{}{p}", self.host().url()), &self.shell, None, None).await
    }
    async fn post(&self, p: &str, b: Value) -> (u16, Value) {
        call("POST", format!("{}{p}", self.host().url()), &self.shell, Some(b), None).await
    }
    async fn status(&self) -> Value {
        let (s, v) = self.get("/api/v1/data-protection/status").await;
        assert_eq!(s, 200, "{v}");
        v
    }
}

/// Bytes of the database, its WAL and shared memory file.
fn disk_bytes(profile: &Path) -> Vec<u8> {
    let mut all = Vec::new();
    for f in ["mini.db", "mini.db-wal", "mini.db-shm"] {
        if let Ok(b) = std::fs::read(profile.join(f)) {
            all.extend(b);
        }
    }
    all
}

fn contains(hay: &[u8], needle: &str) -> bool {
    hay.windows(needle.len()).any(|w| w == needle.as_bytes())
}

fn write_things(env: &Arc<dyn HostEnv>, tag: &str) {
    env.kv_set("app:dev.mini.agent:local:ws_1", &format!("conv:{tag}"), &json!({ "title": "t", "text": format!("{CANARY} {tag}") })).unwrap();
    env.kv_set("app:dev.mini.browser:local:ws_1", "browser.history", &json!([{ "url": format!("https://{CANARY}.example/"), "title": "x", "visitedAt": 1, "by": "you" }])).unwrap();
    env.log_activity(mini_contract::ActivityEvent {
        id: format!("act_{tag}"),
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

#[tokio::test]
async fn fresh_profile_seals_and_leaves_no_canary() {
    let mut t = T::start().await;
    let st = t.status().await;
    assert_eq!(st["state"], "ready", "{st}");
    assert_eq!(st["recovery"]["acknowledged"], false);
    assert_eq!(st["unlockedBy"], "os");
    let env = t.host().env();
    write_things(&env, "a");
    // history through the API, and a request detail
    let (s, _) = t.post("/api/v1/history", json!({ "url": format!("https://{CANARY}.example/h"), "title": CANARY })).await;
    assert_eq!(s, 200);
    // read back unsealed through the host
    assert_eq!(env.kv_get("app:dev.mini.agent:local:ws_1", "conv:a").unwrap().unwrap()["text"], format!("{CANARY} a"));
    // while running (WAL present) and after stop and checkpoint
    assert!(!contains(&disk_bytes(&t.profile()), CANARY), "canary in the database or WAL while running");
    t.stop().await;
    assert!(!contains(&disk_bytes(&t.profile()), CANARY), "canary in the database or WAL after stop");
    // a restart with the same keystore reads it again
    t.boot().await;
    let env = t.host().env();
    assert_eq!(env.kv_get("app:dev.mini.agent:local:ws_1", "conv:a").unwrap().unwrap()["text"], format!("{CANARY} a"));
    let (_, h) = t.get("/api/v1/history?q=h").await;
    assert_eq!(h["entries"][0]["actor"]["kind"], "person");
    t.stop().await;
}

#[tokio::test]
async fn upgrade_migrates_in_place_and_resumes_after_a_kill() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    // A profile from before sealing: plaintext through the old store path.
    {
        let old = Store::open(&profile.join("mini.db")).unwrap();
        for i in 0..25 {
            old.kv_set("app:dev.mini.agent:local:ws_1", &format!("conv:{i:02}"), &json!({ "text": format!("{CANARY} {i}") })).unwrap();
        }
        old.kv_set("core:badges", "dev.x", &json!(3)).unwrap();
        old.kv_set("core:retention", "preview", &json!({ "firstSeenAt": 1, "answered": "keep", "keepBefore": 1 })).unwrap();
    }
    assert!(contains(&disk_bytes(&profile), CANARY));
    let keys = MemoryKeyStore::new();
    let open = || {
        let store = Store::open_protected(&profile.join("mini.db")).unwrap();
        let dp = DataProtection::start(&store, &profile, Box::new(keys.clone()));
        (store, dp)
    };
    {
        let (store, dp) = open();
        assert!(dp.is_unlocked());
        // Waits for the recovery key to be saved.
        let (done, rep) = dp.migrate(&store, 5, None, &|_| {}).unwrap();
        assert!(!done);
        assert_eq!(rep["waiting"], "recovery_key");
        assert!(contains(&disk_bytes(&profile), CANARY), "nothing is sealed before the key is saved");
        let shown = dp.recovery_for_display().unwrap().unwrap();
        assert!(!shown.key.is_empty());
        dp.acknowledge().unwrap();
        // Two batches of five, then the process "dies".
        let (done, rep) = dp.migrate(&store, 5, Some(2), &|_| {}).unwrap();
        assert!(!done, "{rep}");
        let left: i64 = store.count_unsealed().unwrap().iter().map(|(_, n)| n).sum();
        assert!(left > 0 && left < 25, "partly sealed: {left}");
        // reads work in the middle: mixed plaintext and sealed rows
        for i in 0..25 {
            assert_eq!(store.kv_get("app:dev.mini.agent:local:ws_1", &format!("conv:{i:02}")).unwrap().unwrap()["text"], format!("{CANARY} {i}"));
        }
        // drop without a clean shutdown
    }
    {
        let (store, dp) = open();
        assert!(dp.is_unlocked(), "same keyring, same key");
        let (done, rep) = dp.migrate(&store, 5, None, &|_| {}).unwrap();
        assert!(done, "{rep}");
        assert_eq!(store.count_unsealed().unwrap().iter().map(|(_, n)| n).sum::<i64>(), 0);
        assert_eq!(store.kv_get("core:badges", "dev.x").unwrap(), Some(json!(3)), "pre-unlock namespaces stay plain");
        assert_eq!(store.kv_get("app:dev.mini.agent:local:ws_1", "conv:07").unwrap().unwrap()["text"], format!("{CANARY} 7"));
    }
    assert!(!contains(&disk_bytes(&profile), CANARY), "plaintext survived the migration (WAL or freed pages)");
}

#[tokio::test]
async fn a_lost_key_locks_and_never_creates_a_new_one() {
    let mut t = T::start().await;
    write_things(&t.host().env(), "a");
    t.stop().await;
    let kr_before = std::fs::read(t.profile().join("keys/keyring.json")).unwrap();
    // The keychain entry is gone (reset, other machine).
    t.keys = MemoryKeyStore::new();
    t.boot().await;
    let st = t.status().await;
    assert_eq!(st["state"], "locked", "{st}");
    assert_eq!(st["reason"], "os_key_lost");
    let env = t.host().env();
    let e = env.kv_get("app:dev.mini.agent:local:ws_1", "conv:a").unwrap_err();
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "sealed_locked");
    let e = env.kv_set("app:dev.mini.agent:local:ws_1", "conv:b", &json!(CANARY)).unwrap_err();
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "sealed_locked", "writes refuse; nothing is stored as plaintext");
    // an app call over HTTP gets the same reason
    let (s, h) = t.get("/api/v1/history").await;
    assert_eq!(s, 409, "{h}");
    assert_eq!(h["error"]["detail"]["reason"], "sealed_locked");
    // the file is untouched
    assert_eq!(std::fs::read(t.profile().join("keys/keyring.json")).unwrap(), kr_before);
    assert!(!contains(&disk_bytes(&t.profile()), CANARY));
    // wrong passphrase / wrong recovery key do not unlock and do not change the file
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1" })).await;
    assert!(s == 400 || s == 409, "{r}");
    t.stop().await;
    // keyring.json lost while sealed data exists: no new keyring
    std::fs::remove_file(t.profile().join("keys/keyring.json")).unwrap();
    t.keys = MemoryKeyStore::new();
    t.boot().await;
    let st = t.status().await;
    assert_eq!(st["state"], "locked");
    assert_eq!(st["reason"], "keyring_lost");
    assert!(!t.profile().join("keys/keyring.json").exists(), "no key was created over existing sealed data");
    t.stop().await;
}

#[tokio::test]
async fn recovery_key_unlocks_and_repairs_the_keychain_slot() {
    let mut t = T::start().await;
    write_things(&t.host().env(), "a");
    let (s, r) = t.get("/api/v1/data-protection/recovery-key").await;
    assert_eq!(s, 200);
    assert_eq!(r["pending"], true);
    let key = r["recovery"]["key"].as_str().unwrap().to_string();
    assert!(r["recovery"]["sheet"].as_str().unwrap().contains("MINI RECOVERY KEY"));
    assert!(r["recovery"]["fileName"].as_str().unwrap().ends_with(".txt"));
    let (s, _) = t.post("/api/v1/data-protection/recovery-key/acknowledge", json!({})).await;
    assert_eq!(s, 200);
    let (_, r) = t.get("/api/v1/data-protection/recovery-key").await;
    assert_eq!(r["pending"], false, "shown once");
    t.stop().await;
    t.keys = MemoryKeyStore::new();
    t.boot().await;
    assert_eq!(t.status().await["state"], "locked");
    // a typo is caught and offered as a fix, not accepted
    let mut typo = key.clone().into_bytes();
    typo[0] = if typo[0] == b'7' { b'8' } else { b'7' };
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": String::from_utf8(typo).unwrap() })).await;
    assert_eq!(s, 400, "{r}");
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "recoveryKey": key.to_lowercase().replace('-', " ") })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["state"], "ready");
    assert_eq!(r["unlockedBy"], "recovery");
    assert_eq!(r["result"]["osSlotRepaired"], true);
    assert_eq!(t.host().env().kv_get("app:dev.mini.agent:local:ws_1", "conv:a").unwrap().unwrap()["text"], format!("{CANARY} a"));
    t.stop().await;
    // the next start unlocks by itself again
    t.boot().await;
    assert_eq!(t.status().await["state"], "ready");
    t.stop().await;
}

#[tokio::test]
async fn without_a_keystore_the_shell_must_choose_a_passphrase() {
    let keys = MemoryKeyStore::new();
    keys.set_unavailable(Some("no Secret Service is running"));
    let mut t = T::new_with_keys(keys);
    t.boot().await;
    let st = t.status().await;
    assert_eq!(st["state"], "needs_setup", "{st}");
    let env = t.host().env();
    assert_eq!(env.kv_set("app:dev.x:local:ws_1", "k", &json!(CANARY)).unwrap_err().detail.unwrap()["reason"], "sealed_locked");
    let (s, r) = t.post("/api/v1/data-protection/setup", json!({ "passphrase": "short" })).await;
    assert_eq!(s, 400, "{r}");
    let (s, r) = t.post("/api/v1/data-protection/setup", json!({ "passphrase": "a long enough phrase" })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["state"], "ready");
    assert_eq!(r["unlockedBy"], "passphrase");
    assert!(!t.profile().join("keys").read_dir().unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".key")), "no key file was written");
    env.kv_set("app:dev.x:local:ws_1", "k", &json!(CANARY)).unwrap();
    t.stop().await;
    t.boot().await;
    let st = t.status().await;
    assert_eq!(st["state"], "locked");
    assert_eq!(st["reason"], "needs_passphrase");
    let (s, _) = t.post("/api/v1/data-protection/unlock", json!({ "passphrase": "not the phrase" })).await;
    assert_eq!(s, 400);
    let (s, r) = t.post("/api/v1/data-protection/unlock", json!({ "passphrase": "a long enough phrase" })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(t.host().env().kv_get("app:dev.x:local:ws_1", "k").unwrap(), Some(json!(CANARY)));
    t.stop().await;
    assert!(!contains(&disk_bytes(&t.profile()), CANARY));
}

#[tokio::test]
async fn regenerating_the_recovery_key_rotates_and_retires_old_keys() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let keys = MemoryKeyStore::new();
    let store = Store::open_protected(&profile.join("mini.db")).unwrap();
    let dp = DataProtection::start(&store, &profile, Box::new(keys.clone()));
    let old = dp.recovery_for_display().unwrap().unwrap();
    dp.acknowledge().unwrap();
    for i in 0..12 {
        store.kv_set("app:dev.x:local:ws_1", &format!("k{i}"), &json!({ "v": CANARY })).unwrap();
    }
    let new = dp.regenerate(&store, true).unwrap();
    assert_ne!(old.key, new.key);
    assert_ne!(old.fingerprint, new.fingerprint);
    // new writes use the new key id, old rows still read
    store.kv_set("app:dev.x:local:ws_1", "new", &json!("n")).unwrap();
    assert_eq!(store.kv_get("app:dev.x:local:ws_1", "k3").unwrap().unwrap()["v"], CANARY);
    assert_eq!(dp.status(&store)["stores"][0]["kids"].as_array().unwrap().len(), 2);
    dp.acknowledge().unwrap();
    let (done, rep) = dp.migrate(&store, 4, None, &|_| {}).unwrap();
    assert!(done, "{rep}");
    let st = dp.status(&store);
    for s in st["stores"].as_array().unwrap() {
        assert_eq!(s["kids"].as_array().unwrap().len(), 1, "old data keys are retired: {s}");
    }
    assert_eq!(store.kv_get("app:dev.x:local:ws_1", "k11").unwrap().unwrap()["v"], CANARY);
    // the old sheet no longer opens the key file, the new one does
    drop(store);
    drop(dp);
    let store = Store::open_protected(&profile.join("mini.db")).unwrap();
    let wipe = MemoryKeyStore::new();
    let dp = DataProtection::start(&store, &profile, Box::new(wipe));
    assert!(dp.unlock_recovery(&store, &old.key).is_err());
    dp.unlock_recovery(&store, &new.key).unwrap();
    assert_eq!(store.kv_get("app:dev.x:local:ws_1", "k0").unwrap().unwrap()["v"], CANARY);
}

#[test]
fn rotation_waits_for_key_migration_to_finish() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open_protected(&dir.path().join("mini.db")).unwrap();
    let dp = DataProtection::start(&store, dir.path(), Box::new(MemoryKeyStore::new()));
    let namespace = "app:dev.x:local:ws_1";
    let records = [("a", json!("first")), ("b", json!("second")), ("c", json!("third"))];
    for (key, value) in &records {
        store.kv_set(namespace, key, value).unwrap();
    }
    dp.regenerate(&store, true).unwrap();

    let attempted = std::cell::RefCell::new(None);
    let (done, report) = dp.migrate(&store, 1, None, &|_| {
        let mut attempted = attempted.borrow_mut();
        if attempted.is_none() {
            *attempted = Some(dp.regenerate(&store, true).map(|_| ()));
        }
    }).unwrap();
    assert!(done, "{report}");
    for (key, value) in records {
        assert_eq!(store.kv_get(namespace, key).unwrap(), Some(value));
    }
    let refused = attempted.into_inner().expect("migration made progress").unwrap_err();
    assert_eq!(refused.code, mini_contract::ErrorCode::Conflict);
    assert_eq!(refused.detail.unwrap()["reason"], "migration_running");
    dp.regenerate(&store, true).unwrap();
}

#[tokio::test]
async fn retention_deletes_by_policy_with_an_injected_clock() {
    let t = T::start().await;
    let env = t.host().env();
    let day = 86_400_000i64;
    let now = mini_contract::now_ms();
    env.kv_set("app:dev.mini.agent:local:ws_1", "conv:old", &json!("x")).unwrap();
    env.kv_set("app:dev.mini.agent:local:ws_1", "memory.md", &json!("kept: not a transcript")).unwrap();
    for (id, age) in [("act_young", 89), ("act_old", 91)] {
        env.log_activity(mini_contract::ActivityEvent {
            id: id.into(), at: now + 31 * day - age * day, actor: Actor::User, app_id: None, kind: "test".into(), action: None,
            summary: "s".into(), result: "ok".into(), detail: json!({}), task: None, context: None,
        });
    }
    let (s, r) = t.post("/api/v1/data-protection/retention/sweep", json!({ "now": now + 29 * day })).await;
    assert_eq!(s, 200, "{r}");
    assert!(env.kv_get("app:dev.mini.agent:local:ws_1", "conv:old").unwrap().is_some(), "29 days old is kept");
    // The first sweep after an upgrade waits for the person (preview); answer to proceed.
    let (s, r) = t.post("/api/v1/data-protection/retention/answer", json!({ "choice": "delete" })).await;
    assert_eq!(s, 200, "{r}");
    let (_, r) = t.post("/api/v1/data-protection/retention/sweep", json!({ "now": now + 31 * day })).await;
    assert_eq!(r["report"]["transcripts"], 1, "{r}");
    assert!(env.kv_get("app:dev.mini.agent:local:ws_1", "conv:old").unwrap().is_none(), "31 days old is deleted");
    assert!(env.kv_get("app:dev.mini.agent:local:ws_1", "memory.md").unwrap().is_some(), "memory is not a transcript");
    let (_, a) = t.get("/api/v1/activity?limit=100").await;
    let ids: Vec<&str> = a.as_array().map(|v| v.iter().filter_map(|e| e["id"].as_str()).collect()).unwrap_or_else(|| a["activity"].as_array().unwrap().iter().filter_map(|e| e["id"].as_str()).collect());
    assert!(ids.contains(&"act_young"), "89 days old audit is kept: {ids:?}");
    assert!(!ids.contains(&"act_old"), "91 days old audit is deleted");
    // setting: audit 7 days, history 1 day; the sweep applies it
    let (s, r) = call("PUT", format!("{}/api/v1/data-protection/retention", t.host().url()), &t.shell, Some(json!({ "audit": 7, "history": 1 })), None).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["classes"]["audit"]["days"], 7);
    assert_eq!(r["classes"]["history"]["days"], 1);
    assert_eq!(r["classes"]["transcripts"]["days"], 30);
    let (s, _) = call("PUT", format!("{}/api/v1/data-protection/retention", t.host().url()), &t.shell, Some(json!({ "audit": 99999 })), None).await;
    assert_eq!(s, 400);
}

#[tokio::test]
async fn history_records_the_actor_and_never_private_tabs_and_delete_browsing_data_clears_both_stores() {
    let t = T::start().await;
    let env = t.host().env();
    let (_, r) = t.post("/api/v1/history", json!({ "url": "https://a.example/", "title": "A" })).await;
    assert_eq!(r["entry"]["actor"], json!({ "kind": "person" }));
    let (_, r) = t.post("/api/v1/history", json!({ "url": "https://b.example/", "title": "B", "actor": { "kind": "agent", "run": "run_42", "app": "dev.mini.agent" } })).await;
    assert_eq!(r["entry"]["actor"], json!({ "kind": "agent", "run": "run_42", "app": "dev.mini.agent" }));
    let (_, r) = t.post("/api/v1/history", json!({ "url": "https://private.example/", "title": "P", "private": true })).await;
    assert_eq!(r["recorded"], false);
    let (_, r) = t.get("/api/v1/history?limit=10").await;
    assert_eq!(r["entries"].as_array().unwrap().len(), 2);
    assert!(!r.to_string().contains("private.example"));
    let (_, r) = t.get("/api/v1/history?actor=agent").await;
    assert_eq!(r["entries"].as_array().unwrap().len(), 1);
    assert_eq!(r["entries"][0]["actor"]["run"], "run_42");
    // The Browser app's own list is a second store.
    env.kv_set("app:dev.mini.browser:local:ws_1", "browser.history", &json!([{ "url": "https://c.example/", "title": "C", "visitedAt": 5, "by": "you" }, { "url": "https://d.example/", "title": "D", "visitedAt": 6, "by": "agent" }])).unwrap();
    let (_, r) = t.post("/api/v1/data/clear-browsing", json!({ "agentOnly": true })).await;
    assert_eq!(r["cleared"], 2, "{r}");
    assert_eq!(env.kv_get("app:dev.mini.browser:local:ws_1", "browser.history").unwrap().unwrap().as_array().unwrap().len(), 1);
    let (_, r) = t.post("/api/v1/data/clear-browsing", json!({})).await;
    assert_eq!(r["cleared"], 2, "{r}");
    let (_, r) = t.get("/api/v1/history").await;
    assert!(r["entries"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn delete_browsing_data_takes_agent_storage_only_when_asked_and_only_with_everything() {
    let t = T::start().await;
    let env = t.host().env();
    let browser = "app:dev.mini.browser:local:ws_1";
    let store = json!({ "site": { "k": { "value": 1, "at": 5 } }, "pages": {} });
    env.kv_set(browser, "browser.agentStorage.https://shop.example", &store)
        .unwrap();
    env.kv_set(browser, "browser.agentStorage.https://news.example", &store)
        .unwrap();
    env.kv_set(browser, "browser.settings", &json!({ "a": 1 }))
        .unwrap();
    // Not asked for: history goes (there is none here), agent storage stays.
    let (s, r) = t.post("/api/v1/data/clear-browsing", json!({})).await;
    assert_eq!(s, 200, "{r}");
    assert!(r.get("agentStorage").is_none(), "{r}");
    assert!(env
        .kv_get(browser, "browser.agentStorage.https://shop.example")
        .unwrap()
        .is_some());
    // Asked for, together with a range, the agent's visits or one run: refused, and nothing is deleted.
    for body in [
        json!({ "agentStorage": true, "since": 1 }),
        json!({ "agentStorage": true, "agentOnly": true }),
        json!({ "agentStorage": true, "run": "run_1" }),
    ] {
        let (s, r) = t.post("/api/v1/data/clear-browsing", body.clone()).await;
        assert_eq!(s, 400, "{body}: {r}");
        assert!(
            env.kv_get(browser, "browser.agentStorage.https://shop.example")
                .unwrap()
                .is_some(),
            "{body}"
        );
    }
    // Asked for with everything: both sites go, the Browser's other keys stay, and the answer says how many sites.
    let (s, r) = t
        .post(
            "/api/v1/data/clear-browsing",
            json!({ "agentStorage": true }),
        )
        .await;
    assert_eq!(s, 200, "{r}");
    assert_eq!(r["agentStorage"], 2, "{r}");
    assert!(env
        .kv_get(browser, "browser.agentStorage.https://shop.example")
        .unwrap()
        .is_none());
    assert!(env
        .kv_get(browser, "browser.agentStorage.https://news.example")
        .unwrap()
        .is_none());
    assert!(env.kv_get(browser, "browser.settings").unwrap().is_some());
}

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

#[tokio::test]
async fn cli_and_mcp_reach_sealed_content_only_after_an_approval() {
    let t = T::start().await;
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.test.chats", "name": "Chats", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane", "full-page"]}],
        "capabilities": [{"id": "storage.kv", "reason": "x"}],
        "actions": [
            {"id": "chats.list.v1", "title": "List chats", "sideEffect": "none", "handler": "worker"},
            {"id": "chats.read.v1", "title": "Read a chat", "sideEffect": "none", "handler": "worker", "reads": "sealed"}
        ]
    });
    let p = pkg(t.dir.path(), &manifest);
    let (st, r) = t.post("/api/v1/apps/install", json!({ "source": { "kind": "file", "path": p }, "scope": { "kind": "user" } })).await;
    assert_eq!(st, 200, "{r}");
    if r["status"] == "review" {
        let (st, r) = t.post("/api/v1/apps/install/confirm", json!({ "reviewId": r["review"]["id"], "grants": ["storage.kv"] })).await;
        assert_eq!(st, 200, "{r}");
    }
    let cli = t.host().cli_token.clone();
    let url = format!("{}/api/v1/actions/invoke", t.host().url());
    // the shell is the person's own UI: no gate
    let (s, r) = t.post("/api/v1/actions/invoke", json!({ "action": "chats.read.v1", "input": {}, "waitMs": 0 })).await;
    assert_eq!((s, r["status"].as_str()), (200, Some("ok")), "{r}");
    // metadata stays readable by the CLI
    let (s, r) = call("POST", url.clone(), &cli, Some(json!({ "action": "chats.list.v1", "input": {}, "waitMs": 0 })), None).await;
    assert_eq!((s, r["status"].as_str()), (200, Some("ok")), "{r}");
    // content: pending, marked with the channel
    let (s, r) = call("POST", url.clone(), &cli, Some(json!({ "action": "chats.read.v1", "input": {}, "waitMs": 0 })), None).await;
    assert_eq!((s, r["status"].as_str()), (202, Some("pending")), "{r}");
    assert!(!r.to_string().contains(CANARY));
    let rid = r["request"].as_str().unwrap().to_string();
    let (_, req) = t.get(&format!("/api/v1/requests/{rid}")).await;
    assert_eq!(req["via"], "cli");
    assert_eq!(req["detail"]["sealed"], true);
    assert_eq!(req["kind"], "action");
    // the CLI token cannot allow its own request (`mini approve`): what the command line is asked about is decided in Mini
    let (s, r) = call("POST", format!("{}/api/v1/requests/{rid}/decide", t.host().url()), &cli, Some(json!({ "decision": "allow_once" })), None).await;
    assert_eq!((s, r["error"]["detail"]["reason"].as_str()), (403, Some("needs_main_window")), "{r}");
    let (s, _) = t.post(&format!("/api/v1/requests/{rid}/decide"), json!({ "decision": "allow_once" })).await;
    assert_eq!(s, 200);
    let (s, r) = call("POST", url.clone(), &cli, Some(json!({ "action": "chats.read.v1", "input": {}, "waitMs": 0 })), None).await;
    assert_eq!((s, r["status"].as_str()), (200, Some("ok")), "{r}");
    assert_eq!(r["output"]["secret"], CANARY);
    // once only
    let (s, r) = call("POST", url.clone(), &cli, Some(json!({ "action": "chats.read.v1", "input": {}, "waitMs": 0 })), None).await;
    assert_eq!((s, r["status"].as_str()), (202, Some("pending")), "{r}");
    // MCP: the in-process gateway acts for external agents
    let ext = Actor::External { agent_id: "ag1".into(), name: "Some agent".into() };
    let resp = t.host().gateway().invoke(ext.clone(), InvokeRequest { action: "chats.read.v1".into(), input: json!({}), task: None, context: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false }).await.unwrap();
    let rid = match resp {
        InvokeResponse::Pending { request, .. } => request,
        other => panic!("expected pending, got {other:?}"),
    };
    let (_, req) = t.get(&format!("/api/v1/requests/{rid}")).await;
    assert_eq!(req["via"], "mcp");
    // settings: deny and allow
    let (s, _) = call("PUT", format!("{}/api/v1/settings", t.host().url()), &t.shell, Some(json!({ "privacy.release.cli": "deny" })), None).await;
    assert_eq!(s, 200);
    let (s, r) = call("POST", url.clone(), &cli, Some(json!({ "action": "chats.read.v1", "input": {}, "waitMs": 0 })), None).await;
    assert_eq!(s, 403, "{r}");
    call("PUT", format!("{}/api/v1/settings", t.host().url()), &t.shell, Some(json!({ "privacy.release.cli": "allow" })), None).await;
    let (s, r) = call("POST", url, &cli, Some(json!({ "action": "chats.read.v1", "input": {}, "waitMs": 0 })), None).await;
    assert_eq!((s, r["status"].as_str()), (200, Some("ok")), "{r}");
    // export: the CLI waits for an approval, the shell does not
    let (s, r) = call("POST", format!("{}/api/v1/data/export", t.host().url()), &cli, Some(json!({ "waitMs": 0 })), None).await;
    assert_eq!(s, 202, "{r}");
    let (s, r) = t.post("/api/v1/data/export", json!({})).await;
    assert_eq!(s, 200);
    assert_eq!(r["format"], "mini-export.v1");
}

#[test]
fn the_cli_and_mcp_crates_never_open_the_database() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    for krate in ["mini/src", "mini-mcp/src"] {
        let mut stack = vec![root.join(krate)];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    stack.push(p);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    let s = std::fs::read_to_string(&p).unwrap();
                    for bad in ["rusqlite", "mini_store", "mini.db", "mini_seal"] {
                        assert!(!s.contains(bad), "{} mentions {bad}: the CLI and MCP bridge may only talk to the host", p.display());
                    }
                }
            }
        }
    }
    {
        let krate = "mini-mcp";
        let toml = std::fs::read_to_string(root.join(krate).join("Cargo.toml")).unwrap();
        assert!(!toml.contains("rusqlite") && !toml.contains("mini-store") && !toml.contains("mini-seal"));
    }
}
