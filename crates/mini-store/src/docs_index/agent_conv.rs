//! Search projection of one stored Agent conversation (`conv:*` value) for the candidate index.
//!
//! [`project`] reads the canonical stored JSON (a borrowed `&str`) in one streaming pass and hands its callback either
//! the record's searchable body as one bounded, folded `&str` ([`Projection::Body`]) or the reason JS must check the
//! whole record ([`Projection::NeedsJs`]). The body lives in one buffer allocated up front and never grown; it is zeroed
//! (full capacity) when `project` returns or unwinds. Fields that are not read are skipped by serde without being
//! copied anywhere.
//!
//! What is read mirrors `conversationTexts(bareRecord(v))` in `apps/agent/src/core/store.ts`, shape by shape:
//! - Not an object with a string `id` (fence stub, `null`, array, …): no body, `Body("")`.
//! - `items[]` entries whose `kind` is the string `"user"`: their string `text`.
//! - `history[]` entries: a string `content` (any role), or the string `text` of each top-level `content[]` block whose
//!   `type` is `"text"` (this includes the pruned-image placeholder block). Nested blocks (inside `tool_result` etc.),
//!   `tool_use` input, reasoning/thinking, images, attachments, branches, checkpoints, summaries, title and every other
//!   field are never read.
//! - `items`/`history` `null` or absent: nothing. A `null` entry, or a non-array non-null list, is
//!   [`NeedsJs::Shape`] (JS throws, or iterates a string). `null` or non-object blocks are skipped (`b?.type`).
//! - Each text: JS `\s` runs collapse to one space, trimmed, empty dropped; U+0000 also acts as a space here (the
//!   index refuses NUL). Texts are joined by `\n` and de-duplicated after folding.
//!
//! Folding (contract: for every term made only of ASCII graphic bytes 0x21..=0x7E, `body.contains(term)` equals
//! `texts.join("\n").toLowerCase().includes(term)` in JS): ASCII is lower-cased; U+0130 becomes `i` U+0307 and U+212A
//! becomes `k`, exactly as JS does; every other character is kept as it is. Under JS `toLowerCase` (locale-free) those
//! two are the only non-ASCII code points whose lower case contains ASCII (measured over 0..=0x10FFFF under node, see
//! the oracle fixture), so the maximal ASCII-graphic runs of the body equal those of the JS string and the contract is
//! exact, independent of Unicode tables in Rust or SQLite. A locale fold (Turkish `I` → `ı`) is deliberately not used:
//! it would drop ASCII matches JS finds. Non-ASCII query words never reach the index (`pick_term`).
//!
//! Strictness: duplicate read keys (also when spelled with escapes), lone surrogates in a read string, syntax errors,
//! and trailing data all give `NeedsJs`, never a partial body (skipped values nest without limit or recursion). Duplicates and
//! lone surrogates inside skipped subtrees are not detected; they cannot change what JS reads.
//!
//! Residue: serde_json unescapes strings that contain escapes into its private scratch `Vec`, which is freed but not
//! zeroed when `project` returns (no way to reach it without another dependency or a hand-written parser).

use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::fmt;
use std::hash::BuildHasher;

use serde::de::{self, DeserializeSeed, IgnoredAny, MapAccess, SeqAccess, Visitor};

/// Largest body handed to the callback: strictly below 256 KiB.
pub const MAX_BODY_BYTES: usize = 256 * 1024 - 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ProjectLimits {
    /// A body longer than this (after folding and de-duplication) is [`NeedsJs::Overflow`].
    pub max_body_bytes: usize,
}

impl Default for ProjectLimits {
    fn default() -> Self {
        Self {
            max_body_bytes: MAX_BODY_BYTES,
        }
    }
}

/// Why the record cannot be indexed and must always be a candidate (JS reads it and decides, or throws as today).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NeedsJs {
    /// serde_json refused it: syntax, trailing data, a lone surrogate in a read string.
    Unreadable,
    /// A read key (`id`, `items`, `history`, `kind`, `text`, `content`, `type`) occurs twice in one object.
    DuplicateKey,
    /// `conversationTexts` would throw (a `null` entry, a non-iterable list) or iterate a non-array list.
    Shape,
    /// The body would exceed [`ProjectLimits::max_body_bytes`]: verify the entire record in JS.
    Overflow,
}

impl NeedsJs {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unreadable => "unreadable",
            Self::DuplicateKey => "duplicate_key",
            Self::Shape => "shape",
            Self::Overflow => "overflow",
        }
    }
}

/// What the callback gets. `Body` may be empty: the record has no searchable text (title-only hits stay in JS).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Projection<'p> {
    /// Folded texts joined by `\n`; no U+0000; at most `max_body_bytes`. Index with `verify = 0`.
    Body(&'p str),
    /// Index with `verify = 1`.
    NeedsJs(NeedsJs),
}

/// Projects `json` (one stored `conv:*` value) and returns what `f` returns. Nothing derived from `json` outlives the
/// call except through `f`'s own result.
pub fn project<R>(json: &str, limits: ProjectLimits, f: impl FnOnce(Projection<'_>) -> R) -> R {
    let mut buf = Buf::new(json.len(), limits.max_body_bytes);
    let mut de = serde_json::Deserializer::from_str(json);
    let read = Top(&mut buf)
        .deserialize(&mut de)
        .and_then(|is_record| de.end().map(|()| is_record));
    drop(de);
    let p = match read {
        Ok(true) => match std::str::from_utf8(&buf.bytes) {
            Ok(s) => Projection::Body(s),
            Err(_) => Projection::NeedsJs(NeedsJs::Unreadable), // unreachable: only whole chars are written
        },
        Ok(false) => Projection::Body(""),
        Err(_) => Projection::NeedsJs(buf.reason.unwrap_or(NeedsJs::Unreadable)),
    };
    f(p)
    // `buf` drops here (or while unwinding from `f`) and zeroes its whole allocation.
}

// ---------------------------------------------------------------------------------------------------------------------
// Output buffer

/// A text appended at the tail: `mark` is the length before it (and its separator), `start` where its bytes begin.
#[derive(Clone, Copy)]
struct Frag {
    mark: usize,
    start: usize,
}

struct Buf {
    bytes: Vec<u8>,
    /// Hard capacity (never exceeded, so the Vec never reallocates and leaves no stray copy): room for one pending
    /// duplicate on top of `limit`, but no more than this record could ever produce.
    cap: usize,
    limit: usize,
    /// Committed texts by hash of their folded bytes, for exact de-duplication (ranges into `bytes`, no copies).
    seen: HashMap<u64, Vec<(usize, usize)>>,
    hasher: RandomState,
    reason: Option<NeedsJs>,
}

impl Buf {
    fn new(json_len: usize, limit: usize) -> Self {
        // A JSON string of n bytes folds to at most 1.5 n bytes (raw U+0130, 2 bytes, becomes 3); each text also costs
        // one separator but at least 2 quote bytes, so 2 n + 8 bounds any record. A duplicate is only known once it is
        // complete, so the kept `limit` bytes need room for a `\n` plus one pending text of up to `limit` bytes (no kept
        // text is longer, so a longer one is no duplicate and may overflow at once).
        let cap = limit
            .saturating_mul(2)
            .saturating_add(1)
            .min(json_len.saturating_mul(2).saturating_add(8));
        Self {
            bytes: Vec::with_capacity(cap),
            cap,
            limit,
            seen: HashMap::new(),
            hasher: RandomState::new(),
            reason: None,
        }
    }

    /// Records the first reason and returns the error that aborts the parse.
    fn stop<E: de::Error>(&mut self, r: NeedsJs) -> E {
        self.reason.get_or_insert(r);
        E::custom(r.as_str())
    }

    fn put(&mut self, b: &[u8]) -> Result<(), NeedsJs> {
        if self.bytes.len() + b.len() > self.cap {
            return Err(NeedsJs::Overflow);
        }
        self.bytes.extend_from_slice(b);
        Ok(())
    }

    fn put_char(&mut self, c: char) -> Result<(), NeedsJs> {
        match c {
            'A'..='Z' => self.put(&[c as u8 | 0x20]),
            '\u{0130}' => self.put("i\u{0307}".as_bytes()),
            '\u{212A}' => self.put(b"k"),
            _ => self.put(c.encode_utf8(&mut [0; 4]).as_bytes()),
        }
    }

    /// Appends one text (collapsed, trimmed, folded) after a `\n`; `None` if it is empty. Pending until
    /// [`Buf::commit`] or [`Buf::rollback`].
    fn append(&mut self, s: &str) -> Result<Option<Frag>, NeedsJs> {
        let mark = self.bytes.len();
        let mut start = None;
        let mut gap = false;
        for c in s.chars() {
            if is_break(c) {
                gap = start.is_some();
                continue;
            }
            match start {
                None => {
                    if mark > 0 {
                        self.put(b"\n")?;
                    }
                    start = Some(self.bytes.len());
                }
                Some(_) if gap => self.put(b" ")?,
                Some(_) => {}
            }
            gap = false;
            self.put_char(c)?;
        }
        Ok(start.map(|start| Frag { mark, start }))
    }

    /// Keeps the pending tail text unless an equal text is already kept.
    fn commit(&mut self, f: Frag) -> Result<(), NeedsJs> {
        let end = self.bytes.len();
        let text = &self.bytes[f.start..end];
        let slot = self.seen.entry(self.hasher.hash_one(text)).or_default();
        if slot.iter().any(|&(s, e)| self.bytes[s..e] == *text) {
            self.rollback(f);
            return Ok(());
        }
        slot.push((f.start, end));
        if end > self.limit {
            return Err(NeedsJs::Overflow);
        }
        Ok(())
    }

    /// Drops the pending tail text, zeroing its bytes.
    fn rollback(&mut self, f: Frag) {
        self.bytes[f.mark..].fill(0);
        self.bytes.truncate(f.mark);
    }
}

impl Drop for Buf {
    fn drop(&mut self) {
        self.bytes.clear();
        self.bytes.resize(self.bytes.capacity(), 0); // within capacity: zeroes the whole allocation in place
        std::hint::black_box(self.bytes.as_slice());
    }
}

/// JS `\s` (WhiteSpace + LineTerminator, as `replace(/\s+/g, " ")` and `trim()` use it), plus U+0000.
fn is_break(c: char) -> bool {
    matches!(
        c,
        '\0' | '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

// ---------------------------------------------------------------------------------------------------------------------
// Streaming readers (one per JSON position that matters; everything else is `IgnoredAny`)

/// Numbers and booleans (and, with serde_json's `arbitrary_precision`, numbers arrive as maps: every map handler
/// below tolerates that) are never text.
macro_rules! non_text_scalars {
    ($v:expr) => {
        fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> {
            Ok($v)
        }
        fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> {
            Ok($v)
        }
        fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> {
            Ok($v)
        }
        fn visit_i128<E: de::Error>(self, _: i128) -> Result<Self::Value, E> {
            Ok($v)
        }
        fn visit_u128<E: de::Error>(self, _: u128) -> Result<Self::Value, E> {
            Ok($v)
        }
        fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> {
            Ok($v)
        }
    };
}

fn drain_seq<'de, A: SeqAccess<'de>>(mut a: A) -> Result<(), A::Error> {
    while a.next_element::<IgnoredAny>()?.is_some() {}
    Ok(())
}

fn drain_map<'de, A: MapAccess<'de>>(mut a: A) -> Result<(), A::Error> {
    while a.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
    Ok(())
}

/// A map key: its index in the list, or `None` for any other key (compared after unescaping).
struct Key<'k>(&'k [&'static str]);

impl<'de> DeserializeSeed<'de> for Key<'_> {
    type Value = Option<usize>;
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<Self::Value, D::Error> {
        d.deserialize_identifier(self)
    }
}

impl<'de> Visitor<'de> for Key<'_> {
    type Value = Option<usize>;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a key")
    }
    fn visit_str<E: de::Error>(self, s: &str) -> Result<Self::Value, E> {
        Ok(self.0.iter().position(|k| *k == s))
    }
}

/// Whether a value is the string `self.0` (`=== "user"`, `=== "text"`), or any string when `self.0` is `None`.
struct IsStr(Option<&'static str>);

impl<'de> DeserializeSeed<'de> for IsStr {
    type Value = bool;
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<bool, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for IsStr {
    type Value = bool;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("any value")
    }
    non_text_scalars!(false);
    fn visit_unit<E: de::Error>(self) -> Result<bool, E> {
        Ok(false)
    }
    fn visit_str<E: de::Error>(self, s: &str) -> Result<bool, E> {
        Ok(self.0.is_none_or(|w| w == s))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, a: A) -> Result<bool, A::Error> {
        drain_seq(a).map(|()| false)
    }
    fn visit_map<A: MapAccess<'de>>(self, a: A) -> Result<bool, A::Error> {
        drain_map(a).map(|()| false)
    }
}

/// The top-level value; `Ok(true)` when it is a record (object with a string `id`).
struct Top<'b>(&'b mut Buf);

impl<'de> DeserializeSeed<'de> for Top<'_> {
    type Value = bool;
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<bool, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Top<'_> {
    type Value = bool;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a stored conversation")
    }
    non_text_scalars!(false);
    fn visit_unit<E: de::Error>(self) -> Result<bool, E> {
        Ok(false)
    }
    fn visit_str<E: de::Error>(self, _: &str) -> Result<bool, E> {
        Ok(false)
    }
    fn visit_seq<A: SeqAccess<'de>>(self, a: A) -> Result<bool, A::Error> {
        drain_seq(a).map(|()| false)
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<bool, A::Error> {
        const KEYS: &[&str] = &["id", "items", "history"];
        let buf = self.0;
        let mut seen = [false; 3];
        let mut id = false;
        while let Some(k) = map.next_key_seed(Key(KEYS))? {
            let Some(i) = k else {
                map.next_value::<IgnoredAny>()?;
                continue;
            };
            if std::mem::replace(&mut seen[i], true) {
                return Err(buf.stop(NeedsJs::DuplicateKey));
            }
            match i {
                0 => id = map.next_value_seed(IsStr(None))?,
                1 => map.next_value_seed(List {
                    buf: &mut *buf,
                    history: false,
                })?,
                _ => map.next_value_seed(List {
                    buf: &mut *buf,
                    history: true,
                })?,
            }
        }
        Ok(id)
    }
}

/// `items` or `history`: `null` is empty, an array is iterated, anything else is [`NeedsJs::Shape`].
struct List<'b> {
    buf: &'b mut Buf,
    history: bool,
}

impl<'de> DeserializeSeed<'de> for List<'_> {
    type Value = ();
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for List<'_> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("an array or null")
    }
    fn visit_unit<E: de::Error>(self) -> Result<(), E> {
        Ok(())
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<(), A::Error> {
        let history = self.history;
        while a
            .next_element_seed(Entry {
                buf: &mut *self.buf,
                history,
            })?
            .is_some()
        {}
        Ok(())
    }
    // A string would iterate its characters in JS (no text, no throw); numbers, booleans and objects throw. All rare
    // enough to leave to JS.
    fn visit_bool<E: de::Error>(self, _: bool) -> Result<(), E> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
    fn visit_i64<E: de::Error>(self, _: i64) -> Result<(), E> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
    fn visit_u64<E: de::Error>(self, _: u64) -> Result<(), E> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
    fn visit_f64<E: de::Error>(self, _: f64) -> Result<(), E> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
    fn visit_str<E: de::Error>(self, _: &str) -> Result<(), E> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
    fn visit_map<A: MapAccess<'de>>(self, _: A) -> Result<(), A::Error> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
}

/// One `items[]` or `history[]` entry. `null` throws in JS (`it.kind`, `m.content`); other non-objects have neither.
struct Entry<'b> {
    buf: &'b mut Buf,
    history: bool,
}

impl<'de> DeserializeSeed<'de> for Entry<'_> {
    type Value = ();
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Entry<'_> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("an entry")
    }
    non_text_scalars!(());
    fn visit_unit<E: de::Error>(self) -> Result<(), E> {
        Err(self.buf.stop(NeedsJs::Shape))
    }
    fn visit_str<E: de::Error>(self, _: &str) -> Result<(), E> {
        Ok(())
    }
    fn visit_seq<A: SeqAccess<'de>>(self, a: A) -> Result<(), A::Error> {
        drain_seq(a)
    }
    fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<(), A::Error> {
        if self.history {
            message(self.buf, map)
        } else {
            tagged(self.buf, map, "kind", "user")
        }
    }
}

/// An object whose string `text` counts only when `tag` is the string `want` (items: `kind`/"user"; blocks:
/// `type`/"text"). Keys may come in any order: a `text` read before its tag is pending until the object ends.
fn tagged<'de, A: MapAccess<'de>>(
    buf: &mut Buf,
    mut map: A,
    tag: &'static str,
    want: &'static str,
) -> Result<(), A::Error> {
    let keys = [tag, "text"];
    let mut is: Option<bool> = None;
    let mut text: Option<Option<Frag>> = None;
    while let Some(k) = map.next_key_seed(Key(&keys))? {
        match k {
            None => {
                map.next_value::<IgnoredAny>()?;
            }
            Some(0) => {
                if is.is_some() {
                    return Err(buf.stop(NeedsJs::DuplicateKey));
                }
                is = Some(map.next_value_seed(IsStr(Some(want)))?);
            }
            Some(_) => {
                if text.is_some() {
                    return Err(buf.stop(NeedsJs::DuplicateKey));
                }
                text = Some(if is == Some(false) {
                    map.next_value::<IgnoredAny>()?; // already known not to count: never copied
                    None
                } else {
                    map.next_value_seed(Text(&mut *buf))?
                });
            }
        }
    }
    if let Some(Some(f)) = text {
        if is == Some(true) {
            buf.commit(f).map_err(|r| buf.stop::<A::Error>(r))?;
        } else {
            buf.rollback(f);
        }
    }
    Ok(())
}

/// A `history[]` object: only `content` is read.
fn message<'de, A: MapAccess<'de>>(buf: &mut Buf, mut map: A) -> Result<(), A::Error> {
    let mut seen = false;
    while let Some(k) = map.next_key_seed(Key(&["content"]))? {
        if k.is_none() {
            map.next_value::<IgnoredAny>()?;
            continue;
        }
        if std::mem::replace(&mut seen, true) {
            return Err(buf.stop(NeedsJs::DuplicateKey));
        }
        map.next_value_seed(Content(&mut *buf))?;
    }
    Ok(())
}

/// A string to append (pending); any other value is no text.
struct Text<'b>(&'b mut Buf);

impl<'de> DeserializeSeed<'de> for Text<'_> {
    type Value = Option<Frag>;
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<Self::Value, D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Text<'_> {
    type Value = Option<Frag>;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("any value")
    }
    non_text_scalars!(None);
    fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
        Ok(None)
    }
    fn visit_str<E: de::Error>(self, s: &str) -> Result<Self::Value, E> {
        self.0.append(s).map_err(|r| self.0.stop(r))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, a: A) -> Result<Self::Value, A::Error> {
        drain_seq(a).map(|()| None)
    }
    fn visit_map<A: MapAccess<'de>>(self, a: A) -> Result<Self::Value, A::Error> {
        drain_map(a).map(|()| None)
    }
}

/// `history[].content`: a string counts; an array's blocks are read; anything else is no text.
struct Content<'b>(&'b mut Buf);

impl<'de> DeserializeSeed<'de> for Content<'_> {
    type Value = ();
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Content<'_> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("any value")
    }
    non_text_scalars!(());
    fn visit_unit<E: de::Error>(self) -> Result<(), E> {
        Ok(())
    }
    fn visit_str<E: de::Error>(self, s: &str) -> Result<(), E> {
        let buf = self.0;
        match buf.append(s) {
            Ok(Some(f)) => buf.commit(f).map_err(|r| buf.stop(r)),
            Ok(None) => Ok(()),
            Err(r) => Err(buf.stop(r)),
        }
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<(), A::Error> {
        while a.next_element_seed(Block(&mut *self.0))?.is_some() {}
        Ok(())
    }
    fn visit_map<A: MapAccess<'de>>(self, a: A) -> Result<(), A::Error> {
        drain_map(a)
    }
}

/// One top-level `content[]` block; `null` and non-objects are skipped (`b?.type`), nothing nested is read.
struct Block<'b>(&'b mut Buf);

impl<'de> DeserializeSeed<'de> for Block<'_> {
    type Value = ();
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Block<'_> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a block")
    }
    non_text_scalars!(());
    fn visit_unit<E: de::Error>(self) -> Result<(), E> {
        Ok(())
    }
    fn visit_str<E: de::Error>(self, _: &str) -> Result<(), E> {
        Ok(())
    }
    fn visit_seq<A: SeqAccess<'de>>(self, a: A) -> Result<(), A::Error> {
        drain_seq(a)
    }
    fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<(), A::Error> {
        tagged(self.0, map, "type", "text")
    }
}
