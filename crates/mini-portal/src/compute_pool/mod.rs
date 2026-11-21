//! Shared compute pool (Prompt 53): two teams' fixture jobs through one isolated runner pool, with a bounded queue,
//! per-team concurrency limits and fair admission, without either team seeing the other's work or inheriting its access.
//!
//! * A **pool** belongs to the org that runs it. Its admins register **runners** and give other orgs (teams) a **grant**:
//!   how many jobs the team may have running at once and how many may wait. The grants' queue shares add up to at most
//!   the pool's queue bound, so one team's burst fills its own share and nobody else's.
//! * A runner is not a person and not a host: it holds its own token, sees only the one job it has leased, and says what
//!   it accepts. Pools take structured data jobs and the mock provider only ([`KINDS`]); remote shells, private
//!   repositories, private memories, credentials and personal hosts are refused ([`REFUSED`]) and an input may name none of them.
//! * Admission is least-recently-served among the teams that are under their concurrency limit, so a team that bursts
//!   cannot starve one that did not. A job nobody eligible can run waits, and says so; it never moves to another host.
//! * A lease that is not renewed lapses and the job goes back to its team's queue (or fails after its last attempt). A
//!   runner that held a job takes no new one until it attests that the job's scratch space is wiped.
//!
//! The pool owner sees counts per team and never a team's input or result; a team sees only its own jobs.

pub mod routes;
pub mod service;
pub mod sqlite;
pub mod store;

use mini_contract::{MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use store::{JobRow, RunnerRow};

/// What a pool accepts: (kind, what it does).
pub const KINDS: &[(&str, &str)] = &[
    ("data.summarize", "Count, sum, min, max or mean of a list of numbers you send with the job."),
    ("mock.complete", "A canned reply from the mock provider to a prompt you send with the job. No model, no network."),
];

/// What a pool never takes, shown next to what it does.
pub const REFUSED: &[&str] = &["remote shells", "private repositories", "private memories", "credentials", "personal hosts"];

pub const MAX_INPUT_BYTES: usize = 64 * 1024;
pub const MAX_RESULT_BYTES: usize = 64 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SummarizeIn {
    values: Vec<f64>,
    op: SummarizeOp,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum SummarizeOp {
    Count,
    Sum,
    Min,
    Max,
    Mean,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct CompleteIn {
    prompt: String,
    #[serde(default)]
    max_tokens: Option<u32>,
}

/// Checks an input against its kind's schema. Unknown fields are refused, which is what keeps a job data-only: there is
/// no field through which a command, a repository, a memory, a credential or a host could be named.
pub fn validate_input(kind: &str, input: &Value) -> MiniResult<()> {
    if !KINDS.iter().any(|(k, _)| *k == kind) {
        let known: Vec<&str> = KINDS.iter().map(|(k, _)| *k).collect();
        return Err(MiniError::invalid(format!(
            "A pool runs structured data jobs and the mock provider only ({}); it never takes {}.",
            known.join(", "),
            REFUSED.join(", ")
        )));
    }
    if input.to_string().len() > MAX_INPUT_BYTES {
        return Err(MiniError::invalid(format!("A job input is limited to {} KB.", MAX_INPUT_BYTES / 1024)));
    }
    match kind {
        "data.summarize" => {
            let i: SummarizeIn = serde_json::from_value(input.clone()).map_err(|e| MiniError::invalid(format!("input: {e}")))?;
            if i.values.is_empty() || i.values.len() > 10_000 || i.values.iter().any(|v| !v.is_finite()) {
                return Err(MiniError::invalid("input.values must hold 1 to 10000 finite numbers."));
            }
        }
        _ => {
            let i: CompleteIn = serde_json::from_value(input.clone()).map_err(|e| MiniError::invalid(format!("input: {e}")))?;
            if i.prompt.trim().is_empty() || i.prompt.chars().count() > 4000 {
                return Err(MiniError::invalid("input.prompt must be 1 to 4000 characters."));
            }
            if i.max_tokens.is_some_and(|m| !(1..=256).contains(&m)) {
                return Err(MiniError::invalid("input.maxTokens must be between 1 and 256."));
            }
        }
    }
    Ok(())
}

/// The fixture executor a runner uses: pure, deterministic, no I/O. A real runner would call a provider here.
pub fn run_fixture(kind: &str, input: &Value) -> Result<Value, String> {
    match kind {
        "data.summarize" => {
            let i: SummarizeIn = serde_json::from_value(input.clone()).map_err(|e| e.to_string())?;
            let n = i.values.len() as f64;
            let sum: f64 = i.values.iter().sum();
            let value = match i.op {
                SummarizeOp::Count => n,
                SummarizeOp::Sum => sum,
                SummarizeOp::Min => i.values.iter().cloned().fold(f64::INFINITY, f64::min),
                SummarizeOp::Max => i.values.iter().cloned().fold(f64::NEG_INFINITY, f64::max),
                SummarizeOp::Mean => sum / n,
            };
            Ok(json!({"value": value}))
        }
        "mock.complete" => {
            let i: CompleteIn = serde_json::from_value(input.clone()).map_err(|e| e.to_string())?;
            let words: Vec<&str> = i.prompt.split_whitespace().take(i.max_tokens.unwrap_or(32) as usize).collect();
            Ok(json!({"completion": format!("mock: {}", words.join(" ")), "tokens": words.len()}))
        }
        other => Err(format!("this runner does not take '{other}' jobs")),
    }
}

pub(crate) fn accepts(kinds: &[String]) -> Vec<Value> {
    KINDS.iter().filter(|(k, _)| kinds.iter().any(|x| x == k)).map(|(k, d)| json!({"kind": k, "does": d})).collect()
}

/// A runner as its pool owner and the runner itself see it. Never the token.
pub(crate) fn runner_view(r: &RunnerRow, now: i64, lease_ms: i64) -> Value {
    json!({
        "id": r.id, "poolId": r.pool_id, "name": r.name, "status": r.status, "kinds": r.kinds,
        "accepts": accepts(&r.kinds), "refuses": REFUSED,
        "needsCleanup": r.dirty_job_id.is_some(),
        "online": now - r.last_seen <= lease_ms.saturating_mul(2),
        "lastSeen": r.last_seen,
    })
}

/// A job as its own team sees it. `ahead` counts the team's own earlier jobs still queued; `waiting` says why a
/// queued job has not started (`no_eligible_runner`: it waits, it is not run anywhere else).
pub(crate) fn job_view(j: &JobRow, ahead: i64, waiting: Option<&str>) -> Value {
    let parse = |s: &Option<String>| s.as_deref().and_then(|t| serde_json::from_str::<Value>(t).ok());
    json!({
        "id": j.id, "poolId": j.pool_id, "kind": j.kind, "state": j.state, "attempts": j.attempts, "maxAttempts": j.max_attempts,
        "ahead": ahead, "waiting": waiting, "result": parse(&j.result), "error": j.error,
        "inputHash": j.input_hash, "cleanedUp": j.cleaned_at.is_some(),
        "createdAt": j.created_at, "startedAt": j.started_at, "finishedAt": j.finished_at,
    })
}
