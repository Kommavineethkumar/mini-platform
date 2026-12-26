//! Bounded, sharded, epoch-coherent in-memory read-through cache for `Store::kv_get`.
//!
//! Keeps hot KV reads (and negative lookups) off SQLite and ChaCha20Poly1305 unsealing
//! while respecting strict memory budgets (<= 8 MiB total, 0 B when idle) and instant
//! invalidation on writes, namespace deletes, or `Protection` lock/key-rotation epochs.
//!
//! This process's writes call an `invalidate_*` hook before releasing the writer lock. A commit by another
//! connection to the same file (a second process, a tool) calls none, so `Store` verifies external commits
//! (via lock-free WAL `-shm` header probing + `PRAGMA data_version` fallback) and passes any moved
//! `data_version` to [`KvCache::observe_external`], which clears the cache before the lookup proceeds.

use serde_json::Value;
use std::borrow::Borrow;
use std::collections::{HashMap, VecDeque};
use std::hash::{BuildHasherDefault, Hash, Hasher};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

const SHARDS: usize = 16;
const MAX_SHARD_ENTRIES: usize = 512;
const MAX_SHARD_BYTES: usize = 512 * 1024; // 16 * 512 KiB = 8 MiB total cap
const MAX_VALUE_EST_BYTES: usize = 64 * 1024;

/// Fast non-cryptographic 64-bit word-at-a-time mixer for internal bounded KV cache shards.
#[derive(Default)]
struct FxHasher(u64);

const FX_K: u64 = 0x517cc1b727220a95;

impl FxHasher {
    #[inline]
    fn mix_u64(&mut self, word: u64) {
        self.0 = (self.0.rotate_left(5) ^ word).wrapping_mul(FX_K);
    }
}

impl Hasher for FxHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let (chunks, rem) = bytes.as_chunks::<8>();
        for &chunk in chunks {
            self.mix_u64(u64::from_ne_bytes(chunk));
        }
        if !rem.is_empty() {
            let mut tail = [0u8; 8];
            tail[..rem.len()].copy_from_slice(rem);
            self.mix_u64(u64::from_ne_bytes(tail));
        }
    }

    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.mix_u64(u64::from(i));
    }

    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.mix_u64(i as u64);
    }

    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

type BuildFxHasher = BuildHasherDefault<FxHasher>;

trait KvKeyRef {
    fn pair(&self) -> (&str, &str);
}

impl Hash for dyn KvKeyRef + '_ {
    #[inline]
    fn hash<H: Hasher>(&self, state: &mut H) {
        let (ns, k) = self.pair();
        state.write(ns.as_bytes());
        state.write_u8(0xff);
        state.write(k.as_bytes());
    }
}

impl PartialEq for dyn KvKeyRef + '_ {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.pair() == other.pair()
    }
}

impl Eq for dyn KvKeyRef + '_ {}

/// Single-allocation packed `(namespace, key)` so lookups stay L1-resident and FIFO eviction clones in O(1).
#[derive(Clone, Debug)]
struct KvKey {
    buf: Arc<str>,
    ns_len: u32,
}

impl KvKey {
    fn new(ns: &str, key: &str) -> Self {
        let mut s = String::with_capacity(ns.len() + key.len());
        s.push_str(ns);
        s.push_str(key);
        Self {
            buf: Arc::from(s),
            ns_len: ns.len() as u32,
        }
    }

    #[inline]
    fn ns(&self) -> &str {
        &self.buf[..self.ns_len as usize]
    }
}

impl PartialEq for KvKey {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.ns_len == other.ns_len && *self.buf == *other.buf
    }
}

impl Eq for KvKey {}

impl KvKeyRef for KvKey {
    #[inline]
    fn pair(&self) -> (&str, &str) {
        let split = self.ns_len as usize;
        (&self.buf[..split], &self.buf[split..])
    }
}

impl Hash for KvKey {
    #[inline]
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
    let mut h = FxHasher::default();
    h.write(ns.as_bytes());
    h.write_u8(0xff);
    h.write(key.as_bytes());
    let v = h.finish();
    ((v >> 32) as usize ^ v as usize) & (SHARDS - 1)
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
    map: HashMap<KvKey, Entry, BuildFxHasher>,
    /// O(1) FIFO eviction ring; stale ticks from updates/invalidations are skipped lazily on pop.
    fifo: VecDeque<(u64, KvKey)>,
}

impl Shard {
    #[inline]
    fn sync_epoch(&mut self, prot_epoch: u64, clear_epoch: u64) {
        if self.prot_epoch != prot_epoch || self.clear_epoch != clear_epoch {
            self.map.clear();
            self.fifo.clear();
            self.bytes = 0;
            self.prot_epoch = prot_epoch;
            self.clear_epoch = clear_epoch;
        }
    }

    fn insert(
        &mut self,
        prot_epoch: u64,
        clear_epoch: u64,
        ns: &str,
        key: &str,
        value: Option<Arc<Value>>,
        est_bytes: usize,
    ) {
        self.sync_epoch(prot_epoch, clear_epoch);
        let entry_bytes = ns.len() + key.len() + est_bytes + 64;
        if entry_bytes > MAX_VALUE_EST_BYTES + 1024 {
            return;
        }
        let lookup = KvLookup(ns, key);
        if let Some(old) = self.map.remove(&lookup as &dyn KvKeyRef) {
            self.bytes = self.bytes.saturating_sub(old.est_bytes);
        }
        // Evict oldest live entries in O(1) amortized time if over budget.
        while (self.map.len() >= MAX_SHARD_ENTRIES || self.bytes + entry_bytes > MAX_SHARD_BYTES)
            && !self.map.is_empty()
        {
            let mut evicted = false;
            while let Some((tick, oldest)) = self.fifo.pop_front() {
                let is_live = self.map.get(&oldest).is_some_and(|e| e.tick == tick);
                if is_live {
                    if let Some(removed) = self.map.remove(&oldest) {
                        self.bytes = self.bytes.saturating_sub(removed.est_bytes);
                        evicted = true;
                        break;
                    }
                }
            }
            if !evicted {
                // Defensive fallback if queue was somehow drained ahead of map.
                self.map.clear();
                self.fifo.clear();
                self.bytes = 0;
                break;
            }
        }
        self.tick = self.tick.wrapping_add(1);
        let tick = self.tick;
        let k = KvKey::new(ns, key);
        self.fifo.push_back((tick, k.clone()));
        self.bytes = self.bytes.saturating_add(entry_bytes);
        self.map.insert(k, Entry { value, est_bytes: entry_bytes, tick });
        // Compact stale tombstones if repeated overwrites inflated the ring past 4x live count.
        if self.fifo.len() > MAX_SHARD_ENTRIES * 4 {
            self.fifo.retain(|(t, key)| self.map.get(key).is_some_and(|e| e.tick == *t));
        }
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
    /// Returns `true` when `version` moved since the last observation.
    #[inline]
    pub(crate) fn observe_external(&self, version: i64) -> bool {
        if self.external.load(Ordering::Acquire) != version {
            self.clear_all();
            self.external.store(version, Ordering::Release);
            true
        } else {
            false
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

    /// Resolve every key in `keys` purely from cache; returns `None` immediately on the first miss.
    pub(crate) fn get_many_all_cached(
        &self,
        prot_epoch: u64,
        ns: &str,
        keys: &[&str],
    ) -> Option<serde_json::Map<String, Value>> {
        let clear_epoch = self.clear_epoch.load(Ordering::Acquire);
        let mut out = serde_json::Map::with_capacity(keys.len());
        for &key in keys {
            let shard = self.shards[shard_index(ns, key)].read().ok()?;
            if shard.prot_epoch != prot_epoch || shard.clear_epoch != clear_epoch {
                return None;
            }
            let lookup = KvLookup(ns, key);
            let entry = shard.map.get(&lookup as &dyn KvKeyRef)?;
            if let Some(val) = &entry.value {
                out.insert(key.to_owned(), (**val).clone());
            }
        }
        Some(out)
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

    /// Batch-invalidate multiple keys in one namespace with a single `write_seq` increment.
    pub(crate) fn invalidate_keys<'a>(&self, ns: &str, keys: impl IntoIterator<Item = &'a str>) {
        self.write_seq.fetch_add(1, Ordering::AcqRel);
        let mut buckets: [Vec<&'a str>; SHARDS] = std::array::from_fn(|_| Vec::new());
        let mut mask: u16 = 0;
        for key in keys {
            let idx = shard_index(ns, key);
            buckets[idx].push(key);
            mask |= 1u16 << idx;
        }
        while mask != 0 {
            let idx = mask.trailing_zeros() as usize;
            mask &= mask - 1;
            if let Ok(mut shard) = self.shards[idx].write() {
                if shard.map.is_empty() {
                    continue;
                }
                for key in &buckets[idx] {
                    let lookup = KvLookup(ns, key);
                    if let Some(removed) = shard.map.remove(&lookup as &dyn KvKeyRef) {
                        shard.bytes = shard.bytes.saturating_sub(removed.est_bytes);
                    }
                }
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
                    if k.ns().starts_with(prefix) {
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
