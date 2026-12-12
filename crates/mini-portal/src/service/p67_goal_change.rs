//! Initial portfolio replan review. An impact preview never changes a work
//! order, grants its participants access or pauses/dispatches an Agent.
use super::find_portfolio;
use crate::{
    model::{User, WorkOrderStatus, Workspace},
    perm::{self, Perm, Target},
    service::{
        audit, conflict, hash_token,
        work_orders::{in_ws, leads, workspace},
    },
    store::{PortfolioRow, Tx},
};
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

#[path = "p67_team_review.rs"]
pub mod team_review;

const MAX_ORDERS: usize = 24;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    proposed_goal: String,
    requesting_workspace_id: String,
    work_order_ids: Vec<String>,
}

fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn goal(s: &str) -> MiniResult<&str> {
    let s = s.trim();
    if !(1..=1800).contains(&s.chars().count())
        || s.chars()
            .any(|c| c.is_control() && !matches!(c, '\t' | '\n'))
    {
        return Err(MiniError::invalid(
            "Enter a proposed goal of up to 1800 characters.",
        ));
    }
    if !crate::redact::scan(s).is_empty() {
        return Err(MiniError::invalid(
            "Remove anything that looks like a credential from the proposed goal.",
        ));
    }
    Ok(s)
}

fn hidden() -> MiniError {
    MiniError::not_found("Portfolio goal change not found.")
}

struct Scope {
    portfolio: PortfolioRow,
    requester: Workspace,
    in_portfolio: BTreeSet<String>,
}

fn scope(tx: &mut dyn Tx, user: &User, portfolio: &str, requester_id: &str) -> MiniResult<Scope> {
    let p = find_portfolio(tx, portfolio)?;
    if p.lead_user_id != user.id
        || !perm::can(tx, user, Perm::ReadOrg, &Target::Org(p.org_id.clone()))?
    {
        return Err(hidden());
    }
    let requester = workspace(tx, requester_id)?;
    if requester.org_id != p.org_id
        || !in_ws(tx, user, Perm::WriteTasks, &requester.id)?
        || !leads(tx, user, &requester)?
    {
        return Err(hidden());
    }
    // Only currently visible portfolio projects can extend scope.
    let mut in_portfolio = BTreeSet::new();
    for id in &p.project_ids {
        if let Some(project) = tx.project_by_id(id)? {
            if project.org_id == p.org_id
                && perm::can(tx, user, Perm::ViewProject, &Target::Project(project.id))?
            {
                in_portfolio.insert(project.workspace_id);
            }
        }
    }
    if !in_portfolio.contains(&requester.id) {
        return Err(hidden());
    }
    Ok(Scope {
        portfolio: p,
        requester,
        in_portfolio,
    })
}

fn selected(body: &Draft) -> MiniResult<(&str, BTreeSet<&String>)> {
    let proposed = goal(&body.proposed_goal)?;
    if !valid_id(&body.requesting_workspace_id)
        || !(1..=MAX_ORDERS).contains(&body.work_order_ids.len())
        || body.work_order_ids.iter().any(|id| !valid_id(id))
    {
        return Err(MiniError::invalid(
            "Select one to 24 exact work orders from a requesting workspace.",
        ));
    }
    let order_ids: BTreeSet<_> = body.work_order_ids.iter().collect();
    if order_ids.len() != body.work_order_ids.len() {
        return Err(MiniError::invalid("Select each work order only once."));
    }
    Ok((proposed, order_ids))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OptionsQuery {
    requesting_workspace_id: String,
    after: Option<String>,
}

pub struct OrderOption {
    pub id: String,
    pub to: String,
    pub recipient_name: String,
    pub objective_excerpt: String,
    pub status: String,
}

pub fn options(
    tx: &mut dyn Tx,
    user: &User,
    portfolio: &str,
    query: OptionsQuery,
) -> MiniResult<Value> {
    let scope = scope(tx, user, portfolio, &query.requesting_workspace_id)?;
    let after = query.after.as_deref().unwrap_or("");
    if query.after.is_some() && !valid_id(after) {
        return Err(MiniError::invalid("Invalid work-order page cursor."));
    }
    const PAGE: usize = 30;
    let destinations: Vec<_> = scope
        .in_portfolio
        .into_iter()
        .filter(|id| id != &scope.requester.id)
        .collect();
    let rows = tx.goal_proposal_order_options(
        &scope.portfolio.org_id,
        &scope.requester.id,
        &destinations,
        after,
        PAGE + 1,
    )?;
    let next = (rows.len() > PAGE).then(|| rows[PAGE - 1].id.clone());
    let orders: Vec<_> = rows.into_iter().take(PAGE).map(|r| json!({
        "workOrderId":r.id,"recipient":{"id":r.to,"name":r.recipient_name},"label":r.objective_excerpt,"status":r.status,
    })).collect();
    Ok(
        json!({"portfolioId":scope.portfolio.id,"requestingWorkspaceId":scope.requester.id,"orders":orders,"next":next}),
    )
}

pub fn preview(tx: &mut dyn Tx, user: &User, portfolio: &str, body: Draft) -> MiniResult<Value> {
    let scope = scope(tx, user, portfolio, &body.requesting_workspace_id)?;
    review(tx, user, &scope, &body, None)
}

fn review(
    tx: &mut dyn Tx,
    user: &User,
    scope: &Scope,
    body: &Draft,
    baseline: Option<i64>,
) -> MiniResult<Value> {
    let (proposed, order_ids) = selected(body)?;
    let Scope {
        portfolio: p,
        requester,
        in_portfolio,
    } = scope;
    let base = match baseline {
        Some(base) => base,
        None => tx.latest_goal_proposal_revision(&p.id, &requester.id)?,
    };
    let mut rows = Vec::with_capacity(order_ids.len());
    let mut stamp = Vec::with_capacity(order_ids.len());
    for id in order_ids {
        let row = tx
            .work_order_by_id(id)?
            .filter(|r| {
                r.org_id == p.org_id
                    && r.from_workspace_id == requester.id
                    && in_portfolio.contains(&r.to_workspace_id)
            })
            .ok_or_else(hidden)?;
        let to = workspace(tx, &row.to_workspace_id)?;
        if to.org_id != p.org_id {
            return Err(hidden());
        }

        // Retain old evidence for inspection but don't infer its relevance to
        // the proposed goal or allow an old acceptance to carry forward.
        let delivery = tx
            .deliverable_for_work_order(id)?
            .filter(|d| d.org_id == p.org_id);
        let reviewed = delivery.as_ref().is_some_and(|d| d.state == "accepted");
        let disposition = match row.status {
            WorkOrderStatus::Submitted | WorkOrderStatus::Clarifying => "review_before_dispatch",
            WorkOrderStatus::Accepted => "fresh_team_confirmation",
            WorkOrderStatus::Delivered => "historical_evidence_only",
            WorkOrderStatus::Declined | WorkOrderStatus::Withdrawn => "closed_no_carry_forward",
        };
        stamp.push(json!([
            id,
            row.status,
            row.updated_at,
            row.history.len(),
            to.id,
            to.name,
            delivery.as_ref().map(|d| (&d.id, &d.state, d.updated_at))
        ]));
        rows.push(json!({"workOrderId":id,"recipient":{"id":to.id,"name":to.name},"status":row.status,
            "disposition":disposition,"hasAcceptedReport":reviewed,"reusableUnderProposedGoal":false}));
    }
    let binding =
        hash_token(&json!([2, &p.id, &user.id, &requester.id, base, proposed, stamp]).to_string());
    Ok(
        json!({"portfolioId":p.id,"requestingWorkspaceId":requester.id,"proposedGoal":proposed,
        "impact":rows,"latestProposalRevision":base,"reviewBinding":binding,"changesApplied":false,"approvalsCarriedForward":false}),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Submit {
    request_id: String,
    review_binding: String,
    expected_proposal_revision: i64,
    draft: Draft,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReceiptQuery {
    review_binding: String,
}

pub struct Proposal {
    pub author_id: String,
    pub request_id: String,
    pub revision: i64,
    pub fingerprint: String,
    pub body: Value,
    pub created_at: i64,
}

fn request_id(value: &str) -> MiniResult<()> {
    if !(16..=80).contains(&value.len()) || !valid_id(value) {
        return Err(MiniError::invalid("Invalid goal proposal request id."));
    }
    Ok(())
}

fn visible_history(scope: &Scope, proposal: &Proposal) -> MiniResult<()> {
    if !proposal.body["impact"].as_array().is_some_and(|rows| {
        rows.iter().all(|r| {
            r["recipient"]["id"]
                .as_str()
                .is_some_and(|id| scope.in_portfolio.contains(id))
        })
    }) {
        return Err(hidden());
    }
    Ok(())
}

fn view(proposal: &Proposal) -> Value {
    json!({"proposalRevision":proposal.revision,"requestId":proposal.request_id,"createdAt":proposal.created_at,
        "state":"proposed","preview":proposal.body})
}

pub fn submit(tx: &mut dyn Tx, user: &User, portfolio: &str, body: Submit) -> MiniResult<Value> {
    let s = scope(tx, user, portfolio, &body.draft.requesting_workspace_id)?;
    request_id(&body.request_id)?;
    let (proposed, ids) = selected(&body.draft)?;
    let fingerprint = hash_token(
        &json!([
            body.expected_proposal_revision,
            body.review_binding,
            proposed,
            ids
        ])
        .to_string(),
    );
    if let Some(prior) =
        tx.goal_proposal_by_request(&s.portfolio.id, &s.requester.id, &user.id, &body.request_id)?
    {
        visible_history(&s, &prior)?;
        if prior.fingerprint != fingerprint {
            return Err(conflict(
                "This request id already records a different goal proposal.",
            ));
        }
        return Ok(view(&prior));
    }
    let reviewed = review(tx, user, &s, &body.draft, None)?;
    if reviewed["latestProposalRevision"] != body.expected_proposal_revision
        || reviewed["reviewBinding"] != body.review_binding
    {
        return Err(conflict(
            "The work or proposal changed. Review the current goal impact before submitting.",
        ));
    }
    let revision = body
        .expected_proposal_revision
        .checked_add(1)
        .ok_or_else(|| MiniError::internal("No goal proposal revisions remain."))?;
    let saved = Proposal {
        author_id: user.id.clone(),
        request_id: body.request_id,
        revision,
        fingerprint,
        body: reviewed,
        created_at: now_ms(),
    };
    tx.insert_goal_proposal(&s.portfolio.id, &s.requester.id, &saved)?;
    audit(
        tx,
        Some(&s.portfolio.org_id),
        Some(user),
        "portfolio.goal.propose",
        "portfolio",
        &s.portfolio.id,
        json!({"proposalRevision":revision,"requestingWorkspaceId":s.requester.id}),
    )?;
    Ok(view(&saved))
}

pub fn read(
    tx: &mut dyn Tx,
    user: &User,
    portfolio: &str,
    workspace: &str,
    revision: i64,
) -> MiniResult<Value> {
    let s = scope(tx, user, portfolio, workspace)?;
    let saved = tx
        .goal_proposal(&s.portfolio.id, &s.requester.id, revision)?
        .ok_or_else(hidden)?;
    visible_history(&s, &saved)?;
    Ok(view(&saved))
}

pub fn latest(tx: &mut dyn Tx, user: &User, portfolio: &str, workspace: &str) -> MiniResult<Value> {
    let s = scope(tx, user, portfolio, workspace)?;
    let revision = tx.latest_goal_proposal_revision(&s.portfolio.id, &s.requester.id)?;
    if revision == 0 {
        return Ok(json!({"proposal":null}));
    }
    let saved = tx
        .goal_proposal(&s.portfolio.id, &s.requester.id, revision)?
        .ok_or_else(hidden)?;
    visible_history(&s, &saved)?;
    Ok(json!({"proposal":view(&saved)}))
}

pub fn receipt(
    tx: &mut dyn Tx,
    user: &User,
    portfolio: &str,
    workspace: &str,
    request: &str,
    query: ReceiptQuery,
) -> MiniResult<Value> {
    let s = scope(tx, user, portfolio, workspace)?;
    request_id(request)?;
    let found = tx.goal_proposal_by_request(&s.portfolio.id, &s.requester.id, &user.id, request)?;
    if let Some(saved) = found.filter(|r| r.body["reviewBinding"] == query.review_binding) {
        visible_history(&s, &saved)?;
        return Ok(json!({"state":"recorded","proposal":view(&saved)}));
    }
    Ok(json!({"state":"unconfirmed"}))
}
