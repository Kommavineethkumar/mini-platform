//! Edge/federation event fan-out hub for Mini Portal.
//!
//! Starts in [`ScaleTier::Direct`] with zero per-uplink allocation and transitions to
//! [`ScaleTier::Edge`] once an uplink subscribes. Only uplinks that have been activated allocate a
//! bounded frame ring; inactive uplinks consume zero memory.

use axum::body::Bytes;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

/// Maximum number of federated edge uplinks addressed by `u8` id.
pub const MAX_UPLINKS: usize = 256;

/// Bounded per-uplink frame queue capacity; older frames drop on overflow so slow uplinks never grow RAM.
const UPLINK_RING_CAP: usize = 1024;

/// Automatic fan-out mode selected from live uplink subscriptions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum ScaleTier {
    /// Local portal with no active edge uplinks.
    Direct = 0,
    /// One or more federated edge uplinks subscribed to scopes.
    Edge = 1,
}

impl ScaleTier {
    #[inline]
    fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Direct,
            _ => Self::Edge,
        }
    }
}

/// Fast non-cryptographic hasher for internal portal maps (org/scope keys).
#[derive(Default)]
pub(crate) struct FxHasher(u64);

impl std::hash::Hasher for FxHasher {
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut h = self.0;
        for &b in bytes {
            h = (h.rotate_left(5) ^ (b as u64)).wrapping_mul(0x517c_c1b7_2722_0a95);
        }
        self.0 = h;
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn write_u16(&mut self, i: u16) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.write_u64(i as u64);
    }
}

#[derive(Clone, Default)]
pub(crate) struct BuildFxHasher;

impl std::hash::BuildHasher for BuildFxHasher {
    type Hasher = FxHasher;
    #[inline]
    fn build_hasher(&self) -> FxHasher {
        FxHasher(0)
    }
}

pub(crate) type FxMap<K, V> = HashMap<K, V, BuildFxHasher>;

/// One serialized SSE frame queued for an edge uplink.
#[derive(Clone, Debug)]
pub struct UplinkFrame {
    pub scope_id: u64,
    pub seq: u64,
    pub bytes: Bytes,
}

/// Bounded per-uplink delivery queue, allocated lazily on first subscription.
pub struct UplinkChannel {
    pub uplink_id: u8,
    active: AtomicBool,
    delivered: AtomicU64,
    dropped: AtomicU64,
    ring: Mutex<VecDeque<UplinkFrame>>,
}

impl UplinkChannel {
    fn new(uplink_id: u8) -> Self {
        Self {
            uplink_id,
            active: AtomicBool::new(true),
            delivered: AtomicU64::new(0),
            dropped: AtomicU64::new(0),
            ring: Mutex::new(VecDeque::with_capacity(64)),
        }
    }

    fn push(&self, scope_id: u64, seq: u64, bytes: Bytes) {
        let mut q = self.ring.lock().unwrap_or_else(|e| e.into_inner());
        if q.len() >= UPLINK_RING_CAP {
            q.pop_front();
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
        q.push_back(UplinkFrame { scope_id, seq, bytes });
        self.delivered.fetch_add(1, Ordering::Relaxed);
    }

    /// Total frames accepted for this uplink since creation.
    #[inline]
    pub fn delivered_count(&self) -> u64 {
        self.delivered.load(Ordering::Relaxed)
    }

    /// Total frames dropped due to ring overflow.
    #[inline]
    pub fn dropped_count(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }

    /// Drains all currently queued frames in FIFO order.
    pub fn drain_all(&self) -> Vec<UplinkFrame> {
        let mut q = self.ring.lock().unwrap_or_else(|e| e.into_inner());
        q.drain(..).collect()
    }
}

#[derive(Default)]
struct ScopeIndex {
    next_id: u64,
    by_name: FxMap<String, u64>,
    /// Per-scope sorted list of subscribed uplink ids.
    uplinks_by_scope: FxMap<u64, Vec<u8>>,
}

/// Lightweight scope-to-uplink routing hub attached lazily to [`crate::events::EventHub`].
pub struct AdaptiveScaleHub {
    tier: AtomicU8,
    uplinks: Box<[OnceLock<Arc<UplinkChannel>>; MAX_UPLINKS]>,
    active_uplink_count: AtomicUsize,
    scopes: RwLock<ScopeIndex>,
}

impl Default for AdaptiveScaleHub {
    fn default() -> Self {
        Self::new()
    }
}

impl AdaptiveScaleHub {
    /// Creates a hub in [`ScaleTier::Direct`] with zero allocated uplink channels.
    pub fn new() -> Self {
        let mut uplinks = Vec::with_capacity(MAX_UPLINKS);
        uplinks.resize_with(MAX_UPLINKS, OnceLock::new);
        Self {
            tier: AtomicU8::new(ScaleTier::Direct as u8),
            uplinks: uplinks.into_boxed_slice().try_into().ok().unwrap(),
            active_uplink_count: AtomicUsize::new(0),
            scopes: RwLock::new(ScopeIndex {
                next_id: 1,
                by_name: HashMap::with_hasher(BuildFxHasher),
                uplinks_by_scope: HashMap::with_hasher(BuildFxHasher),
            }),
        }
    }

    /// Current operating tier (`Direct` when idle, `Edge` once any uplink subscribes).
    #[inline]
    pub fn tier(&self) -> ScaleTier {
        ScaleTier::from_u8(self.tier.load(Ordering::Acquire))
    }

    /// Returns the uplink channel if it has been activated, or `None` without allocating.
    #[inline]
    pub fn uplink(&self, uplink_id: u8) -> Option<&Arc<UplinkChannel>> {
        self.uplinks[uplink_id as usize]
            .get()
            .filter(|ch| ch.active.load(Ordering::Acquire))
    }

    #[inline]
    pub fn active_uplink_count(&self) -> usize {
        self.active_uplink_count.load(Ordering::Acquire)
    }

    fn activate_uplink(&self, uplink_id: u8) -> &Arc<UplinkChannel> {
        let mut newly_active = false;
        let ch = self.uplinks[uplink_id as usize].get_or_init(|| {
            newly_active = true;
            Arc::new(UplinkChannel::new(uplink_id))
        });
        if newly_active || !ch.active.swap(true, Ordering::AcqRel) {
            self.active_uplink_count.fetch_add(1, Ordering::AcqRel);
            self.tier.store(ScaleTier::Edge as u8, Ordering::Release);
        }
        ch
    }

    /// Interns a scope key (`"{org}:{kind}"` or `"{org}:{kind}:{target}"`) to a stable numeric id.
    pub fn intern_scope(&self, key: &str) -> u64 {
        {
            let r = self.scopes.read().unwrap_or_else(|e| e.into_inner());
            if let Some(&id) = r.by_name.get(key) {
                return id;
            }
        }
        let mut w = self.scopes.write().unwrap_or_else(|e| e.into_inner());
        if let Some(&id) = w.by_name.get(key) {
            return id;
        }
        let id = w.next_id;
        w.next_id += 1;
        w.by_name.insert(key.to_owned(), id);
        id
    }

    /// Subscribes `uplink_id` to `scope_id`, lazily activating the uplink channel.
    pub fn subscribe_scope_uplink(&self, scope_id: u64, uplink_id: u8) {
        let _ = self.activate_uplink(uplink_id);
        let mut w = self.scopes.write().unwrap_or_else(|e| e.into_inner());
        let list = w.uplinks_by_scope.entry(scope_id).or_default();
        if !list.contains(&uplink_id) {
            list.push(uplink_id);
        }
    }

    /// Unsubscribes `uplink_id` from `scope_id`.
    pub fn unsubscribe_scope_uplink(&self, scope_id: u64, uplink_id: u8) {
        let mut w = self.scopes.write().unwrap_or_else(|e| e.into_inner());
        if let Some(list) = w.uplinks_by_scope.get_mut(&scope_id) {
            list.retain(|&u| u != uplink_id);
            if list.is_empty() {
                w.uplinks_by_scope.remove(&scope_id);
            }
        }
    }

    /// Routes an event lazily to uplinks subscribed to `"{org}:{kind}"` (or `"{org}:{kind}:{target}"`).
    /// `make_frame` is never called if no uplink is subscribed.
    pub fn dispatch_scoped_parts_lazy(
        &self,
        org: &str,
        kind: &str,
        target: &str,
        seq: u64,
        make_frame: impl FnOnce() -> Bytes,
    ) -> usize {
        let (scope_id, targets): (u64, Vec<u8>) = {
            let r = self.scopes.read().unwrap_or_else(|e| e.into_inner());
            if r.by_name.is_empty() {
                return 0;
            }
            let key = if target.is_empty() {
                format!("{org}:{kind}")
            } else {
                format!("{org}:{kind}:{target}")
            };
            let Some(&scope_id) = r.by_name.get(&key) else {
                return 0;
            };
            let Some(list) = r.uplinks_by_scope.get(&scope_id) else {
                return 0;
            };
            if list.is_empty() {
                return 0;
            }
            (scope_id, list.clone())
        };
        let frame = make_frame();
        for &u in &targets {
            self.activate_uplink(u).push(scope_id, seq, frame.clone());
        }
        targets.len()
    }

    /// Broadcasts `frame` to every currently active uplink without allocating inactive slots.
    pub fn broadcast_all(&self, seq: u64, frame: &Bytes) -> usize {
        if self.active_uplink_count() == 0 {
            return 0;
        }
        let mut pushed = 0usize;
        for slot in self.uplinks.iter() {
            if let Some(ch) = slot.get() {
                if ch.active.load(Ordering::Acquire) {
                    ch.push(0, seq, frame.clone());
                    pushed += 1;
                }
            }
        }
        pushed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lazy_uplinks_and_scoped_dispatch() {
        let hub = AdaptiveScaleHub::new();
        assert_eq!(hub.tier(), ScaleTier::Direct);
        assert_eq!(hub.active_uplink_count(), 0);
        assert!(hub.uplink(0).is_none());

        let mut called = false;
        assert_eq!(
            hub.dispatch_scoped_parts_lazy("o", "ws", "w1", 1, || {
                called = true;
                Bytes::from_static(b"noop")
            }),
            0
        );
        assert!(!called, "make_frame must not run when nobody is subscribed");

        let ws = hub.intern_scope("o:ws:w1");
        let admin = hub.intern_scope("o:admin");
        assert_eq!(ws, hub.intern_scope("o:ws:w1"));
        hub.subscribe_scope_uplink(ws, 7);
        hub.subscribe_scope_uplink(ws, 200);
        hub.subscribe_scope_uplink(admin, 19);
        assert_eq!(hub.tier(), ScaleTier::Edge);
        assert_eq!(hub.active_uplink_count(), 3);
        assert!(hub.uplink(0).is_none());

        assert_eq!(
            hub.dispatch_scoped_parts_lazy("o", "ws", "w1", 10, || Bytes::from_static(b"ws-ev")),
            2
        );
        assert_eq!(
            hub.dispatch_scoped_parts_lazy("o", "admin", "", 11, || Bytes::from_static(b"adm-ev")),
            1
        );
        assert_eq!(hub.broadcast_all(12, &Bytes::from_static(b"all")), 3);

        assert_eq!(hub.uplink(7).unwrap().delivered_count(), 2);
        assert_eq!(hub.uplink(200).unwrap().delivered_count(), 2);
        assert_eq!(hub.uplink(19).unwrap().delivered_count(), 2);
        assert_eq!(hub.uplink(19).unwrap().drain_all().len(), 2);
        assert_eq!(hub.uplink(19).unwrap().drain_all().len(), 0);

        hub.unsubscribe_scope_uplink(admin, 19);
        assert_eq!(
            hub.dispatch_scoped_parts_lazy("o", "admin", "", 13, || Bytes::from_static(b"gone")),
            0
        );
    }

    #[test]
    fn ring_drops_oldest_on_overflow() {
        let hub = AdaptiveScaleHub::new();
        let s = hub.intern_scope("o:ws:w");
        hub.subscribe_scope_uplink(s, 3);
        for i in 0..(UPLINK_RING_CAP as u64 + 5) {
            hub.dispatch_scoped_parts_lazy("o", "ws", "w", i, || Bytes::from_static(b"x"));
        }
        let ch = hub.uplink(3).unwrap();
        assert_eq!(ch.delivered_count(), UPLINK_RING_CAP as u64 + 5);
        assert_eq!(ch.dropped_count(), 5);
        let drained = ch.drain_all();
        assert_eq!(drained.len(), UPLINK_RING_CAP);
        assert_eq!(drained[0].seq, 5);
    }
}
