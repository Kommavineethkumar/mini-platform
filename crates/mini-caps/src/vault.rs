//! The vault: logins, API keys, notes and portal tokens, encrypted at rest.
//!
//! Layout under `<profile>/vault/`:
//!
//! * `vault.json.enc` — JSON envelope `{version: 2, cipher, mode, kdf?, wrappedKey?, items:[{id, sealed}]}` written
//!   atomically (0600). Every item is its own `mini-seal` envelope (`mini-seal:1:<kid>:…`, XChaCha20-Poly1305,
//!   random 24-byte nonce) bound to the store `vault` and the item id, so names, sites and usernames are
//!   encrypted too and an item cannot be moved to another id. Only the item count and ids are visible on disk.
//! * Keys (data-protection DP2, docs/design/data-protection.md § 4):
//!   * `mode: "keyring"` (default) — the items are sealed with the `vault` data key of the profile's mini-seal
//!     keyring (`<profile>/keys/keyring.json`). The host registers a [`VaultKeySource`]; the vault is locked
//!     exactly when the keyring is locked (lost key, user lock, auto-lock) and opens again when it does.
//!     Nothing key-like is stored by the vault itself.
//!   * `mode: "passphrase"` — an extra lock the person chose: the items are sealed with a random vault key that
//!     exists only wrapped inside `vault.json.enc` by an Argon2id-derived key. The vault is locked until
//!     [`Vault::unlock`] and the keyring does not open it.
//!   * Without a registered source (tools and tests that use `mini-caps` alone) the key is a `master.key` file
//!     (0600) next to the vault: the same behaviour as the old vault, labelled weak, never used by the host.
//! * Version 1 files (master key in the macOS Keychain item `mini.vault` or in `master.key`, or wrapped by a
//!   passphrase) are migrated on first use: items are re-sealed under the new key, the file is replaced
//!   atomically, and only then the old key (Keychain item and `master.key`, overwritten first) is removed.
//!
//! Handles returned by [`Vault::open`] for the same directory share one state, so the lock state seen by the host's
//! REST layer and by the `vault` capability is always the same. Drop every handle to re-read the files.
use crate::util::lock;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use mini_contract::*;
use mini_seal::{Aad, DataKey, KeyId, Sealer, XChaChaSealer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use zeroize::{Zeroize, Zeroizing};

mod bin;
mod order;
pub use order::Organise;
pub(crate) use order::tag_of;
pub use bin::{DeletedMeta, EarlierMeta, EarlierPassword, KEEP_DAYS, MAX_EARLIER};

const FILE_NAME: &str = "vault.json.enc";
const KEY_FILE: &str = "master.key";
/// The vault with the items of a backup in it, until what else that backup holds is written ([`Vault::import_items`]).
const NEXT_NAME: &str = "vault.json.enc.next";
/// The Keychain item older versions kept the master key in (read and deleted by the migration only).
const KEYCHAIN_SERVICE: &str = "mini.vault";
const MAX_FIELD: usize = 16 * 1024;
const MAX_TEXT: usize = 256 * 1024;
const MAX_ITEMS: usize = 10_000;
const ARGON_M_KIB: u32 = 19 * 1024;
const ARGON_T: u32 = 2;
const ARGON_P: u32 = 1;

/// The key domain of the vault inside the profile keyring.
pub const KEYRING_STORE: &str = "vault";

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
    /// A login's password is at least this old: when it was put there, or for one saved by an older Mini, the last change of anything
    /// on the item before Mini wrote this down.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_changed_at: Option<i64>,
    /// The passwords a login had before, the oldest first (vault/bin.rs).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub earlier: Vec<EarlierPassword>,
    /// Set while the item is in Recently deleted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    /// How the person keeps order among their items (vault/order.rs). No change of the item itself: `updated_at` stays.
    #[serde(default, skip_serializing_if = "is_false")]
    pub favourite: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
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
    /// [`VaultItem::password_changed_at`]. Absent while only `updated_at` is known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_changed_at: Option<i64>,
    /// How many earlier passwords are kept with it.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub earlier_passwords: usize,
    /// A login has notes. Their words are a secret like its password.
    #[serde(default, skip_serializing_if = "is_false")]
    pub has_notes: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub favourite: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

impl VaultItem {
    pub(crate) fn meta(&self) -> VaultItemMeta {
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
            password_changed_at: self.password_changed_at,
            earlier_passwords: self.earlier.len(),
            has_notes: matches!(&self.data, VaultData::Login { notes: Some(n), .. } if !n.trim().is_empty()),
            favourite: self.favourite,
            tags: self.tags.clone(),
        }
    }
}

// ------------------------------------------------------------------ key sources

/// Why a key source cannot give a sealer now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultKeyError {
    /// The data keys are not held (locked keyring).
    Locked,
    /// There is no key and none may be made (for example a missing key file next to existing items).
    Unavailable(String),
}

/// Where the vault's item key comes from when it is in `keyring` mode. The host implements this over its
/// unlocked keyring; the default is a key file (see the module documentation).
pub trait VaultKeySource: Send + Sync {
    /// A sealer that seals with the active vault key and opens with any key still held.
    fn sealer(&self) -> Result<Arc<dyn Sealer>, VaultKeyError>;
    /// Like [`sealer`](Self::sealer), but may start a new key: the vault is empty or is leaving its own passphrase,
    /// so no sealed item depends on a key that might have been lost.
    fn new_sealer(&self) -> Result<Arc<dyn Sealer>, VaultKeyError> {
        self.sealer()
    }
    /// The key is a file next to the vault (`master.key`): a version 1 `master.key` is then the key itself.
    fn is_file(&self) -> bool {
        false
    }
    /// The vault moved to its own passphrase: forget anything stored for it (the file source removes `master.key`).
    fn release(&self) {}
    /// How many of the person's things the vault had when [`holds`](Self::holds) was last told. The vault's own file cannot
    /// say that it is gone, so this is kept somewhere else.
    fn held(&self) -> usize {
        0
    }
    /// The vault has `things` of the person's now (what Mini keeps there for itself is not counted). Told when it changes.
    fn holds(&self, _things: usize) {}
}

/// The file is gone although it had something in it (`detail.reason` of the error).
pub const MISSING: &str = "vault_missing";
/// The file is there and is not a vault (`detail.reason` of the error).
pub const DAMAGED: &str = "vault_damaged";

fn missing() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "the file with your saved passwords and keys is missing").with_detail(serde_json::json!({ "reason": MISSING }))
}

/// An item Mini made to sign in to its own workspace on this computer (`PERSONAL_EMAIL` in mini-host's portal.rs), or the token
/// that keeps it signed in to a server. The same rule as `isMinis` in apps/vault/src/minis.ts.
pub(crate) fn minis_own(kind: &str, username: Option<&str>) -> bool {
    kind == "portal_token" || (kind == "login" && username == Some("owner@personal.mini"))
}

fn sources() -> &'static Mutex<HashMap<PathBuf, Arc<dyn VaultKeySource>>> {
    static R: OnceLock<Mutex<HashMap<PathBuf, Arc<dyn VaultKeySource>>>> = OnceLock::new();
    R.get_or_init(Default::default)
}

fn vault_dir(profile_dir: &Path) -> PathBuf {
    let d = profile_dir.join("vault");
    std::path::absolute(&d).unwrap_or(d)
}

/// Register where the vault of this profile gets its key (call before the first [`Vault::open`] use).
pub fn set_key_source(profile_dir: &Path, source: Arc<dyn VaultKeySource>) {
    lock(sources()).insert(vault_dir(profile_dir), source);
}

fn source_for(dir: &Path) -> Arc<dyn VaultKeySource> {
    if let Some(s) = lock(sources()).get(dir) {
        return s.clone();
    }
    Arc::new(FileKeySource { dir: dir.to_path_buf() })
}

/// `master.key` next to the vault: for tools and tests without a keyring. Never created over existing items.
struct FileKeySource {
    dir: PathBuf,
}

impl FileKeySource {
    fn load(&self, may_create: bool) -> Result<Arc<dyn Sealer>, VaultKeyError> {
        let key = match read_key_file(&self.dir) {
            Some(k) => k,
            None if !may_create => {
                return Err(VaultKeyError::Unavailable("the vault's master key is missing (master.key was removed), so the vault cannot be opened".into()))
            }
            None => {
                let k = random_key();
                std::fs::create_dir_all(&self.dir).map_err(|e| VaultKeyError::Unavailable(format!("could not create the vault folder: {e}")))?;
                write_private(&self.dir.join(KEY_FILE), hex::encode(&k[..]).as_bytes()).map_err(|e| VaultKeyError::Unavailable(e.message))?;
                k
            }
        };
        Ok(single_sealer(&key))
    }
}

impl VaultKeySource for FileKeySource {
    fn sealer(&self) -> Result<Arc<dyn Sealer>, VaultKeyError> {
        self.load(false)
    }
    fn new_sealer(&self) -> Result<Arc<dyn Sealer>, VaultKeyError> {
        self.load(true)
    }
    fn is_file(&self) -> bool {
        true
    }
    fn release(&self) {
        wipe_file(&self.dir.join(KEY_FILE));
    }
}

fn single_sealer(key: &Key) -> Arc<dyn Sealer> {
    Arc::new(XChaChaSealer::single(KeyId(1), &DataKey::from_bytes(**key)).expect("a 32-byte key"))
}

fn read_key_file(dir: &Path) -> Option<Key> {
    let hexed = Zeroizing::new(std::fs::read_to_string(dir.join(KEY_FILE)).ok()?.trim().to_string());
    let bytes = Zeroizing::new(hex::decode(hexed.as_bytes()).ok()?);
    let arr: [u8; 32] = bytes.as_slice().try_into().ok()?;
    Some(Zeroizing::new(arr))
}

/// Overwrite with zeros, then remove. Best effort (SSDs may keep the old blocks: disk encryption covers that).
fn wipe_file(path: &Path) {
    if let Ok(meta) = std::fs::metadata(path) {
        if let Ok(mut f) = std::fs::OpenOptions::new().write(true).open(path) {
            let _ = f.write_all(&vec![0u8; meta.len() as usize]);
            let _ = f.sync_all();
        }
    }
    let _ = std::fs::remove_file(path);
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
    /// Version 2: a `mini-seal` envelope.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sealed: Option<String>,
    /// Version 1 (read only, for the migration): nonce and ciphertext under the old master key.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    nonce: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    ct: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct VaultFile {
    version: u32,
    cipher: String,
    /// `keyring` or `passphrase` (version 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    mode: Option<String>,
    kdf: Option<KdfParams>,
    #[serde(rename = "wrappedKey")]
    wrapped_key: Option<Sealed>,
    items: Vec<EncItem>,
    /// Recently deleted (vault/bin.rs). A Mini from before it leaves these out when it writes the file.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    deleted: Vec<EncItem>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Keyring,
    Passphrase,
    /// Version 1, master key in the Keychain or `master.key`.
    LegacyKey,
    /// Version 1, master key wrapped by a passphrase.
    LegacyPassphrase,
}

fn mode_of(f: &VaultFile) -> Mode {
    match (f.version, f.mode.as_deref(), f.kdf.is_some()) {
        (2, Some("passphrase"), _) => Mode::Passphrase,
        (2, _, _) => Mode::Keyring,
        (_, _, true) => Mode::LegacyPassphrase,
        _ => Mode::LegacyKey,
    }
}

fn new_file(mode: &str) -> VaultFile {
    VaultFile { version: 2, cipher: "xchacha20poly1305".into(), mode: Some(mode.into()), kdf: None, wrapped_key: None, items: vec![], deleted: vec![] }
}

type Key = Zeroizing<[u8; 32]>;

struct Inner {
    dir: PathBuf,
    file: Option<VaultFile>,
    /// Passphrase mode: the sealer made from the unwrapped vault key, held while unlocked.
    pass: Option<Arc<dyn Sealer>>,
    /// `lock()` was called in keyring mode; `unlock(None)` clears it.
    manual_lock: bool,
    meta: Vec<VaultItemMeta>,
    meta_ready: bool,
    /// A version 1 vault that could not be migrated (key missing): why.
    stuck: Option<String>,
    cleaned: bool,
    /// What [`VaultKeySource::holds`] was told last.
    told: Option<usize>,
    /// When the first deleted item goes for good.
    purge_at: Option<i64>,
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

/// The passphrase wrap of the vault key and the version 1 item format.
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

/// Version 1 item context (migration only).
fn legacy_item_aad(id: &str) -> Vec<u8> {
    [b"mini.vault.item.v1:".as_slice(), id.as_bytes()].concat()
}

/// Version 2 item context: store `vault`, the item id.
fn item_aad(id: &str) -> Aad {
    Aad::new(KEYRING_STORE, "vault_items", "item").key(id)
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

#[cfg(test)]
thread_local! {
    /// A test that measures the derivation asks for the real one on its thread, whatever speeds the others up.
    pub(crate) static FULL_KDF: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn new_kdf() -> KdfParams {
    let mut salt = [0u8; 16];
    rand::fill(&mut salt[..]);
    #[cfg(debug_assertions)]
    let fast = std::env::var_os("MINI_PORTAL_TEST_FAST_KDF").is_some();
    #[cfg(test)]
    let fast = fast && !FULL_KDF.with(std::cell::Cell::get);
    #[cfg(debug_assertions)]
    let (m, t, p) = if fast {
        (64, 1, 1)
    } else {
        (ARGON_M_KIB, ARGON_T, ARGON_P)
    };
    #[cfg(not(debug_assertions))]
    let (m, t, p) = (ARGON_M_KIB, ARGON_T, ARGON_P);
    KdfParams {
        alg: "argon2id".into(),
        salt: b64(&salt),
        m,
        t,
        p,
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

fn locked() -> MiniError {
    MiniError::forbidden("the vault is locked")
}

// ------------------------------------------------------------------ version 1 master key (migration only)

fn keychain_enabled() -> bool {
    cfg!(target_os = "macos")
        && std::env::var("MINI_VAULT_KEYCHAIN")
            .map(|v| v != "0")
            .unwrap_or(true)
}

/// One Keychain account per vault directory (how version 1 named it).
fn keychain_account(dir: &Path) -> String {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(dir.to_string_lossy().as_bytes());
    format!("master-{}", hex::encode(&h[..4]))
}

#[cfg(target_os = "macos")]
mod keychain {
    use std::process::Command;
    const SECURITY: &str = "/usr/bin/security";
    /// Read the old item (it only prints it to our pipe; nothing is ever put on a command line).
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

fn mark_of(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(bytes))
}

/// Give a finished file the vault's name. Needs no room on the disk.
fn take_place(next: &Path, path: &Path) -> MiniResult<()> {
    std::fs::rename(next, path).map_err(|e| {
        let _ = std::fs::remove_file(next);
        MiniError::internal(format!("could not write the vault: {e}"))
    })?;
    if let Some(dir) = path.parent().and_then(|dir| std::fs::File::open(dir).ok()) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Finish or drop an [`Vault::import_items`] that a stop cut off. `mark` is the one kept with what was written elsewhere:
/// with it the items follow, without it nothing was written and they go. Call before the vault of this profile is opened.
pub fn finish_import(profile_dir: &Path, mark: Option<&str>) -> MiniResult<bool> {
    let dir = vault_dir(profile_dir);
    let next = dir.join(NEXT_NAME);
    let bytes = match std::fs::read(&next) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(MiniError::internal(format!("could not read the vault: {e}"))),
    };
    if mark != Some(mark_of(&bytes).as_str()) {
        let _ = std::fs::remove_file(&next);
        return Ok(false);
    }
    take_place(&next, &dir.join(FILE_NAME))?;
    Ok(true)
}

fn load_legacy_key(dir: &Path) -> MiniResult<Key> {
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
        MiniError::internal(format!("the vault's master key is missing (it was removed from the {} or master.key), so the vault cannot be opened", mini_seal::error::STORE))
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

/// Remove every trace of a version 1 master key: the file (overwritten first) and the Keychain item.
fn remove_legacy_key(dir: &Path) {
    wipe_file(&dir.join(KEY_FILE));
    if keychain_enabled() {
        keychain::delete(KEYCHAIN_SERVICE, &keychain_account(dir));
    }
}

/// Like [`remove_legacy_key`] for the routine leftover check on a vault that already migrated: the file is wiped
/// at once (a cheap no-op when absent), but the Keychain delete — a `/usr/bin/security` process, 15–50 ms even when
/// there is no item — runs on a background thread, at most once per vault folder per process.
fn remove_legacy_leftovers(dir: &Path) {
    wipe_file(&dir.join(KEY_FILE));
    if !keychain_enabled() {
        return;
    }
    static DONE: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    let account = keychain_account(dir);
    let first = lock(DONE.get_or_init(Default::default)).insert(account.clone());
    if !first {
        return;
    }
    let job = move || keychain::delete(KEYCHAIN_SERVICE, &account);
    // The item is never recreated (version 2 does not use it), so a late delete cannot race a writer.
    if let Err(e) = std::thread::Builder::new().name("vault-legacy-cleanup".into()).spawn(job) {
        tracing::warn!("could not start the vault cleanup thread: {e}");
    }
}

// ------------------------------------------------------------------ Inner operations

impl Inner {
    fn path(&self) -> PathBuf {
        self.dir.join(FILE_NAME)
    }

    fn make_dir(&self) -> MiniResult<()> {
        std::fs::create_dir_all(&self.dir)
            .map_err(|e| MiniError::internal(format!("could not create the vault folder: {e}")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.dir, std::fs::Permissions::from_mode(0o700));
        }
        Ok(())
    }

    fn save(&self) -> MiniResult<()> {
        let file = self
            .file
            .as_ref()
            .ok_or_else(|| MiniError::internal("vault not initialized"))?;
        self.make_dir()?;
        let data =
            serde_json::to_vec(file).map_err(|e| MiniError::internal(e.to_string()))?;
        write_private(&self.path(), &data)
    }

    fn open_item(&self, s: &Arc<dyn Sealer>, e: &EncItem) -> MiniResult<VaultItem> {
        let sealed = e.sealed.as_deref().ok_or_else(|| MiniError::internal("a vault item is damaged"))?;
        let pt = s.open_text(sealed, &item_aad(&e.id)).map_err(|_| {
            MiniError::internal("a vault item could not be decrypted (wrong key or damaged file)")
        })?;
        let mut item: VaultItem = serde_json::from_str(&pt)
            .map_err(|_| MiniError::internal("a vault item is damaged"))?;
        item.id = e.id.clone();
        Ok(item)
    }

    fn seal_item(&self, s: &Arc<dyn Sealer>, item: &VaultItem) -> MiniResult<EncItem> {
        let pt = Zeroizing::new(serde_json::to_string(item).map_err(|e| MiniError::internal(e.to_string()))?);
        let sealed = s
            .seal_text(&pt, &item_aad(&item.id))
            .map_err(|_| MiniError::internal("could not encrypt vault data"))?;
        Ok(EncItem { id: item.id.clone(), sealed: Some(sealed), nonce: String::new(), ct: String::new() })
    }

    /// Every item opened with `from` and sealed again with `to` (the active key of `to`): the vault's own, and the deleted ones.
    /// A deleted one that does not open is left out: it could never be brought back, and nobody can see it to take it away.
    fn reseal_items(&self, from: &Arc<dyn Sealer>, to: &Arc<dyn Sealer>) -> MiniResult<(Vec<EncItem>, Vec<EncItem>)> {
        let file = self.file.as_ref().ok_or_else(|| MiniError::internal("vault not initialized"))?;
        let items = file.items.iter().map(|e| self.seal_item(to, &self.open_item(from, e)?)).collect::<MiniResult<_>>()?;
        let deleted = file.deleted.iter().filter_map(|e| self.open_item(from, e).ok()).map(|item| self.seal_item(to, &item)).collect::<MiniResult<_>>()?;
        Ok((items, deleted))
    }

    fn rebuild_meta(&mut self, s: &Arc<dyn Sealer>) {
        let mut meta = Vec::new();
        if let Some(file) = &self.file {
            for e in &file.items {
                match self.open_item(s, e) {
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
        self.meta_ready = true;
        self.plan_purge(s);
        self.tell();
    }

    /// Say how many of the person's things are here, when that changed. Only with the list read: a locked vault does not know.
    fn tell(&mut self) {
        // One that does not open counts too: it is something the person saved.
        let minis = self.meta.iter().filter(|m| minis_own(&m.kind, m.username.as_deref())).count();
        let things = self.file.as_ref().map_or(0, |f| f.items.len()).saturating_sub(minis);
        if self.meta_ready && self.told != Some(things) {
            source_for(&self.dir).holds(things);
            self.told = Some(things);
        }
    }

    /// The sealer that is usable right now, if any (no migration here).
    fn current(&self) -> Option<Arc<dyn Sealer>> {
        let f = self.file.as_ref()?;
        match mode_of(f) {
            Mode::Passphrase => self.pass.clone(),
            Mode::Keyring | Mode::LegacyKey => {
                if self.manual_lock {
                    None
                } else {
                    source_for(&self.dir).sealer().ok()
                }
            }
            Mode::LegacyPassphrase => None,
        }
    }

    /// Bring the cached state in line with the key source. Runs before every operation, so a locked keyring
    /// locks the vault at once and an unlocked one opens it, and a version 1 vault is migrated.
    fn sync(&mut self) {
        let Some(cur) = self.current() else {
            self.meta.clear();
            self.meta_ready = false;
            return;
        };
        if self.file.as_ref().is_some_and(|f| mode_of(f) == Mode::LegacyKey) {
            match self.migrate_legacy_key(&cur) {
                Ok(()) => self.stuck = None,
                Err(e) => {
                    self.stuck = Some(e.message);
                    self.meta.clear();
                    self.meta_ready = false;
                    return;
                }
            }
        }
        if !self.meta_ready {
            self.rebuild_meta(&cur);
        }
        self.purge_due(&cur);
        if !self.cleaned && self.file.as_ref().is_some_and(|f| mode_of(f) == Mode::Keyring) && !source_for(&self.dir).is_file() {
            // A `master.key` or Keychain item next to a vault that no longer uses it is a leftover of an interrupted migration.
            // Almost always there is nothing to remove, so the Keychain half runs off the caller's path.
            remove_legacy_leftovers(&self.dir);
            self.cleaned = true;
        }
    }

    /// Whether items can be read and written now.
    fn usable(&mut self) -> bool {
        self.sync();
        self.file.as_ref().is_some_and(|f| matches!(mode_of(f), Mode::Keyring | Mode::Passphrase)) && self.current().is_some()
    }

    fn sealer(&mut self) -> MiniResult<Arc<dyn Sealer>> {
        self.sync();
        match self.file.as_ref().map(mode_of) {
            Some(Mode::Keyring | Mode::Passphrase) => self.current().ok_or_else(locked),
            Some(Mode::LegacyKey) => Err(match &self.stuck {
                Some(m) => MiniError::internal(m.clone()),
                None => locked(),
            }),
            _ => Err(locked()),
        }
    }

    /// Version 1 key-mode vault: re-seal every item under the key source, replace the file, then drop the old key.
    fn migrate_legacy_key(&mut self, to: &Arc<dyn Sealer>) -> MiniResult<()> {
        let old = load_legacy_key(&self.dir)?;
        let file = self.file.clone().ok_or_else(|| MiniError::internal("vault not initialized"))?;
        let mut items = Vec::with_capacity(file.items.len());
        let mut dropped = 0usize;
        for e in &file.items {
            let item = open_sealed(&old[..], &legacy_item_aad(&e.id), &e.nonce, &e.ct)
                .ok()
                .and_then(|pt| serde_json::from_slice::<VaultItem>(&pt).ok());
            match item {
                Some(mut item) => {
                    item.id = e.id.clone();
                    items.push(self.seal_item(to, &item)?);
                }
                None => dropped += 1,
            }
        }
        if items.is_empty() && dropped > 0 {
            // Not one opens: the key does not fit. Going on would write an empty vault over them and remove the key.
            return Err(MiniError::internal("the vault's master key does not open anything in it, so the vault was left as it is"));
        }
        let mut nf = file;
        nf.version = 2;
        nf.mode = Some("keyring".into());
        nf.kdf = None;
        nf.wrapped_key = None;
        nf.items = items;
        let prev = self.file.replace(nf);
        if let Err(e) = self.save() {
            self.file = prev;
            return Err(e);
        }
        if dropped > 0 {
            tracing::warn!(dropped, "vault migration left out items that were already damaged");
        }
        // The new file is on disk: only now remove the old key. A file-key source keeps `master.key`: it is the key.
        if !source_for(&self.dir).is_file() {
            remove_legacy_key(&self.dir);
        }
        self.cleaned = true;
        self.meta_ready = false;
        Ok(())
    }

    /// First use without a passphrase: an empty vault in keyring mode, sealed by the key source.
    fn ensure_initialized(&mut self) -> MiniResult<()> {
        if self.file.is_some() {
            return Ok(());
        }
        // Sealing happens only if the key source works: a locked keyring cannot start a vault.
        source_for(&self.dir).new_sealer().map_err(key_error)?;
        self.file = Some(new_file("keyring"));
        self.manual_lock = false;
        self.save().inspect_err(|_| {
            self.file = None;
        })?;
        self.meta_ready = false;
        Ok(())
    }

    fn find(&mut self, id: &str) -> MiniResult<(usize, VaultItem)> {
        let s = self.sealer()?;
        let file = self
            .file
            .as_ref()
            .ok_or_else(|| MiniError::not_found("no such vault item"))?;
        let idx = file
            .items
            .iter()
            .position(|e| e.id == id)
            .ok_or_else(|| MiniError::not_found("no such vault item"))?;
        Ok((idx, self.open_item(&s, &file.items[idx])?))
    }
}

fn key_error(e: VaultKeyError) -> MiniError {
    match e {
        VaultKeyError::Locked => locked(),
        VaultKeyError::Unavailable(m) => MiniError::internal(m),
    }
}

pub(crate) fn host_of(s: &str) -> String {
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


/// `detail.reason` of an error from here.
pub fn reason(e: &MiniError) -> Option<&str> {
    e.detail.as_ref()?["reason"].as_str()
}

// ------------------------------------------------------------------ public API

impl Vault {
    /// Open (or prepare) the vault in `<profile_dir>/vault/`. Nothing is created on disk until first use. A vault that had
    /// something in it and whose file is gone does not open as an empty one: the error's reason is [`MISSING`].
    pub fn open(profile_dir: &Path) -> MiniResult<Vault> {
        Self::open_in(profile_dir, false)
    }

    /// Open an empty vault where there is none, or none that can be opened, because the person asked for it or a backup is
    /// about to fill it. A file that cannot be read is kept beside it, under a name with `damaged` in it.
    pub fn open_empty(profile_dir: &Path) -> MiniResult<Vault> {
        match Self::open(profile_dir) {
            Err(e) if reason(&e) == Some(DAMAGED) => {
                let path = vault_dir(profile_dir).join(FILE_NAME);
                std::fs::rename(&path, path.with_file_name(format!("{FILE_NAME}.damaged-{}", now_ms())))
                    .map_err(|e| MiniError::internal(format!("could not keep the damaged vault: {e}")))?;
            }
            Err(e) if reason(&e) == Some(MISSING) => {}
            other => return other,
        }
        Self::open_in(profile_dir, true)
    }

    /// After "Erase sealed data" the profile has a new key, and nothing the old one sealed opens again. Those items leave the
    /// vault: they would keep a backup from being made, and a backup from bringing the same items back. The file as it was
    /// stays beside it, under a name with `damaged` in it. Returns how many went. A vault with its own passphrase keeps all.
    pub fn leave_out_unreadable(profile_dir: &Path) -> MiniResult<usize> {
        let vault = match Self::open(profile_dir) {
            Err(e) if matches!(reason(&e), Some(MISSING | DAMAGED)) => return Ok(0),
            other => other?,
        };
        let mut i = vault.inner();
        if !i.file.as_ref().is_some_and(|f| mode_of(f) == Mode::Keyring) {
            return Ok(0);
        }
        let s = i.sealer()?;
        let mut file = i.file.clone().expect("checked");
        let all = file.items.len() + file.deleted.len();
        file.items.retain(|e| i.open_item(&s, e).is_ok());
        file.deleted.retain(|e| i.open_item(&s, e).is_ok());
        let gone = all - file.items.len() - file.deleted.len();
        if gone > 0 {
            let path = i.path();
            std::fs::copy(&path, path.with_file_name(format!("{FILE_NAME}.damaged-{}", now_ms())))
                .map_err(|e| MiniError::internal(format!("could not keep the earlier vault: {e}")))?;
            let before = i.file.replace(file);
            if let Err(e) = i.save() {
                i.file = before;
                return Err(e);
            }
            i.meta_ready = false;
            i.sync();
        }
        Ok(gone)
    }

    /// [`Self::open_empty`] for good: the person knows that what was here is gone, so nothing says it again.
    pub fn start_empty(profile_dir: &Path) -> MiniResult<Vault> {
        let vault = Self::open_empty(profile_dir)?;
        if !vault.status().initialized {
            source_for(&vault_dir(profile_dir)).holds(0);
        }
        Ok(vault)
    }

    fn open_in(profile_dir: &Path, empty: bool) -> MiniResult<Vault> {
        let dir = vault_dir(profile_dir);
        let mut reg = lock(registry());
        reg.retain(|_, w| w.strong_count() > 0);
        if let Some(shared) = reg.get(&dir).and_then(Weak::upgrade) {
            return Ok(Vault { shared });
        }
        let path = dir.join(FILE_NAME);
        let file: Option<VaultFile> = match std::fs::read(&path) {
            Ok(bytes) => {
                let f: VaultFile = serde_json::from_slice(&bytes)
                    .map_err(|_| MiniError::internal("the vault file is damaged").with_detail(serde_json::json!({ "reason": DAMAGED })))?;
                if f.version != 1 && f.version != 2 {
                    return Err(MiniError::internal(
                        "the vault file was made by a newer version of Mini",
                    ));
                }
                Some(f)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if !empty && source_for(&dir).held() > 0 {
                    return Err(missing());
                }
                None
            }
            Err(e) => {
                return Err(MiniError::internal(format!(
                    "could not read the vault: {e}"
                )))
            }
        };
        let mut inner = Inner {
            dir: dir.clone(),
            file,
            pass: None,
            manual_lock: false,
            meta: vec![],
            meta_ready: false,
            stuck: None,
            cleaned: false,
            told: None,
            purge_at: None,
        };
        inner.sync();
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
        let mut i = self.inner();
        let usable = i.usable();
        VaultStatus {
            initialized: i.file.is_some(),
            locked: i.file.is_some() && !usable,
            item_count: i.file.as_ref().map(|f| f.items.len()).unwrap_or(0),
        }
    }

    /// Whether the vault has its own passphrase (instead of following the profile keyring).
    pub fn has_passphrase(&self) -> bool {
        self.inner()
            .file
            .as_ref()
            .map(|f| matches!(mode_of(f), Mode::Passphrase | Mode::LegacyPassphrase))
            .unwrap_or(false)
    }

    /// Unlock. On a vault that does not exist yet this creates it (with the passphrase, if given). A vault
    /// that follows the profile keyring needs no passphrase: it is open whenever the keyring is.
    pub fn unlock(&self, passphrase: Option<&str>) -> MiniResult<()> {
        self.unlock_tries(passphrase, 3)
    }

    /// [`Vault::unlock`], starting over (at most `tries` more times) when the vault file changes during key derivation.
    fn unlock_tries(&self, passphrase: Option<&str>, tries: u8) -> MiniResult<()> {
        let mut i = self.inner();
        if i.file.is_none() {
            return match passphrase {
                Some(p) => init_with_passphrase(&mut i, p),
                None => i.ensure_initialized(),
            };
        }
        let mode = i.file.as_ref().map(mode_of).expect("checked");
        match mode {
            Mode::Keyring | Mode::LegacyKey => {
                i.manual_lock = false;
                if i.usable() {
                    return Ok(());
                }
                Err(match i.stuck.clone() {
                    Some(m) => MiniError::internal(m),
                    None => MiniError::forbidden("the vault is locked because Mini's data keys are locked: unlock Mini first"),
                })
            }
            Mode::Passphrase | Mode::LegacyPassphrase => {
                let p = passphrase.ok_or_else(|| {
                    MiniError::invalid("a passphrase is required to unlock the vault")
                })?;
                let (kdf, wk) = {
                    let f = i.file.as_ref().expect("checked");
                    (
                        f.kdf.clone().ok_or_else(|| MiniError::internal("the vault file is damaged"))?,
                        f.wrapped_key.clone().ok_or_else(|| MiniError::internal("the vault file is damaged"))?,
                    )
                };
                // Argon2 takes a while: derive without holding the vault, so status/list/lock calls are not stuck behind it.
                drop(i);
                let dk = derive(p, &kdf)?;
                let raw = open_sealed(&dk[..], &wrap_aad(&kdf), &wk.nonce, &wk.ct)
                    .map_err(|_| wrong_passphrase())?;
                let arr: [u8; 32] = raw
                    .as_slice()
                    .try_into()
                    .map_err(|_| MiniError::internal("the vault file is damaged"))?;
                let key = Zeroizing::new(arr);
                let mut i = self.inner();
                // A passphrase change re-wraps the key (fresh nonce), so the same wrapped key means the same vault key.
                let unchanged = i.file.as_ref().is_some_and(|f| {
                    mode_of(f) == mode && f.wrapped_key.as_ref().is_some_and(|w| w.nonce == wk.nonce && w.ct == wk.ct)
                });
                if !unchanged {
                    drop(i);
                    return match tries {
                        0 => Err(MiniError::new(ErrorCode::Conflict, "the vault changed while it was being unlocked: try again")),
                        _ => self.unlock_tries(passphrase, tries - 1),
                    };
                }
                let s = single_sealer(&key);
                if mode == Mode::LegacyPassphrase {
                    // Version 1 items were sealed directly under this key: re-seal them in the new format.
                    let file = i.file.clone().expect("checked");
                    let mut items = Vec::with_capacity(file.items.len());
                    for e in &file.items {
                        let item = open_sealed(&key[..], &legacy_item_aad(&e.id), &e.nonce, &e.ct)
                            .ok()
                            .and_then(|pt| serde_json::from_slice::<VaultItem>(&pt).ok());
                        if let Some(mut item) = item {
                            item.id = e.id.clone();
                            items.push(i.seal_item(&s, &item)?);
                        }
                    }
                    let mut nf = file;
                    nf.version = 2;
                    nf.mode = Some("passphrase".into());
                    nf.items = items;
                    let prev = i.file.replace(nf);
                    if let Err(e) = i.save() {
                        i.file = prev;
                        return Err(e);
                    }
                }
                i.pass = Some(s);
                i.meta_ready = false;
                i.sync();
                Ok(())
            }
        }
    }

    /// Forget the key in memory. A passphrase vault then needs [`Vault::unlock`] with the passphrase; one that
    /// follows the keyring needs `unlock(None)`.
    pub fn lock(&self) {
        let mut i = self.inner();
        i.pass = None;
        i.manual_lock = true;
        i.meta.clear();
        i.meta_ready = false;
    }

    /// Set, change or (with `None`) remove the vault's own passphrase. The vault must be unlocked. Setting one
    /// re-seals the items under a new random key that only the passphrase can open; removing it re-seals them
    /// under the profile keyring's vault key.
    pub fn set_passphrase(&self, passphrase: Option<&str>) -> MiniResult<()> {
        let mut i = self.inner();
        if i.file.is_none() {
            return match passphrase {
                Some(p) => init_with_passphrase(&mut i, p),
                None => i.ensure_initialized(),
            };
        }
        let cur = i.sealer()?;
        let mode = i.file.as_ref().map(mode_of).expect("checked");
        let old = i.file.clone().expect("checked");
        match passphrase {
            Some(p) => {
                if p.is_empty() {
                    return Err(MiniError::invalid("the passphrase cannot be empty"));
                }
                let kdf = new_kdf();
                let dk = derive(p, &kdf)?;
                // Always a fresh random vault key, wrapped by the passphrase; the items are re-sealed under it.
                let k = random_key();
                let new_sealer = single_sealer(&k);
                let wrapped = seal(&dk[..], &wrap_aad(&kdf), &k[..])?;
                let (items, deleted) = i.reseal_items(&cur, &new_sealer)?;
                let f = i.file.as_mut().expect("checked");
                f.mode = Some("passphrase".into());
                f.kdf = Some(kdf);
                f.wrapped_key = Some(wrapped);
                f.items = items;
                f.deleted = deleted;
                if let Err(e) = i.save() {
                    i.file = Some(old);
                    return Err(e);
                }
                i.pass = Some(new_sealer);
                i.meta_ready = false;
                source_for(&i.dir).release();
            }
            None => {
                if mode != Mode::Passphrase {
                    return Ok(());
                }
                let to = source_for(&i.dir).new_sealer().map_err(key_error)?;
                let (items, deleted) = i.reseal_items(&cur, &to)?;
                let f = i.file.as_mut().expect("checked");
                f.mode = Some("keyring".into());
                f.kdf = None;
                f.wrapped_key = None;
                f.items = items;
                f.deleted = deleted;
                if let Err(e) = i.save() {
                    i.file = Some(old);
                    return Err(e);
                }
                i.pass = None;
                i.manual_lock = false;
                i.meta_ready = false;
            }
        }
        i.sync();
        Ok(())
    }

    /// Re-seal every item with the active key (after the profile keyring rotated the vault key). Returns how many.
    pub fn reseal_all(&self) -> MiniResult<usize> {
        let mut i = self.inner();
        if i.file.is_none() {
            return Ok(0);
        }
        // Maintenance by the host, not a read by the person: an explicit `lock()` does not stop it.
        let s = match i.file.as_ref().map(mode_of) {
            Some(Mode::Keyring) => source_for(&i.dir).sealer().map_err(key_error)?,
            _ => i.sealer()?,
        };
        let (items, deleted) = i.reseal_items(&s, &s)?;
        let n = items.len();
        let old = i.file.clone().expect("checked");
        let f = i.file.as_mut().expect("checked");
        f.items = items;
        f.deleted = deleted;
        if let Err(e) = i.save() {
            i.file = Some(old);
            return Err(e);
        }
        Ok(n)
    }

    /// Metadata only. Empty while locked. `filter` matches name, site/provider, or a site's host (subdomains included).
    pub fn list(&self, filter: Option<&str>) -> Vec<VaultItemMeta> {
        let mut i = self.inner();
        i.sync();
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

    /// The logins kept for a site and sign-in name, the one changed last first: the ones `saveLogin` treats as the same
    /// login. `site` may be an address or a host; an empty name matches logins saved without one. Empty while locked.
    pub fn logins_for(&self, site: &str, username: &str) -> Vec<VaultItemMeta> {
        let host = host_of(site);
        if host.is_empty() {
            return vec![];
        }
        let mut same: Vec<_> = self
            .list(None)
            .into_iter()
            .filter(|m| m.kind == "login" && m.site.as_deref().map(host_of).as_deref() == Some(host.as_str()) && m.username.as_deref().unwrap_or("") == username)
            .collect();
        same.sort_by_key(|m| std::cmp::Reverse(m.updated_at));
        same
    }

    pub fn create(&self, item: NewVaultItem) -> MiniResult<VaultItemMeta> {
        item.data.validate()?;
        let mut i = self.inner();
        if i.file.is_none() {
            i.ensure_initialized()?;
        }
        let s = i.sealer()?;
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
            password_changed_at: matches!(item.data, VaultData::Login { .. }).then_some(now),
            earlier: vec![],
            deleted_at: None,
            favourite: false,
            tags: vec![],
            data: item.data,
        };
        let enc = i.seal_item(&s, &full)?;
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
        i.tell();
        Ok(meta)
    }

    pub fn update(&self, id: &str, patch: VaultItemPatch) -> MiniResult<VaultItemMeta> {
        self.update_if(id, patch, |_| Ok(()))
    }

    /// [`Vault::update`] when `may` has nothing against the item as it is now.
    pub(crate) fn update_if(&self, id: &str, patch: VaultItemPatch, may: impl FnOnce(&VaultItem) -> MiniResult<()>) -> MiniResult<VaultItemMeta> {
        let mut i = self.inner();
        let (idx, mut item) = i.find(id)?;
        may(&item)?;
        let s = i.sealer()?;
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
        let mut updated = VaultItem {
            id: item.id.clone(),
            name,
            created_at: item.created_at,
            updated_at: now_ms().max(item.updated_at),
            password_changed_at: item.password_changed_at,
            earlier: std::mem::take(&mut item.earlier),
            deleted_at: None,
            favourite: item.favourite,
            tags: std::mem::take(&mut item.tags),
            data,
        };
        bin::keep_earlier(&mut updated, &item);
        let enc = i.seal_item(&s, &updated)?;
        let prev = std::mem::replace(&mut i.file.as_mut().expect("initialized").items[idx], enc);
        if let Err(e) = i.save() {
            i.file.as_mut().expect("initialized").items[idx] = prev;
            return Err(e);
        }
        let meta = updated.meta();
        i.meta_ready = false;
        i.sync();
        Ok(meta)
    }

    /// Take an item away for good. For what Mini keeps for itself; a person's delete is [`Vault::trash`].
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
        i.tell();
        Ok(())
    }

    /// Everything about an item, secrets included. For the shell's explicit "reveal" only.
    pub fn reveal(&self, id: &str) -> MiniResult<VaultItem> {
        self.inner().find(id).map(|(_, it)| it)
    }

    /// Every item with its secrets, for an encrypted backup (the host seals the result at once). Needs an unlocked vault.
    pub fn export_all(&self) -> MiniResult<Vec<VaultItem>> {
        let mut i = self.inner();
        if i.file.is_none() {
            return Ok(vec![]);
        }
        let s = i.sealer()?;
        let file = i.file.as_ref().expect("checked");
        file.items.iter().map(|e| i.open_item(&s, e)).collect()
    }

    /// Add an item from a backup, keeping its id and times. An id that is already here is left alone (`false`).
    pub fn import_item(&self, item: VaultItem) -> MiniResult<bool> {
        item.data.validate()?;
        self.import_items(vec![item], &mut |_| Ok(())).map(|added| added == 1)
    }

    /// Add items from a backup, keeping their ids and times, all of them together with what `write` writes elsewhere (the
    /// rest of the backup, in the database): both, or neither. The new vault file is on disk before `write` runs, so a full
    /// disk stops everything, and only takes the vault's place after it. `write` gets a mark to keep with what it writes: if
    /// Mini stops between the two, [`finish_import`] knows by it that the vault still has to follow.
    ///
    /// An id that is already here, an item that is damaged, and one too many are left out; returns how many were added. One that
    /// is here and does not open is nothing to keep: the one from the backup takes its place.
    pub fn import_items(&self, items: Vec<VaultItem>, write: &mut dyn FnMut(&str) -> MiniResult<()>) -> MiniResult<usize> {
        let mut i = self.inner();
        // A vault that is not there yet is made with its items or not at all: an empty one would pass for all there was.
        let (s, mut file) = match i.file.clone() {
            Some(file) => (i.sealer()?, file),
            None => (source_for(&i.dir).new_sealer().map_err(key_error)?, new_file("keyring")),
        };
        let mut added = 0;
        for item in items {
            if item.data.validate().is_err() {
                continue;
            }
            match file.items.iter().position(|e| e.id == item.id) {
                Some(at) if i.open_item(&s, &file.items[at]).is_err() => drop(file.items.remove(at)),
                None if file.items.len() < MAX_ITEMS => {}
                _ => continue,
            }
            added += 1;
            let mut item = item;
            item.deleted_at = None;
            bin::trim(&mut item.earlier);
            order::tidy(&mut item.tags);
            // It is back: the one in Recently deleted would be the same thing twice.
            file.deleted.retain(|e| e.id != item.id);
            file.items.push(i.seal_item(&s, &item)?);
        }
        if added == 0 {
            write("")?;
            return Ok(0);
        }
        let bytes = serde_json::to_vec(&file).map_err(|e| MiniError::internal(e.to_string()))?;
        let next = i.dir.join(NEXT_NAME);
        i.make_dir()?;
        write_private(&next, &bytes)?;
        if let Err(e) = write(&mark_of(&bytes)) {
            let _ = std::fs::remove_file(&next);
            return Err(e);
        }
        take_place(&next, &i.path())?;
        if i.file.replace(file).is_none() {
            i.manual_lock = false;
        }
        i.meta_ready = false;
        i.sync();
        Ok(added)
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
    let mut f = new_file("passphrase");
    f.kdf = Some(kdf);
    f.wrapped_key = Some(wk);
    i.file = Some(f);
    if let Err(e) = i.save() {
        i.file = None;
        return Err(e);
    }
    i.pass = Some(single_sealer(&key));
    i.manual_lock = false;
    i.meta.clear();
    i.meta_ready = false;
    i.sync();
    Ok(())
}

#[allow(dead_code)]
fn _assert_send_sync() {
    fn is<T: Send + Sync>() {}
    is::<Vault>();
    let _ = json!({});
    let _ = Map::<String, Value>::new();
}
