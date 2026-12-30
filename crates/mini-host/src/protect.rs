//! Data protection in the host (docs/design/data-protection.md DP1 to DP4): opens or creates the keyring at
//! start, holds the unlocked keys, drives the locked states, the recovery key, passphrase slot, rotation and
//! the resumable migration of legacy plaintext. HTTP is in `dataapi.rs`.
//!
//! Rules kept here: the OS slot is tried first; a keyring is created only when there is no sealed data in the
//! database (`Keyring::create` refuses otherwise); with no usable OS keystore the host stays in
//! `needs_setup` until a passphrase is chosen, and sealed columns refuse reads and writes meanwhile; keys,
//! recovery keys and passphrases are never logged or put in an error.

use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use mini_seal::keyring::{CreateOptions, CreationPlan, Keyring, SlotKind, Unlocked};
use mini_seal::migrate::{self, Flow, MigrationState, Mode, Options};
use mini_seal::osstore::{default_os_store, KeyFileStore, NoKeystore, OsKeyStore};
use mini_seal::recovery::RecoveryKey;
use mini_seal::{LockReason, SealError};
use mini_store::protect::STORES;
use std::sync::Arc;
use mini_store::{SealColumn, Store};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, TryLockError};
use zeroize::Zeroizing;

/// The vault's key domain in the keyring, next to the `STORES` the database uses.
pub const VAULT_STORE: &str = "vault";
/// Every key domain a new keyring gets.
const ALL_STORES: [&str; 5] = ["kv", "activity", "requests", "history", VAULT_STORE];

const NS: &str = "core:sealMigration";
const KEY: &str = "state";

enum Phase {
    Unlocked { u: Unlocked, by: SlotKind },
    /// A keyring exists (or sealed data exists without one); `keyring` is `None` when the file is lost.
    Locked { reason: LockReason, keyring: Option<Keyring> },
    /// No keyring yet and no usable keystore: choose a passphrase.
    NeedsSetup { why: String },
}

pub struct DataProtection {
    dir: PathBuf,
    os: Box<dyn OsKeyStore>,
    phase: Mutex<Phase>,
    /// The recovery key text waiting to be shown (and acknowledged).
    pending: Mutex<Option<Zeroizing<String>>>,
    created_ms: Mutex<u64>,
    migration: Mutex<()>,
    /// Short-lived cache for `os.availability()` so `GET /api/v1/data-protection/status` does not open a new
    /// Linux SecretService D-Bus session on every Settings render.
    os_avail_cache: Mutex<Option<(std::time::Instant, bool)>>,
}

fn lock_name(r: LockReason) -> &'static str {
    match r {
        LockReason::NeedsPassphrase => "needs_passphrase",
        LockReason::OsKeyLost => "os_key_lost",
        LockReason::OsAccessDenied => "os_access_denied",
        LockReason::KeyringLost => "keyring_lost",
        LockReason::UserLocked => "user_locked",
    }
}

pub(crate) fn map(e: SealError) -> MiniError {
    let code = match &e {
        SealError::WrongPassphrase | SealError::WrongRecoveryKey | SealError::RecoveryKey(_) | SealError::PassphraseTooShort { .. } | SealError::NeedsPassphrase(_) | SealError::BadBackup(_) | SealError::BackupTooNew { .. } | SealError::BackupOpenFailed => ErrorCode::InvalidInput,
        SealError::Io(_) | SealError::Crypto(_) => ErrorCode::Internal,
        _ => ErrorCode::Conflict,
    };
    MiniError::new(code, e.to_string()).with_detail(json!({ "reason": e.code() }))
}

/// The OS keystore this run uses: `MINI_KEYSTORE` = `auto` (default), `keyfile` (weak, in `<profile>/keys`),
/// `none` (pretend there is none, so a passphrase is needed).
pub fn keystore_from_env(dir: &Path) -> Box<dyn OsKeyStore> {
    match std::env::var("MINI_KEYSTORE").unwrap_or_default().as_str() {
        "keyfile" => Box::new(KeyFileStore::new(dir.join("kf"))),
        "none" => Box::new(NoKeystore::new("MINI_KEYSTORE=none")),
        _ => default_os_store(dir),
    }
}

impl DataProtection {
    /// Open or create the keyring and install the keys into the store. Blocking (keystore, Argon2).
    pub fn start(store: &Store, profile: &Path, os: Box<dyn OsKeyStore>) -> DataProtection {
        let dir = profile.join("keys");
        let _ = std::fs::create_dir_all(&dir);
        restrict(&dir);
        let dp = DataProtection {
            dir,
            os,
            phase: Mutex::new(Phase::NeedsSetup { why: "starting".into() }),
            pending: Mutex::new(None),
            created_ms: Mutex::new(0),
            migration: Mutex::new(()),
            os_avail_cache: Mutex::new(None),
        };
        dp.open(store);
        dp
    }

    fn open(&self, store: &Store) {
        let phase = if Keyring::exists(&self.dir) {
            match Keyring::open(&self.dir) {
                Err(_) => Phase::Locked { reason: LockReason::KeyringLost, keyring: None },
                Ok(kr) => {
                    if kr.has_slot(SlotKind::Os) {
                        match kr.unlock_with_os(&*self.os) {
                            Ok(u) => Phase::Unlocked { u, by: SlotKind::Os },
                            Err(e) => Phase::Locked { reason: e.lock_reason().unwrap_or(LockReason::OsKeyLost), keyring: Some(kr) },
                        }
                    } else {
                        Phase::Locked { reason: LockReason::NeedsPassphrase, keyring: Some(kr) }
                    }
                }
            }
        } else if store.has_sealed_values().unwrap_or(true) {
            // Sealed data and no key file: never create a new key over it.
            Phase::Locked { reason: LockReason::KeyringLost, keyring: None }
        } else {
            match mini_seal::keyring::plan_creation(&*self.os) {
                CreationPlan::UseOsKeystore => match self.create(None) {
                    Ok(u) => Phase::Unlocked { u, by: SlotKind::Os },
                    Err(_) => Phase::NeedsSetup { why: format!("the {} refused", mini_seal::error::STORE) },
                },
                CreationPlan::NeedPassphrase(why) => match passphrase_file().and_then(|p| self.create(Some(&p)).ok()) {
                    Some(u) => Phase::Unlocked { u, by: SlotKind::Passphrase },
                    None => Phase::NeedsSetup { why },
                },
            }
        };
        self.apply(store, phase);
    }

    fn create(&self, passphrase: Option<&str>) -> Result<Unlocked, SealError> {
        let mut o = CreateOptions::new(&ALL_STORES);
        o.passphrase = passphrase;
        let created = Keyring::create(&self.dir, &o, &*self.os)?;
        *self.pending.lock().unwrap() = Some(created.recovery_key.to_text());
        *self.created_ms.lock().unwrap() = now_ms() as u64;
        Ok(created.unlocked)
    }

    fn apply(&self, store: &Store, mut phase: Phase) {
        if let Phase::Unlocked { u, .. } = &mut phase {
            // A keyring made before the vault moved onto it has no `vault` domain yet.
            ensure_vault_store(u);
        }
        match &phase {
            Phase::Unlocked { u, .. } => {
                if store.protection().install(u).is_err() {
                    store.protection().set_locked("keyring_damaged");
                }
            }
            Phase::Locked { reason, .. } => store.protection().set_locked(lock_name(*reason)),
            Phase::NeedsSetup { .. } => store.protection().set_locked("needs_setup"),
        }
        *self.phase.lock().unwrap() = phase;
        *self.os_avail_cache.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn os_available_cached(&self) -> bool {
        const TTL: std::time::Duration = std::time::Duration::from_secs(30);
        if let Ok(g) = self.os_avail_cache.lock() {
            if let Some((at, avail)) = *g {
                if at.elapsed() < TTL {
                    return avail;
                }
            }
        }
        let avail = matches!(self.os.availability(), mini_seal::osstore::Availability::Available);
        if let Ok(mut g) = self.os_avail_cache.lock() {
            *g = Some((std::time::Instant::now(), avail));
        }
        avail
    }

    pub fn is_unlocked(&self) -> bool {
        matches!(*self.phase.lock().unwrap(), Phase::Unlocked { .. })
    }

    fn need_unlocked<R>(&self, f: impl FnOnce(&mut Unlocked) -> Result<R, SealError>) -> MiniResult<R> {
        match &mut *self.phase.lock().unwrap() {
            Phase::Unlocked { u, .. } => f(u).map_err(map),
            _ => Err(mini_store::protect::locked_error("locked")),
        }
    }

    // ------------------------------------------------------------ unlock flows

    /// First run without a keystore: create the keyring with a passphrase slot.
    pub fn setup(&self, store: &Store, passphrase: &str) -> MiniResult<()> {
        {
            let p = self.phase.lock().unwrap();
            if !matches!(*p, Phase::NeedsSetup { .. }) {
                return Err(MiniError::new(ErrorCode::Conflict, "Data protection is already set up.").with_detail(json!({ "reason": "already_set_up" })));
            }
        }
        if store.has_sealed_values()? {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "Sealed data exists without its key file. Mini will not create a new key over it.",
            )
            .with_detail(json!({ "reason": "keyring_missing" })));
        }
        let u = self.create(Some(passphrase)).map_err(map)?;
        self.apply(store, Phase::Unlocked { u, by: SlotKind::Passphrase });
        Ok(())
    }

    pub fn unlock_passphrase(&self, store: &Store, passphrase: &str) -> MiniResult<()> {
        let kr = self.locked_keyring()?;
        let u = kr.unlock_with_passphrase(passphrase).map_err(map)?;
        self.apply(store, Phase::Unlocked { u, by: SlotKind::Passphrase });
        Ok(())
    }

    /// Unlock with the typed recovery key, then repair the OS slot when the keychain is usable (the entry was lost).
    pub fn unlock_recovery(&self, store: &Store, text: &str) -> MiniResult<Value> {
        let kr = self.locked_keyring()?;
        let key = RecoveryKey::parse(text).map_err(|e| map(SealError::RecoveryKey(e)))?;
        let mut u = kr.unlock_with_recovery_key(&key).map_err(map)?;
        let mut repaired = false;
        if matches!(self.os.availability(), mini_seal::osstore::Availability::Available) {
            repaired = u.enroll_os_slot(&*self.os).is_ok();
        }
        self.apply(store, Phase::Unlocked { u, by: SlotKind::Recovery });
        Ok(json!({ "osSlotRepaired": repaired }))
    }

    /// Try the OS keystore again (after a denied prompt).
    pub fn retry_os(&self, store: &Store) -> MiniResult<()> {
        let kr = self.locked_keyring()?;
        let u = kr.unlock_with_os(&*self.os).map_err(map)?;
        self.apply(store, Phase::Unlocked { u, by: SlotKind::Os });
        Ok(())
    }

    /// Locked on purpose with the key held by the OS keychain: the one state Touch ID may open (see `biometric.rs`).
    pub fn locked_by_user_with_os_slot(&self) -> bool {
        matches!(&*self.phase.lock().unwrap(), Phase::Locked { reason: LockReason::UserLocked, keyring: Some(k) } if k.has_slot(SlotKind::Os))
    }

    fn locked_keyring(&self) -> MiniResult<Keyring> {
        match &*self.phase.lock().unwrap() {
            Phase::Locked { keyring: Some(k), .. } => Ok(k.clone()),
            Phase::Locked { keyring: None, .. } => Err(MiniError::new(ErrorCode::Conflict, "The key file is missing or damaged. Restore it from a backup, then use your recovery key.").with_detail(json!({ "reason": "keyring_missing" }))),
            Phase::NeedsSetup { .. } => Err(MiniError::new(ErrorCode::Conflict, "Choose a passphrase first.").with_detail(json!({ "reason": "needs_setup" }))),
            Phase::Unlocked { .. } => Err(MiniError::new(ErrorCode::Conflict, "Mini is already unlocked.").with_detail(json!({ "reason": "already_unlocked" }))),
        }
    }

    // ------------------------------------------------------------ recovery key

    /// The recovery key waiting to be shown. If none is in memory but it was never acknowledged (the host
    /// restarted before the person saved it), a new one is made: the unsaved one never left this process.
    pub fn recovery_for_display(&self) -> MiniResult<Option<RecoveryDoc>> {
        let acked = self.need_unlocked(|u| Ok(u.status().recovery_acknowledged))?;
        if acked {
            return Ok(None);
        }
        let mut pend = self.pending.lock().unwrap();
        if pend.is_none() {
            let k = self.need_unlocked(|u| u.regenerate_recovery_key())?;
            *pend = Some(k.to_text());
            *self.created_ms.lock().unwrap() = now_ms() as u64;
        }
        let text = pend.as_ref().map(|t| t.to_string()).unwrap_or_default();
        Ok(Some(self.doc_for(&text)))
    }

    fn doc_for(&self, text: &str) -> RecoveryDoc {
        let key = RecoveryKey::parse(text).ok();
        let info = mini_seal::export::SheetInfo { label: None, created_ms: *self.created_ms.lock().unwrap() };
        match key {
            Some(k) => {
                let dl = mini_seal::export::download_file(&k, &info);
                RecoveryDoc {
                    key: text.to_string(),
                    fingerprint: k.fingerprint(),
                    clipboard: mini_seal::export::clipboard_text(&k).to_string(),
                    sheet: mini_seal::export::printable_sheet(&k, &info).to_string(),
                    file_name: dl.file_name.clone(),
                    mime: dl.mime.to_string(),
                }
            }
            None => RecoveryDoc { key: text.into(), fingerprint: String::new(), clipboard: text.into(), sheet: text.into(), file_name: "mini-recovery-key.txt".into(), mime: "text/plain".into() },
        }
    }

    pub fn acknowledge(&self) -> MiniResult<()> {
        self.need_unlocked(|u| u.mark_recovery_acknowledged())?;
        *self.pending.lock().unwrap() = None;
        Ok(())
    }

    fn migration_guard(&self) -> Option<MutexGuard<'_, ()>> {
        match self.migration.try_lock() {
            Ok(guard) => Some(guard),
            Err(TryLockError::WouldBlock) => None,
            Err(TryLockError::Poisoned(error)) => Some(error.into_inner()),
        }
    }

    /// New recovery key (the old sheet stops working at once), unacknowledged. With `rotate`, every data
    /// key is replaced too, so a leaked old key plus an old copy of the key file opens nothing new; the
    /// re-seal runs as a resumable job and the old keys are retired when it is clean.
    pub fn regenerate(&self, store: &Store, rotate: bool) -> MiniResult<RecoveryDoc> {
        // Re-sealing captures each store's keys. Its final key retirement must see the same rotation.
        let _migration = if rotate {
            Some(self.migration_guard().ok_or_else(|| {
                MiniError::new(ErrorCode::Conflict, "Data protection is migrating. Try rotating the keys again when it finishes.")
                    .with_detail(json!({ "reason": "migration_running" }))
            })?)
        } else {
            None
        };
        let key = self.need_unlocked(|u| {
            let k = u.regenerate_recovery_key()?;
            if rotate {
                for s in STORES {
                    u.rotate_data_key(s)?;
                }
                u.rotate_data_key(VAULT_STORE)?;
            }
            Ok(k)
        })?;
        if rotate {
            if let Phase::Unlocked { u, .. } = &*self.phase.lock().unwrap() {
                store.protection().install(u)?;
            }
            write_state(store, &MigDoc::new("reseal"))?;
            self.reseal_vault();
        }
        *self.created_ms.lock().unwrap() = now_ms() as u64;
        let text = key.to_text().to_string();
        *self.pending.lock().unwrap() = Some(Zeroizing::new(text.clone()));
        Ok(self.doc_for(&text))
    }

    /// After a rotation the vault is re-sealed under the new key at once (it is small), then the old key is retired.
    /// A vault with its own passphrase does not use the keyring's key and is left alone.
    fn reseal_vault(&self) {
        let Some(profile) = self.dir.parent() else { return };
        let Ok(v) = mini_caps::vault::Vault::open(profile) else { return };
        if !v.has_passphrase() {
            if let Err(e) = v.reseal_all() {
                tracing::warn!(error = %e.message, "the vault could not be re-sealed after the key rotation; the old vault key is kept");
                return;
            }
        }
        let _ = self.need_unlocked(|u| {
            let st = u.status();
            if let Some(info) = st.stores.iter().find(|x| x.name == VAULT_STORE) {
                for kid in info.kids.iter().filter(|k| **k != info.active_kid) {
                    u.retire_data_key(VAULT_STORE, mini_seal::KeyId(*kid))?;
                }
            }
            Ok(())
        });
    }

    // ------------------------------------------------------------ vault key, lock, backup helpers

    /// The sealer for the vault's data key, or `None` while locked (the vault is then locked too).
    pub fn vault_sealer(&self) -> Option<Arc<dyn mini_seal::Sealer>> {
        match &mut *self.phase.lock().unwrap() {
            Phase::Unlocked { u, .. } => {
                ensure_vault_store(u);
                u.sealer(VAULT_STORE).ok().map(|s| Arc::new(s) as Arc<dyn mini_seal::Sealer>)
            }
            _ => None,
        }
    }

    /// Lock on purpose (the Lock button, auto-lock on idle or sleep): the keys leave memory, the sealed stores and
    /// the vault answer `sealed_locked`, and the OS slot is not retried by itself, so unlocking needs the
    /// passphrase or the recovery key. Already locked is fine.
    pub fn lock_now(&self, store: &Store) -> MiniResult<()> {
        let mut p = self.phase.lock().unwrap();
        match &*p {
            Phase::Unlocked { .. } => {}
            Phase::Locked { .. } => return Ok(()),
            Phase::NeedsSetup { .. } => return Err(MiniError::new(ErrorCode::Conflict, "Nothing to lock yet: choose a passphrase first.").with_detail(json!({ "reason": "needs_setup" }))),
        }
        let kr = Keyring::open(&self.dir).map_err(map)?;
        // Dropping the old phase wipes the keys; the store forgets its sealers at once.
        *p = Phase::Locked { reason: LockReason::UserLocked, keyring: Some(kr) };
        drop(p);
        *self.pending.lock().unwrap() = None;
        store.protection().set_locked(lock_name(LockReason::UserLocked));
        Ok(())
    }

    /// The public fingerprint of the recovery key this keyring was made with (`8F2A-61C0`), while unlocked.
    pub fn recovery_fingerprint(&self) -> Option<String> {
        match &*self.phase.lock().unwrap() {
            Phase::Unlocked { u, .. } => u.status().slots.iter().find(|s| s.kind == SlotKind::Recovery).and_then(|s| s.fingerprint.clone()),
            _ => None,
        }
    }

    /// Whether `key` is the recovery key of this computer's keyring (so a backup sealed with it can be opened later).
    pub fn is_my_recovery_key(&self, key: &RecoveryKey) -> bool {
        self.recovery_fingerprint().is_some_and(|f| f == key.fingerprint())
    }

    // ------------------------------------------------------------ passphrase slot

    pub fn set_passphrase(&self, passphrase: &str) -> MiniResult<()> {
        self.need_unlocked(|u| u.set_passphrase(passphrase))
    }

    pub fn remove_passphrase(&self) -> MiniResult<()> {
        self.need_unlocked(|u| u.remove_passphrase())
    }

    // ------------------------------------------------------------ status

    pub fn status(&self, store: &Store) -> Value {
        let mig = read_state(store);
        let raw_counts = store.count_unsealed().unwrap_or_default();
        let unsealed: i64 = raw_counts.iter().map(|(_, n)| *n).sum();
        let counts: Vec<Value> = raw_counts.into_iter().map(|(c, n)| json!({ "column": c.name(), "unsealed": n })).collect();
        let backend = self.os.backend();
        let (state, mut v) = match &*self.phase.lock().unwrap() {
            Phase::Unlocked { u, by } => {
                let st = u.status();
                ("ready", json!({
                    "unlockedBy": serde_json::to_value(by).unwrap_or(json!("os")),
                    "protection": st.protection.label(),
                    "slots": st.slots,
                    "stores": st.stores,
                    "recovery": { "acknowledged": st.recovery_acknowledged, "fingerprint": st.slots.iter().find(|s| s.kind == SlotKind::Recovery).and_then(|s| s.fingerprint.clone()) },
                    "hasPassphrase": st.slots.iter().any(|s| s.kind == SlotKind::Passphrase),
                    "hasOsSlot": st.slots.iter().any(|s| s.kind == SlotKind::Os),
                }))
            }
            Phase::Locked { reason, keyring } => ("locked", json!({
                "reason": lock_name(*reason),
                "canUsePassphrase": keyring.as_ref().is_some_and(|k| k.has_slot(SlotKind::Passphrase)),
                "canUseRecovery": keyring.is_some(),
                // A deliberate lock is not undone by the keychain: that would make locking pointless.
                "canRetryOs": *reason != LockReason::UserLocked && keyring.as_ref().is_some_and(|k| k.has_slot(SlotKind::Os)),
                "keyringLost": keyring.is_none(),
                "hasOsSlot": keyring.as_ref().is_some_and(|k| k.has_slot(SlotKind::Os)),
            })),
            Phase::NeedsSetup { why } => ("needs_setup", json!({ "reason": "needs_passphrase", "why": why })),
        };
        v["state"] = json!(state);
        v["touchId"] = crate::biometric::status_json(store, state == "locked" && v["reason"] == "user_locked" && v["hasOsSlot"] == true);
        v["autoLock"] = auto_lock(store, v["hasOsSlot"].as_bool());
        v["keystore"] = json!({ "backend": backend, "level": self.os.level().label(), "available": self.os_available_cached() });
        v["migration"] = json!({ "needed": unsealed > 0, "unsealed": unsealed, "columns": counts, "running": self.migration_guard().is_none(), "state": mig.map(|m| m.summary()) });
        v["recoveryPending"] = json!(self.pending.lock().unwrap().is_some());
        v
    }

    // ------------------------------------------------------------ erase

    /// Destroy sealed data and the key file, then start fresh. The "Erase sealed data" choice of the Locked
    /// screen; the caller has confirmed. Plain data (settings, apps, grants) is kept.
    pub fn erase(&self, store: &Store) -> MiniResult<()> {
        store.erase_sealed_data()?;
        let _ = std::fs::remove_file(Keyring::file_path(&self.dir));
        write_state_clear(store);
        *self.pending.lock().unwrap() = None;
        self.open(store);
        // What the vault holds was sealed with the key that is gone.
        if store.protection().is_ready() {
            // The keys have a folder of their own inside the profile.
            mini_caps::vault::Vault::leave_out_unreadable(self.dir.parent().unwrap_or(&self.dir))?;
        }
        Ok(())
    }

    // ------------------------------------------------------------ migration

    /// Seal legacy plaintext (after the recovery key was acknowledged) or finish a rotation. Resumable:
    /// state is saved after every batch. `stop_after` pauses after that many batches (tests, and the kill
    /// test in tests/data_protection_migration.rs). Returns `(done, report)`.
    pub fn migrate(&self, store: &Store, batch: usize, stop_after: Option<usize>, progress: &dyn Fn(&Value)) -> MiniResult<(bool, Value)> {
        let Some(_migration) = self.migration_guard() else {
            return Ok((false, json!({ "running": true })));
        };
        self.migrate_inner(store, batch, stop_after, progress)
    }

    fn migrate_inner(&self, store: &Store, batch: usize, stop_after: Option<usize>, progress: &dyn Fn(&Value)) -> MiniResult<(bool, Value)> {
        let acked = self.need_unlocked(|u| Ok(u.status().recovery_acknowledged))?;
        let mut doc = match read_state(store) {
            Some(d) if !d.done => d,
            _ => {
                let needed: i64 = store.count_unsealed()?.iter().map(|(_, n)| n).sum();
                if needed == 0 {
                    return Ok((true, json!({ "needed": false })));
                }
                if !acked {
                    return Ok((false, json!({ "waiting": "recovery_key" })));
                }
                MigDoc::new("seal")
            }
        };
        if doc.mode == "seal" && !acked {
            return Ok((false, json!({ "waiting": "recovery_key" })));
        }
        let mode = if doc.mode == "reseal" { Mode::All } else { Mode::SealPlaintext };
        let mut batches = 0usize;
        let mut stopped = false;
        for col in SealColumn::ALL {
            let st = doc.columns.entry(col.name().to_string()).or_default();
            if st.done {
                continue;
            }
            if st.total_hint.is_none() {
                st.total_hint = Some(store.count_rows(col)?.max(0) as u64);
            }
            let sealer = store.sealer_for(col)?;
            let mut src = store.seal_source(col);
            let mut local = st.clone();
            let mut save_err: Option<MiniError> = None;
            let mut cb = |s: &MigrationState| {
                batches += 1;
                let mut d = doc.clone();
                d.columns.insert(col.name().to_string(), s.clone());
                if let Err(e) = write_state(store, &d) {
                    save_err = Some(e);
                    return Flow::Stop;
                }
                progress(&d.summary());
                if stop_after.is_some_and(|n| batches >= n) {
                    return Flow::Stop;
                }
                Flow::Continue
            };
            migrate::run(&*sealer, &mut src, &mut local, &Options { batch_size: batch.max(1), mode }, &mut cb).map_err(map)?;
            if let Some(e) = save_err {
                return Err(e);
            }
            let done = local.done;
            doc.columns.insert(col.name().to_string(), local);
            write_state(store, &doc)?;
            if !done {
                stopped = true;
                break;
            }
        }
        if stopped {
            return Ok((false, doc.summary()));
        }
        let clean = doc.columns.values().all(|c| c.is_clean());
        if clean {
            if doc.mode == "reseal" {
                // Nothing is sealed with the old keys any more: retire them.
                self.need_unlocked(|u| {
                    for s in STORES {
                        let st = u.status();
                        if let Some(info) = st.stores.iter().find(|x| x.name == s) {
                            for kid in info.kids.iter().filter(|k| **k != info.active_kid) {
                                u.retire_data_key(s, mini_seal::KeyId(*kid))?;
                            }
                        }
                    }
                    Ok(())
                })?;
                if let Phase::Unlocked { u, .. } = &*self.phase.lock().unwrap() {
                    store.protection().install(u)?;
                }
            }
            // Old plaintext can survive in the WAL and in freed pages.
            store.checkpoint()?;
            store.vacuum()?;
            store.checkpoint()?;
        }
        doc.done = clean;
        doc.finished_at = Some(now_ms());
        write_state(store, &doc)?;
        Ok((clean, doc.summary()))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryDoc {
    pub key: String,
    pub fingerprint: String,
    pub clipboard: String,
    pub sheet: String,
    pub file_name: String,
    pub mime: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct MigDoc {
    /// `seal` (legacy plaintext) or `reseal` (after a data-key rotation).
    mode: String,
    columns: std::collections::BTreeMap<String, MigrationState>,
    done: bool,
    started_at: i64,
    finished_at: Option<i64>,
}

impl MigDoc {
    fn new(mode: &str) -> Self {
        Self { mode: mode.into(), columns: Default::default(), done: false, started_at: now_ms(), finished_at: None }
    }
    fn summary(&self) -> Value {
        let (mut scanned, mut sealed, mut total) = (0u64, 0u64, 0u64);
        for c in self.columns.values() {
            scanned += c.scanned;
            sealed += c.sealed + c.resealed;
            total += c.total_hint.unwrap_or(0);
        }
        let damaged: u64 = self.columns.values().map(|c| c.damaged).sum();
        json!({ "mode": self.mode, "done": self.done, "scanned": scanned, "sealed": sealed, "total": total, "damaged": damaged,
                "fraction": if total == 0 { 1.0 } else { (scanned as f64 / total as f64).min(1.0) }, "startedAt": self.started_at, "finishedAt": self.finished_at })
    }
}

/// Auto-lock settings as the shell uses them: `{idleMinutes, onSleep, custom}`. Off by default when the OS keystore
/// unlocks Mini (the keychain would just open it again); with no OS slot (passphrase only) locking on sleep is on.
pub fn auto_lock(store: &Store, has_os_slot: Option<bool>) -> Value {
    let get = |k: &str| store.setting_get(k).ok().flatten();
    let idle = get("privacy.autoLock.idleMinutes").and_then(|v| v.as_i64()).filter(|n| (0..=1440).contains(n));
    let sleep = get("privacy.autoLock.onSleep").and_then(|v| v.as_bool());
    let os = has_os_slot.unwrap_or(true);
    json!({ "idleMinutes": idle.unwrap_or(0), "onSleep": sleep.unwrap_or(!os), "custom": idle.is_some() || sleep.is_some() })
}

fn ensure_vault_store(u: &mut Unlocked) {
    if matches!(u.sealer(VAULT_STORE), Err(SealError::UnknownStore(_))) && u.add_store(VAULT_STORE).is_err() {
        tracing::warn!("could not add the vault key domain to the key file");
    }
}

fn read_state(store: &Store) -> Option<MigDoc> {
    store.kv_get(NS, KEY).ok().flatten().and_then(|v| serde_json::from_value(v).ok())
}

fn write_state(store: &Store, d: &MigDoc) -> MiniResult<()> {
    store.kv_set(NS, KEY, &serde_json::to_value(d).map_err(|e| MiniError::internal(e.to_string()))?)
}

fn write_state_clear(store: &Store) {
    let _ = store.kv_delete(NS, KEY);
}

fn passphrase_file() -> Option<Zeroizing<String>> {
    let p = std::env::var_os("MINI_PASSPHRASE_FILE").filter(|v| !v.is_empty())?;
    let s = std::fs::read_to_string(p).ok()?;
    let t = s.trim_end_matches(['\n', '\r']).to_string();
    (!t.is_empty()).then(|| Zeroizing::new(t))
}

fn restrict(p: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o700));
    }
    let _ = p;
}

impl DataProtection {
    /// `MINI_PASSPHRASE_FILE` for a headless host that is locked on a passphrase-only keyring.
    pub fn try_passphrase_file(&self, store: &Store) {
        if let Some(p) = passphrase_file() {
            let _ = self.unlock_passphrase(store, &p);
        }
    }
}
