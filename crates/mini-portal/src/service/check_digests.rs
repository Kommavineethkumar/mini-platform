//! A recurring project check's digest, published once per period, and who saw a project update (Prompt 34).
//!
//! The check itself (its owner, pinned project, schedule, filters and run ledger) lives in the owner's Check-ins app on
//! their host (`apps/checkin/src/projectcheck.ts`); the portal only holds what must be shared and safe against retries:
//!
//! * [`publish`] posts the digest as an ordinary project update, at most once per `(project, checkKey, period)`. A second
//!   call for the same period (a duplicate wake, a retry after the answer was lost, the owner's other device) returns the
//!   first update with `created: false` and writes nothing. The caller needs `WriteTasks` on the project at that moment,
//!   so an owner who lost access cannot publish. It is audited as `project_check.publish` with ids only (no title, no
//!   body): an org webhook that takes every audit row learns that a digest was published, never what it said, and no
//!   live event or federation delivery carries it. A digest never sets the project's health or latest check-in.
//! * [`audience`] lists everyone who can open the project (and so read the digest): org owners and admins, workspace
//!   members and project members who pass `ViewProject`, not only the project's own member list.
//! * [`mark_seen`] records the first time someone other than the author opened an update; [`seen`] reads it back
//!   (names for the author and project managers, a count for everyone else who can view the project).

use super::audit;
use super::orgs::{find_project, find_ws};
use super::project_management::update_json;
use crate::model::{MemberScope, MemberStatus, ProjectHealth, ProjectUpdate, User};
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::check_digest::CheckPublication;
use crate::store::Tx;
use mini_contract::{new_id, MiniError, MiniResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn token(v: Option<&Value>, what: &str, max: usize) -> MiniResult<String> {
    let t = v.and_then(Value::as_str).unwrap_or("").trim();
    let ok = !t.is_empty() && t.len() <= max && t.chars().all(|c| c.is_ascii_alphanumeric() || "._:-".contains(c));
    if !ok {
        return Err(MiniError::invalid(format!("{what} must be 1–{max} letters, digits, '.', '_', ':' or '-'.")));
    }
    Ok(t.to_string())
}

fn publication_json(p: &CheckPublication) -> Value {
    json!({"projectId": p.project_id, "checkKey": p.check_key, "period": p.period, "updateId": p.update_id,
        "authorId": p.author_id, "createdAt": p.created_at})
}

/// `POST /projects/{p}/check-digests {checkKey, period, title?, body, health}` → `{update, publication, created}`.
pub fn publish(tx: &mut Tx<'_>, user: &User, project_id: &str, b: Value, now: i64) -> MiniResult<Value> {
    if let Some(extra) = b.as_object().and_then(|o| o.keys().find(|k| !["checkKey", "period", "title", "body", "health"].contains(&k.as_str()))) {
        return Err(MiniError::invalid(format!("Unknown field '{extra}'.")));
    }
    let project = find_project(tx, project_id)?;
    perm::require(tx, user, Perm::WriteTasks, &Target::Project(project.id.clone()))?;
    let check_key = token(b.get("checkKey"), "checkKey", 120)?;
    let period = token(b.get("period"), "period", 32)?;
    if let Some(p) = tx.check_publication(&project.id, &check_key, &period)? {
        let update = match tx.project_update_by_id(&p.update_id)? {
            Some(u) => update_json(tx, &u)?,
            None => Value::Null,
        };
        return Ok(json!({"update": update, "publication": publication_json(&p), "created": false}));
    }
    let health = ProjectHealth::parse(b.get("health").and_then(Value::as_str).unwrap_or(""))?;
    let title = b.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(String::from);
    if title.as_ref().is_some_and(|t| t.chars().count() > 200 || t.chars().any(char::is_control)) {
        return Err(MiniError::invalid("title must be at most 200 characters and contain no control characters."));
    }
    let body = b.get("body").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if body.is_empty() || body.chars().count() > 10_000 || body.chars().any(|c| c.is_control() && !"\n\r\t".contains(c)) {
        return Err(MiniError::invalid("body must be 1–10,000 characters."));
    }
    let hits: Vec<_> = title.as_deref().map(redact::scan).unwrap_or_default().into_iter().chain(redact::scan(&body)).collect();
    if !hits.is_empty() {
        return Err(MiniError::invalid("This digest contains what looks like a secret. Remove it before publishing.")
            .with_detail(json!({"code": "secret_detected", "findings": hits.iter().map(|f| json!({"kind": f.kind, "line": f.line})).collect::<Vec<_>>()})));
    }
    let update = ProjectUpdate {
        id: new_id("pup"),
        project_id: project.id.clone(),
        org_id: project.org_id.clone(),
        workspace_id: project.workspace_id.clone(),
        author_id: user.id.clone(),
        health,
        title,
        body,
        created_at: now,
    };
    tx.insert_project_update(&update)?;
    let p = CheckPublication { project_id: project.id.clone(), check_key, period, update_id: update.id.clone(), author_id: user.id.clone(), created_at: now };
    tx.check_publication_insert(&p)?;
    // Not `project_update.create`: its detail carries the title, and it is mapped to a live event.
    audit(tx, Some(&update.org_id), Some(user), "project_check.publish", "project_update", &update.id,
        json!({"workspaceId": update.workspace_id, "projectId": update.project_id, "checkKey": p.check_key, "period": p.period}))?;
    Ok(json!({"update": update_json(tx, &update)?, "publication": publication_json(&p), "created": true}))
}

/// `GET /projects/{p}/check-digests/audience` → `{readers: [{userId, name}]}`: who can read what is published there.
/// For the publisher (`WriteTasks`), so a check can show its owner the real audience and notice when it grows.
pub fn audience(tx: &mut Tx<'_>, user: &User, project_id: &str) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    let target = Target::Project(project.id.clone());
    perm::require(tx, user, Perm::WriteTasks, &target)?;
    let mut ids: std::collections::BTreeSet<String> = tx
        .org_members(&project.org_id)?
        .into_iter()
        .filter(|(m, _)| m.status == MemberStatus::Active && m.role.is_admin())
        .map(|(m, _)| m.user_id)
        .collect();
    ids.extend(tx.scope_members(MemberScope::Workspace, &project.workspace_id)?.into_iter().map(|m| m.user_id));
    ids.extend(tx.scope_members(MemberScope::Project, &project.id)?.into_iter().map(|m| m.user_id));
    let named = super::project_shares::named_people(tx, user, &project)?;
    let workspace = find_ws(tx, &project.workspace_id)?.name;
    let mut readers = Vec::new();
    for id in ids {
        let Some(person) = tx.user_by_id(&id)? else { continue };
        if perm::can(tx, &person, Perm::ViewProject, &target)? {
            // Counted, and the same one each time, so a check still notices when its audience grows; just not named.
            readers.push(if named.as_ref().is_none_or(|n| n.contains(&person.id)) {
                json!({"userId": person.id, "name": person.name})
            } else {
                let mark = hex::encode(Sha256::digest(format!("{}:{}", project.id, person.id)));
                json!({"userId": format!("reader_{}", &mark[..16]), "name": format!("Someone in {workspace}")})
            });
        }
    }
    Ok(json!({"readers": readers}))
}

fn viewable(tx: &mut Tx<'_>, user: &User, update_id: &str) -> MiniResult<ProjectUpdate> {
    let update = tx.project_update_by_id(update_id)?.ok_or_else(|| MiniError::not_found("Project update not found."))?;
    perm::require(tx, user, Perm::ViewProject, &Target::Project(update.project_id.clone()))?;
    Ok(update)
}

/// `POST /project-updates/{id}/seen` → `{recorded}`. The author opening their own update is not recorded.
pub fn mark_seen(tx: &mut Tx<'_>, user: &User, update_id: &str, now: i64) -> MiniResult<Value> {
    let update = viewable(tx, user, update_id)?;
    if update.author_id == user.id {
        return Ok(json!({"recorded": false, "reason": "author"}));
    }
    Ok(json!({"recorded": tx.update_view_put(&update.id, &user.id, now)?}))
}

/// `GET /project-updates/{id}/seen` → `{updateId, count, seen: [{userId, name, seenAt}] | null}`.
pub fn seen(tx: &mut Tx<'_>, user: &User, update_id: &str) -> MiniResult<Value> {
    let update = viewable(tx, user, update_id)?;
    let views = tx.update_views(&update.id)?;
    let names = update.author_id == user.id || perm::can(tx, user, Perm::ManageProject, &Target::Project(update.project_id.clone()))?;
    let seen = if names {
        let mut out = Vec::new();
        for v in &views {
            let name = tx.user_by_id(&v.user_id)?.map(|u| u.name).unwrap_or_else(|| "Unknown".into());
            out.push(json!({"userId": v.user_id, "name": name, "seenAt": v.seen_at}));
        }
        Value::Array(out)
    } else {
        Value::Null
    };
    Ok(json!({"updateId": update.id, "count": views.len(), "seen": seen}))
}
