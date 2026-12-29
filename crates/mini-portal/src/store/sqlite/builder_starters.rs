//! SQLite side of [`crate::store::builder_starters`] (table `builder_starters`; migration `builder_starters`).

use super::SqliteTx;
use crate::store::builder_starters::BuilderStarterRow;
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS builder_starters(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  has_json TEXT NOT NULL DEFAULT '[]',
  header_json TEXT NOT NULL,
  html TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT '',
  app_id TEXT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  retracted_at INTEGER NULL,
  PRIMARY KEY(org_id, id));
CREATE INDEX IF NOT EXISTS builder_starters_org ON builder_starters(org_id, retracted_at, updated_at DESC);
"#;

const COLS: &str = "org_id, id, name, about, icon, has_json, header_json, html, app_id, version, created_by, updated_by, created_at, updated_at, retracted_at";

fn row(r: &Row<'_>) -> rusqlite::Result<BuilderStarterRow> {
    Ok(BuilderStarterRow {
        org_id: r.get(0)?,
        id: r.get(1)?,
        name: r.get(2)?,
        about: r.get(3)?,
        icon: r.get(4)?,
        has_json: r.get(5)?,
        header_json: r.get(6)?,
        html: r.get(7)?,
        app_id: r.get(8)?,
        version: r.get(9)?,
        created_by: r.get(10)?,
        updated_by: r.get(11)?,
        created_at: r.get(12)?,
        updated_at: r.get(13)?,
        retracted_at: r.get(14)?,
    })
}

impl SqliteTx<'_> {
    pub fn builder_starters_list(&mut self, org_id: &str) -> MiniResult<Vec<BuilderStarterRow>> {
        self.many(
            &format!("SELECT {COLS} FROM builder_starters WHERE org_id = ?1 AND retracted_at IS NULL ORDER BY updated_at DESC, id ASC"),
            [org_id],
            row,
        )
    }

    pub fn builder_starter_get(&mut self, org_id: &str, id: &str) -> MiniResult<Option<BuilderStarterRow>> {
        self.one(
            &format!("SELECT {COLS} FROM builder_starters WHERE org_id = ?1 AND id = ?2 AND retracted_at IS NULL"),
            [org_id, id],
            row,
        )
    }

    pub fn builder_starter_get_any(&mut self, org_id: &str, id: &str) -> MiniResult<Option<BuilderStarterRow>> {
        self.one(
            &format!("SELECT {COLS} FROM builder_starters WHERE org_id = ?1 AND id = ?2"),
            [org_id, id],
            row,
        )
    }

    pub fn builder_starter_count(&mut self, org_id: &str) -> MiniResult<usize> {
        let count: i64 = self
            .one(
                "SELECT COUNT(*) FROM builder_starters WHERE org_id = ?1 AND retracted_at IS NULL",
                [org_id],
                |r| r.get(0),
            )?
            .unwrap_or(0);
        Ok(count.max(0) as usize)
    }

    /// The column `plan` is of older rows and holds nothing once one is written again. A starter shared under the id of a removed one
    /// is its new maker's.
    pub fn builder_starter_upsert(&mut self, s: &BuilderStarterRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO builder_starters(org_id, id, name, about, icon, has_json, header_json, html, app_id, version, created_by, updated_by, created_at, updated_at, retracted_at) \
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15) \
             ON CONFLICT(org_id, id) DO UPDATE SET \
               name=excluded.name, about=excluded.about, icon=excluded.icon, has_json=excluded.has_json, \
               header_json=excluded.header_json, html=excluded.html, plan='', app_id=excluded.app_id, \
               version=excluded.version, created_by=excluded.created_by, created_at=excluded.created_at, updated_by=excluded.updated_by, updated_at=excluded.updated_at, retracted_at=NULL",
            params![
                s.org_id, s.id, s.name, s.about, s.icon, s.has_json, s.header_json, s.html,
                s.app_id, s.version, s.created_by, s.updated_by, s.created_at, s.updated_at, s.retracted_at
            ],
        )?;
        Ok(())
    }

    pub fn builder_starter_retract(&mut self, org_id: &str, id: &str, at: i64) -> MiniResult<usize> {
        Ok(self.exec(
            "UPDATE builder_starters SET retracted_at = ?3, updated_at = ?3 WHERE org_id = ?1 AND id = ?2 AND retracted_at IS NULL",
            params![org_id, id, at],
        )? as usize)
    }
}
