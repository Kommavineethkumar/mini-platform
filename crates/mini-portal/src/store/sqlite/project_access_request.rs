//! SQLite side of [`ProjectAccessTx`] (table `project_access_requests` and column `access_notices.dismissed_at`;
//! migration `project_access_requests`).

use super::SqliteTx;
use crate::store::project_access_request::{ProjectAccessRequest};
use mini_contract::MiniResult;
use rusqlite::{params, Connection};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS project_access_requests(
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')),
  created_at INTEGER NOT NULL,
  decided_by TEXT, decided_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_project_access_request
ON project_access_requests(project_id, user_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS project_access_requests_org ON project_access_requests(org_id, status, created_at);
"#;

/// When a removal notice was put away by the person it is for (`NULL`: still shown in their list).
pub(super) fn dismissed_column(c: &Connection) -> MiniResult<()> {
    super::ensure_columns(c, &[("access_notices", "dismissed_at", "ALTER TABLE access_notices ADD COLUMN dismissed_at INTEGER")])
}

const COLS: &str = "id, org_id, project_id, user_id, status, created_at, decided_by, decided_at";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectAccessRequest> {
    Ok(ProjectAccessRequest {
        id: r.get(0)?,
        org_id: r.get(1)?,
        project_id: r.get(2)?,
        user_id: r.get(3)?,
        status: r.get(4)?,
        created_at: r.get(5)?,
        decided_by: r.get(6)?,
        decided_at: r.get(7)?,
    })
}

impl SqliteTx<'_> {
    pub fn project_access_request_insert(&mut self, r: &ProjectAccessRequest) -> MiniResult<()> {
        self.exec(
            "INSERT INTO project_access_requests(id, org_id, project_id, user_id, status, created_at, decided_by, decided_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![r.id, r.org_id, r.project_id, r.user_id, r.status, r.created_at, r.decided_by, r.decided_at],
        )?;
        Ok(())
    }
    pub fn project_access_request_by_id(&mut self, id: &str) -> MiniResult<Option<ProjectAccessRequest>> {
        self.one(&format!("SELECT {COLS} FROM project_access_requests WHERE id = ?1"), [id], row)
    }
    pub fn project_access_request_pending(&mut self, project_id: &str, user_id: &str) -> MiniResult<Option<ProjectAccessRequest>> {
        self.one(
            &format!("SELECT {COLS} FROM project_access_requests WHERE project_id = ?1 AND user_id = ?2 AND status = 'pending'"),
            params![project_id, user_id],
            row,
        )
    }
    pub fn project_access_requests_pending_for_project(&mut self, project_id: &str) -> MiniResult<Vec<ProjectAccessRequest>> {
        self.many(
            &format!("SELECT {COLS} FROM project_access_requests WHERE project_id = ?1 AND status = 'pending' ORDER BY created_at, id"),
            [project_id],
            row,
        )
    }
    pub fn project_access_requests_pending_for_org(&mut self, org_id: &str) -> MiniResult<Vec<ProjectAccessRequest>> {
        self.many(
            &format!("SELECT {COLS} FROM project_access_requests WHERE org_id = ?1 AND status = 'pending' ORDER BY created_at, id"),
            [org_id],
            row,
        )
    }
    pub fn project_access_requests_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<ProjectAccessRequest>> {
        self.many(
            &format!("SELECT {COLS} FROM project_access_requests WHERE org_id = ?1 AND user_id = ?2 ORDER BY created_at DESC, id DESC LIMIT 200"),
            params![org_id, user_id],
            row,
        )
    }
    pub fn project_access_request_decide(&mut self, id: &str, status: &str, by: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE project_access_requests SET status = ?2, decided_by = ?3, decided_at = ?4 WHERE id = ?1 AND status = 'pending'",
            params![id, status, by, at],
        )? > 0)
    }
    pub fn project_access_request_withdraw(&mut self, id: &str, user_id: &str) -> MiniResult<bool> {
        Ok(self.exec(
            "DELETE FROM project_access_requests WHERE id = ?1 AND user_id = ?2 AND status = 'pending'",
            params![id, user_id],
        )? > 0)
    }
    pub fn access_notices_dismiss(&mut self, user_id: &str, scope_kind: &str, scope_id: &str, at: i64) -> MiniResult<usize> {
        self.exec(
            "UPDATE access_notices SET dismissed_at = ?4 WHERE user_id = ?1 AND scope_kind = ?2 AND scope_id = ?3 AND dismissed_at IS NULL",
            params![user_id, scope_kind, scope_id, at],
        )
        .map(|n| n as usize)
    }
    pub fn access_notices_dismissed(&mut self, user_id: &str) -> MiniResult<Vec<String>> {
        self.many("SELECT id FROM access_notices WHERE user_id = ?1 AND dismissed_at IS NOT NULL", [user_id], |r| r.get(0))
    }
}
