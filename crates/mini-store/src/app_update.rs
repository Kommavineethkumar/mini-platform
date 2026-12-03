//! Commit an install and its rollback state at the same SQLite write boundary.
use super::*;

const SNAPSHOT_NS: &str = "core:update-data";
pub const PROBATION_NS: &str = "core:update-probation";
const MAX_BYTES: usize = 16 * 1024 * 1024;
const DATA_FILTER: &str = "((?2 IS NULL AND substr(namespace,1,length(?1))=?1) OR namespace=?2 OR namespace=(?1 || '~person') OR (namespace='core:app-settings' AND key=?3))";

impl Store {
    fn replace_install(conn: &Connection, app: &InstalledApp, grants: &[Grant]) -> MiniResult<()> {
        Self::app_upsert_in(conn, app)?;
        conn.execute("DELETE FROM grants WHERE app_id=? AND scope_kind=? AND scope_id=?",
            params![app.id, scope_kind_str(app.scope.kind), app.scope.id.as_deref().unwrap_or("")]).map_err(db_err)?;
        for grant in grants {
            Self::grant_insert_in(conn, grant)?;
        }
        Ok(())
    }

    pub fn activate_install(&self, app: &InstalledApp, grants: &[Grant], probation: Option<(&str, &Value)>) -> MiniResult<()> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_err)?;
        if let Some((key, record)) = probation {
            let prefix = format!("app:{}:", app.id);
            let workspace = workspace_namespace(app, &prefix);
            let mut stmt = tx.prepare(&format!("SELECT namespace,key,value,updated_at FROM kv WHERE {DATA_FILTER}")).map_err(db_err)?;
            let mut rows = stmt.query(params![prefix, workspace, app.id]).map_err(db_err)?;
            let mut snapshot = String::from("[");
            while let Some(row) = rows.next().map_err(db_err)? {
                let ns: String = row.get(0).map_err(db_err)?;
                let k: String = row.get(1).map_err(db_err)?;
                let stored: String = row.get(2).map_err(db_err)?;
                let updated_at: i64 = row.get(3).map_err(db_err)?;
                let entry = to_json(&(&ns, &k, self.kv_open(&ns, &k, &stored)?, updated_at))?;
                if snapshot.len() + entry.len() + 2 > MAX_BYTES {
                    return Err(MiniError::new(ErrorCode::Conflict, "The app data exceeds the 16 MiB rollback snapshot limit."));
                }
                if snapshot.len() > 1 {
                    snapshot.push(',');
                }
                snapshot.push_str(&entry);
            }
            snapshot.push(']');
            for (ns, json) in [(SNAPSHOT_NS, snapshot), (PROBATION_NS, to_json(record)?)] {
                tx.execute("INSERT OR REPLACE INTO kv(namespace,key,value,updated_at) VALUES(?,?,?,?)",
                    params![ns, key, self.kv_seal(ns, key, &json)?, now_ms()]).map_err(db_err)?;
            }
        }
        Self::replace_install(&tx, app, grants)?;
        tx.commit().map_err(db_err)
    }

    /// Compare the record inside the transaction so a stale report or sweep cannot consume a newer probation.
    pub fn finish_probation(&self, key: &str, expected: &Value, rollback: Option<(&InstalledApp, &[Grant])>) -> MiniResult<()> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_err)?;
        let read = |ns: &str| -> MiniResult<Option<String>> {
            let raw: Option<String> = tx.query_row("SELECT value FROM kv WHERE namespace=? AND key=?", [ns, key], |r| r.get(0)).optional().map_err(db_err)?;
            raw.map(|s| self.kv_open(ns, key, &s)).transpose()
        };
        if read(PROBATION_NS)?.map(|s| from_json::<Value>(&s)).transpose()?.as_ref() != Some(expected) {
            return Err(MiniError::new(ErrorCode::Conflict, "Update probation has changed."));
        }
        if let Some((app, grants)) = rollback {
            if expected["dataSnapshot"] == true {
                let snapshot = read(SNAPSHOT_NS)?.ok_or_else(|| MiniError::internal("Missing app data snapshot"))?;
                let entries: Vec<(String, String, String, i64)> = from_json(&snapshot)?;
                let prefix = format!("app:{}:", app.id);
                tx.execute(&format!("DELETE FROM kv WHERE {DATA_FILTER}"), params![prefix, workspace_namespace(app, &prefix), app.id]).map_err(db_err)?;
                for (ns, k, value, updated_at) in entries {
                    tx.execute("INSERT INTO kv(namespace,key,value,updated_at) VALUES(?,?,?,?)",
                        params![ns, k, self.kv_seal(&ns, &k, &value)?, updated_at]).map_err(db_err)?;
                }
            }
            Self::replace_install(&tx, app, grants)?;
        }
        tx.execute("DELETE FROM kv WHERE key=? AND namespace IN (?,?)", [key, PROBATION_NS, SNAPSHOT_NS]).map_err(db_err)?;
        tx.commit().map_err(db_err)
    }
}

fn workspace_namespace(app: &InstalledApp, prefix: &str) -> Option<String> {
    (app.scope.kind == ScopeKind::Workspace).then(|| format!("{prefix}{}", app.scope.id.as_deref().unwrap_or("")))
}
