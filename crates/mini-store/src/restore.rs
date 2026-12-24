//! Writes for restoring a `.minibackup` (docs/design/data-protection.md § 9, DP8): rows come back with their
//! own ids and times, are sealed again under this computer's keys, and never overwrite what is already here
//! unless the backup's copy is newer (kv) or the id is new (everything else).

use super::*;

impl Store {
    /// Import local identities and their KV in one transaction. Destination workspace metadata and newer KV win.
    /// Returns the number of workspaces and KV rows written, in that order.
    pub fn workspace_data_import<'a>(
        &self,
        workspaces: impl IntoIterator<Item = LocalWorkspace>,
        kv: impl IntoIterator<Item = (&'a str, &'a str, &'a Value, i64)>,
    ) -> MiniResult<(usize, usize)> {
        let mut conn = self.conn();
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(db_err)?;
        let mut workspace_count = 0;
        let mut kv_count = 0;
        {
            let mut insert_workspace = tx.prepare_cached(
                "INSERT INTO local_workspaces (id, name, folder, created_at) VALUES (?1, ?2, NULL, ?3)
                 ON CONFLICT(id) DO NOTHING",
            ).map_err(db_err)?;
            for workspace in workspaces {
                workspace_count += insert_workspace
                    .execute(params![workspace.id, workspace.name, workspace.created_at])
                    .map_err(db_err)?;
            }

            let mut upsert_kv = tx.prepare_cached(
                "INSERT INTO kv (namespace, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                 WHERE excluded.updated_at > kv.updated_at",
            ).map_err(db_err)?;
            for (namespace, key, value, updated_at) in kv {
                if !protect::kv_sealed(namespace) {
                    continue;
                }
                let stored = self.kv_seal(namespace, key, &to_json(value)?)?;
                kv_count += upsert_kv
                    .execute(params![namespace, key, stored, updated_at])
                    .map_err(db_err)?;
            }
        }
        tx.commit().map_err(db_err)?;
        drop(conn);
        if kv_count > 0 {
            // A restore can bring back any number of notes in any namespace: rebuild rather than track them.
            // The same goes for cached values and for everything keyed on a kv revision.
            self.docs_clear_prefix("");
            self.note_kv_prefix_mutation("");
        }
        if workspace_count > 0 {
            self.workspace_revision.fetch_add(1, Ordering::SeqCst);
        }
        Ok((workspace_count, kv_count))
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
        let epoch = self.protection.write_epoch();
        let sealed = self
            .protection
            .seal("requests", &req_aad(&r.id), &to_json(r)?)?;
        let conn = self.conn();
        let _guard = self.protection.write_guard(epoch)?;
        let n = conn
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
        let epoch = self.protection.write_epoch();
        let url = self
            .protection
            .seal("history", &sealed::hist_aad(&e.id, "url"), &e.url)?;
        let title = self
            .protection
            .seal("history", &sealed::hist_aad(&e.id, "title"), &e.title)?;
        let conn = self.conn();
        let _guard = self.protection.write_guard(epoch)?;
        let n = conn
            .execute(
                "INSERT OR IGNORE INTO history (id, visited_at, actor_kind, run_id, app_id, url, title, profile) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![e.id, e.visited_at, e.actor.kind, e.actor.run, e.actor.app, url, title, e.actor.profile],
            )
            .map_err(db_err)?;
        if n > 0 {
            self.protection.history_index().inserted(e);
        }
        Ok(n > 0)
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn workspace_restore_rolls_back_identity_and_kv_on_write_failure() {
        let store = Store::open_in_memory().unwrap();
        store
            .conn()
            .execute_batch(
                "CREATE TEMP TRIGGER fail_restore BEFORE INSERT ON kv WHEN NEW.key = 'second'
             BEGIN SELECT RAISE(ABORT, 'restore write failed'); END;",
            )
            .unwrap();
        let workspace = LocalWorkspace {
            id: "local:ws_restore".into(),
            name: "Writing".into(),
            folder: None,
            created_at: 1,
        };
        let namespace = "app:dev.mini.notes:local:ws_restore";
        let value = json!("restored");
        let kv = [
            (namespace, "first", &value, 1),
            (namespace, "second", &value, 1),
        ];

        assert!(store
            .workspace_data_import([workspace.clone()], kv)
            .is_err());
        assert!(store.workspace_get(&workspace.id).unwrap().is_none());
        assert!(store.kv_get(namespace, "first").unwrap().is_none());

        store
            .conn()
            .execute_batch("DROP TRIGGER fail_restore")
            .unwrap();
        assert_eq!(
            store.workspace_data_import([workspace], kv).unwrap(),
            (1, 2)
        );
    }
}
