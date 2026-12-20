//! Experimental typed progress transport for a bound, first-party Agent view.
//! No generic path, account selector, automatic lookup, or automatic retry.

use crate::{apps, caps::ViewAuthority, state::S};
use mini_contract::{
    Actor, CapCall, CapOutput, Context, ErrorCode, InstalledApp, MiniError, MiniResult,
};
use serde::{Deserialize, Serialize};
use std::{sync::OnceLock, time::Duration};

const AGENT_ID: &str = "dev.mini.agent";
const MAX_REPLY: usize = 4096;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CheckpointIn {
    expected_context: Context,
    checkpoint_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ShareIn {
    expected_context: Context,
    share: Share,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CheckIn {
    expected_context: Context,
    request_key: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Share {
    request_key: String,
    to_user_id: String,
    status: Status,
    observed_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TerminalCheckIn {
    expected_context: Context,
    request_key: String,
    witness: String,
}

enum Operation {
    Read(String),
    Revoke(String),
    CheckRevocation(String),
    Share(Share),
    Check(String),
    CheckTerminal { key: String, witness: String },
}

pub(crate) fn is_operation(op: &str) -> bool {
    matches!(
        op,
        "readAgentProgress"
            | "shareAgentProgress"
            | "checkAgentProgressSend"
            | "checkAgentProgressTerminal"
            | "revokeAgentProgress"
            | "checkAgentProgressRevocation"
    )
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Status {
    Running,
    WaitingForReview,
    OutcomeUnknown,
    NotRunning,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Checkpoint {
    id: String,
    project_id: String,
    from_user_id: String,
    to_user_id: String,
    status: Status,
    observed_at: i64,
    shared_at: i64,
    expires_at: i64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    checkpoint: Checkpoint,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Revocation {
    revoked: bool,
    checkpoint_id: String,
    project_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum TerminalState {
    Revoked,
    Expired,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TerminalReceipt {
    project_id: String,
    request_key: String,
    witness: String,
    state: TerminalState,
}

fn stale() -> MiniError {
    MiniError::forbidden("Open the first-party Agent view in the current connected project.")
}

fn verify_view(
    state: &S,
    app: &InstalledApp,
    call: &CapCall,
    view: &ViewAuthority,
    expected: &Context,
) -> MiniResult<()> {
    if !matches!(&call.actor, Actor::App { app_id } if app_id == AGENT_ID)
        || call.app_id.as_deref() != Some(AGENT_ID)
        || app.id != AGENT_ID
        || !apps::is_first_party(app)
        || view.context != call.context
        || &view.context != expected
        || state.current_context()? != view.context
        || !apps::is_first_party(&view.app_arc(state, AGENT_ID)?)
    {
        return Err(stale());
    }
    Ok(())
}

fn client() -> MiniResult<&'static reqwest::Client> {
    static CLIENT: OnceLock<Result<reqwest::Client, reqwest::Error>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .no_proxy()
                .build()
        })
        .as_ref()
        .map_err(|_| MiniError::internal("Could not initialize the progress transport."))
}

fn exact_hex(key: &str, length: usize) -> bool {
    key.len() == length
        && key
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

fn request_key(key: &str) -> bool {
    exact_hex(key, 32)
}

fn checkpoint_id(id: &str) -> bool {
    id.strip_prefix("agp_").is_some_and(request_key)
}

fn parse<T: serde::de::DeserializeOwned>(call: &CapCall) -> MiniResult<T> {
    serde_json::from_value(call.args.clone())
        .map_err(|_| MiniError::invalid("An exact progress request and view context are required."))
}

pub(crate) async fn request(
    state: &S,
    app: &InstalledApp,
    call: CapCall,
    relay: Option<&str>,
    view: Option<&ViewAuthority>,
) -> MiniResult<CapOutput> {
    let view = view.filter(|_| relay.is_none()).ok_or_else(stale)?;
    let (expected, operation) = match call.op.as_str() {
        "readAgentProgress" => {
            let input: CheckpointIn = parse(&call)?;
            (input.expected_context, Operation::Read(input.checkpoint_id))
        }
        "revokeAgentProgress" => {
            let input: CheckpointIn = parse(&call)?;
            (
                input.expected_context,
                Operation::Revoke(input.checkpoint_id),
            )
        }
        "checkAgentProgressRevocation" => {
            let input: CheckpointIn = parse(&call)?;
            (
                input.expected_context,
                Operation::CheckRevocation(input.checkpoint_id),
            )
        }
        "shareAgentProgress" => {
            let input: ShareIn = parse(&call)?;
            (input.expected_context, Operation::Share(input.share))
        }
        "checkAgentProgressSend" => {
            let input: CheckIn = parse(&call)?;
            (input.expected_context, Operation::Check(input.request_key))
        }
        "checkAgentProgressTerminal" => {
            let input: TerminalCheckIn = parse(&call)?;
            (input.expected_context, Operation::CheckTerminal { key: input.request_key, witness: input.witness })
        }
        _ => return Err(MiniError::not_found("Unknown Agent progress operation.")),
    };
    verify_view(state, app, &call, view, &expected)?;
    let ctx = &view.context;
    let account_id = ctx.account.as_deref().ok_or_else(stale)?;
    let project = ctx
        .project
        .as_deref()
        .filter(|p| !p.is_empty())
        .ok_or_else(stale)?;
    if ctx.org.as_deref().is_none_or(str::is_empty) || super::raw_workspace(ctx).is_none() {
        return Err(stale());
    }
    let account = super::account(state, account_id)?;
    let user = account.user["id"].as_str().ok_or_else(stale)?;
    super::validate_recovery_origin(&account.portal_url).map_err(|_| {
        MiniError::invalid("Use the exact HTTPS Portal origin, or a local test Portal.")
    })?;
    let path = format!("projects/{}/agent-progress", super::enc(project));
    let url = |path: &str| super::api(&account.portal_url, path);
    let client = client()?;
    let outgoing = match &operation {
        Operation::Read(id) if checkpoint_id(id) => client.get(url(&format!("{path}/{id}"))),
        Operation::CheckRevocation(id) if checkpoint_id(id) => {
            client.get(url(&format!("{path}/{id}/revoke")))
        }
        Operation::Revoke(id) if checkpoint_id(id) => {
            client.post(url(&format!("{path}/{id}/revoke")))
        }
        Operation::Check(key) if request_key(key) => {
            client.get(url(&format!("{path}/requests/{key}")))
        }
        Operation::CheckTerminal { key, witness } if request_key(key) && exact_hex(witness, 64) => {
            client.get(url(&format!("{path}/requests/{key}/terminal")))
        }
        Operation::Share(share) => {
            let now = mini_contract::now_ms();
            if !request_key(&share.request_key)
                || share.to_user_id == user
                || share.to_user_id.is_empty()
                || share.to_user_id.len() > 96
                || !share
                    .to_user_id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                || share.observed_at < now - 5 * 60_000
                || share.observed_at > now + 30_000
            {
                return Err(MiniError::invalid(
                    "Review a current status and one exact project teammate.",
                ));
            }
            client.post(url(&path)).json(share)
        }
        _ => {
            return Err(MiniError::invalid(
                "Enter an exact progress checkpoint or request key.",
            ))
        }
    };
    let token = super::token(state, &account)?;
    let unavailable = || {
        MiniError::new(
            ErrorCode::UpstreamError,
            "Portal did not confirm the exact progress checkpoint.",
        )
    };
    let mut response = outgoing
        .bearer_auth(token)
        .header("Accept", "application/json")
        .header("x-mini-agent-progress-version", "1")
        .send()
        .await
        .map_err(|_| unavailable())?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(MiniError::not_found(
            "This progress checkpoint is unavailable.",
        ));
    }
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|n| n > MAX_REPLY as u64)
    {
        return Err(unavailable());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if chunk.len() > MAX_REPLY - bytes.len() {
            return Err(unavailable());
        }
        bytes.extend_from_slice(&chunk);
    }
    let current_account = super::account(state, account_id)?;
    verify_view(state, app, &call, view, &expected)?;
    if current_account.portal_url != account.portal_url
        || current_account.token_item != account.token_item
        || current_account.user["id"] != account.user["id"]
    {
        return Err(stale());
    }
    if let Operation::Revoke(id) | Operation::CheckRevocation(id) = &operation {
        let reply: Revocation = serde_json::from_slice(&bytes).map_err(|_| unavailable())?;
        if (matches!(operation, Operation::Revoke(_)) && !reply.revoked)
            || &reply.checkpoint_id != id
            || reply.project_id != project
        {
            return Err(unavailable());
        }
        return Ok(CapOutput::Json(
            serde_json::to_value(reply).map_err(|_| unavailable())?,
        ));
    }
    if let Operation::CheckTerminal { key, witness } = &operation {
        let terminal: TerminalReceipt = serde_json::from_slice(&bytes).map_err(|_| unavailable())?;
        if terminal.project_id != project || &terminal.request_key != key || &terminal.witness != witness {
            return Err(unavailable());
        }
        return Ok(CapOutput::Json(
            serde_json::to_value(terminal).map_err(|_| unavailable())?,
        ));
    }
    let reply: Reply = serde_json::from_slice(&bytes).map_err(|_| unavailable())?;
    let saved = &reply.checkpoint;
    let current_user = current_account.user["id"].as_str().ok_or_else(stale)?;
    let matches = match &operation {
        Operation::Read(id) => {
            &saved.id == id
                && (saved.from_user_id == current_user || saved.to_user_id == current_user)
        }
        Operation::Check(_) => saved.from_user_id == current_user,
        Operation::Revoke(_) | Operation::CheckRevocation(_) | Operation::CheckTerminal { .. } => false,
        Operation::Share(share) => {
            saved.from_user_id == current_user
                && saved.to_user_id == share.to_user_id
                && saved.observed_at == share.observed_at
                && saved.status == share.status
        }
    };
    if !matches
        || !checkpoint_id(&saved.id)
        || saved.project_id != project
        || saved.observed_at <= 0
        || saved.shared_at <= 0
        || saved.expires_at <= saved.shared_at
    {
        return Err(unavailable());
    }
    if saved.expires_at <= mini_contract::now_ms() {
        return Err(MiniError::not_found(
            "This progress checkpoint is unavailable.",
        ));
    }
    let can_revoke = saved.from_user_id == current_user;
    let mut value = serde_json::to_value(reply).map_err(|_| unavailable())?;
    if matches!(operation, Operation::Read(_)) {
        value["canRevoke"] = serde_json::Value::Bool(can_revoke);
    }
    Ok(CapOutput::Json(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Redirect},
        routing::{get, post},
        Json, Router,
    };
    use mini_contract::{Grant, RuleDecision, Scope, ScopeKind};
    use serde_json::{json, Value};
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    use tokio::sync::Notify;

    #[tokio::test]
    async fn first_party_progress_reader_is_bound_to_exact_active_view_and_origin() {
        let checkpoint = "agp_1234567890abcdef1234567890abcdef";
        let now = mini_contract::now_ms();
        let answer = json!({"checkpoint":{"id":checkpoint,"projectId":"prj_fixture","fromUserId":"fixture-author",
            "toUserId":"fixture-viewer","status":"waiting-for-review","observedAt":now-20,"sharedAt":now,"expiresAt":now+60_000}});
        let mode = Arc::new(AtomicUsize::new(0));
        let seen = Arc::new(AtomicUsize::new(0));
        let finalized = Arc::new(AtomicUsize::new(0));
        let entered = Arc::new(Notify::new());
        let release = Arc::new(Notify::new());
        let (m, s, send, wait, response) = (
            mode.clone(),
            seen.clone(),
            entered.clone(),
            release.clone(),
            answer.clone(),
        );
        let r = finalized.clone();
        let request_key = "0123456789abcdef0123456789abcdef";
        let share = json!({"toUserId":"fixture-recipient","requestKey":request_key,
            "status":"outcome-unknown","observedAt":now-10});
        let saved_share = json!({"checkpoint":{"id":"agp_abcdefabcdefabcdefabcdefabcdefab",
            "projectId":"prj_fixture","fromUserId":"fixture-viewer","toUserId":"fixture-recipient",
            "status":"outcome-unknown","observedAt":now-10,"sharedAt":now,"expiresAt":now+60_000}});
        let posts = Arc::new(AtomicUsize::new(0));
        let receipt_reads = Arc::new(AtomicUsize::new(0));
        let seen_share = posts.clone();
        let seen_receipt = receipt_reads.clone();
        let expected_body = share.clone();
        let expected_receipt = saved_share.clone();
        let sent = posts.clone();
        let revocations = Arc::new(AtomicUsize::new(0));
        let seen_revocations = revocations.clone();
        let revoke_mode = mode.clone();
        let revoke_reads = Arc::new(AtomicUsize::new(0));
        let seen_revoke_reads = revoke_reads.clone();
        let check_revocation_mode = mode.clone();
        let seen_posts = revocations.clone();
        let terminal_reads = Arc::new(AtomicUsize::new(0));
        let seen_terminal = terminal_reads.clone();
        let terminal_mode = mode.clone();
        let terminal_entered = entered.clone();
        let terminal_release = release.clone();
        let witness = "a".repeat(64);
        let terminal_answer = json!({"projectId":"prj_fixture","requestKey":request_key,"witness":witness,"state":"revoked"});
        let terminal_result = terminal_answer.clone();
        let router = Router::new()
            .route(
                "/portal/v1/projects/prj_fixture/agent-progress",
                post(move |headers: HeaderMap, Json(body): Json<Value>| {
                    let (expected, seen) = (expected_body.clone(), seen_share.clone());
                    async move {
                        assert_eq!(headers["authorization"], "Bearer fixture-progress-session");
                        assert_eq!(headers["x-mini-agent-progress-version"], "1");
                        assert_eq!(body, expected);
                        seen.fetch_add(1, Ordering::Relaxed);
                        // The disposable service records the exact checkpoint, but its reply lacks confirmation.
                        Json(json!({}))
                    }
                }),
            )
            .route(
                &format!("/portal/v1/projects/prj_fixture/agent-progress/requests/{request_key}"),
                get(move |headers: HeaderMap| {
                    let (expected, seen, sent) =
                        (expected_receipt.clone(), seen_receipt.clone(), sent.clone());
                    async move {
                        assert_eq!(headers["authorization"], "Bearer fixture-progress-session");
                        assert_eq!(headers["x-mini-agent-progress-version"], "1");
                        assert_eq!(sent.load(Ordering::Relaxed), 1);
                        seen.fetch_add(1, Ordering::Relaxed);
                        Json(expected)
                    }
                }),
            )
            .route(
                &format!("/portal/v1/projects/prj_fixture/agent-progress/requests/{request_key}/terminal"),
                get(move |headers: HeaderMap| {
                    let (mode, seen, entered, release, mut reply) = (
                        terminal_mode.clone(), seen_terminal.clone(), terminal_entered.clone(),
                        terminal_release.clone(), terminal_result.clone(),
                    );
                    async move {
                        assert_eq!(headers["authorization"], "Bearer fixture-progress-session");
                        assert_eq!(headers["x-mini-agent-progress-version"], "1");
                        seen.fetch_add(1, Ordering::Relaxed);
                        match mode.load(Ordering::Relaxed) {
                            7 => reply["witness"] = json!("b".repeat(64)),
                            8 => reply["projectId"] = json!("prj_other"),
                            9 => return Redirect::temporary("/unrelated").into_response(),
                            10 => reply["state"] = json!("available"),
                            11 => {
                                entered.notify_one();
                                release.notified().await;
                            }
                            12 => return StatusCode::NOT_FOUND.into_response(),
                            13 => reply["requestKey"] = json!("fedcba9876543210fedcba9876543210"),
                            14 => reply["state"] = json!("expired"),
                            _ => {}
                        };
                        Json(reply).into_response()
                    }
                }),
            )
            .route(
                &format!("/portal/v1/projects/prj_fixture/agent-progress/{checkpoint}"),
                get(move |headers: HeaderMap| {
                    let (m, s, send, wait, response) = (
                        m.clone(),
                        s.clone(),
                        send.clone(),
                        wait.clone(),
                        response.clone(),
                    );
                    async move {
                        assert_eq!(headers["authorization"], "Bearer fixture-progress-session");
                        assert_eq!(headers["x-mini-agent-progress-version"], "1");
                        s.fetch_add(1, Ordering::Relaxed);
                        match m.load(Ordering::Relaxed) {
                            1 => {
                                send.notify_one();
                                wait.notified().await;
                            }
                            2 => return Redirect::temporary("/unrelated").into_response(),
                            3 => return Json(
                                json!({"checkpoint": response["checkpoint"], "unexpected": true}),
                            )
                            .into_response(),
                            4 => return StatusCode::NOT_FOUND.into_response(),
                            5 => {
                                let mut expired = response;
                                expired["checkpoint"]["expiresAt"] = json!(now);
                                expired["checkpoint"]["sharedAt"] = json!(now - 10);
                                return Json(expired).into_response();
                            }
                            _ => {}
                        };
                        Json(response).into_response()
                    }
                }),
            )
            .route(
                &format!("/portal/v1/projects/prj_fixture/agent-progress/{checkpoint}/revoke"),
                get(move |headers: HeaderMap| {
                    let (reads, posts, mode) = (
                        seen_revoke_reads.clone(),
                        seen_posts.clone(),
                        check_revocation_mode.clone(),
                    );
                    async move {
                        assert_eq!(headers["authorization"], "Bearer fixture-progress-session");
                        assert_eq!(headers["x-mini-agent-progress-version"], "1");
                        reads.fetch_add(1, Ordering::Relaxed);
                        let project = if mode.load(Ordering::Relaxed) == 6 {
                            "prj_other"
                        } else {
                            "prj_fixture"
                        };
                        Json(json!({"revoked":posts.load(Ordering::Relaxed) > 0,
                            "checkpointId":checkpoint,"projectId":project}))
                    }
                })
                .post(move |headers: HeaderMap| {
                    let (seen, mode) = (seen_revocations.clone(), revoke_mode.clone());
                    async move {
                        assert_eq!(headers["authorization"], "Bearer fixture-progress-session");
                        assert_eq!(headers["x-mini-agent-progress-version"], "1");
                        seen.fetch_add(1, Ordering::Relaxed);
                        let id = if mode.load(Ordering::Relaxed) == 6 {
                            "agp_00000000000000000000000000000000"
                        } else {
                            checkpoint
                        };
                        Json(json!({"revoked":true,"checkpointId":id,"projectId":"prj_fixture"}))
                    }
                }),
            )
            .route(
                "/unrelated",
                get(move || {
                    let r = r.clone();
                    async move {
                        r.fetch_add(1, Ordering::Relaxed);
                        StatusCode::NO_CONTENT
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile"))
            .detect_agents(false)
            .memory_keystore()
            .port(0)
            .ui_dir(None)
            .build()
            .unwrap();
        let state = &host.state;
        let item = state
            .vault()
            .unwrap()
            .create(crate::backends::portal_token_item(
                "Checkpoint fixture",
                &origin,
                "fixture-progress-session",
            ))
            .unwrap();
        let acct = mini_store::AccountRow {
            id: "acct_fixture".into(),
            portal_url: origin,
            user: json!({"id":"fixture-viewer"}),
            me: json!({"orgs":[{"id":"org_fixture","workspaces":[{"id":"ws_fixture","projects":[{"id":"prj_fixture"},{"id":"prj_other"}]}]}]}),
            status: "online".into(),
            token_item: item["id"].as_str().map(String::from),
            created_at: 0,
            updated_at: 0,
        };
        state.store.account_upsert(&acct).unwrap();
        let ctx = Context {
            account: Some(acct.id.clone()),
            org: Some("org_fixture".into()),
            workspace: "acct_fixture/ws_fixture".into(),
            project: Some("prj_fixture".into()),
        };
        let other = Context {
            project: Some("prj_other".into()),
            ..ctx.clone()
        };
        state.store.active_set(&ctx).unwrap();
        let app = InstalledApp {
            id:AGENT_ID.into(), version:"1.0.0".into(),
            manifest:serde_json::from_value(json!({"schema":"mini.app/v1","id":AGENT_ID,"name":"Fixture Agent","version":"1.0.0",
                "publisher":{"id":"mini","name":"Mini"},"capabilities":[{"id":"portal.api","reason":"Read an exact fixture."}]})).unwrap(),
            scope:Scope {kind:ScopeKind::User,id:None}, enabled:true, required:false, source:"local".into(),
            sha256:"fixture-package".into(), installed_at:123, dir:dir.path().join("app"),
        };
        state.store.app_upsert(&app).unwrap();
        state
            .store
            .grant_insert(&Grant {
                id: "fixture-portal".into(),
                app_id: AGENT_ID.into(),
                capability: "portal.api".into(),
                constraints: json!({}),
                scope: app.scope.clone(),
                decision: RuleDecision::Allow,
                granted_by: "user".into(),
                created_at: 0,
                expires_at: None,
            })
            .unwrap();
        let view = ViewAuthority {
            context: ctx.clone(),
            scope: app.scope.clone(),
            sha256: app.sha256.clone(),
            installed_at: app.installed_at,
        };
        let actor = Actor::App {
            app_id: AGENT_ID.into(),
        };
        let args =
            |expected: &Context| json!({"expectedContext":expected,"checkpointId":checkpoint});
        let denied = |result: MiniResult<CapOutput>| {
            assert!(matches!(result,Err(e) if e.code == ErrorCode::Forbidden))
        };
        let call = |expected: &Context, actor: Actor| CapCall {
            actor,
            app_id: Some(AGENT_ID.into()),
            context: ctx.clone(),
            op: "readAgentProgress".into(),
            args: args(expected),
            constraints: json!({}),
            env: crate::env::host_env(state),
        };
        denied(request(state, &app, call(&ctx, actor.clone()), None, None).await);
        denied(
            request(
                state,
                &app,
                call(&ctx, actor.clone()),
                Some("relayed-fixture"),
                Some(&view),
            )
            .await,
        );
        denied(request(state, &app, call(&other, actor.clone()), None, Some(&view)).await);
        denied(
            request(
                state,
                &app,
                call(
                    &ctx,
                    Actor::Agent {
                        app_id: AGENT_ID.into(),
                        run_id: "fixture-run".into(),
                    },
                ),
                None,
                Some(&view),
            )
            .await,
        );
        let foreign = InstalledApp {
            source: "file".into(),
            ..app.clone()
        };
        denied(
            request(
                state,
                &foreign,
                call(&ctx, actor.clone()),
                None,
                Some(&view),
            )
            .await,
        );
        assert_eq!(seen.load(Ordering::Relaxed), 0);

        let read_exact = || {
            crate::caps::call_in(
                state,
                actor.clone(),
                AGENT_ID.into(),
                None,
                "portal.api",
                "readAgentProgress",
                args(&ctx),
                None,
                Some(&view),
            )
        };
        let result = read_exact().await.unwrap();
        let CapOutput::Json(value) = result else {
            panic!("Expected a JSON checkpoint");
        };
        let mut reader_answer = answer;
        reader_answer["canRevoke"] = json!(false);
        assert_eq!(value, reader_answer);
        mode.store(1, Ordering::Relaxed);
        let (changed, ()) = tokio::join!(read_exact(), async {
            tokio::time::timeout(Duration::from_secs(5), entered.notified())
                .await
                .expect("the fixture must receive the in-flight read");
            state.store.active_set(&other).unwrap();
            release.notify_one();
        });
        denied(changed);
        state.store.active_set(&ctx).unwrap();

        for mode_value in [2, 3, 4, 5] {
            mode.store(mode_value, Ordering::Relaxed);
            let status = read_exact()
                .await
                .err()
                .expect("An unavailable or invalid checkpoint must not resolve")
                .code;
            assert_eq!(
                status,
                if mode_value >= 4 {
                    ErrorCode::NotFound
                } else {
                    ErrorCode::UpstreamError
                }
            );
        }
        assert_eq!(finalized.load(Ordering::Relaxed), 0);
        assert_eq!(seen.load(Ordering::Relaxed), 6);
        let sender = |op: &'static str, args: Value| {
            crate::caps::call_in(
                state,
                actor.clone(),
                AGENT_ID.into(),
                None,
                "portal.api",
                op,
                args,
                None,
                Some(&view),
            )
        };
        let mut malformed = share.clone();
        malformed["graphTitle"] = json!("not sent");
        assert!(
            matches!(sender("shareAgentProgress", json!({"expectedContext":ctx,"share":malformed})).await,
            Err(e) if e.code == ErrorCode::InvalidInput)
        );
        denied(
            sender(
                "shareAgentProgress",
                json!({"expectedContext":other,"share":share}),
            )
            .await,
        );
        assert_eq!(posts.load(Ordering::Relaxed), 0);
        assert!(
            matches!(sender("shareAgentProgress", json!({"expectedContext":ctx,"share":share})).await,
            Err(e) if e.code == ErrorCode::UpstreamError)
        );
        assert_eq!(posts.load(Ordering::Relaxed), 1);
        assert_eq!(receipt_reads.load(Ordering::Relaxed), 0);
        let recovered = sender(
            "checkAgentProgressSend",
            json!({"expectedContext":ctx,"requestKey":request_key}),
        )
        .await
        .unwrap();
        let CapOutput::Json(recovered) = recovered else {
            panic!("Expected an exact JSON receipt.");
        };
        assert_eq!(recovered, saved_share);
        assert_eq!(posts.load(Ordering::Relaxed), 1);
        assert_eq!(receipt_reads.load(Ordering::Relaxed), 1);

        denied(sender("revokeAgentProgress", args(&other)).await);
        assert!(matches!(
            sender("revokeAgentProgress",
                json!({"expectedContext":ctx,"checkpointId":"not-an-exact-checkpoint"})).await,
            Err(e) if e.code == ErrorCode::InvalidInput
        ));
        assert_eq!(revocations.load(Ordering::Relaxed), 0);
        denied(sender("checkAgentProgressRevocation", args(&other)).await);
        assert_eq!(revoke_reads.load(Ordering::Relaxed), 0);
        mode.store(0, Ordering::Relaxed);
        let before = sender("checkAgentProgressRevocation", args(&ctx))
            .await
            .unwrap();
        assert!(matches!(before, CapOutput::Json(reply) if reply["revoked"] == false));
        assert_eq!(revocations.load(Ordering::Relaxed), 0);
        mode.store(6, Ordering::Relaxed);
        assert!(matches!(
            sender("revokeAgentProgress", args(&ctx)).await,
            Err(e) if e.code == ErrorCode::UpstreamError
        ));
        assert_eq!(revocations.load(Ordering::Relaxed), 1);
        assert!(matches!(
            sender("checkAgentProgressRevocation", args(&ctx)).await,
            Err(e) if e.code == ErrorCode::UpstreamError
        ));
        mode.store(0, Ordering::Relaxed);
        let recovered_revoke = sender("checkAgentProgressRevocation", args(&ctx))
            .await
            .unwrap();
        assert!(matches!(recovered_revoke, CapOutput::Json(reply) if reply["revoked"] == true));
        assert_eq!(revocations.load(Ordering::Relaxed), 1);
        assert_eq!(revoke_reads.load(Ordering::Relaxed), 3);
        let revoked = sender("revokeAgentProgress", args(&ctx)).await.unwrap();
        assert!(matches!(revoked, CapOutput::Json(reply) if
            reply == json!({"revoked":true,"checkpointId":checkpoint,"projectId":"prj_fixture"})));
        assert_eq!(revocations.load(Ordering::Relaxed), 2);
        assert_eq!(receipt_reads.load(Ordering::Relaxed), 1);
        let terminal = "checkAgentProgressTerminal";
        let terminal_args = |cx: &Context| json!({"expectedContext":cx,"requestKey":request_key,"witness":witness});
        assert!(matches!(
            sender(terminal, json!({"expectedContext":ctx,"requestKey":request_key,"witness":"invalid"})).await,
            Err(e) if e.code == ErrorCode::InvalidInput
        ));
        let result = sender(terminal, terminal_args(&ctx)).await.unwrap();
        assert!(matches!(result, CapOutput::Json(reply) if reply == terminal_answer));
        denied(sender(terminal, terminal_args(&other)).await);
        assert_eq!(terminal_reads.load(Ordering::Relaxed), 1);
        for m in [7, 8, 9, 10, 12, 13] {
            mode.store(m, Ordering::Relaxed);
            assert!(matches!(sender(terminal, terminal_args(&ctx)).await,
                Err(e) if e.code == if m == 12 { ErrorCode::NotFound } else { ErrorCode::UpstreamError }));
        }
        mode.store(11, Ordering::Relaxed);
        let (changed, ()) = tokio::join!(sender(terminal, terminal_args(&ctx)), async {
            entered.notified().await;
            state.store.active_set(&other).unwrap();
            release.notify_one();
        });
        denied(changed);
        state.store.active_set(&ctx).unwrap();
        mode.store(14, Ordering::Relaxed);
        assert!(matches!(sender(terminal, terminal_args(&ctx)).await,
            Ok(CapOutput::Json(reply)) if reply["state"] == "expired"));
        assert_eq!(terminal_reads.load(Ordering::Relaxed), 9);
        assert_eq!(posts.load(Ordering::Relaxed), 1);
        assert_eq!(revocations.load(Ordering::Relaxed), 2);
        assert_eq!(finalized.load(Ordering::Relaxed), 0);
        server.abort();
    }
}
