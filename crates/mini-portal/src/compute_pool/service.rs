//! Pool, grant, runner and job operations. Every function runs inside one write transaction, so a claim, a lease
//! expiry or an admission check never sees a half-applied change.

use super::store::{GrantRow, JobRow, PoolRow, RunnerRow};
use super::{accepts, job_view, runner_view, validate_input, KINDS, MAX_RESULT_BYTES, REFUSED};
use crate::model::User;
use crate::perm::{self, Perm, Target};
use crate::scan::sha256_hex;
use crate::service::{audit, find_org, hash_token, random_token};
use crate::store::Tx;
use mini_contract::{new_id, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

const DEFAULT_MAX_QUEUE: i64 = 20;
const MAX_QUEUE_LIMIT: i64 = 1000;
const MIN_LEASE_MS: i64 = 500;
const MAX_LEASE_MS: i64 = 3_600_000;
const DEFAULT_LEASE_MS: i64 = 60_000;
const MAX_ATTEMPTS: i64 = 2;

fn clean_name(raw: &str, what: &str) -> MiniResult<String> {
    let n = raw.trim();
    if n.is_empty() || n.chars().count() > 80 {
        return Err(MiniError::invalid(format!("{what} must be 1 to 80 characters.")));
    }
    Ok(n.to_string())
}

fn pool_of(tx: &mut Tx<'_>, id: &str) -> MiniResult<PoolRow> {
    tx.pool().pool_get(id)?.ok_or_else(|| MiniError::not_found("Pool not found."))
}

/// The pool, for someone who runs it (an admin of the org that owns it).
fn owned_pool(tx: &mut Tx<'_>, user: &User, pool_id: &str) -> MiniResult<PoolRow> {
    let pool = pool_of(tx, pool_id)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(pool.owner_org_id.clone()))?;
    Ok(pool)
}

/// The pool and grant of a team member who may use it. Anything else is "not found", so a team learns nothing of pools
/// it has no grant on.
fn granted_pool(tx: &mut Tx<'_>, user: &User, team_org_id: &str, pool_id: &str) -> MiniResult<(PoolRow, GrantRow)> {
    perm::require(tx, user, Perm::UseGateway, &Target::Org(team_org_id.to_string()))?;
    let missing = || MiniError::not_found("Pool not found.");
    let pool = tx.pool().pool_get(pool_id)?.ok_or_else(missing)?;
    let grant = tx.pool().grant_get(pool_id, team_org_id)?.ok_or_else(missing)?;
    Ok((pool, grant))
}

/// Read only: validate the same organizational pool grant that admission will later need.
pub(crate) fn review_local_fixture_pool(tx: &mut Tx<'_>, user: &User, org: &str, pool_id: &str) -> MiniResult<(PoolRow, GrantRow)> {
    let (pool, grant) = granted_pool(tx, user, org, pool_id)?;
    if pool.owner_org_id != org { return Err(MiniError::not_found("Local fixture pool not found.")); }
    if pool.status != "open" {
        return Err(MiniError::new(ErrorCode::Conflict, "This pool is not accepting new work."));
    }
    Ok((pool, grant))
}

// ---------------------------------------------------------------- pools and grants

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PoolIn {
    pub name: String,
    #[serde(default)]
    pub max_queue: Option<i64>,
    #[serde(default)]
    pub lease_ms: Option<i64>,
}

pub fn create_pool(tx: &mut Tx<'_>, user: &User, org_key: &str, input: PoolIn, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let max_queue = input.max_queue.unwrap_or(DEFAULT_MAX_QUEUE);
    let lease_ms = input.lease_ms.unwrap_or(DEFAULT_LEASE_MS);
    if !(1..=MAX_QUEUE_LIMIT).contains(&max_queue) {
        return Err(MiniError::invalid(format!("maxQueue must be between 1 and {MAX_QUEUE_LIMIT}.")));
    }
    if !(MIN_LEASE_MS..=MAX_LEASE_MS).contains(&lease_ms) {
        return Err(MiniError::invalid(format!("leaseMs must be between {MIN_LEASE_MS} and {MAX_LEASE_MS}.")));
    }
    let pool = PoolRow { id: new_id("pool"), owner_org_id: org.id.clone(), name: clean_name(&input.name, "name")?, status: "open".into(), max_queue, lease_ms, tick: 0, created_at: now };
    tx.pool().pool_insert(&pool)?;
    audit(tx, Some(&org.id), Some(user), "compute.pool.create", "compute_pool", &pool.id, json!({"name": pool.name, "maxQueue": max_queue}))?;
    Ok(json!({"pool": pool_json(&pool)}))
}

fn pool_json(p: &PoolRow) -> Value {
    json!({"id": p.id, "name": p.name, "status": p.status, "maxQueue": p.max_queue, "leaseMs": p.lease_ms, "accepts": KINDS.iter().map(|(k, d)| json!({"kind": k, "does": d})).collect::<Vec<_>>(), "refuses": REFUSED})
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrantIn {
    /// The team's org, by id or slug.
    pub team: String,
    pub max_concurrent: i64,
    pub max_queued: i64,
    /// The terms the pool owner and the team agreed to (an id from the agent work order once Prompt 51 lands). Opaque here.
    #[serde(default)]
    pub terms_ref: Option<String>,
}

pub fn put_grant(tx: &mut Tx<'_>, user: &User, pool_id: &str, input: GrantIn, now: i64) -> MiniResult<Value> {
    let pool = owned_pool(tx, user, pool_id)?;
    let team = find_org(tx, &input.team)?;
    if !(1..=32).contains(&input.max_concurrent) {
        return Err(MiniError::invalid("maxConcurrent must be between 1 and 32."));
    }
    if input.max_queued < 1 || input.max_queued > pool.max_queue {
        return Err(MiniError::invalid(format!("maxQueued must be between 1 and the pool's queue bound ({}).", pool.max_queue)));
    }
    // The shares add up to at most the bound: whatever one team does, the others' shares stay free.
    let others: i64 = tx.pool().grants_for_pool(&pool.id)?.iter().filter(|g| g.team_org_id != team.id).map(|g| g.max_queued).sum();
    if others + input.max_queued > pool.max_queue {
        return Err(MiniError::new(ErrorCode::Conflict, format!("The queue shares would add up to {} but the pool holds {}.", others + input.max_queued, pool.max_queue)));
    }
    let terms_ref = input.terms_ref.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
    let grant = GrantRow { pool_id: pool.id.clone(), team_org_id: team.id.clone(), max_concurrent: input.max_concurrent, max_queued: input.max_queued, terms_ref, last_served_tick: 0, created_at: now };
    tx.pool().grant_put(&grant)?;
    audit(tx, Some(&pool.owner_org_id), Some(user), "compute.grant.put", "compute_pool", &pool.id, json!({"team": team.id, "maxConcurrent": grant.max_concurrent, "maxQueued": grant.max_queued, "termsRef": grant.terms_ref}))?;
    Ok(json!({"ok": true, "team": {"id": team.id, "name": team.name}, "maxConcurrent": grant.max_concurrent, "maxQueued": grant.max_queued}))
}

/// Takes a team's grant away: its queued jobs are cancelled, a job already running finishes.
pub fn remove_grant(tx: &mut Tx<'_>, user: &User, pool_id: &str, team_key: &str, now: i64) -> MiniResult<Value> {
    let pool = owned_pool(tx, user, pool_id)?;
    let team = find_org(tx, team_key)?;
    if !tx.pool().grant_delete(&pool.id, &team.id)? {
        return Err(MiniError::not_found("That team has no grant on this pool."));
    }
    let mut cancelled = 0;
    for state in ["queued", "held"] {
        for mut j in tx.pool().jobs_in_state(&pool.id, state)? {
            if j.team_org_id == team.id {
                j.state = "cancelled".into();
                j.error = Some("grant_removed".into());
                j.finished_at = Some(now);
                tx.pool().job_update(&j)?;
                cancelled += 1;
            }
        }
    }
    audit(tx, Some(&pool.owner_org_id), Some(user), "compute.grant.remove", "compute_pool", &pool.id, json!({"team": team.id, "cancelled": cancelled}))?;
    Ok(json!({"ok": true, "cancelled": cancelled}))
}

/// `open` or `draining`. A draining pool admits nothing new; what is queued is still served.
pub fn set_pool_status(tx: &mut Tx<'_>, user: &User, pool_id: &str, status: &str) -> MiniResult<Value> {
    let pool = owned_pool(tx, user, pool_id)?;
    if !matches!(status, "open" | "draining") {
        return Err(MiniError::invalid("status must be open or draining."));
    }
    tx.pool().pool_set_status(&pool.id, status)?;
    audit(tx, Some(&pool.owner_org_id), Some(user), "compute.pool.status", "compute_pool", &pool.id, json!({"status": status}))?;
    Ok(json!({"ok": true, "status": status}))
}

fn counts(tx: &mut Tx<'_>, pool_id: &str, team_id: &str) -> MiniResult<Value> {
    let p = tx.pool();
    Ok(json!({"queued": p.job_count(pool_id, team_id, "queued")?, "running": p.job_count(pool_id, team_id, "leased")?, "done": p.job_count(pool_id, team_id, "done")?, "failed": p.job_count(pool_id, team_id, "failed")?}))
}

/// What an org sees: the pools it runs (admins only: grants with counts per team, runners) and the pools it was given
/// (its own share and counts, the pool's queue depth and runners). Never another team's jobs, inputs or results.
pub fn list_pools(tx: &mut Tx<'_>, user: &User, org_key: &str, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut owned = Vec::new();
    if perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))? {
        for pool in tx.pool().pools_owned_by(&org.id)? {
            let mut teams = Vec::new();
            for g in tx.pool().grants_for_pool(&pool.id)? {
                let name = tx.org_by_id(&g.team_org_id)?.map(|o| o.name).unwrap_or_default();
                teams.push(json!({"id": g.team_org_id, "name": name, "maxConcurrent": g.max_concurrent, "maxQueued": g.max_queued, "termsRef": g.terms_ref, "counts": counts(tx, &pool.id, &g.team_org_id)?}));
            }
            let runners: Vec<Value> = tx.pool().runners_for_pool(&pool.id)?.iter().map(|r| runner_view(r, now, pool.lease_ms)).collect();
            let mut v = pool_json(&pool);
            v["teams"] = json!(teams);
            v["runners"] = json!(runners);
            v["queued"] = json!(tx.pool().queued_count(&pool.id)?);
            owned.push(v);
        }
    }
    let mut granted = Vec::new();
    for pool in tx.pool().pools_granted_to(&org.id)? {
        let Some(g) = tx.pool().grant_get(&pool.id, &org.id)? else { continue };
        let runners: Vec<Value> = tx
            .pool()
            .runners_for_pool(&pool.id)?
            .iter()
            .map(|r| json!({"name": r.name, "status": r.status, "kinds": r.kinds, "online": now - r.last_seen <= pool.lease_ms.saturating_mul(2)}))
            .collect();
        let owner = tx.org_by_id(&pool.owner_org_id)?.map(|o| o.name).unwrap_or_default();
        let mut v = pool_json(&pool);
        v["owner"] = json!(owner);
        v["queueDepth"] = json!(tx.pool().queued_count(&pool.id)?);
        v["share"] = json!({"maxConcurrent": g.max_concurrent, "maxQueued": g.max_queued, "counts": counts(tx, &pool.id, &org.id)?});
        v["runners"] = json!(runners);
        granted.push(v);
    }
    Ok(json!({"owned": owned, "granted": granted}))
}

// ---------------------------------------------------------------- runners (owner side)

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunnerIn {
    pub name: String,
    #[serde(default)]
    pub kinds: Option<Vec<String>>,
}

fn checked_kinds(kinds: Option<Vec<String>>) -> MiniResult<Vec<String>> {
    let kinds = kinds.unwrap_or_else(|| KINDS.iter().map(|(k, _)| k.to_string()).collect());
    if kinds.is_empty() {
        return Err(MiniError::invalid("A runner must accept at least one kind of job."));
    }
    for k in &kinds {
        validate_kind(k)?;
    }
    let mut seen = Vec::new();
    for k in kinds {
        if !seen.contains(&k) {
            seen.push(k);
        }
    }
    Ok(seen)
}

fn validate_kind(kind: &str) -> MiniResult<()> {
    if KINDS.iter().any(|(k, _)| *k == kind) {
        return Ok(());
    }
    Err(MiniError::invalid(format!("A pool runner takes structured data jobs and the mock provider only; it never takes {}.", REFUSED.join(", "))))
}

/// Registers a runner and returns its token once. The token is the runner's only credential and opens nothing but this
/// pool's claim, lease and clean-up calls.
pub fn register_runner(tx: &mut Tx<'_>, user: &User, pool_id: &str, input: RunnerIn, now: i64) -> MiniResult<Value> {
    let pool = owned_pool(tx, user, pool_id)?;
    let token = format!("mrt_{}", random_token());
    let runner = RunnerRow { id: new_id("run"), pool_id: pool.id.clone(), name: clean_name(&input.name, "name")?, token_hash: hash_token(&token), status: "ready".into(), kinds: checked_kinds(input.kinds)?, dirty_job_id: None, last_seen: now, created_at: now };
    tx.pool().runner_insert(&runner)?;
    audit(tx, Some(&pool.owner_org_id), Some(user), "compute.runner.register", "compute_runner", &runner.id, json!({"name": runner.name, "kinds": runner.kinds}))?;
    let mut v = runner_view(&runner, now, pool.lease_ms);
    v["token"] = json!(token);
    Ok(json!({"runner": v}))
}

pub fn drain_runner_as_owner(tx: &mut Tx<'_>, user: &User, pool_id: &str, runner_id: &str, now: i64) -> MiniResult<Value> {
    let pool = owned_pool(tx, user, pool_id)?;
    let mut runner = tx.pool().runner_get(runner_id)?.filter(|r| r.pool_id == pool.id).ok_or_else(|| MiniError::not_found("Runner not found."))?;
    start_drain(tx, &mut runner)?;
    audit(tx, Some(&pool.owner_org_id), Some(user), "compute.runner.drain", "compute_runner", &runner.id, json!({"status": runner.status}))?;
    Ok(json!({"runner": runner_view(&runner, now, pool.lease_ms)}))
}

/// A draining runner takes nothing new and is `drained` once it holds no job.
fn start_drain(tx: &mut Tx<'_>, runner: &mut RunnerRow) -> MiniResult<()> {
    if runner.status == "ready" {
        runner.status = "draining".into();
    }
    settle(tx, runner)?;
    tx.pool().runner_update(runner)
}

fn settle(tx: &mut Tx<'_>, runner: &mut RunnerRow) -> MiniResult<()> {
    if runner.status == "draining" && tx.pool().job_leased_by(&runner.id)?.is_none() {
        runner.status = "drained".into();
    }
    Ok(())
}

// ---------------------------------------------------------------- jobs (team side)

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JobIn {
    pub kind: String,
    pub input: Value,
}

/// Admits a job to the team's share of the queue, or says why not. A refusal for a full share is `429` with a retry hint:
/// the team waits on its own jobs, never on another team's.
pub fn submit(tx: &mut Tx<'_>, user: &User, org_key: &str, pool_id: &str, input: JobIn, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let (pool, grant) = granted_pool(tx, user, &org.id, pool_id)?;
    expire_leases(tx, now)?;
    let job = enqueue_job(tx, user, &pool, &grant, input, now, MAX_ATTEMPTS)?;
    audit(tx, Some(&org.id), Some(user), "compute.job.submit", "compute_job", &job.id, json!({"pool": pool.id, "kind": job.kind, "inputHash": job.input_hash}))?;
    team_job_view(tx, &job, now).map(|v| json!({"job": v}))
}

const SUBMISSION_NEW_MS: i64 = 10 * 60_000;
const SUBMISSION_SKEW_MS: i64 = 2 * 60_000;
const SUBMISSION_RETENTION_MS: i64 = 7 * 86_400_000;
const SUBMISSION_MAX_PER_ACTOR: i64 = 256;

fn submission_issued_at(id: &str, now: i64) -> MiniResult<i64> {
    let bad = || MiniError::invalid("Invalid compute submission ID.");
    let (time, nonce) = id.split_once('-').ok_or_else(bad)?;
    if time.len() != 13 || !time.bytes().all(|b| b.is_ascii_digit()) || nonce.len() != 32
        || !nonce.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(bad());
    }
    let issued: i64 = time.parse().map_err(|_| bad())?;
    if issued > now + SUBMISSION_SKEW_MS {
        return Err(MiniError::invalid("The submission time is ahead of Portal. Check the device clock."));
    }
    Ok(issued)
}

fn admitted_receipt(pool: &str, id: &str, row: &super::store::SubmissionReceipt) -> Value {
    json!({"receiptVersion": 1, "state": "admitted", "poolId": pool, "submissionId": id,
           "jobId": row.job_id, "admittedAt": row.admitted_at})
}

fn closed_receipt(pool: &str, id: &str, closed: &super::store::ClosedSubmission) -> Value {
    json!({"receiptVersion": 1, "state": "closed_without_admission", "poolId": pool,
           "submissionId": id, "closedAt": closed.closed_at})
}

/// Close an unadmitted ID atomically with respect to submit. Replays of an admitted ID only return
/// its original receipt. The closure persists across a clock correction or a delayed transport retry.
pub fn close_submission(tx: &mut Tx<'_>, user: &User, org_key: &str, pool_id: &str, id: &str, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let (pool, grant) = granted_pool(tx, user, &org.id, pool_id)?;
    let issued = submission_issued_at(id, now)?;
    let mismatch = || MiniError::new(ErrorCode::Conflict, "This submission ID already belongs to another scope.");
    if let Some(row) = tx.pool().submission_receipt(&user.id, id, now)? {
        if row.pool_id != pool.id || row.team_org_id != grant.team_org_id { return Err(mismatch()); }
        return Ok(admitted_receipt(&pool.id, id, &row));
    }
    if let Some(closed) = tx.pool().closed_submission(&user.id, id, now)? {
        if closed.pool_id != pool.id || closed.team_org_id != grant.team_org_id { return Err(mismatch()); }
        return Ok(closed_receipt(&pool.id, id, &closed));
    }
    if issued + SUBMISSION_NEW_MS > now || issued + SUBMISSION_RETENTION_MS <= now {
        return Err(MiniError::new(ErrorCode::Conflict, "Only a submission past its retry window and within its receipt window can be closed."));
    }
    if tx.pool().prune_and_count_submission_receipts(&pool.id, &grant.team_org_id, &user.id, now)? >= SUBMISSION_MAX_PER_ACTOR {
        return Err(MiniError::new(ErrorCode::RateLimited, "Too many recent submissions to verify in this pool."));
    }
    let closed = super::store::ClosedSubmission { pool_id: pool.id.clone(), team_org_id: grant.team_org_id, closed_at: now };
    tx.pool().insert_closed_submission(&user.id, id, &closed, issued + SUBMISSION_RETENTION_MS)?;
    Ok(closed_receipt(&pool.id, id, &closed))
}

/// Read the admission evidence, not live job state; this path does not expire leases or enqueue.
pub fn check_submission(tx: &mut Tx<'_>, user: &User, org_key: &str, pool_id: &str, id: &str, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let (pool, grant) = granted_pool(tx, user, &org.id, pool_id)?;
    let issued = submission_issued_at(id, now)?;
    if let Some(row) = tx.pool().submission_receipt(&user.id, id, now)? {
        if row.pool_id == pool.id && row.team_org_id == grant.team_org_id {
            return Ok(admitted_receipt(&pool.id, id, &row));
        }
        return Ok(json!({"receiptVersion": 1, "state": "unconfirmed", "poolId": pool.id, "submissionId": id}));
    }
    if let Some(closed) = tx.pool().closed_submission(&user.id, id, now)? {
        if closed.pool_id == pool.id && closed.team_org_id == grant.team_org_id {
            return Ok(closed_receipt(&pool.id, id, &closed));
        }
        return Ok(json!({"receiptVersion": 1, "state": "unconfirmed", "poolId": pool.id, "submissionId": id}));
    }
    let expired = issued + SUBMISSION_RETENTION_MS <= now;
    let mut value = json!({"receiptVersion": 1, "state": if expired { "expired" } else { "unconfirmed" },
                           "poolId": pool.id, "submissionId": id});
    if !expired && issued + SUBMISSION_NEW_MS <= now { value["canClose"] = json!(true); }
    Ok(value)
}

/// One numeric-only opt-in admission. Scope, fingerprint, job and receipt share the same write transaction.
pub fn submit_with_receipt(tx: &mut Tx<'_>, user: &User, org_key: &str, pool_id: &str, id: &str, input: JobIn, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let (pool, grant) = granted_pool(tx, user, &org.id, pool_id)?;
    let issued = submission_issued_at(id, now)?;
    if input.kind != "data.summarize" {
        return Err(MiniError::invalid("Exact submission recovery currently supports numeric summaries only."));
    }
    validate_input(&input.kind, &input.input)?;
    let mut envelope = json!({"kind": input.kind, "input": input.input});
    envelope.sort_all_objects();
    let fingerprint = sha256_hex(envelope.to_string().as_bytes());
    if let Some(row) = tx.pool().submission_receipt(&user.id, id, now)? {
        if row.pool_id != pool.id || row.team_org_id != grant.team_org_id || row.request_hash != fingerprint {
            return Err(MiniError::new(ErrorCode::Conflict, "This submission ID already belongs to another scope or different input."));
        }
        return Ok(admitted_receipt(&pool.id, id, &row));
    }
    if tx.pool().closed_submission(&user.id, id, now)?.is_some() {
        return Err(MiniError::new(ErrorCode::Conflict, "This submission ID is closed."));
    }
    // After receipts expire, a former ID can never become a new job just because its receipt was pruned.
    if issued + SUBMISSION_NEW_MS <= now {
        return Err(MiniError::new(ErrorCode::Conflict, "This submission is too old to admit. Check its outcome before preparing another."));
    }
    if tx.pool().prune_and_count_submission_receipts(&pool.id, &grant.team_org_id, &user.id, now)? >= SUBMISSION_MAX_PER_ACTOR {
        return Err(MiniError::new(ErrorCode::RateLimited, "Too many recent submissions to verify in this pool."));
    }
    expire_leases(tx, now)?;
    let job = enqueue_job(tx, user, &pool, &grant, input, now, MAX_ATTEMPTS)?;
    let row = super::store::SubmissionReceipt {
        pool_id: pool.id.clone(), team_org_id: grant.team_org_id.clone(), request_hash: fingerprint,
        job_id: job.id.clone(), admitted_at: job.created_at,
    };
    tx.pool().insert_submission_receipt(&user.id, id, &row, issued + SUBMISSION_RETENTION_MS)?;
    audit(tx, Some(&org.id), Some(user), "compute.job.submit", "compute_job", &job.id, json!({"pool": pool.id, "kind": job.kind, "inputHash": job.input_hash}))?;
    Ok(admitted_receipt(&pool.id, id, &row))
}

pub(crate) fn enqueue_job(
    tx: &mut Tx<'_>, user: &User, pool: &PoolRow, grant: &GrantRow, input: JobIn, now: i64, max_attempts: i64,
) -> MiniResult<JobRow> {
    if pool.status != "open" {
        return Err(MiniError::new(ErrorCode::Conflict, "This pool is draining and takes no new work."));
    }
    validate_input(&input.kind, &input.input)?;
    check_queue_room(tx, pool, grant)?;
    let text = input.input.to_string();
    let job = JobRow {
        id: new_id("job"), pool_id: pool.id.clone(), team_org_id: grant.team_org_id.clone(), submitted_by: user.id.clone(), kind: input.kind, input_hash: sha256_hex(text.as_bytes()), input: text,
        state: "queued".into(), seq: tx.pool().pool_next_seq(&pool.id)?, runner_id: None, lease_hash: None, lease_expires_at: None, attempts: 0, max_attempts,
        result: None, error: None, cleaned_at: None, created_at: now, started_at: None, finished_at: None,
    };
    tx.pool().job_insert(&job)?;
    Ok(job)
}

pub(crate) fn check_queue_room(tx: &mut Tx<'_>, pool: &PoolRow, grant: &GrantRow) -> MiniResult<()> {
    let mine = tx.pool().job_count(&pool.id, &grant.team_org_id, "queued")?;
    let total = tx.pool().queued_count(&pool.id)?;
    if mine >= grant.max_queued || total >= pool.max_queue {
        return Err(MiniError::new(ErrorCode::RateLimited, "Your team's share of this pool's queue is full. Try again when one of your jobs has started.")
            .with_detail(json!({"retryAfterMs": 2000, "queued": mine, "maxQueued": grant.max_queued})));
    }
    Ok(())
}

struct QueueReadiness {
    grant_limit_reached: bool,
    recent_within_ms: i64,
    runners: Vec<RunnerRow>,
    leased_runners: HashSet<String>,
}

impl QueueReadiness {
    fn load(tx: &mut Tx<'_>, pool: &str, team: &str) -> MiniResult<Self> {
        let row = pool_of(tx, pool)?;
        let grant_limit_reached = if let Some(grant) = tx.pool().grant_get(pool, team)? {
            tx.pool().job_count(pool, team, "leased")? >= grant.max_concurrent
        } else { false };
        Ok(Self {
            grant_limit_reached,
            recent_within_ms: row.lease_ms.saturating_mul(2),
            runners: tx.pool().runners_for_pool(pool)?,
            leased_runners: tx.pool().leased_runner_ids(pool)?.into_iter().collect(),
        })
    }

    fn reason(&self, kind: &str, now: i64) -> &'static str {
        if self.grant_limit_reached { return "team_limit"; }
        let compatible = |r: &&RunnerRow| r.status == "ready" && r.kinds.iter().any(|k| k == kind);
        if !self.runners.iter().any(|r| compatible(&r)) { return "no_eligible_runner"; }
        let mut recent = self.runners.iter().filter(compatible)
            .filter(|r| now.saturating_sub(r.last_seen) <= self.recent_within_ms).peekable();
        if recent.peek().is_none() { return "no_recent_runner"; }
        let mut all_dirty = true;
        for runner in recent {
            // A claimed runner is marked dirty immediately, before its job finishes.
            if self.leased_runners.contains(&runner.id) {
                all_dirty = false;
            } else if runner.dirty_job_id.is_none() {
                return "awaiting_claim";
            }
        }
        if all_dirty { "runner_cleanup" } else { "runners_in_use" }
    }
}

fn team_job_view(tx: &mut Tx<'_>, j: &JobRow, now: i64) -> MiniResult<Value> {
    team_job_view_cached(tx, j, now, &mut HashMap::new())
}

fn team_job_view_cached(
    tx: &mut Tx<'_>, j: &JobRow, now: i64, cached: &mut HashMap<String, QueueReadiness>,
) -> MiniResult<Value> {
    if j.state != "queued" { return Ok(job_view(j, 0, None)); }
    let ahead = tx.pool().queued_before(&j.pool_id, &j.team_org_id, j.seq)?;
    let readiness = match cached.entry(j.pool_id.clone()) {
        std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
        std::collections::hash_map::Entry::Vacant(e) => e.insert(QueueReadiness::load(tx, &j.pool_id, &j.team_org_id)?),
    };
    let supports = readiness.runners.iter().any(|r| r.status == "ready" && r.kinds.contains(&j.kind));
    let mut view = job_view(j, ahead, (!supports).then_some("no_eligible_runner"));
    view["waitDetail"] = json!(readiness.reason(&j.kind, now));
    Ok(view)
}

fn team_job(tx: &mut Tx<'_>, user: &User, org_key: &str, job_id: &str) -> MiniResult<(crate::model::Org, JobRow)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::UseGateway, &Target::Org(org.id.clone()))?;
    let job = tx.pool().job_get(job_id)?.filter(|j| j.team_org_id == org.id).ok_or_else(|| MiniError::not_found("Job not found."))?;
    if tx.fixture_dispatch_for_job(job_id)?.is_some() {
        return Err(MiniError::not_found("Job not found."));
    }
    Ok((org, job))
}

pub fn get_job(tx: &mut Tx<'_>, user: &User, org_key: &str, job_id: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (_, job) = team_job(tx, user, org_key, job_id)?;
    Ok(json!({"job": team_job_view(tx, &job, now)?}))
}

pub fn list_jobs(tx: &mut Tx<'_>, user: &User, org_key: &str, pool_id: Option<&str>, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    // A guest has no jobs here to see. An empty list rather than a refusal, so the page that asks still opens.
    if !perm::can(tx, user, Perm::UseGateway, &Target::Org(org.id.clone()))? {
        return Ok(json!({"jobs": []}));
    }
    let mut out = Vec::new();
    let mut readiness = HashMap::new();
    for j in tx.pool().jobs_for_team(&org.id, pool_id, 200)? {
        out.push(team_job_view_cached(tx, &j, now, &mut readiness)?);
    }
    Ok(json!({"jobs": out}))
}

/// Cancels a queued or running job: the submitter or an admin of the team. A running job's lease is dropped, so its
/// runner's next call is refused; the runner still has to wipe the scratch space.
pub fn cancel(tx: &mut Tx<'_>, user: &User, org_key: &str, job_id: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (org, mut job) = team_job(tx, user, org_key, job_id)?;
    if job.submitted_by != user.id && !perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))? {
        return Err(MiniError::forbidden("Only the person who submitted this job or an organisation admin can cancel it."));
    }
    if !matches!(job.state.as_str(), "queued" | "leased") {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This job is already {}.", job.state)));
    }
    let runner_id = job.runner_id.take();
    job.state = "cancelled".into();
    job.lease_hash = None;
    job.lease_expires_at = None;
    job.finished_at = Some(now);
    tx.pool().job_update(&job)?;
    if let Some(rid) = runner_id {
        if let Some(mut r) = tx.pool().runner_get(&rid)? {
            settle(tx, &mut r)?;
            tx.pool().runner_update(&r)?;
        }
    }
    audit(tx, Some(&org.id), Some(user), "compute.job.cancel", "compute_job", &job.id, json!({}))?;
    team_job_view(tx, &job, now).map(|v| json!({"job": v}))
}

// ---------------------------------------------------------------- leases

/// Gives every job whose lease lapsed back to its team's queue, or fails it after its last attempt. The runner that held
/// it stays marked unclean, so it takes nothing until it attests a wipe, and its old lease token no longer opens anything.
pub fn expire_leases(tx: &mut Tx<'_>, now: i64) -> MiniResult<usize> {
    let expired = tx.pool().jobs_with_expired_lease(now)?;
    let n = expired.len();
    for mut j in expired {
        let runner_id = j.runner_id.take();
        j.lease_hash = None;
        j.lease_expires_at = None;
        let final_attempt = j.attempts >= j.max_attempts;
        if final_attempt {
            j.state = "failed".into();
            j.error = Some("lease_expired".into());
            j.finished_at = Some(now);
        } else {
            j.state = "queued".into();
        }
        tx.pool().job_update(&j)?;
        if let Some(rid) = runner_id {
            if let Some(mut r) = tx.pool().runner_get(&rid)? {
                settle(tx, &mut r)?;
                tx.pool().runner_update(&r)?;
            }
        }
        let owner = tx.pool().pool_get(&j.pool_id)?.map(|p| p.owner_org_id);
        if tx.fixture_dispatch_for_job(&j.id)?.is_none() {
            audit(tx, owner.as_deref(), None, "compute.job.lease_expired", "compute_job", &j.id, json!({"team": j.team_org_id, "requeued": !final_attempt}))?;
        }
    }
    Ok(n)
}

// ---------------------------------------------------------------- runner side

/// The runner behind a token, seen now. Refuses an unknown token.
fn runner_auth(tx: &mut Tx<'_>, token: &str, now: i64) -> MiniResult<(RunnerRow, PoolRow)> {
    let mut runner = tx.pool().runner_by_token_hash(&hash_token(token))?.ok_or_else(|| MiniError::new(ErrorCode::Unauthenticated, "Unknown runner token."))?;
    runner.last_seen = now;
    tx.pool().runner_update(&runner)?;
    let pool = pool_of(tx, &runner.pool_id)?;
    Ok((runner, pool))
}

pub fn runner_me(tx: &mut Tx<'_>, token: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (runner, pool) = runner_auth(tx, token, now)?;
    let holding = tx.pool().job_leased_by(&runner.id)?.map(|j| j.id);
    let mut v = runner_view(&runner, now, pool.lease_ms);
    v["pool"] = json!({"name": pool.name, "status": pool.status});
    v["holding"] = json!(holding);
    Ok(json!({"runner": v}))
}

pub fn runner_set_kinds(tx: &mut Tx<'_>, token: &str, kinds: Vec<String>, now: i64) -> MiniResult<Value> {
    let (mut runner, pool) = runner_auth(tx, token, now)?;
    runner.kinds = checked_kinds(Some(kinds))?;
    tx.pool().runner_update(&runner)?;
    Ok(json!({"runner": runner_view(&runner, now, pool.lease_ms), "accepts": accepts(&runner.kinds)}))
}

pub fn runner_drain(tx: &mut Tx<'_>, token: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (mut runner, pool) = runner_auth(tx, token, now)?;
    start_drain(tx, &mut runner)?;
    Ok(json!({"runner": runner_view(&runner, now, pool.lease_ms)}))
}

/// Leases the next job to this runner, fairly. Among the teams that are under their concurrency limit and have a queued
/// job this runner accepts, the one served least recently goes first (then the oldest job). Returns `{"job": null, "reason"}`
/// when there is nothing to do; the job it returns carries the approved input and nothing about any team.
pub fn runner_claim(tx: &mut Tx<'_>, token: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (mut runner, pool) = runner_auth(tx, token, now)?;
    if runner.status != "ready" {
        return Ok(json!({"job": null, "reason": runner.status}));
    }
    if tx.pool().job_leased_by(&runner.id)?.is_some() {
        return Err(MiniError::new(ErrorCode::Conflict, "Finish the job you hold before claiming another."));
    }
    if runner.dirty_job_id.is_some() {
        return Ok(json!({"job": null, "reason": "cleanup_pending"}));
    }
    let grants = tx.pool().grants_for_pool(&pool.id)?;
    let queued = tx.pool().jobs_in_state(&pool.id, "queued")?;
    let mut best: Option<((i64, i64), usize)> = None;
    for g in &grants {
        if tx.pool().job_count(&pool.id, &g.team_org_id, "leased")? >= g.max_concurrent {
            continue;
        }
        for (i, j) in queued.iter().enumerate().filter(|(_, j)| j.team_org_id == g.team_org_id && runner.kinds.contains(&j.kind)) {
            if let Some(d) = tx.fixture_dispatch_for_job(&j.id)? {
                if !crate::service::p107_fixture_dispatch::claim_allowed(tx, &d, j)? {
                    continue;
                }
            }
            let key = (g.last_served_tick, j.seq);
            if best.is_none_or(|(k, _)| key < k) {
                best = Some((key, i));
            }
            break;
        }
    }
    let Some((_, idx)) = best else {
        return Ok(json!({"job": null, "reason": "no_work"}));
    };
    let mut job = queued[idx].clone();
    let lease = format!("mls_{}", random_token());
    job.state = "leased".into();
    job.runner_id = Some(runner.id.clone());
    job.lease_hash = Some(hash_token(&lease));
    job.lease_expires_at = Some(now + pool.lease_ms);
    job.attempts += 1;
    job.started_at.get_or_insert(now);
    tx.pool().job_update(&job)?;
    let tick = tx.pool().pool_next_tick(&pool.id)?;
    tx.pool().grant_serve(&pool.id, &job.team_org_id, tick)?;
    runner.dirty_job_id = Some(job.id.clone());
    tx.pool().runner_update(&runner)?;
    let input: Value = serde_json::from_str(&job.input).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(json!({"job": {
        "id": job.id, "kind": job.kind, "input": input, "attempt": job.attempts,
        "leaseToken": lease, "leaseExpiresAt": job.lease_expires_at,
        // The runner works in a directory of this name, holding nothing from any other job, and wipes it afterwards.
        "scratch": format!("scratch-{}", job.id),
    }}))
}

/// The job this runner holds under `lease`, or a conflict: the lease lapsed, the job was cancelled or went elsewhere.
fn held_job(tx: &mut Tx<'_>, runner: &RunnerRow, job_id: &str, lease: &str) -> MiniResult<JobRow> {
    let lost = || MiniError::new(ErrorCode::Conflict, "This lease is no longer yours: it expired, or the job was cancelled or given to another runner.");
    let job = tx.pool().job_get(job_id)?.ok_or_else(lost)?;
    if job.state != "leased" || job.runner_id.as_deref() != Some(&runner.id) || job.lease_hash.as_deref() != Some(&hash_token(lease)) {
        return Err(lost());
    }
    Ok(job)
}

pub fn runner_heartbeat(tx: &mut Tx<'_>, token: &str, job_id: &str, lease: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (runner, pool) = runner_auth(tx, token, now)?;
    let mut job = held_job(tx, &runner, job_id, lease)?;
    job.lease_expires_at = Some(now + pool.lease_ms);
    tx.pool().job_update(&job)?;
    Ok(json!({"leaseExpiresAt": job.lease_expires_at}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FinishIn {
    pub lease_token: String,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<String>,
}

/// Records the runner's result (or error). The runner stays unclean until it attests the wipe ([`runner_clean`]).
pub fn runner_finish(tx: &mut Tx<'_>, token: &str, job_id: &str, input: FinishIn, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (mut runner, pool) = runner_auth(tx, token, now)?;
    let mut job = held_job(tx, &runner, job_id, &input.lease_token)?;
    let fixture_dispatch = tx.fixture_dispatch_for_job(job_id)?.is_some();
    match (&input.result, &input.error) {
        (Some(r), None) => {
            let text = r.to_string();
            if text.len() > MAX_RESULT_BYTES {
                return Err(MiniError::invalid(format!("A job result is limited to {} KB.", MAX_RESULT_BYTES / 1024)));
            }
            job.state = "done".into();
            job.result = Some(text);
        }
        (None, Some(e)) => {
            job.state = "failed".into();
            // Keep runner-provided text separate from Portal's own terminal lease marker.
            job.error = Some(if fixture_dispatch { "runner_reported_failure".into() } else { e.chars().take(500).collect() });
        }
        _ => return Err(MiniError::invalid("Send either result or error.")),
    }
    job.runner_id = None;
    job.lease_hash = None;
    job.lease_expires_at = None;
    job.finished_at = Some(now);
    tx.pool().job_update(&job)?;
    settle(tx, &mut runner)?;
    tx.pool().runner_update(&runner)?;
    if !fixture_dispatch {
        audit(tx, Some(&pool.owner_org_id), None, "compute.job.finish", "compute_job", &job.id, json!({"team": job.team_org_id, "state": job.state}))?;
    }
    Ok(json!({"ok": true, "state": job.state}))
}

/// The runner attests that the scratch space of `job_id` is wiped. Until then it claims nothing.
pub fn runner_clean(tx: &mut Tx<'_>, token: &str, job_id: &str, now: i64) -> MiniResult<Value> {
    expire_leases(tx, now)?;
    let (mut runner, pool) = runner_auth(tx, token, now)?;
    if runner.dirty_job_id.as_deref() != Some(job_id) {
        return Err(MiniError::new(ErrorCode::Conflict, "This runner has no clean-up pending for that job."));
    }
    if let Some(mut job) = tx.pool().job_get(job_id)? {
        if matches!(job.state.as_str(), "done" | "failed" | "cancelled") && job.cleaned_at.is_none() {
            job.cleaned_at = Some(now);
            tx.pool().job_update(&job)?;
        }
    }
    runner.dirty_job_id = None;
    settle(tx, &mut runner)?;
    tx.pool().runner_update(&runner)?;
    Ok(json!({"runner": runner_view(&runner, now, pool.lease_ms)}))
}
