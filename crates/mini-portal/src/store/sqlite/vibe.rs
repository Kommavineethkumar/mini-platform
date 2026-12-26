//! SQLite side of [`crate::store::vibe`] (table and migration `vibe_checks`).

use super::SqliteTx;
use crate::store::vibe::VibeCheck;
use mini_contract::{MiniError, MiniResult};
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS vibe_checks(
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('maker','admin','bot')),
  by_user TEXT NOT NULL, bot TEXT, bot_name TEXT,
  result_json TEXT NOT NULL, note TEXT, confirmed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS vibe_checks_listing ON vibe_checks(listing_id, created_at);
"#;

impl SqliteTx<'_> {
    /// Adds one, and drops the oldest of its listing beyond `keep`.
    pub fn vibe_check_put(&mut self, c: &VibeCheck, keep: usize) -> MiniResult<()> {
        self.exec(
            "INSERT INTO vibe_checks(id, listing_id, kind, by_user, bot, bot_name, result_json, note, confirmed, created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![c.id, c.listing_id, c.kind, c.by_user, c.bot, c.bot_name, c.result.to_string(), c.note, c.confirmed, c.at],
        )?;
        self.exec(
            "DELETE FROM vibe_checks WHERE listing_id = ?1 AND id NOT IN (SELECT id FROM vibe_checks WHERE listing_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2)",
            params![c.listing_id, keep as i64],
        )?;
        Ok(())
    }
    pub fn vibe_check_result(&mut self, c: &VibeCheck) -> MiniResult<()> {
        self.exec("UPDATE vibe_checks SET result_json = ?2 WHERE id = ?1", params![c.id, c.result.to_string()])?;
        Ok(())
    }
    /// The checks of one listing, newest first.
    pub fn vibe_checks(&mut self, listing: &str) -> MiniResult<Vec<VibeCheck>> {
        let rows = self.many(
            "SELECT id, listing_id, kind, by_user, bot, bot_name, result_json, note, confirmed, created_at FROM vibe_checks WHERE listing_id = ?1 ORDER BY created_at DESC, rowid DESC",
            [listing],
            |r| {
                Ok((
                    VibeCheck {
                        id: r.get(0)?,
                        listing_id: r.get(1)?,
                        kind: r.get(2)?,
                        by_user: r.get(3)?,
                        bot: r.get(4)?,
                        bot_name: r.get(5)?,
                        result: serde_json::Value::Null,
                        note: r.get(7)?,
                        confirmed: r.get(8)?,
                        at: r.get(9)?,
                    },
                    r.get::<_, String>(6)?,
                ))
            },
        )?;
        rows.into_iter()
            .map(|(mut c, json)| {
                c.result = serde_json::from_str(&json).map_err(|e| MiniError::internal(e.to_string()))?;
                Ok(c)
            })
            .collect()
    }
}
