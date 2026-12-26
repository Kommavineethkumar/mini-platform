//! SQLite side of [`crate::store::time_away`] (table `time_away`; migration `time_away`).

use super::SqliteTx;
use crate::store::time_away::TimeAway;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS time_away(
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_day TEXT NOT NULL, until_day TEXT NOT NULL,
  from_noon INTEGER NOT NULL DEFAULT 0, until_noon INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  cover_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  cover_seen INTEGER NOT NULL DEFAULT 0,
  cover_declined TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS time_away_org ON time_away(org_id, until_day);
CREATE INDEX IF NOT EXISTS time_away_person ON time_away(user_id, org_id);
CREATE INDEX IF NOT EXISTS time_away_over ON time_away(until_day);
"#;

const COLS: &str = "a.id, a.org_id, a.user_id, a.from_day, a.until_day, a.from_noon, a.until_noon, a.note, a.cover_id, a.cover_seen, a.cover_declined, a.created_at, a.updated_at";

fn row(r: &Row<'_>) -> rusqlite::Result<TimeAway> {
    Ok(TimeAway {
        id: r.get(0)?,
        org_id: r.get(1)?,
        user_id: r.get(2)?,
        from_day: r.get(3)?,
        until_day: r.get(4)?,
        from_noon: r.get(5)?,
        until_noon: r.get(6)?,
        note: r.get(7)?,
        cover_id: r.get(8)?,
        cover_seen: r.get(9)?,
        cover_declined: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
    })
}

impl SqliteTx<'_> {
    pub fn time_away_insert(&mut self, a: &TimeAway) -> MiniResult<()> {
        self.exec(
            "INSERT INTO time_away(id, org_id, user_id, from_day, until_day, from_noon, until_noon, note, cover_id, cover_seen, cover_declined, created_at, updated_at) \
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![a.id, a.org_id, a.user_id, a.from_day, a.until_day, a.from_noon, a.until_noon, a.note, a.cover_id, a.cover_seen, a.cover_declined, a.created_at, a.updated_at],
        )?;
        Ok(())
    }
    pub fn time_away_update(&mut self, a: &TimeAway) -> MiniResult<()> {
        self.exec(
            "UPDATE time_away SET from_day=?2, until_day=?3, from_noon=?4, until_noon=?5, note=?6, cover_id=?7, cover_seen=?8, cover_declined=?9, updated_at=?10 WHERE id=?1",
            params![a.id, a.from_day, a.until_day, a.from_noon, a.until_noon, a.note, a.cover_id, a.cover_seen, a.cover_declined, a.updated_at],
        )?;
        Ok(())
    }
    pub fn time_away_delete(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM time_away WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn time_away_by_id(&mut self, id: &str) -> MiniResult<Option<TimeAway>> {
        self.one(&format!("SELECT {COLS} FROM time_away a WHERE a.id = ?1"), [id], row)
    }
    /// Everything one person entered there that is still kept, first days first.
    pub fn time_away_of(&mut self, org: &str, user: &str) -> MiniResult<Vec<TimeAway>> {
        self.many(&format!("SELECT {COLS} FROM time_away a WHERE a.org_id = ?1 AND a.user_id = ?2 ORDER BY a.from_day, a.from_noon, a.id"), [org, user], row)
    }
    /// What the active people of an organisation entered that ends on `since` or later, first days first.
    pub fn time_away_from(&mut self, org: &str, since: &str, limit: usize) -> MiniResult<Vec<TimeAway>> {
        self.many(
            &format!("SELECT {COLS} FROM time_away a JOIN org_members m ON m.org_id = a.org_id AND m.user_id = a.user_id AND m.status = 'active' AND m.role <> 'guest' \
                      WHERE a.org_id = ?1 AND a.until_day >= ?2 ORDER BY a.from_day, a.from_noon, a.id LIMIT ?3"),
            params![org, since, limit as i64],
            row,
        )
    }
    /// What waits for a word from `user`: who asks them to cover, and their own days that whoever was asked cannot cover.
    pub fn time_away_covering(&mut self, org: &str, user: &str, since: &str) -> MiniResult<Vec<TimeAway>> {
        self.many(
            &format!("SELECT {COLS} FROM time_away a JOIN org_members m ON m.org_id = a.org_id AND m.user_id = a.user_id AND m.status = 'active' AND m.role <> 'guest' \
                      WHERE a.org_id = ?1 AND a.until_day >= ?3 AND ((a.cover_id = ?2 AND a.cover_seen = 0) OR (a.user_id = ?2 AND a.cover_id IS NULL AND a.cover_declined IS NOT NULL)) \
                      ORDER BY a.from_day, a.id LIMIT 50"),
            params![org, user, since],
            row,
        )
    }
    pub fn time_away_over(&mut self, before: &str) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM time_away WHERE until_day < ?1 LIMIT 1", [before], |r| r.get::<_, i64>(0))?.is_some())
    }
    pub fn time_away_forget(&mut self, before: &str) -> MiniResult<usize> {
        Ok(self.exec("DELETE FROM time_away WHERE until_day < ?1", [before])? as usize)
    }
}
