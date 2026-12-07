//! Immutable, sender-reported progress for one named project teammate.
//! Nothing refers back to a local graph, transcript, worker or execution grant.

use crate::model::{MemberScope, MemberStatus, Project, ProjectRole, User};
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
pub const MAX_RECENT_PER_AUTHOR_PROJECT: usize = 32;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Status {
    Running,
    WaitingForReview,
    OutcomeUnknown,
    NotRunning,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::WaitingForReview => "waiting-for-review",
            Self::OutcomeUnknown => "outcome-unknown",
            Self::NotRunning => "not-running",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareIn {
    to_user_id: String,
    request_key: String,
    status: Status,
    observed_at: i64,
}

pub struct Checkpoint {
    pub id: String,
    pub project_id: String,
    pub from_user_id: String,
    pub to_user_id: String,
    pub request_key: String,
    pub status: String,
    pub observed_at: i64,
    pub shared_at: i64,
    pub revoked_at: Option<i64>,
}

fn hidden() -> MiniError {
    MiniError::not_found("Progress checkpoint not found.")
}

fn role(tx: &mut dyn Tx, project: &Project, user: &str) -> MiniResult<Option<ProjectRole>> {
    if !tx
        .org_member(&project.org_id, user)?
        .is_some_and(|m| m.status == MemberStatus::Active)
    {
        return Ok(None);
    }
    Ok(tx
        .scope_member_role(MemberScope::Project, &project.id, user)?
        .and_then(|r| ProjectRole::parse(&r).ok()))
}

fn project(tx: &mut dyn Tx, id: &str) -> MiniResult<Project> {
    tx.project_by_id(id)?.ok_or_else(hidden)
}

fn expired(row: &Checkpoint, now: i64) -> bool {
    row.shared_at <= now - RETENTION_MS
}

fn visible(tx: &mut dyn Tx, row: &Checkpoint, project: &Project, user: &User) -> MiniResult<()> {
    if expired(row, now_ms())
        || row.revoked_at.is_some()
        || (row.to_user_id != user.id && row.from_user_id != user.id)
        || role(tx, project, &row.from_user_id)?.is_none()
        || role(tx, project, &row.to_user_id)?.is_none()
    {
        return Err(hidden());
    }
    Ok(())
}

fn view(row: &Checkpoint) -> Value {
    json!({"checkpoint":{"id":row.id,"projectId":row.project_id,"fromUserId":row.from_user_id,
        "toUserId":row.to_user_id,"status":row.status,"observedAt":row.observed_at,"sharedAt":row.shared_at,"expiresAt":row.shared_at + RETENTION_MS}})
}

pub fn share(tx: &mut dyn Tx, user: &User, pid: &str, input: ShareIn) -> MiniResult<Value> {
    let project = project(tx, pid)?;
    if !matches!(
        role(tx, &project, &user.id)?,
        Some(ProjectRole::Manager | ProjectRole::Member)
    ) || !perm::can(
        tx,
        user,
        Perm::WriteCollab,
        &Target::Project(pid.to_owned()),
    )? || input.to_user_id == user.id
        || role(tx, &project, &input.to_user_id)?.is_none()
    {
        return Err(hidden());
    }
    if input.request_key.len() != 32
        || !input
            .request_key
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    {
        return Err(MiniError::invalid(
            "A progress check key must be 32 lowercase hexadecimal characters.",
        ));
    }
    let status = input.status.as_str();
    let now = now_ms();
    if let Some(row) = tx.agent_progress_receipt(pid, &user.id, &input.request_key)? {
        if expired(&row, now)
            || row.revoked_at.is_some()
            || row.to_user_id != input.to_user_id
            || row.status != status
            || row.observed_at != input.observed_at
        {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "This check key is already bound to a different, expired, or revoked checkpoint.",
            ));
        }
        return Ok(view(&row));
    }
    if input.observed_at < now - 5 * 60_000 || input.observed_at > now + 30_000 {
        return Err(MiniError::invalid(
            "Preview a current status checkpoint before sharing.",
        ));
    }
    if let Some(shared_at) = tx.agent_progress_limit_at(
        pid,
        &user.id,
        now - RETENTION_MS,
        MAX_RECENT_PER_AUTHOR_PROJECT,
    )? {
        return Err(MiniError::rate_limited(
            "The project has reached your recent progress checkpoint limit.",
            (shared_at + RETENTION_MS - now) as u64,
        ));
    }
    let row = Checkpoint {
        id: new_id("agp"),
        project_id: pid.to_owned(),
        from_user_id: user.id.clone(),
        to_user_id: input.to_user_id,
        request_key: input.request_key,
        status: status.to_owned(),
        observed_at: input.observed_at,
        shared_at: now,
        revoked_at: None,
    };
    tx.insert_agent_progress(&row)?;
    Ok(view(&row))
}

pub fn read(tx: &mut dyn Tx, user: &User, pid: &str, id: &str) -> MiniResult<Value> {
    let project = project(tx, pid)?;
    let row = tx.agent_progress_by_id(pid, id)?.ok_or_else(hidden)?;
    visible(tx, &row, &project, user)?;
    Ok(view(&row))
}

pub fn receipt(tx: &mut dyn Tx, user: &User, pid: &str, key: &str) -> MiniResult<Value> {
    let project = project(tx, pid)?;
    let row = tx
        .agent_progress_receipt(pid, &user.id, key)?
        .ok_or_else(hidden)?;
    visible(tx, &row, &project, user)?;
    Ok(view(&row))
}

/// Terminal evidence for the original sender who only retained the send key and witness.
/// No current access, unknown or swept rows, and temporary access loss are not terminal evidence.
pub fn terminal_receipt(tx: &mut dyn Tx, user: &User, pid: &str, key: &str) -> MiniResult<Value> {
    let project = project(tx, pid)?;
    if role(tx, &project, &user.id)?.is_none() {
        return Err(hidden());
    }
    let row = tx.agent_progress_receipt(pid, &user.id, key)?.ok_or_else(hidden)?;
    let state = if row.revoked_at.is_some() {
        "revoked"
    } else if expired(&row, now_ms()) {
        "expired"
    } else {
        return Err(hidden());
    };
    // Match the sender journal's exact tuple. The response contains none of its original fields.
    let tuple = json!([row.request_key, row.to_user_id, row.status, row.observed_at]).to_string();
    let witness = hex::encode(Sha256::digest(tuple.as_bytes()));
    Ok(json!({"projectId":pid,"requestKey":key,"witness":witness,"state":state}))
}

fn revocable_checkpoint(
    tx: &mut dyn Tx,
    user: &User,
    pid: &str,
    id: &str,
) -> MiniResult<Checkpoint> {
    let project = project(tx, pid)?;
    let row = tx.agent_progress_by_id(pid, id)?.ok_or_else(hidden)?;
    if expired(&row, now_ms())
        || row.from_user_id != user.id
        || role(tx, &project, &user.id)?.is_none()
    {
        return Err(hidden());
    }
    Ok(row)
}

/// Answer only whether Portal recorded revocation, not whether the recipient still has access.
pub fn revocation(tx: &mut dyn Tx, user: &User, pid: &str, id: &str) -> MiniResult<Value> {
    let row = revocable_checkpoint(tx, user, pid, id)?;
    Ok(json!({"revoked":row.revoked_at.is_some(),"checkpointId":id,"projectId":pid}))
}

pub fn revoke(tx: &mut dyn Tx, user: &User, pid: &str, id: &str) -> MiniResult<Value> {
    if revocable_checkpoint(tx, user, pid, id)?
        .revoked_at
        .is_none()
    {
        tx.revoke_agent_progress(pid, id, now_ms())?;
    }
    Ok(json!({"revoked":true,"checkpointId":id,"projectId":pid}))
}
