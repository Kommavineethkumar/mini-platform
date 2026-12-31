//! A removed teammate asking to be let back into a project, and the project's managers deciding (docs/PORTAL_API.md
//! § Project access requests).
//!
//! Privacy: a project is invisible to people who cannot open it (`Perm::ViewProject`), and its `404` is the same whether it
//! exists or not. The only window here is the removal notice: someone who was removed from *this* project (a
//! project-scoped notice, see `service::project_access`) already knows its name and who removed them, so they may ask
//! to be let back in. Anyone else gets the same `404` an unknown project gives. The answer names no approvers and says
//! nothing about who is in the project now.

use super::*;
use crate::service::orgs::{find_project, MemberIn};
use crate::store::project_access_request::ProjectAccessRequest;

#[derive(Deserialize)]
pub struct DecisionIn {
    pub decision: String,
    /// The project role to add them back with when approving: `manager`, `member` (default) or `viewer`.
    #[serde(default)]
    pub role: Option<String>,
}

fn request_json(r: &ProjectAccessRequest) -> Value {
    json!({"id": r.id, "projectId": r.project_id, "status": r.status, "createdAt": r.created_at,
           "decidedAt": r.decided_at})
}

fn not_found() -> MiniError {
    MiniError::not_found("Project not found.")
}

/// The project the caller was removed from and still cannot open, with the name they were told; `404` otherwise.
fn lost_project(tx: &mut Tx<'_>, user: &User, project: &str) -> MiniResult<(Project, String)> {
    let p = tx.project_by_id(project)?.ok_or_else(not_found)?;
    let notice = tx
        .access_notices_for_user(&user.id)?
        .into_iter()
        .find(|n| n.scope_kind == "project" && n.scope_id == p.id)
        .ok_or_else(not_found)?;
    let active = tx.org_member(&notice.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active);
    if !active {
        return Err(not_found());
    }
    if perm::can(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))? {
        return Err(conflict("You can already open this project."));
    }
    Ok((p, notice.scope_name))
}

/// `POST /projects/{p}/access-requests`: someone removed from the project asks to be let back in. Asking again while
/// one is pending answers with it.
pub fn request(tx: &mut Tx<'_>, user: &User, project: &str) -> MiniResult<Value> {
    let (p, _) = lost_project(tx, user, project)?;
    if let Some(existing) = tx.project_access_request_pending(&p.id, &user.id)? {
        return Ok(json!({"request": request_json(&existing)}));
    }
    let org_id = tx.workspace_by_id(&p.workspace_id)?.map(|w| w.org_id).ok_or_else(not_found)?;
    let r = ProjectAccessRequest {
        id: new_id("par"),
        org_id: org_id.clone(),
        project_id: p.id.clone(),
        user_id: user.id.clone(),
        status: "pending".into(),
        created_at: now_ms(),
        decided_by: None,
        decided_at: None,
    };
    tx.project_access_request_insert(&r)?;
    audit(tx, Some(&org_id), Some(user), "project.access_request", "project", &p.id,
          json!({"requestId": r.id, "projectId": p.id}))?;
    Ok(json!({"request": request_json(&r)}))
}

/// `POST /projects/{p}/access-requests/{id}/withdraw`: the requester takes back their own pending request. Anyone
/// else's request answers `404`; a decided one is `409`.
pub fn withdraw(tx: &mut Tx<'_>, user: &User, project: &str, id: &str) -> MiniResult<Value> {
    let r = tx
        .project_access_request_by_id(id)?
        .filter(|r| r.project_id == project && r.user_id == user.id)
        .ok_or_else(|| MiniError::not_found("Access request not found."))?;
    if r.status != "pending" {
        return Err(conflict(format!("This request was already {}.", r.status)));
    }
    if !tx.project_access_request_withdraw(&r.id, &user.id)? {
        return Err(conflict("This request was already decided."));
    }
    audit(tx, Some(&r.org_id), Some(user), "project.access_request.withdraw", "project", &r.project_id,
          json!({"requestId": r.id, "projectId": r.project_id}))?;
    Ok(json!({"withdrawn": true, "id": r.id}))
}

/// `None` for a request that waits for nobody any more: they can open the project (somebody let them in), or have left.
fn with_requester(tx: &mut Tx<'_>, r: &ProjectAccessRequest) -> MiniResult<Option<Value>> {
    if !tx.org_member(&r.org_id, &r.user_id)?.is_some_and(|m| m.status == MemberStatus::Active)
        || tx.scope_member_role(MemberScope::Project, &r.project_id, &r.user_id)?.is_some()
    {
        return Ok(None);
    }
    let Some(who) = tx.user_by_id(&r.user_id)? else { return Ok(None) };
    let mut v = request_json(r);
    v["requester"] = json!({"userId": who.id, "name": who.name, "email": who.email});
    Ok(Some(v))
}

/// `GET /projects/{p}/access-requests`: pending requests, for those who manage the project.
pub fn list_pending(tx: &mut Tx<'_>, user: &User, project: &str) -> MiniResult<Value> {
    let p = find_project(tx, project)?;
    perm::require(tx, user, Perm::ManageProject, &Target::Project(p.id.clone()))?;
    let mut out = Vec::new();
    for r in tx.project_access_requests_pending_for_project(&p.id)? {
        out.extend(with_requester(tx, &r)?);
    }
    Ok(json!({"requests": out}))
}

/// `GET /orgs/{org}/project-access-requests`: the caller's own requests (named as their removal notice named the
/// project), and the pending ones in projects they manage.
pub fn overview(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let notices = tx.access_notices_for_user(&user.id)?;
    let mut mine = Vec::new();
    for r in tx.project_access_requests_for_user(&org.id, &user.id)? {
        let mut v = request_json(&r);
        let told = notices.iter().find(|n| n.scope_kind == "project" && n.scope_id == r.project_id).map(|n| n.scope_name.clone());
        let name = match told {
            Some(n) => Some(n),
            // let back in since: they can see it, so its current name is theirs to know
            None if perm::can(tx, user, Perm::ViewProject, &Target::Project(r.project_id.clone())).unwrap_or(false) => {
                tx.project_by_id(&r.project_id)?.map(|p| p.name)
            }
            None => None,
        };
        v["projectName"] = json!(name);
        mine.push(v);
    }
    let mut to_decide = Vec::new();
    for r in tx.project_access_requests_pending_for_org(&org.id)? {
        if !perm::can(tx, user, Perm::ManageProject, &Target::Project(r.project_id.clone())).unwrap_or(false) {
            continue;
        }
        let Some(mut v) = with_requester(tx, &r)? else { continue };
        v["projectName"] = json!(tx.project_by_id(&r.project_id)?.map(|p| p.name));
        to_decide.push(v);
    }
    Ok(json!({"mine": mine, "toDecide": to_decide}))
}

/// `POST /projects/{p}/access-requests/{id}/decision`: approving adds the requester back through the project member
/// list (same checks, audit and notice clean-up as `POST /projects/{p}/members`), as a `member` unless a role is given.
pub fn decide(tx: &mut Tx<'_>, user: &User, project: &str, id: &str, input: DecisionIn) -> MiniResult<Value> {
    let p = find_project(tx, project)?;
    perm::require(tx, user, Perm::ManageProject, &Target::Project(p.id.clone()))?;
    let approve = match input.decision.as_str() {
        "approve" => true,
        "deny" => false,
        _ => return Err(MiniError::invalid("Decision must be 'approve' or 'deny'.")),
    };
    let r = tx
        .project_access_request_by_id(id)?
        .filter(|r| r.project_id == p.id)
        .ok_or_else(|| MiniError::not_found("Access request not found."))?;
    if r.status != "pending" {
        return Err(conflict(format!("This request was already {}.", r.status)));
    }
    let role = input.role.unwrap_or_else(|| ProjectRole::Member.as_str().to_string());
    if approve {
        let active = tx.org_member(&r.org_id, &r.user_id)?.is_some_and(|m| m.status == MemberStatus::Active);
        if !active {
            return Err(conflict("The requester is no longer an active member of the organisation."));
        }
        if tx.scope_member_role(MemberScope::Project, &p.id, &r.user_id)?.is_none() {
            super::orgs::add_scope_member(tx, user, MemberScope::Project, &p.id, MemberIn { user_id: r.user_id.clone(), role: role.clone(), from: None })?;
        }
    }
    let status = if approve { "approved" } else { "denied" };
    let at = now_ms();
    if !tx.project_access_request_decide(&r.id, status, &user.id, at)? {
        return Err(conflict("This request was already decided."));
    }
    audit(tx, Some(&r.org_id), Some(user), "project.access_request.decide", "project", &p.id,
          json!({"requestId": r.id, "userId": r.user_id, "decision": status, "role": approve.then_some(role), "projectId": p.id}))?;
    let mut done = r.clone();
    done.status = status.into();
    done.decided_by = Some(user.id.clone());
    done.decided_at = Some(at);
    Ok(json!({"request": request_json(&done)}))
}
