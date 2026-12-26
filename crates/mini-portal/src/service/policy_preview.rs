//! Prompt 57: the service side of the Agent policy impact preview. The evaluation itself is the pure
//! [`crate::policy_preview`]; this loads the published policy and the draft, pins the report to the draft's content hash,
//! and decides who may ask (the same people who may edit and publish policies).
//!
//! Nothing here changes an effective policy or dispatches a tool: a preview only inserts its own report row.

use super::*;
use crate::policy_preview::{self as pv, Change, Freshness, PreviewRow};

fn agent_area(area: &str) -> MiniResult<PolicyArea> {
    let a = PolicyArea::parse(area)?;
    if a != PolicyArea::Agent {
        return Err(MiniError::invalid("Impact previews cover the agent policy."));
    }
    Ok(a)
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewIn {
    pub teams: Option<Vec<pv::FixtureTeam>>,
    pub work_orders: Option<Vec<pv::WorkOrder>>,
}

fn published_version(tx: &mut Tx<'_>, org_id: &str, area: PolicyArea) -> MiniResult<(Option<Policy>, i64)> {
    let p = tx.policy_published(org_id, area)?;
    let v = p.as_ref().map(|p| p.version).unwrap_or(0);
    Ok((p, v))
}

fn freshness_of(tx: &mut Tx<'_>, row: &PreviewRow, area: PolicyArea) -> MiniResult<Freshness> {
    let draft = tx.policy_draft(&row.org_id, area)?;
    let (_, base) = published_version(tx, &row.org_id, area)?;
    Ok(pv::freshness(row, draft.as_ref().map(|d| &d.json), base))
}

fn present(row: &PreviewRow, fresh: Freshness, team: Option<&str>) -> Value {
    let report = match team {
        Some(t) => pv::redact_for_team(&row.report, t),
        None => row.report.clone(),
    };
    json!({
        "preview": {
            "id": row.id, "orgId": row.org_id, "area": row.area, "draftHash": row.draft_hash,
            "draftVersion": row.draft_version, "baseVersion": row.base_version,
            "createdBy": row.created_by, "createdAt": row.created_at,
            "freshness": fresh,
            "stale": fresh != Freshness::Fresh,
        },
        "report": report,
    })
}

/// Evaluates the draft of `area` against what is published, for fixture teams and synthetic work orders. Stores the
/// report, pinned to the draft's exact content. Admin only. Changes no policy and dispatches nothing.
pub fn create_preview(tx: &mut Tx<'_>, user: &User, org_key: &str, area: &str, body: PreviewIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = agent_area(area)?;
    let draft = tx.policy_draft(&org.id, area)?.ok_or_else(|| MiniError::not_found("There is no draft to preview."))?;
    let (published, base_version) = published_version(tx, &org.id, area)?;
    let (default_teams, default_orders) = pv::default_fixtures();
    let teams = body.teams.unwrap_or(default_teams);
    let orders = body.work_orders.unwrap_or(default_orders);
    pv::check_fixtures(&teams, &orders).map_err(MiniError::invalid)?;

    let mut report = pv::simulate(&pv::Inputs { current: published.as_ref().map(|p| &p.json), proposed: &draft.json, teams: &teams, orders: &orders });
    // a draft saved against an older published version is a draft of a policy that has since moved on
    if published.is_some() && draft.version <= base_version {
        report.warnings.push(pv::Warning {
            code: "baseline_moved".into(),
            message: format!("The draft was saved against version {}, but version {} is now published. Save the draft again after reviewing what changed.", draft.version.saturating_sub(1), base_version),
        });
    }
    let row = PreviewRow {
        id: new_id("ppv"),
        org_id: org.id.clone(),
        area: area.as_str().to_string(),
        draft_hash: pv::content_hash(&draft.json),
        draft_version: draft.version,
        base_version,
        created_by: user.id.clone(),
        created_at: now_ms(),
        report,
    };
    tx.insert_policy_preview(&row)?;
    // the audit trail records that a preview happened and its totals, never the fixtures' rules
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "policy.preview",
        "policy",
        &draft.id,
        json!({"area": area, "previewId": row.id, "draftHash": row.draft_hash, "counts": row.report.counts}),
    )?;
    Ok(present(&row, Freshness::Fresh, None))
}

/// Reads a stored preview with its freshness *now*. `team` narrows the report to one team's view.
pub fn get_preview(tx: &mut Tx<'_>, user: &User, org_key: &str, area: &str, id: &str, team: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = agent_area(area)?;
    let row = tx.policy_preview(&org.id, id)?.filter(|r| r.area == area.as_str()).ok_or_else(|| MiniError::not_found("No such preview."))?;
    let fresh = freshness_of(tx, &row, area)?;
    Ok(present(&row, fresh, team))
}

/// Publishes the draft only when the preview still describes it. A draft edited after the preview, a discarded draft or a
/// moved baseline is refused (409) and the admin previews again. Plain `publish_policy` stays available and never relies on
/// a preview. The answer lists the affected cases that need a fresh authorization check before their next protected action;
/// publishing performs none of them itself.
pub fn publish_previewed(tx: &mut Tx<'_>, user: &User, org_key: &str, area: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = agent_area(area)?;
    let row = tx.policy_preview(&org.id, id)?.filter(|r| r.area == area.as_str()).ok_or_else(|| MiniError::not_found("No such preview."))?;
    let fresh = freshness_of(tx, &row, area)?;
    if fresh != Freshness::Fresh {
        return Err(MiniError::new(ErrorCode::Conflict, "The draft changed after this preview. Preview it again before publishing.").with_detail(json!({"freshness": fresh})));
    }
    let policy = admin::publish_policy(tx, user, org_key, area.as_str(), None)?;
    let recheck: Vec<Value> = row
        .report
        .queued
        .iter()
        .chain(row.report.running.iter())
        .filter(|c| c.change != Change::Unchanged)
        .map(|c| json!({"orderId": c.order_id, "teamId": c.team_id, "state": c.state, "action": c.action, "change": c.change}))
        .collect();
    Ok(json!({"policy": policy, "freshAuthorizationRequired": recheck}))
}
