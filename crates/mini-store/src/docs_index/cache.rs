// ------------------------------------------------------------ cache journal
//
// Which (profile, namespace) pairs have an index, which keys changed since each index's snapshot, and who may
// publish. Pure bookkeeping: no SQLite, no unsealing. The journal mutex (in [`DocsCache`]) is a leaf lock: it is taken after any
// protection or connection lock and nothing is acquired or dropped-with-I/O while it is held (displaced indexes are
// handed back in `out` and closed after the mutex is released).

use super::{DocsIndex, Fallback, Profile};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

/// Index slots per store, shared by every profile, counting slots whose index is checked out by a query or being
/// built.
pub(super) const MAX_SLOTS: usize = 4;
/// Distinct changed keys a slot remembers; one more and the slot needs a rebuild.
pub(super) const MAX_DIRTY: usize = 256;
/// Proof that the holder checked a slot out. Only the matching ticket can put an index back, and only while
/// neither the slot was revoked nor the protection epoch moved.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Ticket {
    id: u64,
    epoch: u64,
}

enum SlotState<I> {
    /// Nothing cached: the next search answers `Cold` and a prewarm builds.
    Cold,
    /// A queryable index; `dirty` lists the keys changed since its snapshot.
    Idle(I),
    /// The index is with a query (repair) or a build. `revoked`: a reset, external change, prefix clear or dirty
    /// overflow happened meanwhile, so the holder may not publish; the slot still counts until it is released.
    Out {
        ticket: Ticket,
        revoked: bool,
        /// A removal that the holder's snapshot may have missed and that can clear a budget failure.
        removed: bool,
    },
    /// The corpus does not fit (row, input or memory budget, or bad input). Searches fall back to the full scan
    /// without rebuilding until a meaningful change: a removed note, a prefix clear/restore, an external
    /// change, a protection reset, or more than `MAX_DIRTY` distinct edited notes.
    Unindexable(Fallback),
}

struct Slot<I> {
    /// With `namespace`, the slot's identity: one namespace may hold an index per profile, never a shared one.
    profile: Profile,
    namespace: String,
    state: SlotState<I>,
    dirty: BTreeSet<String>,
    last_used: u64,
}

pub(crate) enum Checkout<I> {
    Ready {
        ticket: Ticket,
        index: I,
        dirty: BTreeSet<String>,
    },
    Cold,
    Busy,
    Unindexable(Fallback),
    /// The protection epoch moved after the caller's gate was taken.
    Superseded,
}

pub(crate) enum Claim {
    Build(Ticket),
    Warm,
    Busy,
    Unindexable(Fallback),
    Superseded,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Finish {
    Published,
    Unindexable(Fallback),
    /// A transient failure (`Unavailable`): the slot is cold again.
    Cold,
    /// The slot was revoked (or the epoch moved) while checked out; the index was dropped.
    Revoked,
}

/// Budget and input failures repeat on the same corpus; anything else is worth a later rebuild.
fn sticky(f: Fallback) -> bool {
    matches!(
        f,
        Fallback::RowBudget | Fallback::InputBudget | Fallback::MemoryBudget | Fallback::BadInput
    )
}

pub(crate) struct Journal<I> {
    slots: Vec<Slot<I>>,
    /// The writer's `PRAGMA data_version` the slots were built against.
    external: Option<i64>,
    /// Protection lifecycle epoch; bumped by every lock, unlock and key install.
    epoch: u64,
    clock: u64,
}

impl<I> Default for Journal<I> {
    fn default() -> Self {
        Self {
            slots: Vec::new(),
            external: None,
            epoch: 0,
            clock: 0,
        }
    }
}

impl<I> Journal<I> {
    fn tick(&mut self) -> u64 {
        self.clock += 1;
        self.clock
    }

    /// Forgets every slot once the writer's `data_version` moved: another connection (another process, a file
    /// restore) committed, and no hook saw what it changed.
    fn observe(&mut self, external: i64, out: &mut Vec<I>) {
        if self.external != Some(external) {
            if self.external.is_some() {
                self.revoke_where(|_| true, out);
            }
            self.external = Some(external);
        }
    }

    fn revoke_where(&mut self, hit: impl Fn(&str) -> bool, out: &mut Vec<I>) {
        for s in self.slots.iter_mut().filter(|s| hit(&s.namespace)) {
            s.dirty.clear();
            match std::mem::replace(&mut s.state, SlotState::Cold) {
                SlotState::Idle(i) => out.push(i),
                SlotState::Out { ticket, .. } => {
                    s.state = SlotState::Out {
                        ticket,
                        revoked: true,
                        removed: false,
                    }
                }
                SlotState::Cold | SlotState::Unindexable(_) => {}
            }
        }
        self.slots
            .retain(|s| !hit(&s.namespace) || matches!(s.state, SlotState::Out { .. }));
    }

    /// Lock, unlock or key install: nothing built under the old lifecycle may be used or published.
    pub(crate) fn reset(&mut self, out: &mut Vec<I>) {
        self.epoch += 1;
        self.revoke_where(|_| true, out);
    }

    /// Every namespace starting with `namespace_prefix` (`""` = all) changed wholesale.
    pub(crate) fn clear_prefix(&mut self, namespace_prefix: &str, out: &mut Vec<I>) {
        self.revoke_where(|ns| ns.starts_with(namespace_prefix), out);
    }

    fn slot(&mut self, profile: Profile, namespace: &str) -> Option<&mut Slot<I>> {
        self.slots
            .iter_mut()
            .find(|s| s.profile == profile && s.namespace == namespace)
    }

    /// One committed write of `namespace`/`key`; `profile` is the one whose key range holds `key` (see
    /// [`DocsCache::touch`]), so a slot of another profile in the same namespace is not touched.
    pub(crate) fn touch(
        &mut self,
        profile: Profile,
        namespace: &str,
        key: &str,
        removed: bool,
        out: &mut Vec<I>,
    ) {
        let Some(s) = self.slot(profile, namespace) else {
            return;
        };
        let overflow = !s.dirty.contains(key) && s.dirty.len() >= MAX_DIRTY;
        match s.state {
            // Nothing cached (the next build reads everything), or the holder already may not publish.
            SlotState::Cold | SlotState::Out { revoked: true, .. } => {}
            SlotState::Unindexable(_) if removed || overflow => {
                s.state = SlotState::Cold;
                s.dirty.clear();
            }
            SlotState::Unindexable(_) | SlotState::Idle(_) | SlotState::Out { .. } if !overflow => {
                if let SlotState::Out {
                    removed: ref mut seen,
                    ..
                } = s.state
                {
                    *seen |= removed;
                }
                s.dirty.insert(key.to_owned());
            }
            SlotState::Unindexable(_) | SlotState::Idle(_) | SlotState::Out { .. } => {
                // Too many distinct changes to repair cheaply: drop the index (or stop its holder publishing).
                s.dirty.clear();
                match std::mem::replace(&mut s.state, SlotState::Cold) {
                    SlotState::Idle(i) => out.push(i),
                    SlotState::Out { ticket, .. } => {
                        s.state = SlotState::Out {
                            ticket,
                            revoked: true,
                            removed: false,
                        }
                    }
                    other => s.state = other,
                }
            }
        }
    }

    /// The cheap query path: lends the cached index of `profile` in `namespace` (with the keys to repair first).
    /// Never creates a slot and never evicts one.
    pub(crate) fn checkout(
        &mut self,
        profile: Profile,
        namespace: &str,
        epoch: u64,
        external: i64,
        out: &mut Vec<I>,
    ) -> Checkout<I> {
        if epoch != self.epoch {
            return Checkout::Superseded;
        }
        self.observe(external, out);
        let now = self.tick();
        let Some(s) = self.slot(profile, namespace) else {
            return Checkout::Cold;
        };
        s.last_used = now;
        match std::mem::replace(&mut s.state, SlotState::Cold) {
            SlotState::Idle(index) => {
                let ticket = Ticket { id: now, epoch };
                s.state = SlotState::Out {
                    ticket,
                    revoked: false,
                    removed: false,
                };
                Checkout::Ready {
                    ticket,
                    index,
                    dirty: std::mem::take(&mut s.dirty),
                }
            }
            out_state @ SlotState::Out { .. } => {
                s.state = out_state;
                Checkout::Busy
            }
            SlotState::Unindexable(f) => {
                s.state = SlotState::Unindexable(f);
                Checkout::Unindexable(f)
            }
            SlotState::Cold => Checkout::Cold,
        }
    }

    /// The prewarm path: reserves `profile` in `namespace` for one build (single flight per pair). A new slot
    /// evicts the least recently used slot that is not checked out; with every slot out the answer is `Busy`.
    pub(crate) fn claim(
        &mut self,
        profile: Profile,
        namespace: &str,
        epoch: u64,
        external: i64,
        out: &mut Vec<I>,
    ) -> Claim {
        if epoch != self.epoch {
            return Claim::Superseded;
        }
        self.observe(external, out);
        let now = self.tick();
        let ticket = Ticket { id: now, epoch };
        if let Some(s) = self.slot(profile, namespace) {
            s.last_used = now;
            return match &s.state {
                SlotState::Idle(_) => Claim::Warm,
                SlotState::Out { .. } => Claim::Busy,
                SlotState::Unindexable(f) => Claim::Unindexable(*f),
                SlotState::Cold => {
                    s.state = SlotState::Out {
                        ticket,
                        revoked: false,
                        removed: false,
                    };
                    s.dirty.clear();
                    Claim::Build(ticket)
                }
            };
        }
        if self.slots.len() >= MAX_SLOTS {
            let victim = self
                .slots
                .iter()
                .enumerate()
                .filter(|(_, s)| !matches!(s.state, SlotState::Out { .. }))
                .min_by_key(|(_, s)| s.last_used)
                .map(|(i, _)| i);
            let Some(victim) = victim else {
                return Claim::Busy;
            };
            if let SlotState::Idle(i) = self.slots.swap_remove(victim).state {
                out.push(i);
            }
        }
        self.slots.push(Slot {
            profile,
            namespace: namespace.to_owned(),
            state: SlotState::Out {
                ticket,
                revoked: false,
                removed: false,
            },
            dirty: BTreeSet::new(),
            last_used: now,
        });
        Claim::Build(ticket)
    }

    /// Whether `ticket` still holds its slot: checked out under the current epoch and not revoked since. Lets a
    /// reserved build that waited in a queue skip its scan when nothing it built could be published.
    pub(crate) fn holds(&self, ticket: Ticket) -> bool {
        ticket.epoch == self.epoch
            && self.slots.iter().any(
                |s| matches!(s.state, SlotState::Out { ticket: t, revoked: false, .. } if t == ticket),
            )
    }

    /// Puts a checked-out slot back: the index on success, otherwise a cold or unindexable mark. A revoked slot
    /// or an old epoch drops the index instead (pushed to `out`).
    pub(crate) fn finish(
        &mut self,
        ticket: Ticket,
        outcome: Result<I, Fallback>,
        out: &mut Vec<I>,
    ) -> Finish {
        let current = ticket.epoch == self.epoch;
        let slot = self
            .slots
            .iter_mut()
            .find(|s| matches!(s.state, SlotState::Out { ticket: t, .. } if t == ticket));
        let Some(s) = slot else {
            // Out slots are never removed, so this is unreachable; fail closed regardless.
            out.extend(outcome.ok());
            return Finish::Revoked;
        };
        if !current || matches!(s.state, SlotState::Out { revoked: true, .. }) {
            s.state = SlotState::Cold;
            s.dirty.clear();
            out.extend(outcome.ok());
            return Finish::Revoked;
        }
        match outcome {
            Ok(index) => {
                s.state = SlotState::Idle(index);
                Finish::Published
            }
            Err(f) if sticky(f) && !matches!(s.state, SlotState::Out { removed: true, .. }) => {
                s.state = SlotState::Unindexable(f);
                s.dirty.clear();
                Finish::Unindexable(f)
            }
            Err(_) => {
                s.state = SlotState::Cold;
                s.dirty.clear();
                Finish::Cold
            }
        }
    }

    fn len(&self) -> usize {
        self.slots.len()
    }
}

/// The store’s document cache. Owned by [`crate::Protection`] so that every lifecycle change (lock, unlock, key
/// install) resets it under the same write lock that changes the state.
#[derive(Default)]
pub(crate) struct DocsCache {
    journal: Mutex<Journal<DocsIndex>>,
    /// Mirror of `Journal::epoch`, written only under the journal mutex. Read without it by the per-row check of a
    /// running build, so a lock stops unsealing within one row.
    epoch: AtomicU64,
    /// Mirror of the slot count: write hooks skip the mutex entirely while no slot exists.
    live: AtomicUsize,
}

impl DocsCache {
    pub(super) fn with<R>(
        &self,
        f: impl FnOnce(&mut Journal<DocsIndex>, &mut Vec<DocsIndex>) -> R,
    ) -> R {
        let mut displaced = Vec::new();
        let r = {
            let mut j = self.journal.lock().unwrap_or_else(|p| p.into_inner());
            let r = f(&mut j, &mut displaced);
            self.epoch.store(j.epoch, Ordering::SeqCst);
            self.live.store(j.len(), Ordering::SeqCst);
            r
        };
        drop(displaced); // in-memory indexes close after the journal mutex is released
        r
    }

    pub(crate) fn epoch(&self) -> u64 {
        self.epoch.load(Ordering::SeqCst)
    }

    /// Called by `Protection` with its state write lock held; returns the displaced indexes so the caller closes
    /// them after releasing that lock (and before its `lock`/`install` returns).
    pub(crate) fn reset(&self) -> Vec<DocsIndex> {
        let mut displaced = Vec::new();
        let mut j = self.journal.lock().unwrap_or_else(|p| p.into_inner());
        j.reset(&mut displaced);
        self.epoch.store(j.epoch, Ordering::SeqCst);
        self.live.store(j.len(), Ordering::SeqCst);
        displaced
    }

    /// Write hook, after the commit. Free for keys outside every profile's key range and while no slot exists;
    /// otherwise it reaches only the slot of the profile whose range holds `key`, and never creates one.
    ///
    /// Skipping on `live == 0` is safe: a slot created after this load builds from a snapshot taken after the
    /// slot exists, which is after this (already committed) write.
    pub(crate) fn touch(&self, namespace: &str, key: &str, removed: bool) {
        let Some(profile) = Profile::of_key(key) else {
            return;
        };
        if self.live.load(Ordering::SeqCst) == 0 {
            return;
        }
        self.with(|j, out| j.touch(profile, namespace, key, removed, out));
    }

    /// Write hook for wholesale changes (uninstall, prefix restore, retention, erase, workspace restore).
    pub(crate) fn clear_prefix(&self, namespace_prefix: &str) {
        if self.live.load(Ordering::SeqCst) == 0 {
            return;
        }
        self.with(|j, out| j.clear_prefix(namespace_prefix, out));
    }

    #[cfg(test)]
    pub(super) fn live(&self) -> usize {
        self.live.load(Ordering::SeqCst)
    }
}

/// A checked-out slot. Dropping it without [`Lease::finish`] (an early `?`, a panic) marks the slot cold, so a
/// failed query or build can never leave a namespace busy forever.
pub(super) struct Lease<'c> {
    cache: &'c DocsCache,
    ticket: Option<Ticket>,
}

impl<'c> Lease<'c> {
    pub(super) fn new(cache: &'c DocsCache, ticket: Ticket) -> Self {
        Self {
            cache,
            ticket: Some(ticket),
        }
    }

    pub(super) fn finish(mut self, outcome: Result<DocsIndex, Fallback>) -> Finish {
        match self.ticket.take() {
            Some(t) => self.cache.with(|j, out| j.finish(t, outcome, out)),
            None => Finish::Revoked,
        }
    }
}

impl Drop for Lease<'_> {
    fn drop(&mut self) {
        if let Some(t) = self.ticket.take() {
            self.cache
                .with(|j, out| j.finish(t, Err(Fallback::Unavailable), out));
        }
    }
}

#[cfg(test)]
mod journal_tests {
    use super::*;

    const EXT: i64 = 7;
    const N: Profile = Profile::Notes;
    const A: Profile = Profile::AgentChats;

    fn build(j: &mut Journal<u64>, ns: &str) -> Ticket {
        match j.claim(N, ns, j.epoch, EXT, &mut Vec::new()) {
            Claim::Build(t) => t,
            _ => panic!("expected a build ticket"),
        }
    }

    fn query(j: &mut Journal<u64>, ns: &str) -> (Ticket, u64, BTreeSet<String>) {
        match j.checkout(N, ns, j.epoch, EXT, &mut Vec::new()) {
            Checkout::Ready {
                ticket,
                index,
                dirty,
            } => (ticket, index, dirty),
            _ => panic!("expected a cached index"),
        }
    }

    fn finish(j: &mut Journal<u64>, t: Ticket, r: Result<u64, Fallback>) -> Finish {
        j.finish(t, r, &mut Vec::new())
    }

    fn set(keys: &[&str]) -> BTreeSet<String> {
        keys.iter().map(|k| k.to_string()).collect()
    }

    #[test]
    fn query_never_creates_a_slot_and_claim_is_single_flight() {
        let mut j = Journal::<u64>::default();
        assert!(matches!(
            j.checkout(N, "a", 0, EXT, &mut Vec::new()),
            Checkout::Cold
        ));
        assert_eq!(j.len(), 0);
        let t = build(&mut j, "a");
        assert!(matches!(
            j.claim(N, "a", 0, EXT, &mut Vec::new()),
            Claim::Busy
        ));
        assert!(matches!(
            j.checkout(N, "a", 0, EXT, &mut Vec::new()),
            Checkout::Busy
        ));
        assert_eq!(finish(&mut j, t, Ok(1)), Finish::Published);
        assert!(matches!(
            j.claim(N, "a", 0, EXT, &mut Vec::new()),
            Claim::Warm
        ));
    }

    #[test]
    fn changes_during_build_or_repair_are_seen_on_next_query() {
        let mut j = Journal::<u64>::default();
        let t = build(&mut j, "app:notes:home");
        j.touch(N, "app:notes:home", "note:a", false, &mut Vec::new());
        assert_eq!(finish(&mut j, t, Ok(10)), Finish::Published);
        let (t, index, dirty) = query(&mut j, "app:notes:home");
        assert_eq!((index, dirty), (10, set(&["note:a"])));
        j.touch(N, "app:notes:home", "note:b", true, &mut Vec::new());
        assert_eq!(finish(&mut j, t, Ok(11)), Finish::Published);
        let (_, index, dirty) = query(&mut j, "app:notes:home");
        assert_eq!((index, dirty), (11, set(&["note:b"])));
    }

    #[test]
    fn reset_prevents_an_old_job_from_publishing_and_bumps_the_epoch() {
        let mut j = Journal::<u64>::default();
        let old = build(&mut j, "ns");
        let mut out = Vec::new();
        j.reset(&mut out);
        assert!(matches!(
            j.claim(N, "ns", 0, EXT, &mut Vec::new()),
            Claim::Superseded
        ));
        assert!(matches!(
            j.checkout(N, "ns", 0, EXT, &mut Vec::new()),
            Checkout::Superseded
        ));
        // The revoked job still holds its slot until it lets go.
        assert!(matches!(
            j.claim(N, "ns", 1, EXT, &mut Vec::new()),
            Claim::Busy
        ));
        let mut out = Vec::new();
        assert_eq!(j.finish(old, Ok(5), &mut out), Finish::Revoked);
        assert_eq!(out, [5]);
        assert!(matches!(
            j.claim(N, "ns", 1, EXT, &mut Vec::new()),
            Claim::Build(_)
        ));
    }

    #[test]
    fn an_external_commit_drops_every_slot() {
        let mut j = Journal::<u64>::default();
        let t = build(&mut j, "a");
        finish(&mut j, t, Ok(1));
        let mut out = Vec::new();
        assert!(matches!(
            j.checkout(N, "a", 0, EXT + 1, &mut out),
            Checkout::Cold
        ));
        assert_eq!(out, [1]);
        assert_eq!(j.len(), 0);
    }

    #[test]
    fn overflowing_one_slot_rebuilds_and_does_not_change_another() {
        let mut j = Journal::<u64>::default();
        for ns in ["a", "b"] {
            let t = build(&mut j, ns);
            finish(&mut j, t, Ok(1));
        }
        let mut out = Vec::new();
        for i in 0..=MAX_DIRTY {
            j.touch(N, "a", &format!("note:{i}"), false, &mut out);
        }
        assert_eq!(out, [1]);
        assert!(matches!(
            j.checkout(N, "a", 0, EXT, &mut Vec::new()),
            Checkout::Cold
        ));
        let (_, _, dirty) = query(&mut j, "b");
        assert!(dirty.is_empty());
    }

    #[test]
    fn overflow_while_checked_out_revokes_the_holder() {
        let mut j = Journal::<u64>::default();
        let t = build(&mut j, "a");
        for i in 0..=MAX_DIRTY {
            j.touch(N, "a", &format!("note:{i}"), false, &mut Vec::new());
        }
        assert_eq!(finish(&mut j, t, Ok(1)), Finish::Revoked);
        assert!(matches!(
            j.checkout(N, "a", 0, EXT, &mut Vec::new()),
            Checkout::Cold
        ));
    }

    #[test]
    fn too_many_busy_slots_back_off_then_evict_only_an_idle_slot() {
        let mut j = Journal::<u64>::default();
        let tickets: Vec<_> = (0..MAX_SLOTS)
            .map(|i| build(&mut j, &format!("ws{i}")))
            .collect();
        assert!(matches!(
            j.claim(N, "overflow", 0, EXT, &mut Vec::new()),
            Claim::Busy
        ));
        finish(&mut j, tickets[1], Ok(9));
        let mut out = Vec::new();
        assert!(matches!(
            j.claim(N, "overflow", 0, EXT, &mut out),
            Claim::Build(_)
        ));
        assert_eq!(out, [9]);
        assert_eq!(j.len(), MAX_SLOTS);
    }

    #[test]
    fn unindexable_is_sticky_until_a_removal_or_prefix_clear() {
        let mut j = Journal::<u64>::default();
        let t = build(&mut j, "app:x:notes");
        assert_eq!(
            finish(&mut j, t, Err(Fallback::RowBudget)),
            Finish::Unindexable(Fallback::RowBudget)
        );
        j.touch(N, "app:x:notes", "note:a", false, &mut Vec::new());
        assert!(matches!(
            j.claim(N, "app:x:notes", 0, EXT, &mut Vec::new()),
            Claim::Unindexable(Fallback::RowBudget)
        ));
        j.touch(N, "app:x:notes", "note:a", true, &mut Vec::new());
        assert!(matches!(
            j.checkout(N, "app:x:notes", 0, EXT, &mut Vec::new()),
            Checkout::Cold
        ));
        let t = build(&mut j, "app:x:notes");
        finish(&mut j, t, Err(Fallback::InputBudget));
        j.clear_prefix("app:x:", &mut Vec::new());
        assert_eq!(j.len(), 0);
        // A transient failure is not sticky.
        let t = build(&mut j, "app:x:notes");
        assert_eq!(finish(&mut j, t, Err(Fallback::Unavailable)), Finish::Cold);
    }

    #[test]
    fn removal_during_a_budget_failure_allows_a_fresh_build() {
        let mut j = Journal::<u64>::default();
        let namespace = "app:x:notes";
        let t = build(&mut j, namespace);
        j.touch(N, namespace, "note:removed", true, &mut Vec::new());
        assert_eq!(finish(&mut j, t, Err(Fallback::RowBudget)), Finish::Cold);

        let t = build(&mut j, namespace);
        j.touch(N, namespace, "note:edited", false, &mut Vec::new());
        assert_eq!(
            finish(&mut j, t, Err(Fallback::RowBudget)),
            Finish::Unindexable(Fallback::RowBudget)
        );
    }

    #[test]
    fn clear_prefix_only_hits_matching_namespaces_and_keeps_out_slots_counted() {
        let mut j = Journal::<u64>::default();
        let a = build(&mut j, "app:a:notes");
        let b = build(&mut j, "app:b:notes");
        finish(&mut j, b, Ok(2));
        j.clear_prefix("app:a:", &mut Vec::new());
        assert_eq!(j.len(), 2);
        assert_eq!(finish(&mut j, a, Ok(1)), Finish::Revoked);
        let (_, index, _) = query(&mut j, "app:b:notes");
        assert_eq!(index, 2);
    }

    #[test]
    fn profiles_in_one_namespace_never_share_an_index_or_a_dirty_key() {
        let mut j = Journal::<u64>::default();
        let t = build(&mut j, "ns");
        finish(&mut j, t, Ok(1));
        // A warm Notes index answers nothing for the Agent profile, and the other way round.
        assert!(matches!(
            j.checkout(A, "ns", 0, EXT, &mut Vec::new()),
            Checkout::Cold
        ));
        let Claim::Build(t) = j.claim(A, "ns", 0, EXT, &mut Vec::new()) else {
            panic!("expected a build ticket");
        };
        assert_eq!(finish(&mut j, t, Ok(2)), Finish::Published);
        assert_eq!(j.len(), 2);
        // Each write reaches the slot of its own profile only.
        j.touch(A, "ns", "conv:a", false, &mut Vec::new());
        j.touch(N, "ns", "note:b", true, &mut Vec::new());
        let (t, index, dirty) = query(&mut j, "ns");
        assert_eq!((index, dirty), (1, set(&["note:b"])));
        finish(&mut j, t, Ok(1));
        let Checkout::Ready { index, dirty, .. } = j.checkout(A, "ns", 0, EXT, &mut Vec::new())
        else {
            panic!("expected a cached index");
        };
        assert_eq!((index, dirty), (2, set(&["conv:a"])));
    }

    #[test]
    fn overflow_and_wholesale_changes_stay_inside_their_scope() {
        let mut j = Journal::<u64>::default();
        for (p, i) in [(N, 1), (A, 2)] {
            let Claim::Build(t) = j.claim(p, "ns", 0, EXT, &mut Vec::new()) else {
                panic!("expected a build ticket");
            };
            finish(&mut j, t, Ok(i));
        }
        // Too many edited chats drop the Agent index only.
        let mut out = Vec::new();
        for i in 0..=MAX_DIRTY {
            j.touch(A, "ns", &format!("conv:{i}"), false, &mut out);
        }
        assert_eq!(out, [2]);
        assert!(matches!(
            j.checkout(A, "ns", 0, EXT, &mut Vec::new()),
            Checkout::Cold
        ));
        let (t, index, dirty) = query(&mut j, "ns");
        assert_eq!((index, dirty), (1, set(&[])));
        finish(&mut j, t, Ok(1));
        // A wholesale change of the namespace drops every profile's slot in it.
        j.clear_prefix("ns", &mut out);
        assert_eq!(out, [2, 1]);
        assert_eq!(j.len(), 0);
    }

    #[test]
    fn a_write_is_routed_by_its_key_range_and_never_creates_a_slot() {
        assert_eq!(Profile::of_key("note:a"), Some(N));
        assert_eq!(Profile::of_key("conv:a"), Some(A));
        for key in [
            "conv-lock:a",
            "conv",
            "conv;",
            "convx:a",
            "note",
            "notes:a",
            "run:conv:a",
            "",
        ] {
            assert_eq!(Profile::of_key(key), None, "{key:?}");
        }
        let cache = DocsCache::default();
        cache.touch("ns", "conv:a", false);
        cache.touch("ns", "note:a", true);
        assert_eq!(cache.live(), 0);
        let t = match cache.with(|j, out| j.claim(A, "ns", 0, EXT, out)) {
            Claim::Build(t) => t,
            _ => panic!("expected a build ticket"),
        };
        // While the build runs: a chat write is recorded, writes outside the range (or in another namespace) are not.
        cache.touch("ns", "conv:a", false);
        cache.touch("ns", "note:a", false);
        cache.touch("ns", "conv-lock:a", false);
        cache.touch("other", "conv:b", false);
        assert_eq!(cache.live(), 1);
        cache.with(|j, _| {
            let s = j.slot(A, "ns").unwrap();
            assert_eq!(s.dirty, set(&["conv:a"]));
        });
        drop(Lease::new(&cache, t));
    }
}
