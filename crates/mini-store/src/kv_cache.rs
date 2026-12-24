//! Bounded, sharded, epoch-coherent in-memory read-through cache for `Store::kv_get`.
//!
//! Keeps hot KV reads (and negative lookups) off SQLite and ChaCha20Poly1305 unsealing
//! while respecting strict memory budgets (<= 8 MiB total, 0 B when idle) and instant
//! invalidation on writes, namespace deletes, or `Protection` lock/key-rotation epochs.
//!
//! This process's writes call an `invalidate_*` hook after their commit. A commit by another connection to the
//! same file (a second process, a tool) calls none, so `Store` hands the writer's `PRAGMA data_version` to
//! [`KvCache::observe_external`] before every lookup, and a moved version empties the cache first.

use serde_json::Value;
use std::borrow::Borrow;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

const SHARDS: usize = 16;
const MAX_SHARD_ENTRIES: usize = 512;
const MAX_SHARD_BYTES: usize = 512 * 1024; // 16 * 512 KiB = 8 MiB total cap
const MAX_VALUE_EST_BYTES: usize = 64 * 1024;

trait KvKeyRef {
    fn pair(&self) -> (&str, &str);
}

impl Hash for dyn KvKeyRef + '_ {
    fn hash<H: Hasher>(&self, state: &mut H) {
        let (ns, k) = self.pair();
        ns.hash(state);
        0xffu8.hash(state);
        k.hash(state);
    }
}

impl PartialEq for dyn KvKeyRef + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.pair() == other.pair()
    }
}

impl Eq for dyn KvKeyRef + '_ {}

#[derive(Clone, Debug, PartialEq, Eq)]
struct KvKey(Box<str>, Box<str>);

impl KvKeyRef for KvKey {
    #[inline]
    fn pair(&self) -> (&str, &str) {
        (&self.0, &self.1)
    }
}

impl Hash for KvKey {
    fn hash<H: Hasher>(&self, state: &mut H) {
        (self as &dyn KvKeyRef).hash(state);
    }
}

impl<'a> Borrow<dyn KvKeyRef + 'a> for KvKey {
    #[inline]
    fn borrow(&self) -> &(dyn KvKeyRef + 'a) {
        self
    }
}

struct KvLookup<'a>(&'a str, &'a str);

impl KvKeyRef for KvLookup<'_> {
    #[inline]
    fn pair(&self) -> (&str, &str) {
        (self.0, self.1)
    }
}

#[inline]
fn shard_index(ns: &str, key: &str) -> usize {
    // Fast FNV-1a 64-bit mix over (ns, key).
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in ns.as_bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    h ^= 0xff;
    h = h.wrapping_mul(0x100000001b3);
    for &b in key.as_bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    ((h >> 32) as usize ^ h as usize) & (SHARDS - 1)
}

#[derive(Clone)]
struct Entry {
    value: Option<Arc<Value>>,
    est_bytes: usize,
    tick: u64,
}

#[derive(Default)]
struct Shard {
    prot_epoch: u64,
    clear_epoch: u64,
    bytes: usize,
    tick: u64,
    map: HashMap<KvKey, Entry>,
}

impl Shard {
    fn sync_epoch(&mut self, prot_epoch: u64, clear_epoch: u64) {
        if self.prot_epoch != prot_epoch || self.clear_epoch != clear_epoch {
            self.map.clear();
            self.bytes = 0;
            self.prot_epoch = prot_epoch;
            self.clear_epoch = clear_epoch;
        }
    }

    fn insert(&mut self, prot_epoch: u64, clear_epoch: u64, ns: &str, key: &str, value: Option<Arc<Value>>, est_bytes: usize) {
        self.sync_epoch(prot_epoch, clear_epoch);
        let entry_bytes = ns.len() + key.len() + est_bytes + 64;
        if entry_bytes > MAX_VALUE_EST_BYTES + 1024 {
            return;
        }
        let k = KvKey(ns.into(), key.into());
        if let Some(old) = self.map.remove(&k) {
            self.bytes = self.bytes.saturating_sub(old.est_bytes);
        }
        // Evict oldest entries if over budget.
        while (self.map.len() >= MAX_SHARD_ENTRIES || self.bytes + entry_bytes > MAX_SHARD_BYTES) && !self.map.is_empty() {
            let Some(oldest) = self.map.iter().min_by_key(|(_, e)| e.tick).map(|(k, _)| k.clone()) else {
                break;
            };
            if let Some(removed) = self.map.remove(&oldest) {
                self.bytes = self.bytes.saturating_sub(removed.est_bytes);
            }
        }
        self.tick = self.tick.wrapping_add(1);
        let tick = self.tick;
        self.bytes = self.bytes.saturating_add(entry_bytes);
        self.map.insert(k, Entry { value, est_bytes: entry_bytes, tick });
    }
}

pub(crate) struct KvCache {
    clear_epoch: AtomicU64,
    write_seq: AtomicU64,
    /// The writer's `data_version` the entries were last checked against.
    external: AtomicI64,
    shards: [RwLock<Shard>; SHARDS],
}

impl Default for KvCache {
    fn default() -> Self {
        Self {
            clear_epoch: AtomicU64::new(0),
            write_seq: AtomicU64::new(0),
            // No real version is negative: the first lookup always counts as moved.
            external: AtomicI64::new(-1),
            shards: std::array::from_fn(|_| RwLock::new(Shard::default())),
        }
    }
}

impl KvCache {
    #[inline]
    pub(crate) fn write_seq(&self) -> u64 {
        self.write_seq.load(Ordering::Acquire)
    }

    /// Forget everything once the writer's `data_version` moved: another connection committed, and no hook saw what
    /// it changed. The clear comes before the store, so nobody can match the new version against old entries.
    #[inline]
    pub(crate) fn observe_external(&self, version: i64) {
        if self.external.load(Ordering::Acquire) != version {
            self.clear_all();
            self.external.store(version, Ordering::Release);
        }
    }

    /// Look up `(ns, key)` with zero heap allocation.
    /// Returns `Some(None)` on cached negative lookup, `Some(Some(val))` on cached hit, `None` on cache miss.
    #[inline]
    pub(crate) fn get(&self, prot_epoch: u64, ns: &str, key: &str) -> Option<Option<Arc<Value>>> {
        let clear_epoch = self.clear_epoch.load(Ordering::Acquire);
        let shard = self.shards[shard_index(ns, key)].read().ok()?;
        if shard.prot_epoch != prot_epoch || shard.clear_epoch != clear_epoch {
            return None;
        }
        let lookup = KvLookup(ns, key);
        shard.map.get(&lookup as &dyn KvKeyRef).map(|e| e.value.clone())
    }

    pub(crate) fn put_if_unmodified(
        &self,
        prot_epoch: u64,
        expected_write_seq: u64,
        ns: &str,
        key: &str,
        value: Option<Arc<Value>>,
        raw_len: usize,
    ) {
        if raw_len > MAX_VALUE_EST_BYTES || self.write_seq.load(Ordering::Acquire) != expected_write_seq {
            return;
        }
        let clear_epoch = self.clear_epoch.load(Ordering::Acquire);
        if let Ok(mut shard) = self.shards[shard_index(ns, key)].write() {
            if self.write_seq.load(Ordering::Acquire) == expected_write_seq {
                shard.insert(prot_epoch, clear_epoch, ns, key, value, raw_len);
            }
        }
    }

    #[inline]
    pub(crate) fn invalidate_key(&self, ns: &str, key: &str) {
        self.write_seq.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut shard) = self.shards[shard_index(ns, key)].write() {
            let lookup = KvLookup(ns, key);
            if let Some(removed) = shard.map.remove(&lookup as &dyn KvKeyRef) {
                shard.bytes = shard.bytes.saturating_sub(removed.est_bytes);
            }
        }
    }

    pub(crate) fn invalidate_namespace_prefix(&self, prefix: &str) {
        self.write_seq.fetch_add(1, Ordering::AcqRel);
        if prefix.is_empty() {
            self.clear_epoch.fetch_add(1, Ordering::Release);
            return;
        }
        for lock in &self.shards {
            if let Ok(mut shard) = lock.write() {
                if shard.map.is_empty() {
                    continue;
                }
                let mut freed = 0usize;
                shard.map.retain(|k, v| {
                    if k.0.starts_with(prefix) {
                        freed = freed.saturating_add(v.est_bytes);
                        false
                    } else {
                        true
                    }
                });
                shard.bytes = shard.bytes.saturating_sub(freed);
            }
        }
    }

    /// Lock-free O(1) invalidation of all shards.
    #[inline]
    pub(crate) fn clear_all(&self) {
        self.write_seq.fetch_add(1, Ordering::AcqRel);
        self.clear_epoch.fetch_add(1, Ordering::Release);
    }
}
