//! Field sealing for the store (docs/design/data-protection.md DP3). Owns the lock state and the sealers; the
//! `Store` calls `seal`/`open` around the columns that hold personal content and nothing else.
//!
//! States: `Off` (plaintext; only for tests and tools that never attach a keyring), `Locked` (a keyring exists
//! or must be created, but no key is held: sealed values cannot be read or written, plain data still works)
//! and `Ready`. A value without the `mini-seal:` prefix is legacy plaintext and stays readable until the
//! migration seals it; writes to a sealed column are never plaintext while the state is not `Off`.

use crate::docs_index::DocsCache;
use crate::history_index::HistoryIndexCache;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_seal::aad::{Aad, AadRef};
use mini_seal::envelope::TEXT_PREFIX;
use mini_seal::keyring::Unlocked;
use mini_seal::sealer::{Sealer, XChaChaSealer};
use mini_seal::{classify_text, Classification, SealError};
use serde_json::json;
use std::sync::{Arc, RwLock, RwLockReadGuard};

/// Key domains (one data key each).
pub const STORES: [&str; 4] = ["kv", "activity", "requests", "history"];

/// kv namespaces that stay plain: needed before unlock and not personal content.
pub const PLAIN_NAMESPACES: &[&str] = &[
    "core:badges",
    "core:app-settings",
    "core:rule-expiry",
    // Trust (TRUST-HOST.md): a struck or ended line's tombstone and a line's use count. Read beside the rules, which
    // are plain too, and needed by every call a rule allows, before unlock as well.
    "core:trust-revoked",
    "core:trust-ended",
    "core:trust-use",
    "core:models",
    "core:org-cache",
    "core:mcp",
    "core:seal",
    "core:sealMigration",
    "core:retention",
];

/// Whether values in this kv namespace are sealed.
#[inline]
pub fn kv_sealed(namespace: &str) -> bool {
    // Every plain namespace starts with `"core:"`, so `app:*` namespaces short-circuit in O(1).
    if !namespace.starts_with("core:") {
        return true;
    }
    !PLAIN_NAMESPACES.contains(&namespace)
}

#[derive(Default)]
struct ReadySealers {
    kv: Option<Arc<XChaChaSealer>>,
    activity: Option<Arc<XChaChaSealer>>,
    requests: Option<Arc<XChaChaSealer>>,
    history: Option<Arc<XChaChaSealer>>,
}

impl ReadySealers {
    fn get(&self, store: &str) -> Option<&Arc<XChaChaSealer>> {
        match store {
            "kv" => self.kv.as_ref(),
            "activity" => self.activity.as_ref(),
            "requests" => self.requests.as_ref(),
            "history" => self.history.as_ref(),
            _ => None,
        }
    }

    fn set(&mut self, store: &str, sealer: Arc<XChaChaSealer>) {
        match store {
            "kv" => self.kv = Some(sealer),
            "activity" => self.activity = Some(sealer),
            "requests" => self.requests = Some(sealer),
            "history" => self.history = Some(sealer),
            _ => {}
        }
    }

    fn is_empty(&self) -> bool {
        self.kv.is_none()
            && self.activity.is_none()
            && self.requests.is_none()
            && self.history.is_none()
    }
}

enum State {
    Off,
    Locked(String),
    Ready(ReadySealers),
}

pub struct Protection {
    state: RwLock<State>,
    /// Plaintext-derived search indexes live and die with the lifecycle: every `set` resets them under the state
    /// write lock (see `docs_index`).
    docs: DocsCache,
    /// The decrypted browsing-history index (see `history_index`), reset with the docs cache.
    history: HistoryIndexCache,
}

pub(crate) struct WriteGuard<'a> {
    _state: RwLockReadGuard<'a, State>,
}

/// One lifecycle snapshot for the docs index: the kv key (none while `Off`) and the epoch it belongs to, taken
/// under one brief read of the state. A scan unseals with this key instead of re-reading the state per row, so the
/// `RwLock` is never re-entered while a writer (a lock) may be queued; instead every row first checks that the
/// epoch has not moved, so a lock stops a running build within one row.
pub(crate) struct DocsGate<'p> {
    protection: &'p Protection,
    epoch: u64,
    sealer: Option<Arc<XChaChaSealer>>,
}

impl DocsGate<'_> {
    pub(crate) fn epoch(&self) -> u64 {
        self.epoch
    }

    /// `Ok` while no lock, unlock or key install happened since the gate was taken.
    pub(crate) fn check(&self) -> MiniResult<()> {
        if self.protection.docs.epoch() == self.epoch {
            Ok(())
        } else {
            Err(self.superseded())
        }
    }

    /// The error for a lifecycle change under a running docs operation: the locked error when the store is locked
    /// now, otherwise a retryable conflict (the keys were re-installed).
    pub(crate) fn superseded(&self) -> MiniError {
        match self.protection.lock_reason() {
            Some(r) => locked_error(&r),
            None => MiniError::new(
                ErrorCode::Conflict,
                "The data keys changed during the search. Try again.",
            )
            .with_detail(json!({ "reason": "docs_superseded" })),
        }
    }

    /// Opens one row with the gate's key. An unreadable row under a valid gate is lent as `None`
    /// so the index can defer it to the caller's canonical read.
    pub(crate) fn open_with<R>(
        &self,
        aad: &Aad,
        stored: &str,
        f: impl FnOnce(Option<&str>) -> R,
    ) -> MiniResult<R> {
        self.check()?;
        if !stored.starts_with(TEXT_PREFIX) {
            return Ok(f(Some(stored)));
        }
        let sealer = self.sealer.as_ref().ok_or_else(|| no_key_err(stored, "off"))?;
        let plain = sealer.open_text(stored, aad).ok();
        Ok(f(plain.as_ref().map(|text| text.as_str())))
    }

    /// Zero-AAD-allocation variant of [`DocsGate::open_with`] using a borrowed [`AadRef`].
    #[allow(dead_code)]
    pub(crate) fn open_with_ref<R>(
        &self,
        aad: AadRef<'_>,
        stored: &str,
        f: impl FnOnce(Option<&str>) -> R,
    ) -> MiniResult<R> {
        self.check()?;
        if !stored.starts_with(TEXT_PREFIX) {
            return Ok(f(Some(stored)));
        }
        let sealer = self.sealer.as_ref().ok_or_else(|| no_key_err(stored, "off"))?;
        let mut f = Some(f);
        let mut out = None;
        let _ = sealer.open_text_ref_with(stored, aad, |plain| {
            if let Some(cb) = f.take() {
                out = Some(cb(Some(plain)));
            }
        });
        Ok(match out {
            Some(r) => r,
            None => f.expect("callback unconsumed")(None),
        })
    }
}

/// A sealed value while no key is held: damaged, or locked.
fn no_key_err(stored: &str, reason: &str) -> MiniError {
    if matches!(classify_text(stored), Classification::Damaged) {
        return MiniError::internal("a stored value is damaged");
    }
    locked_error(reason)
}

fn open_err(e: SealError) -> MiniError {
    match e {
        SealError::BadEnvelope(_) => MiniError::internal("a stored value is damaged"),
        e => MiniError::new(ErrorCode::Internal, "A stored value could not be unsealed.")
            .with_detail(json!({ "reason": e.code() })),
    }
}

/// `sealed_locked`: the error apps and the shell see while no key is held.
pub fn locked_error(reason: &str) -> MiniError {
    MiniError::new(
        ErrorCode::Conflict,
        "Your data is locked. Unlock Mini to read or save it.",
    )
    .with_detail(json!({ "reason": "sealed_locked", "lock": reason }))
}

/// Test-only: runs once, right after the next seal on this thread (a lock or key change landing between a
/// writer's seal and its write).
#[cfg(test)]
type SealHook = Box<dyn FnOnce(&Protection)>;
#[cfg(test)]
thread_local! {
    pub(crate) static AFTER_SEAL: std::cell::RefCell<Option<SealHook>> = const { std::cell::RefCell::new(None) };
}

fn seal_err(e: mini_seal::SealError) -> MiniError {
    MiniError::new(ErrorCode::Internal, format!("could not seal a value: {e}"))
        .with_detail(json!({ "reason": e.code() }))
}

impl Protection {
    pub fn off() -> Self {
        Self {
            state: RwLock::new(State::Off),
            docs: DocsCache::default(),
            history: HistoryIndexCache::default(),
        }
    }
    pub fn locked(reason: &str) -> Self {
        Self {
            state: RwLock::new(State::Locked(reason.to_string())),
            docs: DocsCache::default(),
            history: HistoryIndexCache::default(),
        }
    }
    /// Every lifecycle change (lock, unlock, key install) also resets the docs cache and the history index, under
    /// the same write lock: once this returns no index built under the old state is cached or can be published,
    /// and the displaced indexes are closed (after the lock is released, before this returns).
    fn set(&self, s: State) {
        let displaced = {
            let mut state = self.state.write().unwrap_or_else(|p| p.into_inner());
            *state = s;
            (self.docs.reset(), self.history.reset())
        };
        drop(displaced);
    }
    pub(crate) fn docs(&self) -> &DocsCache {
        &self.docs
    }
    pub(crate) fn history_index(&self) -> &HistoryIndexCache {
        &self.history
    }

    /// Capture before preparing a write. Like the index, prepared ciphertext belongs to this key generation.
    pub(crate) fn write_epoch(&self) -> u64 {
        self.docs.epoch()
    }

    /// True iff all four sealed key domains (`kv`, `activity`, `requests`, `history`) are actively sealing writes.
    #[inline]
    pub(crate) fn all_stores_ready(&self) -> bool {
        let state = self.state.read().unwrap_or_else(|p| p.into_inner());
        matches!(
            &*state,
            State::Ready(m)
                if m.kv.is_some()
                    && m.activity.is_some()
                    && m.requests.is_some()
                    && m.history.is_some()
        )
    }

    /// Hold the generation stable through commit. Acquire after the SQLite writer and after any sealing or reads.
    pub(crate) fn write_guard(&self, epoch: u64) -> MiniResult<WriteGuard<'_>> {
        let state = self.state.read().unwrap_or_else(|p| p.into_inner());
        if let State::Locked(reason) = &*state {
            return Err(locked_error(reason));
        }
        if self.write_epoch() != epoch {
            return Err(MiniError::new(ErrorCode::Conflict, "The data keys changed. Retry the write.")
                .with_detail(json!({ "reason": "protection_changed" })));
        }
        Ok(WriteGuard { _state: state })
    }

    /// The gate every docs operation starts with. Locked: the locked error, whatever the stored values are
    /// (legacy plaintext included).
    pub(crate) fn docs_gate(&self) -> MiniResult<DocsGate<'_>> {
        let state = self.state.read().unwrap_or_else(|p| p.into_inner());
        let sealer = match &*state {
            State::Locked(r) => return Err(locked_error(r)),
            State::Off => None,
            State::Ready(m) => Some(
                m.get("kv")
                    .cloned()
                    .ok_or_else(|| MiniError::internal("no key for this store"))?,
            ),
        };
        // Read under the state lock: the epoch only moves under its write lock, so key and epoch agree.
        let epoch = self.docs.epoch();
        Ok(DocsGate {
            protection: self,
            epoch,
            sealer,
        })
    }
    pub fn set_locked(&self, reason: &str) {
        self.set(State::Locked(reason.to_string()));
    }
    pub fn lock(&self) {
        self.set_locked("locked");
    }
    /// Monotonic lifecycle epoch bumped on every lock, unlock, key install, or key rotation.
    #[inline]
    pub(crate) fn lifecycle_epoch(&self) -> u64 {
        self.docs.epoch()
    }
    /// Take the data keys of an unlocked keyring (also after a data-key rotation).
    pub fn install(&self, u: &Unlocked) -> MiniResult<()> {
        let mut sealers = ReadySealers::default();
        for s in STORES {
            if let Ok(sl) = u.sealer(s) {
                sealers.set(s, Arc::new(sl));
            }
        }
        if sealers.is_empty() {
            return Err(MiniError::internal(
                "the key file has none of the expected stores",
            ));
        }
        self.set(State::Ready(sealers));
        Ok(())
    }
    pub fn is_ready(&self) -> bool {
        matches!(
            *self.state.read().unwrap_or_else(|p| p.into_inner()),
            State::Ready(_)
        )
    }
    pub fn is_off(&self) -> bool {
        matches!(
            *self.state.read().unwrap_or_else(|p| p.into_inner()),
            State::Off
        )
    }
    /// `off`, `locked` or `ready`.
    pub fn name(&self) -> &'static str {
        match *self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Off => "off",
            State::Locked(_) => "locked",
            State::Ready(_) => "ready",
        }
    }
    pub fn lock_reason(&self) -> Option<String> {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Locked(r) => Some(r.clone()),
            _ => None,
        }
    }
    /// The active key id of a store while ready.
    pub fn active_kid(&self, store: &str) -> Option<u32> {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Ready(m) => m.get(store).map(|s| s.active_kid().0),
            _ => None,
        }
    }
    pub(crate) fn sealer(&self, store: &str) -> MiniResult<Option<Arc<XChaChaSealer>>> {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Off => Ok(None),
            State::Locked(r) => Err(locked_error(r)),
            State::Ready(m) => m
                .get(store)
                .cloned()
                .map(Some)
                .ok_or_else(|| MiniError::internal("no key for this store")),
        }
    }
    /// Seal for writing. `Off` returns the plaintext.
    pub fn seal(&self, store: &str, aad: &Aad, plain: &str) -> MiniResult<String> {
        let sealed = match self.sealer(store)? {
            None => Ok(plain.to_string()),
            Some(s) => s.seal_text(plain, aad).map_err(seal_err),
        };
        #[cfg(test)]
        if let Some(hook) = AFTER_SEAL.with(|h| h.borrow_mut().take()) {
            hook(self);
        }
        sealed
    }
    /// Zero-AAD-allocation seal using a borrowed [`AadRef`].
    pub(crate) fn seal_ref(&self, store: &str, aad: AadRef<'_>, plain: &str) -> MiniResult<String> {
        let sealed = match self.sealer(store)? {
            None => Ok(plain.to_string()),
            Some(s) => s.seal_text_ref(plain, aad).map_err(seal_err),
        };
        #[cfg(test)]
        if let Some(hook) = AFTER_SEAL.with(|h| h.borrow_mut().take()) {
            hook(self);
        }
        sealed
    }
    /// Open for reading into a `String` the caller owns (and must treat as personal content). Legacy plaintext
    /// passes through; a sealed value needs the key. Prefer [`Protection::open_with`] when the text is only parsed
    /// or searched, so no unwiped copy of it is left behind.
    pub fn open(&self, store: &str, aad: &Aad, stored: &str) -> MiniResult<String> {
        Ok(match self.unseal(store, aad, stored)? {
            Some(plain) => plain.as_str().to_owned(),
            None => stored.to_owned(),
        })
    }
    /// Hand the plaintext to `f`. A sealed value's plaintext lives only in a buffer that is zeroized when `f`
    /// returns; legacy plaintext is passed through as stored.
    pub fn open_with<R>(
        &self,
        store: &str,
        aad: &Aad,
        stored: &str,
        f: impl FnOnce(&str) -> MiniResult<R>,
    ) -> MiniResult<R> {
        match self.unseal(store, aad, stored)? {
            Some(plain) => f(&plain),
            None => f(stored),
        }
    }
    /// Zero-AAD-allocation variant of [`Protection::open_with`]: for `<= 2 KiB` sealed values, unseals
    /// directly onto the stack and hands `&str` to `f` with zero heap allocations for plaintext or AAD.
    #[inline]
    pub(crate) fn open_with_ref<R>(
        &self,
        store: &str,
        aad: AadRef<'_>,
        stored: &str,
        f: impl FnOnce(&str) -> MiniResult<R>,
    ) -> MiniResult<R> {
        if !stored.starts_with(TEXT_PREFIX) {
            return f(stored);
        }
        let sealer = match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Ready(m) => m
                .get(store)
                .cloned()
                .ok_or_else(|| MiniError::internal("no key for this store"))?,
            State::Locked(r) => return Err(no_key_err(stored, r)),
            State::Off => return Err(no_key_err(stored, "off")),
        };
        sealer
            .open_text_ref_with(stored, aad, f)
            .map_err(open_err)?
    }
    /// The plaintext of a sealed value, in a buffer that wipes itself on drop; `None` when `stored` is legacy plaintext.
    fn unseal(
        &self,
        store: &str,
        aad: &Aad,
        stored: &str,
    ) -> MiniResult<Option<impl std::ops::Deref<Target = String>>> {
        // Fast O(1) prefix check avoids base64-decoding plain values or decoding sealed values twice.
        if !stored.starts_with(TEXT_PREFIX) {
            return Ok(None);
        }
        let sealer = match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Ready(m) => m
                .get(store)
                .cloned()
                .ok_or_else(|| MiniError::internal("no key for this store"))?,
            State::Locked(r) => return Err(no_key_err(stored, r)),
            State::Off => return Err(no_key_err(stored, "off")),
        };
        // Kept inside its `Zeroizing` buffer: moving the `String` out (as before) left the plaintext unwiped.
        sealer.open_text(stored, aad).map(Some).map_err(open_err)
    }
    /// Snapshot the sealer state once for a batch read loop, avoiding per-row `RwLock` and `Arc` clone overhead.
    pub(crate) fn batch_opener(&self, store: &str) -> BatchOpener {
        match &*self.state.read().unwrap_or_else(|p| p.into_inner()) {
            State::Off => BatchOpener(OpenerState::Off),
            State::Locked(r) => BatchOpener(OpenerState::Locked(r.clone())),
            State::Ready(m) => match m.get(store) {
                Some(s) => BatchOpener(OpenerState::Ready(s.clone())),
                None => BatchOpener(OpenerState::Missing),
            },
        }
    }
    /// Whether a stored value is sealed at all.
    pub fn is_sealed_value(stored: &str) -> bool {
        !matches!(classify_text(stored), Classification::Plain)
    }
}

enum OpenerState {
    Off,
    Locked(String),
    Missing,
    Ready(Arc<XChaChaSealer>),
}

/// Hoisted per-store sealer snapshot for batch reads (`history_read_all`, `kv_get_many`, `kv_get_prefix`, etc.).
pub(crate) struct BatchOpener(OpenerState);

impl BatchOpener {
    #[inline]
    pub(crate) fn open(&self, aad: &Aad, stored: &str) -> MiniResult<String> {
        if !stored.starts_with(TEXT_PREFIX) {
            return Ok(stored.to_owned());
        }
        match &self.0 {
            OpenerState::Ready(sealer) => {
                let plain = sealer.open_text(stored, aad).map_err(open_err)?;
                Ok(plain.as_str().to_owned())
            }
            OpenerState::Locked(r) => Err(no_key_err(stored, r)),
            OpenerState::Off => Err(no_key_err(stored, "off")),
            OpenerState::Missing => Err(MiniError::internal("no key for this store")),
        }
    }

    #[inline]
    #[allow(dead_code)]
    pub(crate) fn open_with<R>(
        &self,
        aad: &Aad,
        stored: &str,
        f: impl FnOnce(&str) -> MiniResult<R>,
    ) -> MiniResult<R> {
        if !stored.starts_with(TEXT_PREFIX) {
            return f(stored);
        }
        match &self.0 {
            OpenerState::Ready(sealer) => {
                let plain = sealer.open_text(stored, aad).map_err(open_err)?;
                f(&plain)
            }
            OpenerState::Locked(r) => Err(no_key_err(stored, r)),
            OpenerState::Off => Err(no_key_err(stored, "off")),
            OpenerState::Missing => Err(MiniError::internal("no key for this store")),
        }
    }

    /// Zero-AAD-allocation, zero-String-allocation batch unseal for `<= 2 KiB` values.
    #[inline]
    pub(crate) fn open_with_ref<R>(
        &self,
        aad: AadRef<'_>,
        stored: &str,
        f: impl FnOnce(&str) -> MiniResult<R>,
    ) -> MiniResult<R> {
        if !stored.starts_with(TEXT_PREFIX) {
            return f(stored);
        }
        match &self.0 {
            OpenerState::Ready(sealer) => sealer
                .open_text_ref_with(stored, aad, f)
                .map_err(open_err)?,
            OpenerState::Locked(r) => Err(no_key_err(stored, r)),
            OpenerState::Off => Err(no_key_err(stored, "off")),
            OpenerState::Missing => Err(MiniError::internal("no key for this store")),
        }
    }
}

