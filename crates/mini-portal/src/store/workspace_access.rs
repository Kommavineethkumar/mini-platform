//! Storage rows for a member's request to join a workspace they cannot see. The SQLite implementation lives in
//! `sqlite/workspace_access.rs`; `Tx` has this trait as a supertrait.

use mini_contract::MiniResult;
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

pub trait WorkspaceAccessTx {
    fn access_request_insert(&mut self, r: &WorkspaceAccessRequest) -> MiniResult<()>;
    fn access_request_by_id(&mut self, id: &str) -> MiniResult<Option<WorkspaceAccessRequest>>;
    /// The exact minimal receipt for a removed request, never included in an overview.
    fn access_withdrawal_receipt(&mut self, id: &str) -> MiniResult<Option<WorkspaceAccessRequest>>;
    /// The requester's latest withdrawal receipts in the org, newest first (at most 20).
    fn recent_access_withdrawals(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>>;
    /// The person's pending request for this workspace, if any.
    fn access_request_pending(&mut self, workspace_id: &str, user_id: &str) -> MiniResult<Option<WorkspaceAccessRequest>>;
    /// Pending requests for one workspace, oldest first.
    fn access_requests_pending_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>>;
    /// Pending requests across an org, oldest first.
    fn access_requests_pending_for_org(&mut self, org_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>>;
    /// The person's requests in an org, newest first (at most 200).
    fn access_requests_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<WorkspaceAccessRequest>>;
    /// Records the decision on a request that is still pending; `false` when it already had one.
    fn access_request_decide(&mut self, id: &str, status: &str, by: &str, at: i64) -> MiniResult<bool>;
    /// Removes the person's own request while it is still pending; `false` when it is not theirs or was decided.
    /// Records a receipt atomically with removal; the audit log holds the audit event separately.
    fn access_request_withdraw(&mut self, id: &str, user_id: &str, at: i64) -> MiniResult<bool>;
}
