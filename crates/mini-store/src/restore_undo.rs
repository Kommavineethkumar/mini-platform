//! The way back after a restore (docs/design/data-protection.md § 9). In the transaction that writes a restore, the
//! store also keeps what it changed: the names of the rows it added, the earlier value of each row it replaced, and
//! the ids of everything else. Undoing goes through that list from the end to the start and touches a row only while
//! it still holds exactly what the restore wrote; a row that changed since is left alone and counted.
//!
//! It is kept in one kv namespace that is sealed like any other content ([`UNDO_NS`]): `m:<id>` says what a restore
//! did, `p:<id>:<n>` holds the list in parts. It has a size limit, an end date, and never travels in a backup or an
//! export, because it holds earlier versions of what the person has since replaced.

use super::*;
use crate::restore::{read_row, read_setting, write_setting, RestoreRow, RestoreSetting, RestoredFile, READ_ROW, WRITE_ROW};
use rusqlite::Transaction;
use serde_json::json;
use sha2::{Digest, Sha256};

pub const UNDO_NS: &str = "core:restore-undo";
/// The most one restore's way back may take, and all of them together. The same limit as an app update's copy.
pub const UNDO_MAX_BYTES: usize = 16 * 1024 * 1024;
/// How long a restore can be undone. Earlier values the person has replaced do not stay for good.
pub const UNDO_KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// How many restores can be undone, the last one first.
const MAX_RECORDS: usize = 5;
/// About how large one stored part is; a single larger value has a part of its own.
const PART_BYTES: usize = 512 * 1024;

/// One line of the list, as the JSON text that is stored.
pub(crate) struct Entry;

/// Enough of a hash to tell whether a value is still the one the restore wrote. It is only ever stored sealed.
fn digest(value: &Value) -> MiniResult<String> {
    let bytes = serde_json::to_vec(value).map_err(json_err)?;
    Ok(hex::encode(&Sha256::digest(bytes)[..16]))
}

impl Entry {
    pub(crate) fn added(row: &RestoreRow<'_>) -> MiniResult<String> {
        to_json(&json!(["k", row.namespace, row.key, digest(row.value)?]))
    }
    pub(crate) fn replaced(row: &RestoreRow<'_>, earlier: &Value, at: i64) -> MiniResult<String> {
        to_json(&json!(["r", row.namespace, row.key, digest(row.value)?, earlier, at]))
    }
    pub(crate) fn workspace(ws: &LocalWorkspace) -> MiniResult<String> {
        to_json(&json!(["w", ws.id, ws.name]))
    }
    /// `kind`: `a` activity, `q` request, `h` history.
    pub(crate) fn id(kind: &str, id: &str) -> MiniResult<String> {
        to_json(&json!([kind, id]))
    }
    pub(crate) fn vault(id: &str, updated_at: i64) -> MiniResult<String> {
        to_json(&json!(["v", id, updated_at]))
    }
    /// The earlier value is `null` for a setting that was not set.
    pub(crate) fn setting(s: &RestoreSetting<'_>, earlier: Option<&Value>) -> MiniResult<String> {
        to_json(&json!(["s", s.key, s.app, digest(s.value)?, earlier]))
    }
    pub(crate) fn file(f: &RestoredFile) -> MiniResult<String> {
        to_json(&json!(["f", f.path, f.sha256]))
    }
    pub(crate) fn folder(ws: &str, folder: &str) -> MiniResult<String> {
        to_json(&json!(["d", ws, folder]))
    }
}

/// What a restore changed outside this database, which the caller takes back itself, and the settings it wrote.
#[derive(Debug, Default)]
pub struct UndoOutside {
    /// `(id, updatedAt)`
    pub vault: Vec<(String, i64)>,
    pub files: Vec<RestoredFile>,
    /// `(workspace, folder)`
    pub folders: Vec<(String, String)>,
    /// `(app, key)`; no app for Mini's own.
    pub settings: Vec<(Option<String>, String)>,
}

/// The list while a restore writes.
pub(crate) struct WayBack {
    entries: Vec<String>,
    bytes: usize,
    /// Past the limit with the person's leave to go on: nothing more is collected and no way back is kept.
    given_up: bool,
    may_give_up: bool,
}

impl WayBack {
    pub(crate) fn new(may_give_up: bool) -> Self {
        Self { entries: Vec::new(), bytes: 0, given_up: false, may_give_up }
    }

    pub(crate) fn push(&mut self, entry: String) -> MiniResult<()> {
        if self.given_up {
            return Ok(());
        }
        self.bytes += entry.len();
        if self.bytes <= UNDO_MAX_BYTES {
            self.entries.push(entry);
            return Ok(());
        }
        if !self.may_give_up {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "This restore changes too much to be undone later, so nothing was restored. Choose fewer apps, or go on without a way back.",
            )
            .with_detail(json!({ "reason": "no_way_back", "limit": UNDO_MAX_BYTES })));
        }
        self.given_up = true;
        self.entries = Vec::new();
        Ok(())
    }
}

/// What the settings page says about a restore that can be undone.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UndoRecord {
    pub id: String,
    pub at: i64,
    /// It can be undone until then.
    pub until: i64,
    /// Everything it added, of every kind.
    pub added: usize,
    pub replaced: usize,
    #[serde(default)]
    pub about: Value,
    bytes: usize,
    parts: usize,
}

/// What an undo did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoDone {
    /// Rows of every kind the restore had added, taken away again.
    pub removed: usize,
    /// Rows the restore had replaced, back to the earlier value.
    pub put_back: usize,
    /// Rows left alone because they changed since the restore.
    pub changed: usize,
    /// Workspaces left alone because they are in use.
    pub workspaces_kept: usize,
}

/// Seal and write the list, in the restore's own transaction. Makes room by dropping the oldest ways back.
pub(crate) fn keep(store: &Store, tx: &Transaction<'_>, back: WayBack, about: &Value, now: i64) -> MiniResult<Option<String>> {
    if back.given_up {
        // The page offers to undo the last restore. With no way back for this one it would offer an earlier restore
        // in its place, so the earlier ones go too.
        for r in records(store, tx)? {
            drop_record(tx, &r)?;
        }
        return Ok(None);
    }
    if back.entries.is_empty() {
        return Ok(None);
    }
    let mut used = back.bytes;
    for (i, r) in records(store, tx)?.iter().enumerate() {
        used = used.saturating_add(r.bytes);
        if r.until <= now || i + 1 >= MAX_RECORDS || used > UNDO_MAX_BYTES {
            // Newest first, so once one does not fit no older one stays either.
            used = usize::MAX;
            drop_record(tx, r)?;
        }
    }
    let mut stamp = now;
    let id = loop {
        let id = format!("{stamp:015}");
        if !tx.prepare_cached(READ_ROW).map_err(db_err)?.exists([UNDO_NS, &format!("m:{id}")]).map_err(db_err)? {
            break id;
        }
        stamp += 1;
    };
    let replaced = back.entries.iter().filter(|e| e.starts_with("[\"r\"") || e.starts_with("[\"s\"") && !e.ends_with(",null]")).count();
    let mut record = UndoRecord {
        id,
        at: now,
        until: now + UNDO_KEEP_MS,
        added: back.entries.len() - replaced,
        replaced,
        about: about.clone(),
        bytes: back.bytes,
        parts: 0,
    };
    let mut write = tx.prepare_cached(WRITE_ROW).map_err(db_err)?;
    let mut put = |key: String, json: &str| -> MiniResult<()> {
        let sealed = store.kv_seal(UNDO_NS, &key, json)?;
        write.execute(params![UNDO_NS, key, sealed, now]).map(|_| ()).map_err(db_err)
    };
    let mut part = String::from("[");
    let mut left = back.entries.into_iter().peekable();
    while let Some(e) = left.next() {
        part.push_str(&e);
        if left.peek().is_some() && part.len() < PART_BYTES {
            part.push(',');
            continue;
        }
        part.push(']');
        put(part_key(&record.id, record.parts), &part)?;
        record.parts += 1;
        part = String::from("[");
    }
    put(format!("m:{}", record.id), &to_json(&record)?)?;
    Ok(Some(record.id))
}

fn part_key(id: &str, n: usize) -> String {
    format!("p:{id}:{n:05}")
}

/// Every way back in the store, the newest first. One that cannot be read (damaged, or written by another build) is skipped.
fn records(store: &Store, conn: &Connection) -> MiniResult<Vec<UndoRecord>> {
    let mut st = conn
        .prepare_cached("SELECT key, value FROM kv WHERE namespace = ?1 AND key >= 'm:' AND key < 'm;' ORDER BY key DESC")
        .map_err(db_err)?;
    let rows: Vec<(String, String)> = st
        .query_map([UNDO_NS], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(db_err)?
        .collect::<Result<_, _>>()
        .map_err(db_err)?;
    let mut out = Vec::with_capacity(rows.len());
    for (key, stored) in rows {
        let read = store.unless_damaged(store.kv_value(UNDO_NS, &key, &stored))?;
        out.extend(read.and_then(|r| serde_json::from_value(r).ok()));
    }
    Ok(out)
}

fn drop_record(tx: &Transaction<'_>, r: &UndoRecord) -> MiniResult<()> {
    let mut st = tx.prepare_cached("DELETE FROM kv WHERE namespace = ?1 AND key = ?2").map_err(db_err)?;
    st.execute([UNDO_NS, &format!("m:{}", r.id)]).map_err(db_err)?;
    for n in 0..r.parts {
        st.execute([UNDO_NS, &part_key(&r.id, n)]).map_err(db_err)?;
    }
    Ok(())
}

impl Store {
    /// The restores that can still be undone, the last one first.
    pub fn restore_undo_records(&self, now: i64) -> MiniResult<Vec<UndoRecord>> {
        let mut all = records(self, &self.reader())?;
        all.retain(|r| r.until > now);
        Ok(all)
    }

    fn restore_undo_entries(&self, conn: &Connection, r: &UndoRecord) -> MiniResult<Vec<Value>> {
        let mut st = conn.prepare_cached(READ_ROW).map_err(db_err)?;
        let mut out = Vec::new();
        for n in 0..r.parts {
            let key = part_key(&r.id, n);
            let (stored, _) = read_row(&mut st, UNDO_NS, &key)?
                .ok_or_else(|| MiniError::internal("a part of the way back is missing"))?;
            match self.kv_value(UNDO_NS, &key, &stored)? {
                Value::Array(part) => out.extend(part),
                _ => return Err(MiniError::internal("a part of the way back is damaged")),
            }
        }
        Ok(out)
    }

    /// What a restore changed outside this database, and which settings it wrote.
    pub fn restore_undo_outside(&self, r: &UndoRecord) -> MiniResult<UndoOutside> {
        let mut out = UndoOutside::default();
        for e in self.restore_undo_entries(&self.reader(), r)? {
            let text = |n: usize| e[n].as_str().map(String::from);
            match (e[0].as_str(), text(1)) {
                (Some("v"), Some(id)) => out.vault.extend(e[2].as_i64().map(|at| (id, at))),
                (Some("f"), Some(path)) => out.files.extend(text(2).map(|sha256| RestoredFile { path, sha256 })),
                (Some("d"), Some(ws)) => out.folders.extend(text(2).map(|folder| (ws, folder))),
                (Some("s"), Some(key)) => out.settings.push((text(2), key)),
                _ => {}
            }
        }
        Ok(out)
    }

    /// Take a restore back, in one transaction. Rows of a namespace `leave` names are left alone and counted as changed
    /// (an app whose data has moved to another shape since); a workspace `in_use` names stays.
    pub fn restore_undo(&self, r: &UndoRecord, leave: &dyn Fn(&str) -> bool, in_use: &dyn Fn(&str) -> bool) -> MiniResult<UndoDone> {
        let epoch = self.protection.write_epoch();
        let mut done = UndoDone::default();
        let (mut workspaces, mut settings) = (0, false);
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        // The list is read under the writer, so two undos at once cannot both use it.
        if !tx.prepare_cached(READ_ROW).map_err(db_err)?.exists([UNDO_NS, &format!("m:{}", r.id)]).map_err(db_err)? {
            return Err(MiniError::new(ErrorCode::Conflict, "This restore was already undone.").with_detail(json!({ "reason": "nothing_to_undo" })));
        }
        let entries = self.restore_undo_entries(&tx, r)?;
        {
            let mut read = tx.prepare_cached(READ_ROW).map_err(db_err)?;
            let mut write = tx.prepare_cached(WRITE_ROW).map_err(db_err)?;
            let mut delete = tx.prepare_cached("DELETE FROM kv WHERE namespace = ?1 AND key = ?2").map_err(db_err)?;
            // From the end: a row written twice goes back through both steps, and a workspace goes after what was in it.
            for e in entries.iter().rev() {
                let (Some(kind), Some(id)) = (e[0].as_str(), e[1].as_str()) else { continue };
                match kind {
                    "k" | "r" => {
                        let (Some(key), Some(wrote)) = (e[2].as_str(), e[3].as_str()) else { continue };
                        // A row that is gone was deleted by the person since: nothing to take away, and nothing to bring back.
                        let Some((stored, _)) = read_row(&mut read, id, key)? else { continue };
                        let now = self.unless_damaged(self.kv_value(id, key, &stored))?.map(|v| digest(&v)).transpose()?;
                        if leave(id) || now.as_deref() != Some(wrote) {
                            done.changed += 1;
                        } else if kind == "k" {
                            delete.execute([id, key]).map_err(db_err)?;
                            done.removed += 1;
                        } else {
                            let sealed = self.kv_seal(id, key, &to_json(&e[4])?)?;
                            write.execute(params![id, key, sealed, e[5].as_i64().unwrap_or(0)]).map_err(db_err)?;
                            done.put_back += 1;
                        }
                    }
                    "a" => done.removed += tx.prepare_cached("DELETE FROM activity WHERE id = ?1").map_err(db_err)?.execute([id]).map_err(db_err)?,
                    "q" => done.removed += tx.prepare_cached("DELETE FROM requests WHERE id = ?1").map_err(db_err)?.execute([id]).map_err(db_err)?,
                    "h" => done.removed += tx.prepare_cached("DELETE FROM history WHERE id = ?1").map_err(db_err)?.execute([id]).map_err(db_err)?,
                    "s" => {
                        let (app, Some(wrote)) = (e[2].as_str(), e[3].as_str()) else { continue };
                        let Some(now) = read_setting(&tx, self, app, id)? else { continue };
                        if digest(&now)? != wrote {
                            done.changed += 1;
                            continue;
                        }
                        let earlier = Some(&e[4]).filter(|v| !v.is_null());
                        write_setting(&tx, self, app, id, earlier, r.at)?;
                        settings = true;
                        if earlier.is_some() { done.put_back += 1 } else { done.removed += 1 }
                    }
                    "w" => match undo_workspace(&tx, id, e[2].as_str().unwrap_or_default(), in_use)? {
                        Some(true) => {
                            workspaces += 1;
                            done.removed += 1;
                        }
                        Some(false) => done.workspaces_kept += 1,
                        None => {}
                    },
                    _ => {}
                }
            }
        }
        drop_record(&tx, r)?;
        self.kv_commit(tx, Some(epoch))?;
        drop(conn);
        self.restore_wrote(true, workspaces > 0, true);
        if settings {
            self.settings_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok(done)
    }

    /// Drop the ways back that are past their time. Run by the retention sweep. Returns how many went.
    pub fn restore_undo_sweep(&self, now: i64) -> MiniResult<usize> {
        // Nothing can be read while locked; the next sweep catches up.
        if self.protection.lock_reason().is_some() {
            return Ok(0);
        }
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        let old: Vec<UndoRecord> = records(self, &tx)?.into_iter().filter(|r| r.until <= now).collect();
        for r in &old {
            drop_record(&tx, r)?;
        }
        tx.commit().map_err(db_err)?;
        drop(conn);
        if !old.is_empty() {
            self.kv_cache.invalidate_namespace_prefix(UNDO_NS);
        }
        Ok(old.len())
    }
}

/// Remove a workspace a restore added, unless it was used since: renamed, given a folder, holding data, or in use. The last
/// personal workspace always stays (the host needs one). `None` when it is gone already.
fn undo_workspace(tx: &Transaction<'_>, id: &str, name: &str, in_use: &dyn Fn(&str) -> bool) -> MiniResult<Option<bool>> {
    let here: Option<(String, Option<String>)> = tx
        .query_row("SELECT name, folder FROM local_workspaces WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(db_err)?;
    let Some((name_now, folder)) = here else { return Ok(None) };
    let total: i64 = tx.query_row("SELECT COUNT(*) FROM local_workspaces", [], |r| r.get(0)).map_err(db_err)?;
    let suffix = format!(":{id}");
    let holds_data = tx
        .prepare_cached("SELECT 1 FROM kv WHERE namespace >= 'app:' AND namespace < 'app;' AND substr(namespace, -length(?1)) = ?1 LIMIT 1")
        .map_err(db_err)?
        .exists([&suffix])
        .map_err(db_err)?;
    if name_now != name || folder.is_some() || total <= 1 || holds_data || in_use(id) {
        return Ok(Some(false));
    }
    tx.execute("DELETE FROM local_workspaces WHERE id = ?1", [id]).map_err(db_err)?;
    tx.execute("DELETE FROM layouts WHERE workspace = ?1", [id]).map_err(db_err)?;
    Ok(Some(true))
}
