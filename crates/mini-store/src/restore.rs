//! Writes for restoring a `.minibackup` (docs/design/data-protection.md § 9, DP8): rows come back with their
//! own ids and times, are sealed again under this computer's keys, and never overwrite what is already here
//! unless the backup's copy is newer (kv) or the id is new (everything else).

use super::*;

impl Store {
    /// Put a kv value back with its original time. A row that exists and is at least as new is kept. Returns
    /// whether the row was written. Plain (unsealed) namespaces are not part of a backup and are refused.
    pub fn kv_import(&self, namespace: &str, key: &str, value: &Value, updated_at: i64) -> MiniResult<bool> {
        if !protect::kv_sealed(namespace) {
            return Ok(false);
        }
        let stored = self.kv_seal(namespace, key, &to_json(value)?)?;
        let n = self
            .conn()
            .execute(
                "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                 WHERE excluded.updated_at > kv.updated_at",
                params![namespace, key, stored, updated_at],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// An audit row from a backup; an id that exists is left alone.
    pub fn activity_import(&self, e: &ActivityEvent) -> MiniResult<bool> {
        let (summary, body) = self.activity_columns(e)?;
        let n = self
            .conn()
            .execute(
                "INSERT OR IGNORE INTO activity (id, at, actor_kind, app_id, kind, action, result, task, summary, json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![e.id, e.at, e.actor.kind_str(), e.app_id, e.kind, e.action, e.result, e.task, summary, body],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// A decided request from a backup; an id that exists is left alone. Pending requests are never restored
    /// (nobody is waiting for them any more).
    pub fn request_import(&self, r: &ApprovalRequest) -> MiniResult<bool> {
        if r.status == RequestStatus::Pending {
            return Ok(false);
        }
        let kind = to_json(&r.kind)?;
        let sealed = self.protection.seal("requests", &req_aad(&r.id), &to_json(r)?)?;
        let n = self
            .conn()
            .execute(
                "INSERT OR IGNORE INTO requests (id, kind, status, actor_json, action, task, consumed, created_at, expires_at, json, input_hash)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?9, NULL)",
                params![r.id, kind.trim_matches('"'), status_str(r.status), to_json(&r.actor)?, r.action.as_ref().or(r.capability.as_ref()), r.task, r.created_at, r.expires_at, sealed],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// A history visit from a backup; an id that exists is left alone.
    pub fn history_import(&self, e: &HistoryEntry) -> MiniResult<bool> {
        let url = self.protection.seal("history", &sealed::hist_aad(&e.id, "url"), &e.url)?;
        let title = self.protection.seal("history", &sealed::hist_aad(&e.id, "title"), &e.title)?;
        let n = self
            .conn()
            .execute(
                "INSERT OR IGNORE INTO history (id, visited_at, actor_kind, run_id, app_id, url, title, profile) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![e.id, e.visited_at, e.actor.kind, e.actor.run, e.actor.app, url, title, e.actor.profile],
            )
            .map_err(db_err)?;
        Ok(n > 0)
    }

    /// Run ids that still have a history row (to drop the names of runs whose visits are gone).
    pub fn history_run_ids(&self) -> MiniResult<Vec<String>> {
        let conn = self.conn();
        let mut st = conn.prepare("SELECT DISTINCT run_id FROM history WHERE run_id IS NOT NULL").map_err(db_err)?;
        let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
}
