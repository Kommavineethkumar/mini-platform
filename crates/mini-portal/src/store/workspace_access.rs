//! Storage rows for a member's request to join a workspace they cannot see. The SQLite implementation lives in
//! `sqlite/workspace_access.rs`; `Tx` has this trait as a supertrait.

use serde::Serialize;

/// One request to join a workspace. At most one is `pending` per person and workspace; a decided one stays as history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceAccessRequest {
    pub id: String,
    pub org_id: String,
    pub workspace_id: String,
    pub user_id: String,
    /// `pending`, `approved`, `denied`, or `withdrawn` for an exact withdrawal receipt.
    pub status: String,
    pub created_at: i64,
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
}
