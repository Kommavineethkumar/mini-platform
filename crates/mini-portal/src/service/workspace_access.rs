//! Asking to join a workspace you cannot see, and deciding those requests (docs/PORTAL_API.md § Workspace access
//! requests).
//!
//! Privacy: a workspace is invisible to org members who are not in it (`Perm::ViewWorkspace`). This module opens one
//! narrow window for non-guest, non-admin org members: the *names* of the workspaces they are not in, and the display
//! names (no ids, no emails) of up to [`APPROVERS_SHOWN`] people who would decide — the workspace's admins, or the
//! org's admins when it has none. Member counts, projects and member lists stay hidden.

use super::*;
use crate::store::workspace_access::WorkspaceAccessRequest;

pub const APPROVERS_SHOWN: usize = 3;

#[derive(Deserialize)]
pub struct DecisionIn {
    pub decision: String,
}

fn request_json(r: &WorkspaceAccessRequest) -> Value {
    json!({"id": r.id, "workspaceId": r.workspace_id, "status": r.status, "createdAt": r.created_at,
           "decidedAt": r.decided_at})
}

/// Whether the caller is an active org member who is not a guest, and so may ask.
fn can_ask(tx: &mut Tx<'_>, user: &User, org_id: &str) -> MiniResult<bool> {
    Ok(tx
        .org_member(org_id, &user.id)?
        .is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest))
}

/// Whether a pending request still waits for an answer: not once they are in (somebody added them, or an invite did), are an
/// admin who opens every workspace, or have left. One who left and is brought back asks again by it.
fn still_asks(tx: &mut Tx<'_>, r: &WorkspaceAccessRequest) -> MiniResult<bool> {
    let may = tx.org_member(&r.org_id, &r.user_id)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest && !m.role.is_admin());
    Ok(may && tx.scope_member_role(MemberScope::Workspace, &r.workspace_id, &r.user_id)?.is_none())
}

/// Names of who would decide a request for this workspace.
fn approver_names(tx: &mut Tx<'_>, w: &Workspace) -> MiniResult<Vec<String>> {
    let mut names = Vec::new();
    for m in tx.scope_members(MemberScope::Workspace, &w.id)? {
        // Somebody who became a guest, or is on the way out, keeps the seat and decides nothing (`perm::allowed`).
        if m.role == WsRole::Admin.as_str()
            && tx.org_member(&w.org_id, &m.user_id)?.is_some_and(|x| x.status == MemberStatus::Active && x.role != OrgRole::Guest)
        {
            names.push(m.name);
        }
    }
    if names.is_empty() {
        names = tx
            .org_members_after(&w.org_id, "", 200)?
            .into_iter()
            .filter(|(m, _)| m.status == MemberStatus::Active && m.role.is_admin())
            .map(|(_, u)| u.name)
            .collect();
    }
    names.truncate(APPROVERS_SHOWN);
    Ok(names)
}

/// `GET /orgs/{org}/workspace-access`: what the caller can ask for, what they asked, and what they can decide.
pub fn overview(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let workspaces = tx.workspaces_for_org(&org.id)?;
    let org_admin = user.is_operator || tx.org_member(&org.id, &user.id)?.is_some_and(|m| m.role.is_admin());
    let mine = tx.access_requests_for_user(&org.id, &user.id)?;
    let mut available = Vec::new();
    if !org_admin && can_ask(tx, user, &org.id)? {
        for w in &workspaces {
            if tx.scope_member_role(MemberScope::Workspace, &w.id, &user.id)?.is_some() {
                continue;
            }
            let pending = mine.iter().find(|r| r.workspace_id == w.id && r.status == "pending");
            available.push(json!({"workspaceId": w.id, "name": w.name, "slug": w.slug,
                                  "approvers": approver_names(tx, w)?, "request": pending.map(request_json)}));
        }
    }
    let name_of = |id: &str| workspaces.iter().find(|w| w.id == id).map(|w| w.name.clone());
    let named = |r: &WorkspaceAccessRequest| {
        let mut v = request_json(r);
        v["workspaceName"] = json!(name_of(&r.workspace_id));
        v
    };
    let mut mine_json: Vec<Value> = mine.iter().map(named).collect();
    // Somebody let them in another way: what they asked for has come true.
    for (r, v) in mine.iter().zip(&mut mine_json) {
        if r.status == "pending" && !still_asks(tx, r)? {
            v["status"] = json!("approved");
        }
    }
    let withdrawals: Vec<Value> = tx.recent_access_withdrawals(&org.id, &user.id)?.iter().map(named).collect();
    let mut to_decide = Vec::new();
    for r in tx.access_requests_pending_for_org(&org.id)? {
        let Some(w) = workspaces.iter().find(|w| w.id == r.workspace_id) else { continue };
        if !perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))? {
            continue;
        }
        if !still_asks(tx, &r)? {
            continue;
        }
        let Some(who) = tx.user_by_id(&r.user_id)? else { continue };
        let mut v = request_json(&r);
        v["workspaceName"] = json!(w.name);
        v["requester"] = json!({"userId": who.id, "name": who.name, "email": who.email});
        to_decide.push(v);
    }
    Ok(json!({"available": available, "mine": mine_json, "toDecide": to_decide, "recentWithdrawals": withdrawals}))
}

/// `POST /workspaces/{ws}/access-requests`: the caller asks to join. Asking again while one is pending answers with it.
pub fn request(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<Value> {
    let w = super::orgs::find_ws(tx, ws)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(w.org_id.clone()))?;
    if !can_ask(tx, user, &w.org_id)? {
        return Err(MiniError::forbidden("Only members of this organisation can ask to join a workspace."));
    }
    let org_admin = tx.org_member(&w.org_id, &user.id)?.is_some_and(|m| m.role.is_admin());
    if org_admin || tx.scope_member_role(MemberScope::Workspace, &w.id, &user.id)?.is_some() {
        return Err(conflict("You can already open this workspace."));
    }
    if let Some(existing) = tx.access_request_pending(&w.id, &user.id)? {
        return Ok(json!({"request": request_json(&existing), "approvers": approver_names(tx, &w)?}));
    }
    let r = WorkspaceAccessRequest {
        id: new_id("war"),
        org_id: w.org_id.clone(),
        workspace_id: w.id.clone(),
        user_id: user.id.clone(),
        status: "pending".into(),
        created_at: now_ms(),
        decided_by: None,
        decided_at: None,
    };
    tx.access_request_insert(&r)?;
    audit(tx, Some(&w.org_id), Some(user), "workspace.access_request", "workspace", &w.id,
          json!({"requestId": r.id, "workspaceId": w.id}))?;
    Ok(json!({"request": request_json(&r), "approvers": approver_names(tx, &w)?}))
}

/// `GET /workspaces/{ws}/access-requests`: pending requests, for those who manage the workspace.
pub fn list_pending(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<Value> {
    let w = super::orgs::find_ws(tx, ws)?;
    perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))?;
    let mut out = Vec::new();
    for r in tx.access_requests_pending_for_workspace(&w.id)? {
        if !still_asks(tx, &r)? {
            continue;
        }
        let Some(who) = tx.user_by_id(&r.user_id)? else { continue };
        let mut v = request_json(&r);
        v["requester"] = json!({"userId": who.id, "name": who.name, "email": who.email});
        out.push(v);
    }
    Ok(json!({"requests": out}))
}

/// `POST /workspaces/{ws}/access-requests/{id}/decision`: approving adds the requester as a workspace `member`.
pub fn decide(tx: &mut Tx<'_>, user: &User, ws: &str, id: &str, input: DecisionIn) -> MiniResult<Value> {
    let w = super::orgs::find_ws(tx, ws)?;
    perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))?;
    let approve = match input.decision.as_str() {
        "approve" => true,
        "deny" => false,
        _ => return Err(MiniError::invalid("Decision must be 'approve' or 'deny'.")),
    };
    let r = tx
        .access_request_by_id(id)?
        .filter(|r| r.workspace_id == w.id)
        .ok_or_else(|| MiniError::not_found("Access request not found."))?;
    if r.status != "pending" {
        return Err(conflict(format!("This request was already {}.", r.status)));
    }
    if approve {
        let active = tx
            .org_member(&w.org_id, &r.user_id)?
            .is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest);
        if !active {
            return Err(conflict("The requester is no longer an active member of the organisation."));
        }
        if tx.scope_member_role(MemberScope::Workspace, &w.id, &r.user_id)?.is_none() {
            tx.set_scope_member(MemberScope::Workspace, &w.id, &r.user_id, WsRole::Member.as_str())?;
            super::profiles::bring_hours(tx, &w.id, &r.user_id)?;
            super::project_access::clear_returned(tx, &w.org_id, &r.user_id)?;
        }
    }
    let status = if approve { "approved" } else { "denied" };
    let at = now_ms();
    if !tx.access_request_decide(&r.id, status, &user.id, at)? {
        return Err(conflict("This request was already decided."));
    }
    audit(tx, Some(&w.org_id), Some(user), "workspace.access_request.decide", "workspace", &w.id,
          json!({"requestId": r.id, "userId": r.user_id, "decision": status,
                 "role": approve.then_some(WsRole::Member.as_str()), "workspaceId": w.id}))?;
    let mut done = r.clone();
    done.status = status.into();
    done.decided_by = Some(user.id.clone());
    done.decided_at = Some(at);
    Ok(json!({"request": request_json(&done)}))
}

/// Read the requester's exact retained request, independently of the paged overview.
pub fn read_own_request(tx: &mut Tx<'_>, user: &User, ws: &str, id: &str) -> MiniResult<Value> {
    let w = super::orgs::find_ws(tx, ws)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(w.org_id.clone()))?;
    let retained = match tx.access_request_by_id(id)? {
        Some(request) => Some(request),
        None => tx.access_withdrawal_receipt(id)?,
    };
    let r = retained
        .filter(|r| r.org_id == w.org_id && r.workspace_id == w.id && r.user_id == user.id)
        .ok_or_else(|| MiniError::not_found("Access request not found."))?;
    Ok(json!({"request": request_json(&r)}))
}

/// `POST /workspaces/{ws}/access-requests/{id}/withdraw`: the requester takes back their own pending request. Anyone
/// else's request answers `404`, as if it were not there (workspace admins deny instead); a decided one is `409`.
pub fn withdraw(tx: &mut Tx<'_>, user: &User, ws: &str, id: &str) -> MiniResult<Value> {
    let w = super::orgs::find_ws(tx, ws)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(w.org_id.clone()))?;
    let r = tx
        .access_request_by_id(id)?
        .filter(|r| r.workspace_id == w.id && r.user_id == user.id)
        .ok_or_else(|| MiniError::not_found("Access request not found."))?;
    if r.status != "pending" {
        return Err(conflict(format!("This request was already {}.", r.status)));
    }
    if !tx.access_request_withdraw(&r.id, &user.id, now_ms())? {
        return Err(conflict("This request was already decided."));
    }
    audit(tx, Some(&w.org_id), Some(user), "workspace.access_request.withdraw", "workspace", &w.id,
          json!({"requestId": r.id, "workspaceId": w.id}))?;
    Ok(json!({"withdrawn": true, "id": r.id}))
}
