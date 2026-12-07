//! Storage seam of the shared compute pool (Prompt 53). Reached through `Tx::pool()`, so the rest of the portal's `Tx`
//! trait stays untouched; the SQLite implementation lives in `sqlite.rs` next to this file.

use mini_contract::MiniResult;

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

pub trait PoolTx {
    fn pool_insert(&mut self, p: &PoolRow) -> MiniResult<()>;
    fn pool_get(&mut self, id: &str) -> MiniResult<Option<PoolRow>>;
    fn pools_owned_by(&mut self, org_id: &str) -> MiniResult<Vec<PoolRow>>;
    fn fixture_pool_choices(&mut self, org: &str, limit: i64) -> MiniResult<Vec<(String, String)>>;
    fn pools_granted_to(&mut self, team_org_id: &str) -> MiniResult<Vec<PoolRow>>;
    fn pool_set_status(&mut self, id: &str, status: &str) -> MiniResult<()>;
    /// Increments and returns the pool's claim counter.
    fn pool_next_tick(&mut self, id: &str) -> MiniResult<i64>;
    /// The next admission number of the pool.
    fn pool_next_seq(&mut self, id: &str) -> MiniResult<i64>;

    fn grant_put(&mut self, g: &GrantRow) -> MiniResult<()>;
    fn grant_get(&mut self, pool_id: &str, team_org_id: &str) -> MiniResult<Option<GrantRow>>;
    fn grants_for_pool(&mut self, pool_id: &str) -> MiniResult<Vec<GrantRow>>;
    fn grant_delete(&mut self, pool_id: &str, team_org_id: &str) -> MiniResult<bool>;
    fn grant_serve(&mut self, pool_id: &str, team_org_id: &str, tick: i64) -> MiniResult<()>;

    fn runner_insert(&mut self, r: &RunnerRow) -> MiniResult<()>;
    fn runner_get(&mut self, id: &str) -> MiniResult<Option<RunnerRow>>;
    fn runner_by_token_hash(&mut self, hash: &str) -> MiniResult<Option<RunnerRow>>;
    fn runners_for_pool(&mut self, pool_id: &str) -> MiniResult<Vec<RunnerRow>>;
    fn runner_update(&mut self, r: &RunnerRow) -> MiniResult<()>;

    fn submission_receipt(&mut self, actor: &str, id: &str, now: i64) -> MiniResult<Option<SubmissionReceipt>>;
    fn closed_submission(&mut self, actor: &str, id: &str, now: i64) -> MiniResult<Option<ClosedSubmission>>;
    fn insert_closed_submission(&mut self, actor: &str, id: &str, closed: &ClosedSubmission, expires_at: i64) -> MiniResult<()>;
    fn prune_and_count_submission_receipts(&mut self, pool: &str, team: &str, actor: &str, now: i64) -> MiniResult<i64>;
    fn insert_submission_receipt(&mut self, actor: &str, id: &str, receipt: &SubmissionReceipt, expires_at: i64) -> MiniResult<()>;

    fn job_insert(&mut self, j: &JobRow) -> MiniResult<()>;
    fn job_get(&mut self, id: &str) -> MiniResult<Option<JobRow>>;
    fn job_update(&mut self, j: &JobRow) -> MiniResult<()>;
    /// A team's jobs in a pool (every pool when `None`), newest first, at most `limit`.
    fn jobs_for_team(&mut self, team_org_id: &str, pool_id: Option<&str>, limit: i64) -> MiniResult<Vec<JobRow>>;
    /// Every job of a pool in `state`, oldest admission first.
    fn jobs_in_state(&mut self, pool_id: &str, state: &str) -> MiniResult<Vec<JobRow>>;
    fn queued_count(&mut self, pool_id: &str) -> MiniResult<i64>;
    fn queued_before(&mut self, pool_id: &str, team_org_id: &str, seq: i64) -> MiniResult<i64>;
    /// Jobs of a team in a pool in `state`: how many.
    fn job_count(&mut self, pool_id: &str, team_org_id: &str, state: &str) -> MiniResult<i64>;
    /// Leased jobs whose lease ran out before `now`, across every pool.
    fn jobs_with_expired_lease(&mut self, now: i64) -> MiniResult<Vec<JobRow>>;
    /// The job a runner currently holds, if any.
    fn job_leased_by(&mut self, runner_id: &str) -> MiniResult<Option<JobRow>>;
    /// Runner identifiers only; never materializes another team’s job input or result.
    fn leased_runner_ids(&mut self, pool_id: &str) -> MiniResult<Vec<String>>;
}
