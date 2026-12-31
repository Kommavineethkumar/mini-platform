//! Periodic access review snapshots and removal decisions.

use super::{audit, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{MiniError, MiniResult, new_id, now_ms};
use serde_json::{Value, json};

fn target(r: &AccessReviewRow) -> Target {
    if r.scope_kind == "workspace" {
        Target::Workspace(r.scope_id.clone())
    } else {
        Target::Org(r.org_id.clone())
    }
}

fn require_reviewer(tx: &mut Tx<'_>, user: &User, r: &AccessReviewRow) -> MiniResult<()> {
    perm::require(
        tx,
        user,
        if r.scope_kind == "workspace" {
            Perm::ManageWorkspace
        } else {
            Perm::ManageOrg
        },
        &target(r),
    )
}

fn review_json(r: &AccessReviewRow) -> Value {
    json!({"id":r.id,"orgId":r.org_id,"scopeKind":r.scope_kind,"scopeId":r.scope_id,"title":r.title,"status":r.status,"dueAt":r.due_at,"createdBy":r.created_by,"createdAt":r.created_at,"closedAt":r.closed_at})
}

fn full_review(tx: &mut Tx<'_>, r: &AccessReviewRow) -> MiniResult<Value> {
    let mut items = Vec::new();
    for i in tx.access_review_items(&r.id)? {
        items.push(json!({"user":user_brief(tx,&i.user_id)?,"roleSnapshot":i.role_snapshot,"decision":i.decision,"reviewerId":i.reviewer_id,"note":i.note,"decidedAt":i.decided_at}));
    }
    Ok(json!({"review":review_json(r),"items":items}))
}

/// Who else than the org's admins reads this review, for its event: the admins of the workspace it is about.
fn told(tx: &mut Tx<'_>, r: &AccessReviewRow) -> MiniResult<Value> {
    if r.scope_kind != "workspace" {
        return Ok(json!([]));
    }
    let admins = tx.scope_members(MemberScope::Workspace, &r.scope_id)?.into_iter().filter(|m| m.role == "admin");
    Ok(admins.map(|m| m.user_id).collect())
}

pub fn list(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    scope_kind: Option<&str>,
    scope_id: Option<&str>,
) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut visible = Vec::new();
    for r in tx.access_reviews_for_org(&org.id)? {
        if scope_kind.is_some_and(|k| k != r.scope_kind)
            || scope_id.is_some_and(|id| id != r.scope_id)
        {
            continue;
        }
        let permission = if r.scope_kind == "workspace" {
            Perm::ManageWorkspace
        } else {
            Perm::ManageOrg
        };
        if perm::can(tx, user, permission, &target(&r))? {
            visible.push(r);
        }
    }
    Ok(json!({"reviews":visible.iter().map(review_json).collect::<Vec<_>>()}))
}

pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let kind = body["scopeKind"]
        .as_str()
        .filter(|k| !k.is_empty())
        .unwrap_or("org");
    let (scope_id, target) = match kind {
        "org" => (org.id.clone(), Target::Org(org.id.clone())),
        "workspace" => {
            let id = body["scopeId"].as_str().unwrap_or_default();
            let w = tx
                .workspace_by_id(id)?
                .ok_or_else(|| MiniError::not_found("Workspace not found."))?;
            if w.org_id != org.id {
                return Err(MiniError::invalid(
                    "Workspace does not belong to this organisation.",
                ));
            }
            (w.id.clone(), Target::Workspace(w.id))
        }
        _ => return Err(MiniError::invalid("scopeKind must be org or workspace.")),
    };
    perm::require(
        tx,
        user,
        if kind == "workspace" {
            Perm::ManageWorkspace
        } else {
            Perm::ManageOrg
        },
        &target,
    )?;
    let title = body["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Access review");
    if title.chars().count() > 200 || title.chars().any(char::is_control) {
        return Err(MiniError::invalid("title must be 1–200 characters."));
    }
    let due = match body.get("dueAt") {
        None | Some(Value::Null) => None,
        Some(value) => Some(value.as_i64().filter(|t| *t > 0).ok_or_else(|| {
            MiniError::invalid("dueAt must be a positive Unix millisecond timestamp.")
        })?),
    };
    let now = now_ms();
    let r = AccessReviewRow {
        id: new_id("arv"),
        org_id: org.id.clone(),
        scope_kind: kind.into(),
        scope_id: scope_id.clone(),
        title: title.into(),
        status: "open".into(),
        due_at: due,
        created_by: user.id.clone(),
        created_at: now,
        closed_at: None,
    };
    tx.insert_access_review(&r)?;
    if kind == "org" {
        for (m, _) in tx
            .org_members(&org.id)?
            .into_iter()
            .filter(|(m, _)| m.status == MemberStatus::Active)
        {
            tx.insert_access_review_item(&AccessReviewItemRow {
                review_id: r.id.clone(),
                user_id: m.user_id,
                role_snapshot: m.role.as_str().into(),
                decision: "pending".into(),
                reviewer_id: None,
                note: None,
                decided_at: None,
            })?;
        }
    } else {
        for m in tx.scope_members(MemberScope::Workspace, &scope_id)? {
            tx.insert_access_review_item(&AccessReviewItemRow {
                review_id: r.id.clone(),
                user_id: m.user_id,
                role_snapshot: m.role,
                decision: "pending".into(),
                reviewer_id: None,
                note: None,
                decided_at: None,
            })?;
        }
    }
    let told = told(tx, &r)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "access_review.create",
        "access_review",
        &r.id,
        json!({"scopeKind":kind,"scopeId":scope_id,"title":title,"told":told}),
    )?;
    full_review(tx, &r)
}

pub fn get(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let r = tx
        .access_review_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Access review not found."))?;
    require_reviewer(tx, user, &r)?;
    full_review(tx, &r)
}

/// Only an owner (or the portal operator) takes an owner out, in a review as anywhere else.
fn guard_owner(tx: &mut Tx<'_>, user: &User, r: &AccessReviewRow, user_id: &str) -> MiniResult<()> {
    let owner = r.scope_kind != "workspace"
        && tx
            .org_member(&r.org_id, user_id)?
            .is_some_and(|m| m.role == OrgRole::Owner && m.status != MemberStatus::Removed);
    if owner && !super::orgs::caller_is_owner(tx, user, &r.org_id)? {
        return Err(MiniError::forbidden("Only an owner can remove an owner."));
    }
    Ok(())
}

/// Who answers for a removal when the review closes: whoever closes it or, if that person may not, whoever decided it, as
/// they stand now.
fn guard_owner_at_close(tx: &mut Tx<'_>, user: &User, r: &AccessReviewRow, item: &AccessReviewItemRow) -> MiniResult<()> {
    let Err(refused) = guard_owner(tx, user, r, &item.user_id) else {
        return Ok(());
    };
    match item.reviewer_id.as_deref().map(|id| tx.user_by_id(id)).transpose()?.flatten() {
        Some(reviewer) if guard_owner(tx, &reviewer, r, &item.user_id).is_ok() => Ok(()),
        _ => Err(refused),
    }
}

fn remove_member(
    tx: &mut Tx<'_>,
    user: &User,
    r: &AccessReviewRow,
    user_id: &str,
) -> MiniResult<()> {
    if r.scope_kind == "workspace" {
        let Some(from) = tx.scope_member_role(MemberScope::Workspace, &r.scope_id, user_id)? else {
            return Ok(());
        };
        tx.remove_scope_member(MemberScope::Workspace, &r.scope_id, user_id)?;
        // The row that tells every open Mini to read the member list and the person's own tree again.
        audit(
            tx,
            Some(&r.org_id),
            Some(user),
            "workspace.members",
            "workspace",
            &r.scope_id,
            json!({"userId": user_id, "role": null, "from": from, "workspaceId": r.scope_id}),
        )?;
        super::people::drop_stale_leads(tx, Some(user), &r.scope_id, None)?;
        super::project_access::note_removal(tx, Some(user), MemberScope::Workspace, &r.scope_id, user_id, "access_review")?;
        super::project_shares::person_left(tx, Some(user), &r.scope_id, user_id)?;
        super::messages::leave_unseen_channels(tx, &r.org_id, &r.scope_id, user_id)?;
    } else if let Some(mut member) = tx.org_member(&r.org_id, user_id)? {
        if member.status == MemberStatus::Removed {
            return Ok(());
        }
        if member.role == OrgRole::Owner {
            let other_owner = tx.org_members(&r.org_id)?.iter().any(|(m, _)| {
                m.user_id != user_id && m.role == OrgRole::Owner && m.status == MemberStatus::Active
            });
            if !other_owner {
                return Err(MiniError::forbidden(
                    "The last organisation owner cannot be removed.",
                ));
            }
        }
        // The same final step as offboarding: scopes, reporting line, leads, tokens and devices. A transfer the
        // offboarding named is not made; the review only removes.
        member.transfer_to = None;
        member.offboard_at = None;
        super::orgs::finalize_removal(tx, Some(user), member)?;
    }
    audit(
        tx,
        Some(&r.org_id),
        Some(user),
        "access_review.remove",
        "org_member",
        user_id,
        json!({"reviewId":r.id,"scopeKind":r.scope_kind,"scopeId":r.scope_id}),
    )?;
    Ok(())
}

pub fn decide(
    tx: &mut Tx<'_>,
    user: &User,
    id: &str,
    user_id: &str,
    body: Value,
) -> MiniResult<Value> {
    let r = tx
        .access_review_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Access review not found."))?;
    require_reviewer(tx, user, &r)?;
    if r.status != "open" {
        return Err(MiniError::invalid("This access review is closed."));
    }
    let decision = body["decision"].as_str().unwrap_or_default();
    if !matches!(decision, "keep" | "remove") {
        return Err(MiniError::invalid("decision must be keep or remove."));
    }
    let note = body["note"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| MiniError::invalid("A justification note is required."))?;
    if note.chars().count() > 2000 {
        return Err(MiniError::invalid("note must be at most 2,000 characters."));
    }
    if decision == "remove" {
        guard_owner(tx, user, &r, user_id)?;
    }
    let at = now_ms();
    if tx.decide_access_review_item(id, user_id, decision, &user.id, note, at)? == 0 {
        return Err(MiniError::not_found("Review item not found."));
    }
    let apply = body["applyImmediately"].as_bool().unwrap_or(false);
    if decision == "remove" && apply {
        remove_member(tx, user, &r, user_id)?;
    }
    let told = told(tx, &r)?;
    audit(
        tx,
        Some(&r.org_id),
        Some(user),
        "access_review.decide",
        "access_review_item",
        user_id,
        json!({"reviewId":id,"decision":decision,"note":note,"applied":apply&&decision=="remove","told":told}),
    )?;
    full_review(tx, &r)
}

pub fn close(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let r = tx
        .access_review_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Access review not found."))?;
    require_reviewer(tx, user, &r)?;
    if r.status != "open" {
        return Err(MiniError::invalid("This access review is already closed."));
    }
    for i in tx
        .access_review_items(id)?
        .into_iter()
        .filter(|i| i.decision == "remove")
    {
        guard_owner_at_close(tx, user, &r, &i)?;
        remove_member(tx, user, &r, &i.user_id)?;
    }
    let closed_at = now_ms();
    tx.close_access_review(id, closed_at)?;
    let told = told(tx, &r)?;
    audit(
        tx,
        Some(&r.org_id),
        Some(user),
        "access_review.close",
        "access_review",
        id,
        json!({"told":told}),
    )?;
    let mut closed = r;
    closed.status = "closed".into();
    closed.closed_at = Some(closed_at);
    full_review(tx, &closed)
}
