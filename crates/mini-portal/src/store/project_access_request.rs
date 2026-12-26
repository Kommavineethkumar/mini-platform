//! Storage rows for a removed teammate asking to be let back into a project, and for putting away a removal notice they
//! have read. The SQLite implementation lives in `sqlite/project_access_request.rs`; `Tx` has this trait as a supertrait.

use serde::Serialize;

/// One request to be let back into a project. At most one is `pending` per person and project; a decided one stays as
/// history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAccessRequest {
    pub id: String,
    pub org_id: String,
    pub project_id: String,
    pub user_id: String,
    /// `pending`, `approved` or `denied`.
    pub status: String,
    pub created_at: i64,
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
}
