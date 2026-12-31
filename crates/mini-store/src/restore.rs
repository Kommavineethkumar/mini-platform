//! Writes for restoring a `.minibackup` (docs/design/data-protection.md § 9, DP8): rows come back with their
//! own ids and times and are sealed again under this computer's keys. What is already here stays, unless the
//! person asked for the newer copy to win, and then only a kv value that is really older is replaced. Everything
//! goes in one transaction together with the way back (`restore_undo`), so a restore that stops halfway leaves
//! either all of it, with its way back, or nothing.

use super::*;
use crate::restore_undo::{self, Entry, WayBack};
use std::collections::HashSet;

/// One kv row of a backup.
#[derive(Debug, Clone, Copy)]
pub struct RestoreRow<'a> {
    pub namespace: &'a str,
    pub key: &'a str,
    pub value: &'a Value,
    pub updated_at: i64,
}

/// What a backup's kv row is next to the row here with the same name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RowState {
    /// Nothing here has this name, or what has it is damaged and cannot be read.
    Missing,
    /// The value here is the same, whatever the times say.
    Same,
    /// The value here is another one, and the backup's was written later.
    BackupNewer,
    /// The value here is another one, written later than the backup's or at the same moment.
    HereNewer,
}

impl RowState {
    fn of(here: Option<(&Value, i64)>, row: &RestoreRow<'_>) -> RowState {
        match here {
            None => RowState::Missing,
            Some((value, _)) if value == row.value => RowState::Same,
            Some((_, at)) if row.updated_at > at => RowState::BackupNewer,
            Some(_) => RowState::HereNewer,
        }
    }
}

/// How much room the way back of a restore would take, by the two answers to "what if something differs".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WayBackSize {
    pub keep: usize,
    pub newer: usize,
}

/// The setting that is there from the write of a restore until its vault items are in the vault too: the mark of the vault
/// file that has to follow.
pub const VAULT_MARK: &str = "restore.vaultMark";

/// What a restore writes. The vault is a file of its own: its items are only named here, so the way back knows them.
#[derive(Default)]
pub struct RestoreInput<'a> {
    pub workspaces: Vec<LocalWorkspace>,
    pub kv: Vec<RestoreRow<'a>>,
    pub activity: Vec<ActivityEvent>,
    pub requests: Vec<ApprovalRequest>,
    pub history: Vec<HistoryEntry>,
    /// `(id, updatedAt)` of the vault items the caller adds with it.
    pub vault: Vec<(String, i64)>,
    pub settings: Vec<RestoreSetting<'a>>,
    /// Files the caller has just written. They are only named here, so the way back knows them.
    pub files: Vec<RestoredFile>,
    /// `(workspace, folder)`: folders the caller has just made for workspaces that had none.
    pub folders: Vec<(String, String)>,
    /// Kept as [`VAULT_MARK`] in the same transaction. Empty: no vault file has to follow.
    pub vault_mark: String,
}

/// One setting of a backup: Mini's own, or one an app declares.
#[derive(Debug, Clone, Copy)]
pub struct RestoreSetting<'a> {
    pub app: Option<&'a str>,
    pub key: &'a str,
    pub value: &'a Value,
}

/// A file a restore wrote, by its whole path and the hash of what is in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoredFile {
    pub path: String,
    pub sha256: String,
}

#[derive(Default)]
pub struct RestoreOptions {
    /// A value here that differs is replaced when the backup's is newer. Off: what is here stays.
    pub newer_wins: bool,
    /// The workspace here that holds nothing of the person's yet: what the backup brings into it replaces what an app put there by
    /// itself when it was opened.
    pub untouched: Option<String>,
    /// The same for settings, which have no time to go by. Off: a setting that is set here stays.
    pub settings_win: bool,
    /// Go on when the way back would be too large to keep. Off: such a restore is refused before anything is written.
    pub without_way_back: bool,
    /// Facts about this restore kept with its way back (when the backup was made, the apps' data versions).
    pub about: Value,
    pub now: i64,
}

/// What a restore did.
#[derive(Debug, Default)]
pub struct RestoreDone {
    pub workspaces: usize,
    /// For each kv row given, in order: what it was before the write.
    pub kv: Vec<RowState>,
    pub activity: usize,
    pub requests: usize,
    pub history: usize,
    /// For each setting given, in order: what it was before the write (`HereNewer`: another value is set here).
    pub settings: Vec<RowState>,
    /// The id of the way back, when one was kept.
    pub undo: Option<String>,
}

impl RestoreOptions {
    /// Whether the backup's copy replaces the one here.
    fn replaces(&self, state: RowState, namespace: &str) -> bool {
        let seeded = || self.untouched.as_deref().is_some_and(|ws| namespace.strip_suffix(ws).is_some_and(|rest| rest.ends_with(':')));
        match state {
            RowState::BackupNewer => self.newer_wins || seeded(),
            RowState::HereNewer => seeded(),
            RowState::Missing | RowState::Same => false,
        }
    }
}

const APP_SETTINGS: &str = "core:app-settings";

/// A setting as it is stored now.
pub(crate) fn read_setting(tx: &Connection, store: &Store, app: Option<&str>, key: &str) -> MiniResult<Option<Value>> {
    match app {
        None => {
            let text: Option<String> = tx.prepare_cached("SELECT value FROM settings WHERE key = ?1").map_err(db_err)?.query_row([key], |r| r.get(0)).optional().map_err(db_err)?;
            // One the disk damaged is as good as not set.
            Ok(text.and_then(|t| from_json(&t).ok()))
        }
        Some(id) => Ok(read_app_settings(tx, store, id)?.get_mut(key).map(Value::take)),
    }
}

fn read_app_settings(tx: &Connection, store: &Store, app: &str) -> MiniResult<Value> {
    let mut st = tx.prepare_cached(READ_ROW).map_err(db_err)?;
    let here = match read_row(&mut st, APP_SETTINGS, app)? {
        Some((text, _)) => store.unless_damaged(store.kv_value(APP_SETTINGS, app, &text))?,
        None => None,
    };
    Ok(here.unwrap_or_else(|| Value::Object(serde_json::Map::new())))
}

/// Write one setting, or take it away.
pub(crate) fn write_setting(tx: &Connection, store: &Store, app: Option<&str>, key: &str, value: Option<&Value>, now: i64) -> MiniResult<()> {
    let Some(id) = app else {
        return match value {
            Some(v) => tx
                .prepare_cached("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
                .map_err(db_err)?
                .execute(params![key, to_json(v)?]),
            None => tx.prepare_cached("DELETE FROM settings WHERE key = ?1").map_err(db_err)?.execute([key]),
        }
        .map(|_| ())
        .map_err(db_err);
    };
    let mut all = read_app_settings(tx, store, id)?;
    let Some(map) = all.as_object_mut() else { return Ok(()) };
    match value {
        Some(v) => map.insert(key.to_string(), v.clone()),
        None => map.remove(key),
    };
    let sealed = store.kv_seal(APP_SETTINGS, id, &to_json(&all)?)?;
    tx.prepare_cached(WRITE_ROW).map_err(db_err)?.execute(params![APP_SETTINGS, id, sealed, now]).map(|_| ()).map_err(db_err)
}

thread_local! {
    /// The damaged rows that lists read on this thread went on without.
    static PASSED_OVER: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// What `read` gives, and how many damaged rows its lists went on without, so that a backup can say what is not in it.
pub fn counting_passed_over<T>(read: impl FnOnce() -> T) -> (T, usize) {
    let before = PASSED_OVER.get();
    let out = read();
    (out, PASSED_OVER.get() - before)
}

impl Store {
    /// `None` for a value here that the disk damaged. A backup must still be made of everything else, and a restore is what brings
    /// such a value back, so it may stop neither. While Mini is locked nothing can be read, and that is an error.
    pub(crate) fn unless_damaged<T>(&self, read: MiniResult<T>) -> MiniResult<Option<T>> {
        match read {
            Ok(value) => Ok(Some(value)),
            Err(e) if !self.protection.is_ready() && !self.protection.is_off() => Err(e),
            Err(_) => Ok(None),
        }
    }

    /// The same for a row of a list, which goes on without it. [`counting_passed_over`] tells how many there were.
    pub fn passed_over<T>(&self, read: MiniResult<T>) -> MiniResult<Option<T>> {
        let value = self.unless_damaged(read)?;
        if value.is_none() {
            PASSED_OVER.set(PASSED_OVER.get() + 1);
        }
        Ok(value)
    }

    /// Compare a backup's settings with those here, without writing.
    pub fn restore_compare_settings(&self, settings: &[RestoreSetting<'_>]) -> MiniResult<Vec<RowState>> {
        let conn = self.reader();
        settings
            .iter()
            .map(|s| Ok(setting_state(read_setting(&conn, self, s.app, s.key)?.as_ref(), s.value)))
            .collect()
    }

    /// The kv rows apps keep in one workspace, by namespace and key, up to `most`: enough to tell whether it was used.
    pub fn restore_rows_in(&self, workspace: &str, most: usize) -> MiniResult<Vec<(String, String)>> {
        let conn = self.reader();
        let mut st = conn
            .prepare_cached("SELECT namespace, key FROM kv WHERE namespace >= 'app:' AND namespace < 'app;' AND substr(namespace, -length(?1)) = ?1 LIMIT ?2")
            .map_err(db_err)?;
        let rows = st.query_map(params![format!(":{workspace}"), most as i64], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Compare a backup's kv rows with what is here, without writing. Rows of plain namespaces count as `Same`:
    /// a restore never writes them.
    pub fn restore_compare(&self, rows: &[RestoreRow<'_>]) -> MiniResult<(Vec<RowState>, WayBackSize)> {
        let opener = self.protection.batch_opener("kv");
        let mut out = Vec::with_capacity(rows.len());
        let mut size = WayBackSize::default();
        // Small batches, so a pooled reader is never held while a whole backup is unsealed.
        for batch in rows.chunks(500) {
            let stored: Vec<Option<(String, i64)>> = {
                let conn = self.reader();
                let mut st = conn.prepare_cached(READ_ROW).map_err(db_err)?;
                batch.iter().map(|r| read_row(&mut st, r.namespace, r.key)).collect::<MiniResult<_>>()?
            };
            for (row, stored) in batch.iter().zip(stored) {
                if !protect::kv_sealed(row.namespace) {
                    out.push(RowState::Same);
                    continue;
                }
                let here = match &stored {
                    Some((text, at)) => self.unless_damaged(self.kv_value_with(&opener, row.namespace, row.key, text))?.map(|v| (v, *at)),
                    None => None,
                };
                let state = RowState::of(here.as_ref().map(|(v, at)| (v, *at)), row);
                match (state, &here) {
                    (RowState::Missing, _) => {
                        let n = Entry::added(row)?.len();
                        size.keep += n;
                        size.newer += n;
                    }
                    (RowState::BackupNewer, Some((v, at))) => size.newer += Entry::replaced(row, v, *at)?.len(),
                    _ => {}
                }
                out.push(state);
            }
        }
        Ok((out, size))
    }

    /// Which of these ids a table already has. `table` is one of the three below.
    pub fn restore_ids_here(&self, table: RestoreTable, ids: &[&str]) -> MiniResult<HashSet<String>> {
        let conn = self.reader();
        let mut st = conn.prepare_cached(table.has_sql()).map_err(db_err)?;
        let mut out = HashSet::new();
        for id in ids {
            if st.exists([id]).map_err(db_err)? {
                out.insert((*id).to_string());
            }
        }
        Ok(out)
    }

    /// Write a backup's data, and its way back, in one transaction. Destination workspace names always win.
    pub fn restore_apply(&self, input: RestoreInput<'_>, opts: &RestoreOptions) -> MiniResult<RestoreDone> {
        let epoch = self.protection.write_epoch();
        let opener = self.protection.batch_opener("kv");
        let mut done = RestoreDone { kv: Vec::with_capacity(input.kv.len()), ..Default::default() };
        let mut back = WayBack::new(opts.without_way_back);
        let mut written = 0usize;
        // Before the transaction: a rolled back one must not leave the column known and gone.
        if input.history.iter().any(|h| h.workspace.is_some()) {
            self.history_place_column()?;
        }
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        {
            let mut st = tx.prepare_cached(
                "INSERT INTO local_workspaces (id, name, folder, created_at) VALUES (?1, ?2, NULL, ?3)
                 ON CONFLICT(id) DO NOTHING",
            ).map_err(db_err)?;
            for ws in &input.workspaces {
                if st.execute(params![ws.id, ws.name, ws.created_at]).map_err(db_err)? > 0 {
                    done.workspaces += 1;
                    back.push(Entry::workspace(ws)?)?;
                }
            }
        }
        {
            let mut read = tx.prepare_cached(READ_ROW).map_err(db_err)?;
            let mut write = tx.prepare_cached(WRITE_ROW).map_err(db_err)?;
            for row in &input.kv {
                if !protect::kv_sealed(row.namespace) {
                    done.kv.push(RowState::Same);
                    continue;
                }
                let here = match read_row(&mut read, row.namespace, row.key)? {
                    Some((text, at)) => self.unless_damaged(self.kv_value_with(&opener, row.namespace, row.key, &text))?.map(|v| (v, at)),
                    None => None,
                };
                let state = RowState::of(here.as_ref().map(|(v, at)| (v, *at)), row);
                done.kv.push(state);
                match (state, &here) {
                    (RowState::Missing, _) => back.push(Entry::added(row)?)?,
                    (_, Some((v, at))) if opts.replaces(state, row.namespace) => back.push(Entry::replaced(row, v, *at)?)?,
                    _ => continue,
                }
                let sealed = self.kv_seal(row.namespace, row.key, &to_json(row.value)?)?;
                write.execute(params![row.namespace, row.key, sealed, row.updated_at]).map_err(db_err)?;
                written += 1;
            }
        }
        for e in &input.activity {
            if self.import_activity(&tx, e)? {
                done.activity += 1;
                back.push(Entry::id("a", &e.id)?)?;
            }
        }
        for r in &input.requests {
            if self.import_request(&tx, r)? {
                done.requests += 1;
                back.push(Entry::id("q", &r.id)?)?;
            }
        }
        for h in &input.history {
            if self.import_history(&tx, h)? {
                done.history += 1;
                back.push(Entry::id("h", &h.id)?)?;
            }
        }
        for (id, updated_at) in &input.vault {
            back.push(Entry::vault(id, *updated_at)?)?;
        }
        if !input.vault_mark.is_empty() {
            tx.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![VAULT_MARK, to_json(&input.vault_mark)?],
            )
            .map_err(db_err)?;
        }
        let mut settings_written = false;
        for s in &input.settings {
            let here = read_setting(&tx, self, s.app, s.key)?;
            let state = setting_state(here.as_ref(), s.value);
            done.settings.push(state);
            if state == RowState::Missing || state == RowState::HereNewer && opts.settings_win {
                back.push(Entry::setting(s, here.as_ref())?)?;
                write_setting(&tx, self, s.app, s.key, Some(s.value), opts.now)?;
                settings_written = true;
            }
        }
        for f in &input.files {
            back.push(Entry::file(f)?)?;
        }
        for (ws, folder) in &input.folders {
            let set = tx.execute("UPDATE local_workspaces SET folder = ?2 WHERE id = ?1 AND folder IS NULL", params![ws, folder]).map_err(db_err)?;
            if set > 0 {
                back.push(Entry::folder(ws, folder)?)?;
            }
        }
        done.undo = restore_undo::keep(self, &tx, back, &opts.about, opts.now)?;
        self.kv_commit(tx, Some(epoch))?;
        drop(conn);
        self.restore_wrote(written > 0 || settings_written || done.undo.is_some(), done.workspaces > 0 || !input.folders.is_empty(), done.history > 0);
        if settings_written {
            self.settings_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(done)
    }

    /// Forget what was cached before a restore or its undo: either can touch any number of rows in any namespace.
    pub(crate) fn restore_wrote(&self, kv: bool, workspaces: bool, history: bool) {
        if kv {
            self.docs_clear_prefix("");
            self.note_kv_prefix_mutation("");
        }
        if workspaces {
            self.workspace_revision.fetch_add(1, Ordering::SeqCst);
        }
        if history {
            self.protection.history_index().invalidate();
        }
    }

    /// An audit row from a backup; an id that exists is left alone.
    fn import_activity(&self, conn: &Connection, e: &ActivityEvent) -> MiniResult<bool> {
        let (summary, body) = self.activity_columns(e)?;
        let mut st = conn
            .prepare_cached(
                "INSERT OR IGNORE INTO activity (id, at, actor_kind, app_id, kind, action, result, task, summary, json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )
            .map_err(db_err)?;
        let n = st
            .execute(params![e.id, e.at, e.actor.kind_str(), e.app_id, e.kind, e.action, e.result, e.task, summary, body])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// A decided request from a backup; an id that exists is left alone. Pending requests are never restored
    /// (nobody is waiting for them any more).
    fn import_request(&self, conn: &Connection, r: &ApprovalRequest) -> MiniResult<bool> {
        if r.status == RequestStatus::Pending {
            return Ok(false);
        }
        let kind = to_json(&r.kind)?;
        let sealed = self
            .protection
            .seal("requests", &req_aad(&r.id), &to_json(r)?)?;
        let mut st = conn
            .prepare_cached(
                "INSERT OR IGNORE INTO requests (id, kind, status, actor_json, action, task, consumed, created_at, expires_at, json, input_hash)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?9, NULL)",
            )
            .map_err(db_err)?;
        let n = st
            .execute(params![r.id, kind.trim_matches('"'), status_str(r.status), to_json(&r.actor)?, r.action.as_ref().or(r.capability.as_ref()), r.task, r.created_at, r.expires_at, sealed])
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// A history visit from a backup; an id that exists is left alone.
    fn import_history(&self, conn: &Connection, e: &HistoryEntry) -> MiniResult<bool> {
        let url = self
            .protection
            .seal("history", &sealed::hist_aad(&e.id, "url"), &e.url)?;
        let title = self
            .protection
            .seal("history", &sealed::hist_aad(&e.id, "title"), &e.title)?;
        sealed::insert_history(conn, "INSERT OR IGNORE", e, &url, &title)
    }

    /// Run ids that still have a history row (to drop the names of runs whose visits are gone).
    pub fn history_run_ids(&self) -> MiniResult<Vec<String>> {
        let conn = self.conn();
        let mut st = conn
            .prepare("SELECT DISTINCT run_id FROM history WHERE run_id IS NOT NULL")
            .map_err(db_err)?;
        let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
}

fn setting_state(here: Option<&Value>, theirs: &Value) -> RowState {
    match here {
        None => RowState::Missing,
        Some(v) if v == theirs => RowState::Same,
        Some(_) => RowState::HereNewer,
    }
}

/// The tables whose rows a restore adds by id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RestoreTable {
    Workspaces,
    Activity,
    Requests,
    History,
}

impl RestoreTable {
    fn has_sql(self) -> &'static str {
        match self {
            Self::Workspaces => "SELECT 1 FROM local_workspaces WHERE id = ?1",
            Self::Activity => "SELECT 1 FROM activity WHERE id = ?1",
            Self::Requests => "SELECT 1 FROM requests WHERE id = ?1",
            Self::History => "SELECT 1 FROM history WHERE id = ?1",
        }
    }
}

pub(crate) const READ_ROW: &str = "SELECT value, updated_at FROM kv WHERE namespace = ?1 AND key = ?2";
/// A row as a restore or its undo leaves it, with its own time rather than now.
pub(crate) const WRITE_ROW: &str = "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";

pub(crate) fn read_row(st: &mut rusqlite::Statement<'_>, namespace: &str, key: &str) -> MiniResult<Option<(String, i64)>> {
    st.query_row([namespace, key], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)
}

/// One row through the whole restore, for the tests of the other modules (locks and key changes in the middle, the history index).
#[cfg(test)]
impl Store {
    pub(crate) fn request_import(&self, r: &ApprovalRequest) -> MiniResult<bool> {
        let input = RestoreInput { requests: vec![r.clone()], ..Default::default() };
        Ok(self.restore_apply(input, &RestoreOptions::default())?.requests > 0)
    }
    pub(crate) fn history_import(&self, e: &HistoryEntry) -> MiniResult<bool> {
        let input = RestoreInput { history: vec![e.clone()], ..Default::default() };
        Ok(self.restore_apply(input, &RestoreOptions::default())?.history > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{UNDO_KEEP_MS, UNDO_MAX_BYTES, UNDO_NS};
    use serde_json::json;

    const NS: &str = "app:dev.mini.notes:local:ws_restore";

    fn row<'a>(key: &'a str, value: &'a Value, at: i64) -> RestoreRow<'a> {
        RestoreRow { namespace: NS, key, value, updated_at: at }
    }
    fn workspace() -> LocalWorkspace {
        LocalWorkspace { id: "local:ws_restore".into(), name: "Writing".into(), folder: None, created_at: 1 }
    }
    fn apply(s: &Store, kv: Vec<RestoreRow<'_>>, newer: bool, now: i64) -> RestoreDone {
        s.restore_apply(RestoreInput { kv, ..Default::default() }, &RestoreOptions { newer_wins: newer, now, ..Default::default() }).unwrap()
    }
    fn undo_last(s: &Store, now: i64) -> crate::UndoDone {
        let r = s.restore_undo_records(now).unwrap().remove(0);
        s.restore_undo(&r, &|_| false, &|_| false).unwrap()
    }

    #[test]
    fn a_restore_that_fails_halfway_leaves_nothing_and_no_way_back() {
        let store = Store::open_in_memory().unwrap();
        store
            .conn()
            .execute_batch(
                "CREATE TEMP TRIGGER fail_restore BEFORE INSERT ON kv WHEN NEW.key = 'second'
             BEGIN SELECT RAISE(ABORT, 'restore write failed'); END;",
            )
            .unwrap();
        let value = json!("restored");
        let input = || RestoreInput { workspaces: vec![workspace()], kv: vec![row("first", &value, 1), row("second", &value, 1)], ..Default::default() };
        let opts = RestoreOptions { now: 10, ..Default::default() };

        assert!(store.restore_apply(input(), &opts).is_err());
        assert!(store.workspace_get("local:ws_restore").unwrap().is_none());
        assert!(store.kv_get(NS, "first").unwrap().is_none());
        assert!(store.restore_undo_records(10).unwrap().is_empty());

        store.conn().execute_batch("DROP TRIGGER fail_restore").unwrap();
        let done = store.restore_apply(input(), &opts).unwrap();
        assert_eq!((done.workspaces, done.kv), (1, vec![RowState::Missing; 2]));
    }

    #[test]
    fn what_is_here_stays_unless_the_newer_copy_was_asked_for() {
        let s = Store::open_in_memory().unwrap();
        s.kv_set(NS, "a", &json!("mine")).unwrap();
        s.kv_set(NS, "same", &json!(1)).unwrap();
        let (theirs, one, late) = (json!("theirs"), json!(1), i64::MAX);
        let rows = || vec![row("a", &theirs, late), row("same", &one, late), row("new", &theirs, 5)];
        let (states, size) = s.restore_compare(&rows()).unwrap();
        assert_eq!(states, [RowState::BackupNewer, RowState::Same, RowState::Missing]);
        assert!(size.newer > size.keep && size.keep > 0);

        assert_eq!(apply(&s, rows(), false, 10).kv, states);
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("mine")), "the default never overwrites, not even an older value");
        assert_eq!(s.kv_get(NS, "new").unwrap(), Some(json!("theirs")));
        apply(&s, rows(), true, 11);
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("theirs")));
        // an older copy never wins
        let old = json!("old");
        apply(&s, vec![row("a", &old, 1)], true, 12);
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("theirs")));
    }

    /// A failing disk is when a backup is needed most: the values it damaged come from the backup, and stop nothing else.
    #[test]
    fn a_damaged_value_here_does_not_stop_a_restore_and_comes_back_from_the_backup() {
        let s = Store::open_in_memory().unwrap();
        for key in ["a", "mine"] {
            s.kv_set(NS, key, &json!("here")).unwrap();
        }
        s.setting_set("theme", &json!("dark")).unwrap();
        s.kv_set("core:app-settings", "dev.mini.notes", &json!({ "font": "big" })).unwrap();
        s.conn().execute_batch("UPDATE kv SET value = '\"cut o' WHERE key != 'mine'; UPDATE settings SET value = '\"da'").unwrap();
        s.kv_cache.clear_all();
        let (theirs, light) = (json!("theirs"), json!("light"));
        let rows = || vec![row("a", &theirs, 1), row("mine", &theirs, 1), row("gone", &theirs, 1)];
        let settings = || vec![RestoreSetting { app: None, key: "theme", value: &light }, RestoreSetting { app: Some("dev.mini.notes"), key: "font", value: &light }];
        let states = [RowState::Missing, RowState::HereNewer, RowState::Missing];
        assert_eq!(s.restore_compare(&rows()).unwrap().0, states);
        assert_eq!(s.restore_compare_settings(&settings()).unwrap(), [RowState::Missing; 2]);

        let input = RestoreInput { kv: rows(), settings: settings(), ..Default::default() };
        assert_eq!(s.restore_apply(input, &RestoreOptions { now: 10, ..Default::default() }).unwrap().kv, states);
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("theirs")));
        assert_eq!(s.kv_get(NS, "gone").unwrap(), Some(json!("theirs")));
        assert_eq!(s.kv_get(NS, "mine").unwrap(), Some(json!("here")), "what can be read here stays");
        assert_eq!(s.setting_get("theme").unwrap(), Some(json!("light")));
        assert_eq!(s.kv_get("core:app-settings", "dev.mini.notes").unwrap(), Some(json!({ "font": "light" })));
    }

    #[test]
    fn a_damaged_way_back_does_not_stop_the_next_restore_and_a_damaged_row_does_not_stop_the_undo() {
        let s = Store::open_in_memory().unwrap();
        let v = json!(1);
        apply(&s, vec![row("a", &v, 1)], false, 10);
        s.conn().execute("UPDATE kv SET value = '{\"id' WHERE namespace = ?1 AND key LIKE 'm:%'", [UNDO_NS]).unwrap();
        apply(&s, vec![row("b", &v, 1), row("c", &v, 1)], false, 11);
        assert_eq!(s.kv_get(NS, "c").unwrap(), Some(json!(1)));
        assert_eq!(s.restore_undo_records(12).unwrap().len(), 1, "the one that can be read");
        s.restore_undo_sweep(12).unwrap();

        s.conn().execute("UPDATE kv SET value = '\"cut' WHERE key = 'b'", []).unwrap();
        let done = undo_last(&s, 12);
        assert_eq!((done.removed, done.changed), (1, 1));
        assert!(s.kv_get(NS, "c").unwrap().is_none());
    }

    /// Locked is not damaged: nothing may be taken for missing then.
    #[test]
    fn a_locked_store_is_not_taken_for_a_damaged_one() {
        let s = Store::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let os = mini_seal::osstore::MemoryKeyStore::new();
        let keys = mini_seal::Keyring::create(&dir.path().join("keys"), &mini_seal::CreateOptions::new(&protect::STORES), &os).unwrap().unlocked;
        s.protection().install(&keys).unwrap();
        s.kv_set(NS, "a", &json!("here")).unwrap();
        s.protection().set_locked("test");
        let theirs = json!("theirs");
        assert!(s.restore_compare(&[row("a", &theirs, 1)]).is_err());
        let input = RestoreInput { kv: vec![row("a", &theirs, 1)], ..Default::default() };
        assert!(s.restore_apply(input, &RestoreOptions::default()).is_err());
        s.protection().install(&keys).unwrap();
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("here")));
    }

    #[test]
    fn undoing_two_restores_goes_back_step_by_step_and_leaves_later_changes() {
        let s = Store::open_in_memory().unwrap();
        s.kv_set(NS, "a", &json!("first")).unwrap();
        let at = s.kv_dump().unwrap()[0].3;
        let (two, three) = (json!("two"), json!("three"));
        apply(&s, vec![row("a", &two, i64::MAX - 1), row("b", &two, 1), row("c", &two, 1)], true, 10);
        apply(&s, vec![row("a", &three, i64::MAX), row("b", &two, 9)], true, 11);
        // a restore that changes nothing does not take the place of the last one that did
        apply(&s, vec![row("a", &three, i64::MAX)], true, 12);
        assert_eq!(s.restore_undo_records(12).unwrap().len(), 2);

        assert_eq!(undo_last(&s, 13).put_back, 1);
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("two")));
        s.kv_set(NS, "b", &json!("edited")).unwrap();
        s.kv_delete(NS, "c").unwrap();
        let done = undo_last(&s, 14);
        assert_eq!((done.removed, done.put_back, done.changed), (0, 1, 1), "b was edited, c is gone");
        assert_eq!(s.kv_get(NS, "a").unwrap(), Some(json!("first")));
        assert_eq!(s.kv_get(NS, "b").unwrap(), Some(json!("edited")));
        assert!(s.kv_get(NS, "c").unwrap().is_none());
        assert_eq!(s.kv_dump().unwrap().iter().find(|r| r.1 == "a").unwrap().3, at, "with its own time");
        assert!(s.kv_list(UNDO_NS, "").unwrap().is_empty(), "a used way back is gone");
    }

    #[test]
    fn the_same_way_back_is_used_once_and_ends_after_its_time() {
        let s = Store::open_in_memory().unwrap();
        let v = json!(1);
        apply(&s, vec![row("a", &v, 1)], false, 10);
        let r = s.restore_undo_records(10).unwrap().remove(0);
        s.restore_undo(&r, &|_| false, &|_| false).unwrap();
        let e = s.restore_undo(&r, &|_| false, &|_| false).unwrap_err();
        assert_eq!(e.detail.unwrap()["reason"], "nothing_to_undo");

        apply(&s, vec![row("a", &v, 1)], false, 20);
        assert_eq!(s.restore_undo_sweep(20 + UNDO_KEEP_MS - 1).unwrap(), 0);
        assert!(s.restore_undo_records(20 + UNDO_KEEP_MS).unwrap().is_empty(), "not offered past its time");
        assert_eq!(s.restore_undo_sweep(20 + UNDO_KEEP_MS).unwrap(), 1);
        assert!(s.kv_list(UNDO_NS, "").unwrap().is_empty());
        assert!(s.kv_get(NS, "a").unwrap().is_some());
    }

    #[test]
    fn a_way_back_too_large_to_keep_stops_the_restore_unless_the_person_goes_on() {
        let s = Store::open_in_memory().unwrap();
        let big = json!("x".repeat(3 * 1024 * 1024));
        let small = json!("small");
        let keys: Vec<String> = (0..6).map(|n| format!("k{n}")).collect();
        for k in &keys {
            s.kv_set(NS, k, &big).unwrap();
        }
        let rows = || keys.iter().map(|k| row(k, &small, i64::MAX)).collect::<Vec<_>>();
        assert!(s.restore_compare(&rows()).unwrap().1.newer > UNDO_MAX_BYTES);
        let input = || RestoreInput { kv: rows(), ..Default::default() };
        let e = s.restore_apply(input(), &RestoreOptions { newer_wins: true, now: 1, ..Default::default() }).unwrap_err();
        assert_eq!(e.detail.unwrap()["reason"], "no_way_back");
        assert_eq!(s.kv_get(NS, "k0").unwrap(), Some(big.clone()), "nothing was written");

        // Four of them fit, in several parts, and come back whole.
        let four = RestoreInput { kv: rows()[..4].to_vec(), ..Default::default() };
        assert!(s.restore_apply(four, &RestoreOptions { newer_wins: true, now: 2, ..Default::default() }).unwrap().undo.is_some());
        assert_eq!(undo_last(&s, 3).put_back, 4);
        assert_eq!(s.kv_get(NS, "k3").unwrap(), Some(big));

        let done = s.restore_apply(input(), &RestoreOptions { newer_wins: true, without_way_back: true, now: 4, ..Default::default() }).unwrap();
        assert!(done.undo.is_none());
        assert_eq!(s.kv_get(NS, "k0").unwrap(), Some(small.clone()));
        assert!(s.restore_undo_records(4).unwrap().is_empty());
    }

    #[test]
    fn an_added_workspace_goes_again_unless_it_is_in_use() {
        let s = Store::open_in_memory().unwrap();
        s.workspace_insert(&LocalWorkspace { id: "local:home".into(), name: "Personal".into(), folder: None, created_at: 0 }).unwrap();
        let v = json!(1);
        let input = || RestoreInput { workspaces: vec![workspace()], kv: vec![row("a", &v, 1)], ..Default::default() };
        let opts = |now| RestoreOptions { now, ..Default::default() };
        s.restore_apply(input(), &opts(1)).unwrap();
        assert_eq!(undo_last(&s, 1), crate::UndoDone { removed: 2, ..Default::default() });
        assert_eq!(s.workspace_list().unwrap().len(), 1);

        s.restore_apply(input(), &opts(2)).unwrap();
        s.kv_set(NS, "later", &json!("typed after the restore")).unwrap();
        let done = undo_last(&s, 2);
        assert_eq!((done.removed, done.workspaces_kept), (1, 1));
        assert_eq!(s.workspace_list().unwrap().len(), 2);
    }

    /// A chart or a drawing can hold thousands of numbers like these. Reading one must give the very number that was written, or the copy
    /// in a backup "differs" from the same thing here, and an undo takes what it wrote itself for a later change.
    #[test]
    fn numbers_with_many_digits_come_back_the_same_and_can_be_undone() {
        let s = Store::open_in_memory().unwrap();
        let mut x = 0.5f64;
        let points: Vec<f64> = (0..2000).map(|_| { x = 3.99 * x * (1.0 - x); x / 1_000_000.0 }).collect();
        s.kv_set(NS, "ink", &json!(points)).unwrap();
        let dumped = s.kv_dump().unwrap().remove(0);
        // What a backup file does to it: written as text and read again.
        let copy: Value = serde_json::from_str(&serde_json::to_string(&dumped.2).unwrap()).unwrap();
        assert_eq!(s.restore_compare(&[row("ink", &copy, dumped.3)]).unwrap().0, [RowState::Same]);
        apply(&s, vec![row("drawing", &copy, 1)], false, 10);
        assert_eq!(undo_last(&s, 11), crate::UndoDone { removed: 1, ..Default::default() });
    }

    #[test]
    fn settings_come_back_go_away_again_and_what_was_set_here_stays_unless_the_backup_wins() {
        let s = Store::open_in_memory().unwrap();
        s.setting_set("theme", &json!("dark")).unwrap();
        s.kv_set(APP_SETTINGS, "a.notes", &json!({ "sort": "name" })).unwrap();
        let (light, compact, date, on) = (json!("light"), json!("compact"), json!("date"), json!(true));
        let set = |app, key, value| RestoreSetting { app, key, value };
        let settings = || vec![set(None, "theme", &light), set(None, "density", &compact), set(Some("a.notes"), "sort", &date), set(Some("a.notes"), "tags", &on), set(Some("a.new"), "x", &on)];
        let run = |win, now| s.restore_apply(RestoreInput { settings: settings(), ..Default::default() }, &RestoreOptions { settings_win: win, now, ..Default::default() }).unwrap();
        use RowState::*;
        let states = [HereNewer, Missing, HereNewer, Missing, Missing];
        assert_eq!(s.restore_compare_settings(&settings()).unwrap(), states);

        let revision = s.settings_revision();
        assert_eq!(run(false, 10).settings, states);
        assert!(s.settings_revision() > revision, "whoever cached the settings reads them again");
        assert_eq!((s.setting_get("theme").unwrap(), s.setting_get("density").unwrap()), (Some(json!("dark")), Some(json!("compact"))));
        assert_eq!(s.kv_get(APP_SETTINGS, "a.notes").unwrap(), Some(json!({ "sort": "name", "tags": true })));
        assert_eq!(undo_last(&s, 11), crate::UndoDone { removed: 3, ..Default::default() });
        assert_eq!(s.setting_get("density").unwrap(), None);
        assert_eq!(s.kv_get(APP_SETTINGS, "a.notes").unwrap(), Some(json!({ "sort": "name" })));

        run(true, 20);
        assert_eq!(s.setting_get("theme").unwrap(), Some(json!("light")));
        let record = s.restore_undo_records(20).unwrap().remove(0);
        assert_eq!((record.added, record.replaced), (3, 2));
        s.setting_set("density", &json!("comfortable")).unwrap();
        assert_eq!(undo_last(&s, 21), crate::UndoDone { removed: 2, put_back: 2, changed: 1, ..Default::default() });
        assert_eq!((s.setting_get("theme").unwrap(), s.setting_get("density").unwrap()), (Some(json!("dark")), Some(json!("comfortable"))));
        assert_eq!(s.kv_get(APP_SETTINGS, "a.notes").unwrap(), Some(json!({ "sort": "name" })));
    }

    #[test]
    fn into_an_untouched_workspace_the_backup_replaces_what_apps_put_there_themselves() {
        let s = Store::open_in_memory().unwrap();
        s.workspace_insert(&workspace()).unwrap();
        s.kv_set(NS, "board", &json!("as it came")).unwrap();
        s.kv_set("app:dev.mini.notes:~person", "board", &json!("mine")).unwrap();
        let theirs = json!("theirs");
        let rows = vec![row("board", &theirs, 1), RestoreRow { namespace: "app:dev.mini.notes:~person", key: "board", value: &theirs, updated_at: 1 }];
        let input = RestoreInput { kv: rows, folders: vec![("local:ws_restore".into(), "/made".into())], files: vec![RestoredFile { path: "/made/Pictures/a.png".into(), sha256: "ab".into() }], ..Default::default() };
        s.restore_apply(input, &RestoreOptions { untouched: Some("local:ws_restore".into()), now: 5, ..Default::default() }).unwrap();
        assert_eq!(s.kv_get(NS, "board").unwrap(), Some(theirs));
        assert_eq!(s.kv_get("app:dev.mini.notes:~person", "board").unwrap(), Some(json!("mine")));
        assert_eq!(s.workspace_get("local:ws_restore").unwrap().unwrap().folder.as_deref(), Some("/made"));
        let outside = s.restore_undo_outside(&s.restore_undo_records(5).unwrap()[0]).unwrap();
        assert_eq!(outside.folders, [("local:ws_restore".to_string(), "/made".to_string())]);
        assert_eq!(outside.files[0].path, "/made/Pictures/a.png");
        assert_eq!(undo_last(&s, 6).put_back, 1);
        assert_eq!(s.kv_get(NS, "board").unwrap(), Some(json!("as it came")));
        assert_eq!(s.restore_rows_in("local:ws_restore", 5).unwrap(), [(NS.to_string(), "board".to_string())]);
    }

    #[test]
    fn plain_namespaces_are_never_written_by_a_restore() {
        let s = Store::open_in_memory().unwrap();
        let v = json!({ "command": "from a file" });
        let r = RestoreRow { namespace: "core:mcp", key: "x", value: &v, updated_at: 9 };
        assert_eq!(s.restore_compare(&[r]).unwrap().0, [RowState::Same]);
        assert!(apply(&s, vec![r], true, 1).undo.is_none());
        assert!(s.kv_get("core:mcp", "x").unwrap().is_none());
    }
}
