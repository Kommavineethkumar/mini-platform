//! HTTP routes of the shared compute pool, under `/portal/v1`. People call the `/orgs/{org}/compute/*` and
//! `/compute/pools/*` routes with their own token; a runner calls `/compute/runner/*` with its runner token, which opens
//! nothing else.

use super::service::{self, FinishIn, GrantIn, JobIn, PoolIn, RunnerIn};
use crate::http::{bearer_token, ApiError, Auth, JsonIn, PortalState, Q};
use axum::extract::{FromRequestParts, Path, State};
use axum::http::{header, request::Parts};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use mini_contract::{now_ms, ErrorCode, MiniError};
use serde::Deserialize;
use serde_json::Value;

type ApiResult = Result<Json<Value>, ApiError>;

pub fn api() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/compute/pools", get(list_pools).post(create_pool))
        .route("/orgs/{org}/compute/pools/{pool}/jobs", post(submit))
        .route("/orgs/{org}/compute/pools/{pool}/submissions/{id}", get(check_submission).put(submit_with_receipt))
        .route("/orgs/{org}/compute/pools/{pool}/submissions/{id}/close", post(close_submission))
        .route("/orgs/{org}/compute/jobs", get(list_jobs))
        .route("/orgs/{org}/compute/jobs/{id}", get(get_job))
        .route("/orgs/{org}/compute/jobs/{id}/cancel", post(cancel))
        .route("/compute/pools/{pool}/grants", put(put_grant))
        .route("/compute/pools/{pool}/grants/{team}", delete(remove_grant))
        .route("/compute/pools/{pool}/status", post(set_status))
        .route("/compute/pools/{pool}/runners", post(register_runner))
        .route("/compute/pools/{pool}/runners/{id}/drain", post(drain_runner))
        .route("/compute/runner", get(runner_me))
        .route("/compute/runner/kinds", put(runner_kinds))
        .route("/compute/runner/claim", post(runner_claim))
        .route("/compute/runner/drain", post(runner_drain))
        .route("/compute/runner/jobs/{id}/heartbeat", post(runner_heartbeat))
        .route("/compute/runner/jobs/{id}/finish", post(runner_finish))
        .route("/compute/runner/jobs/{id}/clean", post(runner_clean))
}

/// The bearer token of a runner call. Whether it is a runner's token is decided inside the transaction.
struct RunnerToken(String);

impl FromRequestParts<PortalState> for RunnerToken {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _: &PortalState) -> Result<Self, Self::Rejection> {
        bearer_token(&parts.headers).map(RunnerToken).ok_or_else(|| ApiError(MiniError::new(ErrorCode::Unauthenticated, "Send the runner token as a bearer token.")))
    }
}

macro_rules! run_read {
    ($s:expr, $c:expr, |$tx:ident, $u:ident, $now:ident| $body:expr) => {{
        let user = $c.user.clone();
        let v = $s.store.read(move |$tx| { let $u = &user; let $now = now_ms(); $body }).await?;
        Ok(Json(v))
    }};
}
macro_rules! run {
    ($s:expr, $c:expr, |$tx:ident, $u:ident, $now:ident| $body:expr) => {{
        let user = $c.user.clone();
        let v = $s.store.write(move |$tx| { let $u = &user; let $now = now_ms(); $body }).await?;
        Ok(Json(v))
    }};
}
macro_rules! run_runner {
    ($s:expr, $t:expr, |$tx:ident, $tok:ident, $now:ident| $body:expr) => {{
        let $tok = $t.0;
        let v = $s.store.write(move |$tx| { let $now = now_ms(); $body }).await?;
        Ok(Json(v))
    }};
}

async fn list_pools(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> ApiResult {
    run_read!(s, c, |tx, u, now| service::list_pools(tx, u, &org, now))
}
async fn create_pool(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<PoolIn>) -> ApiResult {
    run!(s, c, |tx, u, now| service::create_pool(tx, u, &org, b, now))
}
async fn submit(State(s): State<PortalState>, Auth(c): Auth, Path((org, pool)): Path<(String, String)>, JsonIn(b): JsonIn<JobIn>) -> ApiResult {
    run!(s, c, |tx, u, now| service::submit(tx, u, &org, &pool, b, now))
}

async fn check_submission(State(s): State<PortalState>, Auth(c): Auth, Path((org, pool, id)): Path<(String, String, String)>)
    -> Result<([(header::HeaderName, &'static str); 1], Json<Value>), ApiError>
{
    let value: ApiResult = run_read!(s, c, |tx, u, now| service::check_submission(tx, u, &org, &pool, &id, now));
    Ok(([(header::CACHE_CONTROL, "no-store")], value?))
}
async fn submit_with_receipt(State(s): State<PortalState>, Auth(c): Auth, Path((org, pool, id)): Path<(String, String, String)>, JsonIn(b): JsonIn<JobIn>)
    -> Result<([(header::HeaderName, &'static str); 1], Json<Value>), ApiError>
{
    let value: ApiResult = run!(s, c, |tx, u, now| service::submit_with_receipt(tx, u, &org, &pool, &id, b, now));
    Ok(([(header::CACHE_CONTROL, "no-store")], value?))
}

async fn close_submission(State(s): State<PortalState>, Auth(c): Auth, Path((org, pool, id)): Path<(String, String, String)>)
    -> Result<([(header::HeaderName, &'static str); 1], Json<Value>), ApiError>
{
    let value: ApiResult = run!(s, c, |tx, u, now| service::close_submission(tx, u, &org, &pool, &id, now));
    Ok(([(header::CACHE_CONTROL, "no-store")], value?))
}

#[derive(Deserialize)]
struct JobsQ {
    #[serde(default)]
    pool: Option<String>,
}
async fn list_jobs(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, Q(q): Q<JobsQ>) -> ApiResult {
    run!(s, c, |tx, u, now| service::list_jobs(tx, u, &org, q.pool.as_deref(), now))
}
async fn get_job(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    run!(s, c, |tx, u, now| service::get_job(tx, u, &org, &id, now))
}
async fn cancel(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> ApiResult {
    run!(s, c, |tx, u, now| service::cancel(tx, u, &org, &id, now))
}
async fn put_grant(State(s): State<PortalState>, Auth(c): Auth, Path(pool): Path<String>, JsonIn(b): JsonIn<GrantIn>) -> ApiResult {
    run!(s, c, |tx, u, now| service::put_grant(tx, u, &pool, b, now))
}
async fn remove_grant(State(s): State<PortalState>, Auth(c): Auth, Path((pool, team)): Path<(String, String)>) -> ApiResult {
    run!(s, c, |tx, u, now| service::remove_grant(tx, u, &pool, &team, now))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusIn {
    status: String,
}
async fn set_status(State(s): State<PortalState>, Auth(c): Auth, Path(pool): Path<String>, JsonIn(b): JsonIn<StatusIn>) -> ApiResult {
    run!(s, c, |tx, u, _now| service::set_pool_status(tx, u, &pool, &b.status))
}
async fn register_runner(State(s): State<PortalState>, Auth(c): Auth, Path(pool): Path<String>, JsonIn(b): JsonIn<RunnerIn>) -> ApiResult {
    run!(s, c, |tx, u, now| service::register_runner(tx, u, &pool, b, now))
}
async fn drain_runner(State(s): State<PortalState>, Auth(c): Auth, Path((pool, id)): Path<(String, String)>) -> ApiResult {
    run!(s, c, |tx, u, now| service::drain_runner_as_owner(tx, u, &pool, &id, now))
}

async fn runner_me(State(s): State<PortalState>, t: RunnerToken) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_me(tx, &tok, now))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KindsIn {
    kinds: Vec<String>,
}
async fn runner_kinds(State(s): State<PortalState>, t: RunnerToken, JsonIn(b): JsonIn<KindsIn>) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_set_kinds(tx, &tok, b.kinds, now))
}
async fn runner_claim(State(s): State<PortalState>, t: RunnerToken) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_claim(tx, &tok, now))
}
async fn runner_drain(State(s): State<PortalState>, t: RunnerToken) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_drain(tx, &tok, now))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LeaseIn {
    lease_token: String,
}
async fn runner_heartbeat(State(s): State<PortalState>, t: RunnerToken, Path(id): Path<String>, JsonIn(b): JsonIn<LeaseIn>) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_heartbeat(tx, &tok, &id, &b.lease_token, now))
}
async fn runner_finish(State(s): State<PortalState>, t: RunnerToken, Path(id): Path<String>, JsonIn(b): JsonIn<FinishIn>) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_finish(tx, &tok, &id, b, now))
}
async fn runner_clean(State(s): State<PortalState>, t: RunnerToken, Path(id): Path<String>) -> ApiResult {
    run_runner!(s, t, |tx, tok, now| service::runner_clean(tx, &tok, &id, now))
}
