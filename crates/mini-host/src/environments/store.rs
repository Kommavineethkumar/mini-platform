use crate::relay::sessions::Scope;
use mini_seal::OsKeyStore;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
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

/// The OS keystore account holding an environment's device credential.
pub fn keystore_account(id: &str) -> String {
    format!("relay-env.{id}")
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
    http: reqwest::Client,
}

impl Store {
    /// Reads `<profile>/environments.json`; a missing or unreadable file is an empty list.
    pub fn load(profile: &Path, keys: Arc<dyn OsKeyStore>) -> Store {
        let records = std::fs::read(profile.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let http = reqwest::Client::builder().timeout(TIMEOUT).build().expect("http client");
        Store { profile: profile.to_path_buf(), keys, records: Mutex::new(records), http }
    }

    pub fn list(&self) -> Vec<Environment> {
        self.records.lock().unwrap().clone()
    }

    pub async fn add(&self, input: &str, name: &str) -> Result<Environment, AddError> {
        let (address, code) = parse_pair_link(input)?;
        let reply = self.redeem(&address, &code).await?;
        let secret = reply["device"]["secret"].as_str().ok_or(AddError::NotRemembered)?.to_owned();
        let session = reply["token"].as_str().ok_or_else(|| AddError::Unreachable("the reply had no session".into()))?;
        let scope = self.scope_of(&address, session).await?;

        let id = new_id();
        self.free_port(&self.records.lock().unwrap()).ok_or(AddError::NoFreePort)?;
        let (keys, account, value) = (self.keys.clone(), keystore_account(&id), Zeroizing::new(secret));
        tokio::task::spawn_blocking(move || keys.create(&account, value.as_bytes()))
            .await
            .map_err(|e| AddError::Keystore(e.to_string()))?
            .map_err(|e| AddError::Keystore(e.to_string()))?;

        let saved = {
            let mut records = self.records.lock().unwrap();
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
            let mut records = self.records.lock().unwrap();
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
        anyhow::ensure!(self.records.lock().unwrap().iter().any(|e| e.id == id), "no such environment");
        let bytes = self.keys.read(&keystore_account(id)).map_err(|e| anyhow::anyhow!("could not read the credential: {e}"))?;
        Ok(Zeroizing::new(String::from_utf8(bytes.to_vec())?))
    }

    pub fn touch(&self, id: &str, now_ms: i64) {
        let mut records = self.records.lock().unwrap();
        if let Some(env) = records.iter_mut().find(|e| e.id == id) {
            env.last_connected_at = Some(now_ms);
            let _ = self.save(&records);
        }
    }

    async fn redeem(&self, address: &str, code: &str) -> Result<Value, AddError> {
        let response = self
            .http
            .post(format!("{address}/_relay/session"))
            .json(&json!({"token": code, "deviceName": host_name()}))
            .send()
            .await
            .map_err(|e| AddError::Unreachable(e.to_string()))?;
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

    async fn scope_of(&self, address: &str, session: &str) -> Result<Scope, AddError> {
        let response = self
            .http
            .get(format!("{address}/api/v1/status"))
            .bearer_auth(session)
            .send()
            .await
            .map_err(|e| AddError::Unreachable(e.to_string()))?;
        if !response.status().is_success() {
            return Err(AddError::Unreachable(format!("status answered {}", response.status())));
        }
        let status: Value = response.json().await.map_err(|e| AddError::Unreachable(e.to_string()))?;
        serde_json::from_value(status["relayScope"].clone()).map_err(|_| AddError::Unreachable("the other computer did not report the pairing's scope".into()))
    }

    fn free_port(&self, records: &[Environment]) -> Option<u16> {
        PORTS.clone().find(|p| !records.iter().any(|e| e.port == *p))
    }

    /// Temp file then rename, so a crash never leaves half a file. Holds no secret.
    fn save(&self, records: &[Environment]) -> anyhow::Result<()> {
        let path = self.profile.join(FILE);
        let tmp = path.with_extension("json.tmp");
        std::fs::create_dir_all(&self.profile)?;
        std::fs::write(&tmp, serde_json::to_vec_pretty(records)?)?;
        std::fs::rename(&tmp, &path)?;
        Ok(())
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
    }
}
