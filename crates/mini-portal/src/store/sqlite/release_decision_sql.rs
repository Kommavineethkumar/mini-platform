//! SQL for release readiness decision records (Prompt 60). Kept in its own file so the shared `Tx` impl only delegates.

use super::SqliteTx;
use crate::release_decision::{ActionRow, RecordRow, VersionRow};
use mini_contract::MiniResult;
use rusqlite::{params, Row};

const RECORD_COLS: &str = "id,org_id,title,workspace_a,workspace_b,created_by,created_at,frozen_version,frozen_at,outcome";
const VERSION_COLS: &str = "record_id,version,content_hash,items_json,reason,created_by,created_at";
const ACTION_COLS: &str = "id,record_id,version,workspace_id,kind,choice,user_id,seen_hash,seen_items_json,note,created_at";

fn record_row(r: &Row) -> rusqlite::Result<RecordRow> {
    Ok(RecordRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        title: r.get(2)?,
        workspace_a: r.get(3)?,
        workspace_b: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
        frozen_version: r.get(7)?,
        frozen_at: r.get(8)?,
        outcome: r.get(9)?,
    })
}

fn version_row(r: &Row) -> rusqlite::Result<VersionRow> {
    Ok(VersionRow {
        record_id: r.get(0)?,
        version: r.get(1)?,
        content_hash: r.get(2)?,
        items_json: r.get(3)?,
        reason: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
    })
}

fn action_row(r: &Row) -> rusqlite::Result<ActionRow> {
    Ok(ActionRow {
        id: r.get(0)?,
        record_id: r.get(1)?,
        version: r.get(2)?,
        workspace_id: r.get(3)?,
        kind: r.get(4)?,
        choice: r.get(5)?,
        user_id: r.get(6)?,
        seen_hash: r.get(7)?,
        seen_items_json: r.get(8)?,
        note: r.get(9)?,
        created_at: r.get(10)?,
    })
}

impl SqliteTx<'_> {
    pub(super) fn release_insert_record_sql(&mut self, r: &RecordRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO release_records({RECORD_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)"),
            params![r.id, r.org_id, r.title, r.workspace_a, r.workspace_b, r.created_by, r.created_at, r.frozen_version, r.frozen_at, r.outcome],
        )?;
        Ok(())
    }

    pub(super) fn release_record_sql(&mut self, id: &str) -> MiniResult<Option<RecordRow>> {
        self.one(&format!("SELECT {RECORD_COLS} FROM release_records WHERE id = ?1"), [id], record_row)
    }

    pub(super) fn release_records_for_org_sql(&mut self, org_id: &str) -> MiniResult<Vec<RecordRow>> {
        self.many(&format!("SELECT {RECORD_COLS} FROM release_records WHERE org_id = ?1 ORDER BY created_at DESC, id DESC"), [org_id], record_row)
    }

    pub(super) fn release_freeze_sql(&mut self, id: &str, version: i64, outcome: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE release_records SET frozen_version = ?2, outcome = ?3, frozen_at = ?4 WHERE id = ?1 AND frozen_version IS NULL",
            params![id, version, outcome, at],
        )? > 0)
    }

    pub(super) fn release_insert_version_sql(&mut self, v: &VersionRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO release_versions({VERSION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7)"),
            params![v.record_id, v.version, v.content_hash, v.items_json, v.reason, v.created_by, v.created_at],
        )?;
        Ok(())
    }

    pub(super) fn release_versions_sql(&mut self, record_id: &str) -> MiniResult<Vec<VersionRow>> {
        self.many(&format!("SELECT {VERSION_COLS} FROM release_versions WHERE record_id = ?1 ORDER BY version"), [record_id], version_row)
    }

    pub(super) fn release_insert_action_sql(&mut self, a: &ActionRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO release_actions({ACTION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)"),
            params![a.id, a.record_id, a.version, a.workspace_id, a.kind, a.choice, a.user_id, a.seen_hash, a.seen_items_json, a.note, a.created_at],
        )?;
        Ok(())
    }

    pub(super) fn release_actions_sql(&mut self, record_id: &str) -> MiniResult<Vec<ActionRow>> {
        self.many(&format!("SELECT {ACTION_COLS} FROM release_actions WHERE record_id = ?1 ORDER BY created_at, rowid"), [record_id], action_row)
    }
}
