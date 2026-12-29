//! SQLite side of [`ProjectShare`] (migration `project_shares`). The people themselves are ordinary rows of
//! `project_members`; `project_share_people` says which of those came through a share.

use super::SqliteTx;
use crate::store::project_shares::{ProjectShare, SharePerson, SharedIn};
use mini_contract::MiniResult;
use rusqlite::params;

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS project_shares(
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK(role IN ('member','viewer')),
  status TEXT NOT NULL CHECK(status IN ('offered','active','declined','withdrawn','ended')),
  note TEXT NOT NULL DEFAULT '',
  offered_by TEXT NOT NULL, offered_to TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, decided_at INTEGER, ended_by TEXT, ended_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_project_share ON project_shares(project_id, workspace_id) WHERE status='active';
CREATE UNIQUE INDEX IF NOT EXISTS one_open_project_share_offer ON project_shares(project_id, offered_to) WHERE status='offered';
CREATE INDEX IF NOT EXISTS project_shares_org ON project_shares(org_id, status);
CREATE INDEX IF NOT EXISTS project_shares_workspace ON project_shares(workspace_id, status);
CREATE TABLE IF NOT EXISTS project_share_people(
  share_id TEXT NOT NULL REFERENCES project_shares(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
  PRIMARY KEY(share_id, user_id));
CREATE INDEX IF NOT EXISTS project_share_people_user ON project_share_people(user_id);
"#;

const COLS: &str = "id, org_id, project_id, workspace_id, role, status, note, offered_by, offered_to, created_at, decided_at, ended_by, ended_at";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectShare> {
    Ok(ProjectShare {
        id: r.get(0)?,
        org_id: r.get(1)?,
        project_id: r.get(2)?,
        workspace_id: r.get(3)?,
        role: r.get(4)?,
        status: r.get(5)?,
        note: r.get(6)?,
        offered_by: r.get(7)?,
        offered_to: r.get(8)?,
        created_at: r.get(9)?,
        decided_at: r.get(10)?,
        ended_by: r.get(11)?,
        ended_at: r.get(12)?,
    })
}

impl SqliteTx<'_> {
    pub fn project_share_insert(&mut self, s: &ProjectShare) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO project_shares({COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)"),
            params![
                s.id, s.org_id, s.project_id, s.workspace_id, s.role, s.status, s.note, s.offered_by, s.offered_to,
                s.created_at, s.decided_at, s.ended_by, s.ended_at
            ],
        )?;
        Ok(())
    }
    /// Saves what a share can change: the workspace, the level, and where it stands.
    pub fn project_share_update(&mut self, s: &ProjectShare) -> MiniResult<()> {
        self.exec(
            "UPDATE project_shares SET workspace_id = ?2, role = ?3, status = ?4, decided_at = ?5, ended_by = ?6, ended_at = ?7 WHERE id = ?1",
            params![s.id, s.workspace_id, s.role, s.status, s.decided_at, s.ended_by, s.ended_at],
        )?;
        Ok(())
    }
    pub fn project_share_by_id(&mut self, id: &str) -> MiniResult<Option<ProjectShare>> {
        self.one(&format!("SELECT {COLS} FROM project_shares WHERE id = ?1"), [id], row)
    }
    /// A project's open offers and active shares, oldest first.
    pub fn project_shares_open(&mut self, project_id: &str) -> MiniResult<Vec<ProjectShare>> {
        self.many(
            &format!("SELECT {COLS} FROM project_shares WHERE project_id = ?1 AND status IN ('offered','active') ORDER BY created_at, id"),
            [project_id],
            row,
        )
    }
    /// The newest answer to an offer that was declined, for the people who made it.
    pub fn project_shares_declined(&mut self, project_id: &str, since: i64) -> MiniResult<Vec<ProjectShare>> {
        self.many(
            &format!(
                "SELECT {COLS} FROM project_shares WHERE project_id = ?1 AND status = 'declined' AND decided_at >= ?2 \
                 ORDER BY decided_at DESC, id LIMIT 5"
            ),
            params![project_id, since],
            row,
        )
    }
    pub fn project_share_offers_to(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<ProjectShare>> {
        self.many(
            &format!("SELECT {COLS} FROM project_shares WHERE org_id = ?1 AND offered_to = ?2 AND status = 'offered' ORDER BY created_at, id"),
            [org_id, user_id],
            row,
        )
    }
    pub fn project_share_offers_by(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<ProjectShare>> {
        self.many(
            &format!("SELECT {COLS} FROM project_shares WHERE org_id = ?1 AND offered_by = ?2 AND status = 'offered' ORDER BY created_at, id"),
            [org_id, user_id],
            row,
        )
    }
    pub fn project_shares_active_in_org(&mut self, org_id: &str) -> MiniResult<Vec<ProjectShare>> {
        self.many(
            &format!("SELECT {COLS} FROM project_shares WHERE org_id = ?1 AND status = 'active' ORDER BY created_at, id"),
            [org_id],
            row,
        )
    }
    pub fn project_shares_active_of(&mut self, workspace_id: &str) -> MiniResult<Vec<ProjectShare>> {
        self.many(
            &format!("SELECT {COLS} FROM project_shares WHERE workspace_id = ?1 AND status = 'active' ORDER BY created_at, id"),
            [workspace_id],
            row,
        )
    }
    pub fn project_share_person_add(&mut self, share_id: &str, user_id: &str, by: &str, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO project_share_people(share_id, user_id, added_by, added_at) VALUES (?1,?2,?3,?4) ON CONFLICT(share_id, user_id) DO NOTHING",
            params![share_id, user_id, by, at],
        )?;
        Ok(())
    }
    pub fn project_share_person_remove(&mut self, share_id: &str, user_id: &str) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM project_share_people WHERE share_id = ?1 AND user_id = ?2", [share_id, user_id])? > 0)
    }
    /// Everyone who is in the project through a share, with the workspace they come from.
    pub fn project_share_people(&mut self, project_id: &str) -> MiniResult<Vec<SharePerson>> {
        self.many(
            "SELECT s.id, w.name, sp.user_id FROM project_shares s \
             JOIN workspaces w ON w.id = s.workspace_id \
             JOIN project_share_people sp ON sp.share_id = s.id \
             JOIN project_members m ON m.project_id = s.project_id AND m.user_id = sp.user_id \
             WHERE s.project_id = ?1 AND s.status = 'active' ORDER BY s.created_at, sp.user_id",
            [project_id],
            |r| Ok(SharePerson { share_id: r.get(0)?, workspace_name: r.get(1)?, user_id: r.get(2)? }),
        )
    }
    /// Everyone whose name the project's own work already shows: its lead, and who has a task, wrote one, commented on
    /// one or posted an update.
    pub fn project_workers(&mut self, project_id: &str) -> MiniResult<Vec<String>> {
        self.many(
            "SELECT lead_user_id FROM projects WHERE id = ?1 AND lead_user_id IS NOT NULL \
             UNION SELECT created_by FROM tasks WHERE project_id = ?1 \
             UNION SELECT substr(assignee, 6) FROM tasks WHERE project_id = ?1 AND assignee LIKE 'user:%' \
             UNION SELECT c.author_id FROM task_comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = ?1 \
             UNION SELECT author_id FROM project_updates WHERE project_id = ?1",
            [project_id],
            |r| r.get(0),
        )
    }
    /// The projects of other workspaces that `user_id` takes part in through one of their own.
    pub fn projects_shared_in(&mut self, user_id: &str) -> MiniResult<Vec<SharedIn>> {
        self.many(
            "SELECT s.workspace_id, p.id, o.id, o.name FROM project_share_people sp \
             JOIN project_shares s ON s.id = sp.share_id AND s.status = 'active' \
             JOIN project_members m ON m.project_id = s.project_id AND m.user_id = sp.user_id \
             JOIN projects p ON p.id = s.project_id JOIN workspaces o ON o.id = p.workspace_id \
             WHERE sp.user_id = ?1 AND s.workspace_id IS NOT NULL ORDER BY p.name, p.id",
            [user_id],
            |r| Ok(SharedIn { workspace_id: r.get(0)?, project_id: r.get(1)?, owner_workspace_id: r.get(2)?, owner_workspace_name: r.get(3)? }),
        )
    }
}
