//! The vault: logins, API keys, notes and portal tokens, encrypted at rest.
//!
//! Layout under `<profile>/vault/`:
//!
//! * `vault.json.enc` — JSON envelope `{version, cipher, kdf, wrappedKey, items:[{id, nonce, ct}]}` written atomically (0600).
//!   Every item is its own XChaCha20-Poly1305 ciphertext (random 24-byte nonce, the item id as associated data),
//!   so names, sites and usernames are encrypted too. Only the item count and ids are visible on disk.
//! * Master key (32 random bytes):
//!   * no passphrase → macOS login Keychain (`security add-generic-password -s mini.vault …`), or `master.key` (0600) elsewhere
//!     or if the Keychain call fails;
//!   * passphrase → stored only wrapped inside `vault.json.enc` with an Argon2id-derived key; the vault is locked until
//!     [`Vault::unlock`] and nothing key-like is written anywhere else.
//!
//! Handles returned by [`Vault::open`] for the same directory share one state, so the lock state seen by the host's
//! REST layer and by the `vault` capability is always the same. Drop every handle to re-read the files.
use crate::util::lock;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use mini_contract::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use zeroize::{Zeroize, Zeroizing};

const FILE_NAME: &str = "vault.json.enc";
const KEY_FILE: &str = "master.key";
const KEYCHAIN_SERVICE: &str = "mini.vault";
const MAX_FIELD: usize = 16 * 1024;
const MAX_TEXT: usize = 256 * 1024;
const MAX_ITEMS: usize = 10_000;
const ARGON_M_KIB: u32 = 19 * 1024;
const ARGON_T: u32 = 2;
const ARGON_P: u32 = 1;

// ------------------------------------------------------------------ public types

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub initialized: bool,
    pub locked: bool,
    pub item_count: usize,
}

/// The kind-specific part of an item. JSON: `{"kind":"login","site":…,"username":…,"password":…,"totpSecret"?:…,"notes"?:…}`.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum VaultData {
    Login {
        site: String,
        #[serde(default)]
        username: String,
        password: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        totp_secret: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        notes: Option<String>,
    },
    ApiKey {
        provider: String,
        key: String,
    },
    Note {
        text: String,
    },
    PortalToken {
        portal_url: String,
        token: String,
    },
}

// Secrets must never reach logs through `{:?}`.
impl std::fmt::Debug for VaultData {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "VaultData({})", self.kind())
    }
}

impl VaultData {
    pub fn kind(&self) -> &'static str {
        match self {
            VaultData::Login { .. } => "login",
            VaultData::ApiKey { .. } => "api_key",
            VaultData::Note { .. } => "note",
            VaultData::PortalToken { .. } => "portal_token",
        }
    }
    /// Where the item is used: site, provider or portal URL.
    pub fn site(&self) -> Option<&str> {
        match self {
            VaultData::Login { site, .. } => Some(site),
            VaultData::ApiKey { provider, .. } => Some(provider),
            VaultData::PortalToken { portal_url, .. } => Some(portal_url),
            VaultData::Note { .. } => None,
        }
    }
    fn default_name(&self) -> String {
        match self {
            VaultData::Note { .. } => "Note".to_string(),
            other => other.site().unwrap_or("Item").to_string(),
        }
    }
    fn validate(&self) -> MiniResult<()> {
        fn need(v: &str, what: &str) -> MiniResult<()> {
            if v.trim().is_empty() {
                return Err(MiniError::invalid(format!("{what} is required")));
            }
            if v.len() > MAX_FIELD {
                return Err(MiniError::invalid(format!("{what} is too long")));
            }
            Ok(())
        }
        fn max(v: &str, what: &str, n: usize) -> MiniResult<()> {
            if v.len() > n {
                return Err(MiniError::invalid(format!("{what} is too long")));
            }
            Ok(())
        }
        match self {
            VaultData::Login {
                site,
                username,
                password,
                totp_secret,
                notes,
            } => {
                need(site, "site")?;
                max(username, "username", MAX_FIELD)?;
                need(password, "password")?;
                if let Some(t) = totp_secret {
                    max(t, "totpSecret", MAX_FIELD)?;
                }
                if let Some(n) = notes {
                    max(n, "notes", MAX_TEXT)?;
                }
            }
            VaultData::ApiKey { provider, key } => {
                need(provider, "provider")?;
                need(key, "key")?;
            }
            VaultData::Note { text } => {
                if text.len() > MAX_TEXT {
                    return Err(MiniError::invalid("text is too long"));
                }
            }
            VaultData::PortalToken { portal_url, token } => {
                need(portal_url, "portalUrl")?;
                need(token, "token")?;
            }
        }
        Ok(())
    }
}

/// An item to create. JSON: `{"name"?: …, "kind": "login", …kind fields}`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewVaultItem {
    #[serde(default)]
    pub name: String,
    #[serde(flatten)]
    pub data: VaultData,
}

/// Changes to an item: `name` and/or any field of its kind (the kind itself cannot change).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultItemPatch {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(flatten)]
    pub fields: Map<String, Value>,
}

/// A full item, secrets included. Only returned by [`Vault::reveal`]; never put it in a log or an app response.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultItem {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(flatten)]
    pub data: VaultData,
}

impl std::fmt::Debug for VaultItem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "VaultItem({}, {})", self.id, self.data.kind())
    }
}

impl Drop for VaultItem {
    fn drop(&mut self) {
        match &mut self.data {
            VaultData::Login {
                password,
                totp_secret,
                notes,
                ..
            } => {
                password.zeroize();
                if let Some(t) = totp_secret {
                    t.zeroize();
                }
                if let Some(n) = notes {
                    n.zeroize();
                }
            }
            VaultData::ApiKey { key, .. } => key.zeroize(),
            VaultData::Note { text } => text.zeroize(),
            VaultData::PortalToken { token, .. } => token.zeroize(),
        }
    }
}

/// What lists show: everything except secrets.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VaultItemMeta {
    pub id: String,
    pub kind: String,
    pub name: String,
    /// Login site, API provider or portal URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    pub has_totp: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

impl VaultItem {
    fn meta(&self) -> VaultItemMeta {
        VaultItemMeta {
            id: self.id.clone(),
            kind: self.data.kind().to_string(),
            name: self.name.clone(),
            site: self.data.site().map(String::from),
            username: match &self.data {
                VaultData::Login { username, .. } if !username.is_empty() => Some(username.clone()),
                _ => None,
            },
            has_totp: matches!(&self.data, VaultData::Login { totp_secret: Some(t), .. } if !t.is_empty()),
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }
}

// ------------------------------------------------------------------ on-disk format

#[derive(Clone, Serialize, Deserialize)]
struct KdfParams {
    alg: String,
    salt: String,
    m: u32,
    t: u32,
    p: u32,
}

#[derive(Clone, Serialize, Deserialize)]
struct Sealed {
    nonce: String,
    ct: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct EncItem {
    id: String,
    nonce: String,
    ct: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct VaultFile {
    version: u32,
    cipher: String,
    kdf: Option<KdfParams>,
    #[serde(rename = "wrappedKey")]
    wrapped_key: Option<Sealed>,
    items: Vec<EncItem>,
}

type Key = Zeroizing<[u8; 32]>;

struct Inner {
    dir: PathBuf,
    file: Option<VaultFile>,
    key: Option<Key>,
    meta: Vec<VaultItemMeta>,
}

struct Shared {
    inner: Mutex<Inner>,
}

/// Handle to the vault. Cheap to clone and share.
#[derive(Clone)]
pub struct Vault {
    shared: Arc<Shared>,
}

fn registry() -> &'static Mutex<HashMap<PathBuf, Weak<Shared>>> {
    static R: OnceLock<Mutex<HashMap<PathBuf, Weak<Shared>>>> = OnceLock::new();
    R.get_or_init(Default::default)
}

// ------------------------------------------------------------------ crypto helpers

fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}
fn unb64(s: &str) -> MiniResult<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .map_err(|_| MiniError::internal("the vault file is damaged"))
}

fn seal(key: &[u8], aad: &[u8], plaintext: &[u8]) -> MiniResult<Sealed> {
    let cipher =
        XChaCha20Poly1305::new_from_slice(key).map_err(|_| MiniError::internal("bad vault key"))?;
    let mut nonce = [0u8; 24];
    rand::fill(&mut nonce[..]);
    let ct = cipher
        .encrypt(
            &XNonce::from(nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| MiniError::internal("could not encrypt vault data"))?;
    Ok(Sealed {
        nonce: b64(&nonce),
        ct: b64(&ct),
    })
}

fn open_sealed(key: &[u8], aad: &[u8], nonce: &str, ct: &str) -> Result<Zeroizing<Vec<u8>>, ()> {
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| ())?;
    let nonce: [u8; 24] = unb64(nonce).map_err(|_| ())?.try_into().map_err(|_| ())?;
    let ct = unb64(ct).map_err(|_| ())?;
    cipher
        .decrypt(&XNonce::from(nonce), Payload { msg: &ct, aad })
        .map(Zeroizing::new)
        .map_err(|_| ())
}

fn item_aad(id: &str) -> Vec<u8> {
    [b"mini.vault.item.v1:".as_slice(), id.as_bytes()].concat()
}

fn wrap_aad(kdf: &KdfParams) -> Vec<u8> {
    format!(
        "mini.vault.key.v1:{}:{}:{}:{}:{}",
        kdf.alg, kdf.m, kdf.t, kdf.p, kdf.salt
    )
    .into_bytes()
}

fn derive(passphrase: &str, kdf: &KdfParams) -> MiniResult<Key> {
    let salt = unb64(&kdf.salt)?;
    let params = argon2::Params::new(kdf.m, kdf.t, kdf.p, Some(32))
        .map_err(|_| MiniError::internal("bad key-derivation settings"))?;
    let a = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let mut out = Zeroizing::new([0u8; 32]);
    a.hash_password_into(passphrase.as_bytes(), &salt, &mut out[..])
        .map_err(|_| MiniError::internal("could not derive the vault key"))?;
    Ok(out)
}

fn new_kdf() -> KdfParams {
    let mut salt = [0u8; 16];
    rand::fill(&mut salt[..]);
    KdfParams {
        alg: "argon2id".into(),
        salt: b64(&salt),
        m: ARGON_M_KIB,
        t: ARGON_T,
        p: ARGON_P,
    }
}

fn random_key() -> Key {
    let mut k = Zeroizing::new([0u8; 32]);
    rand::fill(&mut k[..]);
    k
}

fn wrong_passphrase() -> MiniError {
    MiniError::forbidden("that passphrase is not correct")
}

// ------------------------------------------------------------------ master key storage

fn keychain_enabled() -> bool {
    cfg!(target_os = "macos")
        && std::env::var("MINI_VAULT_KEYCHAIN")
            .map(|v| v != "0")
            .unwrap_or(true)
}

/// One Keychain account per vault directory, so a dev profile can never overwrite another profile's key.
fn keychain_account(dir: &Path) -> String {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(dir.to_string_lossy().as_bytes());
    format!("master-{}", hex::encode(&h[..4]))
}

#[cfg(target_os = "macos")]
mod keychain {
    use std::process::Command;
    const SECURITY: &str = "/usr/bin/security";
    pub fn set(service: &str, account: &str, hex: &str) -> bool {
        Command::new(SECURITY)
            .args([
                "add-generic-password",
                "-U",
                "-s",
                service,
                "-a",
                account,
                "-w",
                hex,
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    pub fn get(service: &str, account: &str) -> Option<String> {
        let o = Command::new(SECURITY)
            .args(["find-generic-password", "-s", service, "-a", account, "-w"])
            .output()
            .ok()?;
        o.status
            .success()
            .then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
    }
    pub fn delete(service: &str, account: &str) {
        let _ = Command::new(SECURITY)
            .args(["delete-generic-password", "-s", service, "-a", account])
            .output();
    }
}
#[cfg(not(target_os = "macos"))]
mod keychain {
    pub fn set(_: &str, _: &str, _: &str) -> bool {
        false
    }
    pub fn get(_: &str, _: &str) -> Option<String> {
        None
    }
    pub fn delete(_: &str, _: &str) {}
}

fn write_private(path: &Path, data: &[u8]) -> MiniResult<()> {
    let tmp = path.with_extension("tmp");
    let res = (|| -> std::io::Result<()> {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)?;
        if let Some(dir) = path.parent() {
            if let Ok(d) = std::fs::File::open(dir) {
                let _ = d.sync_all();
            }
        }
        Ok(())
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res.map_err(|e| MiniError::internal(format!("could not write the vault: {e}")))
}

fn store_master_key(dir: &Path, key: &Key) -> MiniResult<()> {
    let hexed = Zeroizing::new(hex::encode(&key[..]));
    if keychain_enabled() && keychain::set(KEYCHAIN_SERVICE, &keychain_account(dir), &hexed) {
        let _ = std::fs::remove_file(dir.join(KEY_FILE));
        return Ok(());
    }
    write_private(&dir.join(KEY_FILE), hexed.as_bytes())
}

fn load_master_key(dir: &Path) -> MiniResult<Key> {
    let mut found: Option<Zeroizing<String>> = None;
    if keychain_enabled() {
        found = keychain::get(KEYCHAIN_SERVICE, &keychain_account(dir)).map(Zeroizing::new);
    }
    if found.is_none() {
        found = std::fs::read_to_string(dir.join(KEY_FILE))
            .ok()
            .map(|s| Zeroizing::new(s.trim().to_string()));
    }
    let hexed = found.ok_or_else(|| {
        MiniError::internal("the vault's master key is missing (it was removed from the Keychain or master.key), so the vault cannot be opened")
    })?;
    let bytes = Zeroizing::new(
        hex::decode(hexed.as_bytes())
            .map_err(|_| MiniError::internal("the vault's master key is damaged"))?,
    );
    let arr: [u8; 32] = bytes
        .as_slice()
        .try_into()
        .map_err(|_| MiniError::internal("the vault's master key is damaged"))?;
    Ok(Zeroizing::new(arr))
}

fn remove_master_key(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(KEY_FILE));
    if keychain_enabled() {
        keychain::delete(KEYCHAIN_SERVICE, &keychain_account(dir));
    }
}

// ------------------------------------------------------------------ Inner operations

impl Inner {
    fn path(&self) -> PathBuf {
        self.dir.join(FILE_NAME)
    }

    fn save(&self) -> MiniResult<()> {
        let file = self
            .file
            .as_ref()
            .ok_or_else(|| MiniError::internal("vault not initialized"))?;
        std::fs::create_dir_all(&self.dir)
            .map_err(|e| MiniError::internal(format!("could not create the vault folder: {e}")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.dir, std::fs::Permissions::from_mode(0o700));
        }
        let data =
            serde_json::to_vec_pretty(file).map_err(|e| MiniError::internal(e.to_string()))?;
        write_private(&self.path(), &data)
    }

    fn decrypt_item(&self, key: &Key, e: &EncItem) -> MiniResult<VaultItem> {
        let pt = open_sealed(&key[..], &item_aad(&e.id), &e.nonce, &e.ct).map_err(|_| {
            MiniError::internal("a vault item could not be decrypted (wrong key or damaged file)")
        })?;
        let mut item: VaultItem = serde_json::from_slice(&pt)
            .map_err(|_| MiniError::internal("a vault item is damaged"))?;
        item.id = e.id.clone();
        Ok(item)
    }

    fn encrypt_item(&self, key: &Key, item: &VaultItem) -> MiniResult<EncItem> {
        let pt = Zeroizing::new(
            serde_json::to_vec(item).map_err(|e| MiniError::internal(e.to_string()))?,
        );
        let s = seal(&key[..], &item_aad(&item.id), &pt)?;
        Ok(EncItem {
            id: item.id.clone(),
            nonce: s.nonce,
            ct: s.ct,
        })
    }

    fn rebuild_meta(&mut self) {
        let mut meta = Vec::new();
        if let (Some(file), Some(key)) = (&self.file, &self.key) {
            for e in &file.items {
                match self.decrypt_item(key, e) {
                    Ok(item) => meta.push(item.meta()),
                    Err(_) => {
                        tracing::warn!(item = %e.id, "skipping a vault item that cannot be decrypted")
                    }
                }
            }
        }
        meta.sort_by(|a, b| {
            a.name
                .to_lowercase()
                .cmp(&b.name.to_lowercase())
                .then(a.id.cmp(&b.id))
        });
        self.meta = meta;
    }

    fn unlocked_key(&self) -> MiniResult<&Key> {
        self.key
            .as_ref()
            .ok_or_else(|| MiniError::forbidden("the vault is locked"))
    }

    /// First use without a passphrase: create the master key and an empty vault.
    fn ensure_initialized(&mut self) -> MiniResult<()> {
        if self.file.is_some() {
            return Ok(());
        }
        let key = match load_master_key(&self.dir) {
            Ok(k) => k, // a key from an interrupted earlier setup: reuse, never overwrite
            Err(_) => {
                std::fs::create_dir_all(&self.dir).map_err(|e| {
                    MiniError::internal(format!("could not create the vault folder: {e}"))
                })?;
                let k = random_key();
                store_master_key(&self.dir, &k)?;
                k
            }
        };
        self.file = Some(VaultFile {
            version: 1,
            cipher: "xchacha20poly1305".into(),
            kdf: None,
            wrapped_key: None,
            items: vec![],
        });
        self.key = Some(key);
        self.save().inspect_err(|_| {
            self.file = None;
            self.key = None;
        })
    }

    fn find(&self, id: &str) -> MiniResult<(usize, VaultItem)> {
        let key = self.unlocked_key()?;
        let file = self
            .file
            .as_ref()
            .ok_or_else(|| MiniError::not_found("no such vault item"))?;
        let idx = file
            .items
            .iter()
            .position(|e| e.id == id)
            .ok_or_else(|| MiniError::not_found("no such vault item"))?;
        Ok((idx, self.decrypt_item(key, &file.items[idx])?))
    }
}

fn host_of(s: &str) -> String {
    let s = s.trim().to_lowercase();
    let s = s.split_once("://").map(|(_, r)| r).unwrap_or(&s);
    let s = s.split(['/', '?', '#']).next().unwrap_or("");
    let s = s.rsplit_once('@').map(|(_, h)| h).unwrap_or(s);
    match s.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) && !h.contains(':') => h.to_string(),
        _ => s.to_string(),
    }
}

fn matches_filter(m: &VaultItemMeta, filter: &str) -> bool {
    let f = filter.trim().to_lowercase();
    if f.is_empty() {
        return true;
    }
    if m.name.to_lowercase().contains(&f) {
        return true;
    }
    let Some(site) = &m.site else { return false };
    if site.to_lowercase().contains(&f) {
        return true;
    }
    let (fh, sh) = (host_of(&f), host_of(site));
    !fh.is_empty()
        && !sh.is_empty()
        && (fh == sh || fh.ends_with(&format!(".{sh}")) || sh.ends_with(&format!(".{fh}")))
}

// ------------------------------------------------------------------ public API

impl Vault {
    /// Open (or prepare) the vault in `<profile_dir>/vault/`. Nothing is created on disk until first use.
    pub fn open(profile_dir: &Path) -> MiniResult<Vault> {
        let dir = std::path::absolute(profile_dir.join("vault"))
            .unwrap_or_else(|_| profile_dir.join("vault"));
        let mut reg = lock(registry());
        reg.retain(|_, w| w.strong_count() > 0);
        if let Some(shared) = reg.get(&dir).and_then(Weak::upgrade) {
            return Ok(Vault { shared });
        }
        let path = dir.join(FILE_NAME);
        let file: Option<VaultFile> = match std::fs::read(&path) {
            Ok(bytes) => {
                let f: VaultFile = serde_json::from_slice(&bytes)
                    .map_err(|_| MiniError::internal("the vault file is damaged"))?;
                if f.version != 1 {
                    return Err(MiniError::internal(
                        "the vault file was made by a newer version of Mini",
                    ));
                }
                Some(f)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => {
                return Err(MiniError::internal(format!(
                    "could not read the vault: {e}"
                )))
            }
        };
        let mut inner = Inner {
            dir: dir.clone(),
            file,
            key: None,
            meta: vec![],
        };
        if matches!(&inner.file, Some(f) if f.kdf.is_none()) {
            // Passphrase-less: the key is in the Keychain / master.key, so the vault is open straight away.
            inner.key = load_master_key(&dir).ok();
            inner.rebuild_meta();
        }
        let shared = Arc::new(Shared {
            inner: Mutex::new(inner),
        });
        reg.insert(dir, Arc::downgrade(&shared));
        Ok(Vault { shared })
    }

    fn inner(&self) -> std::sync::MutexGuard<'_, Inner> {
        lock(&self.shared.inner)
    }

    pub fn status(&self) -> VaultStatus {
        let i = self.inner();
        VaultStatus {
            initialized: i.file.is_some(),
            locked: i.file.is_some() && i.key.is_none(),
            item_count: i.file.as_ref().map(|f| f.items.len()).unwrap_or(0),
        }
    }

    /// Whether a passphrase protects the master key.
    pub fn has_passphrase(&self) -> bool {
        self.inner()
            .file
            .as_ref()
            .map(|f| f.kdf.is_some())
            .unwrap_or(false)
    }

    /// Unlock. On a vault that does not exist yet this creates it (with the passphrase, if given).
    pub fn unlock(&self, passphrase: Option<&str>) -> MiniResult<()> {
        let mut i = self.inner();
        if i.file.is_none() {
            return match passphrase {
                Some(p) => init_with_passphrase(&mut i, p),
                None => i.ensure_initialized(),
            };
        }
        let kdf = i.file.as_ref().and_then(|f| f.kdf.clone());
        let key = match kdf {
            Some(kdf) => {
                let p = passphrase.ok_or_else(|| {
                    MiniError::invalid("a passphrase is required to unlock the vault")
                })?;
                let wk = i
                    .file
                    .as_ref()
                    .and_then(|f| f.wrapped_key.clone())
                    .ok_or_else(|| MiniError::internal("the vault file is damaged"))?;
                let dk = derive(p, &kdf)?;
                let raw = open_sealed(&dk[..], &wrap_aad(&kdf), &wk.nonce, &wk.ct)
                    .map_err(|_| wrong_passphrase())?;
                let arr: [u8; 32] = raw
                    .as_slice()
                    .try_into()
                    .map_err(|_| MiniError::internal("the vault file is damaged"))?;
                Zeroizing::new(arr)
            }
            None => load_master_key(&i.dir)?,
        };
        i.key = Some(key);
        i.rebuild_meta();
        Ok(())
    }

    /// Forget the key in memory. Passphrase vaults then need [`Vault::unlock`] again.
    pub fn lock(&self) {
        let mut i = self.inner();
        i.key = None;
        i.meta.clear();
    }

    /// Set, change or (with `None`) remove the passphrase. The vault must be unlocked; items are not re-encrypted.
    pub fn set_passphrase(&self, passphrase: Option<&str>) -> MiniResult<()> {
        let mut i = self.inner();
        if i.file.is_none() {
            return match passphrase {
                Some(p) => init_with_passphrase(&mut i, p),
                None => i.ensure_initialized(),
            };
        }
        let key = Zeroizing::new(**i.unlocked_key()?);
        let old = i.file.clone().expect("checked");
        match passphrase {
            Some(p) => {
                if p.is_empty() {
                    return Err(MiniError::invalid("the passphrase cannot be empty"));
                }
                let kdf = new_kdf();
                let dk = derive(p, &kdf)?;
                let wk = seal(&dk[..], &wrap_aad(&kdf), &key[..])?;
                let f = i.file.as_mut().expect("checked");
                f.kdf = Some(kdf);
                f.wrapped_key = Some(wk);
                if let Err(e) = i.save() {
                    i.file = Some(old);
                    return Err(e);
                }
                remove_master_key(&i.dir);
            }
            None => {
                store_master_key(&i.dir, &key)?;
                let f = i.file.as_mut().expect("checked");
                f.kdf = None;
                f.wrapped_key = None;
                if let Err(e) = i.save() {
                    i.file = Some(old);
                    return Err(e);
                }
            }
        }
        Ok(())
    }

    /// Metadata only. Empty while locked. `filter` matches name, site/provider, or a site's host (subdomains included).
    pub fn list(&self, filter: Option<&str>) -> Vec<VaultItemMeta> {
        let i = self.inner();
        match filter {
            Some(f) => i
                .meta
                .iter()
                .filter(|m| matches_filter(m, f))
                .cloned()
                .collect(),
            None => i.meta.clone(),
        }
    }

    pub fn create(&self, item: NewVaultItem) -> MiniResult<VaultItemMeta> {
        item.data.validate()?;
        let mut i = self.inner();
        if i.file.is_none() {
            i.ensure_initialized()?;
        }
        let key = Zeroizing::new(**i.unlocked_key()?);
        if i.file.as_ref().map(|f| f.items.len()).unwrap_or(0) >= MAX_ITEMS {
            return Err(MiniError::new(ErrorCode::Conflict, "the vault is full"));
        }
        let now = now_ms();
        let name = if item.name.trim().is_empty() {
            item.data.default_name()
        } else {
            item.name.trim().to_string()
        };
        if name.len() > 500 {
            return Err(MiniError::invalid("name is too long"));
        }
        let full = VaultItem {
            id: new_id("vit"),
            name,
            created_at: now,
            updated_at: now,
            data: item.data,
        };
        let enc = i.encrypt_item(&key, &full)?;
        let meta = full.meta();
        i.file.as_mut().expect("initialized").items.push(enc);
        if let Err(e) = i.save() {
            i.file.as_mut().expect("initialized").items.pop();
            return Err(e);
        }
        i.meta.push(meta.clone());
        i.meta.sort_by(|a, b| {
            a.name
                .to_lowercase()
                .cmp(&b.name.to_lowercase())
                .then(a.id.cmp(&b.id))
        });
        Ok(meta)
    }

    pub fn update(&self, id: &str, patch: VaultItemPatch) -> MiniResult<VaultItemMeta> {
        let mut i = self.inner();
        let (idx, item) = i.find(id)?;
        let key = Zeroizing::new(**i.unlocked_key()?);
        let mut fields = patch.fields;
        for banned in ["kind", "id", "createdAt", "updatedAt"] {
            if fields.contains_key(banned) {
                return Err(MiniError::invalid(format!("`{banned}` cannot be changed")));
            }
        }
        let mut data_json =
            serde_json::to_value(&item.data).map_err(|e| MiniError::internal(e.to_string()))?;
        if let Value::Object(m) = &mut data_json {
            for (k, v) in std::mem::take(&mut fields) {
                if v.is_null() {
                    m.remove(&k);
                } else {
                    m.insert(k, v);
                }
            }
        }
        let data: VaultData = serde_json::from_value(data_json)
            .map_err(|e| MiniError::invalid(format!("invalid change: {e}")))?;
        data.validate()?;
        let name = match patch.name {
            Some(n) if n.trim().is_empty() => {
                return Err(MiniError::invalid("name cannot be empty"))
            }
            Some(n) => n.trim().to_string(),
            None => item.name.clone(),
        };
        let updated = VaultItem {
            id: item.id.clone(),
            name,
            created_at: item.created_at,
            updated_at: now_ms().max(item.updated_at),
            data,
        };
        let enc = i.encrypt_item(&key, &updated)?;
        let prev = std::mem::replace(&mut i.file.as_mut().expect("initialized").items[idx], enc);
        if let Err(e) = i.save() {
            i.file.as_mut().expect("initialized").items[idx] = prev;
            return Err(e);
        }
        let meta = updated.meta();
        i.rebuild_meta();
        Ok(meta)
    }

    pub fn delete(&self, id: &str) -> MiniResult<()> {
        let mut i = self.inner();
        let (idx, _) = i.find(id)?;
        let removed = i.file.as_mut().expect("initialized").items.remove(idx);
        if let Err(e) = i.save() {
            i.file
                .as_mut()
                .expect("initialized")
                .items
                .insert(idx, removed);
            return Err(e);
        }
        i.meta.retain(|m| m.id != id);
        Ok(())
    }

    /// Everything about an item, secrets included. For the shell's explicit "reveal" only.
    pub fn reveal(&self, id: &str) -> MiniResult<VaultItem> {
        self.inner().find(id).map(|(_, it)| it)
    }

    /// One field of an item (`password`, `username`, `key`, `token`, `totpSecret`, `notes`, `text`, `site`, …).
    pub fn secret(&self, id: &str, field: &str) -> MiniResult<String> {
        let item = self.reveal(id)?;
        if field == "name" {
            return Ok(item.name.clone());
        }
        let v = serde_json::to_value(&item.data).map_err(|e| MiniError::internal(e.to_string()))?;
        match v.get(field).and_then(Value::as_str) {
            Some(s) => Ok(s.to_string()),
            None => Err(MiniError::not_found(format!(
                "this {} has no `{field}`",
                item.data.kind()
            ))),
        }
    }
}

fn init_with_passphrase(i: &mut Inner, passphrase: &str) -> MiniResult<()> {
    if passphrase.is_empty() {
        return Err(MiniError::invalid("the passphrase cannot be empty"));
    }
    let key = random_key();
    let kdf = new_kdf();
    let dk = derive(passphrase, &kdf)?;
    let wk = seal(&dk[..], &wrap_aad(&kdf), &key[..])?;
    i.file = Some(VaultFile {
        version: 1,
        cipher: "xchacha20poly1305".into(),
        kdf: Some(kdf),
        wrapped_key: Some(wk),
        items: vec![],
    });
    if let Err(e) = i.save() {
        i.file = None;
        return Err(e);
    }
    i.key = Some(key);
    i.meta.clear();
    Ok(())
}

#[allow(dead_code)]
fn _assert_send_sync() {
    fn is<T: Send + Sync>() {}
    is::<Vault>();
    let _ = json!({});
}
