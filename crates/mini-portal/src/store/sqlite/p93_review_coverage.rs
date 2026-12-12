use super::SqliteTx;
use crate::model::MemberStatus;
use crate::perm::{self, Perm, Target};
use crate::store::{review_coverage::{CoverageScope, ReviewCoverage, ReviewCoverageTx}, Tx};
use mini_contract::{now_ms, MiniResult};
use serde_json::json;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS task_review_coverage(
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  from_user TEXT NOT NULL, to_user TEXT NOT NULL, request_id TEXT NOT NULL,
  workflow_revision TEXT NOT NULL, offered_task_revision TEXT NOT NULL,
  offered_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('offered','accepted','declined','withdrawn','completed')),
  UNIQUE(task_id,from_user,request_id)
);
CREATE INDEX IF NOT EXISTS task_review_coverage_open
    ON task_review_coverage(task_id,workflow_revision,expires_at)
    WHERE status IN ('offered','accepted');
"#;

const COLS: &str = "id,task_id,from_user,to_user,request_id,workflow_revision,offered_task_revision,offered_at,expires_at,status,accepted_task_revision";

fn row(r: &Row) -> rusqlite::Result<ReviewCoverage> {
    Ok(ReviewCoverage {
        id: r.get(0)?, task_id: r.get(1)?, from_user: r.get(2)?, to_user: r.get(3)?,
        request_id: r.get(4)?, workflow_revision: r.get(5)?, offered_task_revision: r.get(6)?,
        offered_at: r.get(7)?, expires_at: r.get(8)?, status: r.get(9)?, accepted_task_revision: r.get(10)?,
    })
}

impl ReviewCoverageTx for SqliteTx<'_> {
    fn insert_review_coverage(&mut self, r: &ReviewCoverage) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO task_review_coverage({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)"),
            params![r.id,r.task_id,r.from_user,r.to_user,r.request_id,r.workflow_revision,r.offered_task_revision,
                r.offered_at,r.expires_at,r.status,r.accepted_task_revision])?;
        Ok(())
    }
    fn review_coverage_by_request(&mut self, task: &str, from: &str, request: &str) -> MiniResult<Option<ReviewCoverage>> {
        self.one(&format!("SELECT {COLS} FROM task_review_coverage WHERE task_id=?1 AND from_user=?2 AND request_id=?3"),
            params![task,from,request], row)
    }
    fn review_coverage_by_id(&mut self, task: &str, id: &str) -> MiniResult<Option<ReviewCoverage>> {
        self.one(&format!("SELECT {COLS} FROM task_review_coverage WHERE task_id=?1 AND id=?2"), params![task,id], row)
    }
    fn finish_review_coverage(&mut self, task: &str, id: &str, status: &str, now: i64) -> MiniResult<bool> {
        Ok(self.exec("UPDATE task_review_coverage SET status=?3 WHERE task_id=?1 AND id=?2 AND expires_at>?4
            AND (status='offered' OR (?3='withdrawn' AND status='accepted' AND accepted_at IS NOT NULL))",
            params![task,id,status,now])? == 1)
    }
    fn reconcile_review_coverage_access(&mut self, scope: CoverageScope<'_>, user_id: &str) -> MiniResult<()> {
        let (limit, id) = match scope {
            CoverageScope::Org(id) => ("t.org_id=?3", Some(id)),
            CoverageScope::Workspace(id) => ("t.workspace_id=?3", Some(id)),
            CoverageScope::Project(id) => ("t.project_id=?3", Some(id)),
            CoverageScope::All => ("?3 IS NULL", None),
        };
        let now = now_ms();
        let rows: Vec<(String, String, String, String)> = self.many(&format!(
            "SELECT c.id,c.task_id,t.org_id,t.project_id FROM task_review_coverage c JOIN tasks t ON t.id=c.task_id
             WHERE c.to_user=?1 AND c.expires_at>?2 AND c.status IN ('offered','accepted')
             AND t.project_id IS NOT NULL AND {limit}"),
            params![user_id,now,id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
        if rows.is_empty() { return Ok(()); }
        let user = self.user_by_id(user_id)?;
        for (offer, task, org, project) in rows {
            if let Some(user) = user.as_ref() {
                if self.org_member(&org, user_id)?.is_some_and(|m| m.status == MemberStatus::Active)
                    && perm::can(self, user, Perm::WriteTasks, &Target::Project(project))? {
                    continue;
                }
            }
            if self.finish_review_coverage(&task, &offer, "withdrawn", now)? {
                crate::service::audit(self, Some(&org), None, "task.review.coverage.access_ended", "task", &task,
                    json!({"offerId":offer,"reason":"recipient_access_lost"}))?;
            }
        }
        Ok(())
    }
    fn open_review_coverage(&mut self, task: &str, workflow: &str, now: i64) -> MiniResult<Option<ReviewCoverage>> {
        self.one(&format!("SELECT {COLS} FROM task_review_coverage WHERE task_id=?1 AND workflow_revision=?2
            AND expires_at>?3 AND status IN ('offered','accepted') ORDER BY offered_at DESC,id LIMIT 1"),
            params![task,workflow,now], row)
    }
    fn latest_accepted_review_coverage(&mut self, task: &str, workflow: &str) -> MiniResult<Option<ReviewCoverage>> {
        self.one(&format!("SELECT {COLS} FROM task_review_coverage WHERE task_id=?1 AND workflow_revision=?2
            AND accepted_at IS NOT NULL ORDER BY accepted_at DESC,id LIMIT 1"), params![task,workflow], row)
    }
    fn accept_review_coverage(&mut self, task: &str, offer: &str, revision: &str, now: i64) -> MiniResult<bool> {
        Ok(self.exec("UPDATE task_review_coverage SET status='accepted',accepted_task_revision=?3,
            accepted_at=max(?4,(SELECT coalesce(max(accepted_at),0)+1 FROM task_review_coverage WHERE task_id=?1))
            WHERE task_id=?1 AND id=?2 AND status='offered' AND expires_at>?4",
            params![task,offer,revision,now])? == 1)
    }
    fn complete_review_coverage(&mut self, task: &str, id: &str) -> MiniResult<bool> {
        Ok(self.exec("UPDATE task_review_coverage SET status='completed' WHERE task_id=?1 AND id=?2
            AND status='accepted' AND accepted_at IS NOT NULL", params![task,id])? == 1)
    }
}
