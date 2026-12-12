//! A separate, exact, recorded two-person recommendation on a synthetic pilot plan.
//! Nothing in this module schedules a run, applies settings, or authorizes execution.

use super::{
    audit, conflict, hash_token, missing, pilot_plan_preview, readable_rehearsal, workspace,
    Publication, Tx, User,
};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareIn {
    plan_digest: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Choice {
    Recommend,
    Hold,
}

impl Choice {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Recommend => "recommend",
            Self::Hold => "hold",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecideIn {
    plan_digest: String,
    choice: Choice,
}

const OWNER: &str = "owner";
const REVIEWER: &str = "independentReviewer";

struct Plan {
    digest: String,
    snapshot: Value,
    shared_at: i64,
}

fn plan_missing() -> MiniError {
    MiniError::not_found("No shared pilot plan is available for this rehearsal.")
}

fn plan_changed() -> MiniError {
    conflict("The exact pilot plan changed or is no longer eligible for a new decision.")
        .with_detail(json!({"code":"pilot_plan_changed"}))
}

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn stored_plan(tx: &mut dyn Tx, publication: &Publication) -> MiniResult<Option<Plan>> {
    let Some((digest, raw, shared_at)) = tx.service_pilot_plan(&publication.id)? else {
        return Ok(None);
    };
    let mut snapshot: Value = serde_json::from_str(&raw)
        .map_err(|_| MiniError::internal("The saved pilot plan cannot be read."))?;
    let field = snapshot
        .as_object_mut()
        .and_then(|s| s.remove("planDigest"));
    if field.as_ref().and_then(Value::as_str) != Some(&digest)
        || hash_token(&snapshot.to_string()) != digest
        || snapshot["publicationId"] != publication.id
    {
        return Err(MiniError::internal(
            "The saved pilot plan identity does not match.",
        ));
    }
    snapshot["planDigest"] = json!(digest);
    Ok(Some(Plan {
        digest,
        snapshot,
        shared_at,
    }))
}

fn still_current(tx: &mut dyn Tx, publication: &Publication, digest: &str) -> MiniResult<bool> {
    let Some(author) = tx.user_by_id(&publication.author_id)? else {
        return Ok(false);
    };
    match pilot_plan_preview(tx, &author, &publication.id) {
        Ok(current) => Ok(current["planDigest"] == digest),
        Err(e)
            if matches!(
                e.code,
                ErrorCode::NotFound | ErrorCode::Conflict | ErrorCode::Forbidden
            ) =>
        {
            Ok(false)
        }
        Err(e) => Err(e),
    }
}

fn role(publication: &Publication, user: &User) -> &'static str {
    if publication.author_id == user.id {
        OWNER
    } else {
        REVIEWER
    }
}

fn view(
    tx: &mut dyn Tx,
    user: &User,
    publication: &Publication,
    plan: Plan,
    decisions: &[(String, String, i64)],
    repeated: bool,
) -> MiniResult<Value> {
    let current = still_current(tx, publication, &plan.digest)?;
    let have_hold = decisions.iter().any(|(_, choice, _)| choice == "hold");
    let state = if have_hold {
        "hold"
    } else if decisions.len() == 2 {
        "both_recommend"
    } else {
        "awaiting_decisions"
    };
    let mine = role(publication, user);
    let decisions_view: Vec<_> = decisions
        .iter()
        .map(|(role, choice, at)| {
            json!({
                "role":role,"choice":choice,"recordedAt":at
            })
        })
        .collect();
    Ok(json!({
        "plan":plan.snapshot,
        "sharedAt":plan.shared_at,
        "state":state,
        "current":current,
        "canDecide":current && !decisions.iter().any(|(role, _, _)| role == mine),
        "yourRole":mine,
        "decisions":decisions_view,
        "repeated":repeated,
        "executionAuthorized":false
    }))
}

pub fn read(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let publication = readable_rehearsal(tx, user, id)?;
    let plan = stored_plan(tx, &publication)?.ok_or_else(plan_missing)?;
    let decisions = tx.service_pilot_plan_decisions(id)?;
    view(tx, user, &publication, plan, &decisions, false)
}

pub fn share(tx: &mut dyn Tx, user: &User, id: &str, input: ShareIn) -> MiniResult<Value> {
    let publication = readable_rehearsal(tx, user, id)?;
    if publication.author_id != user.id {
        return Err(missing());
    }
    if !valid_digest(&input.plan_digest) {
        return Err(plan_changed());
    }
    if let Some(existing) = stored_plan(tx, &publication)? {
        if existing.digest != input.plan_digest {
            return Err(plan_changed());
        }
        let decisions = tx.service_pilot_plan_decisions(id)?;
        return view(tx, user, &publication, existing, &decisions, true);
    }
    let snapshot = pilot_plan_preview(tx, user, id)?;
    if snapshot["planDigest"] != input.plan_digest {
        return Err(plan_changed());
    }
    let at = now_ms();
    tx.insert_service_pilot_plan(id, &input.plan_digest, &snapshot.to_string(), at)?;
    let org = workspace(tx, &publication.provider_workspace_id)?.org_id;
    audit(
        tx,
        Some(&org),
        Some(user),
        "agent_service.pilot_plan_shared",
        "agent_service",
        &publication.service_id,
        json!({"publicationId":id,"serviceRevision":publication.revision}),
    )?;
    view(
        tx,
        user,
        &publication,
        Plan {
            digest: input.plan_digest,
            snapshot,
            shared_at: at,
        },
        &[],
        false,
    )
}

pub fn decide(tx: &mut dyn Tx, user: &User, id: &str, input: DecideIn) -> MiniResult<Value> {
    let publication = readable_rehearsal(tx, user, id)?;
    let plan = stored_plan(tx, &publication)?.ok_or_else(plan_missing)?;
    if plan.digest != input.plan_digest {
        return Err(plan_changed());
    }
    let actor_role = role(&publication, user);
    let new_choice = input.choice.as_str();
    let decisions = tx.service_pilot_plan_decisions(id)?;
    if let Some((_, recorded, _)) = decisions.iter().find(|(role, _, _)| role == actor_role) {
        if recorded != new_choice {
            return Err(conflict(
                "Your decision on this exact pilot plan is already recorded.",
            ));
        }
        return view(tx, user, &publication, plan, &decisions, true);
    }
    if !still_current(tx, &publication, &plan.digest)? {
        return Err(plan_changed());
    }
    tx.insert_service_pilot_plan_decision(id, actor_role, new_choice, now_ms())?;
    let workspace_id = if actor_role == OWNER {
        &publication.provider_workspace_id
    } else {
        &publication.reviewer_workspace_id
    };
    let org = workspace(tx, workspace_id)?.org_id;
    audit(
        tx,
        Some(&org),
        Some(user),
        "agent_service.pilot_plan_decision",
        "agent_service",
        &publication.service_id,
        json!({"publicationId":id,"serviceRevision":publication.revision,"role":actor_role,"choice":new_choice}),
    )?;
    let decisions = tx.service_pilot_plan_decisions(id)?;
    view(tx, user, &publication, plan, &decisions, false)
}
