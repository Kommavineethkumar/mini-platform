//! Share one exact initiative proposal with one affected team. Recording a
//! private proposal is not permission to disclose it or change dispatch.
use super::{hidden, review, scope, visible_history, Draft};
use crate::{
    model::User,
    perm::Perm,
    service::{
        audit, conflict, hash_token,
        work_orders::{in_ws, leads, workspace},
    },
    store::Tx,
};
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

#[path = "p67_goal_hold.rs"]
pub mod holds;

pub struct Share {
    pub id: String,
    pub portfolio: String,
    pub requester: String,
    pub revision: i64,
    pub recipient: String,
    pub binding: String,
    pub projection: Value,
    pub shared_at: i64,
}

pub struct Exact<'a> {
    pub portfolio: &'a str,
    pub requester: &'a str,
    pub revision: i64,
    pub recipient: &'a str,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Confirm {
    review_binding: String,
}

pub struct Decision {
    pub actor: String,
    pub binding: String,
    pub choice: String,
    pub reason: Option<String>,
    pub decided_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Decide {
    decision_binding: String,
    choice: String,
    reason: Option<String>,
}

fn team_state(
    tx: &mut dyn Tx,
    requester: &str,
    recipient: &str,
    projection: &Value,
) -> MiniResult<String> {
    let rows = projection["impact"].as_array().ok_or_else(hidden)?;
    let mut ids: Vec<_> = rows
        .iter()
        .map(|r| r["workOrderId"].as_str().ok_or_else(hidden))
        .collect::<MiniResult<_>>()?;
    ids.sort_unstable();
    let mut stamps = Vec::with_capacity(ids.len());
    for id in ids {
        let order = tx
            .work_order_by_id(id)?
            .filter(|r| r.from_workspace_id == requester && r.to_workspace_id == recipient)
            .ok_or_else(hidden)?;
        let delivery = tx
            .deliverable_for_work_order(id)?
            .filter(|d| d.org_id == order.org_id);
        stamps.push(json!([
            id,
            order.status,
            order.updated_at,
            order.history.len(),
            delivery.as_ref().map(|d| (&d.id, &d.state, d.updated_at))
        ]));
    }
    Ok(hash_token(
        &json!([1, requester, recipient, stamps]).to_string(),
    ))
}

fn public_projection(s: &Share) -> Value {
    let mut projection = s.projection.clone();
    if let Some(fields) = projection.as_object_mut() {
        fields.remove("internalTeamState");
    }
    projection
}

fn project_share(
    tx: &mut dyn Tx,
    user: &User,
    exact: &Exact<'_>,
) -> MiniResult<(String, Value, String)> {
    let s = scope(tx, user, exact.portfolio, exact.requester)?;
    if tx.latest_goal_proposal_revision(exact.portfolio, exact.requester)? != exact.revision {
        return Err(conflict("Review the newest goal proposal before sharing."));
    }
    let proposal = tx
        .goal_proposal(exact.portfolio, exact.requester, exact.revision)?
        .ok_or_else(hidden)?;
    visible_history(&s, &proposal)?;
    let old = &proposal.body;
    let rows = old["impact"].as_array().ok_or_else(hidden)?;
    let impact: Vec<_> = rows.iter().filter(|r| r["recipient"]["id"] == exact.recipient)
        .map(|r| json!({"workOrderId":r["workOrderId"],"status":r["status"],"disposition":r["disposition"],
            "hasAcceptedReport":r["hasAcceptedReport"],"reusableUnderProposedGoal":false})).collect();
    if impact.is_empty() {
        return Err(hidden());
    }
    let recipient = workspace(tx, exact.recipient)?;
    if recipient.org_id != s.portfolio.org_id {
        return Err(hidden());
    }
    let current = review(
        tx,
        user,
        &s,
        &Draft {
            proposed_goal: old["proposedGoal"].as_str().ok_or_else(hidden)?.into(),
            requesting_workspace_id: exact.requester.into(),
            work_order_ids: rows
                .iter()
                .map(|r| {
                    r["workOrderId"]
                        .as_str()
                        .map(String::from)
                        .ok_or_else(hidden)
                })
                .collect::<MiniResult<_>>()?,
        },
        old["latestProposalRevision"].as_i64(),
    )?;
    if current["reviewBinding"] != old["reviewBinding"] {
        return Err(conflict("Work has changed since this proposal was recorded. Review and record a new proposal before sharing."));
    }
    let projection = json!({
        "portfolio":{"id":s.portfolio.id,"name":s.portfolio.name},"proposalRevision":exact.revision,
        "proposedGoal":old["proposedGoal"],"requester":{"id":s.requester.id,"name":s.requester.name},
        "recipient":{"id":recipient.id,"name":recipient.name},"impact":impact,"changesApplied":false,
    });
    let binding = hash_token(&json!([1, user.id, old["reviewBinding"], projection]).to_string());
    Ok((binding, projection, s.portfolio.org_id))
}

fn view(s: &Share, current: bool) -> Value {
    json!({"shareId":s.id,"sharedAt":s.shared_at,"reviewBinding":s.binding,
        "currentProposal":current,"proposal":public_projection(s)})
}

pub fn sender_status(
    tx: &mut dyn Tx,
    user: &User,
    portfolio: &str,
    requester: &str,
    revision: i64,
) -> MiniResult<Value> {
    let s = scope(tx, user, portfolio, requester)?;
    let proposal = tx
        .goal_proposal(portfolio, requester, revision)?
        .ok_or_else(hidden)?;
    visible_history(&s, &proposal)?;
    let is_current = tx.latest_goal_proposal_revision(portfolio, requester)? == revision;
    let mut recipients = std::collections::BTreeMap::new();
    for r in proposal.body["impact"].as_array().ok_or_else(hidden)? {
        if let Some(id) = r["recipient"]["id"].as_str() {
            recipients.entry(id).or_insert(&r["recipient"]["name"]);
        }
    }
    let mut teams = Vec::new();
    for (id, name) in recipients {
        let shared = tx.goal_review_share_for_team(portfolio, requester, revision, id)?;
        let (share, decision) = if let Some(row) = shared {
            let recorded = tx.goal_team_decision(&row.id)?;
            (
                json!({"shareId":row.id,"reviewBinding":row.binding}),
                recorded.as_ref().map(decision_value),
            )
        } else {
            (Value::Null, None)
        };
        teams.push(json!({"recipient":{"id":id,"name":name},"share":share,"decision":decision}));
    }
    Ok(
        json!({"portfolioId":portfolio,"requestingWorkspaceId":requester,"proposalRevision":revision,
        "currentProposal":is_current,"teams":teams}),
    )
}

pub fn preview(tx: &mut dyn Tx, user: &User, exact: Exact<'_>) -> MiniResult<Value> {
    let (binding, projection, _) = project_share(tx, user, &exact)?;
    Ok(json!({"reviewBinding":binding,"proposal":projection,"shared":false}))
}

pub fn send(tx: &mut dyn Tx, user: &User, exact: Exact<'_>, body: Confirm) -> MiniResult<Value> {
    let s = scope(tx, user, exact.portfolio, exact.requester)?;
    if !s.in_portfolio.contains(exact.recipient) {
        return Err(hidden());
    }
    if let Some(prior) = tx.goal_review_share_for_team(
        exact.portfolio,
        exact.requester,
        exact.revision,
        exact.recipient,
    )? {
        if prior.binding != body.review_binding {
            return Err(conflict(
                "This team already has a different reviewed share.",
            ));
        }
        let current =
            tx.latest_goal_proposal_revision(exact.portfolio, exact.requester)? == exact.revision;
        return Ok(view(&prior, current));
    }
    let (binding, mut projection, org) = project_share(tx, user, &exact)?;
    if binding != body.review_binding {
        return Err(conflict(
            "Review the exact proposal and receiving team before sharing.",
        ));
    }
    let state = team_state(tx, exact.requester, exact.recipient, &projection)?;
    projection["internalTeamState"] = json!(state);
    let row = Share {
        id: new_id("pfrs"),
        portfolio: exact.portfolio.into(),
        requester: exact.requester.into(),
        revision: exact.revision,
        recipient: exact.recipient.into(),
        binding,
        projection,
        shared_at: now_ms(),
    };
    tx.insert_goal_review_share(&row)?;
    audit(
        tx,
        Some(&org),
        Some(user),
        "portfolio.goal.share",
        "portfolio_goal_review",
        &row.id,
        json!({"portfolioId":row.portfolio,"proposalRevision":row.revision,"recipientWorkspaceId":row.recipient}),
    )?;
    Ok(view(&row, true))
}

fn eligible_share(
    tx: &mut dyn Tx,
    user: &User,
    recipient: &str,
    id: &str,
) -> MiniResult<(Share, String)> {
    let team = workspace(tx, recipient)?;
    if !in_ws(tx, user, Perm::WriteTasks, &team.id)? || !leads(tx, user, &team)? {
        return Err(hidden());
    }
    let row = tx
        .goal_review_share(id)?
        .filter(|row| row.recipient == team.id)
        .ok_or_else(hidden)?;
    let portfolio = tx
        .portfolio_by_id(&row.portfolio)?
        .filter(|p| p.org_id == team.org_id)
        .ok_or_else(hidden)?;
    Ok((row, portfolio.org_id))
}

fn decision_value(d: &Decision) -> Value {
    json!({"choice":d.choice,"reason":d.reason,"decidedAt":d.decided_at,"changesApplied":false})
}

fn review_state(tx: &mut dyn Tx, user: &User, row: &Share) -> MiniResult<(bool, Option<String>)> {
    let current = tx.latest_goal_proposal_revision(&row.portfolio, &row.requester)? == row.revision;
    if !current {
        return Ok((false, None));
    }
    let state = team_state(tx, &row.requester, &row.recipient, &row.projection)?;
    let binding = (row.projection["internalTeamState"] == state).then(|| {
        hash_token(
            &json!([
                1,
                "receiving-goal-decision",
                row.id,
                row.binding,
                row.revision,
                user.id,
                state
            ])
            .to_string(),
        )
    });
    Ok((current, binding))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DirectoryQuery {
    after: Option<String>,
}

pub fn directory(
    tx: &mut dyn Tx,
    user: &User,
    recipient: &str,
    query: DirectoryQuery,
) -> MiniResult<Value> {
    let team = workspace(tx, recipient)?;
    if !in_ws(tx, user, Perm::WriteTasks, &team.id)? || !leads(tx, user, &team)? {
        return Err(hidden());
    }
    let after = query.after.as_deref().unwrap_or("");
    if query.after.is_some() && !super::valid_id(after) {
        return Err(MiniError::invalid("Invalid goal-review cursor."));
    }
    const PAGE: usize = 25;
    let rows = tx.goal_reviews_for_team(&team.id, &team.org_id, after, PAGE + 1)?;
    let next = (rows.len() > PAGE).then(|| rows[PAGE - 1].id.clone());
    let mut entries = Vec::new();
    for row in rows.into_iter().take(PAGE) {
        let current =
            tx.latest_goal_proposal_revision(&row.portfolio, &row.requester)? == row.revision;
        let choice = tx.goal_team_decision(&row.id)?.map(|d| d.choice);
        entries.push(json!({"shareId":row.id,"proposalRevision":row.revision,"sharedAt":row.shared_at,
            "portfolioName":row.projection["portfolio"]["name"],"requesterName":row.projection["requester"]["name"],
            "currentProposal":current,"decision":choice}));
    }
    Ok(json!({"workspaceId":team.id,"reviews":entries,"next":next}))
}

fn covers_dispatch_order(row: &Share, order: &str) -> bool {
    row.projection["impact"].as_array().is_some_and(|items| items.iter().any(|item| item["workOrderId"] == order))
}

/// Look up at most one successor in the lineage of the dispatch's effective goal.
pub(crate) fn current_dispatch_successor(
    tx: &mut dyn Tx, user: &User, recipient: &str, order: &str, prior: &str,
) -> MiniResult<Option<String>> {
    let (prior, _) = eligible_share(tx, user, recipient, prior)?;
    if !covers_dispatch_order(&prior, order) {
        return Err(hidden());
    }
    let revision = tx.latest_goal_proposal_revision(&prior.portfolio, &prior.requester)?;
    if revision <= prior.revision {
        return Ok(None);
    }
    let Some(next) = tx.goal_review_share_for_team(&prior.portfolio, &prior.requester, revision, recipient)?
        .filter(|next| covers_dispatch_order(next, order))
    else {
        return Ok(None);
    };
    let (current, reviewed) = review_state(tx, user, &next)?;
    let acknowledged = tx.goal_team_decision(&next.id)?.is_some_and(|d| d.choice == "acknowledged");
    Ok((current && reviewed.is_some() && acknowledged).then_some(next.id))
}

/// An optional, explicit input for a dispatch preview; it is never permission
/// to enqueue work or proof that the proposed goal became the active goal.
pub(crate) fn acknowledged_dispatch_review(tx: &mut dyn Tx, user: &User, recipient: &str, id: &str, order: &str) -> MiniResult<Value> {
    let (row, _) = eligible_share(tx, user, recipient, id)?;
    if !covers_dispatch_order(&row, order) {
        return Err(hidden());
    }
    let (current, reviewed) = review_state(tx, user, &row)?;
    let decision = tx.goal_team_decision(id)?.filter(|d| d.choice == "acknowledged");
    if !current || reviewed.is_none() || decision.is_none() {
        return Err(conflict("This order has no current, acknowledged goal review for the requested reference.")
            .with_detail(json!({"reason":"fixture_goal_review_not_current"})));
    }
    Ok(json!({"reviewId":row.id,"proposalRevision":row.revision,"goalApplied":false}))
}

/// Check lineage only; the caller must still validate the candidate's fresh acknowledgement.
pub(crate) fn dispatch_goal_predecessor(
    tx: &mut dyn Tx, user: &User, recipient: &str, order: &str, prior: &str, next: &str,
) -> MiniResult<i64> {
    let (prior, _) = eligible_share(tx, user, recipient, prior)?;
    let (next, _) = eligible_share(tx, user, recipient, next)?;
    if prior.portfolio != next.portfolio || prior.requester != next.requester
        || !covers_dispatch_order(&prior, order) || !covers_dispatch_order(&next, order)
    {
        return Err(hidden());
    }
    if next.revision <= prior.revision {
        return Err(conflict("Choose a newer, acknowledged goal review for this work order."));
    }
    Ok(prior.revision)
}

pub fn received(tx: &mut dyn Tx, user: &User, recipient: &str, id: &str) -> MiniResult<Value> {
    let (row, _) = eligible_share(tx, user, recipient, id)?;
    let (current, binding) = review_state(tx, user, &row)?;
    let prior = tx.goal_team_decision(id)?;
    let mut out = view(&row, current);
    out["decision"] = prior.as_ref().map(decision_value).unwrap_or(Value::Null);
    out["acceptanceControls"] = holds::controls(tx, &row, current && binding.is_some())?;
    out["decisionBinding"] = if prior.is_none() {
        json!(binding)
    } else {
        Value::Null
    };
    Ok(out)
}

pub fn decide(
    tx: &mut dyn Tx,
    user: &User,
    recipient: &str,
    id: &str,
    input: Decide,
) -> MiniResult<Value> {
    let (row, org) = eligible_share(tx, user, recipient, id)?;
    if !matches!(input.choice.as_str(), "acknowledged" | "changes_requested") {
        return Err(MiniError::invalid(
            "Choose acknowledgement or request changes.",
        ));
    }
    let reason = input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if (input.choice == "changes_requested" && reason.is_none())
        || (input.choice == "acknowledged" && reason.is_some())
        || reason.is_some_and(|r| {
            r.chars().count() > 500
                || r.chars()
                    .any(|c| c.is_control() && !matches!(c, '\t' | '\n'))
                || !crate::redact::scan(r).is_empty()
        })
    {
        return Err(MiniError::invalid(
            "Include a short, non-sensitive reason when requesting changes.",
        ));
    }
    if let Some(prior) = tx.goal_team_decision(id)? {
        if prior.actor == user.id
            && prior.binding == input.decision_binding
            && prior.choice == input.choice
            && prior.reason.as_deref() == reason
        {
            return Ok(
                json!({"shareId":id,"proposalRevision":row.revision,"decision":decision_value(&prior)}),
            );
        }
        return Err(conflict(
            "This team already decided on this exact proposal.",
        ));
    }
    let (current, binding) = review_state(tx, user, &row)?;
    if !current || binding.as_deref() != Some(&input.decision_binding) {
        return Err(conflict(
            "The proposal or work orders changed. Review the exact current share before deciding.",
        ));
    }
    let d = Decision {
        actor: user.id.clone(),
        binding: input.decision_binding,
        choice: input.choice,
        reason: reason.map(String::from),
        decided_at: now_ms(),
    };
    tx.insert_goal_team_decision(id, &d)?;
    audit(
        tx,
        Some(&org),
        Some(user),
        "portfolio.goal.team_decision",
        "portfolio_goal_review",
        id,
        json!({"proposalRevision":row.revision,"recipientWorkspaceId":row.recipient,"choice":d.choice}),
    )?;
    Ok(json!({"shareId":id,"proposalRevision":row.revision,"decision":decision_value(&d)}))
}
