//! SQLite side of [`WorkspaceAccessTx`] (table `workspace_access_requests`; migration `workspace_access_requests`).

use super::SqliteTx;
use crate::store::workspace_access::{WorkspaceAccessRequest, WorkspaceAccessTx};
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS workspace_access_requests(
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')),
  created_at INTEGER NOT NULL,
  decided_by TEXT, decided_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_workspace_access_request
ON workspace_access_requests(workspace_id, user_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS workspace_access_requests_user ON workspace_access_requests(org_id, user_id, created_at);
"#;

pub(super) const WITHDRAWAL_RECEIPTS: &str = r#"
CREATE TABLE IF NOT EXISTS workspace_access_withdrawal_receipts(
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  withdrawn_at INTEGER NOT NULL);
"#;

const COLS: &str = "id, org_id, workspace_id, user_id, status, created_at, decided_by, decided_at";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceAccessRequest> {
    Ok(WorkspaceAccessRequest {
        id: r.get(0)?,
        org_id: r.get(1)?,
        workspace_id: r.get(2)?,
        user_id: r.get(3)?,
        status: r.get(4)?,
        created_at: r.get(5)?,
        decided_by: r.get(6)?,
        decided_at: r.get(7)?,
    })
}

impl WorkspaceAccessTx for SqliteTx<'_> {
    fn access_request_insert(&mut self, r: &WorkspaceAccessRequest) -> MiniResult<()> {
        self.exec(
            "INSERT INTO workspace_access_requests(id, org_id, workspace_id, user_id, status, created_at, decided_by, decided_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![r.id, r.org_id, r.workspace_id, r.user_id, r.status, r.created_at, r.decided_by, r.decided_at],
        )?;
        Ok(())
    }
    fn access_request_by_id(&mut self, id: &str) -> MiniResult<Option<WorkspaceAccessRequest>> {
        self.one(&format!("SELECT {COLS} FROM workspace_access_requests WHERE id = ?1"), [id], row)
    }
    fn access_withdrawal_receipt(&mut self, id: &str) -> MiniResult<Option<WorkspaceAccessRequest>> {
        self.one(
            "SELECT id, org_id, workspace_id, user_id, 'withdrawn', created_at, NULL, withdrawn_at FROM workspace_access_withdrawal_receipts WHERE id = ?1",
            [id],
            row,
        )
    }
    fn recent_access_withdrawals(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>> {
        self.many(
            "SELECT id, org_id, workspace_id, user_id, 'withdrawn', created_at, NULL, withdrawn_at
             FROM workspace_access_withdrawal_receipts WHERE org_id = ?1 AND user_id = ?2
             ORDER BY withdrawn_at DESC, id DESC LIMIT 20",
            params![org_id, user_id],
            row,
        )
    }
    fn access_request_pending(&mut self, workspace_id: &str, user_id: &str) -> MiniResult<Option<WorkspaceAccessRequest>> {
        self.one(
            &format!("SELECT {COLS} FROM workspace_access_requests WHERE workspace_id = ?1 AND user_id = ?2 AND status = 'pending'"),
            params![workspace_id, user_id],
            row,
        )
    }
    fn access_requests_pending_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>> {
        self.many(
            &format!("SELECT {COLS} FROM workspace_access_requests WHERE workspace_id = ?1 AND status = 'pending' ORDER BY created_at, id"),
            [workspace_id],
            row,
        )
    }
    fn access_requests_pending_for_org(&mut self, org_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>> {
        self.many(
            &format!("SELECT {COLS} FROM workspace_access_requests WHERE org_id = ?1 AND status = 'pending' ORDER BY created_at, id"),
            [org_id],
            row,
        )
    }
    fn access_requests_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>> {
        self.many(
            &format!("SELECT {COLS} FROM workspace_access_requests WHERE org_id = ?1 AND user_id = ?2 ORDER BY created_at DESC, id DESC LIMIT 200"),
            params![org_id, user_id],
            row,
        )
    }
    fn access_request_decide(&mut self, id: &str, status: &str, by: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE workspace_access_requests SET status = ?2, decided_by = ?3, decided_at = ?4 WHERE id = ?1 AND status = 'pending'",
            params![id, status, by, at],
        )? > 0)
    }
    fn access_request_withdraw(&mut self, id: &str, user_id: &str, at: i64) -> MiniResult<bool> {
        if self.exec(
            "INSERT INTO workspace_access_withdrawal_receipts(id,org_id,workspace_id,user_id,created_at,withdrawn_at)
             SELECT id,org_id,workspace_id,user_id,created_at,?3 FROM workspace_access_requests
             WHERE id = ?1 AND user_id = ?2 AND status = 'pending'",
            params![id, user_id, at],
        )? == 0 {
            return Ok(false);
        }
        Ok(self.exec(
            "DELETE FROM workspace_access_requests WHERE id = ?1 AND user_id = ?2 AND status = 'pending'",
            params![id, user_id],
        )? > 0)
    }
}
