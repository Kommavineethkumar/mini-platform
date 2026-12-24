// Concurrency contract of the public API below:
//
// * Lock order: protection state (one brief read, inside `docs_gate`) -> writer connection (one `PRAGMA
//   data_version`) -> journal mutex (leaf, bookkeeping only). The gate is released before any connection is used;
//   unsealing during a scan or repair uses the key captured in the gate, so the protection `RwLock` is never
//   re-entered while a writer may be queued on it. Lock/install take the state write lock and reset the journal
//   under it, so after `Protection::lock` returns no index is cached, no checked-out index can be published, and
//   a running build fails at its next row with the locked error.
// * Snapshots: a build reads its profile's key range (`note:*` or `conv:*`) of one namespace in one statement (one
//   WAL snapshot) on a pooled reader. The
//   slot is reserved *before* that snapshot starts, and write hooks run *after* their commit, so every write
//   either is in the snapshot or is recorded as dirty. A query repairs at most `MAX_DIRTY` dirty keys, each read
//   on its own (they need not share a snapshot: each key is repaired to a value at least as new as its hook).
// * Freshness: an answer reflects every write whose `kv_*` call returned before the query began. A write that is
//   concurrent with the query may or may not be reflected (exactly as for a plain scan).
// * Shape: `Keys` is a superset of the exact JS matches, distinct, in ascending byte order, never truncated (more
//   than `max_candidates` is a `Fallback`). The caller still fetches the values and applies the JS rule and rank.
// * Scope: every entry point names its profile (Notes or Agent chats) in its type; the journal keys a slot by
//   (profile, namespace) and a write hook reaches a slot only through the profile whose key range holds the key.
//   Nothing here reads an app id out of the namespace: the host maps (app, collection) to the entry point.

use super::cache::{Checkout, Claim, Finish, Lease, Ticket};
use super::{
    pick_term, DocsAnswer, DocsFallback, DocsIndex, DocsLimits, DocsSink, Fallback, Profile,
};
use crate::protect::DocsGate;
use crate::{db_err, kv_aad, Store};
use mini_contract::{
    DocumentCollection, DocumentFacet, DocumentList, DocumentOrder, MiniError, MiniResult,
};

use rusqlite::params;
use std::collections::BTreeSet;
use std::sync::Arc;

/// `max_page_count` budget of each in-memory index (so at most `MAX_SLOTS` x 16 MiB of index pages).
const MAX_DB_BYTES: u64 = 16 << 20;

/// Stored bytes one Agent chat index may read (keys + sealed-open JSON). A chat record carries tool traffic and
/// attachments that the projection skips, so its stored size says little about what reaches SQLite: the Notes input
/// budget would refuse a few hundred ordinary chats. What the index keeps is still held by `MAX_DB_BYTES`.
const AGENT_INPUT_BYTES: usize = 128 << 20;

fn store_limits(profile: Profile) -> DocsLimits {
    let limits = DocsLimits {
        max_db_bytes: MAX_DB_BYTES,
        ..DocsLimits::default()
    };
    match profile {
        Profile::Notes => limits,
        Profile::AgentChats => DocsLimits {
            max_input_bytes: AGENT_INPUT_BYTES,
            ..limits
        },
    }
}

/// Answer of a document lookup. Every variant but `Keys` requests a full scan.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DocsSearch<T = Vec<String>> {
    /// Candidate keys or a list with rank fields. Fetch the values and apply the app's exact rules.
    Keys(T),
    /// No index is cached for this namespace. Full scan now; the host may schedule one [`Store::docs_prewarm`]
    /// (single flight, one bounded `spawn_blocking`).
    Cold,
    /// The index is checked out by another query or a build, or every slot is in use.
    Busy,
    /// The index cannot answer this request (no safe term, too many candidates, unusable metadata) or the
    /// corpus is unindexable until it changes. Do not prewarm.
    Fallback(DocsFallback),
}

/// Answer of [`Store::docs_prewarm`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DocsPrewarm {
    Built {
        rows: usize,
    },
    /// Already cached; nothing done.
    Warm,
    /// Another build or query holds this namespace, or every slot is checked out.
    Busy,
    /// Over a budget or bad input; searches fall back until the corpus changes meaningfully.
    Unindexable(DocsFallback),
    /// A transient SQLite failure in the in-memory index; the next `Cold` may retry.
    Failed(DocsFallback),
    /// The namespace was invalidated (write overflow, prefix clear, external change, lock) during the build.
    Superseded,
}

/// One reserved index build from [`Store::docs_reserve_build`]: the slot of one (collection, namespace) checked out
/// under the protection epoch current at reservation. Owned, so it can move into `spawn_blocking`. Dropping it
/// without [`DocsBuild::run`] (a queued closure the runtime discards) puts the slot back cold, so a reservation can
/// never leave a namespace busy.
#[must_use = "dropping a build reservation releases it without building"]
pub struct DocsBuild {
    store: Arc<Store>,
    profile: Profile,
    namespace: String,
    ticket: Option<Ticket>,
}

impl DocsBuild {
    /// Blocking and bounded like [`Store::docs_prewarm`]: run it from `spawn_blocking`. Takes a fresh gate and
    /// skips work when the slot was revoked while queued. During the scan the gate checks the epoch before
    /// every unseal and the lease publishes only if its slot is still current.
    pub fn run(mut self) -> MiniResult<DocsPrewarm> {
        let Some(ticket) = self.ticket.take() else {
            return Ok(DocsPrewarm::Superseded);
        };
        let store = &*self.store;
        let cache = store.protection.docs();
        let lease = Lease::new(cache, ticket); // every early return below puts the slot back cold
        let gate = store.protection.docs_gate()?;
        if !cache.with(|j, _| j.holds(ticket)) {
            return Ok(DocsPrewarm::Superseded);
        }
        store.docs_build(&gate, self.profile, &self.namespace, lease)
    }
}

impl Drop for DocsBuild {
    fn drop(&mut self) {
        if let Some(ticket) = self.ticket.take() {
            drop(Lease::new(self.store.protection.docs(), ticket));
        }
    }
}

impl Store {
    /// Candidate keys under `note:` of exactly `namespace` for the words of a Notes search. `terms` are the
    /// caller's words, already lowercased and split exactly as the JS rule does. Cheap: never builds; repairs at
    /// most `MAX_DIRTY` changed notes. Locked: the locked error, also when the notes are legacy plaintext.
    pub fn docs_candidates<S: AsRef<str>>(
        &self,
        namespace: &str,
        terms: &[S],
    ) -> MiniResult<DocsSearch> {
        self.docs_candidates_within(namespace, terms, None)
    }

    /// [`Store::docs_candidates`] narrowed to a facet (the note's `kind`): keys the index knows to be outside it
    /// are left out. Notes the index could not read are always candidates, so the answer stays a superset.
    pub fn docs_candidates_within<S: AsRef<str>>(
        &self,
        namespace: &str,
        terms: &[S],
        facet: Option<&DocumentFacet>,
    ) -> MiniResult<DocsSearch> {
        self.docs_profile_candidates(Profile::Notes, namespace, terms, facet)
    }

    /// [`Store::docs_candidates`] for the Agent's chats: candidate keys under `conv:` of exactly `namespace` (the
    /// Agent's own workspace collection; the caller picks it, nothing is read out of the namespace string) whose
    /// message text may contain every word. Only what the person typed and the model's message text is indexed:
    /// a word found only in tool traffic, attachments or reasoning gives no candidate, as in the JS rule. Titles
    /// are not indexed: the caller adds the chats whose title holds the word. Shares the Notes slots and budgets.
    pub fn docs_agent_candidates<S: AsRef<str>>(
        &self,
        namespace: &str,
        terms: &[S],
    ) -> MiniResult<DocsSearch> {
        self.docs_profile_candidates(Profile::AgentChats, namespace, terms, None)
    }

    fn docs_profile_candidates<S: AsRef<str>>(
        &self,
        profile: Profile,
        namespace: &str,
        terms: &[S],
        facet: Option<&DocumentFacet>,
    ) -> MiniResult<DocsSearch> {
        let gate = self.protection.docs_gate()?;
        if pick_term(terms).is_none() {
            // Broad, short or empty: a full scan is as good as an index, so never warm one for it.
            return Ok(DocsSearch::Fallback(Fallback::NoSafeTerm));
        }
        self.docs_query(&gate, profile, namespace, |index| {
            index.candidates_within(terms, facet)
        })
    }

    /// The `n` most recent live notes of `namespace` plus every row tied with the n-th (pinned first, then
    /// `updatedAt`), ascending by key; the caller sorts with the JS comparator. A `Cold` here is not a reason to
    /// prewarm.
    pub fn docs_recent(&self, namespace: &str, n: usize) -> MiniResult<DocsSearch> {
        let gate = self.protection.docs_gate()?;
        self.docs_query(&gate, Profile::Notes, namespace, |index| index.recent(n))
    }

    /// The first `limit` live notes in the requested order, including every row tied at the cutoff. With a facet,
    /// the rows and the total cover only the notes inside it.
    pub fn docs_list(
        &self,
        namespace: &str,
        order: DocumentOrder,
        limit: usize,
        facet: Option<&DocumentFacet>,
    ) -> MiniResult<DocsSearch<DocumentList>> {
        let gate = self.protection.docs_gate()?;
        self.docs_lookup(&gate, Profile::Notes, namespace, |index| {
            index.list(order, limit, facet)
        })
    }

    /// Builds the index of `namespace` with one full scan of its `note:` rows. Blocking and bounded (rows, bytes,
    /// 16 MiB of pages): call it from one `spawn_blocking` per namespace, only after `docs_candidates` said `Cold`.
    pub fn docs_prewarm(&self, namespace: &str) -> MiniResult<DocsPrewarm> {
        self.docs_profile_prewarm(Profile::Notes, namespace)
    }

    /// [`Store::docs_prewarm`] for the Agent's chats: one full scan of the `conv:` rows of `namespace`, each
    /// projected to its message text inside its `open_with`. Only after `docs_agent_candidates` said `Cold`.
    pub fn docs_agent_prewarm(&self, namespace: &str) -> MiniResult<DocsPrewarm> {
        self.docs_profile_prewarm(Profile::AgentChats, namespace)
    }

    fn docs_profile_prewarm(&self, profile: Profile, namespace: &str) -> MiniResult<DocsPrewarm> {
        let gate = self.protection.docs_gate()?;
        let external = self.external_data_version();
        let cache = self.protection.docs();
        let claim = cache.with(|j, out| j.claim(profile, namespace, gate.epoch(), external, out));
        let ticket = match claim {
            Claim::Build(t) => t,
            Claim::Warm => return Ok(DocsPrewarm::Warm),
            Claim::Busy => return Ok(DocsPrewarm::Busy),
            Claim::Unindexable(f) => return Ok(DocsPrewarm::Unindexable(f)),
            Claim::Superseded => return Err(gate.superseded()),
        };
        self.docs_build(&gate, profile, namespace, Lease::new(cache, ticket))
    }

    /// Reserves the one build of `collection` in `namespace` without building: the same claim as
    /// [`Store::docs_prewarm`] (single flight per pair, least recently used eviction, `MAX_SLOTS` bound), taken now
    /// so the caller schedules a blocking build only for a reservation it holds. Never waits for the writer
    /// connection and never scans: `None` while the writer is busy, and when there is nothing to build (warm,
    /// already reserved or building, unindexable, every slot checked out, locked or the keys changing).
    pub fn docs_reserve_build(
        self: &Arc<Self>,
        collection: DocumentCollection,
        namespace: &str,
    ) -> Option<DocsBuild> {
        let profile = match collection {
            DocumentCollection::Notes => Profile::Notes,
            DocumentCollection::Conversations => Profile::AgentChats,
        };
        let gate = self.protection.docs_gate().ok()?;
        let external = self.try_external_data_version()?;
        let claim = self
            .protection
            .docs()
            .with(|j, out| j.claim(profile, namespace, gate.epoch(), external, out));
        match claim {
            Claim::Build(ticket) => Some(DocsBuild {
                store: Arc::clone(self),
                profile,
                namespace: namespace.to_owned(),
                ticket: Some(ticket),
            }),
            Claim::Warm | Claim::Busy | Claim::Unindexable(_) | Claim::Superseded => None,
        }
    }

    /// The build shared by both prewarm paths, into the slot `lease` holds.
    fn docs_build(
        &self,
        gate: &DocsGate<'_>,
        profile: Profile,
        namespace: &str,
        lease: Lease<'_>,
    ) -> MiniResult<DocsPrewarm> {
        let mut failed: Option<MiniError> = None;
        let index = DocsIndex::build_profile(profile, store_limits(profile), |sink| {
            self.docs_scan(gate, profile, namespace, sink)
                .map_err(|e| failed = Some(e))
        });
        if let Some(e) = failed {
            return Err(e); // `lease` drops first: the slot goes cold, then the half-built index closes
        }
        Ok(match index.status() {
            Ok(rows) => match lease.finish(Ok(index)) {
                Finish::Published => DocsPrewarm::Built { rows },
                _ => DocsPrewarm::Superseded,
            },
            Err(f) => match lease.finish(Err(f)) {
                Finish::Unindexable(f) => DocsPrewarm::Unindexable(f),
                Finish::Cold => DocsPrewarm::Failed(f),
                _ => DocsPrewarm::Superseded,
            },
        })
    }

    /// Write hook: one committed put (`removed: false`) or delete of `namespace`/`key`.
    pub(crate) fn docs_touch(&self, namespace: &str, key: &str, removed: bool) {
        self.protection.docs().touch(namespace, key, removed);
    }

    /// Write hook: every namespace starting with `namespace_prefix` (`""` = all) changed wholesale.
    pub(crate) fn docs_clear_prefix(&self, namespace_prefix: &str) {
        self.protection.docs().clear_prefix(namespace_prefix);
    }

    fn docs_query(
        &self,
        gate: &DocsGate<'_>,
        profile: Profile,
        namespace: &str,
        ask: impl FnOnce(&DocsIndex) -> DocsAnswer,
    ) -> MiniResult<DocsSearch> {
        self.docs_lookup(gate, profile, namespace, |index| match ask(index) {
            DocsAnswer::Keys(keys) => Ok(keys),
            DocsAnswer::Fallback(f) => Err(f),
        })
    }

    fn docs_lookup<T>(
        &self,
        gate: &DocsGate<'_>,
        profile: Profile,
        namespace: &str,
        ask: impl FnOnce(&DocsIndex) -> Result<T, Fallback>,
    ) -> MiniResult<DocsSearch<T>> {
        let Some(external) = self.try_external_data_version() else {
            return Ok(DocsSearch::Busy);
        };
        let cache = self.protection.docs();
        let checkout =
            cache.with(|j, out| j.checkout(profile, namespace, gate.epoch(), external, out));
        let (ticket, mut index, dirty) = match checkout {
            Checkout::Ready {
                ticket,
                index,
                dirty,
            } => (ticket, index, dirty),
            Checkout::Cold => return Ok(DocsSearch::Cold),
            Checkout::Busy => return Ok(DocsSearch::Busy),
            Checkout::Unindexable(f) => return Ok(DocsSearch::Fallback(f)),
            Checkout::Superseded => return Err(gate.superseded()),
        };
        let lease = Lease::new(cache, ticket);
        if !dirty.is_empty() {
            let mut failed: Option<MiniError> = None;
            let applied = index.apply(|sink| {
                self.docs_repair(gate, namespace, &dirty, sink)
                    .map_err(|e| failed = Some(e))
            });
            if let Some(e) = failed {
                return Err(e); // the lease marks the slot cold; the half-repaired index is dropped
            }
            if let Err(f) = applied {
                lease.finish(Err(f));
                return Ok(DocsSearch::Fallback(f));
            }
        }
        let answer = ask(&index);
        lease.finish(Ok(index));
        // A lock that completed while this query held the index: its answer is not returned.
        gate.check()?;
        Ok(match answer {
            Ok(result) => DocsSearch::Keys(result),
            Err(f) => DocsSearch::Fallback(f),
        })
    }

    /// Streams every row in the profile's key range of `namespace` into the sink: borrowed key and stored text,
    /// plaintext only inside the gate's `open_with` (wiped when it returns).
    fn docs_scan(
        &self,
        gate: &DocsGate<'_>,
        profile: Profile,
        namespace: &str,
        sink: &mut DocsSink<'_>,
    ) -> MiniResult<()> {
        let (start, end) = profile.range();
        let conn = self.reader();
        let mut st = conn
            .prepare_cached(
                "SELECT key, value FROM kv WHERE namespace = ?1 AND key >= ?2 AND key < ?3",
            )
            .map_err(db_err)?;
        let mut rows = st.query(params![namespace, start, end]).map_err(db_err)?;
        while let Some(r) = rows.next().map_err(db_err)? {
            let key = text_col(r, 0)?;
            let put = index_row(gate, namespace, key, text_col(r, 1)?, sink)?;
            if put.is_err() {
                break; // the sink's failure is sticky; the build reports it
            }
        }
        Ok(())
    }

    /// Re-reads each dirty key (absent = deleted) into the sink. The keys come from the slot's own journal, so
    /// they are all inside its profile's key range.
    fn docs_repair(
        &self,
        gate: &DocsGate<'_>,
        namespace: &str,
        keys: &BTreeSet<String>,
        sink: &mut DocsSink<'_>,
    ) -> MiniResult<()> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT value FROM kv WHERE namespace = ?1 AND key = ?2")
            .map_err(db_err)?;
        for key in keys {
            let mut rows = st.query(params![namespace, key]).map_err(db_err)?;
            let done = match rows.next().map_err(db_err)? {
                None => sink.delete(key),
                Some(r) => index_row(gate, namespace, key, text_col(r, 0)?, sink)?,
            };
            if done.is_err() {
                break;
            }
        }
        Ok(())
    }
}

fn index_row(
    gate: &DocsGate<'_>,
    namespace: &str,
    key: &str,
    stored: &str,
    sink: &mut DocsSink<'_>,
) -> MiniResult<Result<(), Fallback>> {
    gate.open_with(&kv_aad(namespace, key), stored, |json| match json {
        Some(json) => sink.put(key, json),
        None => sink.put_unreadable(key, stored.len()),
    })
}

fn text_col<'r>(r: &'r rusqlite::Row<'_>, i: usize) -> MiniResult<&'r str> {
    r.get_ref(i)
        .map_err(db_err)?
        .as_str()
        .map_err(|_| MiniError::internal("a kv column is not text"))
}

#[cfg(test)]
mod store_tests {
    use super::super::cache::MAX_DIRTY;
    use super::*;
    use serde_json::json;

    const NS: &str = "app:dev.test.notes:home";

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("mini.db")).unwrap();
        (dir, s)
    }

    fn note(s: &Store, key: &str, text: &str) {
        let v = json!({ "id": key, "text": text, "pinned": false, "createdAt": 1, "updatedAt": 5 });
        s.kv_set(NS, key, &v).unwrap();
    }

    fn warm(s: &Store) -> usize {
        match s.docs_prewarm(NS).unwrap() {
            DocsPrewarm::Built { rows } => rows,
            other => panic!("unexpected {other:?}"),
        }
    }

    fn keys(s: &Store, words: &[&str]) -> Vec<String> {
        match s.docs_candidates(NS, words).unwrap() {
            DocsSearch::Keys(k) => k,
            other => panic!("unexpected {other:?}"),
        }
    }

    fn is_locked(e: &MiniError) -> bool {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()) == Some("sealed_locked")
    }

    #[test]
    fn first_search_is_cold_and_a_prewarm_answers_the_next() {
        let (_d, s) = store();
        note(&s, "note:a", "Buy Milk");
        note(&s, "note:b", "call mom");
        s.kv_set(NS, "other:c", &json!({ "text": "milk" })).unwrap();
        assert_eq!(s.docs_candidates(NS, &["milk"]).unwrap(), DocsSearch::Cold);
        assert_eq!(s.protection().docs().live(), 0);
        assert_eq!(warm(&s), 2);
        assert_eq!(keys(&s, &["milk"]), ["note:a"]);
        assert_eq!(s.docs_prewarm(NS).unwrap(), DocsPrewarm::Warm);
    }

    #[test]
    fn broad_terms_never_touch_the_cache() {
        let (_d, s) = store();
        note(&s, "note:a", "hello");
        for words in [&[][..], &["a"][..], &["hi", "yo"][..]] {
            assert_eq!(
                s.docs_candidates(NS, words).unwrap(),
                DocsSearch::Fallback(DocsFallback::NoSafeTerm)
            );
        }
        assert_eq!(s.protection().docs().live(), 0);
    }

    #[test]
    fn a_busy_writer_requests_a_scan_even_with_a_warm_index() {
        let (_d, s) = store();
        note(&s, "note:a", "alpha");
        warm(&s);
        let guard = s.conn();
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Busy);
        drop(guard);
        assert_eq!(keys(&s, &["alpha"]), ["note:a"]);
    }

    #[test]
    fn every_local_write_path_is_seen_by_the_next_query() {
        let (_d, s) = store();
        note(&s, "note:a", "alpha");
        warm(&s);
        note(&s, "note:b", "alpha beta");
        assert_eq!(keys(&s, &["alpha"]), ["note:a", "note:b"]);
        s.kv_delete(NS, "note:a").unwrap();
        assert_eq!(keys(&s, &["alpha"]), ["note:b"]);
        let v = json!({ "id": "c", "text": "alpha gamma", "pinned": false, "createdAt": 1, "updatedAt": 6 });
        assert!(s.kv_compare_exchange(NS, "note:c", None, Some(&v)).unwrap());
        assert_eq!(keys(&s, &["gamma"]), ["note:c"]);
        s.kv_set_many_raw(
            NS,
            &[("note:d".into(), v.to_string().replace("gamma", "delta"))],
        )
        .unwrap();
        assert_eq!(keys(&s, &["delta"]), ["note:d"]);
        s.kv_delete_many(NS, &["note:d".to_string()]).unwrap();
        assert_eq!(keys(&s, &["delta"]), Vec::<String>::new());
    }

    #[test]
    fn wholesale_changes_make_the_namespace_cold() {
        let (_d, s) = store();
        note(&s, "note:a", "alpha");
        warm(&s);
        let rows = s.kv_export_namespace_prefix("app:dev.test.notes:").unwrap();
        s.kv_restore_namespace_prefix("app:dev.test.notes:", &rows)
            .unwrap();
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Cold);
        warm(&s);
        s.kv_delete_older("dev.test.notes", "note:", i64::MAX)
            .unwrap();
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Cold);
        note(&s, "note:a", "alpha");
        warm(&s);
        s.kv_delete_namespace_prefix("app:dev.test.notes:").unwrap();
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Cold);
    }

    #[test]
    fn dirty_overflow_rebuilds() {
        let (_d, s) = store();
        note(&s, "note:seed", "alpha");
        warm(&s);
        for i in 0..=MAX_DIRTY {
            note(&s, &format!("note:{i:04}"), "beta");
        }
        assert_eq!(s.docs_candidates(NS, &["beta"]).unwrap(), DocsSearch::Cold);
        assert_eq!(warm(&s), MAX_DIRTY + 2);
        assert_eq!(keys(&s, &["beta"]).len(), MAX_DIRTY + 1);
    }

    #[test]
    fn another_connection_commit_invalidates() {
        let (d, s) = store();
        note(&s, "note:a", "alpha");
        warm(&s);
        let other = rusqlite::Connection::open(d.path().join("mini.db")).unwrap();
        other
            .execute(
                "UPDATE kv SET value = ?1 WHERE namespace = ?2 AND key = 'note:a'",
                params![json!({ "text": "omega" }).to_string(), NS],
            )
            .unwrap();
        assert_eq!(s.docs_candidates(NS, &["omega"]).unwrap(), DocsSearch::Cold);
        warm(&s);
        assert_eq!(keys(&s, &["omega"]), ["note:a"]);
    }

    #[test]
    fn lock_flushes_and_is_explicit_even_for_plaintext() {
        let (_d, s) = store();
        note(&s, "note:a", "alpha");
        warm(&s);
        s.protection().lock();
        assert_eq!(s.protection().docs().live(), 0);
        assert!(is_locked(&s.docs_candidates(NS, &["alpha"]).unwrap_err()));
        assert!(is_locked(&s.docs_candidates(NS, &["a"]).unwrap_err()));
        assert!(is_locked(&s.docs_recent(NS, 5).unwrap_err()));
        assert!(is_locked(&s.docs_prewarm(NS).unwrap_err()));
    }

    #[test]
    fn oversize_corpus_is_unindexable_until_a_note_is_removed() {
        let (_d, s) = store();
        note(&s, "note:a", "alpha");
        note(
            &s,
            "note:big",
            &"x".repeat(store_limits(Profile::Notes).max_row_bytes + 1),
        );
        assert_eq!(
            s.docs_prewarm(NS).unwrap(),
            DocsPrewarm::Unindexable(DocsFallback::InputBudget)
        );
        assert_eq!(
            s.docs_candidates(NS, &["alpha"]).unwrap(),
            DocsSearch::Fallback(DocsFallback::InputBudget)
        );
        note(&s, "note:a", "alpha again");
        assert_eq!(
            s.docs_candidates(NS, &["alpha"]).unwrap(),
            DocsSearch::Fallback(DocsFallback::InputBudget)
        );
        s.kv_delete(NS, "note:big").unwrap();
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Cold);
        warm(&s);
        assert_eq!(keys(&s, &["alpha"]), ["note:a"]);
    }

    /// A curly quote, an accent, a dash or an emoji is in most people's notes. Were each of those notes left to the
    /// app, more than `max_candidates` of them would mean no answer to any search, however rare its word.
    #[test]
    fn a_large_collection_with_accents_and_emoji_is_searched() {
        let (_d, s) = store();
        let extras = ["café", "it’s", "a — b", "🚀", "会議の準備", "تحديث"];
        let rows: Vec<(String, String)> = (0..2000)
            .map(|i| {
                let text = format!("Note {i} {} word{i}word plans for the week", extras[i % 6]);
                let v = json!({ "text": text, "pinned": false, "createdAt": 1, "updatedAt": i });
                (format!("note:{i:04}"), v.to_string())
            })
            .collect();
        for some in rows.chunks(500) {
            s.kv_set_many_raw(NS, some).unwrap();
        }
        assert_eq!(warm(&s), 2000);
        assert_eq!(keys(&s, &["word12word"]), ["note:0012"]);
        note(&s, "note:0012", "Ünïcode now — about zebras");
        assert_eq!(keys(&s, &["zebras"]), ["note:0012"]);
        assert_eq!(keys(&s, &["word12word"]), Vec::<String>::new());
    }

    #[test]
    fn recent_lists_live_notes_newest_first_set() {
        let (_d, s) = store();
        note(&s, "note:a", "one");
        let v = json!({ "id": "b", "text": "two", "pinned": true, "createdAt": 1, "updatedAt": 1 });
        s.kv_set(NS, "note:b", &v).unwrap();
        warm(&s);
        assert_eq!(
            s.docs_recent(NS, 1).unwrap(),
            DocsSearch::Keys(vec!["note:b".into()])
        );
    }

    #[test]
    fn indexed_lists_return_ranks_and_live_totals_after_committed_edits() {
        let (_d, s) = store();
        let put = |key: &str, pinned: bool, updated_at: u32| {
            let value = json!({"text":"a note","pinned":pinned,"updatedAt":updated_at});
            s.kv_set(NS, key, &value).unwrap();
        };
        put("note:a", false, 9);
        put("note:b", true, 1);
        put("note:c", false, 9);
        assert_eq!(
            s.docs_list(NS, DocumentOrder::Updated, 1, None).unwrap(),
            DocsSearch::Cold
        );
        warm(&s);
        let listing = |order, limit| match s.docs_list(NS, order, limit, None).unwrap() {
            DocsSearch::Keys(page) => {
                let ranks: Vec<_> = page
                    .rows
                    .into_iter()
                    .map(|row| (row.key, row.pinned, row.updated_at))
                    .collect();
                (ranks, page.total)
            }
            result => panic!("expected a list, got {result:?}"),
        };
        assert_eq!(
            listing(DocumentOrder::Updated, 1),
            (
                vec![("note:a".into(), false, 9.0), ("note:c".into(), false, 9.0)],
                3
            )
        );
        assert_eq!(
            listing(DocumentOrder::PinnedFirst, 1),
            (vec![("note:b".into(), true, 1.0)], 3)
        );
        put("note:c", true, 10);
        assert_eq!(
            listing(DocumentOrder::PinnedOnly, 1),
            (vec![("note:c".into(), true, 10.0)], 2)
        );
        let trashed = json!({"text":"a note","pinned":true,"updatedAt":10,"trashedAt":0});
        s.kv_set(NS, "note:c", &trashed).unwrap();
        assert_eq!(
            listing(DocumentOrder::PinnedOnly, 1),
            (vec![("note:b".into(), true, 1.0)], 1)
        );
        let invalid = json!({"text":"a note","pinned":"true","updatedAt":10});
        s.kv_set(NS, "note:b", &invalid).unwrap();
        assert_eq!(
            s.docs_list(NS, DocumentOrder::PinnedOnly, 1, None).unwrap(),
            DocsSearch::Fallback(Fallback::MetadataUnusable)
        );
    }

    #[test]
    fn a_facet_narrows_lists_totals_and_search_and_follows_committed_edits() {
        let (_d, s) = store();
        let put = |key: &str, kind: Option<&str>, pinned: bool, updated_at: u32| {
            let mut value = json!({"text":"shared words","pinned":pinned,"updatedAt":updated_at});
            if let Some(kind) = kind {
                value["kind"] = json!(kind);
            }
            s.kv_set(NS, key, &value).unwrap();
        };
        put("note:a", None, false, 9);
        put("note:b", Some("clip"), false, 8);
        put("note:c", Some("clip"), true, 1);
        put("note:d", Some("recipe"), false, 7);
        put("note:e", Some("zine"), false, 6); // a kind this filter's caller does not know: a plain note to it
        warm(&s);
        let is = |kind: &str| DocumentFacet::Is(kind.into());
        let plain = DocumentFacet::Not(vec!["clip".into(), "recipe".into()]);
        let listing = |order, limit, facet: Option<&DocumentFacet>| match s
            .docs_list(NS, order, limit, facet)
            .unwrap()
        {
            DocsSearch::Keys(page) => {
                let keys: Vec<_> = page.rows.into_iter().map(|row| row.key).collect();
                (keys.join(" "), page.total)
            }
            result => panic!("expected a list, got {result:?}"),
        };
        let found = |facet: Option<&DocumentFacet>| match s
            .docs_candidates_within(NS, &["shared"], facet)
            .unwrap()
        {
            DocsSearch::Keys(keys) => keys.join(" "),
            result => panic!("expected keys, got {result:?}"),
        };
        // The limit counts notes inside the facet: the newest clip is not among the newest notes of any kind.
        assert_eq!(
            listing(DocumentOrder::Updated, 1, None),
            ("note:a".into(), 5)
        );
        assert_eq!(
            listing(DocumentOrder::Updated, 1, Some(&is("clip"))),
            ("note:b".into(), 2)
        );
        assert_eq!(
            listing(DocumentOrder::PinnedFirst, 2, Some(&is("clip"))),
            ("note:c note:b".into(), 2)
        );
        assert_eq!(
            listing(DocumentOrder::PinnedOnly, 5, Some(&is("clip"))),
            ("note:c".into(), 1)
        );
        assert_eq!(
            listing(DocumentOrder::Updated, 5, Some(&plain)),
            ("note:a note:e".into(), 2)
        );
        assert_eq!(
            listing(DocumentOrder::PinnedOnly, 5, Some(&plain)),
            (String::new(), 0)
        );
        assert_eq!(
            listing(DocumentOrder::Updated, 5, Some(&is("bookmark"))),
            (String::new(), 0)
        );
        assert_eq!(
            listing(DocumentOrder::Updated, 5, Some(&DocumentFacet::Not(vec![]))).1,
            5
        );
        assert_eq!(found(None), "note:a note:b note:c note:d note:e");
        assert_eq!(found(Some(&is("clip"))), "note:b note:c");
        assert_eq!(found(Some(&plain)), "note:a note:e");

        // Reclassified, made plain again, and trashed: the next query sees each.
        put("note:a", Some("clip"), false, 10);
        put("note:b", None, false, 8);
        let trashed =
            json!({"text":"shared words","pinned":true,"updatedAt":1,"kind":"clip","trashedAt":5});
        s.kv_set(NS, "note:c", &trashed).unwrap();
        assert_eq!(
            listing(DocumentOrder::PinnedFirst, 5, Some(&is("clip"))),
            ("note:a".into(), 1)
        );
        assert_eq!(
            listing(DocumentOrder::Updated, 5, Some(&plain)),
            ("note:b note:e".into(), 2)
        );
        assert_eq!(found(Some(&is("clip"))), "note:a note:c");

        // A filter value longer than the index keeps cannot be answered from it.
        let long = is(&"k".repeat(65));
        assert_eq!(
            s.docs_list(NS, DocumentOrder::Updated, 1, Some(&long))
                .unwrap(),
            DocsSearch::Fallback(Fallback::BadInput)
        );
    }

    // ---- Agent chats ----

    /// Holds notes and chats side by side in these tests: the two indexes of one namespace never meet.
    const CHATS: &str = "app:dev.test.agent:home";

    /// A stored chat: `said` typed by the person, one reply, one tool result, a title.
    fn chat(s: &Store, ns: &str, key: &str, said: &str) {
        let v = json!({
            "id": key,
            "title": "Titleword",
            "items": [{ "kind": "user", "text": said }, { "kind": "tool", "output": "toolword" }],
            "history": [{ "role": "assistant", "content": [{ "type": "text", "text": "fine" }] }],
        });
        s.kv_set(ns, key, &v).unwrap();
    }

    fn agent_warm(s: &Store, ns: &str) -> usize {
        match s.docs_agent_prewarm(ns).unwrap() {
            DocsPrewarm::Built { rows } => rows,
            other => panic!("unexpected {other:?}"),
        }
    }

    fn agent_keys(s: &Store, ns: &str, words: &[&str]) -> Vec<String> {
        match s.docs_agent_candidates(ns, words).unwrap() {
            DocsSearch::Keys(k) => k,
            other => panic!("unexpected {other:?}"),
        }
    }

    fn note_keys(s: &Store, ns: &str, words: &[&str]) -> Vec<String> {
        match s.docs_candidates(ns, words).unwrap() {
            DocsSearch::Keys(k) => k,
            other => panic!("unexpected {other:?}"),
        }
    }

    const NO_KEYS: [&str; 0] = [];

    #[test]
    fn agent_chats_and_notes_of_one_namespace_never_share_an_index() {
        let (_d, s) = store();
        let note = json!({ "id": "a", "text": "alpha note", "pinned": false, "createdAt": 1, "updatedAt": 5 });
        s.kv_set(CHATS, "note:a", &note).unwrap();
        chat(&s, CHATS, "conv:a", "Alpha chat");
        // Chat-shaped values under keys just outside `conv:`..`conv;`.
        for key in [
            "conv",
            "conv-lock:a",
            "conv;a",
            "conu:a",
            "convIndex",
            "run:a",
        ] {
            chat(&s, CHATS, key, "alpha outside");
        }
        assert_eq!(s.protection().docs().live(), 0);
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["alpha"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), 1);
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]), ["conv:a"]);
        // The chat index answers nothing for Notes: Notes is still cold, then builds its own from `note:` rows.
        assert_eq!(
            s.docs_candidates(CHATS, &["alpha"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(s.protection().docs().live(), 1);
        assert_eq!(
            s.docs_prewarm(CHATS).unwrap(),
            DocsPrewarm::Built { rows: 1 }
        );
        assert_eq!(note_keys(&s, CHATS, &["alpha"]), ["note:a"]);
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]), ["conv:a"]);
        assert_eq!(s.protection().docs().live(), 2);
        // Message text only: the reply, not the tool result, not the title (the caller matches titles itself).
        assert_eq!(agent_keys(&s, CHATS, &["fine"]), ["conv:a"]);
        assert_eq!(agent_keys(&s, CHATS, &["toolword"]), NO_KEYS);
        assert_eq!(agent_keys(&s, CHATS, &["titleword"]), NO_KEYS);
        assert_eq!(agent_keys(&s, CHATS, &["outside"]), NO_KEYS);
        // Broad or short words never touch the cache, as for Notes.
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["al"]).unwrap(),
            DocsSearch::Fallback(DocsFallback::NoSafeTerm)
        );
        // Another namespace (another app, another workspace) is another index, cold until it is asked for.
        chat(&s, NS, "conv:a", "alpha elsewhere");
        assert_eq!(
            s.docs_agent_candidates(NS, &["alpha"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_keys(&s, CHATS, &["elsewhere"]), NO_KEYS);
        assert_eq!(agent_warm(&s, NS), 1);
        assert_eq!(agent_keys(&s, NS, &["alpha"]), ["conv:a"]);
        assert_eq!(agent_keys(&s, NS, &["chat"]), NO_KEYS);
    }

    #[test]
    fn every_local_write_path_repairs_the_agent_index_and_only_it() {
        let (_d, s) = store();
        let note = |text: &str| json!({ "id": "n", "text": text, "pinned": false, "createdAt": 1, "updatedAt": 5 });
        s.kv_set(CHATS, "note:a", &note("alpha")).unwrap();
        chat(&s, CHATS, "conv:a", "alpha");
        assert_eq!(
            s.protection().docs().live(),
            0,
            "no index: writes register nothing"
        );
        agent_warm(&s, CHATS);
        s.docs_prewarm(CHATS).unwrap();
        chat(&s, CHATS, "conv:b", "alpha beta");
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]), ["conv:a", "conv:b"]);
        chat(&s, CHATS, "conv:a", "edited");
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]), ["conv:b"]);
        assert_eq!(agent_keys(&s, CHATS, &["edited"]), ["conv:a"]);
        s.kv_delete(CHATS, "conv:b").unwrap();
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]), NO_KEYS);
        let v = json!({ "id": "c", "items": [{ "kind": "user", "text": "gamma" }] });
        assert!(s
            .kv_compare_exchange(CHATS, "conv:c", None, Some(&v))
            .unwrap());
        assert_eq!(agent_keys(&s, CHATS, &["gamma"]), ["conv:c"]);
        s.kv_set_many_raw(
            CHATS,
            &[("conv:d".into(), v.to_string().replace("gamma", "delta"))],
        )
        .unwrap();
        assert_eq!(agent_keys(&s, CHATS, &["delta"]), ["conv:d"]);
        s.kv_delete_many(CHATS, &["conv:d".to_string()]).unwrap();
        assert_eq!(agent_keys(&s, CHATS, &["delta"]), NO_KEYS);
        // A stored value the projection refuses is a candidate for every word until it is written well again.
        s.kv_set_many_raw(
            CHATS,
            &[("conv:e".into(), r#"{"id":"e","items":[null]}"#.into())],
        )
        .unwrap();
        assert_eq!(agent_keys(&s, CHATS, &["delta"]), ["conv:e"]);
        assert_eq!(agent_keys(&s, CHATS, &["gamma"]), ["conv:c", "conv:e"]);
        chat(&s, CHATS, "conv:e", "epsilon");
        assert_eq!(agent_keys(&s, CHATS, &["gamma"]), ["conv:c"]);
        // Notes of the same namespace saw none of it; a note write does not reach the chats; other keys reach neither.
        assert_eq!(note_keys(&s, CHATS, &["alpha"]), ["note:a"]);
        assert_eq!(note_keys(&s, CHATS, &["gamma"]), NO_KEYS);
        s.kv_set(CHATS, "note:b", &note("gamma")).unwrap();
        chat(&s, CHATS, "conv-lock:c", "gamma");
        chat(&s, CHATS, "run:1", "gamma");
        chat(&s, NS, "conv:z", "gamma");
        assert_eq!(agent_keys(&s, CHATS, &["gamma"]), ["conv:c"]);
        assert_eq!(note_keys(&s, CHATS, &["gamma"]), ["note:b"]);
    }

    #[test]
    fn agent_index_follows_external_wholesale_and_lock_changes() {
        let (d, s) = store();
        chat(&s, CHATS, "conv:a", "alpha");
        agent_warm(&s, CHATS);
        let other = rusqlite::Connection::open(d.path().join("mini.db")).unwrap();
        let omega = json!({ "id": "a", "items": [{ "kind": "user", "text": "omega" }] });
        other
            .execute(
                "UPDATE kv SET value = ?1 WHERE namespace = ?2 AND key = 'conv:a'",
                params![omega.to_string(), CHATS],
            )
            .unwrap();
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["omega"]).unwrap(),
            DocsSearch::Cold
        );
        agent_warm(&s, CHATS);
        assert_eq!(agent_keys(&s, CHATS, &["omega"]), ["conv:a"]);
        // More edited chats than the journal keeps: the next search asks for a rebuild.
        for i in 0..=MAX_DIRTY {
            chat(&s, CHATS, &format!("conv:n{i:04}"), "beta");
        }
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["beta"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), MAX_DIRTY + 2);
        assert_eq!(agent_keys(&s, CHATS, &["beta"]).len(), MAX_DIRTY + 1);
        // Retention, restore and uninstall change a namespace wholesale.
        s.kv_delete_older("dev.test.agent", "conv:n", i64::MAX)
            .unwrap();
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["omega"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), 1);
        let rows = s.kv_export_namespace_prefix("app:dev.test.agent:").unwrap();
        s.kv_restore_namespace_prefix("app:dev.test.agent:", &rows)
            .unwrap();
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["omega"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), 1);
        s.kv_delete_namespace_prefix("app:dev.test.agent:").unwrap();
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["omega"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), 0);
        assert_eq!(agent_keys(&s, CHATS, &["omega"]), NO_KEYS);
        // Lock: every index is dropped and the answer is the locked error, also for a word no index would be asked.
        s.protection().lock();
        assert_eq!(s.protection().docs().live(), 0);
        assert!(is_locked(
            &s.docs_agent_candidates(CHATS, &["omega"]).unwrap_err()
        ));
        assert!(is_locked(
            &s.docs_agent_candidates(CHATS, &["o"]).unwrap_err()
        ));
        assert!(is_locked(&s.docs_agent_prewarm(CHATS).unwrap_err()));
    }

    #[test]
    fn unreadable_documents_remain_candidates_and_can_be_repaired() {
        let (dir, s) = store();
        let ks = mini_seal::osstore::MemoryKeyStore::new();
        let created = mini_seal::Keyring::create(
            &dir.path().join("keys"),
            &mini_seal::CreateOptions::new(&crate::protect::STORES),
            &ks,
        )
        .unwrap();
        s.protection().install(&created.unlocked).unwrap();

        let damage = |namespace: &str, key: &str, value: &str| {
            assert_eq!(
                s.conn()
                    .execute(
                        "UPDATE kv SET value = ?3 WHERE namespace = ?1 AND key = ?2",
                        params![namespace, key, value],
                    )
                    .unwrap(),
                1
            );
            s.docs_touch(namespace, key, false);
        };

        note(&s, "note:a", "readable milk");
        note(&s, "note:b", "damaged milk");
        chat(&s, CHATS, "conv:a", "damaged chat");
        let malformed = format!("{}broken", mini_seal::envelope::TEXT_PREFIX);
        let wrong_aad: String = s
            .conn()
            .query_row(
                "SELECT value FROM kv WHERE namespace = ?1 AND key = 'note:a'",
                [NS],
                |r| r.get(0),
            )
            .unwrap();
        damage(NS, "note:b", &malformed);
        damage(CHATS, "conv:a", &wrong_aad);

        assert_eq!(warm(&s), 2);
        assert_eq!(agent_warm(&s, CHATS), 1);
        assert_eq!(keys(&s, &["milk"]), ["note:a", "note:b"]);
        assert_eq!(keys(&s, &["absent"]), ["note:b"]);
        assert_eq!(agent_keys(&s, CHATS, &["absent"]), ["conv:a"]);
        assert!(matches!(
            s.docs_list(NS, DocumentOrder::PinnedFirst, 1, None)
                .unwrap(),
            DocsSearch::Fallback(Fallback::MetadataUnusable)
        ));
        let bad_note = s.kv_get(NS, "note:b").unwrap_err();
        assert_eq!(bad_note.code, mini_contract::ErrorCode::Internal);
        assert_eq!(bad_note.message, "a stored value is damaged");
        let bad_chat = s.kv_get(CHATS, "conv:a").unwrap_err();
        assert_eq!(bad_chat.code, mini_contract::ErrorCode::Internal);
        assert_eq!(bad_chat.detail, Some(json!({ "reason": "open_failed" })));

        note(&s, "note:b", "restored");
        chat(&s, CHATS, "conv:a", "restored");
        assert_eq!(keys(&s, &["milk"]), ["note:a"]);
        assert_eq!(keys(&s, &["restored"]), ["note:b"]);
        assert_eq!(agent_keys(&s, CHATS, &["restored"]), ["conv:a"]);
        assert!(matches!(
            s.docs_list(NS, DocumentOrder::PinnedFirst, 1, None)
                .unwrap(),
            DocsSearch::Keys(_)
        ));
        damage(NS, "note:b", &malformed);
        assert_eq!(keys(&s, &["absent"]), ["note:b"]);
        s.protection().lock();
        assert!(is_locked(&s.docs_candidates(NS, &["absent"]).unwrap_err()));
        assert_eq!(s.protection().docs().live(), 0);
    }

    #[test]
    fn sealed_chats_are_indexed_through_the_gate_and_dropped_on_lock() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open_protected(&dir.path().join("mini.db")).unwrap();
        let ks = mini_seal::osstore::MemoryKeyStore::new();
        let created = mini_seal::Keyring::create(
            &dir.path().join("keys"),
            &mini_seal::CreateOptions::new(&crate::protect::STORES),
            &ks,
        )
        .unwrap();
        s.protection().install(&created.unlocked).unwrap();
        chat(&s, CHATS, "conv:a", "sealed alpha");
        let stored: String = s
            .conn()
            .query_row(
                "SELECT value FROM kv WHERE namespace = ?1 AND key = 'conv:a'",
                [CHATS],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!stored.contains("alpha"), "sealed at rest");
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["alpha"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), 1);
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]), ["conv:a"]);
        // A repair unseals the changed chat with the key the gate captured.
        chat(&s, CHATS, "conv:b", "sealed beta");
        assert_eq!(agent_keys(&s, CHATS, &["sealed"]), ["conv:a", "conv:b"]);
        assert_eq!(agent_keys(&s, CHATS, &["toolword"]), NO_KEYS);
        s.protection().lock();
        assert_eq!(s.protection().docs().live(), 0);
        assert!(is_locked(
            &s.docs_agent_candidates(CHATS, &["alpha"]).unwrap_err()
        ));
        assert!(is_locked(&s.docs_agent_prewarm(CHATS).unwrap_err()));
        // The next unlock is a new protection epoch: nothing built before it answers.
        s.protection().install(&created.unlocked).unwrap();
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["alpha"]).unwrap(),
            DocsSearch::Cold
        );
        assert_eq!(agent_warm(&s, CHATS), 2);
        assert_eq!(agent_keys(&s, CHATS, &["beta"]), ["conv:b"]);
    }

    #[test]
    fn chats_heavier_than_the_notes_input_budget_are_indexed_by_their_message_text() {
        let (_d, s) = store();
        // 40 chats of ~900 KiB each, nearly all of it tool output: more stored bytes than the Notes input budget.
        let notes = store_limits(Profile::Notes).max_input_bytes;
        let tool = "x".repeat(900 << 10);
        let mut stored = 0;
        for i in 0..40 {
            let v = json!({ "id": format!("c{i}"), "items": [
                { "kind": "user", "text": format!("question q{i:02}x about alpha") },
                { "kind": "tool", "output": tool },
            ]});
            stored += v.to_string().len();
            s.kv_set(CHATS, &format!("conv:{i:02}"), &v).unwrap();
        }
        assert!(stored > notes && stored < store_limits(Profile::AgentChats).max_input_bytes);
        assert_eq!(agent_warm(&s, CHATS), 40);
        assert_eq!(agent_keys(&s, CHATS, &["alpha"]).len(), 40);
        assert_eq!(agent_keys(&s, CHATS, &["q17x"]), ["conv:17"]);
        // Every chat's tool output is all `x`: were it indexed, all 40 would be candidates. Signatures are lossy, so a
        // few false candidates (JS drops them) are allowed for a 3-byte term.
        assert!(agent_keys(&s, CHATS, &["xxx"]).len() < 10);
        // One chat over the row limit is still a reason to scan: the limit is per row for every profile.
        let big =
            json!({ "id": "big", "items": [{ "kind": "tool", "output": "x".repeat(1 << 20) }] });
        s.kv_set(CHATS, "conv:big", &big).unwrap();
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["alpha"]).unwrap(),
            DocsSearch::Fallback(DocsFallback::InputBudget)
        );
    }

    fn shared() -> (tempfile::TempDir, Arc<Store>) {
        let (d, s) = store();
        (d, Arc::new(s))
    }

    fn reserve(s: &Arc<Store>, ns: &str) -> Option<DocsBuild> {
        s.docs_reserve_build(DocumentCollection::Notes, ns)
    }

    #[test]
    fn one_reservation_per_scope_until_it_drops_or_runs() {
        let (_d, s) = shared();
        note(&s, "note:a", "alpha");
        let first = reserve(&s, NS).expect("reserved");
        assert!(reserve(&s, NS).is_none(), "single flight while reserved");
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Busy);
        assert_eq!(s.docs_prewarm(NS).unwrap(), DocsPrewarm::Busy);
        drop(first); // a queued closure the runtime discarded
        assert_eq!(s.protection().docs().live(), 1);
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Cold);
        let second = reserve(&s, NS).expect("reserved again after drop");
        assert!(reserve(&s, NS).is_none());
        assert_eq!(second.run().unwrap(), DocsPrewarm::Built { rows: 1 });
        assert!(reserve(&s, NS).is_none(), "warm: nothing to reserve");
        assert_eq!(keys(&s, &["alpha"]), ["note:a"]);
    }

    #[test]
    fn reservations_are_scoped_by_collection_and_namespace() {
        let (_d, s) = shared();
        note(&s, "note:a", "alpha");
        chat(&s, NS, "conv:a", "alpha chat");
        let notes = reserve(&s, NS).expect("notes");
        let chats = s
            .docs_reserve_build(DocumentCollection::Conversations, NS)
            .expect("chats of the same namespace");
        let other = reserve(&s, CHATS).expect("notes of another namespace");
        assert!(s
            .docs_reserve_build(DocumentCollection::Conversations, NS)
            .is_none());
        assert_eq!(chats.run().unwrap(), DocsPrewarm::Built { rows: 1 });
        assert!(
            reserve(&s, NS).is_none(),
            "the notes build is still reserved"
        );
        assert_eq!(notes.run().unwrap(), DocsPrewarm::Built { rows: 1 });
        assert_eq!(other.run().unwrap(), DocsPrewarm::Built { rows: 0 });
        assert_eq!(keys(&s, &["alpha"]), ["note:a"]);
        assert_eq!(agent_keys(&s, NS, &["alpha"]), ["conv:a"]);
    }

    #[test]
    fn reserve_never_waits_for_the_writer() {
        let (_d, s) = shared();
        note(&s, "note:a", "alpha");
        let writer = s.conn();
        assert!(reserve(&s, NS).is_none(), "busy writer: no reservation");
        assert_eq!(s.protection().docs().live(), 0, "and no slot claimed");
        drop(writer);
        assert!(reserve(&s, NS).is_some());
    }

    #[test]
    fn a_lock_before_the_run_publishes_nothing() {
        let (_d, s) = shared();
        note(&s, "note:a", "alpha");
        let build = reserve(&s, NS).expect("reserved");
        s.protection().lock();
        assert!(is_locked(&build.run().unwrap_err()));
        assert_eq!(
            s.protection().docs().live(),
            1,
            "the revoked slot is back cold"
        );
        assert!(reserve(&s, NS).is_none(), "locked: nothing to reserve");
        assert!(
            s.docs_candidates(NS, &["alpha"]).is_err(),
            "nothing answers while locked"
        );
        // Dropping a reservation the lock already revoked is harmless too.
        let (_d2, s2) = shared();
        let queued = reserve(&s2, NS).expect("reserved");
        s2.protection().lock();
        drop(queued);
        assert_eq!(s2.protection().docs().live(), 1);
        assert!(reserve(&s2, NS).is_none());
    }

    #[test]
    fn a_rekey_before_the_run_publishes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let s = Arc::new(Store::open_protected(&dir.path().join("mini.db")).unwrap());
        let ks = mini_seal::osstore::MemoryKeyStore::new();
        let created = mini_seal::Keyring::create(
            &dir.path().join("keys"),
            &mini_seal::CreateOptions::new(&crate::protect::STORES),
            &ks,
        )
        .unwrap();
        s.protection().install(&created.unlocked).unwrap();
        chat(&s, CHATS, "conv:a", "sealed alpha");
        let build = s
            .docs_reserve_build(DocumentCollection::Conversations, CHATS)
            .expect("reserved");
        s.protection().install(&created.unlocked).unwrap(); // a key install moves the epoch
        assert_eq!(build.run().unwrap(), DocsPrewarm::Superseded);
        assert_eq!(
            s.protection().docs().live(),
            1,
            "the revoked slot is back cold"
        );
        assert_eq!(
            s.docs_agent_candidates(CHATS, &["alpha"]).unwrap(),
            DocsSearch::Cold
        );
        let again = s
            .docs_reserve_build(DocumentCollection::Conversations, CHATS)
            .expect("reserved under the new epoch");
        assert_eq!(again.run().unwrap(), DocsPrewarm::Built { rows: 1 });
    }

    #[test]
    fn a_supersession_before_the_run_skips_the_build() {
        let (_d, s) = shared();
        note(&s, "note:a", "alpha");
        let build = reserve(&s, NS).expect("reserved");
        s.docs_clear_prefix(NS); // wholesale change revokes the checked-out slot
        assert_eq!(build.run().unwrap(), DocsPrewarm::Superseded);
        assert_eq!(s.docs_candidates(NS, &["alpha"]).unwrap(), DocsSearch::Cold);
        assert_eq!(
            reserve(&s, NS).unwrap().run().unwrap(),
            DocsPrewarm::Built { rows: 1 }
        );
    }

    #[test]
    fn no_reservation_queues_while_every_slot_is_out() {
        let (_d, s) = shared();
        let namespaces: Vec<String> = (0..=super::super::cache::MAX_SLOTS)
            .map(|i| format!("app:dev.test.notes:n{i}"))
            .collect();
        let (last, held) = namespaces.split_last().unwrap();
        let builds: Vec<DocsBuild> = held
            .iter()
            .map(|ns| reserve(&s, ns).expect("free slot"))
            .collect();
        for _ in 0..3 {
            assert!(
                reserve(&s, last).is_none(),
                "every slot out: nothing scheduled"
            );
        }
        assert_eq!(s.protection().docs().live(), held.len());
        let mut builds = builds.into_iter();
        drop(builds.next());
        let freed = reserve(&s, last).expect("a dropped reservation frees its slot");
        assert_eq!(s.protection().docs().live(), held.len());
        assert_eq!(freed.run().unwrap(), DocsPrewarm::Built { rows: 0 });
        for b in builds {
            assert_eq!(b.run().unwrap(), DocsPrewarm::Built { rows: 0 });
        }
    }
}
