//! What the shared records of an app made in Builder were before each change (`service/collab_past.rs`; migration `collab_past`).
//!
//! One row is one change: who, when, and the record as it stood before it. What a change left behind is the `before` of the next
//! one, or the record as it is now, so nothing is kept twice. The rows go with their room.

use super::{SqliteTx, COLLAB_ROOM_WHERE};
use crate::model::CollabRoomKey;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS collab_past(
  org_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, app_id TEXT NOT NULL, room TEXT NOT NULL,
  seq INTEGER NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, by_user TEXT NOT NULL,
  began INTEGER NOT NULL, at INTEGER NOT NULL, before_json TEXT NULL, bytes INTEGER NOT NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room, seq),
  FOREIGN KEY(org_id, scope_kind, scope_id, app_id, room)
    REFERENCES collab_rooms(org_id, scope_kind, scope_id, app_id, room) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS collab_past_record ON collab_past(org_id, scope_kind, scope_id, app_id, room, key, seq);
CREATE INDEX IF NOT EXISTS collab_past_age ON collab_past(at);
"#;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PastRow {
    pub seq: i64,
    pub key: String,
    /// `add`, `edit`, `gone`, or `back` for a record or a change that was put back.
    pub kind: String,
    pub by_user: String,
    /// When this person began, where several changes shortly after each other are one.
    pub began: i64,
    pub at: i64,
    /// JSON; none for a record that was not there.
    pub before: Option<String>,
}

const COLS: &str = "seq, key, kind, by_user, began, at, before_json";

fn past(r: &Row) -> rusqlite::Result<PastRow> {
    Ok(PastRow { seq: r.get(0)?, key: r.get(1)?, kind: r.get(2)?, by_user: r.get(3)?, began: r.get(4)?, at: r.get(5)?, before: r.get(6)? })
}

impl SqliteTx<'_> {
    /// The newest change to one record.
    pub fn past_last(&mut self, k: &CollabRoomKey, key: &str) -> MiniResult<Option<PastRow>> {
        self.one(
            &format!("SELECT {COLS} FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND key = ?6 ORDER BY seq DESC LIMIT 1"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key],
            past,
        )
    }

    pub fn past_add(&mut self, k: &CollabRoomKey, r: &PastRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO collab_past(org_id, scope_kind, scope_id, app_id, room, seq, key, kind, by_user, began, at, before_json, bytes) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, r.seq, r.key, r.kind, r.by_user, r.began, r.at, r.before,
                r.before.as_ref().map_or(0, String::len) as i64],
        )?;
        Ok(())
    }

    /// The change went on: it ends later, and what was before it stays.
    pub fn past_goes_on(&mut self, k: &CollabRoomKey, seq: i64, to: i64, at: i64) -> MiniResult<()> {
        self.exec(
            &format!("UPDATE collab_past SET seq = ?7, at = ?8 WHERE {COLLAB_ROOM_WHERE} AND seq = ?6"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, seq, to, at],
        )?;
        Ok(())
    }

    /// Everything about one record, or the newest changes of the table before `before`. Newest first.
    pub fn past_rows(&mut self, k: &CollabRoomKey, key: Option<&str>, before: i64, since: i64, limit: i64) -> MiniResult<Vec<PastRow>> {
        self.many(
            &format!(
                "SELECT {COLS} FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND (?6 IS NULL OR key = ?6) AND seq < ?7 AND at >= ?8 \
                 ORDER BY seq DESC LIMIT ?9"
            ),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key, before, since, limit],
            past,
        )
    }

    /// The change after this one to the same record.
    pub fn past_next(&mut self, k: &CollabRoomKey, key: &str, seq: i64) -> MiniResult<Option<PastRow>> {
        self.one(
            &format!("SELECT {COLS} FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND key = ?6 AND seq > ?7 ORDER BY seq LIMIT 1"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key, seq],
            past,
        )
    }

    /// The removal of every record that is still gone, newest first.
    pub fn past_gone(&mut self, k: &CollabRoomKey, before: i64, since: i64, limit: i64) -> MiniResult<Vec<PastRow>> {
        self.many(
            &format!(
                "SELECT {COLS} FROM collab_past p WHERE {COLLAB_ROOM_WHERE} AND kind = 'gone' AND seq < ?6 AND at >= ?7 \
                 AND NOT EXISTS (SELECT 1 FROM collab_past n WHERE n.org_id = p.org_id AND n.scope_kind = p.scope_kind AND n.scope_id = p.scope_id \
                   AND n.app_id = p.app_id AND n.room = p.room AND n.key = p.key AND n.seq > p.seq) \
                 AND NOT EXISTS (SELECT 1 FROM collab_entries e WHERE e.org_id = p.org_id AND e.scope_kind = p.scope_kind AND e.scope_id = p.scope_id \
                   AND e.app_id = p.app_id AND e.room = p.room AND e.ns = 'e' AND e.key = p.key AND e.tomb = 0) \
                 ORDER BY seq DESC LIMIT ?8"
            ),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, before, since, limit],
            past,
        )
    }

    pub fn past_trim_record(&mut self, k: &CollabRoomKey, key: &str, keep: i64) -> MiniResult<()> {
        self.exec(
            &format!(
                "DELETE FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND key = ?6 AND seq <= \
                 (SELECT seq FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND key = ?6 ORDER BY seq DESC LIMIT 1 OFFSET ?7)"
            ),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key, keep],
        )?;
        Ok(())
    }

    /// The oldest changes of a table go once there are more than `rows` of them, or they hold more than `bytes`.
    pub fn past_trim_table(&mut self, k: &CollabRoomKey, rows: i64, bytes: i64) -> MiniResult<()> {
        self.exec(
            &format!(
                "DELETE FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND seq <= (SELECT MAX(seq) FROM \
                 (SELECT seq, SUM(bytes) OVER (ORDER BY seq DESC) AS held, ROW_NUMBER() OVER (ORDER BY seq DESC) AS n \
                  FROM collab_past WHERE {COLLAB_ROOM_WHERE}) WHERE held > ?6 OR n > ?7)"
            ),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, bytes, rows],
        )?;
        Ok(())
    }

    pub fn past_forget(&mut self, k: &CollabRoomKey, key: &str) -> MiniResult<u64> {
        self.exec(
            &format!("DELETE FROM collab_past WHERE {COLLAB_ROOM_WHERE} AND key = ?6"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key],
        )
    }

    pub fn any_past_before(&mut self, at: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM collab_past WHERE at < ?1 LIMIT 1", [at], |r| r.get::<_, i64>(0))?.is_some())
    }

    pub fn drop_past_before(&mut self, at: i64, limit: i64) -> MiniResult<u64> {
        self.exec("DELETE FROM collab_past WHERE rowid IN (SELECT rowid FROM collab_past WHERE at < ?1 LIMIT ?2)", params![at, limit])
    }
}
