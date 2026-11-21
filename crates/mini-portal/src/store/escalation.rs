//! Storage rows and repository methods for blocked-job escalation (Prompt 59). The SQLite implementation lives in
//! `sqlite/p59_escalation.rs`; `Tx` has this trait as a supertrait so services reach it through `&mut dyn Tx`.
//!
//! The "work order" and its "pending decision" are the narrowest seam this feature needs: an id, the two teams
//! (workspaces), the kind of decision, and its deadline. Prompts 51/52/55 register their decisions through the service.

use mini_contract::MiniResult;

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

pub trait EscalationTx {
    fn esc_work_order(&mut self, org: &str, work_order: &str) -> MiniResult<Option<EscWorkOrder>>;
    fn esc_work_order_put(&mut self, w: &EscWorkOrder) -> MiniResult<()>;
    fn esc_decision(&mut self, id: &str) -> MiniResult<Option<EscDecision>>;
    fn esc_decision_by_ref(&mut self, org: &str, work_order: &str, decision_ref: &str) -> MiniResult<Option<EscDecision>>;
    fn esc_decision_insert(&mut self, d: &EscDecision) -> MiniResult<()>;
    /// Every decision of an org, newest first.
    fn esc_decisions(&mut self, org: &str) -> MiniResult<Vec<EscDecision>>;
    /// Pending decisions of an org whose deadline is at or before `now`.
    fn esc_due(&mut self, org: &str, now: i64) -> MiniResult<Vec<EscDecision>>;
    /// Orgs that have a pending decision at or past its deadline.
    fn esc_orgs_due(&mut self, now: i64) -> MiniResult<Vec<String>>;
    /// Creates the escalation of a pending decision. `false` when it already has one (or is resolved): the row is untouched.
    fn esc_escalate(&mut self, id: &str, user: Option<&str>, role: Option<&str>, reason: &str, at: i64) -> MiniResult<bool>;
    /// Hands an unacknowledged escalation to someone else (or nobody). `false` when it is resolved or acknowledged.
    fn esc_reroute(&mut self, id: &str, user: Option<&str>, role: Option<&str>, reason: &str) -> MiniResult<bool>;
    /// First acknowledgement wins. `false` when already acknowledged or resolved.
    fn esc_ack(&mut self, id: &str, by: &str, at: i64) -> MiniResult<bool>;
    /// Resolves a pending decision. `false` when it was already resolved: the row is untouched.
    fn esc_resolve(&mut self, id: &str, by: &str, at: i64, outcome: &str) -> MiniResult<bool>;
}
