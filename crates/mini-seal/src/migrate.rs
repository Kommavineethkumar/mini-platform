//! Moving stored text values to the active key: sealing legacy plaintext, and re-sealing after a data-key
//! rotation. Library side only; the host supplies a `RowSource` over its tables and persists
//! `MigrationState` (design § 9, "Migration of plaintext", DP4).
//!
//! Properties:
//!
//! * **Resumable.** The state is a cursor plus counters, serializable. Stop at any time (the progress
//!   callback returns `Flow::Stop`, the process is killed, the machine loses power) and call `run` again with
//!   the saved state. Work is committed per batch, so at most one batch is repeated, and repeating is harmless:
//!   rows already on the active key are skipped.
//! * **Safe against concurrent writers.** Each update carries the value that was read; the source applies it
//!   only if the row still holds that value (compare-and-swap). A row a live writer changed in the meantime
//!   is counted as a conflict and picked up by the next pass (up to `MAX_PASSES` passes in one run).
//! * **Verified before it replaces anything.** Every new envelope is opened again and compared (in constant
//!   time) with the original before the update is handed to the source. The plaintext is destroyed by this
//!   step, so a bug here would be unrecoverable.
//! * **Never guesses.** A value that starts with `mini-seal:` but is malformed, or that fails to open (wrong
//!   place, damaged), is counted as `damaged` and left exactly as it is.
//! * **Wipes** plaintext it holds in memory when it is done with it.
//!
//! Stopping the migration while a batch is being applied depends on the source: `apply` must be one
//! transaction. After the last batch the host should checkpoint the WAL and `VACUUM`, because old plaintext
//! can survive in freed pages (design § 9).

use crate::aad::Aad;
use crate::envelope::{classify_text, Classification};
use crate::error::{Result, SealError};
use crate::sealer::Sealer;
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use zeroize::{Zeroize, Zeroizing};

/// How many times a run goes over the table again to catch rows changed during the previous pass.
pub const MAX_PASSES: u32 = 3;
/// Default rows per batch (design § 9).
pub const DEFAULT_BATCH: usize = 200;
/// Ids of damaged rows kept in the state for the report. Counts are exact; the list is capped.
const MAX_DAMAGED_IDS: usize = 20;

/// One stored value and where it lives.
pub struct Row {
    /// Opaque to this crate; handed back in `Update`. For `kv` something like `"<ns>\0<key>"`.
    pub id: String,
    /// The same context the normal read/write path uses for this value, or opening will fail.
    pub aad: Aad,
    pub value: String,
}

impl Drop for Row {
    fn drop(&mut self) {
        self.value.zeroize();
    }
}

/// One page of rows after a cursor.
pub struct Page {
    pub rows: Vec<Row>,
    /// Cursor to pass to the next call, or `None` when the table is exhausted.
    pub next: Option<String>,
}

/// Replace `expected` by `value` in row `id`, only if the row still holds `expected`.
pub struct Update {
    pub id: String,
    pub expected: String,
    pub value: String,
}

impl Drop for Update {
    fn drop(&mut self) {
        self.expected.zeroize(); // may be legacy plaintext
    }
}

/// The host's side: a keyset-paginated view of one sealed column.
pub trait RowSource {
    /// Rows strictly after `after` (`None` = from the start), ordered by a stable key, at most `limit`.
    fn page(&mut self, after: Option<&str>, limit: usize) -> Result<Page>;

    /// Apply the updates in **one transaction**, each only if the row still equals `expected`. Return one
    /// flag per update: true if applied, false if the row had changed.
    fn apply(&mut self, updates: &[Update]) -> Result<Vec<bool>>;
}

/// What to bring to the active key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// Legacy plaintext only (the first migration).
    SealPlaintext,
    /// Values sealed with an older key only (after a data-key rotation).
    Reseal,
    /// Both.
    All,
}

#[derive(Debug, Clone)]
pub struct Options {
    pub batch_size: usize,
    pub mode: Mode,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            batch_size: DEFAULT_BATCH,
            mode: Mode::All,
        }
    }
}

/// Progress and resume point. Persist it (the design calls it `core:sealMigration`) after each callback.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MigrationState {
    /// Last page's `next` cursor; `None` at the start of a pass.
    pub cursor: Option<String>,
    pub pass: u32,
    /// Rows looked at, over all passes.
    pub scanned: u64,
    /// Legacy plaintext values sealed.
    pub sealed: u64,
    /// Values moved from an older key to the active key.
    pub resealed: u64,
    /// Values already on the active key (skipped).
    pub current: u64,
    /// Updates refused because a writer changed the row first (retried by the next pass).
    pub conflicts: u64,
    /// Values left alone because they were malformed or would not open.
    pub damaged: u64,
    /// Ids of the first damaged rows, for the report (capped).
    pub damaged_ids: Vec<String>,
    /// Optional, set by the host before starting, to show a percentage.
    pub total_hint: Option<u64>,
    /// True once a pass finished with no outstanding conflicts (or after `MAX_PASSES`).
    pub done: bool,
    #[serde(skip)]
    pass_conflicts: u64,
}

impl MigrationState {
    pub fn new() -> Self {
        Self::default()
    }

    /// True when the run finished and every value is on the active key: safe to checkpoint, vacuum and, for a
    /// rotation, retire the old key. Damaged values or leftover conflicts make this false.
    pub fn is_clean(&self) -> bool {
        self.done && self.damaged == 0 && self.pass_conflicts == 0
    }

    /// Fraction 0..=1 if a total was supplied.
    pub fn fraction(&self) -> Option<f64> {
        let t = self.total_hint?;
        if t == 0 {
            return Some(1.0);
        }
        Some((self.scanned as f64 / (t as f64 * (self.pass.max(1) as f64))).min(1.0))
    }
}

/// Returned by the progress callback.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flow {
    Continue,
    Stop,
}

/// Run (or resume) a migration. Calls `on_progress` after every committed batch; it should persist the
/// state and may return `Flow::Stop` to pause. Returns `Ok(())` both when finished (`state.done`) and when
/// stopped; check `state.done`.
///
/// Errors from the source abort the run; the state still reflects every batch that was committed.
pub fn run(
    sealer: &dyn Sealer,
    source: &mut dyn RowSource,
    state: &mut MigrationState,
    opts: &Options,
    on_progress: &mut dyn FnMut(&MigrationState) -> Flow,
) -> Result<()> {
    let limit = opts.batch_size.clamp(1, 10_000);
    if state.done {
        return Ok(());
    }
    if state.pass == 0 {
        state.pass = 1;
    }
    let active = sealer.active_kid();
    loop {
        let page = source.page(state.cursor.as_deref(), limit)?;
        let mut updates: Vec<Update> = Vec::new();
        for row in &page.rows {
            state.scanned += 1;
            match classify_text(&row.value) {
                Classification::Damaged => damaged(state, &row.id),
                Classification::Plain => {
                    if opts.mode == Mode::Reseal {
                        continue;
                    }
                    let sealed = sealer.seal_text(&row.value, &row.aad)?;
                    verify(sealer, &sealed, &row.aad, &row.value)?;
                    updates.push(Update {
                        id: row.id.clone(),
                        expected: row.value.clone(),
                        value: sealed,
                    });
                }
                Classification::Sealed { kid, .. } => {
                    if kid == active {
                        state.current += 1;
                    } else if opts.mode != Mode::SealPlaintext {
                        match sealer.open_text(&row.value, &row.aad) {
                            Ok(plain) => {
                                let sealed = sealer.seal_text(&plain, &row.aad)?;
                                verify(sealer, &sealed, &row.aad, &plain)?;
                                updates.push(Update {
                                    id: row.id.clone(),
                                    expected: row.value.clone(),
                                    value: sealed,
                                });
                            }
                            Err(_) => damaged(state, &row.id),
                        }
                    }
                }
            }
        }
        if !updates.is_empty() {
            let applied = source.apply(&updates)?;
            if applied.len() != updates.len() {
                return Err(SealError::Source(
                    "the data source answered for a different number of rows".into(),
                ));
            }
            for (u, ok) in updates.iter().zip(applied) {
                if !ok {
                    state.conflicts += 1;
                    state.pass_conflicts += 1;
                } else if classify_text(&u.expected) == Classification::Plain {
                    state.sealed += 1;
                } else {
                    state.resealed += 1;
                }
            }
        }
        state.cursor = page.next;
        if state.cursor.is_none() {
            if state.pass_conflicts > 0 && state.pass < MAX_PASSES {
                state.pass += 1;
                state.pass_conflicts = 0;
            } else {
                state.done = true;
            }
        }
        let flow = on_progress(state);
        if state.done || flow == Flow::Stop {
            return Ok(());
        }
    }
}

fn damaged(state: &mut MigrationState, id: &str) {
    state.damaged += 1;
    if state.damaged_ids.len() < MAX_DAMAGED_IDS {
        state.damaged_ids.push(id.to_string());
    }
}

/// Open the fresh envelope and compare with the original in constant time.
fn verify(sealer: &dyn Sealer, sealed: &str, aad: &Aad, original: &str) -> Result<()> {
    let back: Zeroizing<String> = sealer.open_text(sealed, aad)?;
    let same: bool = back.as_bytes().ct_eq(original.as_bytes()).into();
    if same {
        Ok(())
    } else {
        Err(SealError::Crypto(
            "a sealed value did not read back correctly; nothing was changed",
        ))
    }
}

#[cfg(test)]
pub(crate) mod testsrc {
    use super::*;
    use std::collections::BTreeMap;

    pub type OnPage = Box<dyn FnMut(&mut BTreeMap<String, String>)>;

    /// An in-memory table with the same contract as the SQLite source the host will write.
    #[derive(Default)]
    pub struct MemSource {
        pub rows: BTreeMap<String, String>,
        pub fail_next_apply: bool,
        /// Called with the id of each row after it is paged out, to simulate a concurrent writer.
        pub on_page: Option<OnPage>,
        pub applies: usize,
    }

    pub fn aad_for(id: &str) -> Aad {
        Aad::new("kv", "kv", "value").key("ns").key(id)
    }

    impl RowSource for MemSource {
        fn page(&mut self, after: Option<&str>, limit: usize) -> Result<Page> {
            let rows: Vec<Row> = self
                .rows
                .iter()
                .filter(|(k, _)| after.is_none_or(|a| k.as_str() > a))
                .take(limit)
                .map(|(k, v)| Row {
                    id: k.clone(),
                    aad: aad_for(k),
                    value: v.clone(),
                })
                .collect();
            let next = if rows.len() == limit {
                rows.last().map(|r| r.id.clone())
            } else {
                None
            };
            if let Some(f) = self.on_page.as_mut() {
                f(&mut self.rows);
            }
            Ok(Page { rows, next })
        }

        fn apply(&mut self, updates: &[Update]) -> Result<Vec<bool>> {
            if self.fail_next_apply {
                self.fail_next_apply = false;
                return Err(SealError::Source("disk full".into()));
            }
            self.applies += 1;
            Ok(updates
                .iter()
                .map(|u| match self.rows.get_mut(&u.id) {
                    Some(v) if *v == u.expected => {
                        *v = u.value.clone();
                        true
                    }
                    _ => false,
                })
                .collect())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testsrc::*;
    use super::*;
    use crate::envelope::KeyId;
    use crate::sealer::{DataKey, XChaChaSealer};

    fn sealer() -> XChaChaSealer {
        XChaChaSealer::single(KeyId(1), &DataKey::generate().unwrap()).unwrap()
    }

    fn source(n: usize) -> MemSource {
        let mut s = MemSource::default();
        for i in 0..n {
            s.rows.insert(
                format!("row{i:04}"),
                format!("{{\"secret\":\"value {i}\"}}"),
            );
        }
        s
    }

    fn go(sl: &dyn Sealer, src: &mut MemSource, st: &mut MigrationState, batch: usize) {
        run(
            sl,
            src,
            st,
            &Options {
                batch_size: batch,
                ..Default::default()
            },
            &mut |_| Flow::Continue,
        )
        .unwrap();
    }

    #[test]
    fn seals_every_plaintext_row_in_batches() {
        let sl = sealer();
        let mut src = source(450);
        let mut st = MigrationState::new();
        let mut calls = 0;
        run(&sl, &mut src, &mut st, &Options::default(), &mut |_| {
            calls += 1;
            Flow::Continue
        })
        .unwrap();
        assert!(st.done && st.is_clean());
        assert_eq!(
            (st.sealed, st.scanned, st.resealed, st.damaged),
            (450, 450, 0, 0)
        );
        assert_eq!(calls, 3, "200 + 200 + 50");
        assert_eq!(src.applies, 3);
        for (k, v) in &src.rows {
            assert!(v.starts_with("mini-seal:1:1:"), "{k}");
            assert!(!v.contains("secret"));
            assert!(sl.open_text(v, &aad_for(k)).unwrap().contains("secret"));
        }
        // idempotent: a second run touches nothing
        let mut st2 = MigrationState::new();
        go(&sl, &mut src, &mut st2, 200);
        assert_eq!((st2.sealed, st2.current), (0, 450));
    }

    #[test]
    fn stopping_and_resuming_in_the_middle_loses_nothing() {
        let sl = sealer();
        let mut src = source(100);
        let mut st = MigrationState::new();
        let mut n = 0;
        run(
            &sl,
            &mut src,
            &mut st,
            &Options {
                batch_size: 30,
                ..Default::default()
            },
            &mut |_| {
                n += 1;
                if n == 2 {
                    Flow::Stop
                } else {
                    Flow::Continue
                }
            },
        )
        .unwrap();
        assert!(!st.done);
        assert_eq!(st.sealed, 60);
        // "restart the process": serialize and reload the state
        let saved = serde_json::to_string(&st).unwrap();
        let mut resumed: MigrationState = serde_json::from_str(&saved).unwrap();
        assert_eq!(resumed.cursor, st.cursor);
        go(&sl, &mut src, &mut resumed, 30);
        assert!(resumed.done);
        assert_eq!(resumed.sealed, 100);
        assert!(src.rows.values().all(|v| v.starts_with("mini-seal:")));
    }

    #[test]
    fn a_crash_between_commit_and_cursor_save_repeats_a_batch_harmlessly() {
        let sl = sealer();
        let mut src = source(60);
        let mut st = MigrationState::new();
        run(
            &sl,
            &mut src,
            &mut st,
            &Options {
                batch_size: 30,
                ..Default::default()
            },
            &mut |_| Flow::Stop,
        )
        .unwrap();
        // the host failed to persist the new cursor: restart from scratch
        let mut again = MigrationState::new();
        go(&sl, &mut src, &mut again, 30);
        assert_eq!(again.sealed, 30, "first batch was already sealed");
        assert_eq!(again.current, 30);
        assert!(src.rows.values().all(|v| v.starts_with("mini-seal:")));
    }

    #[test]
    fn a_failed_apply_aborts_without_changing_rows() {
        let sl = sealer();
        let mut src = source(10);
        src.fail_next_apply = true;
        let mut st = MigrationState::new();
        let e = run(&sl, &mut src, &mut st, &Options::default(), &mut |_| {
            Flow::Continue
        })
        .unwrap_err();
        assert!(matches!(e, SealError::Source(_)));
        assert!(src.rows.values().all(|v| !v.starts_with("mini-seal:")));
        assert_eq!(st.sealed, 0);
        // retry succeeds
        go(&sl, &mut src, &mut st, 200);
        assert_eq!(st.sealed, 10);
    }

    #[test]
    fn concurrent_writes_are_not_overwritten() {
        let sl = sealer();
        let mut src = source(5);
        // while the first page is out, a live writer saves a new (already sealed) value into row0002
        let newer = sl
            .seal_text("written during the migration", &aad_for("row0002"))
            .unwrap();
        let n2 = newer.clone();
        let mut fired = false;
        src.on_page = Some(Box::new(move |rows| {
            if !fired {
                fired = true;
                rows.insert("row0002".into(), n2.clone());
            }
        }));
        let mut st = MigrationState::new();
        go(&sl, &mut src, &mut st, 200);
        assert_eq!(st.conflicts, 1);
        assert!(
            st.done && st.is_clean(),
            "the next pass saw the live writer's sealed value and was satisfied"
        );
        assert_eq!(src.rows["row0002"], newer, "the newer value survives");
        assert_eq!(st.sealed, 4);
        assert_eq!(st.pass, 2);
    }

    #[test]
    fn damaged_rows_are_reported_and_left_alone() {
        let sl = sealer();
        let mut src = source(3);
        src.rows
            .insert("bad_prefix".into(), "mini-seal:1:1:@@not-base64@@".into());
        // sealed in the wrong place: swapped between rows
        let other = sl.seal_text("elsewhere", &aad_for("someone-else")).unwrap();
        src.rows.insert("swapped".into(), other.clone());
        let mut st = MigrationState::new();
        // key 2 active so the swapped value (key 1) is a candidate for re-sealing and fails to open
        let k1 = DataKey::from_bytes([0; 32]);
        let k2 = DataKey::from_bytes([1; 32]);
        let sl2 = XChaChaSealer::new(KeyId(2), &[(KeyId(1), &k1), (KeyId(2), &k2)]).unwrap();
        let sealed_by_1 = XChaChaSealer::single(KeyId(1), &k1)
            .unwrap()
            .seal_text("elsewhere", &aad_for("someone-else"))
            .unwrap();
        src.rows.insert("swapped".into(), sealed_by_1.clone());
        go(&sl2, &mut src, &mut st, 200);
        assert_eq!(st.damaged, 2);
        assert_eq!(
            st.damaged_ids,
            vec!["bad_prefix".to_string(), "swapped".to_string()]
        );
        assert!(st.done && !st.is_clean());
        assert_eq!(src.rows["swapped"], sealed_by_1);
        assert_eq!(src.rows["bad_prefix"], "mini-seal:1:1:@@not-base64@@");
        assert_eq!(st.sealed, 3);
    }

    #[test]
    fn reseal_after_rotation_moves_old_key_rows_and_leaves_plaintext_alone_when_asked() {
        let k1 = DataKey::generate().unwrap();
        let k2 = DataKey::generate().unwrap();
        let old = XChaChaSealer::single(KeyId(1), &k1).unwrap();
        let both = XChaChaSealer::new(KeyId(2), &[(KeyId(1), &k1), (KeyId(2), &k2)]).unwrap();
        let mut src = MemSource::default();
        for i in 0..6 {
            let id = format!("row{i}");
            src.rows.insert(
                id.clone(),
                old.seal_text(&format!("v{i}"), &aad_for(&id)).unwrap(),
            );
        }
        src.rows.insert("legacy".into(), "still plain".into());
        let mut st = MigrationState::new();
        run(
            &both,
            &mut src,
            &mut st,
            &Options {
                batch_size: 4,
                mode: Mode::Reseal,
            },
            &mut |_| Flow::Continue,
        )
        .unwrap();
        assert_eq!((st.resealed, st.sealed), (6, 0));
        assert_eq!(src.rows["legacy"], "still plain");
        assert!(src
            .rows
            .iter()
            .filter(|(k, _)| *k != "legacy")
            .all(|(_, v)| v.starts_with("mini-seal:1:2:")));
        // after the re-seal, a sealer without key 1 reads everything
        let only2 = XChaChaSealer::single(KeyId(2), &k2).unwrap();
        for (k, v) in src.rows.iter().filter(|(k, _)| *k != "legacy") {
            assert!(only2.open_text(v, &aad_for(k)).is_ok());
        }
        // now seal the plaintext too
        let mut st2 = MigrationState::new();
        go(&both, &mut src, &mut st2, 200);
        assert_eq!((st2.sealed, st2.current), (1, 6));
    }

    #[test]
    fn migration_never_loses_a_value() {
        // property-style: odd values (empty, unicode, long, looks-like-prefix) survive a seal/open round trip
        let sl = sealer();
        let mut src = MemSource::default();
        let values = [
            "",
            " ",
            "{}",
            "mini-seal",
            "mini-seal:",
            "日本語のテキスト \u{1F512}",
            &"x".repeat(100_000),
            "line1\nline2\r\n\t",
        ];
        for (i, v) in values.iter().enumerate() {
            src.rows.insert(format!("r{i}"), v.to_string());
        }
        let mut st = MigrationState::new();
        go(&sl, &mut src, &mut st, 3);
        // "mini-seal:" alone is a malformed prefix: reported, not touched
        assert_eq!(st.damaged, 1);
        for (i, v) in values.iter().enumerate() {
            let id = format!("r{i}");
            let stored = &src.rows[&id];
            if *v == "mini-seal:" {
                assert_eq!(stored, v);
            } else {
                assert_eq!(&**sl.open_text(stored, &aad_for(&id)).unwrap(), *v);
            }
        }
    }

    #[test]
    fn progress_fraction() {
        let sl = sealer();
        let mut src = source(100);
        let mut st = MigrationState {
            total_hint: Some(100),
            ..Default::default()
        };
        let mut seen = vec![];
        run(
            &sl,
            &mut src,
            &mut st,
            &Options {
                batch_size: 50,
                ..Default::default()
            },
            &mut |s| {
                seen.push(s.fraction().unwrap());
                Flow::Continue
            },
        )
        .unwrap();
        // the source cannot tell a full last page from a full page, so it needs one empty page to finish
        assert_eq!(seen, vec![0.5, 1.0, 1.0]);
    }
}
