//! SQLite side of [`CheckDigestTx`] (tables `p34_check_publications`, `p34_update_views`; migration
//! `p34_project_check_digest`).
//!
//! A publication row keeps no foreign key to the update: when someone deletes the digest, the period still counts as
//! published, so a later wake or retry does not post it again.

use super::SqliteTx;
use crate::store::check_digest::{CheckDigestTx, CheckPublication, UpdateView};
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS p34_check_publications(
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  check_key TEXT NOT NULL, period TEXT NOT NULL,
  update_id TEXT NOT NULL, author_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(project_id, check_key, period));
CREATE INDEX IF NOT EXISTS p34_check_publications_update ON p34_check_publications(update_id);
CREATE TABLE IF NOT EXISTS p34_update_views(
  update_id TEXT NOT NULL REFERENCES project_updates(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY(update_id, user_id));
"#;

impl CheckDigestTx for SqliteTx<'_> {
    fn check_publication(&mut self, project: &str, check_key: &str, period: &str) -> MiniResult<Option<CheckPublication>> {
        self.one(
            "SELECT project_id, check_key, period, update_id, author_id, created_at FROM p34_check_publications \
             WHERE project_id = ?1 AND check_key = ?2 AND period = ?3",
            params![project, check_key, period],
            |r| {
                Ok(CheckPublication {
                    project_id: r.get(0)?,
                    check_key: r.get(1)?,
                    period: r.get(2)?,
                    update_id: r.get(3)?,
                    author_id: r.get(4)?,
                    created_at: r.get(5)?,
                })
            },
        )
    }
    fn check_publication_insert(&mut self, p: &CheckPublication) -> MiniResult<()> {
        self.exec(
            "INSERT INTO p34_check_publications(project_id, check_key, period, update_id, author_id, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
            params![p.project_id, p.check_key, p.period, p.update_id, p.author_id, p.created_at],
        )?;
        Ok(())
    }
    fn is_check_digest(&mut self, update_id: &str) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM p34_check_publications WHERE update_id = ?1 LIMIT 1", [update_id], |r| r.get::<_, i64>(0))?.is_some())
    }
    fn update_view_put(&mut self, update_id: &str, user_id: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec("INSERT OR IGNORE INTO p34_update_views(update_id, user_id, seen_at) VALUES (?1,?2,?3)", params![update_id, user_id, at])? > 0)
    }
    fn update_views(&mut self, update_id: &str) -> MiniResult<Vec<UpdateView>> {
        self.many(
            "SELECT update_id, user_id, seen_at FROM p34_update_views WHERE update_id = ?1 ORDER BY seen_at, user_id",
            [update_id],
            |r| Ok(UpdateView { update_id: r.get(0)?, user_id: r.get(1)?, seen_at: r.get(2)? }),
        )
    }
}
