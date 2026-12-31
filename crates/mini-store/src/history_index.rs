//! An in-memory, decrypted index of the host-owned browsing history (browser perf #12).
//!
//! `url` and `title` are sealed on disk, so a search (`GET /api/v1/history?q=`) used to page through rows and
//! unseal every one until the limit was met (up to 100,000 rows per query). The index unseals each row once,
//! on the first search after an unlock, and then answers every query from memory:
//!
//! - **Lifecycle.** It lives in [`Protection`](crate::Protection) next to the docs cache and is dropped by every
//!   lifecycle change (lock, unlock, key install) under the state write lock, so no plaintext outlives a lock.
//!   Nothing here is ever written to disk.
//! - **Incremental.** An insert, import or title change patches it after the commit (under the write guard, so
//!   the key generation cannot move in between). A delete of any shape drops it; the next search rebuilds.
//! - **Builds race nothing.** A build snapshots the rows without holding the index mutex (it unseals through
//!   `Protection::open`, which takes the state read lock), records the writes that land meanwhile, and is
//!   installed only when no delete or lifecycle change happened since it began.
//! - **Bounded.** Above [`MAX_ROWS`] rows the index is not built and search scans as before.
//!
//! Lock order: state lock, then the index mutex. Hooks run with the state read lock held, `reset` with the write
//! lock; the build and the query take only the index mutex, never the state lock while holding it.

use super::*;
use crate::sealed::hist_aad;
use std::collections::HashMap;
use std::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};

/// Above this many history rows the index is not built (memory bound) and search falls back to the scan.
pub(crate) const MAX_ROWS: i64 = 200_000;

struct Row {
    e: HistoryEntry,
    /// `char::to_lowercase` of each field: a superset prefilter for `contains_folded`, which confirms a hit.
    url_low: String,
    title_low: String,
    url_ascii: bool,
    title_ascii: bool,
}

fn fold(s: &str) -> String {
    if s.is_ascii() {
        s.to_ascii_lowercase()
    } else {
        s.chars().flat_map(char::to_lowercase).collect()
    }
}

/// 64-bit ASCII byte-presence fingerprint over already-folded text: bit `b & 63` is set for every ASCII byte
/// `b` in `[0x20, 0x7e]` (excluding whitespace). Since `Row::matches` requires a substring hit in `title_low`
/// or `url_low`, any query whose mask has a bit absent from a row's union mask cannot match that row.
#[inline]
fn ascii_mask(s: &str) -> u64 {
    let mut m = 0u64;
    for &b in s.as_bytes() {
        if b > b' ' && b < 0x7f {
            m |= 1u64 << (b & 63);
        }
    }
    m
}

impl Row {
    fn new(e: HistoryEntry) -> Self {
        let url_ascii = e.url.is_ascii();
        let title_ascii = e.title.is_ascii();
        let url_low = if url_ascii { e.url.to_ascii_lowercase() } else { fold(&e.url) };
        let title_low = if title_ascii { e.title.to_ascii_lowercase() } else { fold(&e.title) };
        Self { url_low, title_low, url_ascii, title_ascii, e }
    }
    fn mask(&self) -> u64 {
        ascii_mask(&self.url_low) | ascii_mask(&self.title_low)
    }
    fn key(&self) -> (i64, &str) {
        (self.e.visited_at, self.e.id.as_str())
    }
    /// The same predicate as the scan (`contains_folded` on title or url), with a cheap substring prefilter first:
    /// every `contains_folded` hit is a substring of the folded text, so the prefilter never drops one.
    /// When a field is pure ASCII, every char maps 1:1 to its folded byte so `contains` is already exact.
    #[inline]
    fn matches(&self, t: &str) -> bool {
        (self.title_low.contains(t) && (self.title_ascii || contains_folded(&self.e.title, t)))
            || (self.url_low.contains(t) && (self.url_ascii || contains_folded(&self.e.url, t)))
    }
}

/// Every history row, ascending by `(visited_at, id)` (the scan's order, reversed).
pub(crate) struct HistoryIndex {
    rows: Vec<Row>,
    /// Parallel 8-byte ASCII masks so search queries reject non-matches without chasing row string pointers.
    masks: Vec<u64>,
    at_of: HashMap<String, i64>,
}

impl HistoryIndex {
    fn from_entries(entries: Vec<HistoryEntry>) -> Self {
        let mut rows: Vec<Row> = entries.into_iter().map(Row::new).collect();
        rows.sort_unstable_by(|a, b| a.key().cmp(&b.key()));
        rows.dedup_by(|a, b| a.e.id == b.e.id);
        let masks = rows.iter().map(Row::mask).collect();
        let at_of = rows.iter().map(|r| (r.e.id.clone(), r.e.visited_at)).collect();
        Self { rows, masks, at_of }
    }

    fn find(&self, at: i64, id: &str) -> Result<usize, usize> {
        self.rows.binary_search_by(|r| r.key().cmp(&(at, id)))
    }

    /// Idempotent by id: a row the build already read is replaced, not repeated. New visits land at the end.
    fn upsert(&mut self, e: HistoryEntry) {
        if let Some(&at) = self.at_of.get(&e.id) {
            if let Ok(i) = self.find(at, &e.id) {
                self.rows.remove(i);
                self.masks.remove(i);
            }
        }
        let i = match self.find(e.visited_at, &e.id) {
            Ok(i) | Err(i) => i,
        };
        self.at_of.insert(e.id.clone(), e.visited_at);
        let row = Row::new(e);
        let mask = row.mask();
        self.rows.insert(i, row);
        self.masks.insert(i, mask);
    }

    fn set_title(&mut self, id: &str, title: &str) {
        let Some(&at) = self.at_of.get(id) else { return };
        if let Ok(i) = self.find(at, id) {
            let r = &mut self.rows[i];
            r.e.title = title.to_string();
            r.title_ascii = title.is_ascii();
            r.title_low = if r.title_ascii { title.to_ascii_lowercase() } else { fold(title) };
            self.masks[i] = r.mask();
        }
    }

    fn remove_id(&mut self, id: &str) {
        let Some(at) = self.at_of.remove(id) else { return };
        if let Ok(i) = self.find(at, id) {
            self.rows.remove(i);
            self.masks.remove(i);
        }
    }

    fn apply(&mut self, op: Op) {
        match op {
            Op::Upsert(e) => self.upsert(e),
            Op::Title(id, title) => self.set_title(&id, &title),
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.rows.len()
    }

    /// The rows `Store::history_query_page` would return for `q` (same filters, order, limit and token rule),
    /// without the scan's 100,000-row ceiling.
    pub(crate) fn query(&self, q: &HistoryQuery, before_row: Option<(i64, &str)>) -> Vec<HistoryEntry> {
        let limit = if q.limit == 0 { 50 } else { q.limit.min(1000) };
        let q_low = q.q.as_deref().map(fold).unwrap_or_default();
        let tokens: Vec<&str> = q_low.split_whitespace().collect();
        let q_mask: u64 = tokens.iter().fold(0u64, |acc, t| acc | ascii_mask(t));
        let start = q.since.map_or(0, |s| self.rows.partition_point(|r| r.e.visited_at < s));
        let mut end = self.rows.len();
        if let Some(b) = q.before {
            end = end.min(self.rows.partition_point(|r| r.e.visited_at < b));
        }
        if let Some(c) = before_row {
            end = end.min(self.rows.partition_point(|r| r.key() < c));
        }
        let mut out = Vec::new();
        if start >= end {
            return out;
        }
        let has_tokens = !tokens.is_empty();
        for i in (start..end).rev() {
            if q_mask != 0 && (self.masks[i] & q_mask) != q_mask {
                continue;
            }
            let r = &self.rows[i];
            let a = &r.e.actor;
            if q.actor_kind.as_ref().is_some_and(|k| *k != a.kind)
                || q.run.as_ref().is_some_and(|run| a.run.as_ref() != Some(run))
            {
                continue;
            }
            match q.profile.as_deref() {
                None => {}
                Some("personal") if a.profile.is_some() => continue,
                Some("personal") => {}
                Some(p) if a.profile.as_deref() != Some(p) => continue,
                Some(_) => {}
            }
            if has_tokens && !tokens.iter().all(|t| r.matches(t)) {
                continue;
            }
            out.push(r.e.clone());
            if out.len() >= limit {
                break;
            }
        }
        out
    }
}

enum Op {
    Upsert(HistoryEntry),
    Title(String, String),
}

struct Build {
    ticket: u64,
    epoch: u64,
    /// Writes committed while the build reads; replayed onto it before it is installed.
    pending: Vec<Op>,
    /// A delete or lifecycle change happened since the build began: its snapshot may hold rows that are gone.
    poisoned: bool,
}

#[derive(Default)]
struct Slot {
    index: Option<HistoryIndex>,
    build: Option<Build>,
    tickets: u64,
}

#[derive(Default)]
pub(crate) struct HistoryIndexCache {
    slot: RwLock<Slot>,
}

impl HistoryIndexCache {
    fn read(&self) -> RwLockReadGuard<'_, Slot> {
        self.slot.read().unwrap_or_else(|p| p.into_inner())
    }

    fn write(&self) -> RwLockWriteGuard<'_, Slot> {
        self.slot.write().unwrap_or_else(|p| p.into_inner())
    }

    /// Lifecycle change (called by `Protection::set` under the state write lock). Returns the displaced index so
    /// the caller frees it after releasing the lock.
    pub(crate) fn reset(&self) -> Option<HistoryIndex> {
        let mut s = self.write();
        if let Some(b) = s.build.as_mut() {
            b.poisoned = true;
        }
        s.index.take()
    }

    /// Rows were deleted (any clause, erase, retention): drop the index; the next search rebuilds.
    pub(crate) fn invalidate(&self) {
        drop(self.reset());
    }

    /// One row was deleted by id: patch an already-built index incrementally instead of dropping up to 200k rows
    /// (which would force 400k AEAD decryptions on the next search). Any in-flight build is still poisoned so it
    /// cannot install a stale snapshot containing the deleted row.
    pub(crate) fn removed_id(&self, id: &str) {
        let mut s = self.write();
        if let Some(b) = s.build.as_mut() {
            b.poisoned = true;
        }
        if let Some(ix) = s.index.as_mut() {
            ix.remove_id(id);
        }
    }

    /// A committed insert or import (call under the write guard).
    pub(crate) fn inserted(&self, e: &HistoryEntry) {
        let mut s = self.write();
        if let Some(b) = s.build.as_mut() {
            b.pending.push(Op::Upsert(e.clone()));
        }
        if let Some(ix) = s.index.as_mut() {
            ix.upsert(e.clone());
        }
    }

    /// A committed title change (call under the write guard).
    pub(crate) fn titled(&self, id: &str, title: &str) {
        let mut s = self.write();
        if let Some(b) = s.build.as_mut() {
            b.pending.push(Op::Title(id.to_string(), title.to_string()));
        }
        if let Some(ix) = s.index.as_mut() {
            ix.set_title(id, title);
        }
    }

    pub(crate) fn query(&self, q: &HistoryQuery, before_row: Option<(i64, &str)>) -> Option<Vec<HistoryEntry>> {
        self.read().index.as_ref().map(|ix| ix.query(q, before_row))
    }

    pub(crate) fn is_built(&self) -> bool {
        self.read().index.is_some()
    }

    /// Start a build for key generation `epoch`; `None` while another build runs (the caller scans instead).
    fn begin(&self, epoch: u64) -> Option<u64> {
        let mut s = self.write();
        if s.build.is_some() || s.index.is_some() {
            return None;
        }
        s.tickets += 1;
        let ticket = s.tickets;
        s.build = Some(Build { ticket, epoch, pending: Vec::new(), poisoned: false });
        Some(ticket)
    }

    /// Install the build when nothing invalidated it and the key generation is still `epoch_now`.
    fn finish(&self, ticket: u64, epoch_now: u64, entries: Option<Vec<HistoryEntry>>) -> bool {
        // Build the sorted/folded index outside the lock so concurrent readers and writers aren't stalled.
        let built = entries.map(HistoryIndex::from_entries);
        let (ok, discard) = {
            let mut s = self.write();
            match (s.build.take_if(|b| b.ticket == ticket), built) {
                (Some(b), Some(mut ix)) if !b.poisoned && b.epoch == epoch_now => {
                    for op in b.pending {
                        ix.apply(op);
                    }
                    (true, s.index.replace(ix))
                }
                (_, leftover) => (false, leftover),
            }
        };
        drop(discard);
        ok
    }
}

impl Store {
    /// Answer a history query from the decrypted index. `Ok(None)`: not available, scan instead (no index and no
    /// search terms, locked, too many rows, or a concurrent build or delete).
    pub(crate) fn history_from_index(
        &self,
        q: &HistoryQuery,
        before_row: Option<(i64, &str)>,
    ) -> MiniResult<Option<Vec<HistoryEntry>>> {
        let cache = self.protection.history_index();
        if let Some(out) = cache.query(q, before_row) {
            return Ok(Some(out));
        }
        // A plain listing reads only `limit` rows; it is not worth a build. A search is.
        if q.q.as_deref().is_none_or(|s| s.trim().is_empty()) || self.protection.lock_reason().is_some() {
            return Ok(None);
        }
        if self.history_count()? > MAX_ROWS {
            return Ok(None);
        }
        let epoch = self.protection.write_epoch();
        let Some(ticket) = cache.begin(epoch) else { return Ok(None) };
        let read = self.history_read_all();
        let built = match read {
            Ok(entries) => cache.finish(ticket, self.protection.write_epoch(), Some(entries)),
            Err(e) => {
                cache.finish(ticket, epoch, None);
                return Err(e);
            }
        };
        Ok(if built { cache.query(q, before_row) } else { None })
    }

    /// Every history row, unsealed (the build's snapshot).
    fn history_read_all(&self) -> MiniResult<Vec<HistoryEntry>> {
        #[allow(clippy::type_complexity)]
        let raw: Vec<(String, i64, String, Option<String>, Option<String>, String, String, Option<String>, Option<String>)> = {
            let sql = format!("SELECT id, visited_at, actor_kind, run_id, app_id, url, title, profile, {} FROM history", self.history_place_sql());
            let conn = self.reader();
            let mut st = conn
                .prepare_cached(&sql)
                .map_err(db_err)?;
            let rows = st
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)))
                .map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let opener = self.protection.batch_opener("history");
        let mut out = Vec::with_capacity(raw.len());
        for (id, at, kind, run, app, url, title, profile, workspace) in raw {
            let read = opener.open(&hist_aad(&id, "url"), &url).and_then(|url| Ok((url, opener.open(&hist_aad(&id, "title"), &title)?)));
            let Some((url, title)) = self.unless_damaged(read)? else { continue };
            out.push(HistoryEntry { id, url, title, visited_at: at, actor: HistoryActor { kind, run, app, profile }, workspace });
        }
        Ok(out)
    }

    /// True once a search has built the decrypted history index for the current key generation (tests, metrics).
    pub fn history_index_built(&self) -> bool {
        self.protection.history_index().is_built()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("mini.db")).unwrap();
        (dir, s)
    }

    fn protected() -> (tempfile::TempDir, Store, mini_seal::keyring::Unlocked) {
        let (dir, s) = store();
        let os = mini_seal::osstore::MemoryKeyStore::new();
        let created = mini_seal::Keyring::create(&dir.path().join("keys"), &mini_seal::CreateOptions::new(&protect::STORES), &os).unwrap();
        s.protection().install(&created.unlocked).unwrap();
        (dir, s, created.unlocked)
    }

    fn visit(i: i64, url: &str, title: &str, kind: &str, run: Option<&str>, profile: Option<&str>) -> HistoryEntry {
        HistoryEntry {
            id: format!("hv_{i:05}"),
            url: url.into(),
            title: title.into(),
            // Repeated times on purpose: the order must fall back to the id like the scan's.
            visited_at: 1_000 + i / 3,
            actor: HistoryActor { kind: kind.into(), run: run.map(String::from), app: None, profile: profile.map(String::from) },
            workspace: None,
        }
    }

    fn seed(s: &Store, n: i64) {
        let hosts = ["alpha.example", "Beta.Example", "gamma.test", "ünïcode.example", "İstanbul.example"];
        for i in 0..n {
            let h = hosts[(i % 5) as usize];
            let kind = if i % 4 == 0 { "agent" } else { "person" };
            let run = (kind == "agent").then_some(if i % 8 == 0 { "run_a" } else { "run_b" });
            let profile = (i % 6 == 0).then_some("project-x");
            s.history_insert(&visit(i, &format!("https://{h}/p/{i}"), &format!("Page {i} on {h}"), kind, run, profile)).unwrap();
        }
    }

    /// The scan as it was: the SQL path with the index out of the way.
    fn scan(s: &Store, q: &HistoryQuery, before: Option<(i64, &str)>) -> Vec<HistoryEntry> {
        s.protection.history_index().invalidate();
        s.history_query_page_scan(q, before).unwrap()
    }

    fn queries() -> Vec<HistoryQuery> {
        let q = |text: &str| HistoryQuery { q: Some(text.into()), limit: 1000, ..Default::default() };
        vec![
            q("alpha"),
            q("BETA example"),
            q("ünï"),
            q("i̇stanbul"),
            q("page 1"),
            q("nothing-matches"),
            HistoryQuery { q: Some("example".into()), actor_kind: Some("agent".into()), limit: 7, ..Default::default() },
            HistoryQuery { q: Some("p".into()), run: Some("run_a".into()), limit: 1000, ..Default::default() },
            HistoryQuery { q: Some("page".into()), profile: Some("personal".into()), limit: 40, ..Default::default() },
            HistoryQuery { q: Some("page".into()), profile: Some("project-x".into()), limit: 1000, ..Default::default() },
            HistoryQuery { q: Some("page".into()), since: Some(1_010), before: Some(1_030), limit: 1000, ..Default::default() },
            HistoryQuery { q: Some("page".into()), limit: 0, ..Default::default() },
        ]
    }

    #[test]
    fn index_answers_exactly_what_the_scan_does() {
        let (_d, s, _k) = protected();
        seed(&s, 150);
        for q in queries() {
            let expected = scan(&s, &q, None);
            let got = s.history_query(&q).unwrap();
            assert!(s.history_index_built(), "a search builds the index");
            assert_eq!(got, expected, "query {:?}", q.q);
            // Keyset paging continues identically.
            if let Some(last) = expected.get(2) {
                let cursor = Some((last.visited_at, last.id.as_str()));
                let page = s.history_query_page(&q, cursor).unwrap();
                assert_eq!(page, scan(&s, &q, cursor), "paged query {:?}", q.q);
            }
        }
    }

    #[test]
    fn inserts_and_titles_update_the_index_and_deletes_drop_it() {
        let (_d, s, _k) = protected();
        seed(&s, 20);
        let q = HistoryQuery { q: Some("fresh".into()), limit: 10, ..Default::default() };
        assert!(s.history_query(&q).unwrap().is_empty());
        assert!(s.history_index_built());

        s.history_insert(&visit(500, "https://fresh.example/", "Fresh", "person", None, None)).unwrap();
        assert!(s.history_index_built(), "an insert patches the index, it does not drop it");
        assert_eq!(s.history_query(&q).unwrap().len(), 1);

        assert!(s.history_update_title("hv_00500", "Renamed").unwrap());
        let renamed = HistoryQuery { q: Some("renamed".into()), limit: 10, ..Default::default() };
        assert_eq!(s.history_query(&renamed).unwrap()[0].title, "Renamed");
        assert_eq!(s.history_query(&q).unwrap().len(), 1, "still found by its url");

        let old = HistoryEntry { id: "hv_00500".into(), ..visit(0, "https://other.example/", "Other", "person", None, None) };
        assert!(!s.history_import(&old).unwrap(), "an existing id is left alone");
        assert_eq!(s.history_query(&renamed).unwrap().len(), 1);

        s.history_delete_id("hv_00500").unwrap();
        assert!(s.history_index_built(), "a single-row delete patches the index incrementally");
        assert!(s.history_query(&q).unwrap().is_empty(), "the deleted row is gone from the index");

        s.history_delete_since(i64::MAX).unwrap();
        assert!(!s.history_index_built(), "a bulk delete drops the index");
    }

    #[test]
    fn a_lock_drops_the_plaintext_index_and_a_locked_search_fails_as_before() {
        let (_d, s, keys) = protected();
        seed(&s, 10);
        let q = HistoryQuery { q: Some("alpha".into()), limit: 10, ..Default::default() };
        assert!(!s.history_query(&q).unwrap().is_empty());
        assert!(s.history_index_built());

        s.protection().lock();
        assert!(!s.history_index_built(), "locking drops the decrypted index");
        assert!(s.history_query(&q).is_err(), "a locked store still refuses the search");
        assert!(!s.history_index_built(), "and builds nothing while locked");

        s.protection().install(&keys).unwrap();
        assert!(!s.history_index_built(), "an unlock starts empty");
        assert!(!s.history_query(&q).unwrap().is_empty());
        assert!(s.history_index_built());
    }

    #[test]
    fn a_plain_listing_does_not_build_but_uses_a_built_index() {
        let (_d, s, _k) = protected();
        seed(&s, 30);
        let list = HistoryQuery { limit: 5, ..Default::default() };
        let before = s.history_query(&list).unwrap();
        assert!(!s.history_index_built());
        s.history_query(&HistoryQuery { q: Some("page".into()), limit: 1, ..Default::default() }).unwrap();
        assert!(s.history_index_built());
        assert_eq!(s.history_query(&list).unwrap(), before);
    }

    #[test]
    fn a_build_overtaken_by_a_delete_or_lifecycle_change_is_not_installed() {
        let (_d, s, _k) = protected();
        seed(&s, 5);
        let cache = s.protection().history_index();
        let epoch = s.protection().write_epoch();

        let t = cache.begin(epoch).unwrap();
        assert!(cache.begin(epoch).is_none(), "one build at a time");
        let snapshot = s.history_read_all().unwrap();
        s.history_delete_id("hv_00001").unwrap();
        assert!(!cache.finish(t, epoch, Some(snapshot)), "a delete during the build poisons it");

        let t = cache.begin(epoch).unwrap();
        let snapshot = s.history_read_all().unwrap();
        s.history_insert(&visit(900, "https://late.example/", "Late", "person", None, None)).unwrap();
        assert!(cache.finish(t, epoch, Some(snapshot)), "an insert during the build is replayed, not fatal");
        let late = HistoryQuery { q: Some("late".into()), limit: 10, ..Default::default() };
        assert_eq!(cache.query(&late, None).unwrap().len(), 1);
        assert_eq!(cache.read().index.as_ref().unwrap().len(), 5, "4 seeded rows left plus the late one, no duplicate");

        cache.invalidate();
        let t = cache.begin(epoch).unwrap();
        let snapshot = s.history_read_all().unwrap();
        assert!(!cache.finish(t, epoch + 1, Some(snapshot)), "a key generation change discards it");
    }
}
