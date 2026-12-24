//! Candidate index for `storage.docs` search (Notes): one in-memory index per namespace, the cache journal that
//! tracks it, and the `Store` API (`docs_candidates`, `docs_recent`, `docs_prewarm`) at the end of this file.
//!
//! The index is a throwaway, per-namespace SQLite `:memory:` connection built from a stream of already-opened KV rows
//! (`key`, document JSON). It keeps only: the key, one "verify in JS" flag, a few narrowly typed metadata numbers and,
//! for almost every text, an FTS5 trigram index over `text` (contentless: the text itself is not stored as a column, the
//! document JSON never is). It answers one question: "which keys could contain this already-lowercased term?" with a
//! superset of the keys whose `text.toLowerCase().includes(term)` is true, in KV key (byte) order, or an explicit
//! [`Fallback`] — never a partial set. Ranking, snippets and the exact check stay in JS.
//!
//! Superset argument, per row:
//! - The row is always included (`verify = 1`) unless its JSON is strict RFC 8259, `text` is a string found exactly once
//!   along its path (JSON1 takes the first duplicate, `JSON.parse` the last), and the decoded text is valid UTF-8
//!   without NUL and without the two characters JS lowercases to ASCII letters (see [`folds_as_ascii`]).
//! - In such a text the ASCII letters of `text.toLowerCase()` are exactly the ASCII letters of the text, folded, which
//!   is what the trigram tokenizer (`case_sensitive 0`) does to them. An ASCII-graphic term of >= 3 bytes can only lie
//!   inside a run of ASCII, whatever stands around it, so a quoted phrase match of it finds every row that holds it.
//!   (The tokenizer may fold a few more characters to ASCII, such as U+017F: at worst one more key for JS to look at.)
//! - Notes requires every query word (`ws.every(w => body.includes(w))`), so matching one chosen word is a superset.
//!
//! A query may carry a facet ([`mini_contract::DocumentFacet`]) over the one string a Notes row keeps for it
//! (`docs.kind`, from `$.kind`; see [`DocsFields`]). The column is exact for every row the index trusts, so a facet
//! only removes keys that the JS rule would reject; `verify = 1` rows stay candidates whatever the facet.
//!
//! Budgets are checked in Rust before any SQLite work for a row, and the database is hard-capped per connection with
//! `max_page_count` (an over-cap write fails with `SQLITE_FULL`). Any failure drops the connection: nothing partial is
//! ever queryable. No process-global SQLite limits are touched.
//!
//! Repair ([`DocsIndex::apply`]): a batch of single-key puts/deletes runs in one transaction through the same row code
//! as the build. The FTS table is `contentless_delete = 1` (SQLite >= 3.43), so a row's trigrams are removed by rowid
//! without the original text; that option is incompatible with `columnsize = 0`, so `docs_fts_docsize` now keeps a
//! size and an origin integer per indexed row. `docs.bytes` (key + JSON length) keeps the input budget enforceable after
//! edits. A failed batch (stream error, budget, `SQLITE_FULL`) drops the connection like a failed build: the caller
//! falls back or rebuilds; a half-applied batch is never queryable.
//!
//! Agent chats ([`Profile::AgentChats`]) use the same `docs` table, limits code, journal and repair, with three
//! differences:
//! - What is indexed is not a JSON path but the projection of the stored conversation ([`agent_conv::project`]): the
//!   text the person typed and the model's message text, folded, as one borrowed string of at most 256 KiB. Tool
//!   input and output, attachments, images, reasoning, branches, checkpoints and the title are never read, so none of
//!   their grams reach the index. A record the projection refuses (unreadable, a duplicated read key, a shape JS
//!   throws on, a longer body) is a `verify = 1` row: always a candidate, never indexed.
//! - Nothing goes to FTS5. A `verify = 0` chat row carries `docs.sig`, a lossy gram signature of its body
//!   ([`agent_signature`]), written and deleted with the row itself. A query scans the rows: `verify = 1` rows and
//!   rows whose signature may contain every gram of the term are candidates. The page cap therefore bounds bits,
//!   not postings, and varied chats fit where a trigram index would not.
//! - The superset argument: the projection's contract is that for an ASCII-graphic term `body.contains(term)` equals
//!   the JS `texts.join("\n").toLowerCase().includes(term)`, and a signature never misses a byte substring of its
//!   body that is graphic ASCII (both sides ASCII-folded). Signature false positives only add candidates.
//!
//! The Agent's rule also accepts a chat whose *title* holds the word; titles are not in the index (the chat list
//! has them), so the JS caller must add its title matches to the candidates before applying the exact rule. There
//! is no metadata: [`DocsIndex::recent`] on an Agent index is [`Fallback::MetadataUnusable`].

use rusqlite::{params, types::ValueRef, Connection, ErrorCode};

mod agent_conv;
mod agent_signature;
mod cache;
mod list;
mod store;

pub(crate) use cache::DocsCache;
pub use store::{DocsBuild, DocsPrewarm, DocsSearch};

#[cfg(test)]
mod index_tests;

/// Keys the index covers inside one namespace: `note:` up to (not including) `note;`, i.e. `next_prefix("note:")`.
pub const NOTE_PREFIX: &str = "note:";
const NOTE_END: &str = "note;";
/// Agent chats: `conv:` up to (not including) `conv;`. Sibling keys such as `conv-lock:` sort outside the range.
const CONV_PREFIX: &str = "conv:";
const CONV_END: &str = "conv;";
pub use Fallback as DocsFallback;

/// The app-owned collection an index covers: its key range, what is extracted from a row, and its limits. The host
/// picks it per call through a typed `Store` method; it is never derived from the namespace string. A cache slot
/// belongs to one (profile, namespace) pair, so an index built for one profile cannot answer for another, and a
/// write only reaches the slot of the profile whose key range holds its key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Profile {
    Notes,
    AgentChats,
}

impl Profile {
    /// The half-open key range `[start, end)` inside a namespace.
    fn range(self) -> (&'static str, &'static str) {
        match self {
            Self::Notes => (NOTE_PREFIX, NOTE_END),
            Self::AgentChats => (CONV_PREFIX, CONV_END),
        }
    }

    /// The profile whose key range holds `key` (the ranges are disjoint), if any.
    fn of_key(key: &str) -> Option<Self> {
        [Self::Notes, Self::AgentChats]
            .into_iter()
            .find(|p| key.starts_with(p.range().0))
    }

    fn source(self) -> Source {
        match self {
            Self::Notes => Source::Fields(NOTES_FIELDS),
            Self::AgentChats => Source::AgentConv,
        }
    }
}

/// What a row contributes to the index.
#[derive(Clone, Copy, Debug)]
enum Source {
    /// JSON paths, probed with JSON1 (Notes).
    Fields(DocsFields),
    /// The projection of a stored Agent conversation; no metadata.
    AgentConv,
}

/// Notes' field layout: `text`, `updatedAt` (number), `pinned` (boolean), `trashedAt` (number, absent when live),
/// and `kind` as the facet (a string, absent on a plain note).
pub const NOTES_FIELDS: DocsFields = DocsFields {
    text: "$.text",
    updated: Some("$.updatedAt"),
    pinned: Some("$.pinned"),
    trashed: Some("$.trashedAt"),
    facet: Some("$.kind"),
};

/// The longest facet string the index keeps, and the longest a filter may name.
pub(crate) const MAX_FACET_BYTES: usize = 64;

/// JSON paths of the indexed fields. Each must be `$.ident(.ident){0,3}` with `ident = [A-Za-z_][A-Za-z0-9_]{0,63}`.
/// `updated` must be a JSON number, `pinned` a JSON boolean, `trashed` a JSON number or absent; any other shape (or a
/// duplicated label) marks metadata unusable and [`DocsIndex::recent`] falls back. Text search never depends on them.
///
/// `facet` is one string the index keeps per row so a list or a search can be narrowed to it (`docs.kind`). The
/// column is exact or the row is not trusted at all:
/// - absent, not a string, or longer than [`MAX_FACET_BYTES`]: `NULL`. No filter value equals it, in JS either.
/// - a string written without escapes: its bytes, which are what `JSON.parse` gives.
/// - a string written with an escape: JSON1 and `JSON.parse` can disagree on the decoded value (`\u0000`, lone
///   surrogates), so the row is handled like a duplicated label: `verify = 1`, metadata unusable.
#[derive(Clone, Copy, Debug)]
pub struct DocsFields {
    pub text: &'static str,
    pub updated: Option<&'static str>,
    pub pinned: Option<&'static str>,
    pub trashed: Option<&'static str>,
    pub facet: Option<&'static str>,
}

#[derive(Clone, Copy, Debug)]
pub struct DocsLimits {
    /// Rows accepted before the build gives up.
    pub max_rows: usize,
    /// Bytes of one row (key + JSON).
    pub max_row_bytes: usize,
    /// Bytes of all rows (keys + JSON) streamed into the build.
    pub max_input_bytes: usize,
    /// Hard cap on the in-memory database (`max_page_count * page_size`).
    pub max_db_bytes: u64,
    /// More candidates than this is a fallback, not a truncated answer.
    pub max_candidates: usize,
}

impl Default for DocsLimits {
    fn default() -> Self {
        Self {
            max_rows: 20_000,
            max_row_bytes: 1 << 20,
            max_input_bytes: 32 << 20,
            max_db_bytes: 96 << 20,
            max_candidates: 500,
        }
    }
}

/// Why the caller must do the full JS scan instead.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fallback {
    /// No query word is ASCII graphic (0x21..=0x7E) with 3..=256 bytes.
    NoSafeTerm,
    /// More than `max_candidates` keys would be returned.
    TooManyCandidates,
    RowBudget,
    InputBudget,
    /// The database hit `max_page_count` (SQLITE_FULL).
    MemoryBudget,
    /// The row iterator failed, a key repeated, or a field path is outside the narrow grammar.
    BadInput,
    /// Metadata is missing or not narrowly typed on some row (only for [`DocsIndex::recent`]).
    MetadataUnusable,
    /// SQLite could not open, build or run the query.
    Unavailable,
}

/// Receives the caller's rows one borrowed `(key, json)` at a time, inside the caller's scan (e.g. inside
/// `Protection::open_with`, whose plaintext `&str` is wiped when its closure returns). Nothing passed in is kept by
/// Rust: each row is checked against the budgets, probed and written to SQLite before the call returns.
///
/// The first failure is sticky: every later call returns it, and the build or batch fails with it even if the scan
/// swallowed the error and returned `Ok`. A scan `Err` with no sink failure is [`Fallback::BadInput`].
pub struct DocsSink<'c> {
    conn: &'c Connection,
    source: &'c Source,
    lim: &'c DocsLimits,
    /// Build: every put is a fresh row (a repeated key is `BadInput`). Repair: a put replaces in place.
    building: bool,
    totals: Totals,
    /// Repair only: key + JSON bytes of the puts seen in this batch.
    streamed: usize,
    failed: Option<Fallback>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DocsAnswer {
    /// Distinct keys in ascending byte order (the order of `ORDER BY key` on the `kv` table).
    Keys(Vec<String>),
    Fallback(Fallback),
}

pub struct DocsIndex {
    state: Result<Built, Fallback>,
    source: Source,
    limits: DocsLimits,
}

struct Built {
    conn: Connection,
    totals: Totals,
}

/// Running totals, checked in Rust against [`DocsLimits`] before any SQLite work for a row.
#[derive(Clone, Copy, Default)]
struct Totals {
    rows: usize,
    /// Sum of key + JSON bytes of the current rows.
    bytes: usize,
    /// Rows whose metadata is not narrowly typed (`updated IS NULL`); `recent` needs zero.
    meta_bad: usize,
}

/// What a row replaced or deleted held, as far as the totals and the FTS table care.
struct Old {
    id: i64,
    /// The row has FTS5 trigrams (Notes, `verify = 0`). Agent rows never do: their signature is a `docs` column.
    fts: bool,
    bytes: usize,
    meta_bad: bool,
}

const SCHEMA: &str = "
    PRAGMA temp_store = MEMORY;
    PRAGMA secure_delete = ON;
    PRAGMA trusted_schema = OFF;
    CREATE TABLE docs (
        id INTEGER PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        verify INTEGER NOT NULL,
        pinned INTEGER,
        updated REAL,
        trashed INTEGER,
        bytes INTEGER NOT NULL,
        sig BLOB,
        kind TEXT
    );
    CREATE VIRTUAL TABLE docs_fts USING fts5(
        text, content = '', contentless_delete = 1, tokenize = 'trigram case_sensitive 0'
    );
";

/// One pass of JSON1 over the row: the type and value at each path, and the largest number of times any of the paths
/// occurs as a `json_tree` full key (duplicated labels, also via escapes such as `text`, show up as repeats).
const PROBE: &str = "
    SELECT json_type(?1, ?2), json_extract(?1, ?2),
           json_type(?1, ?3), json_extract(?1, ?3),
           json_type(?1, ?4), json_extract(?1, ?4),
           json_type(?1, ?5), json_extract(?1, ?5),
           (SELECT max(n) FROM (SELECT count(*) AS n FROM json_tree(?1)
                                WHERE fullkey IN (?2, ?3, ?4, ?5, ?6) GROUP BY fullkey)),
           json_type(?1, ?6), json_extract(?1, ?6), ?1 -> ?6
";

/// `verify = 1` rows are candidates whatever the facet: nothing the index holds about them is trusted.
fn candidates_sql() -> String {
    format!(
        "SELECT d.key FROM docs_fts f JOIN docs d ON d.id = f.rowid WHERE docs_fts MATCH ?1 AND {}
         UNION ALL SELECT key FROM docs WHERE verify = 1 LIMIT ?2",
        list::facet_sql(3)
    )
}

impl DocsIndex {
    /// Builds from the rows the caller's `scan` feeds to [`DocsSink::put`], one borrowed `(key, json)` at a time.
    /// Never fails: a build that cannot finish within its limits returns an index whose every query is that
    /// [`Fallback`]. `scan` is not called when a field path is bad or SQLite cannot open.
    #[cfg(test)] // the store builds by profile
    pub fn build<E>(
        fields: &DocsFields,
        limits: DocsLimits,
        scan: impl FnOnce(&mut DocsSink<'_>) -> Result<(), E>,
    ) -> Self {
        Self::build_from(Source::Fields(*fields), limits, scan)
    }

    /// Build from the profile's stored rows, using Notes fields or the Agent conversation projection.
    pub(crate) fn build_profile<E>(
        profile: Profile,
        limits: DocsLimits,
        scan: impl FnOnce(&mut DocsSink<'_>) -> Result<(), E>,
    ) -> Self {
        Self::build_from(profile.source(), limits, scan)
    }

    fn build_from<E>(
        source: Source,
        limits: DocsLimits,
        scan: impl FnOnce(&mut DocsSink<'_>) -> Result<(), E>,
    ) -> Self {
        Self {
            state: build_inner(&source, &limits, scan),
            source,
            limits,
        }
    }

    /// Applies one batch atomically, with the build's fields and limits; returns the new row count. `scan` feeds the
    /// batch's changes, in commit order, to [`DocsSink::put`] (insert or replace; the last write of a key wins) and
    /// [`DocsSink::delete`] (an absent key is a no-op, as in the KV store). Any failure (scan error, row/input/memory
    /// budget, SQLite error) makes the index unusable with that [`Fallback`] (the caller falls back or rebuilds). An
    /// already-unusable index returns its fallback without calling `scan`.
    pub fn apply<E>(
        &mut self,
        scan: impl FnOnce(&mut DocsSink<'_>) -> Result<(), E>,
    ) -> Result<usize, Fallback> {
        // Taken out for the batch: if `scan` panics, the connection (and its open transaction) is dropped during the
        // unwind and the index stays `Unavailable`, so a half-applied batch is never queryable.
        let mut b = match std::mem::replace(&mut self.state, Err(Fallback::Unavailable)) {
            Ok(b) => b,
            Err(f) => {
                self.state = Err(f);
                return Err(f);
            }
        };
        match ingest(&b.conn, &self.source, &self.limits, false, b.totals, scan) {
            Ok(t) => {
                b.totals = t;
                self.state = Ok(b);
                self.status()
            }
            Err(f) => {
                self.state = Err(f); // `b` drops here: the connection and its open transaction
                Err(f)
            }
        }
    }

    /// Rows indexed, or why the index is unavailable.
    pub fn status(&self) -> Result<usize, Fallback> {
        self.state.as_ref().map(|b| b.totals.rows).map_err(|f| *f)
    }

    /// Bench only: FTS5 `optimize` (merge all segments, dropping tombstoned postings).
    #[doc(hidden)]
    #[allow(dead_code)] // maintenance/bench hook; not wired into the store yet
    pub fn fts_optimize(&self) -> bool {
        let Ok(b) = &self.state else { return false };
        b.conn
            .execute_batch("INSERT INTO docs_fts (docs_fts) VALUES ('optimize')")
            .is_ok()
    }

    /// Database size in bytes (`page_count * page_size`).
    #[allow(dead_code)] // maintenance/bench hook; not wired into the store yet
    pub fn db_bytes(&self) -> Option<u64> {
        let b = self.state.as_ref().ok()?;
        b.conn
            .query_row(
                "SELECT (SELECT page_count FROM pragma_page_count()) * (SELECT page_size FROM pragma_page_size())",
                [],
                |r| r.get::<_, i64>(0),
            )
            .ok()
            .map(|n| n as u64)
    }

    /// Keys that may contain every word in `terms` (already lowercased and split by the caller). One eligible word is
    /// chosen — the longest, earliest on ties — and rows needing exact JS verification are always included.
    #[cfg(test)] // the store always asks through `candidates_within`
    pub fn candidates<S: AsRef<str>>(&self, terms: &[S]) -> DocsAnswer {
        self.candidates_within(terms, None)
    }

    /// [`DocsIndex::candidates`] without the rows known to be outside `facet`. Agent chats have no facet: every
    /// candidate is returned.
    pub fn candidates_within<S: AsRef<str>>(
        &self,
        terms: &[S],
        facet: Option<&mini_contract::DocumentFacet>,
    ) -> DocsAnswer {
        let b = match &self.state {
            Ok(b) => b,
            Err(f) => return DocsAnswer::Fallback(*f),
        };
        let Some(term) = pick_term(terms) else {
            return DocsAnswer::Fallback(Fallback::NoSafeTerm);
        };
        if let Source::AgentConv = self.source {
            return self.signature_keys(&b.conn, term);
        }
        let (set, wanted) = match list::facet_params(facet) {
            Ok(bound) => bound,
            Err(f) => return DocsAnswer::Fallback(f),
        };
        let phrase = format!("\"{}\"", term.replace('"', "\"\""));
        let mut answer = self.keys(
            &b.conn,
            &candidates_sql(),
            params![
                phrase,
                limit_plus_one(self.limits.max_candidates),
                set,
                wanted
            ],
        );
        if let DocsAnswer::Keys(keys) = &mut answer {
            keys.sort_unstable();
        }
        answer
    }

    /// Live (not trashed) keys that could be among the first `n` of Notes' recent order (pinned first, then newest).
    /// All rows tied with the n-th on (pinned, updated) are included, because JS breaks ties with `localeCompare`;
    /// the caller sorts and slices. Returned in key order.
    pub fn recent(&self, n: usize) -> DocsAnswer {
        match self.top_documents(mini_contract::DocumentOrder::PinnedFirst, n, None) {
            Ok(rows) => {
                let mut keys: Vec<_> = rows.into_iter().map(|row| row.key).collect();
                keys.sort_unstable();
                DocsAnswer::Keys(keys)
            }
            Err(f) => DocsAnswer::Fallback(f),
        }
    }

    /// Agent: every `verify = 1` row and every row whose signature may hold `term`, in key order, under the same cap.
    fn signature_keys(&self, conn: &Connection, term: &str) -> DocsAnswer {
        let probe = agent_signature::Probe::new(term);
        let run = || -> rusqlite::Result<Option<Vec<String>>> {
            let mut st = conn.prepare_cached("SELECT key, verify, sig FROM docs")?;
            let mut rows = st.query([])?;
            let mut keys = Vec::new();
            while let Some(r) = rows.next()? {
                let hit = r.get::<_, bool>(1)?
                    || match r.get_ref(2)? {
                        ValueRef::Blob(sig) => probe.may_contain(sig),
                        _ => true,
                    };
                if hit {
                    if keys.len() == self.limits.max_candidates {
                        return Ok(None);
                    }
                    keys.push(r.get::<_, String>(0)?);
                }
            }
            Ok(Some(keys))
        };
        match run() {
            Ok(Some(mut keys)) => {
                keys.sort_unstable();
                DocsAnswer::Keys(keys)
            }
            Ok(None) => DocsAnswer::Fallback(Fallback::TooManyCandidates),
            Err(_) => DocsAnswer::Fallback(Fallback::Unavailable),
        }
    }

    fn keys(&self, conn: &Connection, sql: &str, p: impl rusqlite::Params) -> DocsAnswer {
        let run = || -> rusqlite::Result<Vec<String>> {
            let mut st = conn.prepare_cached(sql)?;
            let rows = st.query_map(p, |r| r.get::<_, String>(0))?;
            rows.collect()
        };
        match run() {
            Ok(keys) if keys.len() > self.limits.max_candidates => {
                DocsAnswer::Fallback(Fallback::TooManyCandidates)
            }
            Ok(keys) => DocsAnswer::Keys(keys),
            Err(_) => DocsAnswer::Fallback(Fallback::Unavailable),
        }
    }
}

fn limit_plus_one(max: usize) -> i64 {
    i64::try_from(max).unwrap_or(i64::MAX - 1) + 1
}

/// The longest word made only of ASCII graphic bytes with 3..=256 bytes; the earliest wins ties.
fn pick_term<S: AsRef<str>>(terms: &[S]) -> Option<&str> {
    let mut best: Option<&str> = None;
    for t in terms.iter().map(AsRef::as_ref) {
        let ok = (3..=256).contains(&t.len()) && t.bytes().all(|b| (0x21..=0x7e).contains(&b));
        if ok && best.is_none_or(|b| t.len() > b.len()) {
            best = Some(t);
        }
    }
    best
}

fn path_ok(p: &str) -> bool {
    let Some(rest) = p.strip_prefix("$.") else {
        return false;
    };
    let segs: Vec<&str> = rest.split('.').collect();
    segs.len() <= 4
        && segs.iter().all(|s| {
            let b = s.as_bytes();
            (1..=64).contains(&b.len())
                && (b[0].is_ascii_alphabetic() || b[0] == b'_')
                && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
        })
}

/// Whether JS `toLowerCase` gives this text no ASCII letter that is not an ASCII letter in it already. Two characters
/// do: U+212A KELVIN SIGN ("k") and U+0130 ("i" and a combining dot). A NUL would end the text for SQLite.
fn folds_as_ascii(text: &str) -> bool {
    !text.contains(['\0', '\u{212A}', '\u{0130}'])
}

type Meta = (i64, f64, i64);

/// What a row's facet field holds, as far as the index may trust it.
enum Facet<'r> {
    /// Absent, not a string, or too long to be any filter's value.
    None,
    Value(&'r str),
    /// A string JSON1 and `JSON.parse` may decode differently: the row is not trusted.
    Unsure,
}

/// Columns 9..=11 of the probe: the facet's JSON type, its decoded value and its JSON text as written.
fn read_facet<'r>(r: &'r rusqlite::Row<'_>) -> rusqlite::Result<Facet<'r>> {
    let (ValueRef::Text(b"text"), ValueRef::Text(value), ValueRef::Text(written)) =
        (r.get_ref(9)?, r.get_ref(10)?, r.get_ref(11)?)
    else {
        return Ok(Facet::None);
    };
    let plain = !written.contains(&b'\\')
        && written.len() == value.len() + 2
        && written.first() == Some(&b'"')
        && written.last() == Some(&b'"')
        && &written[1..written.len() - 1] == value;
    Ok(match std::str::from_utf8(value) {
        Ok(value) if plain && value.len() <= MAX_FACET_BYTES => Facet::Value(value),
        Ok(_) if plain => Facet::None,
        _ => Facet::Unsure,
    })
}

/// Reads the probe row: the indexable text (only an ASCII, NUL-free, unambiguous `text`), borrowed from the row's
/// column buffer, the narrowly typed metadata and the facet string. Column 1 is read once, last, and never converted, so the slice stays
/// valid until the probe statement steps or resets.
fn read_probe<'r>(
    r: &'r rusqlite::Row<'_>,
    f: &DocsFields,
) -> rusqlite::Result<(Option<&'r str>, Option<Meta>, Option<&'r str>)> {
    let facet = read_facet(r)?;
    // An unsure facet makes the whole row untrusted, exactly as a duplicated label does.
    let dup = r.get::<_, Option<i64>>(8)?.unwrap_or(0) > 1 || matches!(facet, Facet::Unsure);
    let facet = match facet {
        Facet::Value(value) if !dup => Some(value),
        _ => None,
    };
    let meta = {
        let ty = |i: usize| -> rusqlite::Result<Option<String>> { r.get(i) };
        let number = |i: usize| -> rusqlite::Result<Option<f64>> {
            Ok(match ty(i)?.as_deref() {
                Some("integer" | "real") => {
                    let value = r.get::<_, f64>(i + 1)?;
                    value.is_finite().then_some(value)
                }
                _ => None,
            })
        };
        let updated = number(2)?;
        let pinned = match ty(4)?.as_deref() {
            Some("true") => Some(1),
            Some("false") => Some(0),
            _ => None,
        };
        let trashed = match ty(6)?.as_deref() {
            None => Some(0), // absent (or not configured): live
            Some("integer" | "real") => Some(1),
            _ => None,
        };
        match (dup, updated, pinned, trashed) {
            (false, Some(u), Some(p), Some(t)) if f.updated.is_some() && f.pinned.is_some() => {
                Some((p, u, t))
            }
            _ => None,
        }
    };
    let text = match (r.get_ref(0)?, r.get_ref(1)?) {
        (ValueRef::Text(t), ValueRef::Text(v)) if t == b"text" && !dup => {
            // A lone surrogate is not UTF-8 here: such a text is left to JS.
            std::str::from_utf8(v).ok().filter(|t| folds_as_ascii(t))
        }
        _ => None,
    };
    Ok((text, meta, facet))
}

fn build_inner<E>(
    source: &Source,
    lim: &DocsLimits,
    scan: impl FnOnce(&mut DocsSink<'_>) -> Result<(), E>,
) -> Result<Built, Fallback> {
    if let Source::Fields(f) = source {
        let paths = [Some(f.text), f.updated, f.pinned, f.trashed, f.facet];
        if !paths.iter().flatten().all(|p| path_ok(p)) {
            return Err(Fallback::BadInput);
        }
    }
    let conn = Connection::open_in_memory().map_err(|_| Fallback::Unavailable)?;
    conn.execute_batch(SCHEMA)
        .map_err(|_| Fallback::Unavailable)?;
    let page: i64 = conn
        .query_row("PRAGMA page_size", [], |r| r.get(0))
        .map_err(|_| Fallback::Unavailable)?;
    let max_pages = (lim.max_db_bytes / page.max(512) as u64).max(1);
    conn.query_row(&format!("PRAGMA max_page_count = {max_pages}"), [], |_| {
        Ok(())
    })
    .map_err(|_| Fallback::Unavailable)?;
    let totals = ingest(&conn, source, lim, true, Totals::default(), scan)?;
    Ok(Built { conn, totals })
}

/// One transaction around the caller's scan; commits only if neither the sink nor the scan failed. On failure the
/// transaction is left open: the caller drops the connection, which discards it.
fn ingest<E>(
    conn: &Connection,
    source: &Source,
    lim: &DocsLimits,
    building: bool,
    totals: Totals,
    scan: impl FnOnce(&mut DocsSink<'_>) -> Result<(), E>,
) -> Result<Totals, Fallback> {
    conn.execute_batch("BEGIN").map_err(sql_fallback)?;
    let mut sink = DocsSink {
        conn,
        source,
        lim,
        building,
        totals,
        streamed: 0,
        failed: None,
    };
    let scanned = scan(&mut sink);
    match (sink.failed, scanned) {
        (Some(f), _) => Err(f),
        (None, Err(_)) => Err(Fallback::BadInput),
        (None, Ok(())) => {
            conn.execute_batch("COMMIT").map_err(sql_fallback)?;
            Ok(sink.totals)
        }
    }
}

impl DocsSink<'_> {
    /// Inserts (build) or inserts/replaces (repair) one row. Budgets are checked before any SQLite work for it.
    pub fn put(&mut self, key: &str, json: &str) -> Result<(), Fallback> {
        self.guard(|s| s.put_inner(key, Some(json), json.len()))
    }

    /// Retains only the key of an unreadable row and charges its stored size to the input budget.
    fn put_unreadable(&mut self, key: &str, stored_len: usize) -> Result<(), Fallback> {
        self.guard(|s| s.put_inner(key, None, stored_len))
    }

    /// Removes one key; an absent key is a no-op.
    pub fn delete(&mut self, key: &str) -> Result<(), Fallback> {
        self.guard(|s| s.delete_inner(key))
    }

    fn guard(
        &mut self,
        op: impl FnOnce(&mut Self) -> Result<(), Fallback>,
    ) -> Result<(), Fallback> {
        if let Some(f) = self.failed {
            return Err(f);
        }
        op(self).inspect_err(|f| self.failed = Some(*f))
    }

    fn put_inner(
        &mut self,
        key: &str,
        json: Option<&str>,
        value_len: usize,
    ) -> Result<(), Fallback> {
        use rusqlite::OptionalExtension;
        let (conn, lim) = (self.conn, self.lim);
        let size = key.len().saturating_add(value_len);
        let old = if self.building {
            None
        } else {
            self.streamed = self.streamed.saturating_add(size);
            if size > lim.max_row_bytes || self.streamed > lim.max_input_bytes {
                return Err(Fallback::InputBudget); // before any SQLite work for this row
            }
            conn.prepare_cached(
                "SELECT id, verify = 0 AND sig IS NULL, bytes, updated IS NULL FROM docs WHERE key = ?1",
            )
            .and_then(|mut st| st.query_row([key], old_row).optional())
            .map_err(sql_fallback)?
        };
        let mut next = self.totals;
        if let Some(o) = &old {
            next.rows -= 1;
            next.bytes -= o.bytes;
            next.meta_bad -= usize::from(o.meta_bad);
        }
        next.rows += 1;
        next.bytes = next.bytes.saturating_add(size);
        check(&next, size, lim)?;
        let meta_bad = match json {
            Some(json) => put_row(conn, self.source, key, json, old.as_ref())?,
            None => write_row(conn, key, size as i64, old.as_ref(), None, None, None)?,
        };
        next.meta_bad += usize::from(meta_bad);
        self.totals = next;
        Ok(())
    }

    fn delete_inner(&mut self, key: &str) -> Result<(), Fallback> {
        use rusqlite::OptionalExtension;
        let old = self
            .conn
            .prepare_cached(
                "DELETE FROM docs WHERE key = ?1 RETURNING id, verify = 0 AND sig IS NULL, bytes, updated IS NULL",
            )
            .and_then(|mut st| st.query_row([key], old_row).optional())
            .map_err(sql_fallback)?;
        if let Some(o) = old {
            unindex(self.conn, &o)?;
            self.totals.rows -= 1;
            self.totals.bytes -= o.bytes;
            self.totals.meta_bad -= usize::from(o.meta_bad);
        }
        Ok(())
    }
}

fn check(t: &Totals, size: usize, lim: &DocsLimits) -> Result<(), Fallback> {
    if t.rows > lim.max_rows {
        return Err(Fallback::RowBudget);
    }
    if size > lim.max_row_bytes || t.bytes > lim.max_input_bytes {
        return Err(Fallback::InputBudget);
    }
    Ok(())
}

/// Writes one row: a fresh insert (`old` = None; a repeated key is `BadInput`) or an in-place replace of `old`, keeping
/// its id. Shared by build and repair. Returns whether the row's metadata is unusable.
///
/// The writes run inside the probe's row callback, so the decoded text is bound straight from the probe's column
/// buffer: no Rust-owned copy of the text or JSON is made.
fn put_row(
    conn: &Connection,
    source: &Source,
    key: &str,
    json: &str,
    old: Option<&Old>,
) -> Result<bool, Fallback> {
    let size = (key.len() + json.len()) as i64;
    let f = match source {
        Source::Fields(f) => f,
        // The body is lent by the projection (its buffer is zeroed when `project` returns); only its signature is
        // written.
        Source::AgentConv => {
            return agent_conv::project(json, agent_conv::ProjectLimits::default(), |p| {
                let sig = match p {
                    agent_conv::Projection::Body(body) => {
                        Some(agent_signature::sign(body.as_bytes()))
                    }
                    agent_conv::Projection::NeedsJs(_) => None,
                };
                write_row(
                    conn,
                    key,
                    size,
                    old,
                    sig.as_deref().map(Indexed::Sig),
                    None,
                    None,
                )
            });
        }
    };
    let valid: bool = conn
        .prepare_cached("SELECT json_valid(?1)")
        .and_then(|mut st| st.query_row([json], |r| r.get(0)))
        .map_err(sql_fallback)?;
    if !valid {
        return write_row(conn, key, size, old, None, None, None);
    }
    conn.prepare_cached(PROBE)
        .and_then(|mut st| {
            st.query_row(
                params![json, f.text, f.updated, f.pinned, f.trashed, f.facet],
                |r| {
                    Ok(read_probe(r, f)
                        .map_err(sql_fallback)
                        .and_then(|(text, meta, facet)| {
                            write_row(conn, key, size, old, text.map(Indexed::Text), meta, facet)
                        }))
                },
            )
        })
        .map_err(sql_fallback)?
}

/// What an indexable (`verify = 0`) row contributes: Notes text for FTS5, or an Agent signature for `docs.sig`.
#[derive(Clone, Copy)]
enum Indexed<'a> {
    Text(&'a str),
    Sig(&'a [u8]),
}

/// `indexed` is present only for an indexable row (`verify = 0`). Returns whether the row's metadata is unusable.
fn write_row(
    conn: &Connection,
    key: &str,
    size: i64,
    old: Option<&Old>,
    indexed: Option<Indexed<'_>>,
    meta: Option<Meta>,
    facet: Option<&str>,
) -> Result<bool, Fallback> {
    let verify = indexed.is_none();
    let (text, sig) = match indexed {
        Some(Indexed::Text(t)) => (Some(t), None),
        Some(Indexed::Sig(s)) => (None, Some(s)),
        None => (None, None),
    };
    let (pinned, updated, trashed) =
        meta.map_or((None, None, None), |(p, u, t)| (Some(p), Some(u), Some(t)));
    let id = match old {
        None => conn
            .prepare_cached(
                "INSERT INTO docs (key, verify, pinned, updated, trashed, bytes, sig, kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id",
            )
            .and_then(|mut st| st.query_row(params![key, verify, pinned, updated, trashed, size, sig, facet], |r| r.get(0)))
            .map_err(|e| match e.sqlite_error_code() {
                Some(ErrorCode::ConstraintViolation) => Fallback::BadInput,
                _ => sql_fallback(e),
            })?,
        Some(o) => {
            conn.prepare_cached("UPDATE docs SET verify = ?2, pinned = ?3, updated = ?4, trashed = ?5, bytes = ?6, sig = ?7, kind = ?8 WHERE id = ?1")
                .and_then(|mut st| st.execute(params![o.id, verify, pinned, updated, trashed, size, sig, facet]))
                .map_err(sql_fallback)?;
            unindex(conn, o)?;
            o.id
        }
    };
    if let Some(text) = text {
        // Bound as TEXT for the tokenizer; rusqlite binds it SQLITE_TRANSIENT (SQLite copies it into the bound value,
        // released when the cached statement's bindings are cleared on return to the cache).
        conn.prepare_cached("INSERT INTO docs_fts (rowid, text) VALUES (?1, ?2)")
            .and_then(|mut st| st.execute(params![id, text]))
            .map_err(sql_fallback)?;
    }
    Ok(meta.is_none())
}

/// Removes an old row's trigrams by rowid (`contentless_delete`); only Notes `verify = 0` rows have any. An Agent
/// row's signature goes with the row (`DELETE`) or is overwritten with it (`UPDATE`).
fn unindex(conn: &Connection, o: &Old) -> Result<(), Fallback> {
    if !o.fts {
        return Ok(());
    }
    conn.prepare_cached("DELETE FROM docs_fts WHERE rowid = ?1")
        .and_then(|mut st| st.execute([o.id]))
        .map(drop)
        .map_err(sql_fallback)
}

fn old_row(r: &rusqlite::Row) -> rusqlite::Result<Old> {
    Ok(Old {
        id: r.get(0)?,
        fts: r.get(1)?,
        bytes: r.get::<_, i64>(2)? as usize,
        meta_bad: r.get(3)?,
    })
}

fn sql_fallback(e: rusqlite::Error) -> Fallback {
    match e.sqlite_error_code() {
        Some(ErrorCode::DiskFull) => Fallback::MemoryBudget,
        _ => Fallback::Unavailable,
    }
}
