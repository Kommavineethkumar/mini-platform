//! SQLite side of [`ExternalReviewTx`] (tables `review_sources`, `review_links`, `review_deliveries`; migration
//! `p39_external_review`).

use super::SqliteTx;
use crate::store::external_review::{ReviewLink, ReviewMirror, ReviewSource};
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS review_sources(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, scope TEXT NOT NULL, secret TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','no_access','disconnected')),
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(project_id, provider, scope));
CREATE TABLE IF NOT EXISTS review_links(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES review_sources(id) ON DELETE CASCADE,
  item_ref TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, state TEXT NOT NULL,
  author TEXT NOT NULL, version INTEGER NOT NULL,
  synced_at INTEGER NOT NULL, checked_at INTEGER NULL, check_error TEXT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(source_id, item_ref));
CREATE INDEX IF NOT EXISTS review_links_project ON review_links(project_id, created_at);
CREATE TABLE IF NOT EXISTS review_deliveries(
  source_id TEXT NOT NULL REFERENCES review_sources(id) ON DELETE CASCADE,
  delivery_id TEXT NOT NULL, outcome TEXT NOT NULL, received_at INTEGER NOT NULL,
  PRIMARY KEY(source_id, delivery_id));
"#;

const SRC_COLS: &str = "id, org_id, project_id, provider, scope, secret, status, created_by, created_at, updated_at";
const LINK_COLS: &str = "id, org_id, project_id, source_id, item_ref, task_id, kind, number, title, url, state, author, version, \
synced_at, checked_at, check_error, created_by, created_at";

fn src_row(r: &Row) -> rusqlite::Result<ReviewSource> {
    Ok(ReviewSource {
        id: r.get(0)?,
        org_id: r.get(1)?,
        project_id: r.get(2)?,
        provider: r.get(3)?,
        scope: r.get(4)?,
        secret: r.get(5)?,
        status: r.get(6)?,
        created_by: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

fn link_row(r: &Row) -> rusqlite::Result<ReviewLink> {
    Ok(ReviewLink {
        id: r.get(0)?,
        org_id: r.get(1)?,
        project_id: r.get(2)?,
        source_id: r.get(3)?,
        item_ref: r.get(4)?,
        task_id: r.get(5)?,
        mirror: ReviewMirror {
            kind: r.get(6)?,
            number: r.get(7)?,
            title: r.get(8)?,
            url: r.get(9)?,
            state: r.get(10)?,
            author: r.get(11)?,
            updated_at: r.get(12)?,
        },
        version: r.get(12)?,
        synced_at: r.get(13)?,
        checked_at: r.get(14)?,
        check_error: r.get(15)?,
        created_by: r.get(16)?,
        created_at: r.get(17)?,
    })
}

impl SqliteTx<'_> {
    pub fn review_source(&mut self, id: &str) -> MiniResult<Option<ReviewSource>> {
        self.one(&format!("SELECT {SRC_COLS} FROM review_sources WHERE id = ?1"), [id], src_row)
    }
    pub fn review_source_by_scope(&mut self, project: &str, provider: &str, scope: &str) -> MiniResult<Option<ReviewSource>> {
        self.one(
            &format!("SELECT {SRC_COLS} FROM review_sources WHERE project_id = ?1 AND provider = ?2 AND scope = ?3"),
            params![project, provider, scope],
            src_row,
        )
    }
    pub fn review_sources(&mut self, project: &str) -> MiniResult<Vec<ReviewSource>> {
        self.many(&format!("SELECT {SRC_COLS} FROM review_sources WHERE project_id = ?1 ORDER BY created_at, id"), [project], src_row)
    }
    pub fn review_source_insert(&mut self, s: &ReviewSource) -> MiniResult<()> {
        self.exec(
            "INSERT INTO review_sources(id, org_id, project_id, provider, scope, secret, status, created_by, created_at, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![s.id, s.org_id, s.project_id, s.provider, s.scope, s.secret, s.status, s.created_by, s.created_at, s.updated_at],
        )?;
        Ok(())
    }
    pub fn review_source_set(&mut self, id: &str, status: &str, secret: Option<&str>, at: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE review_sources SET status = ?2, secret = COALESCE(?3, secret), updated_at = ?4 WHERE id = ?1",
            params![id, status, secret, at],
        )?;
        Ok(())
    }
    pub fn review_link(&mut self, id: &str) -> MiniResult<Option<ReviewLink>> {
        self.one(&format!("SELECT {LINK_COLS} FROM review_links WHERE id = ?1"), [id], link_row)
    }
    pub fn review_link_by_item(&mut self, source: &str, item_ref: &str) -> MiniResult<Option<ReviewLink>> {
        self.one(&format!("SELECT {LINK_COLS} FROM review_links WHERE source_id = ?1 AND item_ref = ?2"), params![source, item_ref], link_row)
    }
    pub fn review_link_by_task(&mut self, task: &str) -> MiniResult<Option<ReviewLink>> {
        self.one(&format!("SELECT {LINK_COLS} FROM review_links WHERE task_id = ?1"), [task], link_row)
    }
    pub fn review_links(&mut self, project: &str) -> MiniResult<Vec<ReviewLink>> {
        self.many(&format!("SELECT {LINK_COLS} FROM review_links WHERE project_id = ?1 ORDER BY created_at, id"), [project], link_row)
    }
    pub fn review_link_insert(&mut self, l: &ReviewLink) -> MiniResult<()> {
        let m = &l.mirror;
        self.exec(
            "INSERT INTO review_links(id, org_id, project_id, source_id, item_ref, task_id, kind, number, title, url, state, author, version, \
             synced_at, checked_at, check_error, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)",
            params![
                l.id, l.org_id, l.project_id, l.source_id, l.item_ref, l.task_id, m.kind, m.number, m.title, m.url, m.state, m.author, l.version,
                l.synced_at, l.checked_at, l.check_error, l.created_by, l.created_at
            ],
        )?;
        Ok(())
    }
    pub fn review_link_apply(&mut self, id: &str, m: &ReviewMirror, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE review_links SET title = ?2, url = ?3, state = ?4, author = ?5, version = ?6, synced_at = ?7, checked_at = NULL, \
             check_error = NULL WHERE id = ?1 AND version < ?6",
            params![id, m.title, m.url, m.state, m.author, m.updated_at, at],
        )?;
        Ok(n == 1)
    }
    pub fn review_link_touch(&mut self, id: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE review_links SET synced_at = ?2, checked_at = NULL, check_error = NULL WHERE id = ?1", params![id, at])?;
        Ok(())
    }
    pub fn review_link_failed(&mut self, id: &str, at: i64, error: &str) -> MiniResult<()> {
        self.exec("UPDATE review_links SET checked_at = ?2, check_error = ?3 WHERE id = ?1", params![id, at, error])?;
        Ok(())
    }
    pub fn review_link_delete(&mut self, id: &str) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM review_links WHERE id = ?1", [id])? == 1)
    }
    pub fn review_delivery_record(&mut self, source: &str, delivery: &str, outcome: &str, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "INSERT OR IGNORE INTO review_deliveries(source_id, delivery_id, outcome, received_at) VALUES (?1,?2,?3,?4)",
            params![source, delivery, outcome, at],
        )?;
        Ok(n == 1)
    }
    pub fn review_delivery_outcome(&mut self, source: &str, delivery: &str, outcome: &str) -> MiniResult<()> {
        self.exec("UPDATE review_deliveries SET outcome = ?3 WHERE source_id = ?1 AND delivery_id = ?2", params![source, delivery, outcome])?;
        Ok(())
    }
}
