//! Everything the store does for sealed data: column helpers, the host-owned browsing history, retention
//! deletes and the row sources the migration walks (docs/design/data-protection.md DP3, DP4, DP7).

use super::*;
use mini_seal::aad::Aad;
use mini_seal::migrate::{Page, Row as MRow, RowSource, Update};
use mini_seal::SealError;
use std::borrow::Cow;
use std::sync::Arc;

/// What an activity row says in place of its text when it was recorded while Mini was locked; read by people in Activity.
pub const LOCKED_SUMMARY: &str = "Recorded while Mini was locked";

/// Rows per statement in a retention delete; see [`Store::delete_batched`].
pub(crate) const DELETE_BATCH: usize = 1000;

impl Store {
    pub(crate) fn kv_write_epoch(&self, namespace: &str) -> Option<u64> {
        protect::kv_sealed(namespace).then(|| self.protection.write_epoch())
    }

    pub(crate) fn kv_write_guard(&self, epoch: Option<u64>) -> MiniResult<Option<protect::WriteGuard<'_>>> {
        epoch.map(|epoch| self.protection.write_guard(epoch)).transpose()
    }

    pub(crate) fn kv_commit(&self, tx: rusqlite::Transaction<'_>, epoch: Option<u64>) -> MiniResult<()> {
        let _guard = self.kv_write_guard(epoch)?;
        tx.commit().map_err(db_err)
    }

    pub(crate) fn kv_seal(&self, namespace: &str, key: &str, json: &str) -> MiniResult<String> {
        if !protect::kv_sealed(namespace) {
            return Ok(json.to_string());
        }
        let keys = [namespace, key];
        let aad = mini_seal::AadRef::new("kv", "kv", "value", &keys);
        self.protection.seal_ref("kv", aad, json)
    }

    /// Unseal and parse a stored kv value; the plaintext JSON is wiped once parsed.
    pub(crate) fn kv_value(&self, namespace: &str, key: &str, stored: &str) -> MiniResult<Value> {
        let keys = [namespace, key];
        let aad = mini_seal::AadRef::new("kv", "kv", "value", &keys);
        self.protection.open_with_ref("kv", aad, stored, from_json)
    }

    /// Unseal and parse a stored kv value using a pre-fetched [`protect::BatchOpener`].
    #[inline]
    pub(crate) fn kv_value_with(
        &self,
        opener: &protect::BatchOpener,
        namespace: &str,
        key: &str,
        stored: &str,
    ) -> MiniResult<Value> {
        let keys = [namespace, key];
        let aad = mini_seal::AadRef::new("kv", "kv", "value", &keys);
        opener.open_with_ref(aad, stored, from_json)
    }

    /// Compare a stored kv value against `expected`, short-circuiting without parsing JSON when a
    /// pre-serialized `expected_json` matches the unsealed plaintext byte-for-byte.
    pub(crate) fn kv_matches_expected(
        &self,
        opener: &protect::BatchOpener,
        namespace: &str,
        key: &str,
        stored: Option<&str>,
        expected: Option<&Value>,
        expected_json: Option<&str>,
    ) -> MiniResult<bool> {
        match (stored, expected) {
            (None, None) => Ok(true),
            (None, Some(_)) => Ok(false),
            (Some(_), None) => Ok(false),
            (Some(s), Some(exp)) => {
                let keys = [namespace, key];
                let aad = mini_seal::AadRef::new("kv", "kv", "value", &keys);
                opener.open_with_ref(aad, s, |plain| {
                    if expected_json.is_some_and(|ej| ej == plain) {
                        return Ok(true);
                    }
                    let val: Value = from_json(plain)?;
                    Ok(&val == exp)
                })
            }
        }
    }

    /// A `kv` value from a saved copy (an app data-migration journal), made ready to be put back under the keys held
    /// now, before anything is deleted. A plain namespace keeps its stored text. A protected value is opened against
    /// its own namespace and key, so one sealed with a retired key, damaged, or copied under another name is refused,
    /// as is any sealed value while locked or off. Sealed with the active key: the exact stored ciphertext. Sealed with
    /// an older key that is still held, or legacy plaintext while ready: sealed again with the active key. Legacy
    /// plaintext while locked or off stays as stored (the commit guard decides). The plaintext only lives in
    /// `open_with`'s wiped buffer.
    pub(crate) fn kv_restore_value<'a>(
        &self,
        namespace: &str,
        key: &str,
        stored: &'a str,
    ) -> MiniResult<Cow<'a, str>> {
        if !protect::kv_sealed(namespace) {
            return Ok(Cow::Borrowed(stored));
        }
        let class = mini_seal::classify_text(stored);
        if matches!(class, mini_seal::Classification::Damaged) {
            return Err(MiniError::internal("a stored value is damaged"));
        }
        let keys = [namespace, key];
        let aad = mini_seal::AadRef::new("kv", "kv", "value", &keys);
        self.protection.open_with_ref("kv", aad, stored, |plain| {
            let keep = match class {
                mini_seal::Classification::Sealed { kid, .. } => {
                    self.protection.active_kid("kv") == Some(kid.0)
                }
                _ => !self.protection.is_ready(),
            };
            if keep {
                Ok(Cow::Borrowed(stored))
            } else {
                self.protection.seal_ref("kv", aad, plain).map(Cow::Owned)
            }
        })
    }

    /// Unseal and parse a stored request; the plaintext JSON is wiped once parsed.
    pub(crate) fn request_value(&self, id: &str, stored: &str) -> MiniResult<ApprovalRequest> {
        let keys = [id];
        let aad = mini_seal::AadRef::new("requests", "requests", "json", &keys);
        self.protection
            .open_with_ref("requests", aad, stored, from_json)
    }

    /// Batch variant of [`Self::request_value`] using a hoisted [`protect::BatchOpener`].
    #[inline]
    pub(crate) fn request_value_with(
        &self,
        opener: &protect::BatchOpener,
        id: &str,
        stored: &str,
    ) -> MiniResult<ApprovalRequest> {
        let keys = [id];
        let aad = mini_seal::AadRef::new("requests", "requests", "json", &keys);
        opener.open_with_ref(aad, stored, from_json)
    }

    /// `(summary, json)` as stored. While locked an audit row is still written, with its structure
    /// (actor, kind, action, result, task) and without the text or detail, which could be personal.
    pub(crate) fn activity_columns(&self, e: &ActivityEvent) -> MiniResult<(String, String)> {
        if self.protection.is_off() {
            return Ok((e.summary.clone(), to_json(e)?));
        }
        if self.protection.is_ready() {
            let keys = [e.id.as_str()];
            let s_aad = mini_seal::AadRef::new("activity", "activity", "summary", &keys);
            let j_aad = mini_seal::AadRef::new("activity", "activity", "json", &keys);
            let s = self.protection.seal_ref("activity", s_aad, &e.summary)?;
            let j = self.protection.seal_ref("activity", j_aad, &to_json(e)?)?;
            return Ok((s, j));
        }
        let mut red = e.clone();
        red.summary = LOCKED_SUMMARY.into();
        red.detail = Value::Null;
        red.context = None;
        Ok((LOCKED_SUMMARY.into(), to_json(&red)?))
    }

    // ------------------------------------------------------------ detection and counts

    /// Whether any value in a sealed column carries the `mini-seal:` prefix. With no keyring on disk this
    /// means the key was lost, and a new one must not be created over the data.
    pub fn has_sealed_values(&self) -> MiniResult<bool> {
        let conn = self.reader();
        for sql in [
            "SELECT 1 FROM kv WHERE value LIKE 'mini-seal:%' LIMIT 1",
            "SELECT 1 FROM activity WHERE json LIKE 'mini-seal:%' LIMIT 1",
            "SELECT 1 FROM requests WHERE json LIKE 'mini-seal:%' LIMIT 1",
            "SELECT 1 FROM history WHERE url LIKE 'mini-seal:%' LIMIT 1",
        ] {
            let hit: Option<i64> = conn
                .query_row(sql, [], |r| r.get(0))
                .optional()
                .map_err(db_err)?;
            if hit.is_some() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Number of values per column that are not sealed yet (kv counts only namespaces that are sealed).
    pub fn count_unsealed(&self) -> MiniResult<Vec<(SealColumn, i64)>> {
        let ready = self.protection.all_stores_ready();
        let ep = self.protection.write_epoch().wrapping_add(1);
        if ready
            && self.all_sealed_clean_epoch.load(std::sync::atomic::Ordering::Acquire) == ep
            && self.kv_cache_fresh()
            && self.all_sealed_clean_epoch.load(std::sync::atomic::Ordering::Acquire) == ep
        {
            return Ok(SealColumn::ALL.iter().map(|&c| (c, 0)).collect());
        }
        if ready {
            let _ = self.kv_cache_fresh();
        }
        let conn = self.reader();
        let plain_list = protect::PLAIN_NAMESPACES
            .iter()
            .map(|n| format!("'{n}'"))
            .collect::<Vec<_>>()
            .join(",");
        let mut out = Vec::with_capacity(SealColumn::ALL.len());
        let mut total = 0i64;
        for c in SealColumn::ALL {
            let sql = match c {
                SealColumn::KvValue => format!("SELECT COUNT(*) FROM kv WHERE value NOT LIKE 'mini-seal:%' AND namespace NOT IN ({plain_list})"),
                _ => format!("SELECT COUNT(*) FROM {} WHERE {} NOT LIKE 'mini-seal:%'", c.table(), c.column()),
            };
            let n: i64 = conn.query_row(&sql, [], |r| r.get(0)).map_err(db_err)?;
            total += n;
            out.push((c, n));
        }
        if total == 0 && ready && self.protection.all_stores_ready() && self.protection.write_epoch().wrapping_add(1) == ep {
            self.all_sealed_clean_epoch.store(ep, std::sync::atomic::Ordering::Release);
        } else {
            self.all_sealed_clean_epoch.store(0, std::sync::atomic::Ordering::Release);
        }
        Ok(out)
    }

    /// Row counts per column (the migration's progress denominator).
    pub fn count_rows(&self, c: SealColumn) -> MiniResult<i64> {
        self.reader()
            .query_row(&format!("SELECT COUNT(*) FROM {}", c.table()), [], |r| {
                r.get(0)
            })
            .map_err(db_err)
    }

    // ------------------------------------------------------------ maintenance

    /// Checkpoint and truncate the WAL so no old page images stay in the `-wal` file.
    pub fn checkpoint(&self) -> MiniResult<()> {
        let conn = self.conn();
        let _readers = self.readers.as_ref().map(|r| r.drain());
        let res = conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .map_err(db_err);
        if let Some(p) = &self.wal_shm {
            p.invalidate_and_remap();
        }
        res
    }

    pub fn vacuum(&self) -> MiniResult<()> {
        let conn = self.conn();
        let _readers = self.readers.as_ref().map(|r| r.drain());
        let res = conn.execute_batch("VACUUM").map_err(db_err);
        if let Some(p) = &self.wal_shm {
            p.invalidate_and_remap();
        }
        res
    }

    // ------------------------------------------------------------ retention deletes

    /// Delete kv rows of `app:<app_id>:*` whose key starts with `key_prefix` and were last written at `since` or later.
    pub fn kv_delete_since(&self, app_id: &str, key_prefix: &str, since: i64) -> MiniResult<usize> {
        let ns = format!("app:{app_id}:");
        let (Some(nu), Some(ku)) = (next_prefix(&ns), next_prefix(key_prefix)) else { return Ok(0) };
        let deleted = self.delete_batched(
            "kv",
            "namespace >= ?1 AND namespace < ?2 AND key >= ?3 AND key < ?4 AND updated_at >= ?5",
            params![ns, nu, key_prefix, ku, since],
        );
        // As below: a failed run may still have deleted rows.
        self.docs_clear_prefix(&ns);
        self.kv_cache.invalidate_namespace_prefix(&ns);
        deleted
    }

    /// Delete kv rows of `app:<app_id>:*` whose key starts with `key_prefix` and were last written before `cutoff`.
    pub fn kv_delete_older(&self, app_id: &str, key_prefix: &str, cutoff: i64) -> MiniResult<usize> {
        self.kv_delete_between(app_id, key_prefix, i64::MIN, cutoff)
    }

    /// The same, for rows last written at `from` or later and before `cutoff`: what was there before `from` stays.
    pub fn kv_delete_between(&self, app_id: &str, key_prefix: &str, from: i64, cutoff: i64) -> MiniResult<usize> {
        let ns = format!("app:{app_id}:");
        let ns_upper = next_prefix(&ns);
        let deleted = match (ns_upper, next_prefix(key_prefix)) {
            (Some(nu), Some(ku)) => self.delete_batched(
                "kv",
                "namespace >= ?1 AND namespace < ?2 AND key >= ?3 AND key < ?4 AND updated_at >= ?5 AND updated_at < ?6",
                params![ns, nu, key_prefix, ku, from, cutoff],
            ),
            (Some(nu), None) if key_prefix.is_empty() => {
                self.delete_batched("kv", "namespace >= ?1 AND namespace < ?2 AND updated_at >= ?3 AND updated_at < ?4", params![ns, nu, from, cutoff])
            }
            _ => self.delete_batched(
                "kv",
                "substr(namespace, 1, length(?1)) = ?1 AND substr(key, 1, length(?2)) = ?2 AND updated_at >= ?3 AND updated_at < ?4",
                params![ns, key_prefix, from, cutoff],
            ),
        };
        // Batches commit one by one, so a failed run may still have deleted rows: clear either way.
        self.docs_clear_prefix(&ns);
        self.kv_cache.invalidate_namespace_prefix(&ns);
        deleted
    }

    /// `DELETE FROM table WHERE where_sql` as a run of statements of at most [`DELETE_BATCH`] rows each, releasing
    /// the writer between them so other writers (and `data_version` polls) are not held behind a large retention
    /// delete. Returns the total deleted. Not one transaction: a row committed mid-run that matches is deleted too.
    pub(crate) fn delete_batched(
        &self,
        table: &str,
        where_sql: &str,
        args: &[&dyn rusqlite::ToSql],
    ) -> MiniResult<usize> {
        let sql = format!("DELETE FROM {table} WHERE rowid IN (SELECT rowid FROM {table} WHERE {where_sql} LIMIT {DELETE_BATCH})");
        let mut total = 0;
        loop {
            let n = {
                let conn = self.conn();
                let mut st = conn.prepare_cached(&sql).map_err(db_err)?;
                let n = st.execute(args).map_err(db_err)?;
                if table == "kv" && n > 0 {
                    self.kv_cache.clear_all();
                }
                n
            };
            total += n;
            if n < DELETE_BATCH {
                return Ok(total);
            }
            // The writer mutex is not fair: without a yield this thread re-takes it before a waiter wakes.
            std::thread::yield_now();
        }
    }

    /// Every sealed kv row of the app namespaces, unsealed: `(namespace, key, value, updated_at)`. For export.
    pub fn kv_dump(&self) -> MiniResult<Vec<(String, String, Value, i64)>> {
        let mut out = Vec::new();
        self.kv_dump_each(|ns, k, v, at| {
            out.push((ns.to_string(), k.to_string(), v, at));
            Ok(())
        })?;
        Ok(out)
    }

    /// The same, one row at a time, so that what is made of a row can take the place of the row itself: a backup reads everything
    /// once, and holding all of it as values beside the file would need several times its size.
    ///
    /// Returns how many rows could not be read. A failing disk can damage one, and then everything else must still get into a backup.
    /// A store that is locked reads nothing, and that is an error.
    pub fn kv_dump_each(&self, mut row: impl FnMut(&str, &str, Value, i64) -> MiniResult<()>) -> MiniResult<usize> {
        let raw: Vec<(String, String, String, i64)> = {
            let conn = self.reader();
            let mut st = conn
                .prepare("SELECT namespace, key, value, updated_at FROM kv ORDER BY namespace, key")
                .map_err(db_err)?;
            let rows = st
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut unreadable = 0;
        for (ns, k, v, at) in raw.into_iter().filter(|(ns, ..)| protect::kv_sealed(ns)) {
            match self.kv_value(&ns, &k, &v) {
                Ok(v) => row(&ns, &k, v, at)?,
                Err(e) if !self.protection.is_ready() && !self.protection.is_off() => return Err(e),
                Err(_) => unreadable += 1,
            }
        }
        Ok(unreadable)
    }

    /// Namespaces of apps whose name starts with `app:<app_id>:` that hold `key`.
    pub fn kv_namespaces_with_key(&self, app_id: &str, key: &str) -> MiniResult<Vec<String>> {
        let ns = format!("app:{app_id}:");
        let conn = self.reader();
        if let Some(nu) = next_prefix(&ns) {
            let mut st = conn
                .prepare_cached("SELECT namespace FROM kv WHERE namespace >= ?1 AND namespace < ?2 AND key = ?3")
                .map_err(db_err)?;
            let rows = st
                .query_map(params![ns, nu, key], |r| r.get(0))
                .map_err(db_err)?;
            return rows.collect::<Result<_, _>>().map_err(db_err);
        }
        let mut st = conn
            .prepare_cached(
                "SELECT namespace FROM kv WHERE substr(namespace, 1, length(?1)) = ?1 AND key = ?2",
            )
            .map_err(db_err)?;
        let rows = st
            .query_map(params![ns, key], |r| r.get(0))
            .map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Number of kv rows of `app:<app_id>:*` with the key prefix last written before `cutoff`.
    pub fn kv_count_older(&self, app_id: &str, key_prefix: &str, cutoff: i64) -> MiniResult<i64> {
        let ns = format!("app:{app_id}:");
        let conn = self.reader();
        match (next_prefix(&ns), next_prefix(key_prefix)) {
            (Some(nu), Some(ku)) => conn.query_row(
                "SELECT COUNT(*) FROM kv WHERE namespace >= ?1 AND namespace < ?2 AND key >= ?3 AND key < ?4 AND updated_at < ?5",
                params![ns, nu, key_prefix, ku, cutoff],
                |r| r.get(0),
            ),
            (Some(nu), None) if key_prefix.is_empty() => conn.query_row(
                "SELECT COUNT(*) FROM kv WHERE namespace >= ?1 AND namespace < ?2 AND updated_at < ?3",
                params![ns, nu, cutoff],
                |r| r.get(0),
            ),
            _ => conn.query_row(
                "SELECT COUNT(*) FROM kv WHERE substr(namespace, 1, length(?1)) = ?1 AND substr(key, 1, length(?2)) = ?2 AND updated_at < ?3",
                params![ns, key_prefix, cutoff],
                |r| r.get(0),
            ),
        }
        .map_err(db_err)
    }

    /// The "Erase sealed data" choice of the Locked screen: remove every sealed value (and the rows around
    /// them), keep settings, apps, grants and rules. Then compact the file.
    pub fn erase_sealed_data(&self) -> MiniResult<()> {
        {
            let plain = protect::PLAIN_NAMESPACES
                .iter()
                .map(|n| format!("'{n}'"))
                .collect::<Vec<_>>()
                .join(",");
            let conn = self.conn();
            let erased = conn.execute_batch(&format!(
                "DELETE FROM kv WHERE namespace NOT IN ({plain}); DELETE FROM activity; DELETE FROM requests; DELETE FROM history;"
            ));
            drop(conn);
            // `execute_batch` runs its statements one by one: clear even when a later one failed.
            self.kv_cache.clear_all();
            self.all_sealed_clean_epoch
                .store(0, std::sync::atomic::Ordering::Release);
            self.docs_clear_prefix("");
            self.protection.history_index().invalidate();
            erased.map_err(db_err)?;
        }
        self.checkpoint()?;
        self.vacuum()
    }

    pub fn activity_delete_before(&self, cutoff: i64) -> MiniResult<usize> {
        self.delete_batched("activity", "at < ?1", &[&cutoff])
    }

    /// Decided or expired requests older than `cutoff`. Pending ones are never deleted here.
    pub fn requests_delete_decided_before(&self, cutoff: i64) -> MiniResult<usize> {
        self.delete_batched(
            "requests",
            "status != 'pending' AND created_at < ?1",
            &[&cutoff],
        )
    }

    // ------------------------------------------------------------ history

    /// The column that says which workspace a visit was in. It is not a migration: one would lock this profile to every older
    /// Mini, which reads and writes the table by column name and so passes over a column it does not know. It is added the first
    /// time a visit says its workspace, so a profile where none ever does stays as it was.
    pub(crate) fn history_place_column(&self) -> MiniResult<()> {
        if self.history_places.load(Ordering::SeqCst) {
            return Ok(());
        }
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        // Another process with this profile open may have been first.
        if !has_history_places(&tx)? {
            tx.execute_batch(
                "ALTER TABLE history ADD COLUMN workspace TEXT;
                 CREATE INDEX IF NOT EXISTS history_workspace ON history (workspace, visited_at) WHERE workspace IS NOT NULL;",
            )
            .map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        self.history_places.store(true, Ordering::SeqCst);
        Ok(())
    }

    /// What to select for a visit's workspace.
    pub(crate) fn history_place_sql(&self) -> &'static str {
        if self.history_places.load(Ordering::SeqCst) {
            "workspace"
        } else {
            "NULL"
        }
    }

    pub fn history_insert(&self, e: &HistoryEntry) -> MiniResult<()> {
        if e.workspace.is_some() {
            self.history_place_column()?;
        }
        let epoch = self.protection.write_epoch();
        let url = self
            .protection
            .seal("history", &hist_aad(&e.id, "url"), &e.url)?;
        let title = self
            .protection
            .seal("history", &hist_aad(&e.id, "title"), &e.title)?;
        let conn = self.conn();
        let _guard = self.protection.write_guard(epoch)?;
        insert_history(&conn, "INSERT", e, &url, &title)?;
        self.refresh_shm_after_write(&conn);
        self.protection.history_index().inserted(e);
        Ok(())
    }

    pub fn history_update_title(&self, id: &str, title: &str) -> MiniResult<bool> {
        let epoch = self.protection.write_epoch();
        let t = self
            .protection
            .seal("history", &hist_aad(id, "title"), title)?;
        let conn = self.conn();
        let _guard = self.protection.write_guard(epoch)?;
        let mut st = conn
            .prepare_cached("UPDATE history SET title = ?2 WHERE id = ?1")
            .map_err(db_err)?;
        let changed = st.execute(params![id, t]).map_err(db_err)? > 0;
        if changed {
            self.refresh_shm_after_write(&conn);
            self.protection.history_index().titled(id, title);
        }
        Ok(changed)
    }

    pub fn history_query(&self, q: &HistoryQuery) -> MiniResult<Vec<HistoryEntry>> {
        self.history_query_page(q, None)
    }

    /// Continue the descending `(visited_at, id)` order after the last row of a previous page. Served from the
    /// in-memory decrypted index once a search has built it (see `history_index`), else by the scan below.
    pub fn history_query_page(
        &self,
        q: &HistoryQuery,
        before_row: Option<(i64, &str)>,
    ) -> MiniResult<Vec<HistoryEntry>> {
        if let Some(out) = self.history_from_index(q, before_row)? {
            return Ok(out);
        }
        self.history_query_page_scan(q, before_row)
    }

    /// The scan: page through rows newest first and unseal each one until the limit is met.
    pub(crate) fn history_query_page_scan(
        &self,
        q: &HistoryQuery,
        before_row: Option<(i64, &str)>,
    ) -> MiniResult<Vec<HistoryEntry>> {
        let mut sql = format!(
            "SELECT id, visited_at, actor_kind, run_id, app_id, url, title, profile, {} FROM history WHERE 1 = 1",
            self.history_place_sql()
        );
        let mut p: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
        for (v, col) in [(&q.actor_kind, "actor_kind"), (&q.run, "run_id")] {
            if let Some(v) = v {
                p.push(Box::new(v.clone()));
                sql.push_str(&format!(" AND {col} = ?{}", p.len()));
            }
        }
        match q.profile.as_deref() {
            None => {}
            Some("personal") => sql.push_str(" AND profile IS NULL"),
            Some(v) => {
                p.push(Box::new(v.to_string()));
                sql.push_str(&format!(" AND profile = ?{}", p.len()));
            }
        }
        if let Some(s) = q.since {
            p.push(Box::new(s));
            sql.push_str(&format!(" AND visited_at >= ?{}", p.len()));
        }
        if let Some(b) = q.before {
            p.push(Box::new(b));
            sql.push_str(&format!(" AND visited_at < ?{}", p.len()));
        }
        let limit = if q.limit == 0 { 50 } else { q.limit.min(1000) };
        let tokens: Vec<String> =
            q.q.as_deref()
                .unwrap_or("")
                .to_lowercase()
                .split_whitespace()
                .map(String::from)
                .collect();
        let sql_filtered = !tokens.is_empty()
            && self.protection.is_off()
            && tokens.iter().all(|t| t.is_ascii());
        if sql_filtered {
            for t in &tokens {
                p.push(Box::new(t.clone()));
                let idx = p.len();
                sql.push_str(&format!(
                    " AND (instr(lower(url), ?{idx}) > 0 OR instr(lower(title), ?{idx}) > 0)"
                ));
            }
        }
        let page = if tokens.is_empty() || sql_filtered {
            limit
        } else {
            500
        };
        let mut out = Vec::new();
        let opener = self.protection.batch_opener("history");
        // Keyset paging on `(visited_at DESC, id DESC)` (index `history_at_id`): each page seeks past the last row
        // instead of re-reading every earlier row with OFFSET.
        let mut cursor = before_row.map(|(at, id)| (at, id.to_owned()));
        let mut scanned = 0usize;
        loop {
            let mut damaged = false;
            let mut pp: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
            let l = page as i64;
            let full = if let Some((c_at, c_id)) = &cursor {
                pp.push(c_at);
                pp.push(c_id);
                pp.push(&l);
                let n = p.len();
                format!("{sql} AND (visited_at, id) < (?{}, ?{}) ORDER BY visited_at DESC, id DESC LIMIT ?{}", n + 1, n + 2, n + 3)
            } else {
                pp.push(&l);
                format!(
                    "{sql} ORDER BY visited_at DESC, id DESC LIMIT ?{}",
                    p.len() + 1
                )
            };
            #[allow(clippy::type_complexity)]
            let raw: Vec<(
                String,
                i64,
                String,
                Option<String>,
                Option<String>,
                String,
                String,
                Option<String>,
                Option<String>,
            )> = {
                let conn = self.reader();
                let mut st = conn.prepare_cached(&full).map_err(db_err)?;
                let rows = st
                    .query_map(pp.as_slice(), |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get(3)?,
                            r.get(4)?,
                            r.get(5)?,
                            r.get(6)?,
                            r.get(7)?,
                            r.get(8)?,
                        ))
                    })
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            let n = raw.len();
            if let Some((id, at, ..)) = raw.last() {
                cursor = Some((*at, id.clone()));
            }
            for (id, at, kind, run, app, url, title, profile, workspace) in raw {
                let read = opener.open(&hist_aad(&id, "url"), &url).and_then(|url| Ok((url, opener.open(&hist_aad(&id, "title"), &title)?)));
                let Some((url, title)) = self.unless_damaged(read)? else {
                    damaged = true;
                    continue;
                };
                // A token has no whitespace, so matching title and url separately equals matching "{title} {url}".
                if !sql_filtered
                    && !tokens
                        .iter()
                        .all(|t| contains_folded(&title, t) || contains_folded(&url, t))
                {
                    continue;
                }
                out.push(HistoryEntry {
                    id,
                    url,
                    title,
                    visited_at: at,
                    actor: HistoryActor {
                        kind,
                        run,
                        app,
                        profile,
                    },
                    workspace,
                });
                if out.len() >= limit {
                    return Ok(out);
                }
            }
            scanned += n;
            // A page is short only when nothing comes after it: a damaged row in it is made up for from the next one.
            if (tokens.is_empty() || sql_filtered) && !damaged || n < page || scanned > 100_000 {
                return Ok(out);
            }
        }
    }

    pub fn history_count(&self) -> MiniResult<i64> {
        self.reader()
            .query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0))
            .map_err(db_err)
    }

    /// `where_sql` is one of the fixed clauses below; values are bound.
    fn history_delete_where(
        &self,
        clause: &str,
        arg: Option<Box<dyn rusqlite::ToSql>>,
    ) -> MiniResult<usize> {
        let deleted = match arg {
            Some(a) => self.delete_batched("history", clause, &[a.as_ref()]),
            None => self.delete_batched("history", clause, &[]),
        };
        // Batched deletes commit piecemeal: drop the index afterwards, whatever the outcome.
        self.protection.history_index().invalidate();
        deleted
    }
    pub fn history_delete_all(&self) -> MiniResult<usize> {
        self.history_delete_where("1 = 1", None)
    }
    pub fn history_delete_before(&self, cutoff: i64) -> MiniResult<usize> {
        self.history_delete_where("visited_at < ?1", Some(Box::new(cutoff)))
    }
    pub fn history_delete_since(&self, since: i64) -> MiniResult<usize> {
        self.history_delete_where("visited_at >= ?1", Some(Box::new(since)))
    }
    pub fn history_delete_run(&self, run: &str) -> MiniResult<usize> {
        self.history_delete_where("run_id = ?1", Some(Box::new(run.to_string())))
    }
    /// Every visit made in one Browser profile (`project-<key>`).
    pub fn history_delete_profile(&self, profile: &str) -> MiniResult<usize> {
        self.history_delete_where("profile = ?1", Some(Box::new(profile.to_string())))
    }

    /// Every visit that says it was made in `workspace`, from `since` on when it is given.
    pub fn history_delete_workspace(&self, workspace: &str, since: Option<i64>) -> MiniResult<usize> {
        if !self.history_places.load(Ordering::SeqCst) {
            return Ok(0);
        }
        let deleted = self.delete_batched(
            "history",
            "workspace = ?1 AND visited_at >= ?2",
            &[&workspace, &since.unwrap_or(i64::MIN)],
        );
        self.protection.history_index().invalidate();
        deleted
    }

    /// Visits that do not say their workspace, by exactly what the Browser's own list of one workspace has for them: the time,
    /// who, the profile and the address. A visit that differs in any of these may be another workspace's, and stays.
    pub fn history_delete_unplaced(&self, visits: &[UnplacedVisit]) -> MiniResult<usize> {
        let place = self.history_place_sql();
        let sql = format!("SELECT id, url FROM history WHERE visited_at = ?1 AND actor_kind = ?2 AND profile IS ?3 AND {place} IS NULL");
        let mut gone = Vec::new();
        // All are found before the first one goes: with the key missing nothing is deleted.
        for v in visits {
            let rows: Vec<(String, String)> = {
                let conn = self.reader();
                let mut st = conn.prepare_cached(&sql).map_err(db_err)?;
                let rows = st
                    .query_map(params![v.visited_at, v.kind, v.profile], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            for (id, url) in rows {
                if self.protection.open("history", &hist_aad(&id, "url"), &url)? == v.url {
                    gone.push(id);
                }
            }
        }
        let mut n = 0;
        for id in &gone {
            n += self.history_delete_id(id)?;
        }
        Ok(n)
    }

    /// How many visits do not say their workspace, from `since` on when it is given.
    pub fn history_count_unplaced(&self, since: Option<i64>) -> MiniResult<i64> {
        let sql = format!("SELECT COUNT(*) FROM history WHERE visited_at >= ?1 AND {} IS NULL", self.history_place_sql());
        self.reader()
            .query_row(&sql, [since.unwrap_or(i64::MIN)], |r| r.get(0))
            .map_err(db_err)
    }

    pub fn history_delete_agent(&self) -> MiniResult<usize> {
        self.history_delete_where("actor_kind = 'agent'", None)
    }
    pub fn history_delete_id(&self, id: &str) -> MiniResult<usize> {
        let n = {
            let conn = self.conn();
            let mut st = conn
                .prepare_cached("DELETE FROM history WHERE id = ?1")
                .map_err(db_err)?;
            st.execute([id]).map_err(db_err)?
        };
        if n > 0 {
            self.protection.history_index().removed_id(id);
        }
        Ok(n)
    }
}

pub(crate) fn has_history_places(conn: &Connection) -> MiniResult<bool> {
    conn.query_row("SELECT 1 FROM pragma_table_info('history') WHERE name = 'workspace'", [], |_| Ok(()))
        .optional()
        .map(|r| r.is_some())
        .map_err(db_err)
}

/// Write one visit with its sealed address and title. `verb` is `INSERT` or `INSERT OR IGNORE`. The workspace is named only when
/// the visit says it: until one does, the table has no such column. Returns whether a row was added.
pub(crate) fn insert_history(conn: &Connection, verb: &str, e: &HistoryEntry, url: &str, title: &str) -> MiniResult<bool> {
    let (col, val) = if e.workspace.is_some() { (", workspace", ", ?9") } else { ("", "") };
    let sql = format!("{verb} INTO history (id, visited_at, actor_kind, run_id, app_id, url, title, profile{col}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8{val})");
    let mut st = conn.prepare_cached(&sql).map_err(db_err)?;
    let a = &e.actor;
    let mut p: Vec<&dyn rusqlite::ToSql> = vec![&e.id, &e.visited_at, &a.kind, &a.run, &a.app, &url, &title, &a.profile];
    if e.workspace.is_some() {
        p.push(&e.workspace);
    }
    Ok(st.execute(p.as_slice()).map_err(db_err)? > 0)
}

pub(crate) fn hist_aad(id: &str, column: &str) -> Aad {
    Aad::new("history", "history", column).key(id)
}

/// Who made a visit: `person`, or `agent` with the run id (D7). A private tab is never recorded, so there is
/// no `private` value in storage.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryActor {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    /// The Browser profile of the visit: `project-<key>`, or none for the personal profile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub url: String,
    pub title: String,
    pub visited_at: i64,
    pub actor: HistoryActor,
    /// The id of the workspace the visit was made in, when the Browser said it (Labs: History by workspace). Plain, like the actor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<String>,
}

/// A visit as the Browser's own list has it, to find the host's row for it ([`Store::history_delete_unplaced`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnplacedVisit {
    pub url: String,
    pub visited_at: i64,
    /// `person` or `agent`.
    pub kind: &'static str,
    pub profile: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct HistoryQuery {
    pub q: Option<String>,
    pub actor_kind: Option<String>,
    pub run: Option<String>,
    /// `personal` (no profile) or `project-<key>`.
    pub profile: Option<String>,
    pub since: Option<i64>,
    pub before: Option<i64>,
    pub limit: usize,
}

// ---------------------------------------------------------------- migration sources

/// A sealed column the migration walks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SealColumn {
    KvValue,
    ActivitySummary,
    ActivityJson,
    RequestJson,
    HistoryUrl,
    HistoryTitle,
}

impl SealColumn {
    pub const ALL: [SealColumn; 6] = [
        SealColumn::KvValue,
        SealColumn::ActivitySummary,
        SealColumn::ActivityJson,
        SealColumn::RequestJson,
        SealColumn::HistoryUrl,
        SealColumn::HistoryTitle,
    ];
    pub fn table(self) -> &'static str {
        match self {
            Self::KvValue => "kv",
            Self::ActivitySummary | Self::ActivityJson => "activity",
            Self::RequestJson => "requests",
            Self::HistoryUrl | Self::HistoryTitle => "history",
        }
    }
    pub fn column(self) -> &'static str {
        match self {
            Self::KvValue => "value",
            Self::ActivitySummary => "summary",
            Self::ActivityJson | Self::RequestJson => "json",
            Self::HistoryUrl => "url",
            Self::HistoryTitle => "title",
        }
    }
    /// The key domain (data key) of the column.
    pub fn store(self) -> &'static str {
        match self {
            Self::KvValue => "kv",
            Self::ActivitySummary | Self::ActivityJson => "activity",
            Self::RequestJson => "requests",
            Self::HistoryUrl | Self::HistoryTitle => "history",
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::KvValue => "kv",
            Self::ActivitySummary => "activity.summary",
            Self::ActivityJson => "activity.json",
            Self::RequestJson => "requests.json",
            Self::HistoryUrl => "history.url",
            Self::HistoryTitle => "history.title",
        }
    }
    fn aad(self, id: &str) -> Aad {
        match self {
            Self::KvValue => {
                let (ns, k) = id.split_once('\0').unwrap_or((id, ""));
                kv_aad(ns, k)
            }
            Self::ActivitySummary => activity_aad(id, "summary"),
            Self::ActivityJson => activity_aad(id, "json"),
            Self::RequestJson => req_aad(id),
            Self::HistoryUrl => hist_aad(id, "url"),
            Self::HistoryTitle => hist_aad(id, "title"),
        }
    }
}

/// A `RowSource` over one sealed column. Needs the store to be ready (use `Store::sealer_for`).
pub struct SealSource<'a> {
    store: &'a Store,
    col: SealColumn,
}

impl Store {
    pub fn seal_source(&self, col: SealColumn) -> SealSource<'_> {
        SealSource { store: self, col }
    }

    /// The sealer for a column's key domain; refuses while locked.
    pub fn sealer_for(&self, col: SealColumn) -> MiniResult<Arc<mini_seal::XChaChaSealer>> {
        self.protection
            .sealer(col.store())?
            .ok_or_else(|| protect::locked_error("off"))
    }
}

fn src_err(e: rusqlite::Error) -> SealError {
    SealError::Source(e.to_string())
}

impl RowSource for SealSource<'_> {
    fn page(&mut self, after: Option<&str>, limit: usize) -> mini_seal::Result<Page> {
        let c = self.col;
        let conn = self.store.conn();
        let limit_i = limit as i64;
        let mut rows: Vec<(String, String)> = Vec::new();
        if c == SealColumn::KvValue {
            let (ns, k) = after
                .map(|a| a.split_once('\0').unwrap_or((a, "")))
                .unwrap_or(("", ""));
            let sql = if after.is_some() {
                "SELECT namespace, key, value FROM kv WHERE (namespace, key) > (?1, ?2) ORDER BY namespace, key LIMIT ?3"
            } else {
                "SELECT namespace, key, value FROM kv WHERE ?1 = ?1 AND ?2 = ?2 ORDER BY namespace, key LIMIT ?3"
            };
            let mut st = conn.prepare(sql).map_err(src_err)?;
            let it = st
                .query_map(params![ns, k, limit_i], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .map_err(src_err)?;
            for r in it {
                let (n, k, v) = r.map_err(src_err)?;
                rows.push((format!("{n}\0{k}"), v));
            }
        } else {
            let sql = format!(
                "SELECT id, {} FROM {} WHERE id > ?1 ORDER BY id LIMIT ?2",
                c.column(),
                c.table()
            );
            let mut st = conn.prepare(&sql).map_err(src_err)?;
            let it = st
                .query_map(params![after.unwrap_or(""), limit_i], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(src_err)?;
            for r in it {
                rows.push(r.map_err(src_err)?);
            }
        }
        let next = if rows.len() == limit {
            rows.last().map(|r| r.0.clone())
        } else {
            None
        };
        let out = rows
            .into_iter()
            .filter(|(id, _)| {
                c != SealColumn::KvValue || protect::kv_sealed(id.split('\0').next().unwrap_or(""))
            })
            .map(|(id, value)| MRow {
                aad: c.aad(&id),
                id,
                value,
            })
            .collect();
        Ok(Page { rows: out, next })
    }

    fn apply(&mut self, updates: &[Update]) -> mini_seal::Result<Vec<bool>> {
        let c = self.col;
        let mut conn = self.store.conn();
        let tx = conn.transaction().map_err(src_err)?;
        let mut flags = Vec::with_capacity(updates.len());
        for u in updates {
            let n = if c == SealColumn::KvValue {
                let (ns, k) = u.id.split_once('\0').unwrap_or((&u.id, ""));
                // No docs hook: sealing (or re-sealing) keeps the plaintext, so a cached index stays exact.
                tx.execute(
                    "UPDATE kv SET value = ?3 WHERE namespace = ?1 AND key = ?2 AND value = ?4",
                    params![ns, k, u.value, u.expected],
                )
            } else {
                let sql = format!(
                    "UPDATE {} SET {col} = ?2 WHERE id = ?1 AND {col} = ?3",
                    c.table(),
                    col = c.column()
                );
                tx.execute(&sql, params![u.id, u.value, u.expected])
            }
            .map_err(src_err)?;
            flags.push(n == 1);
        }
        tx.commit().map_err(src_err)?;
        Ok(flags)
    }
}

/// `kv_restore_namespace_prefix` against the keys held now: stale, current, still-held old key, legacy plaintext,
/// atomicity, prefix scope and the commit guard.
#[cfg(test)]
mod kv_restore_tests {
    use crate::{protect, KvRow, Store};
    use mini_contract::MiniError;
    use mini_seal::{classify_text, Classification, KeyId, Unlocked};
    use serde_json::json;
    use std::{cell::RefCell, rc::Rc};

    const PRE: &str = "app:dev.test.notes:";
    const NS: &str = "app:dev.test.notes:ws";

    fn ready() -> (tempfile::TempDir, Store, Unlocked) {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("mini.db")).unwrap();
        let os = mini_seal::osstore::MemoryKeyStore::new();
        let keys = mini_seal::Keyring::create(
            &dir.path().join("keys"),
            &mini_seal::CreateOptions::new(&protect::STORES),
            &os,
        )
        .unwrap()
        .unlocked;
        s.protection().install(&keys).unwrap();
        (dir, s, keys)
    }

    fn kid(stored: &str) -> u32 {
        match classify_text(stored) {
            Classification::Sealed { kid, .. } => kid.0,
            _ => panic!("not a sealed value"),
        }
    }

    fn row(namespace: &str, key: &str, value: &str, updated_at: i64) -> KvRow {
        KvRow { namespace: namespace.into(), key: key.into(), value: value.into(), updated_at }
    }

    fn reason(e: MiniError) -> String {
        e.detail.unwrap()["reason"].as_str().unwrap().to_string()
    }

    /// Rotate `kv`, install, and return the kid that sealed before.
    fn rotate(s: &Store, keys: &mut Unlocked, sealed_before: &str) -> u32 {
        let old = kid(sealed_before);
        keys.rotate_data_key("kv").unwrap();
        s.protection().install(keys).unwrap();
        old
    }

    #[test]
    fn active_key_rows_and_plain_namespaces_come_back_byte_exact() {
        let (_dir, s, _keys) = ready();
        s.kv_set(NS, "a", &json!(1)).unwrap();
        s.kv_set(NS, "b", &json!({ "t": "x" })).unwrap();
        let before = s.kv_export_namespace_prefix(PRE).unwrap();
        s.kv_set(NS, "a", &json!(2)).unwrap();
        s.kv_set(NS, "c", &json!(3)).unwrap();
        s.kv_restore_namespace_prefix(PRE, &before).unwrap();
        assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);

        let plain = "core:app-settings";
        let raw = vec![row(plain, "odd", "mini-seal:not-an-envelope", 7), row(plain, "v", "\"keep\"", 8)];
        s.kv_restore_namespace_prefix(plain, &raw).unwrap();
        assert_eq!(s.kv_export_namespace_prefix(plain).unwrap(), raw);
    }

    #[test]
    fn old_key_and_legacy_rows_are_sealed_again_with_the_active_key() {
        let (_dir, s, mut keys) = ready();
        s.kv_set(NS, "old", &json!("o")).unwrap();
        let mut stale = s.kv_export_namespace_prefix(PRE).unwrap();
        stale[0].updated_at = 41;
        let old = rotate(&s, &mut keys, &stale[0].value);
        let active = s.protection().active_kid("kv").unwrap();
        assert_ne!(old, active);
        let rows = vec![row(NS, "legacy", "\"p\"", 42), stale[0].clone()];
        s.kv_restore_namespace_prefix(PRE, &rows).unwrap();

        let after = s.kv_export_namespace_prefix(PRE).unwrap();
        assert_eq!(after.iter().map(|r| (r.key.as_str(), r.updated_at)).collect::<Vec<_>>(), [("legacy", 42), ("old", 41)]);
        assert!(after.iter().all(|r| kid(&r.value) == active));
        keys.retire_data_key("kv", KeyId(old)).unwrap();
        s.protection().install(&keys).unwrap();
        assert_eq!(s.kv_get(NS, "legacy").unwrap(), Some(json!("p")));
        assert_eq!(s.kv_get(NS, "old").unwrap(), Some(json!("o")));
    }

    #[test]
    fn a_row_sealed_with_a_retired_key_fails_the_whole_restore() {
        let (_dir, s, mut keys) = ready();
        s.kv_set(NS, "stale", &json!("gone")).unwrap();
        let stale = s.kv_export_namespace_prefix(PRE).unwrap().remove(0);
        let old = rotate(&s, &mut keys, &stale.value);
        keys.retire_data_key("kv", KeyId(old)).unwrap();
        s.protection().install(&keys).unwrap();
        s.kv_set(NS, "a", &json!("current")).unwrap();
        s.kv_set(NS, "stale", &json!("live")).unwrap();
        let current = s.kv_export_namespace_prefix(PRE).unwrap();
        let before = current.clone();

        let rows = vec![current[0].clone(), stale];
        assert!(s.kv_restore_namespace_prefix(PRE, &rows).is_err());
        assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);
        assert_eq!(s.kv_get(NS, "stale").unwrap(), Some(json!("live")));
    }

    #[test]
    fn a_value_under_another_name_or_damaged_is_refused() {
        let (_dir, s, _keys) = ready();
        s.kv_set(NS, "a", &json!(1)).unwrap();
        let before = s.kv_export_namespace_prefix(PRE).unwrap();
        let moved = row(NS, "b", &before[0].value, 1);
        let other_ns = row("app:dev.test.notes:other", "a", &before[0].value, 1);
        let damaged = row(NS, "d", "mini-seal:not-an-envelope", 1);
        for bad in [moved, other_ns, damaged] {
            assert!(s.kv_restore_namespace_prefix(PRE, &[before[0].clone(), bad]).is_err());
            assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);
        }
    }

    #[test]
    fn only_the_prefix_is_replaced() {
        let (_dir, s, _keys) = ready();
        let neighbour = "app:dev.test.notes2:ws";
        s.kv_set(NS, "a", &json!(1)).unwrap();
        s.kv_set(neighbour, "a", &json!(2)).unwrap();
        let theirs = s.kv_export_namespace_prefix("app:dev.test.notes2:").unwrap();
        let outside = row(neighbour, "x", "\"y\"", 1);
        assert!(s.kv_restore_namespace_prefix(PRE, &[outside]).is_err());
        s.kv_restore_namespace_prefix(PRE, &[]).unwrap();
        assert!(s.kv_export_namespace_prefix(PRE).unwrap().is_empty());
        assert_eq!(s.kv_export_namespace_prefix("app:dev.test.notes2:").unwrap(), theirs);
    }

    #[test]
    fn locked_changes_nothing_even_with_no_rows() {
        let (_dir, s, keys) = ready();
        s.kv_set(NS, "a", &json!(1)).unwrap();
        let before = s.kv_export_namespace_prefix(PRE).unwrap();
        s.protection().lock();
        assert_eq!(reason(s.kv_restore_namespace_prefix(PRE, &[]).unwrap_err()), "sealed_locked");
        let legacy = row(NS, "legacy", "\"p\"", 1);
        assert_eq!(reason(s.kv_restore_namespace_prefix(PRE, &[legacy]).unwrap_err()), "sealed_locked");
        assert!(s.kv_restore_namespace_prefix(PRE, &before).is_err());
        s.protection().install(&keys).unwrap();
        assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);
    }

    #[test]
    fn a_key_change_or_lock_while_preparing_is_refused() {
        let (_dir, s, keys) = ready();
        s.kv_set(NS, "a", &json!(1)).unwrap();
        let before = s.kv_export_namespace_prefix(PRE).unwrap();
        let keys = Rc::new(RefCell::new(keys));
        let rows = vec![before[0].clone(), row(NS, "legacy", "\"p\"", 1)];

        let k = keys.clone();
        protect::AFTER_SEAL.with(|h| {
            *h.borrow_mut() = Some(Box::new(move |p: &protect::Protection| {
                let mut k = k.borrow_mut();
                k.rotate_data_key("kv").unwrap();
                p.install(&k).unwrap();
            }))
        });
        assert_eq!(reason(s.kv_restore_namespace_prefix(PRE, &rows).unwrap_err()), "protection_changed");
        assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);

        protect::AFTER_SEAL.with(|h| *h.borrow_mut() = Some(Box::new(|p: &protect::Protection| p.lock())));
        assert_eq!(reason(s.kv_restore_namespace_prefix(PRE, &rows).unwrap_err()), "sealed_locked");
        s.protection().install(&keys.borrow()).unwrap();
        assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);
        protect::AFTER_SEAL.with(|h| assert!(h.borrow().is_none()));
    }

    #[test]
    fn without_protection_plain_rows_go_back_as_before() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(&dir.path().join("mini.db")).unwrap();
        s.kv_set(NS, "a", &json!(1)).unwrap();
        let before = s.kv_export_namespace_prefix(PRE).unwrap();
        s.kv_set(NS, "a", &json!(2)).unwrap();
        s.kv_restore_namespace_prefix(PRE, &before).unwrap();
        assert_eq!(s.kv_export_namespace_prefix(PRE).unwrap(), before);
    }
}
