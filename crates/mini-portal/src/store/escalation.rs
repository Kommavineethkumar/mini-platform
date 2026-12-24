//! Storage rows and repository methods for blocked-job escalation (Prompt 59). The SQLite implementation lives in
//! `sqlite/p59_escalation.rs`; `Tx` has this trait as a supertrait so services reach it through `&mut Tx<'_>`.
//!
//! The "work order" and its "pending decision" are the narrowest seam this feature needs: an id, the two teams
//! (workspaces), the kind of decision, and its deadline. Prompts 51/52/55 register their decisions through the service.


/// A work order as far as escalation is concerned: the two teams and who the deciding team named.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EscWorkOrder {
    pub org_id: String,
    pub work_order_id: String,
    pub requester_ws: String,
    pub decider_ws: String,
    pub primary_user: Option<String>,
    pub fallback_user: Option<String>,
    pub primary_away: bool,
    pub updated_by: String,
    pub updated_at: i64,
}

/// One pending decision on a work order, with the single escalation (if any) it produced.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EscDecision {
    pub id: String,
    pub org_id: String,
    pub work_order_id: String,
    /// The caller's own id for the decision (unique per work order), so registering twice is one decision.
    pub decision_ref: String,
    pub kind: String,
    pub deadline_at: i64,
    /// `pending` or `resolved`.
    pub status: String,
    pub created_at: i64,
    pub escalated_at: Option<i64>,
    pub route_user: Option<String>,
    /// `primary` or `fallback`.
    pub route_role: Option<String>,
    pub route_reason: Option<String>,
    pub route_count: i64,
    pub ack_by: Option<String>,
    pub ack_at: Option<i64>,
    pub resolved_by: Option<String>,
    pub resolved_at: Option<i64>,
    pub outcome: Option<String>,
}
