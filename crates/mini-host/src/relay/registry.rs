//! Persistent link: publishes this computer's current relay address, **encrypted**, to the Mini Relay registry so one
//! bookmark (`https://mini-relay.web.app/#/k/<secret>`) keeps working when a Quick Tunnel gets a new hostname.
//!
//! Confidentiality: everything is derived from one 256-bit secret that lives only in the link and in this host's platform
//! keystore. The registry stores `{owner, v, iv, ct, updatedAt}` and nothing readable: not the name, not the address, not
//! whether the computer is online. The record id is a hash of the secret and the key comes from HKDF, so neither the
//! registry operator nor anyone who can browse the database can read a record or tell whose it is. The page opens it with
//! WebCrypto; `tools/relay-web/test/model.test.mjs` and the vector test below pin the two implementations together.
//! Not hidden: that a record exists, its size, when it changes, and the anonymous Firebase account that owns it.
use super::{credentials::Credentials, failure};
use crate::{auth::Caller, error::ApiResult, state::S};
use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use axum::{extract::State, Json};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

pub(super) const PAGE: &str = "https://mini-relay.web.app";
const DATABASE: &str = "https://mini-relay-web-default-rtdb.firebaseio.com";
const IDENTITY: &str = "https://identitytoolkit.googleapis.com";
const SECURETOKEN: &str = "https://securetoken.googleapis.com";
// A Firebase web API key identifies the project; it is not a secret and grants nothing the database rules do not.
const API_KEY: &str = "AIzaSyDKHUzB2-VC9Kfs7qQ_66POSq4PZDhwSnA";
const SETTING: &str = "relay.registry";
const RETRY: Duration = Duration::from_secs(30);
/// While online the record is refreshed this often, so a crash shows as silence the page can see (it treats an "online"
/// record older than 12 minutes as not responding).
const HEARTBEAT: Duration = Duration::from_secs(300);

// ---------------------------------------------------------------------------------------------------------------- crypto

fn hmac_sha256(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut k = [0u8; BLOCK];
    if key.len() > BLOCK {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let (mut inner, mut outer) = (Sha256::new(), Sha256::new());
    inner.update(k.map(|b| b ^ 0x36));
    outer.update(k.map(|b| b ^ 0x5c));
    for p in parts {
        inner.update(p);
    }
    outer.update(inner.finalize());
    outer.finalize().into()
}

/// RFC 5869 HKDF-SHA256 with no salt, one 32-byte block: PRK = HMAC(0^32, ikm), OKM = HMAC(PRK, info || 0x01).
fn hkdf_sha256(ikm: &[u8], info: &[u8]) -> Zeroizing<[u8; 32]> {
    let prk = Zeroizing::new(hmac_sha256(&[0u8; 32], &[ikm]));
    Zeroizing::new(hmac_sha256(&*prk, &[info, &[1]]))
}

fn base32(bytes: &[u8]) -> String {
    const A: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
    let (mut bits, mut value, mut out) = (0u32, 0u32, String::new());
    for b in bytes {
        value = (value << 8) | u32::from(*b);
        bits += 8;
        while bits >= 5 {
            out.push(A[((value >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
        value &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(A[((value << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub(super) struct Keys {
    pub id: String,
    cipher: Aes256Gcm,
}

impl Keys {
    /// id = base32(SHA-256("mini-relay/v1/id" || secret)[..16]); key = HKDF-SHA256(secret, "mini-relay/v1/enc").
    pub fn derive(secret: &[u8; 32]) -> Self {
        let digest = Sha256::new().chain_update(b"mini-relay/v1/id").chain_update(secret).finalize();
        let key = hkdf_sha256(secret, b"mini-relay/v1/enc");
        Self {
            id: base32(&digest[..16]),
            cipher: Aes256Gcm::new_from_slice(&*key).expect("32-byte key"),
        }
    }

    fn aad(&self) -> Vec<u8> {
        format!("mini-relay/v1/{}", self.id).into_bytes()
    }

    /// Returns base64url(ciphertext || tag). The id is bound as associated data, so a record cannot be moved between ids.
    pub fn seal(&self, iv: [u8; 12], plain: &[u8]) -> anyhow::Result<String> {
        let ct = self
            .cipher
            .encrypt(&Nonce::from(iv), Payload { msg: plain, aad: &self.aad() })
            .map_err(|_| anyhow::anyhow!("Could not encrypt the registry record."))?;
        Ok(B64.encode(ct))
    }

    #[cfg(test)]
    pub fn open(&self, iv: &str, ct: &str) -> Option<Vec<u8>> {
        let iv: [u8; 12] = B64.decode(iv).ok()?.try_into().ok()?;
        self.cipher
            .decrypt(&Nonce::from(iv), Payload { msg: &B64.decode(ct).ok()?, aad: &self.aad() })
            .ok()
    }
}

fn new_secret() -> Zeroizing<String> {
    Zeroizing::new(B64.encode(Zeroizing::new(rand::random::<[u8; 32]>())))
}

fn decode_secret(text: &str) -> anyhow::Result<Zeroizing<[u8; 32]>> {
    let bytes = Zeroizing::new(B64.decode(text)?);
    Ok(Zeroizing::new(
        (*bytes).clone().try_into().map_err(|_| anyhow::anyhow!("Stored persistent link is corrupt."))?,
    ))
}

// -------------------------------------------------------------------------------------------------------------- registry

/// What the keystore holds for the link: the secret, and the anonymous Firebase account that owns the record.
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    secret: String,
    #[serde(default)]
    refresh: String,
    #[serde(default)]
    uid: String,
}

impl Drop for Saved {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.secret.zeroize();
        self.refresh.zeroize();
    }
}

#[derive(Clone)]
pub(super) struct Endpoints {
    pub identity: String,
    pub securetoken: String,
    pub database: String,
    pub api_key: String,
    pub page: String,
    pub heartbeat: Duration,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            identity: IDENTITY.into(),
            securetoken: SECURETOKEN.into(),
            database: DATABASE.into(),
            api_key: API_KEY.into(),
            page: PAGE.into(),
            heartbeat: HEARTBEAT,
        }
    }
}

struct Session {
    id_token: Zeroizing<String>,
    uid: String,
    expires: Instant,
}

#[derive(Clone, PartialEq, Default)]
struct Published {
    url: Option<String>,
    online: bool,
}

pub(super) struct Registry {
    credentials: Arc<Credentials>,
    http: reqwest::Client,
    endpoints: Endpoints,
    saved: Mutex<Option<Saved>>,
    session: tokio::sync::Mutex<Option<Session>>,
    published: Mutex<Published>,
    last: Mutex<Option<Value>>,
    last_ok: Mutex<Option<Instant>>,
    change: tokio::sync::Mutex<()>,
    busy: AtomicBool,
    retry_at: Mutex<Option<Instant>>,
    error: Mutex<Option<String>>,
}

impl Registry {
    pub fn new(credentials: Arc<Credentials>, store: &mini_store::Store) -> Self {
        Self::with_endpoints(credentials, store, Endpoints::default())
    }

    pub fn with_endpoints(credentials: Arc<Credentials>, store: &mini_store::Store, endpoints: Endpoints) -> Self {
        let (saved, error) = match credentials.load_blob(store, SETTING) {
            Ok(Some(bytes)) => match serde_json::from_slice::<Saved>(&bytes) {
                Ok(saved) => (Some(saved), None),
                Err(_) => (None, Some("The stored persistent link is unreadable. Turn it off and on again.".to_owned())),
            },
            Ok(None) => (None, None),
            Err(e) => (None, Some(e.to_string())),
        };
        Self {
            credentials,
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("mini-relay")
                .build()
                .expect("http client"),
            endpoints,
            saved: Mutex::new(saved),
            session: Default::default(),
            published: Default::default(),
            last: Default::default(),
            last_ok: Default::default(),
            change: Default::default(),
            busy: AtomicBool::new(false),
            retry_at: Mutex::new(None),
            error: Mutex::new(error),
        }
    }

    pub fn enabled(&self) -> bool {
        self.saved.lock().unwrap().is_some()
    }

    fn link(&self) -> Option<String> {
        self.saved
            .lock()
            .unwrap()
            .as_ref()
            .map(|s| format!("{}/#/k/{}", self.endpoints.page, s.secret))
    }

    fn keys(&self) -> anyhow::Result<Keys> {
        let guard = self.saved.lock().unwrap();
        let saved = guard.as_ref().ok_or_else(|| anyhow::anyhow!("The persistent link is off."))?;
        Ok(Keys::derive(&*decode_secret(&saved.secret)?))
    }

    fn snapshot(&self) -> Value {
        let enabled = self.enabled();
        let error = self.error.lock().unwrap().clone();
        let published = self.published.lock().unwrap().clone();
        let state = if !enabled {
            "off"
        } else if error.is_some() {
            "error"
        } else if self.busy.load(Ordering::Relaxed) {
            "publishing"
        } else if published.online {
            "published"
        } else {
            "idle"
        };
        json!({"enabled": enabled, "link": self.link(), "state": state, "error": error})
    }

    async fn post_json(&self, url: String, form: bool, body: Value) -> anyhow::Result<Value> {
        let request = self.http.post(url);
        let request = if form {
            let pairs: Vec<(String, String)> = body
                .as_object()
                .map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or_default().to_owned())).collect())
                .unwrap_or_default();
            request.form(&pairs)
        } else {
            request.json(&body)
        };
        // reqwest errors embed the URL, which carries the API key: strip it before it can reach a log or the UI.
        let response = request.send().await.map_err(|e| e.without_url())?;
        let status = response.status();
        let value: Value = response.json().await.unwrap_or(Value::Null);
        anyhow::ensure!(
            status.is_success(),
            "Firebase sign-in failed ({}).",
            value["error"]["message"].as_str().unwrap_or_else(|| status.as_str())
        );
        Ok(value)
    }

    /// A valid Firebase ID token and uid for the anonymous account that owns this computer's record.
    async fn session(&self, store: &Arc<mini_store::Store>) -> anyhow::Result<(Zeroizing<String>, String)> {
        let mut guard = self.session.lock().await;
        if let Some(s) = guard.as_ref().filter(|s| s.expires > Instant::now() + Duration::from_secs(60)) {
            return Ok((s.id_token.clone(), s.uid.clone()));
        }
        let refresh = self.saved.lock().unwrap().as_ref().map(|s| s.refresh.clone()).unwrap_or_default();
        let key = &self.endpoints.api_key;
        let (id_token, refresh_token, uid, ttl) = if refresh.is_empty() {
            let v = self
                .post_json(format!("{}/v1/accounts:signUp?key={key}", self.endpoints.identity), false, json!({"returnSecureToken": true}))
                .await?;
            (v["idToken"].clone(), v["refreshToken"].clone(), v["localId"].clone(), v["expiresIn"].clone())
        } else {
            let v = self
                .post_json(
                    format!("{}/v1/token?key={key}", self.endpoints.securetoken),
                    true,
                    json!({"grant_type": "refresh_token", "refresh_token": refresh}),
                )
                .await?;
            (v["id_token"].clone(), v["refresh_token"].clone(), v["user_id"].clone(), v["expires_in"].clone())
        };
        let (Some(id_token), Some(refresh_token), Some(uid)) = (id_token.as_str(), refresh_token.as_str(), uid.as_str()) else {
            anyhow::bail!("Firebase returned an unexpected sign-in response.");
        };
        let ttl = ttl.as_str().and_then(|t| t.parse::<u64>().ok()).unwrap_or(3600);
        let changed = {
            let mut saved = self.saved.lock().unwrap();
            let saved = saved.as_mut().ok_or_else(|| anyhow::anyhow!("The persistent link is off."))?;
            let changed = saved.refresh != refresh_token || saved.uid != uid;
            saved.refresh = refresh_token.to_owned();
            saved.uid = uid.to_owned();
            changed
        };
        if changed {
            self.persist(store).await?;
        }
        let session = Session { id_token: Zeroizing::new(id_token.to_owned()), uid: uid.to_owned(), expires: Instant::now() + Duration::from_secs(ttl) };
        let out = (session.id_token.clone(), session.uid.clone());
        *guard = Some(session);
        Ok(out)
    }

    async fn persist(&self, store: &Arc<mini_store::Store>) -> anyhow::Result<()> {
        let bytes = {
            let saved = self.saved.lock().unwrap();
            Zeroizing::new(serde_json::to_vec(saved.as_ref().ok_or_else(|| anyhow::anyhow!("The persistent link is off."))?)?)
        };
        let (credentials, store) = (self.credentials.clone(), store.clone());
        tokio::task::spawn_blocking(move || credentials.save_blob(&store, SETTING, Some(&bytes)))
            .await
            .map_err(|e| anyhow::anyhow!(e.to_string()))?
    }

    /// Some(plain) writes a sealed record; None deletes it.
    async fn write(&self, store: &Arc<mini_store::Store>, plain: Option<&Value>) -> anyhow::Result<()> {
        let keys = self.keys()?;
        let (token, uid) = self.session(store).await?;
        let url = format!("{}/i/{}.json", self.endpoints.database, keys.id);
        let request = match plain {
            Some(plain) => {
                let iv: [u8; 12] = rand::random();
                let body = json!({
                    "owner": uid, "v": 1, "iv": B64.encode(iv),
                    "ct": keys.seal(iv, plain.to_string().as_bytes())?,
                    "updatedAt": {".sv": "timestamp"},
                });
                self.http.put(url).query(&[("auth", token.as_str())]).json(&body)
            }
            None => self.http.delete(url).query(&[("auth", token.as_str())]),
        };
        let response = request.send().await.map_err(|e| e.without_url())?;
        let status = response.status();
        if !status.is_success() {
            if status.as_u16() == 401 {
                *self.session.lock().await = None; // the token may have been revoked; sign in again next time
            }
            anyhow::bail!("The registry refused the update ({status}).");
        }
        Ok(())
    }

    /// Called from the relay's 250 ms tick. `online` is the tunnel's current public URL once it is Running;
    /// `settling` is true while it is starting or reconnecting (no change worth publishing yet).
    pub fn sync(self: &Arc<Self>, store: Arc<mini_store::Store>, online: Option<String>, settling: bool, mode: &str) {
        if !self.enabled() || self.busy.load(Ordering::Relaxed) {
            return;
        }
        if self.retry_at.lock().unwrap().is_some_and(|t| t > Instant::now()) {
            return;
        }
        let published = self.published.lock().unwrap().clone();
        let target = match online {
            Some(url) => Published { url: Some(url), online: true },
            None if settling => return,
            None => match &published.url {
                Some(url) if published.online => Published { url: Some(url.clone()), online: false },
                _ => return,
            },
        };
        let due = target.online && self.last_ok.lock().unwrap().is_none_or(|t| t.elapsed() >= self.endpoints.heartbeat);
        if (target == published && !due) || self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let this = self.clone();
        let mode = mode.to_owned();
        tokio::spawn(async move {
            let url = target.url.clone().unwrap_or_default();
            let name: String = sysinfo::System::host_name().unwrap_or_default().chars().take(64).collect();
            let plain = json!({"name": if name.trim().is_empty() { "Mini".into() } else { name }, "mode": mode, "url": url, "online": target.online});
            match this.write(&store, Some(&plain)).await {
                Ok(()) => {
                    *this.last.lock().unwrap() = Some(plain);
                    *this.published.lock().unwrap() = target;
                    *this.last_ok.lock().unwrap() = Some(Instant::now());
                    *this.error.lock().unwrap() = None;
                    *this.retry_at.lock().unwrap() = None;
                }
                Err(e) => {
                    tracing::warn!(error = %e, "persistent link update failed");
                    *this.error.lock().unwrap() = Some(e.to_string());
                    *this.retry_at.lock().unwrap() = Some(Instant::now() + RETRY);
                }
            }
            this.busy.store(false, Ordering::SeqCst);
        });
    }

    /// Best effort when Mini quits: mark the computer offline rather than leaving a stale "online" record.
    pub async fn shutdown(&self, store: &Arc<mini_store::Store>) {
        let last = self.last.lock().unwrap().clone();
        if let (true, Some(mut plain)) = (self.enabled() && self.published.lock().unwrap().online, last) {
            plain["online"] = json!(false);
            let _ = tokio::time::timeout(Duration::from_secs(3), self.write(store, Some(&plain))).await;
        }
    }

    /// Turn the link on, off, or replace its secret (`rotate`). Off and rotate delete the old record first, so a retired
    /// link stops resolving at once; the Firebase account is kept across a rotation.
    pub async fn set(&self, store: &Arc<mini_store::Store>, enabled: bool, rotate: bool) -> anyhow::Result<()> {
        let _serialised = self.change.lock().await;
        if (!enabled || rotate) && self.enabled() {
            for _ in 0..50 {
                if !self.busy.load(Ordering::SeqCst) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            let _ = tokio::time::timeout(Duration::from_secs(8), self.write(store, None)).await;
        }
        if !enabled {
            let (credentials, store) = (self.credentials.clone(), store.clone());
            tokio::task::spawn_blocking(move || credentials.save_blob(&store, SETTING, None))
                .await
                .map_err(|e| anyhow::anyhow!(e.to_string()))??;
            *self.saved.lock().unwrap() = None;
        } else if rotate || !self.enabled() {
            let (refresh, uid) = self.saved.lock().unwrap().as_ref().map(|s| (s.refresh.clone(), s.uid.clone())).unwrap_or_default();
            *self.saved.lock().unwrap() = Some(Saved { secret: new_secret().to_string(), refresh, uid });
            if let Err(e) = self.persist(store).await {
                *self.saved.lock().unwrap() = None;
                return Err(e);
            }
        } else {
            return Ok(());
        }
        *self.published.lock().unwrap() = Published::default();
        *self.last.lock().unwrap() = None;
        *self.last_ok.lock().unwrap() = None;
        *self.error.lock().unwrap() = None;
        *self.retry_at.lock().unwrap() = None;
        *self.session.lock().await = None;
        Ok(())
    }
}

pub(super) async fn read_link(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(s.relay.registry.snapshot()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LinkRequest {
    enabled: bool,
    #[serde(default)]
    rotate: bool,
}

pub(super) async fn update_link(State(s): State<S>, c: Caller, Json(req): Json<LinkRequest>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    s.relay.registry.set(&s.store, req.enabled, req.rotate).await.map_err(failure)?;
    Ok(Json(s.relay.registry.snapshot()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Bytes, extract::State as AxState, http::{Method, Uri}, Router};
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn hkdf_matches_rfc5869_case_3_first_block() {
        // IKM = 22 x 0x0b, salt = empty, info = empty: the first 32 bytes of the published OKM.
        let okm = hkdf_sha256(&[0x0b; 22], b"");
        assert_eq!(hex::encode(*okm), "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d");
    }

    #[test]
    fn base32_is_lowercase_rfc4648_without_padding() {
        assert_eq!(base32(b"foobar"), "mzxw6ytboi");
        assert_eq!(base32(b"fooba"), "mzxw6ytb");
        assert_eq!(base32(&[0xff; 16]).len(), 26);
    }

    /// The same inputs as tools/relay-web/test/model.test.mjs ("the cross-language vector"): the browser's WebCrypto
    /// output, produced independently, must equal ours byte for byte.
    #[test]
    fn matches_the_browser_implementation() {
        let secret: [u8; 32] = std::array::from_fn(|i| i as u8);
        let keys = Keys::derive(&secret);
        assert_eq!(keys.id, "thxozl5ky6eth5xvwke224xibq");
        let iv: [u8; 12] = std::array::from_fn(|i| i as u8);
        let plain = r#"{"name":"Test","mode":"named","url":"https://mini.example.com","online":true}"#;
        let ct = keys.seal(iv, plain.as_bytes()).unwrap();
        assert_eq!(ct, "ZbI-qDCN9I0x-UVaTFSUty7OMsnev5-xoqlX4uOiVoj-cP1kbOn8jOkBzLmkR672ZDejOIprSSlUwIY6NOE6XxOm-CCQd8LzLLrDvE6W9apdZ7vHbGDc_2hl2eNZ");
        assert_eq!(keys.open(&B64.encode(iv), &ct).unwrap(), plain.as_bytes());
        // wrong key / moved id / tamper
        assert!(Keys::derive(&[9; 32]).open(&B64.encode(iv), &ct).is_none());
        let mut bad = B64.decode(&ct).unwrap();
        bad[0] ^= 1;
        assert!(keys.open(&B64.encode(iv), &B64.encode(bad)).is_none());
    }

    #[test]
    fn secrets_are_43_char_base64url_and_roundtrip() {
        let s = new_secret();
        assert_eq!(s.len(), 43);
        assert!(s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
        assert_eq!(decode_secret(&s).unwrap().len(), 32);
        assert!(decode_secret("short").is_err());
        assert_ne!(*new_secret(), *new_secret());
    }

    #[derive(Default)]
    struct Mock {
        signups: AtomicUsize,
        refreshes: AtomicUsize,
        puts: Mutex<Vec<(String, Value)>>,
        deletes: Mutex<Vec<String>>,
    }

    async fn mock_firebase(State(m): AxState<Arc<Mock>>, method: Method, uri: Uri, body: Bytes) -> Json<Value> {
        let path = uri.path().to_owned();
        if path.ends_with("accounts:signUp") {
            m.signups.fetch_add(1, Ordering::SeqCst);
            return Json(json!({"idToken":"id-token-1","refreshToken":"refresh-1","localId":"anon-uid","expiresIn":"3600"}));
        }
        if path.ends_with("/v1/token") {
            m.refreshes.fetch_add(1, Ordering::SeqCst);
            assert!(String::from_utf8_lossy(&body).contains("refresh_token=refresh-1"));
            return Json(json!({"id_token":"id-token-2","refresh_token":"refresh-1","user_id":"anon-uid","expires_in":"3600"}));
        }
        assert!(uri.query().unwrap_or_default().starts_with("auth=id-token-"), "writes carry the Firebase ID token");
        if method == Method::PUT {
            m.puts.lock().unwrap().push((path, serde_json::from_slice(&body).unwrap()));
        } else if method == Method::DELETE {
            m.deletes.lock().unwrap().push(path);
        }
        Json(Value::Null)
    }

    async fn wait_for(what: &str, cond: impl Fn() -> bool) {
        for _ in 0..100 {
            if cond() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("timed out waiting for {what}");
    }

    #[tokio::test]
    async fn publishes_only_ciphertext_and_cleans_up() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
        let state = &host.state;
        let mock = Arc::new(Mock::default());
        let app = Router::new().fallback(mock_firebase).with_state(mock.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let endpoints = Endpoints { identity: base.clone(), securetoken: base.clone(), database: base.clone(), api_key: "test-key".into(), page: "https://relay.test".into(), heartbeat: Duration::from_millis(400) };
        let registry = Arc::new(Registry::with_endpoints(state.relay.credentials.clone(), &state.store, endpoints.clone()));

        assert_eq!(registry.snapshot()["state"], "off");
        registry.set(&state.store, true, false).await.unwrap();
        let snap = registry.snapshot();
        let link = snap["link"].as_str().unwrap().to_owned();
        assert!(link.starts_with("https://relay.test/#/k/") && link.len() == "https://relay.test/#/k/".len() + 43, "{link}");
        let secret = decode_secret(link.rsplit('/').next().unwrap()).unwrap();
        let keys = Keys::derive(&secret);

        // Tunnel comes up: one sealed record under the derived id, owned by the anonymous account.
        registry.sync(state.store.clone(), Some("https://calm-otter-1.trycloudflare.com".into()), false, "quick");
        wait_for("first publish", || !mock.puts.lock().unwrap().is_empty()).await;
        let (path, body) = mock.puts.lock().unwrap()[0].clone();
        assert_eq!(path, format!("/i/{}.json", keys.id));
        let mut fields: Vec<_> = body.as_object().unwrap().keys().cloned().collect();
        fields.sort();
        assert_eq!(fields, ["ct", "iv", "owner", "updatedAt", "v"], "nothing but the sealed envelope");
        assert_eq!(body["owner"], "anon-uid");
        let wire = body.to_string();
        for secret_text in ["trycloudflare", "calm-otter", "online", "mode", "name", link.rsplit('/').next().unwrap()] {
            assert!(!wire.contains(secret_text), "{secret_text} must not appear on the wire");
        }
        let plain: Value = serde_json::from_slice(&keys.open(body["iv"].as_str().unwrap(), body["ct"].as_str().unwrap()).unwrap()).unwrap();
        assert_eq!((plain["url"].as_str(), plain["online"].as_bool(), plain["mode"].as_str()), (Some("https://calm-otter-1.trycloudflare.com"), Some(true), Some("quick")));
        assert!(!plain["name"].as_str().unwrap().is_empty() && plain["name"].as_str().unwrap().chars().count() <= 64);
        wait_for("idle", || registry.snapshot()["state"] == "published").await;

        // No change, no write. Settling (starting / reconnecting) never publishes.
        registry.sync(state.store.clone(), Some("https://calm-otter-1.trycloudflare.com".into()), false, "quick");
        registry.sync(state.store.clone(), None, true, "quick");
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(mock.puts.lock().unwrap().len(), 1, "unchanged and not yet due: no write");
        // Heartbeat: still online after the interval, so the record is refreshed (new IV, same address).
        tokio::time::sleep(Duration::from_millis(450)).await;
        registry.sync(state.store.clone(), Some("https://calm-otter-1.trycloudflare.com".into()), false, "quick");
        wait_for("heartbeat", || mock.puts.lock().unwrap().len() == 2).await;
        wait_for("heartbeat settled", || registry.snapshot()["state"] == "published").await;

        // Relay stopped: the record says offline instead of going stale.
        registry.sync(state.store.clone(), None, false, "quick");
        wait_for("offline publish", || mock.puts.lock().unwrap().len() == 3).await;
        let (_, body) = mock.puts.lock().unwrap()[2].clone();
        let plain: Value = serde_json::from_slice(&keys.open(body["iv"].as_str().unwrap(), body["ct"].as_str().unwrap()).unwrap()).unwrap();
        assert_eq!(plain["online"], false);
        assert_ne!(body["iv"], mock.puts.lock().unwrap()[0].1["iv"], "a fresh IV for every write");
        assert_eq!(mock.signups.load(Ordering::SeqCst), 1);

        // A restarted host reloads the secret and Firebase account from the keystore and refreshes, not signs up again.
        let reloaded = Arc::new(Registry::with_endpoints(state.relay.credentials.clone(), &state.store, endpoints));
        assert_eq!(reloaded.snapshot()["link"], link);
        reloaded.sync(state.store.clone(), Some("https://new-host-2.trycloudflare.com".into()), false, "quick");
        wait_for("publish after reload", || mock.puts.lock().unwrap().len() == 4).await;
        assert_eq!((mock.signups.load(Ordering::SeqCst), mock.refreshes.load(Ordering::SeqCst)), (1, 1));

        // Rotating retires the old record and the old link; turning it off removes everything.
        reloaded.set(&state.store, true, true).await.unwrap();
        assert_eq!(mock.deletes.lock().unwrap().as_slice(), [format!("/i/{}.json", keys.id)]);
        assert_ne!(reloaded.snapshot()["link"], link);
        reloaded.set(&state.store, false, false).await.unwrap();
        assert_eq!(mock.deletes.lock().unwrap().len(), 2);
        assert_eq!(reloaded.snapshot()["state"], "off");
        assert!(state.relay.credentials.load_blob(&state.store, SETTING).unwrap().is_none(), "secret removed from the keystore");
    }

    /// Real Firebase: anonymous sign-in, the deployed rules, and a record the page's own code must be able to read.
    /// Run by hand: MINI_LIVE_OUT=/some/file cargo test -p mini-host --lib live_registry -- --ignored
    /// then read the link from that file; create `<file>.done` to let the test delete its record and finish.
    #[tokio::test]
    #[ignore = "talks to the production Firebase project; needs internet"]
    async fn live_registry_roundtrip() {
        let out = std::env::var("MINI_LIVE_OUT").expect("MINI_LIVE_OUT");
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
        let state = &host.state;
        let registry = Arc::new(Registry::new(state.relay.credentials.clone(), &state.store));
        registry.set(&state.store, true, false).await.unwrap();
        registry.sync(state.store.clone(), Some("https://live-e2e-check.trycloudflare.com".into()), false, "quick");
        wait_for("live publish", || registry.snapshot()["state"] != "publishing" && registry.published.lock().unwrap().online || registry.snapshot()["state"] == "error").await;
        assert_eq!(registry.snapshot()["state"], "published", "{}", registry.snapshot());
        std::fs::write(&out, registry.snapshot()["link"].as_str().unwrap()).unwrap();
        for _ in 0..180 {
            if std::path::Path::new(&format!("{out}.done")).exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        registry.set(&state.store, false, false).await.unwrap();
    }
}
