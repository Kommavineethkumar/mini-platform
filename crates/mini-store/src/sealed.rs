//! Everything the store does for sealed data: column helpers, the host-owned browsing history, retention
//! deletes and the row sources the migration walks (docs/design/data-protection.md DP3, DP4, DP7).

use super::*;
use mini_seal::aad::Aad;
use mini_seal::migrate::{Page, Row as MRow, RowSource, Update};
use mini_seal::SealError;
use std::sync::Arc;

pub const LOCKED_SUMMARY: &str = "[sealed while locked]";

impl Store {
    pub(crate) fn kv_seal(&self, namespace: &str, key: &str, json: &str) -> MiniResult<String> {
        if !protect::kv_sealed(namespace) {
            return Ok(json.to_string());
        }
        self.protection.seal("kv", &kv_aad(namespace, key), json)
    }

    pub(crate) fn kv_open(&self, namespace: &str, key: &str, stored: &str) -> MiniResult<String> {
        self.protection.open("kv", &kv_aad(namespace, key), stored)
    }

    /// `(summary, json)` as stored. While locked an audit row is still written, with its structure
    /// (actor, kind, action, result, task) and without the text or detail, which could be personal.
    pub(crate) fn activity_columns(&self, e: &ActivityEvent) -> MiniResult<(String, String)> {
        if self.protection.is_off() {
            return Ok((e.summary.clone(), to_json(e)?));
        }
        if self.protection.is_ready() {
            let s = self.protection.seal("activity", &activity_aad(&e.id, "summary"), &e.summary)?;
            let j = self.protection.seal("activity", &activity_aad(&e.id, "json"), &to_json(e)?)?;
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
            let hit: Option<i64> = conn.query_row(sql, [], |r| r.get(0)).optional().map_err(db_err)?;
            if hit.is_some() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Number of values per column that are not sealed yet (kv counts only namespaces that are sealed).
    pub fn count_unsealed(&self) -> MiniResult<Vec<(SealColumn, i64)>> {
        let conn = self.reader();
        let plain_list = protect::PLAIN_NAMESPACES.iter().map(|n| format!("'{n}'")).collect::<Vec<_>>().join(",");
        let mut out = Vec::new();
        for c in SealColumn::ALL {
            let sql = match c {
                SealColumn::KvValue => format!("SELECT COUNT(*) FROM kv WHERE value NOT LIKE 'mini-seal:%' AND namespace NOT IN ({plain_list})"),
                _ => format!("SELECT COUNT(*) FROM {} WHERE {} NOT LIKE 'mini-seal:%'", c.table(), c.column()),
            };
            let n: i64 = conn.query_row(&sql, [], |r| r.get(0)).map_err(db_err)?;
            out.push((c, n));
        }
        Ok(out)
    }

    /// Row counts per column (the migration's progress denominator).
    pub fn count_rows(&self, c: SealColumn) -> MiniResult<i64> {
        self.reader().query_row(&format!("SELECT COUNT(*) FROM {}", c.table()), [], |r| r.get(0)).map_err(db_err)
    }

    // ------------------------------------------------------------ maintenance

    /// Checkpoint and truncate the WAL so no old page images stay in the `-wal` file.
    pub fn checkpoint(&self) -> MiniResult<()> {
        let conn = self.conn();
        let _readers = self.readers.as_ref().map(|r| r.drain());
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).map_err(db_err)
    }

    pub fn vacuum(&self) -> MiniResult<()> {
        let conn = self.conn();
        let _readers = self.readers.as_ref().map(|r| r.drain());
        conn.execute_batch("VACUUM").map_err(db_err)
    }

    // ------------------------------------------------------------ retention deletes

    /// Delete kv rows of `app:<app_id>:*` whose key starts with `key_prefix` and were last written before `cutoff`.
    pub fn kv_delete_older(&self, app_id: &str, key_prefix: &str, cutoff: i64) -> MiniResult<usize> {
        let ns = format!("app:{app_id}:");
        let ns_upper = next_prefix(&ns);
        let conn = self.conn();
        match (ns_upper, next_prefix(key_prefix)) {
            (Some(nu), Some(ku)) => conn.execute(
                "DELETE FROM kv WHERE namespace >= ?1 AND namespace < ?2 AND key >= ?3 AND key < ?4 AND updated_at < ?5",
                params![ns, nu, key_prefix, ku, cutoff],
            ),
            (Some(nu), None) if key_prefix.is_empty() => conn.execute(
                "DELETE FROM kv WHERE namespace >= ?1 AND namespace < ?2 AND updated_at < ?3",
                params![ns, nu, cutoff],
            ),
            _ => conn.execute(
                "DELETE FROM kv WHERE substr(namespace, 1, length(?1)) = ?1 AND substr(key, 1, length(?2)) = ?2 AND updated_at < ?3",
                params![ns, key_prefix, cutoff],
            ),
        }
        .map_err(db_err)
    }

    /// Every sealed kv row of the app namespaces, unsealed: `(namespace, key, value, updated_at)`. For export.
    pub fn kv_dump(&self) -> MiniResult<Vec<(String, String, Value, i64)>> {
        let raw: Vec<(String, String, String, i64)> = {
            let conn = self.reader();
            let mut st = conn.prepare("SELECT namespace, key, value, updated_at FROM kv ORDER BY namespace, key").map_err(db_err)?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut out = Vec::new();
        for (ns, k, v, at) in raw {
            if !protect::kv_sealed(&ns) {
                continue;
            }
            out.push((ns.clone(), k.clone(), from_json(&self.kv_open(&ns, &k, &v)?)?, at));
        }
        Ok(out)
    }

    /// Namespaces of apps whose name starts with `app:<app_id>:` that hold `key`.
    pub fn kv_namespaces_with_key(&self, app_id: &str, key: &str) -> MiniResult<Vec<String>> {
        let ns = format!("app:{app_id}:");
        let conn = self.reader();
        if let Some(nu) = next_prefix(&ns) {
            let mut st = conn
                .prepare_cached("SELECT namespace FROM kv WHERE namespace >= ?1 AND namespace < ?2 AND key = ?3")
                .map_err(db_err)?;
            let rows = st.query_map(params![ns, nu, key], |r| r.get(0)).map_err(db_err)?;
            return rows.collect::<Result<_, _>>().map_err(db_err);
        }
        let mut st = conn
            .prepare_cached("SELECT namespace FROM kv WHERE substr(namespace, 1, length(?1)) = ?1 AND key = ?2")
            .map_err(db_err)?;
        let rows = st.query_map(params![ns, key], |r| r.get(0)).map_err(db_err)?;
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
            let plain = protect::PLAIN_NAMESPACES.iter().map(|n| format!("'{n}'")).collect::<Vec<_>>().join(",");
            let conn = self.conn();
            conn.execute_batch(&format!(
                "DELETE FROM kv WHERE namespace NOT IN ({plain}); DELETE FROM activity; DELETE FROM requests; DELETE FROM history;"
            ))
            .map_err(db_err)?;
        }
        self.checkpoint()?;
        self.vacuum()
    }

    pub fn activity_delete_before(&self, cutoff: i64) -> MiniResult<usize> {
        self.conn().execute("DELETE FROM activity WHERE at < ?1", [cutoff]).map_err(db_err)
    }

    /// Decided or expired requests older than `cutoff`. Pending ones are never deleted here.
    pub fn requests_delete_decided_before(&self, cutoff: i64) -> MiniResult<usize> {
        self.conn().execute("DELETE FROM requests WHERE status != 'pending' AND created_at < ?1", [cutoff]).map_err(db_err)
    }

    // ------------------------------------------------------------ history

    pub fn history_insert(&self, e: &HistoryEntry) -> MiniResult<()> {
        let url = self.protection.seal("history", &hist_aad(&e.id, "url"), &e.url)?;
        let title = self.protection.seal("history", &hist_aad(&e.id, "title"), &e.title)?;
        self.conn()
            .execute(
                "INSERT INTO history (id, visited_at, actor_kind, run_id, app_id, url, title, profile) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![e.id, e.visited_at, e.actor.kind, e.actor.run, e.actor.app, url, title, e.actor.profile],
            )
            .map_err(db_err)?;
        Ok(())
    }

    pub fn history_update_title(&self, id: &str, title: &str) -> MiniResult<bool> {
        let t = self.protection.seal("history", &hist_aad(id, "title"), title)?;
        Ok(self.conn().execute("UPDATE history SET title = ?2 WHERE id = ?1", params![id, t]).map_err(db_err)? > 0)
    }

    pub fn history_query(&self, q: &HistoryQuery) -> MiniResult<Vec<HistoryEntry>> {
        self.history_query_page(q, None)
    }

    /// Continue the descending `(visited_at, id)` order after the last row of a previous page.
    pub fn history_query_page(&self, q: &HistoryQuery, before_row: Option<(i64, &str)>) -> MiniResult<Vec<HistoryEntry>> {
        let mut sql = String::from("SELECT id, visited_at, actor_kind, run_id, app_id, url, title, profile FROM history WHERE 1 = 1");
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
        if let Some((at, id)) = before_row {
            let at_param = p.len() + 1;
            p.push(Box::new(at));
            p.push(Box::new(id.to_owned()));
            sql.push_str(&format!(" AND (visited_at, id) < (?{at_param}, ?{})", p.len()));
        }
        let limit = if q.limit == 0 { 50 } else { q.limit.min(1000) };
        let tokens: Vec<String> = q.q.as_deref().unwrap_or("").to_lowercase().split_whitespace().map(String::from).collect();
        let page = if tokens.is_empty() { limit } else { 500 };
        let mut out = Vec::new();
        let mut offset = 0usize;
        loop {
            let mut pp: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
            let (l, o) = (page as i64, offset as i64);
            pp.push(&l);
            pp.push(&o);
            let full = format!("{sql} ORDER BY visited_at DESC, id DESC LIMIT ?{} OFFSET ?{}", p.len() + 1, p.len() + 2);
            #[allow(clippy::type_complexity)]
            let raw: Vec<(String, i64, String, Option<String>, Option<String>, String, String, Option<String>)> = {
                let conn = self.reader();
                let mut st = conn.prepare(&full).map_err(db_err)?;
                let rows = st
                    .query_map(pp.as_slice(), |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))
                    .map_err(db_err)?;
                rows.collect::<Result<_, _>>().map_err(db_err)?
            };
            let n = raw.len();
            for (id, at, kind, run, app, url, title, profile) in raw {
                let url = self.protection.open("history", &hist_aad(&id, "url"), &url)?;
                let title = self.protection.open("history", &hist_aad(&id, "title"), &title)?;
                if !tokens.is_empty() {
                    let hay = format!("{title} {url}").to_lowercase();
                    if !tokens.iter().all(|t| hay.contains(t)) {
                        continue;
                    }
                }
                out.push(HistoryEntry { id, url, title, visited_at: at, actor: HistoryActor { kind, run, app, profile } });
                if out.len() >= limit {
                    return Ok(out);
                }
            }
            if tokens.is_empty() || n < page || offset > 100_000 {
                return Ok(out);
            }
            offset += page;
        }
    }

    pub fn history_count(&self) -> MiniResult<i64> {
        self.reader().query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0)).map_err(db_err)
    }

    /// `where_sql` is one of the fixed clauses below; values are bound.
    fn history_delete_where(&self, clause: &str, arg: Option<Box<dyn rusqlite::ToSql>>) -> MiniResult<usize> {
        let sql = format!("DELETE FROM history WHERE {clause}");
        match arg {
            Some(a) => self.conn().execute(&sql, [a.as_ref()]),
            None => self.conn().execute(&sql, []),
        }
        .map_err(db_err)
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

    pub fn history_delete_agent(&self) -> MiniResult<usize> {
        self.history_delete_where("actor_kind = 'agent'", None)
    }
    pub fn history_delete_id(&self, id: &str) -> MiniResult<usize> {
        self.history_delete_where("id = ?1", Some(Box::new(id.to_string())))
    }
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
        self.protection.sealer(col.store())?.ok_or_else(|| protect::locked_error("off"))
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
            let (ns, k) = after.map(|a| a.split_once('\0').unwrap_or((a, ""))).unwrap_or(("", ""));
            let sql = if after.is_some() {
                "SELECT namespace, key, value FROM kv WHERE (namespace, key) > (?1, ?2) ORDER BY namespace, key LIMIT ?3"
            } else {
                "SELECT namespace, key, value FROM kv WHERE ?1 = ?1 AND ?2 = ?2 ORDER BY namespace, key LIMIT ?3"
            };
            let mut st = conn.prepare(sql).map_err(src_err)?;
            let it = st
                .query_map(params![ns, k, limit_i], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
                .map_err(src_err)?;
            for r in it {
                let (n, k, v) = r.map_err(src_err)?;
                rows.push((format!("{n}\0{k}"), v));
            }
        } else {
            let sql = format!("SELECT id, {} FROM {} WHERE id > ?1 ORDER BY id LIMIT ?2", c.column(), c.table());
            let mut st = conn.prepare(&sql).map_err(src_err)?;
            let it = st
                .query_map(params![after.unwrap_or(""), limit_i], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(src_err)?;
            for r in it {
                rows.push(r.map_err(src_err)?);
            }
        }
        let next = if rows.len() == limit { rows.last().map(|r| r.0.clone()) } else { None };
        let out = rows
            .into_iter()
            .filter(|(id, _)| c != SealColumn::KvValue || protect::kv_sealed(id.split('\0').next().unwrap_or("")))
            .map(|(id, value)| MRow { aad: c.aad(&id), id, value })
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
                tx.execute("UPDATE kv SET value = ?3 WHERE namespace = ?1 AND key = ?2 AND value = ?4", params![ns, k, u.value, u.expected])
            } else {
                let sql = format!("UPDATE {} SET {col} = ?2 WHERE id = ?1 AND {col} = ?3", c.table(), col = c.column());
                tx.execute(&sql, params![u.id, u.value, u.expected])
            }
            .map_err(src_err)?;
            flags.push(n == 1);
        }
        tx.commit().map_err(src_err)?;
        Ok(flags)
    }
}
