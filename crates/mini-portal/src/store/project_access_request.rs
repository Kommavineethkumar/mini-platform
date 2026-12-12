//! Storage rows for a removed teammate asking to be let back into a project, and for putting away a removal notice they
//! have read. The SQLite implementation lives in `sqlite/project_access_request.rs`; `Tx` has this trait as a supertrait.

use mini_contract::MiniResult;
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

pub trait ProjectAccessTx {
    fn project_access_request_insert(&mut self, r: &ProjectAccessRequest) -> MiniResult<()>;
    fn project_access_request_by_id(&mut self, id: &str) -> MiniResult<Option<ProjectAccessRequest>>;
    /// The person's pending request for this project, if any.
    fn project_access_request_pending(&mut self, project_id: &str, user_id: &str) -> MiniResult<Option<ProjectAccessRequest>>;
    /// Pending requests for one project, oldest first.
    fn project_access_requests_pending_for_project(&mut self, project_id: &str) -> MiniResult<Vec<ProjectAccessRequest>>;
    /// Pending requests across an org, oldest first.
    fn project_access_requests_pending_for_org(&mut self, org_id: &str) -> MiniResult<Vec<ProjectAccessRequest>>;
    /// The person's requests in an org, newest first (at most 200).
    fn project_access_requests_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<ProjectAccessRequest>>;
    /// Records the decision on a request that is still pending; `false` when it already had one.
    fn project_access_request_decide(&mut self, id: &str, status: &str, by: &str, at: i64) -> MiniResult<bool>;
    /// Removes the person's own request while it is still pending; `false` when it is not theirs or was decided.
    fn project_access_request_withdraw(&mut self, id: &str, user_id: &str) -> MiniResult<bool>;

    /// Marks every one of the person's notices about this project or workspace as put away; how many were marked.
    fn access_notices_dismiss(&mut self, user_id: &str, scope_kind: &str, scope_id: &str, at: i64) -> MiniResult<usize>;
    /// Ids of the person's notices they have put away.
    fn access_notices_dismissed(&mut self, user_id: &str) -> MiniResult<Vec<String>>;
}
