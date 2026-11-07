//! The key hierarchy and `keyring.json`.
//!
//! ```text
//! OS keystore ── KEK_os (32 random bytes)  ┐
//! recovery key ── KEK_rec = H(key)         ├─ each wraps ──▶ ROOT (32 random bytes, never stored in clear)
//! passphrase ── KEK_pw = Argon2id(phrase)  ┘                    │ wraps (XChaCha20-Poly1305,
//!                                                               ▼  AAD "mini.key.v1:<store>:<kid>")
//!                                          DEK per store and key id ──▶ seals the records (`Sealer`)
//! ```
//!
//! **One refinement of the design document (§ 4).** The document wraps each data key directly under each slot.
//! Here the slots wrap a single *root key* and the root key wraps the data keys. The reason is rotation: a
//! new data key (or a new store) must be recorded so that *every* slot can open it, but the recovery key and
//! the passphrase are not available when the OS slot is in use. With the root key in between, a data key
//! rotation touches one wrapped blob and never needs the recovery key; any one slot still opens everything,
//! like a LUKS keyslot. Slot membership is bound into each slot's associated data so tampering with the
//! recorded parameters (Argon2 settings, the keychain account) fails to unwrap.
//!
//! # Rules this module enforces
//!
//! * **Never a new key over existing sealed data.** `Keyring::create` fails if `keyring.json` exists
//!   (`KeyringExists`) and, when the caller says the stores already hold sealed values, fails with
//!   `KeyringMissing` rather than inventing a key that cannot open them. A keychain entry is never
//!   overwritten (`OsKeyExists`); rotation writes a *new* entry and removes the old one afterwards.
//! * **No silent weak mode.** With no usable OS keystore `create` returns `NeedsPassphrase` unless a passphrase
//!   is supplied. The key-file store is separate and opt-in.
//! * **Writes are atomic** (temp file, fsync, rename; 0600; directory 0700) and every mutation is applied to
//!   a copy first, so a failed write leaves memory and disk unchanged.
//! * **The recovery slot always exists.** It can be regenerated, not removed.
//!
//! Single-process by design: the host owns `keyring.json`. There is no file lock.

use crate::envelope::KeyId;
use crate::error::{Result, SealError};
use crate::kdf::{check_new_passphrase, derive, Argon2Params};
use crate::osstore::{Availability, OsKeyStore, OsStoreError, ProtectionLevel};
use crate::recovery::RecoveryKey;
use crate::sealer::{DataKey, XChaChaSealer};
use crate::util::{b64, hex, now_ms, random, unb64, write_private};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

pub const KEYRING_FILE: &str = "keyring.json";
const FORMAT: u32 = 1;

// ------------------------------------------------------------------ file format

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SlotKind {
    /// The KEK lives in the OS keystore.
    Os,
    /// The KEK is derived from the 256-bit recovery key.
    Recovery,
    /// The KEK is derived from a passphrase with Argon2id.
    Passphrase,
}

impl SlotKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Os => "os",
            Self::Recovery => "recovery",
            Self::Passphrase => "passphrase",
        }
    }
}

impl std::fmt::Display for SlotKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Os => "keychain",
            Self::Recovery => "recovery",
            Self::Passphrase => "passphrase",
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Doc {
    format: u32,
    /// 32 hex characters; names this keyring in the OS keystore and in slot associated data.
    id: String,
    created_at: u64,
    stores: BTreeMap<String, StoreDoc>,
    slots: BTreeMap<SlotKind, SlotDoc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoreDoc {
    active: u32,
    /// kid -> base64(nonce ‖ data key ‖ tag), wrapped under the root key.
    keys: BTreeMap<u32, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SlotDoc {
    created_at: u64,
    /// base64(nonce ‖ root key ‖ tag), wrapped under this slot's KEK.
    wrapped: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kdf: Option<KdfDoc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    os: Option<OsRef>,
    /// Recovery slot: short public id of the key, to match a printed sheet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fingerprint: Option<String>,
    /// Recovery slot: whether the person confirmed saving the key (gate for the migration, design § 9).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    acknowledged: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct KdfDoc {
    alg: String,
    m_kib: u32,
    t: u32,
    p: u32,
    /// base64, 16 bytes.
    salt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct OsRef {
    backend: String,
    account: String,
    generation: u32,
    level: ProtectionLevel,
}

// ------------------------------------------------------------------ crypto helpers

fn cipher(key: &[u8; 32]) -> Result<XChaCha20Poly1305> {
    XChaCha20Poly1305::new_from_slice(key).map_err(|_| SealError::Crypto("bad key length"))
}

fn wrap(kek: &[u8; 32], aad: &[u8], secret: &[u8]) -> Result<String> {
    let nonce = random::<24>()?;
    let ct = cipher(kek)?
        .encrypt(&XNonce::from(*nonce), Payload { msg: secret, aad })
        .map_err(|_| SealError::Crypto("could not wrap a key"))?;
    let mut blob = Vec::with_capacity(24 + ct.len());
    blob.extend_from_slice(&*nonce);
    blob.extend_from_slice(&ct);
    Ok(b64(&blob))
}

fn unwrap(kek: &[u8; 32], aad: &[u8], blob: &str) -> Option<Zeroizing<Vec<u8>>> {
    let raw = unb64(blob)?;
    if raw.len() < 24 + 16 {
        return None;
    }
    let nonce: [u8; 24] = raw[..24].try_into().ok()?;
    cipher(kek)
        .ok()?
        .decrypt(
            &XNonce::from(nonce),
            Payload {
                msg: &raw[24..],
                aad,
            },
        )
        .ok()
        .map(Zeroizing::new)
}

fn dek_aad(store: &str, kid: u32) -> Vec<u8> {
    format!("mini.key.v1:{store}:{kid}").into_bytes()
}

/// Binds the slot's recorded parameters, so editing them in the file makes unwrapping fail.
fn slot_aad(doc_id: &str, kind: SlotKind, slot: &SlotDoc) -> Vec<u8> {
    let mut s = format!("mini.slot.v1:{doc_id}:{}", kind.as_str());
    if let Some(k) = &slot.kdf {
        s.push_str(&format!(
            ":{}:{}:{}:{}:{}",
            k.alg, k.m_kib, k.t, k.p, k.salt
        ));
    }
    if let Some(o) = &slot.os {
        s.push_str(&format!(":{}:{}", o.backend, o.account));
    }
    s.into_bytes()
}

fn valid_store_name(n: &str) -> bool {
    (1..=32).contains(&n.len())
        && n.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'_')
        })
}

fn os_account(id: &str, generation: u32) -> String {
    format!("kek-{}-g{}", &id[..16], generation)
}

fn root_from_blob(kek: &[u8; 32], doc: &Doc, kind: SlotKind) -> Option<Zeroizing<[u8; 32]>> {
    let slot = doc.slots.get(&kind)?;
    let plain = unwrap(kek, &slot_aad(&doc.id, kind, slot), &slot.wrapped)?;
    let arr: [u8; 32] = plain.as_slice().try_into().ok()?;
    Some(Zeroizing::new(arr))
}

fn kdf_doc(params: &Argon2Params) -> Result<(KdfDoc, [u8; 16])> {
    let salt = random::<16>()?;
    Ok((
        KdfDoc {
            alg: "argon2id".into(),
            m_kib: params.m_kib,
            t: params.t,
            p: params.p,
            salt: b64(&*salt),
        },
        *salt,
    ))
}

fn derive_from_doc(passphrase: &str, k: &KdfDoc) -> Result<Zeroizing<[u8; 32]>> {
    if k.alg != "argon2id" {
        return Err(SealError::BadKdf);
    }
    let params = Argon2Params::from_file(k.m_kib, k.t, k.p)?;
    let salt = unb64(&k.salt)
        .filter(|s| s.len() >= 8)
        .ok_or(SealError::KeyringDamaged("bad passphrase salt"))?;
    derive(passphrase, &salt, &params)
}

// ------------------------------------------------------------------ public status

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StoreStatus {
    pub name: String,
    pub active_kid: u32,
    /// Every key id still held (more than one while a rotation is being finished).
    pub kids: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SlotStatus {
    pub kind: SlotKind,
    pub created_at: u64,
    /// OS slot: backend name and level it was created with.
    pub backend: Option<String>,
    pub level: Option<ProtectionLevel>,
    /// Recovery slot: public key id for matching the printed sheet, and whether the person confirmed saving it.
    pub fingerprint: Option<String>,
    pub acknowledged: Option<bool>,
}

/// What Settings and the Locked screen need, with no secrets in it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct KeyringStatus {
    pub id: String,
    pub created_at: u64,
    pub stores: Vec<StoreStatus>,
    pub slots: Vec<SlotStatus>,
    /// How well the daily-use key is guarded (design § 10, "Protection level").
    pub protection: ProtectionLevel,
    /// The migration of plaintext must wait until this is true.
    pub recovery_acknowledged: bool,
}

fn status_of(doc: &Doc) -> KeyringStatus {
    let slots: Vec<SlotStatus> = doc
        .slots
        .iter()
        .map(|(kind, s)| SlotStatus {
            kind: *kind,
            created_at: s.created_at,
            backend: s.os.as_ref().map(|o| o.backend.clone()),
            level: s.os.as_ref().map(|o| o.level),
            fingerprint: s.fingerprint.clone(),
            acknowledged: s.acknowledged,
        })
        .collect();
    let protection = match doc.slots.get(&SlotKind::Os).and_then(|s| s.os.as_ref()) {
        Some(o) => o.level,
        None if doc.slots.contains_key(&SlotKind::Passphrase) => ProtectionLevel::Passphrase,
        None => ProtectionLevel::Weak,
    };
    KeyringStatus {
        id: doc.id.clone(),
        created_at: doc.created_at,
        stores: doc
            .stores
            .iter()
            .map(|(n, s)| StoreStatus {
                name: n.clone(),
                active_kid: s.active,
                kids: s.keys.keys().copied().collect(),
            })
            .collect(),
        slots,
        protection,
        recovery_acknowledged: doc
            .slots
            .get(&SlotKind::Recovery)
            .and_then(|s| s.acknowledged)
            .unwrap_or(false),
    }
}

// ------------------------------------------------------------------ create / open / unlock

/// Inputs to `Keyring::create`.
pub struct CreateOptions<'a> {
    /// Names of the stores that get a data key (`kv`, `activity`, `requests`).
    pub stores: &'a [&'a str],
    /// Optional passphrase slot. Required when the OS keystore is unavailable.
    pub passphrase: Option<&'a str>,
    /// The caller's statement that the stores already contain sealed values. With no keyring on disk that is
    /// a lost key, and creating a new one would orphan the data.
    pub sealed_data_present: bool,
    /// Argon2id settings for the passphrase slot.
    pub kdf: Argon2Params,
}

impl<'a> CreateOptions<'a> {
    pub fn new(stores: &'a [&'a str]) -> Self {
        Self {
            stores,
            passphrase: None,
            sealed_data_present: false,
            kdf: Argon2Params::recommended(),
        }
    }
}

/// A new keyring, unlocked, and the recovery key to show the person once.
pub struct Created {
    pub unlocked: Unlocked,
    pub recovery_key: RecoveryKey,
}

/// What the onboarding step does on this computer. Ask before creating, to decide whether to show a
/// "choose a passphrase" field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CreationPlan {
    /// The OS keystore works; a passphrase is optional.
    UseOsKeystore,
    /// No usable OS keystore (reason for the person); a passphrase is required.
    NeedPassphrase(String),
}

pub fn plan_creation(os: &dyn OsKeyStore) -> CreationPlan {
    match os.availability() {
        Availability::Available => CreationPlan::UseOsKeystore,
        Availability::Unavailable(r) => CreationPlan::NeedPassphrase(r),
    }
}

/// A keyring on disk, locked.
#[derive(Debug, Clone)]
pub struct Keyring {
    path: PathBuf,
    doc: Doc,
}

impl Keyring {
    pub fn file_path(dir: &Path) -> PathBuf {
        dir.join(KEYRING_FILE)
    }

    pub fn exists(dir: &Path) -> bool {
        Self::file_path(dir).exists()
    }

    /// Read and validate `keyring.json` in `dir`. A missing file is `KeyringMissing` (the caller knows whether
    /// that is a first run, by checking `exists` and whether sealed data is present).
    pub fn open(dir: &Path) -> Result<Self> {
        let path = Self::file_path(dir);
        let bytes = match std::fs::read(&path) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(SealError::KeyringMissing)
            }
            Err(e) => return Err(e.into()),
        };
        let doc: Doc = serde_json::from_slice(&bytes)
            .map_err(|_| SealError::KeyringDamaged("not valid JSON"))?;
        if doc.format > FORMAT {
            return Err(SealError::KeyringTooNew { found: doc.format });
        }
        if doc.format != FORMAT {
            return Err(SealError::KeyringDamaged("unknown format"));
        }
        if doc.id.len() != 32 || !doc.id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(SealError::KeyringDamaged("bad id"));
        }
        if doc.slots.is_empty() || !doc.slots.contains_key(&SlotKind::Recovery) {
            return Err(SealError::KeyringDamaged("no recovery slot"));
        }
        for (name, s) in &doc.stores {
            if !valid_store_name(name) || !s.keys.contains_key(&s.active) {
                return Err(SealError::KeyringDamaged("bad store entry"));
            }
        }
        Ok(Self { path, doc })
    }

    /// Create `keyring.json` with a random root key, one data key per store, a recovery slot, an OS slot when
    /// the keystore works, and a passphrase slot when a passphrase is given. See the module rules.
    ///
    /// Returns the recovery key; the host shows it (D13) and calls `Unlocked::mark_recovery_acknowledged`
    /// when the person confirms.
    pub fn create(dir: &Path, opts: &CreateOptions<'_>, os: &dyn OsKeyStore) -> Result<Created> {
        let path = Self::file_path(dir);
        if path.exists() {
            return Err(SealError::KeyringExists);
        }
        if opts.sealed_data_present {
            return Err(SealError::KeyringMissing);
        }
        if opts.stores.is_empty() || !opts.stores.iter().all(|s| valid_store_name(s)) {
            return Err(SealError::BadStoreName);
        }
        let mut seen = std::collections::BTreeSet::new();
        for s in opts.stores {
            if !seen.insert(*s) {
                return Err(SealError::StoreExists((*s).to_string()));
            }
        }
        if let Some(p) = opts.passphrase {
            check_new_passphrase(p)?;
        }
        let use_os = match os.availability() {
            Availability::Available => true,
            Availability::Unavailable(why) => {
                if opts.passphrase.is_none() {
                    return Err(SealError::NeedsPassphrase(why));
                }
                false
            }
        };

        let id = hex(&*random::<16>()?);
        let now = now_ms();
        let root = random::<32>()?;
        let mut doc = Doc {
            format: FORMAT,
            id: id.clone(),
            created_at: now,
            stores: BTreeMap::new(),
            slots: BTreeMap::new(),
        };
        let mut deks = BTreeMap::new();
        for s in opts.stores {
            let dek = DataKey::generate()?;
            let wrapped = wrap(&root, &dek_aad(s, 1), dek.expose())?;
            doc.stores.insert(
                (*s).to_string(),
                StoreDoc {
                    active: 1,
                    keys: BTreeMap::from([(1, wrapped)]),
                },
            );
            deks.insert(((*s).to_string(), 1u32), dek);
        }

        // recovery slot
        let recovery_key = RecoveryKey::generate()?;
        let mut slot = SlotDoc {
            created_at: now,
            wrapped: String::new(),
            kdf: None,
            os: None,
            fingerprint: Some(recovery_key.fingerprint()),
            acknowledged: Some(false),
        };
        slot.wrapped = wrap(
            &recovery_key.kek(),
            &slot_aad(&id, SlotKind::Recovery, &slot),
            &*root,
        )?;
        doc.slots.insert(SlotKind::Recovery, slot);

        // passphrase slot
        if let Some(p) = opts.passphrase {
            doc.slots.insert(
                SlotKind::Passphrase,
                passphrase_slot(&id, &root, p, &opts.kdf, now)?,
            );
        }

        // OS slot last: it is the only step with an effect outside the profile, so roll it back on failure.
        let mut created_account = None;
        if use_os {
            let kek = random::<32>()?;
            let account = os_account(&id, 1);
            os.create(&account, &*kek).map_err(SealError::from)?;
            created_account = Some(account.clone());
            let mut slot = SlotDoc {
                created_at: now,
                wrapped: String::new(),
                kdf: None,
                os: Some(OsRef {
                    backend: os.backend().into(),
                    account,
                    generation: 1,
                    level: os.level(),
                }),
                fingerprint: None,
                acknowledged: None,
            };
            match wrap(&kek, &slot_aad(&id, SlotKind::Os, &slot), &*root) {
                Ok(w) => slot.wrapped = w,
                Err(e) => {
                    let _ = os.delete(created_account.as_deref().unwrap_or_default());
                    return Err(e);
                }
            }
            doc.slots.insert(SlotKind::Os, slot);
        }

        let bytes = serde_json::to_vec_pretty(&doc)
            .map_err(|_| SealError::Crypto("could not encode the key file"))?;
        if let Err(e) = write_private(&path, &bytes, false) {
            if let Some(a) = created_account {
                let _ = os.delete(&a);
            }
            return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
                SealError::KeyringExists
            } else {
                e.into()
            });
        }
        Ok(Created {
            unlocked: Unlocked {
                path,
                doc,
                root,
                deks,
            },
            recovery_key,
        })
    }

    pub fn status(&self) -> KeyringStatus {
        status_of(&self.doc)
    }

    pub fn has_slot(&self, kind: SlotKind) -> bool {
        self.doc.slots.contains_key(&kind)
    }

    /// Unlock with the OS keystore. Errors that map to the Locked screen carry `lock_reason()`.
    pub fn unlock_with_os(&self, os: &dyn OsKeyStore) -> Result<Unlocked> {
        let slot = self
            .doc
            .slots
            .get(&SlotKind::Os)
            .ok_or(SealError::NoSuchSlot(SlotKind::Os))?;
        let r = slot.os.as_ref().ok_or(SealError::KeyringDamaged(
            "os slot without keystore reference",
        ))?;
        if r.backend != os.backend() {
            // Made with another keystore (profile copied from another machine or OS): that KEK is not here.
            return Err(SealError::OsKeyMissing);
        }
        let secret = os.read(&r.account).map_err(|e| match e {
            OsStoreError::NotFound => SealError::OsKeyMissing,
            other => other.into(),
        })?;
        let kek: [u8; 32] = secret
            .as_slice()
            .try_into()
            .map_err(|_| SealError::OsKeyMismatch)?;
        let kek = Zeroizing::new(kek);
        let root = root_from_blob(&kek, &self.doc, SlotKind::Os).ok_or(SealError::OsKeyMismatch)?;
        self.finish(root)
    }

    pub fn unlock_with_recovery_key(&self, key: &RecoveryKey) -> Result<Unlocked> {
        if !self.doc.slots.contains_key(&SlotKind::Recovery) {
            return Err(SealError::NoSuchSlot(SlotKind::Recovery));
        }
        let root = root_from_blob(&key.kek(), &self.doc, SlotKind::Recovery)
            .ok_or(SealError::WrongRecoveryKey)?;
        self.finish(root)
    }

    /// Argon2id makes this take a few hundred milliseconds and 64 MiB: call from `spawn_blocking`.
    pub fn unlock_with_passphrase(&self, passphrase: &str) -> Result<Unlocked> {
        let slot = self
            .doc
            .slots
            .get(&SlotKind::Passphrase)
            .ok_or(SealError::NoSuchSlot(SlotKind::Passphrase))?;
        let k = slot.kdf.as_ref().ok_or(SealError::KeyringDamaged(
            "passphrase slot without parameters",
        ))?;
        let kek = derive_from_doc(passphrase, k)?;
        let root = root_from_blob(&kek, &self.doc, SlotKind::Passphrase)
            .ok_or(SealError::WrongPassphrase)?;
        self.finish(root)
    }

    fn finish(&self, root: Zeroizing<[u8; 32]>) -> Result<Unlocked> {
        let mut deks = BTreeMap::new();
        for (name, s) in &self.doc.stores {
            for (kid, blob) in &s.keys {
                let plain = unwrap(&root, &dek_aad(name, *kid), blob)
                    .ok_or(SealError::KeyringDamaged("a data key does not open"))?;
                let dek = DataKey::from_slice(&plain)
                    .ok_or(SealError::KeyringDamaged("a data key has the wrong length"))?;
                deks.insert((name.clone(), *kid), dek);
            }
        }
        Ok(Unlocked {
            path: self.path.clone(),
            doc: self.doc.clone(),
            root,
            deks,
        })
    }
}

fn passphrase_slot(
    id: &str,
    root: &[u8; 32],
    pass: &str,
    params: &Argon2Params,
    now: u64,
) -> Result<SlotDoc> {
    let (kdf, _salt) = kdf_doc(params)?;
    let mut slot = SlotDoc {
        created_at: now,
        wrapped: String::new(),
        kdf: Some(kdf),
        os: None,
        fingerprint: None,
        acknowledged: None,
    };
    let kek = derive_from_doc(
        pass,
        slot.kdf
            .as_ref()
            .unwrap_or_else(|| unreachable!("set above")),
    )?;
    slot.wrapped = wrap(&kek, &slot_aad(id, SlotKind::Passphrase, &slot), root)?;
    Ok(slot)
}

// ------------------------------------------------------------------ unlocked keyring

/// An unlocked keyring: holds the root key and every data key in memory (wiped on drop) and can change the
/// key hierarchy. Dropping it is "locking" (DP9).
pub struct Unlocked {
    path: PathBuf,
    doc: Doc,
    root: Zeroizing<[u8; 32]>,
    deks: BTreeMap<(String, u32), DataKey>,
}

impl std::fmt::Debug for Unlocked {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Unlocked(keyring {}, <keys redacted>)", self.doc.id)
    }
}

impl Unlocked {
    pub fn status(&self) -> KeyringStatus {
        status_of(&self.doc)
    }

    /// A sealer for one store: seals with the active key, opens with any key still held.
    pub fn sealer(&self, store: &str) -> Result<XChaChaSealer> {
        let sd = self
            .doc
            .stores
            .get(store)
            .ok_or_else(|| SealError::UnknownStore(store.to_string()))?;
        let keys: Vec<(KeyId, &DataKey)> = self
            .deks
            .iter()
            .filter(|((s, _), _)| s == store)
            .map(|((_, kid), k)| (KeyId(*kid), k))
            .collect();
        XChaChaSealer::new(KeyId(sd.active), &keys)
    }

    /// Write `new` to disk and, only if that worked, adopt it.
    fn commit(&mut self, new: Doc) -> Result<()> {
        let bytes = serde_json::to_vec_pretty(&new)
            .map_err(|_| SealError::Crypto("could not encode the key file"))?;
        write_private(&self.path, &bytes, true)?;
        self.doc = new;
        Ok(())
    }

    // ---- stores and data keys

    /// Give a new store its first data key.
    pub fn add_store(&mut self, name: &str) -> Result<()> {
        if !valid_store_name(name) {
            return Err(SealError::BadStoreName);
        }
        if self.doc.stores.contains_key(name) {
            return Err(SealError::StoreExists(name.to_string()));
        }
        let dek = DataKey::generate()?;
        let wrapped = wrap(&self.root, &dek_aad(name, 1), dek.expose())?;
        let mut doc = self.doc.clone();
        doc.stores.insert(
            name.to_string(),
            StoreDoc {
                active: 1,
                keys: BTreeMap::from([(1, wrapped)]),
            },
        );
        self.commit(doc)?;
        self.deks.insert((name.to_string(), 1), dek);
        Ok(())
    }

    /// Start a data-key rotation: create key `n + 1` and make it the one that seals new values. Old values
    /// stay readable (the old key is kept) until the caller has re-sealed them (`migrate::run`) and calls
    /// `retire_data_key`. Needs only whichever slot unlocked this keyring.
    pub fn rotate_data_key(&mut self, store: &str) -> Result<KeyId> {
        let sd = self
            .doc
            .stores
            .get(store)
            .ok_or_else(|| SealError::UnknownStore(store.to_string()))?;
        let next = sd.keys.keys().max().copied().unwrap_or(0) + 1;
        let dek = DataKey::generate()?;
        let wrapped = wrap(&self.root, &dek_aad(store, next), dek.expose())?;
        let mut doc = self.doc.clone();
        let entry = doc
            .stores
            .get_mut(store)
            .ok_or_else(|| SealError::UnknownStore(store.to_string()))?;
        entry.keys.insert(next, wrapped);
        entry.active = next;
        self.commit(doc)?;
        self.deks.insert((store.to_string(), next), dek);
        Ok(KeyId(next))
    }

    /// Forget an old data key once nothing is sealed with it. Refuses the active key and unknown keys.
    /// **The caller must have re-sealed everything first**; values still sealed with it become unreadable.
    pub fn retire_data_key(&mut self, store: &str, kid: KeyId) -> Result<()> {
        let sd = self
            .doc
            .stores
            .get(store)
            .ok_or_else(|| SealError::UnknownStore(store.to_string()))?;
        if sd.active == kid.0 || !sd.keys.contains_key(&kid.0) {
            return Err(SealError::KeyNotRetirable {
                store: store.to_string(),
                kid: kid.0,
            });
        }
        let mut doc = self.doc.clone();
        if let Some(e) = doc.stores.get_mut(store) {
            e.keys.remove(&kid.0);
        }
        self.commit(doc)?;
        self.deks.remove(&(store.to_string(), kid.0));
        Ok(())
    }

    // ---- slots

    /// Add or replace the passphrase slot with the recommended Argon2id settings. Slow (see `kdf`).
    pub fn set_passphrase(&mut self, passphrase: &str) -> Result<()> {
        self.set_passphrase_with(passphrase, &Argon2Params::recommended())
    }

    pub fn set_passphrase_with(&mut self, passphrase: &str, params: &Argon2Params) -> Result<()> {
        check_new_passphrase(passphrase)?;
        let slot = passphrase_slot(&self.doc.id, &self.root, passphrase, params, now_ms())?;
        let mut doc = self.doc.clone();
        doc.slots.insert(SlotKind::Passphrase, slot);
        self.commit(doc)
    }

    /// Remove the passphrase slot. Refused if it is the only way to unlock without the recovery key.
    pub fn remove_passphrase(&mut self) -> Result<()> {
        if !self.doc.slots.contains_key(&SlotKind::Passphrase) {
            return Err(SealError::NoSuchSlot(SlotKind::Passphrase));
        }
        if !self.doc.slots.contains_key(&SlotKind::Os) {
            return Err(SealError::LastDailySlot);
        }
        let mut doc = self.doc.clone();
        doc.slots.remove(&SlotKind::Passphrase);
        self.commit(doc)
    }

    /// Create the OS slot, or replace it with a fresh keychain entry (**this is the KEK rotation**, and also
    /// the repair after unlocking with the recovery key because the keychain entry was lost).
    ///
    /// Order, so a crash never strands the keyring: (1) write the new entry under a new account name;
    /// (2) write `keyring.json` pointing at it; (3) delete the old entry. Between 1 and 2 the old slot still
    /// works; after 2 the new one does; an orphaned entry is the worst case.
    pub fn enroll_os_slot(&mut self, os: &dyn OsKeyStore) -> Result<()> {
        if let Availability::Unavailable(why) = os.availability() {
            return Err(SealError::OsUnavailable(why));
        }
        let old = self.doc.slots.get(&SlotKind::Os).and_then(|s| s.os.clone());
        let generation = old.as_ref().map(|o| o.generation + 1).unwrap_or(1);
        let account = os_account(&self.doc.id, generation);
        let kek = random::<32>()?;
        match os.create(&account, &*kek) {
            Ok(()) => {}
            // A leftover from an earlier enrolment that crashed before `keyring.json` was written. The name
            // contains this keyring's random id and a generation `keyring.json` does not reference yet, so
            // the entry is ours and unused: replace it.
            Err(OsStoreError::AlreadyExists) => {
                os.delete(&account).map_err(SealError::from)?;
                os.create(&account, &*kek).map_err(SealError::from)?;
            }
            Err(e) => return Err(e.into()),
        }
        let mut slot = SlotDoc {
            created_at: now_ms(),
            wrapped: String::new(),
            kdf: None,
            os: Some(OsRef {
                backend: os.backend().into(),
                account: account.clone(),
                generation,
                level: os.level(),
            }),
            fingerprint: None,
            acknowledged: None,
        };
        let result = wrap(
            &kek,
            &slot_aad(&self.doc.id, SlotKind::Os, &slot),
            &*self.root,
        )
        .and_then(|w| {
            slot.wrapped = w;
            let mut doc = self.doc.clone();
            doc.slots.insert(SlotKind::Os, slot);
            self.commit(doc)
        });
        if let Err(e) = result {
            let _ = os.delete(&account);
            return Err(e);
        }
        if let Some(o) = old {
            if o.backend == os.backend() {
                let _ = os.delete(&o.account);
            }
        }
        Ok(())
    }

    /// Remove the OS slot (and its keychain entry when `os` is the store it was made with). Refused if there
    /// is no passphrase slot to fall back on.
    pub fn remove_os_slot(&mut self, os: Option<&dyn OsKeyStore>) -> Result<()> {
        let old = self
            .doc
            .slots
            .get(&SlotKind::Os)
            .ok_or(SealError::NoSuchSlot(SlotKind::Os))?
            .os
            .clone();
        if !self.doc.slots.contains_key(&SlotKind::Passphrase) {
            return Err(SealError::LastDailySlot);
        }
        let mut doc = self.doc.clone();
        doc.slots.remove(&SlotKind::Os);
        self.commit(doc)?;
        if let (Some(o), Some(os)) = (old, os) {
            if o.backend == os.backend() {
                let _ = os.delete(&o.account);
            }
        }
        Ok(())
    }

    /// Replace the recovery slot with a new key. The old sheet stops working immediately. The new slot is
    /// unacknowledged until `mark_recovery_acknowledged`.
    pub fn regenerate_recovery_key(&mut self) -> Result<RecoveryKey> {
        let key = RecoveryKey::generate()?;
        let mut slot = SlotDoc {
            created_at: now_ms(),
            wrapped: String::new(),
            kdf: None,
            os: None,
            fingerprint: Some(key.fingerprint()),
            acknowledged: Some(false),
        };
        slot.wrapped = wrap(
            &key.kek(),
            &slot_aad(&self.doc.id, SlotKind::Recovery, &slot),
            &*self.root,
        )?;
        let mut doc = self.doc.clone();
        doc.slots.insert(SlotKind::Recovery, slot);
        self.commit(doc)?;
        Ok(key)
    }

    /// The person confirmed they saved the recovery key. Gate for sealing existing plaintext (design § 9).
    pub fn mark_recovery_acknowledged(&mut self) -> Result<()> {
        let mut doc = self.doc.clone();
        doc.slots
            .get_mut(&SlotKind::Recovery)
            .ok_or(SealError::NoSuchSlot(SlotKind::Recovery))?
            .acknowledged = Some(true);
        self.commit(doc)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aad::Aad;
    use crate::osstore::MemoryKeyStore;
    use crate::sealer::Sealer;

    const FAST: Argon2Params = Argon2Params::insecure_for_tests();
    const PASS: &str = "correct horse battery";

    fn opts<'a>(stores: &'a [&'a str]) -> CreateOptions<'a> {
        CreateOptions {
            kdf: FAST,
            ..CreateOptions::new(stores)
        }
    }

    fn aad() -> Aad {
        Aad::new("kv", "kv", "value").key("ns").key("k")
    }

    fn make(dir: &Path, os: &MemoryKeyStore) -> Created {
        Keyring::create(dir, &opts(&["kv", "activity"]), os).unwrap()
    }

    #[test]
    fn create_then_unlock_by_every_slot() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let c = Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some(PASS),
                ..opts(&["kv", "activity"])
            },
            &os,
        )
        .unwrap();
        let sealed = c
            .unlocked
            .sealer("kv")
            .unwrap()
            .seal_text("hello", &aad())
            .unwrap();
        let rk = c.recovery_key;
        drop(c.unlocked);

        let kr = Keyring::open(d.path()).unwrap();
        for u in [
            kr.unlock_with_os(&os).unwrap(),
            kr.unlock_with_recovery_key(&rk).unwrap(),
            kr.unlock_with_passphrase(PASS).unwrap(),
        ] {
            assert_eq!(
                &**u.sealer("kv").unwrap().open_text(&sealed, &aad()).unwrap(),
                "hello"
            );
            assert!(u.sealer("nope").is_err());
        }
        // the recovery key survives a text round trip, like a person copying it
        let typed = RecoveryKey::parse(&rk.to_text()).unwrap();
        assert!(kr.unlock_with_recovery_key(&typed).is_ok());
        // stores have separate keys: kv ciphertext does not open in the activity sealer
        let u = kr.unlock_with_os(&os).unwrap();
        assert!(u
            .sealer("activity")
            .unwrap()
            .open_text(&sealed, &aad())
            .is_err());
    }

    #[test]
    fn wrong_credentials_are_refused_with_distinct_errors() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let c = Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some(PASS),
                ..opts(&["kv"])
            },
            &os,
        )
        .unwrap();
        let kr = Keyring::open(d.path()).unwrap();
        assert!(matches!(
            kr.unlock_with_passphrase("wrong horse battery"),
            Err(SealError::WrongPassphrase)
        ));
        assert!(matches!(
            kr.unlock_with_recovery_key(&RecoveryKey::generate().unwrap()),
            Err(SealError::WrongRecoveryKey)
        ));
        drop(c);
    }

    #[test]
    fn never_creates_a_key_over_existing_data() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        // 1. sealed data exists but there is no keyring: refuse, do not touch the keychain
        let e = Keyring::create(
            d.path(),
            &CreateOptions {
                sealed_data_present: true,
                ..opts(&["kv"])
            },
            &os,
        )
        .err()
        .unwrap();
        assert!(matches!(e, SealError::KeyringMissing), "{e}");
        assert!(os.is_empty());
        assert!(!Keyring::exists(d.path()));
        // 2. a keyring exists: refuse, leave it byte for byte alone
        make(d.path(), &os);
        let before = std::fs::read(Keyring::file_path(d.path())).unwrap();
        let n = os.len();
        assert!(matches!(
            Keyring::create(d.path(), &opts(&["kv"]), &os)
                .err()
                .unwrap(),
            SealError::KeyringExists
        ));
        assert_eq!(std::fs::read(Keyring::file_path(d.path())).unwrap(), before);
        assert_eq!(os.len(), n);
        // 3. the keychain entry is gone: unlock fails as "locked", and nothing recreates it by itself
        os.wipe();
        let kr = Keyring::open(d.path()).unwrap();
        let err = kr.unlock_with_os(&os).err().unwrap();
        assert!(matches!(err, SealError::OsKeyMissing));
        assert_eq!(err.lock_reason(), Some(crate::error::LockReason::OsKeyLost));
        assert!(os.is_empty(), "unlock must not write to the keychain");
        // 4. an existing keychain entry is never overwritten
        os.poke("kek-xxxxxxxxxxxxxxxx-g1", b"other app");
        assert_eq!(
            os.create("kek-xxxxxxxxxxxxxxxx-g1", b"mine").unwrap_err(),
            OsStoreError::AlreadyExists
        );
    }

    #[test]
    fn missing_or_damaged_keyring_is_an_error_not_a_reset() {
        let d = tempfile::tempdir().unwrap();
        assert!(matches!(
            Keyring::open(d.path()),
            Err(SealError::KeyringMissing)
        ));
        std::fs::write(Keyring::file_path(d.path()), b"{ not json").unwrap();
        let e = Keyring::open(d.path()).err().unwrap();
        assert!(matches!(e, SealError::KeyringDamaged(_)));
        assert_eq!(e.lock_reason(), Some(crate::error::LockReason::KeyringLost));
        // and create refuses to overwrite the damaged file
        assert!(matches!(
            Keyring::create(d.path(), &opts(&["kv"]), &MemoryKeyStore::new())
                .err()
                .unwrap(),
            SealError::KeyringExists
        ));
        assert_eq!(
            std::fs::read(Keyring::file_path(d.path())).unwrap(),
            b"{ not json"
        );
    }

    #[test]
    fn newer_format_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        make(d.path(), &os);
        let p = Keyring::file_path(d.path());
        let mut v: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        v["format"] = 2.into();
        std::fs::write(&p, serde_json::to_vec(&v).unwrap()).unwrap();
        assert!(matches!(
            Keyring::open(d.path()),
            Err(SealError::KeyringTooNew { found: 2 })
        ));
    }

    #[test]
    fn no_keychain_means_the_host_must_ask_for_a_passphrase() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        os.set_unavailable(Some("no Secret Service is running"));
        assert_eq!(
            plan_creation(&os),
            CreationPlan::NeedPassphrase("no Secret Service is running".into())
        );
        let e = Keyring::create(d.path(), &opts(&["kv"]), &os)
            .err()
            .unwrap();
        assert!(matches!(e, SealError::NeedsPassphrase(_)), "{e}");
        assert!(
            !Keyring::exists(d.path()),
            "nothing is created without a way to protect it"
        );
        assert_eq!(
            e.lock_reason(),
            Some(crate::error::LockReason::NeedsPassphrase)
        );
        // too-short passphrases are refused before anything is written
        let e = Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some("short"),
                ..opts(&["kv"])
            },
            &os,
        )
        .err()
        .unwrap();
        assert!(matches!(e, SealError::PassphraseTooShort { .. }));
        // with a passphrase it works: passphrase + recovery slots, no OS slot
        let c = Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some(PASS),
                ..opts(&["kv"])
            },
            &os,
        )
        .unwrap();
        let st = c.unlocked.status();
        assert_eq!(st.protection, ProtectionLevel::Passphrase);
        assert_eq!(
            st.slots.iter().map(|s| s.kind).collect::<Vec<_>>(),
            vec![SlotKind::Recovery, SlotKind::Passphrase]
        );
        assert!(os.is_empty());
        let kr = Keyring::open(d.path()).unwrap();
        assert!(matches!(
            kr.unlock_with_os(&os),
            Err(SealError::NoSuchSlot(SlotKind::Os))
        ));
        assert!(kr.unlock_with_passphrase(PASS).is_ok());
    }

    #[test]
    fn a_failed_create_leaves_no_keychain_entry_behind() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        // make the target path unwritable by putting a directory where keyring.json goes' temp parent would be
        let blocker = d.path().join("blocked");
        std::fs::write(&blocker, b"file, not a dir").unwrap();
        let e = Keyring::create(&blocker, &opts(&["kv"]), &os)
            .err()
            .unwrap();
        assert!(matches!(e, SealError::Io(_)), "{e}");
        assert!(
            os.is_empty(),
            "the keychain entry made before the failed write is removed"
        );
    }

    #[test]
    fn keyring_file_holds_no_plaintext_key_material() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let c = Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some(PASS),
                ..opts(&["kv"])
            },
            &os,
        )
        .unwrap();
        let text = std::fs::read_to_string(Keyring::file_path(d.path())).unwrap();
        assert!(!text.contains(PASS));
        assert!(!text.contains(&c.recovery_key.to_text()[..9]));
        assert!(
            text.contains("\"os\"")
                && text.contains("\"recovery\"")
                && text.contains("\"passphrase\"")
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(Keyring::file_path(d.path()))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        assert!(
            !format!("{:?}", c.unlocked).contains("kv"),
            "Debug does not dump stores or keys"
        );
    }

    #[test]
    fn tampering_with_slot_parameters_is_detected() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some(PASS),
                ..opts(&["kv"])
            },
            &os,
        )
        .unwrap();
        let p = Keyring::file_path(d.path());
        let orig = std::fs::read(&p).unwrap();
        // 1. lower the Argon2 cost recorded in the file
        let mut v: serde_json::Value = serde_json::from_slice(&orig).unwrap();
        v["slots"]["passphrase"]["kdf"]["t"] = 2.into();
        std::fs::write(&p, serde_json::to_vec(&v).unwrap()).unwrap();
        assert!(matches!(
            Keyring::open(d.path())
                .unwrap()
                .unlock_with_passphrase(PASS),
            Err(SealError::WrongPassphrase)
        ));
        // 2. absurd memory cost is refused before allocating
        let mut v: serde_json::Value = serde_json::from_slice(&orig).unwrap();
        v["slots"]["passphrase"]["kdf"]["m_kib"] = 4_000_000_000u64.into();
        std::fs::write(&p, serde_json::to_vec(&v).unwrap()).unwrap();
        assert!(matches!(
            Keyring::open(d.path())
                .unwrap()
                .unlock_with_passphrase(PASS),
            Err(SealError::BadKdf)
        ));
        // 3. point the OS slot at another keychain account
        let mut v: serde_json::Value = serde_json::from_slice(&orig).unwrap();
        v["slots"]["os"]["os"]["account"] = "kek-ffffffffffffffff-g1".into();
        std::fs::write(&p, serde_json::to_vec(&v).unwrap()).unwrap();
        assert!(matches!(
            Keyring::open(d.path()).unwrap().unlock_with_os(&os),
            Err(SealError::OsKeyMissing)
        ));
        // 4. a data key blob moved to another store name / key id fails to open
        let mut v: serde_json::Value = serde_json::from_slice(&orig).unwrap();
        let blob = v["stores"]["kv"]["keys"]["1"].clone();
        v["stores"]["kv"]["keys"] = serde_json::json!({ "1": blob.clone(), "2": blob });
        v["stores"]["kv"]["active"] = 2.into();
        std::fs::write(&p, serde_json::to_vec(&v).unwrap()).unwrap();
        let e = Keyring::open(d.path())
            .unwrap()
            .unlock_with_passphrase(PASS)
            .err()
            .unwrap();
        assert!(matches!(e, SealError::KeyringDamaged(_)), "{e}");
        std::fs::write(&p, &orig).unwrap();
        assert!(Keyring::open(d.path())
            .unwrap()
            .unlock_with_passphrase(PASS)
            .is_ok());
    }

    #[test]
    fn os_slot_rotation_is_crash_safe_and_keeps_data_readable() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let mut u = make(d.path(), &os).unwrap_unlocked();
        let sealed = u.sealer("kv").unwrap().seal_text("data", &aad()).unwrap();
        assert_eq!(os.len(), 1);
        let first = Keyring::open(d.path()).unwrap().doc.slots[&SlotKind::Os]
            .os
            .clone()
            .unwrap();
        assert_eq!(first.generation, 1);

        u.enroll_os_slot(&os).unwrap();
        assert_eq!(os.len(), 1, "the old entry is removed after the switch");
        let second = Keyring::open(d.path()).unwrap().doc.slots[&SlotKind::Os]
            .os
            .clone()
            .unwrap();
        assert_eq!(second.generation, 2);
        assert_ne!(first.account, second.account);
        let u2 = Keyring::open(d.path())
            .unwrap()
            .unlock_with_os(&os)
            .unwrap();
        assert_eq!(
            &**u2.sealer("kv").unwrap().open_text(&sealed, &aad()).unwrap(),
            "data"
        );

        // a crash after the new entry was written but before keyring.json changed: the old slot still works,
        // and the next attempt replaces the orphan instead of failing on its name
        let id = Keyring::open(d.path()).unwrap().doc.id.clone();
        let orphan = os_account(&id, 3);
        os.create(&orphan, &[1; 32]).unwrap();
        assert!(Keyring::open(d.path()).unwrap().unlock_with_os(&os).is_ok());
        u.enroll_os_slot(&os).unwrap();
        assert_eq!(os.len(), 1, "orphan replaced, previous entry removed");
        let u3 = Keyring::open(d.path())
            .unwrap()
            .unlock_with_os(&os)
            .unwrap();
        assert!(u3.sealer("kv").unwrap().open_text(&sealed, &aad()).is_ok());
    }

    #[test]
    fn recovery_unlock_repairs_a_lost_keychain_entry() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let c = make(d.path(), &os);
        let sealed = c
            .unlocked
            .sealer("kv")
            .unwrap()
            .seal_text("precious", &aad())
            .unwrap();
        let rk = c.recovery_key;
        drop(c.unlocked);
        os.wipe(); // keychain reset
        let kr = Keyring::open(d.path()).unwrap();
        assert!(matches!(
            kr.unlock_with_os(&os),
            Err(SealError::OsKeyMissing)
        ));
        let mut u = kr.unlock_with_recovery_key(&rk).unwrap();
        u.enroll_os_slot(&os).unwrap();
        let again = Keyring::open(d.path())
            .unwrap()
            .unlock_with_os(&os)
            .unwrap();
        assert_eq!(
            &**again
                .sealer("kv")
                .unwrap()
                .open_text(&sealed, &aad())
                .unwrap(),
            "precious"
        );
        // the recovery key is still good
        assert!(Keyring::open(d.path())
            .unwrap()
            .unlock_with_recovery_key(&rk)
            .is_ok());
    }

    #[test]
    fn keychain_denied_and_replaced_entries_have_their_own_states() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        make(d.path(), &os);
        let kr = Keyring::open(d.path()).unwrap();
        os.set_denied(true);
        let e = kr.unlock_with_os(&os).err().unwrap();
        assert!(matches!(e, SealError::OsAccessDenied));
        assert_eq!(
            e.lock_reason(),
            Some(crate::error::LockReason::OsAccessDenied)
        );
        os.set_denied(false);
        // another program replaced the entry with different bytes
        let acct = kr.doc.slots[&SlotKind::Os].os.clone().unwrap().account;
        os.poke(&acct, &[0u8; 32]);
        let e = kr.unlock_with_os(&os).err().unwrap();
        assert!(matches!(e, SealError::OsKeyMismatch));
        // a keyring made with another backend is not opened with this one
        let other = crate::osstore::KeyFileStore::new(d.path().join("kf"));
        assert!(matches!(
            kr.unlock_with_os(&other),
            Err(SealError::OsKeyMissing)
        ));
    }

    #[test]
    fn passphrase_slot_can_be_added_changed_and_removed() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let mut u = make(d.path(), &os).unwrap_unlocked();
        assert!(matches!(
            u.remove_passphrase(),
            Err(SealError::NoSuchSlot(SlotKind::Passphrase))
        ));
        assert!(matches!(
            u.set_passphrase_with("short", &FAST),
            Err(SealError::PassphraseTooShort { .. })
        ));
        u.set_passphrase_with(PASS, &FAST).unwrap();
        assert!(Keyring::open(d.path())
            .unwrap()
            .unlock_with_passphrase(PASS)
            .is_ok());
        u.set_passphrase_with("another long phrase", &FAST).unwrap();
        let kr = Keyring::open(d.path()).unwrap();
        assert!(matches!(
            kr.unlock_with_passphrase(PASS),
            Err(SealError::WrongPassphrase)
        ));
        assert!(kr.unlock_with_passphrase("another long phrase").is_ok());
        // a stored passphrase slot uses fresh salt each time
        u.remove_passphrase().unwrap();
        assert!(matches!(
            Keyring::open(d.path())
                .unwrap()
                .unlock_with_passphrase(PASS),
            Err(SealError::NoSuchSlot(_))
        ));
        // the OS slot cannot be removed while it is the only daily way in
        assert!(matches!(
            u.remove_os_slot(Some(&os)),
            Err(SealError::LastDailySlot)
        ));
        u.set_passphrase_with(PASS, &FAST).unwrap();
        u.remove_os_slot(Some(&os)).unwrap();
        assert!(os.is_empty(), "the keychain entry goes with the slot");
        assert!(matches!(
            u.remove_passphrase(),
            Err(SealError::LastDailySlot)
        ));
    }

    #[test]
    fn recovery_key_regeneration_invalidates_the_old_sheet() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let c = make(d.path(), &os);
        let old = c.recovery_key;
        let mut u = c.unlocked;
        assert!(!u.status().recovery_acknowledged);
        u.mark_recovery_acknowledged().unwrap();
        assert!(u.status().recovery_acknowledged);
        let new = u.regenerate_recovery_key().unwrap();
        assert!(
            !u.status().recovery_acknowledged,
            "a new key must be acknowledged again"
        );
        assert_eq!(
            u.status()
                .slots
                .iter()
                .find(|s| s.kind == SlotKind::Recovery)
                .unwrap()
                .fingerprint,
            Some(new.fingerprint())
        );
        let kr = Keyring::open(d.path()).unwrap();
        assert!(matches!(
            kr.unlock_with_recovery_key(&old),
            Err(SealError::WrongRecoveryKey)
        ));
        assert!(kr.unlock_with_recovery_key(&new).is_ok());
    }

    #[test]
    fn data_key_rotation_needs_no_recovery_key_and_every_slot_still_opens() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let c = Keyring::create(
            d.path(),
            &CreateOptions {
                passphrase: Some(PASS),
                ..opts(&["kv", "activity"])
            },
            &os,
        )
        .unwrap();
        let rk = c.recovery_key;
        let mut u = c.unlocked;
        let old = u.sealer("kv").unwrap().seal_text("before", &aad()).unwrap();
        assert!(old.starts_with("mini-seal:1:1:"));
        let kid = u.rotate_data_key("kv").unwrap();
        assert_eq!(kid, KeyId(2));
        let s = u.sealer("kv").unwrap();
        assert_eq!(s.active_kid(), KeyId(2));
        assert_eq!(
            &**s.open_text(&old, &aad()).unwrap(),
            "before",
            "old values stay readable during the rotation"
        );
        let new = s.seal_text("after", &aad()).unwrap();
        assert!(new.starts_with("mini-seal:1:2:"));
        // retiring: refused for the active key and for unknown keys; allowed for the old key
        assert!(matches!(
            u.retire_data_key("kv", KeyId(2)),
            Err(SealError::KeyNotRetirable { .. })
        ));
        assert!(matches!(
            u.retire_data_key("kv", KeyId(9)),
            Err(SealError::KeyNotRetirable { .. })
        ));
        assert!(matches!(
            u.retire_data_key("nope", KeyId(1)),
            Err(SealError::UnknownStore(_))
        ));
        // all three slots open the rotated keyring (this is why slots wrap the root key)
        let kr = Keyring::open(d.path()).unwrap();
        for u2 in [
            kr.unlock_with_os(&os).unwrap(),
            kr.unlock_with_recovery_key(&rk).unwrap(),
            kr.unlock_with_passphrase(PASS).unwrap(),
        ] {
            let s2 = u2.sealer("kv").unwrap();
            assert_eq!(&**s2.open_text(&old, &aad()).unwrap(), "before");
            assert_eq!(&**s2.open_text(&new, &aad()).unwrap(), "after");
        }
        u.retire_data_key("kv", KeyId(1)).unwrap();
        assert!(matches!(
            u.sealer("kv").unwrap().open_text(&old, &aad()),
            Err(SealError::UnknownKey { kid: 1 })
        ));
        let st = u.status();
        assert_eq!(
            st.stores[1],
            StoreStatus {
                name: "kv".into(),
                active_kid: 2,
                kids: vec![2]
            }
        );
        assert_eq!(st.stores[0].kids, vec![1], "other stores are untouched");
    }

    #[test]
    fn stores_can_be_added_later() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let mut u = make(d.path(), &os).unwrap_unlocked();
        assert!(matches!(u.add_store("kv"), Err(SealError::StoreExists(_))));
        assert!(matches!(
            u.add_store("Bad Name"),
            Err(SealError::BadStoreName)
        ));
        u.add_store("history").unwrap();
        let t = u
            .sealer("history")
            .unwrap()
            .seal_text("x", &Aad::new("history", "t", "c"))
            .unwrap();
        let again = Keyring::open(d.path())
            .unwrap()
            .unlock_with_os(&os)
            .unwrap();
        assert!(again
            .sealer("history")
            .unwrap()
            .open_text(&t, &Aad::new("history", "t", "c"))
            .is_ok());
    }

    #[test]
    fn a_failed_write_changes_nothing() {
        let d = tempfile::tempdir().unwrap();
        let os = MemoryKeyStore::new();
        let mut u = make(d.path(), &os).unwrap_unlocked();
        // replace keyring.json with a directory so the atomic rename fails
        let p = Keyring::file_path(d.path());
        std::fs::remove_file(&p).unwrap();
        std::fs::create_dir(&p).unwrap();
        let before = u.status();
        assert!(u.rotate_data_key("kv").is_err());
        assert_eq!(
            u.status(),
            before,
            "in-memory state is unchanged after a failed save"
        );
        assert_eq!(u.sealer("kv").unwrap().active_kid(), KeyId(1));
        let n = os.len();
        assert!(u.enroll_os_slot(&os).is_err());
        assert_eq!(os.len(), n, "the new keychain entry is rolled back");
    }

    trait Unwrap {
        fn unwrap_unlocked(self) -> Unlocked;
    }
    impl Unwrap for Created {
        fn unwrap_unlocked(self) -> Unlocked {
            self.unlocked
        }
    }
}
