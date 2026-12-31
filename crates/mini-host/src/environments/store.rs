use crate::relay::sessions::Scope;
use mini_seal::OsKeyStore;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use zeroize::Zeroizing;

/// Local ports handed out to environments, one each, kept for the life of the record.
pub const PORTS: std::ops::RangeInclusive<u16> = 7430..=7499;

const FILE: &str = "environments.json";
const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    /// `env_<12 hex>`.
    pub id: String,
    pub name: String,
    /// The https origin, no trailing slash.
    pub address: String,
    pub scope: Scope,
    pub port: u16,
    pub last_connected_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AddError {
    NotAPairLink,
    PersistentLinkUnsupported,
    NotHttps,
    PairRefused(String),
    NotRemembered,
    NoFreePort,
    Unreachable(String),
    Keystore(String),
}

impl std::fmt::Display for AddError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotAPairLink => f.write_str("that is not a pairing link"),
            Self::PersistentLinkUnsupported => f.write_str("a persistent link cannot pair; create a pairing link with \"remember this device\" on the other computer"),
            Self::NotHttps => f.write_str("the link must start with https://"),
            Self::PairRefused(why) => write!(f, "the other computer refused the pairing: {why}"),
            Self::NotRemembered => f.write_str("the pairing link was made without \"remember this device\""),
            Self::NoFreePort => f.write_str("no free local port for another environment"),
            Self::Unreachable(why) => write!(f, "could not reach the other computer: {why}"),
            Self::Keystore(why) => write!(f, "could not save the credential: {why}"),
        }
    }
}

impl std::error::Error for AddError {}

/// The OS keystore account holding an environment's device credential. Only `[A-Za-z0-9_-]`, the alphabet every
/// store accepts (the key-file and DPAPI stores refuse anything else); an id is `env_<hex>`.
/// A request error's text without its URL: the address is the tunnel's hostname, which is as good
/// as a secret, and must not reach a log line or an error a person may paste.
pub(super) fn net_error(error: reqwest::Error) -> String {
    error.without_url().to_string()
}

pub fn keystore_account(id: &str) -> String {
    format!("relay-env-{id}")
}

/// Splits a pairing link (`https://host/#pair=mpair_<64 hex>`) into its origin and code.
pub fn parse_pair_link(input: &str) -> Result<(String, String), AddError> {
    let input = input.trim();
    let url = reqwest::Url::parse(input).map_err(|_| AddError::NotAPairLink)?;
    let fragment = url.fragment().unwrap_or_default();
    if fragment.starts_with("/k/") {
        return Err(AddError::PersistentLinkUnsupported);
    }
    let code = fragment.strip_prefix("pair=").unwrap_or_default();
    let valid = code.strip_prefix("mpair_").is_some_and(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()));
    if !valid {
        return Err(AddError::NotAPairLink);
    }
    let local_test = cfg!(test) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
    if url.scheme() != "https" && !local_test {
        return Err(AddError::NotHttps);
    }
    Ok((url.origin().ascii_serialization(), code.to_owned()))
}

pub struct Store {
    profile: PathBuf,
    keys: Arc<dyn OsKeyStore>,
    records: Mutex<Vec<Environment>>,
    /// The file's entries as they were read. One that is no [`Environment`] here (damaged, or written by a newer Mini) is not
    /// listed and is written back as it was, and so are the fields this Mini does not know.
    as_read: Vec<Value>,
    /// Set when `environments.json` was malformed and could not be moved aside: nothing may overwrite it.
    write_blocked: Option<String>,
}

impl Store {
    /// Reads `<profile>/environments.json`. A missing file is an empty list. A file that is not a list is renamed to
    /// `environments.json.bad` (replacing an older one), logged, and the store starts empty; if even the rename fails, the
    /// store refuses every write so the bad file is never overwritten. So it does for a file that cannot be read now, which
    /// stays in its place: the next start may read it.
    pub fn load(profile: &Path, keys: Arc<dyn OsKeyStore>) -> Store {
        let path = profile.join(FILE);
        let mut write_blocked = None;
        let as_read: Vec<Value> = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
                write_blocked = set_aside(&path, &e.to_string());
                Vec::new()
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => {
                tracing::warn!(path = %path.display(), error = %e, "the environments file could not be read; refusing to write it");
                write_blocked = Some(format!("{} could not be read ({e}); not overwriting it", path.display()));
                Vec::new()
            }
        };
        let records: Vec<Environment> = as_read.iter().filter_map(known).collect();
        if records.len() < as_read.len() {
            tracing::warn!(path = %path.display(), left_out = as_read.len() - records.len(), "environments that do not read are kept in the file and not listed");
        }
        Store { profile: profile.to_path_buf(), keys, records: Mutex::new(records), as_read, write_blocked }
    }

    fn records(&self) -> MutexGuard<'_, Vec<Environment>> {
        self.records.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn client() -> Result<reqwest::Client, AddError> {
        // No redirects: a 307/308 would re-send the pairing code or device secret to another host.
        reqwest::Client::builder()
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| AddError::Unreachable(net_error(e)))
    }

    /// Proves the keystore takes a credential under `account` by saving a throwaway value there and deleting it.
    async fn probe_keystore(&self, account: String) -> Result<(), AddError> {
        let keys = self.keys.clone();
        tokio::task::spawn_blocking(move || {
            keys.create(&account, b"probe")?;
            keys.delete(&account)
        })
        .await
        .map_err(|e| AddError::Keystore(e.to_string()))?
        .map_err(|e| AddError::Keystore(e.to_string()))
    }

    pub fn list(&self) -> Vec<Environment> {
        self.records().clone()
    }

    pub async fn add(&self, input: &str, name: &str) -> Result<Environment, AddError> {
        let (address, code) = parse_pair_link(input)?;
        if let Some(why) = &self.write_blocked {
            return Err(AddError::Keystore(why.clone()));
        }
        // A pairing code works once, so everything that can fail here is checked before it is redeemed.
        let id = new_id();
        self.free_port(&self.records()).ok_or(AddError::NoFreePort)?;
        self.probe_keystore(keystore_account(&id)).await?;

        let http = Self::client()?;
        let reply = self.redeem(&http, &address, &code).await?;
        let secret = reply["device"]["secret"].as_str().ok_or(AddError::NotRemembered)?.to_owned();
        let session = reply["token"].as_str().ok_or_else(|| AddError::Unreachable("the reply had no session".into()))?;
        let scope = self.scope_of(&http, &address, session).await?;

        self.free_port(&self.records()).ok_or(AddError::NoFreePort)?;
        let (keys, account, value) = (self.keys.clone(), keystore_account(&id), Zeroizing::new(secret));
        let created = tokio::task::spawn_blocking(move || keys.create(&account, value.as_bytes()))
            .await
            .map_err(|e| AddError::Keystore(e.to_string()))
            .and_then(|r| r.map_err(|e| AddError::Keystore(e.to_string())));
        if let Err(e) = created {
            // No route lets a device give itself up over the tunnel (the device API is closed to it), so the
            // server keeps a remembered device nobody holds; it can be forgotten on that computer.
            tracing::warn!(environment = %id, error = %e, "the credential could not be saved after pairing; the other computer keeps an unused remembered device");
            return Err(e);
        }

        let saved = {
            let mut records = self.records();
            // Another add may have taken the port while the keystore was busy.
            match self.free_port(&records) {
                None => Err(AddError::NoFreePort),
                Some(port) => {
                    let env = Environment { id: id.clone(), name: name.trim().to_owned(), address, scope, port, last_connected_at: None };
                    records.push(env.clone());
                    match self.save(&records) {
                        Ok(()) => Ok(env),
                        Err(e) => {
                            records.pop();
                            Err(AddError::Keystore(format!("could not write {FILE}: {e}")))
                        }
                    }
                }
            }
        };
        if saved.is_err() {
            let _ = self.keys.delete(&keystore_account(&id));
        }
        saved
    }

    /// Deletes the record, the keystore entry and `<profile>/remote/<id>/`. False when there was no such record.
    pub fn remove(&self, id: &str) -> anyhow::Result<bool> {
        {
            let mut records = self.records();
            let Some(at) = records.iter().position(|e| e.id == id) else { return Ok(false) };
            let gone = records.remove(at);
            if let Err(e) = self.save(&records) {
                records.insert(at, gone);
                return Err(e);
            }
        }
        self.keys.delete(&keystore_account(id)).map_err(|e| anyhow::anyhow!("could not delete the credential: {e}"))?;
        match std::fs::remove_dir_all(self.profile.join("remote").join(id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(true),
        }
    }

    /// The device credential, read from the OS keystore. Blocking: it may show a system prompt.
    pub fn secret(&self, id: &str) -> anyhow::Result<Zeroizing<String>> {
        anyhow::ensure!(self.records().iter().any(|e| e.id == id), "no such environment");
        let bytes = self.keys.read(&keystore_account(id)).map_err(|e| anyhow::anyhow!("could not read the credential: {e}"))?;
        Ok(Zeroizing::new(String::from_utf8(bytes.to_vec())?))
    }

    pub fn touch(&self, id: &str, now_ms: i64) {
        let mut records = self.records();
        if let Some(env) = records.iter_mut().find(|e| e.id == id) {
            env.last_connected_at = Some(now_ms);
            let _ = self.save(&records);
        }
    }

    async fn redeem(&self, http: &reqwest::Client, address: &str, code: &str) -> Result<Value, AddError> {
        let response = http
            .post(format!("{address}/_relay/session"))
            .json(&json!({"token": code, "deviceName": host_name()}))
            .send()
            .await
            .map_err(|e| AddError::Unreachable(net_error(e)))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or_default();
        if status.is_success() {
            return Ok(body);
        }
        let why = body["error"]["message"].as_str().map(str::to_owned).unwrap_or_else(|| status.to_string());
        if status == reqwest::StatusCode::UNAUTHORIZED {
            Err(AddError::PairRefused(why))
        } else {
            Err(AddError::Unreachable(why))
        }
    }

    async fn scope_of(&self, http: &reqwest::Client, address: &str, session: &str) -> Result<Scope, AddError> {
        let response = http
            .get(format!("{address}/api/v1/status"))
            .bearer_auth(session)
            .send()
            .await
            .map_err(|e| AddError::Unreachable(net_error(e)))?;
        if !response.status().is_success() {
            return Err(AddError::Unreachable(format!("status answered {}", response.status())));
        }
        let status: Value = response.json().await.map_err(|e| AddError::Unreachable(net_error(e)))?;
        serde_json::from_value(status["relayScope"].clone()).map_err(|_| AddError::Unreachable("the other computer did not report the pairing's scope".into()))
    }

    fn free_port(&self, records: &[Environment]) -> Option<u16> {
        let unlisted = |p: u16| self.as_read.iter().any(|v| v["port"] == p && known(v).is_none());
        PORTS.clone().find(|p| !records.iter().any(|e| e.port == *p) && !unlisted(*p))
    }

    /// Temp file then rename, so a crash never leaves half a file. Holds no secret.
    fn save(&self, records: &[Environment]) -> anyhow::Result<()> {
        if let Some(why) = &self.write_blocked {
            anyhow::bail!("{why}");
        }
        let mut entries = Vec::with_capacity(records.len());
        for record in records {
            let mut entry = self.as_read.iter().find(|v| v["id"] == record.id && known(v).is_some()).cloned().unwrap_or_else(|| json!({}));
            if let (Some(entry), Value::Object(now)) = (entry.as_object_mut(), serde_json::to_value(record)?) {
                entry.extend(now);
            }
            entries.push(entry);
        }
        entries.extend(self.as_read.iter().filter(|v| known(v).is_none()).cloned());
        let path = self.profile.join(FILE);
        let tmp = path.with_extension("json.tmp");
        std::fs::create_dir_all(&self.profile)?;
        let mut file = std::fs::File::create(&tmp)?;
        std::io::Write::write_all(&mut file, &serde_json::to_vec_pretty(&entries)?)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, &path)?;
        Ok(())
    }
}

/// The entry as an environment this Mini can use.
fn known(entry: &Value) -> Option<Environment> {
    Environment::deserialize(entry).ok()
}

/// Moves a records file that cannot be used to `<file>.bad`. None when that worked; otherwise why writing is unsafe.
fn set_aside(path: &Path, error: &str) -> Option<String> {
    let bad = path.with_extension("json.bad");
    tracing::warn!(path = %path.display(), error, "the environments file is unreadable; keeping it aside as {}", bad.display());
    match std::fs::rename(path, &bad) {
        Ok(()) => None,
        Err(e) => {
            tracing::warn!(path = %path.display(), error = %e, "could not set the environments file aside; refusing to write it");
            Some(format!("{} is unreadable and could not be set aside ({e}); not overwriting it", path.display()))
        }
    }
}

fn new_id() -> String {
    let mut b = [0u8; 6];
    rand::rng().fill_bytes(&mut b);
    format!("env_{}", hex::encode(b))
}

/// This computer's name, shown on the other computer's list of paired devices.
fn host_name() -> String {
    sysinfo::System::host_name().ok().filter(|n| !n.is_empty()).unwrap_or_else(|| "Mini".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::relay::device_tests::{host, pair};
    use mini_seal::osstore::MemoryKeyStore;

    const HEX: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn keys() -> Arc<dyn OsKeyStore> {
        Arc::new(MemoryKeyStore::new())
    }

    /// The host behind the real relay gateway guard on a local port, as another computer reaches it.
    /// Test addresses are plain `http://127.0.0.1`; the guard's Host check is told that is its public name.
    async fn serve(host: &crate::RunningHost) -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        *host.state.relay.url_override.lock().unwrap() = Some(format!("https://127.0.0.1:{port}"));
        let app = axum::Router::new()
            .fallback_service(crate::api::router(host.state.clone(), true))
            .layer(axum::middleware::from_fn_with_state(host.state.clone(), crate::relay::gateway::guard));
        tokio::spawn(async move { axum::serve(listener, app.into_make_service_with_connect_info::<std::net::SocketAddr>()).await.unwrap() });
        port
    }

    fn link(port: u16, host: &crate::RunningHost, scope: Scope, remember: bool) -> String {
        format!("http://127.0.0.1:{port}/#pair={}", pair(host, scope, remember))
    }

    fn device_count(host: &crate::RunningHost) -> usize {
        host.state.store.setting_get("relay.devices").unwrap().and_then(|v| v.as_array().map(Vec::len)).unwrap_or(0)
    }

    #[test]
    fn parse_accepts_url_hash_pair_and_strips_the_path() {
        let (origin, code) = parse_pair_link(&format!("  https://a.example/some/path?x=1#pair=mpair_{HEX}\n")).unwrap();
        assert_eq!((origin.as_str(), code.as_str()), ("https://a.example", format!("mpair_{HEX}").as_str()));
        let (origin, _) = parse_pair_link(&format!("https://a.example:8443/#pair=mpair_{HEX}")).unwrap();
        assert_eq!(origin, "https://a.example:8443");
    }

    #[test]
    fn parse_rejects_a_bare_code_a_persistent_link_and_http() {
        assert_eq!(parse_pair_link(&format!("mpair_{HEX}")), Err(AddError::NotAPairLink));
        assert_eq!(parse_pair_link("https://mini-relay.web.app/#/k/abc"), Err(AddError::PersistentLinkUnsupported));
        assert_eq!(parse_pair_link(&format!("http://a.example/#pair=mpair_{HEX}")), Err(AddError::NotHttps));
        assert_eq!(parse_pair_link("https://a.example/#pair=mpair_short"), Err(AddError::NotAPairLink));
    }

    #[test]
    fn parse_rejects_empty_and_whitespace_input() {
        for input in ["", "   ", "\n\t"] {
            assert_eq!(parse_pair_link(input), Err(AddError::NotAPairLink));
        }
    }

    #[tokio::test]
    async fn add_redeems_the_pair_and_the_server_lists_the_device() {
        let (_host_dir, host) = host().await;
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), keys());
        let port = serve(&host).await;
        let code = link(port, &host, Scope::Full, true);
        let env = store.add(&code, " Studio ").await.unwrap();
        assert!(env.id.starts_with("env_") && env.id.len() == 16);
        assert_eq!((env.name.as_str(), env.port, env.scope, env.last_connected_at), ("Studio", 7430, Scope::Full, None));
        assert_eq!(env.address, format!("http://127.0.0.1:{port}"));
        assert_eq!(device_count(&host), 1);
        assert!(store.secret(&env.id).unwrap().starts_with("mdev_"));
        assert_eq!(store.list(), vec![env]);
    }

    #[tokio::test]
    async fn add_records_the_scope_the_pairing_was_made_with() {
        let (_host_dir, host) = host().await;
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), keys());
        let port = serve(&host).await;
        let code = link(port, &host, Scope::ReadOnly, true);
        assert_eq!(store.add(&code, "Viewer").await.unwrap().scope, Scope::ReadOnly);
    }

    #[tokio::test]
    async fn add_stores_the_secret_only_in_the_keystore() {
        let (_host_dir, host) = host().await;
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), keys());
        let port = serve(&host).await;
        let code = link(port, &host, Scope::Full, true);
        let env = store.add(&code, "Studio").await.unwrap();
        let bytes = std::fs::read(dir.path().join(FILE)).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("mdev_"));
        assert!(!dir.path().join("environments.json.tmp").exists());
        assert!(store.secret(&env.id).is_ok());
    }

    #[tokio::test]
    async fn add_without_remember_fails_with_not_remembered_and_stores_nothing() {
        let (_host_dir, host) = host().await;
        let dir = tempfile::tempdir().unwrap();
        let keys = Arc::new(MemoryKeyStore::new());
        let store = Store::load(dir.path(), keys.clone());
        let port = serve(&host).await;
        let code = link(port, &host, Scope::Full, false);
        assert_eq!(store.add(&code, "Studio").await.unwrap_err(), AddError::NotRemembered);
        assert!(store.list().is_empty() && !dir.path().join(FILE).exists());
        assert!(keys.read(&keystore_account("env_000000000000")).is_err());
    }

    #[tokio::test]
    async fn a_used_pair_code_fails_with_pair_refused() {
        let (_host_dir, host) = host().await;
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), keys());
        let port = serve(&host).await;
        let code = link(port, &host, Scope::Full, true);
        store.add(&code, "Studio").await.unwrap();
        assert!(matches!(store.add(&code, "Again").await, Err(AddError::PairRefused(_))));
        assert_eq!(store.list().len(), 1);
    }

    #[tokio::test]
    async fn an_address_nobody_answers_fails_with_unreachable() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), keys());
        let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let result = store.add(&format!("http://127.0.0.1:{free}/#pair=mpair_{HEX}"), "Gone").await;
        assert!(matches!(result, Err(AddError::Unreachable(_))), "{result:?}");
        assert!(store.list().is_empty());
    }

    #[tokio::test]
    async fn two_environments_get_ports_7430_and_7431_and_keep_them_after_reload() {
        let (_host_dir, host) = host().await;
        let port = serve(&host).await;
        let dir = tempfile::tempdir().unwrap();
        let keys = keys();
        let store = Store::load(dir.path(), keys.clone());
        let first = store.add(&link(port, &host, Scope::Full, true), "One").await.unwrap();
        let second = store.add(&link(port, &host, Scope::Full, true), "Two").await.unwrap();
        assert_eq!((first.port, second.port), (7430, 7431));
        store.touch(&second.id, 1234);

        let reloaded = Store::load(dir.path(), keys);
        let listed = reloaded.list();
        assert_eq!(listed.iter().map(|e| e.port).collect::<Vec<_>>(), vec![7430, 7431]);
        assert_eq!(listed[1].last_connected_at, Some(1234));
        // A freed port is the next one handed out.
        assert!(reloaded.remove(&first.id).unwrap());
        let third = reloaded.add(&link(port, &host, Scope::Full, true), "Three").await.unwrap();
        assert_eq!(third.port, 7430);
    }

    #[tokio::test]
    async fn remove_deletes_the_record_and_the_keystore_entry() {
        let (_host_dir, host) = host().await;
        let dir = tempfile::tempdir().unwrap();
        let keys = Arc::new(MemoryKeyStore::new());
        let store = Store::load(dir.path(), keys.clone());
        let port = serve(&host).await;
        let env = store.add(&link(port, &host, Scope::Full, true), "Studio").await.unwrap();
        let state_dir = dir.path().join("remote").join(&env.id);
        std::fs::create_dir_all(&state_dir).unwrap();
        std::fs::write(state_dir.join("cache"), b"x").unwrap();

        assert!(store.remove(&env.id).unwrap());
        assert!(store.list().is_empty() && store.secret(&env.id).is_err());
        assert!(keys.read(&keystore_account(&env.id)).is_err() && !state_dir.exists());
        assert!(Store::load(dir.path(), keys).list().is_empty());
        assert!(!store.remove(&env.id).unwrap());
    }

    #[test]
    fn a_profile_without_the_file_lists_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(Store::load(dir.path(), keys()).list().is_empty());
        assert!(!dir.path().join("environments.json.bad").exists(), "a missing file is not a malformed one");
    }

    #[tokio::test]
    async fn a_malformed_environments_file_is_kept_aside_and_not_overwritten() {
        let (_host_dir, host) = host().await;
        let port = serve(&host).await;
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), b"{ not json").unwrap();
        std::fs::write(dir.path().join("environments.json.bad"), b"older").unwrap();
        let store = Store::load(dir.path(), keys());
        assert!(store.list().is_empty());
        let bad = dir.path().join("environments.json.bad");
        assert_eq!(std::fs::read(&bad).unwrap(), b"{ not json");
        assert!(!dir.path().join(FILE).exists());
        store.add(&link(port, &host, Scope::Full, true), "Studio").await.unwrap();
        assert_eq!(std::fs::read(&bad).unwrap(), b"{ not json");
        assert_eq!(Store::load(dir.path(), keys()).list().len(), 1);
    }

    #[test]
    fn one_record_that_does_not_read_leaves_the_others_and_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        let record = |id: &str, name: &str, port: u16| json!({ "id": id, "name": name, "address": "https://studio.test", "scope": "full", "port": port, "lastConnectedAt": null });
        let mut studio = record("env_1", "Studio", 7430);
        studio["color"] = json!("green");
        let mut newer = record("env_2", "Laptop", 7431);
        newer["scope"] = json!("onlyFiles");
        let old = record("env_3", "Old", 7432);
        std::fs::write(&file, json!([studio, newer, old]).to_string()).unwrap();

        let store = Store::load(dir.path(), keys());
        assert_eq!(store.list().iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["Studio", "Old"]);
        assert_eq!(store.free_port(&store.records()), Some(7433), "the port of the one that does not read stays its own");
        store.touch("env_1", 5);
        store.remove("env_3").unwrap();

        studio["lastConnectedAt"] = json!(5);
        let kept: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(kept, json!([studio, newer]), "what a newer Mini wrote is still there");
        assert!(!dir.path().join("environments.json.bad").exists());
    }

    #[test]
    fn a_file_that_cannot_be_read_now_stays_where_it_is() {
        let dir = tempfile::tempdir().unwrap();
        // Reading a folder fails as a disk that does not answer does.
        std::fs::create_dir(dir.path().join(FILE)).unwrap();
        let store = Store::load(dir.path(), keys());
        assert!(store.list().is_empty() && store.write_blocked.is_some());
        assert!(dir.path().join(FILE).exists());
    }

    #[tokio::test]
    async fn a_bad_file_that_cannot_be_set_aside_blocks_every_write() {
        let (_host_dir, host) = host().await;
        let port = serve(&host).await;
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), b"garbage").unwrap();
        // A directory in the way makes the rename onto `.bad` fail.
        std::fs::create_dir_all(dir.path().join("environments.json.bad").join("keep")).unwrap();
        let store = Store::load(dir.path(), keys());
        assert!(matches!(store.add(&link(port, &host, Scope::Full, true), "Studio").await, Err(AddError::Keystore(_))));
        assert_eq!(store.remove("env_000000000000").ok(), Some(false));
        store.touch("env_000000000000", 1);
        assert_eq!(std::fs::read(dir.path().join(FILE)).unwrap(), b"garbage");
        assert_eq!(host.state.store.setting_get("relay.devices").unwrap().and_then(|v| v.as_array().map(Vec::len)).unwrap_or(0), 0, "refused before contacting the server");
    }

    /// Fails every `create` from the `fail_from`-th on (counting from 0), and remembers which accounts exist.
    struct Flaky {
        inner: MemoryKeyStore,
        fail_from: usize,
        creates: std::sync::atomic::AtomicUsize,
    }

    impl Flaky {
        fn new(fail_from: usize) -> Self {
            Self { inner: MemoryKeyStore::new(), fail_from, creates: Default::default() }
        }
    }

    impl OsKeyStore for Flaky {
        fn backend(&self) -> &'static str {
            self.inner.backend()
        }
        fn level(&self) -> mini_seal::ProtectionLevel {
            self.inner.level()
        }
        fn availability(&self) -> mini_seal::osstore::Availability {
            self.inner.availability()
        }
        fn create(&self, account: &str, secret: &[u8]) -> Result<(), mini_seal::osstore::OsStoreError> {
            if self.creates.fetch_add(1, std::sync::atomic::Ordering::SeqCst) >= self.fail_from {
                return Err(mini_seal::osstore::OsStoreError::Denied);
            }
            self.inner.create(account, secret)
        }
        fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, mini_seal::osstore::OsStoreError> {
            self.inner.read(account)
        }
        fn delete(&self, account: &str) -> Result<(), mini_seal::osstore::OsStoreError> {
            self.inner.delete(account)
        }
    }

    #[tokio::test]
    async fn a_failure_after_pairing_leaves_no_record_and_no_keystore_entry() {
        let (_host_dir, host) = host().await;
        let port = serve(&host).await;
        let devices = || host.state.store.setting_get("relay.devices").unwrap().and_then(|v| v.as_array().map(Vec::len)).unwrap_or(0);

        // The keystore passes the check before pairing, then refuses the credential after the server issued the
        // device. No route lets the device give itself up, so the server keeps it.
        let dir = tempfile::tempdir().unwrap();
        let keys = Arc::new(Flaky::new(1));
        let store = Store::load(dir.path(), keys.clone());
        let result = store.add(&link(port, &host, Scope::Full, true), "Studio").await;
        assert!(matches!(result, Err(AddError::Keystore(_))), "{result:?}");
        assert!(store.list().is_empty() && !dir.path().join(FILE).exists());
        assert!(keys.inner.is_empty(), "the check leaves no entry behind");
        assert_eq!(devices(), 1, "the server keeps the device it issued");

        // The keystore accepts it but the records file cannot be written: the entry is taken back.
        let dir = tempfile::tempdir().unwrap();
        let keys = Arc::new(Flaky::new(usize::MAX));
        let store = Store::load(dir.path(), keys.clone());
        std::fs::create_dir(dir.path().join("environments.json.tmp")).unwrap();
        let result = store.add(&link(port, &host, Scope::Full, true), "Studio").await;
        assert!(matches!(result, Err(AddError::Keystore(_))), "{result:?}");
        assert!(store.list().is_empty() && !dir.path().join(FILE).exists());
        assert!(keys.inner.is_empty(), "no relay-env-* entry is left");
        assert_eq!(devices(), 2);
    }

    #[tokio::test]
    async fn an_add_with_an_unwritable_key_store_fails_before_the_pairing_code_is_used() {
        let (_host_dir, host) = host().await;
        let port = serve(&host).await;
        let code = link(port, &host, Scope::Full, true);

        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), Arc::new(Flaky::new(0)));
        let result = store.add(&code, "Studio").await;
        assert!(matches!(result, Err(AddError::Keystore(_))), "{result:?}");
        assert!(store.list().is_empty() && !dir.path().join(FILE).exists());
        assert_eq!(device_count(&host), 0, "the server issued no device");

        // The code was never redeemed, so it still pairs once the key store works.
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(dir.path(), keys());
        assert!(store.add(&code, "Studio").await.is_ok());
        assert_eq!(device_count(&host), 1);
    }

    #[test]
    fn the_environment_credentials_account_name_is_accepted_by_the_key_file_store() {
        // The real key-file store: its account rule (`[A-Za-z0-9_-]`) is the strictest, shared with DPAPI.
        let dir = tempfile::tempdir().unwrap();
        let store = mini_seal::osstore::KeyFileStore::new(dir.path());
        let account = keystore_account(&new_id());
        store.create(&account, b"mdev_secret").unwrap();
        assert_eq!(store.read(&account).unwrap().as_slice(), b"mdev_secret");
        store.delete(&account).unwrap();
        assert!(store.read(&account).is_err());
    }
}
