//! Storage rows for one project shared between two workspaces of an organisation (`service::project_shares`). The SQLite
//! implementation lives in `sqlite/project_shares.rs`.

/// One project offered to, or shared with, a second workspace. An offer names a person, not a workspace: the workspace is
/// theirs to choose when they accept. Ended, declined and withdrawn ones stay as history.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectShare {
    pub id: String,
    pub org_id: String,
    pub project_id: String,
    /// The workspace that takes part; `None` until the offer is accepted, and once that workspace is deleted.
    pub workspace_id: Option<String>,
    /// The most anyone from the other workspace may do: `member` (edit) or `viewer` (view).
    pub role: String,
    /// `offered`, `active`, `declined`, `withdrawn` or `ended`.
    pub status: String,
    pub note: String,
    pub offered_by: String,
    pub offered_to: String,
    pub created_at: i64,
    pub decided_at: Option<i64>,
    pub ended_by: Option<String>,
    pub ended_at: Option<i64>,
}

/// Someone who is in a project because their workspace takes part in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharePerson {
    pub share_id: String,
    pub workspace_name: String,
    pub user_id: String,
}

/// A shared project as one of the people taking part finds it: under their own workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharedIn {
    pub workspace_id: String,
    pub project_id: String,
    pub owner_workspace_id: String,
    pub owner_workspace_name: String,
}
