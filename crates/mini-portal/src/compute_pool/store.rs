//! Storage seam of the shared compute pool (Prompt 53). Reached through `Tx::pool()`, so the rest of the portal's `Tx`
//! trait stays untouched; the SQLite implementation lives in `sqlite.rs` next to this file.


#[derive(Debug, Clone)]
pub struct PoolRow {
    pub id: String,
    /// The org that runs the pool: its admins manage runners, grants and draining.
    pub owner_org_id: String,
    pub name: String,
    /// `open` or `draining` (no new work is admitted while draining).
    pub status: String,
    /// Bound of the whole queue: the sum of every team's `max_queued` never exceeds it.
    pub max_queue: i64,
    pub lease_ms: i64,
    /// Counts claims, so "least recently served" is an order and not a clock reading.
    pub tick: i64,
    pub created_at: i64,
}

/// What one team (an org) may do with a pool.
#[derive(Debug, Clone)]
pub struct GrantRow {
    pub pool_id: String,
    pub team_org_id: String,
    pub max_concurrent: i64,
    pub max_queued: i64,
    /// Reference id of the terms this grant was made under (Prompt 51's work order, once it exists). Opaque here.
    pub terms_ref: Option<String>,
    pub last_served_tick: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct RunnerRow {
    pub id: String,
    pub pool_id: String,
    pub name: String,
    pub token_hash: String,
    /// `ready`, `draining` (finishing what it holds) or `drained` (holds nothing, takes nothing).
    pub status: String,
    pub kinds: Vec<String>,
    /// The job whose scratch space this runner has not yet attested as wiped. While set, it claims nothing.
    pub dirty_job_id: Option<String>,
    pub last_seen: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct JobRow {
    pub id: String,
    pub pool_id: String,
    pub team_org_id: String,
    pub submitted_by: String,
    pub kind: String,
    /// The approved input, as JSON text. Only the submitting team and the runner holding the lease ever read it.
    pub input: String,
    pub input_hash: String,
    /// `queued`, `held` (reviewed fixture only), `leased`, `done`, `failed` or `cancelled`.
    pub state: String,
    /// Admission order within the pool.
    pub seq: i64,
    pub runner_id: Option<String>,
    pub lease_hash: Option<String>,
    pub lease_expires_at: Option<i64>,
    pub attempts: i64,
    pub max_attempts: i64,
    pub result: Option<String>,
    pub error: Option<String>,
    pub cleaned_at: Option<i64>,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct SubmissionReceipt {
    pub pool_id: String,
    pub team_org_id: String,
    pub request_hash: String,
    pub job_id: String,
    pub admitted_at: i64,
}

pub struct ClosedSubmission {
    pub pool_id: String,
    pub team_org_id: String,
    pub closed_at: i64,
}
