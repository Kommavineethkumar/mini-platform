//! 64-shard, revision- and epoch-coherent token cache keyed by raw 32-byte SHA-256 digest.
//!
//! Eliminates:
//! - the 512-entry global wipe cliff under >512 concurrent connections,
//! - per-request hex encoding + heap `String` allocation on cache hits,
//! - per-request deep cloning of `Caller` (`Arc<Caller>` hit path),
//! - global `RwLock` contention across concurrent connections.

use crate::auth::Caller;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

const SHARDS: usize = 64;
/// Up to 64 * 1,024 = 65,536 active cached tokens; 0 bytes allocated when idle.
const MAX_SHARD_ENTRIES: usize = 1024;

/// Identity hasher for already-uniform 32-byte SHA-256 digests (avoids SipHash with zero DoS risk).
#[derive(Default)]
struct DigestIdentityHasher(u64);

impl Hasher for DigestIdentityHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        if bytes.len() >= 8 {
            // Use bytes 8..16 (independent from byte 0 used for shard selection).
            let off = if bytes.len() >= 16 { 8 } else { 0 };
            self.0 = u64::from_ne_bytes(bytes[off..off + 8].try_into().unwrap_or([0; 8]));
        }
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

#[derive(Clone)]
struct Entry {
    caller: Arc<Caller>,
    expires_at: Option<i64>,
    cached_at: Instant,
}

#[derive(Default)]
struct Shard {
    token_rev: u64,
    relay_epoch: u64,
    map: HashMap<[u8; 32], Entry, BuildHasherDefault<DigestIdentityHasher>>,
}

impl Shard {
    #[inline]
    fn sync_stamp(&mut self, token_rev: u64, relay_epoch: u64) {
        if self.token_rev != token_rev || self.relay_epoch != relay_epoch {
            self.map.clear();
            self.token_rev = token_rev;
            self.relay_epoch = relay_epoch;
        }
    }
}

pub struct TokenCache {
    shards: [RwLock<Shard>; SHARDS],
}

impl Default for TokenCache {
    fn default() -> Self {
        Self {
            shards: std::array::from_fn(|_| RwLock::new(Shard::default())),
        }
    }
}

#[inline]
fn shard_of(digest: &[u8; 32]) -> usize {
    (digest[0] as usize) & (SHARDS - 1)
}

impl TokenCache {
    /// Look up a token by its raw 32-byte SHA-256 digest with zero heap allocations.
    #[inline]
    pub fn get(
        &self,
        digest: &[u8; 32],
        token_rev: u64,
        relay_epoch: u64,
        ttl: Duration,
    ) -> Option<Arc<Caller>> {
        let shard = self.shards[shard_of(digest)].read().ok()?;
        if shard.token_rev != token_rev || shard.relay_epoch != relay_epoch {
            return None;
        }
        let entry = shard.map.get(digest)?;
        if entry.cached_at.elapsed() >= ttl {
            return None;
        }
        if let Some(exp) = entry.expires_at {
            if mini_contract::now_ms() >= exp {
                return None;
            }
        }
        Some(Arc::clone(&entry.caller))
    }

    /// Fast liveness check without cloning `Arc<Caller>`.
    #[inline]
    pub fn is_live(
        &self,
        digest: &[u8; 32],
        token_rev: u64,
        relay_epoch: u64,
        ttl: Duration,
    ) -> bool {
        let Ok(shard) = self.shards[shard_of(digest)].read() else {
            return false;
        };
        if shard.token_rev != token_rev || shard.relay_epoch != relay_epoch {
            return false;
        }
        let Some(entry) = shard.map.get(digest) else {
            return false;
        };
        entry.cached_at.elapsed() < ttl
            && entry.expires_at.is_none_or(|exp| mini_contract::now_ms() < exp)
    }

    pub fn insert(
        &self,
        digest: [u8; 32],
        token_rev: u64,
        relay_epoch: u64,
        caller: Arc<Caller>,
        expires_at: Option<i64>,
        ttl: Duration,
    ) {
        let Ok(mut shard) = self.shards[shard_of(&digest)].write() else {
            return;
        };
        shard.sync_stamp(token_rev, relay_epoch);
        if shard.map.len() >= MAX_SHARD_ENTRIES && !shard.map.contains_key(&digest) {
            let now = Instant::now();
            shard.map.retain(|_, e| now.saturating_duration_since(e.cached_at) < ttl);
            if shard.map.len() >= MAX_SHARD_ENTRIES {
                // Evict ~1/4 of entries instead of wiping the whole shard.
                let drop_n = MAX_SHARD_ENTRIES / 4;
                let keys: Vec<[u8; 32]> = shard.map.keys().take(drop_n).copied().collect();
                for k in keys {
                    shard.map.remove(&k);
                }
            }
        }
        shard.map.insert(
            digest,
            Entry {
                caller,
                expires_at,
                cached_at: Instant::now(),
            },
        );
    }
}
