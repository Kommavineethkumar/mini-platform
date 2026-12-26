//! Portfolios: a program lead coordinates delivery across several projects without anyone sharing a whole board.
//!
//! * A project's manager shares single commitments (a milestone or a task) into the portfolio, and can withdraw them.
//! * A dependency says "this milestone/task in project A needs that shared commitment of project B". It is checked for
//!   cycles across projects (together with the in-project task dependencies).
//! * A limited viewer reads only what was shared: titles, dates and done/open of shared items, and a dependency only when
//!   both ends are shared. Notes, comments, unshared items and counts never leave the owning project.

use crate::boardcfg;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::orgs::{find_project, find_ws as find_workspace};
use crate::service::{audit, clean_name, find_org};
use crate::store::{PortfolioDependency, PortfolioReview, PortfolioRow, PortfolioShare, Tx};
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

#[path = "p67_goal_change.rs"]
pub mod goal_change;

const MAX_PORTFOLIO_PROJECTS: usize = 50;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortfolioIn {
    pub name: String,
    pub project_ids: Vec<String>,
    #[serde(default)]
    pub viewer_user_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareIn {
    /// `milestone` or `task`.
    pub kind: String,
    pub item_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyIn {
    pub dependent_kind: String,
    pub dependent_id: String,
    pub share_id: String,
}

fn clean_kind(kind: &str) -> MiniResult<&'static str> {
    match kind {
        "milestone" => Ok("milestone"),
        "task" => Ok("task"),
        _ => Err(MiniError::invalid("Kind must be milestone or task.")),
    }
}

/// An item as the owning project sees it: its project, and the permission needed to change what depends on it.
struct Item {
    project_id: String,
    title: String,
    due: Option<String>,
    done: bool,
}

fn load_item(tx: &mut Tx<'_>, kind: &str, id: &str) -> MiniResult<Item> {
    let missing = || MiniError::not_found("Item not found.");
    if kind == "milestone" {
        let m = tx.milestone_by_id(id)?.ok_or_else(missing)?;
        let project_id = m.project_id.clone().ok_or_else(|| {
            MiniError::invalid("Only a milestone of a project can join a portfolio.")
        })?;
        return Ok(Item {
            project_id,
            title: m.title,
            due: m.due_date,
            done: m.status == MilestoneStatus::Closed,
        });
    }
    let t = tx.task_by_id(id)?.ok_or_else(missing)?;
    let project_id = t
        .project_id
        .clone()
        .ok_or_else(|| MiniError::invalid("Only a task of a project can join a portfolio."))?;
    let cfg = boardcfg::load_board_config(tx, &t.org_id, &t.workspace_id, Some(&project_id))?;
    let done = cfg.done_column() == Some(t.column_id.as_str());
    Ok(Item {
        project_id,
        title: t.title,
        due: t.due,
        done,
    })
}

fn find_portfolio(tx: &mut Tx<'_>, id: &str) -> MiniResult<PortfolioRow> {
    tx.portfolio_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Portfolio not found."))
}

/// How `user` reads the portfolio as things stand now: `true` is the whole of it, `false` the limited view. Both are for
/// active members of the organization. The lead reads the whole while they can open every project in it, the limited view
/// while they can open some of them; a listed viewer reads the limited view. Anyone else gets "not found" so the
/// portfolio's existence does not leak.
fn access(tx: &mut Tx<'_>, p: &PortfolioRow, user: &User) -> MiniResult<bool> {
    if perm::can(tx, user, Perm::ReadOrg, &Target::Org(p.org_id.clone()))? {
        if p.lead_user_id == user.id {
            let mut open = 0;
            for id in &p.project_ids {
                open += usize::from(perm::can(tx, user, Perm::ViewProject, &Target::Project(id.clone()))?);
            }
            if open > 0 || p.project_ids.is_empty() {
                return Ok(open == p.project_ids.len());
            }
        } else if p.viewer_ids.contains(&user.id) {
            return Ok(false);
        }
    }
    Err(MiniError::not_found("Portfolio not found."))
}

pub fn create_portfolio(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    input: PortfolioIn,
) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let name = clean_name(&input.name, "Portfolio name")?;
    let mut project_ids = input.project_ids;
    project_ids.sort();
    project_ids.dedup();
    if project_ids.len() < 2 || project_ids.len() > MAX_PORTFOLIO_PROJECTS {
        return Err(MiniError::invalid(format!(
            "A portfolio spans 2 to {MAX_PORTFOLIO_PROJECTS} projects."
        )));
    }
    for id in &project_ids {
        let project = find_project(tx, id)?;
        if project.org_id != org.id {
            return Err(MiniError::not_found("Project not found."));
        }
        perm::require(tx, user, Perm::ViewProject, &Target::Project(project.id))?;
    }
    let mut viewer_ids = input.viewer_user_ids;
    viewer_ids.sort();
    viewer_ids.dedup();
    viewer_ids.retain(|v| v != &user.id);
    for id in &viewer_ids {
        if !tx.org_member(&org.id, id)?.is_some_and(|m| m.status == MemberStatus::Active) {
            return Err(MiniError::invalid("A viewer must be a member of the org."));
        }
    }
    let row = PortfolioRow {
        id: new_id("pf"),
        org_id: org.id.clone(),
        name,
        lead_user_id: user.id.clone(),
        created_at: now_ms(),
        project_ids,
        viewer_ids,
    };
    tx.insert_portfolio(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "portfolio.create",
        "portfolio",
        &row.id,
        json!({"projects": row.project_ids.len(), "viewers": row.viewer_ids.len()}),
    )?;
    Ok(json!({"portfolio": portfolio_head(&row)}))
}

/// The portfolios this person leads or may view, as id, name and their role: nothing else about them.
pub fn list_portfolios(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for id in tx.portfolio_ids_for_user(&org.id, &user.id)? {
        let p = find_portfolio(tx, &id)?;
        let role = match access(tx, &p, user) {
            Ok(true) => "lead",
            Ok(false) => "viewer",
            Err(e) if e.code == ErrorCode::NotFound => continue,
            Err(e) => return Err(e),
        };
        out.push(json!({"id": p.id, "name": p.name, "role": role}));
    }
    Ok(json!({"portfolios": out}))
}

fn portfolio_head(p: &PortfolioRow) -> Value {
    json!({
        "id": p.id, "orgId": p.org_id, "name": p.name, "leadUserId": p.lead_user_id,
        "projectIds": p.project_ids, "viewerUserIds": p.viewer_ids, "createdAt": p.created_at,
    })
}

/// Shares one commitment. Only a manager of the owning project can.
pub fn share_item(
    tx: &mut Tx<'_>,
    user: &User,
    portfolio_id: &str,
    input: ShareIn,
) -> MiniResult<Value> {
    let p = find_portfolio(tx, portfolio_id)?;
    // The owning project's manager decides, not the lead; a stranger learns nothing about the portfolio.
    let kind = clean_kind(&input.kind)?;
    let item = load_item(tx, kind, &input.item_id)?;
    if !p.project_ids.contains(&item.project_id) {
        return Err(MiniError::invalid("That item's project is not in the portfolio."));
    }
    perm::require(
        tx,
        user,
        Perm::ManageProject,
        &Target::Project(item.project_id.clone()),
    )?;
    if let Some(existing) = tx.portfolio_share_by_item(&p.id, kind, &input.item_id)? {
        if existing.withdrawn_at.is_none() {
            return Ok(json!({"share": share_json(&existing)}));
        }
        tx.set_portfolio_share_withdrawn(&existing.id, None)?;
        let share = tx
            .portfolio_share_by_id(&existing.id)?
            .ok_or_else(|| MiniError::internal("Share vanished."))?;
        return Ok(json!({"share": share_json(&share)}));
    }
    let share = PortfolioShare {
        id: new_id("pfs"),
        portfolio_id: p.id.clone(),
        project_id: item.project_id,
        kind: kind.into(),
        item_id: input.item_id,
        shared_by: user.id.clone(),
        shared_at: now_ms(),
        withdrawn_at: None,
    };
    tx.insert_portfolio_share(&share)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "portfolio.share",
        "portfolio",
        &p.id,
        json!({"kind": share.kind, "itemId": share.item_id, "projectId": share.project_id}),
    )?;
    Ok(json!({"share": share_json(&share)}))
}

pub fn withdraw_share(
    tx: &mut Tx<'_>,
    user: &User,
    portfolio_id: &str,
    share_id: &str,
) -> MiniResult<Value> {
    let p = find_portfolio(tx, portfolio_id)?;
    let share = tx
        .portfolio_share_by_id(share_id)?
        .filter(|s| s.portfolio_id == p.id)
        .ok_or_else(|| MiniError::not_found("Share not found."))?;
    perm::require(
        tx,
        user,
        Perm::ManageProject,
        &Target::Project(share.project_id.clone()),
    )?;
    if share.withdrawn_at.is_none() {
        tx.set_portfolio_share_withdrawn(&share.id, Some(now_ms()))?;
        audit(
            tx,
            Some(&p.org_id),
            Some(user),
            "portfolio.withdraw",
            "portfolio",
            &p.id,
            json!({"kind": share.kind, "itemId": share.item_id, "projectId": share.project_id}),
        )?;
    }
    let share = tx
        .portfolio_share_by_id(share_id)?
        .ok_or_else(|| MiniError::internal("Share vanished."))?;
    Ok(json!({"share": share_json(&share)}))
}

fn share_json(s: &PortfolioShare) -> Value {
    json!({
        "id": s.id, "portfolioId": s.portfolio_id, "projectId": s.project_id, "kind": s.kind,
        "itemId": s.item_id, "sharedBy": s.shared_by, "sharedAt": s.shared_at, "withdrawnAt": s.withdrawn_at,
    })
}

/// Records that an item of one project depends on a shared commitment of another. Refuses a dependency inside one
/// project (use task dependencies), on a withdrawn share, and anything that would close a cycle across projects.
pub fn add_dependency(
    tx: &mut Tx<'_>,
    user: &User,
    portfolio_id: &str,
    input: DependencyIn,
) -> MiniResult<Value> {
    let p = find_portfolio(tx, portfolio_id)?;
    let share = tx
        .portfolio_share_by_id(&input.share_id)?
        .filter(|s| s.portfolio_id == p.id)
        .ok_or_else(|| MiniError::not_found("Share not found."))?;
    if share.withdrawn_at.is_some() {
        return Err(MiniError::invalid("That commitment is no longer shared."));
    }
    let kind = clean_kind(&input.dependent_kind)?;
    let dependent = load_item(tx, kind, &input.dependent_id)?;
    if !p.project_ids.contains(&dependent.project_id) {
        return Err(MiniError::invalid("That item's project is not in the portfolio."));
    }
    let perm_needed = if kind == "milestone" {
        Perm::ManageProject
    } else {
        Perm::WriteTasks
    };
    perm::require(
        tx,
        user,
        perm_needed,
        &Target::Project(dependent.project_id.clone()),
    )?;
    if dependent.project_id == share.project_id {
        return Err(MiniError::invalid(
            "Both items are in the same project; use a task dependency instead.",
        ));
    }
    let existing = tx.portfolio_dependencies(&p.id)?;
    if existing.iter().any(|d| {
        d.share_id == share.id && d.dependent_kind == kind && d.dependent_id == input.dependent_id
    }) {
        return Err(MiniError::new(
            mini_contract::ErrorCode::Conflict,
            "That dependency already exists.",
        ));
    }
    let from = node(kind, &input.dependent_id);
    let to = node(&share.kind, &share.item_id);
    if creates_cycle(tx, &p.org_id, &from, &to)? {
        return Err(MiniError::invalid(
            "This dependency would create a cycle across projects.",
        )
        .with_detail(json!({"reason": "dependency_cycle"})));
    }
    let dep = PortfolioDependency {
        id: new_id("pfd"),
        portfolio_id: p.id.clone(),
        share_id: share.id.clone(),
        dependent_kind: kind.into(),
        dependent_id: input.dependent_id,
        dependent_project_id: dependent.project_id,
        created_by: user.id.clone(),
        created_at: now_ms(),
    };
    tx.insert_portfolio_dependency(&dep)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "portfolio.dependency.add",
        "portfolio",
        &p.id,
        json!({"from": from, "to": to}),
    )?;
    Ok(json!({"dependency": dependency_json(&dep)}))
}

pub(crate) fn node(kind: &str, id: &str) -> String {
    format!("{kind}:{id}")
}

/// Every "waits on" edge in the org, keyed by `kind:id`: cross-project dependencies (in any portfolio), in-project task
/// dependencies, and each milestone waiting on its own tasks. Both cycle checks (this one and `tasks::add_dependency`) walk it,
/// so a loop through a task chain, a milestone or another portfolio is caught whichever edge is added last.
pub(crate) fn org_dependency_graph(
    tx: &mut Tx<'_>,
    org_id: &str,
) -> MiniResult<HashMap<String, Vec<String>>> {
    let mut graph: HashMap<String, Vec<String>> = HashMap::new();
    for (dependent_kind, dependent_id, kind, item_id) in tx.portfolio_dependency_edges(org_id)? {
        graph
            .entry(node(&dependent_kind, &dependent_id))
            .or_default()
            .push(node(&kind, &item_id));
    }
    for (task, blocker) in tx.task_dependency_edges(org_id)? {
        graph
            .entry(node("task", &task))
            .or_default()
            .push(node("task", &blocker));
    }
    // A milestone is only done when its tasks are, so it waits on each of them. Without these edges a loop through a
    // milestone's tasks (task -> other project's milestone -> its task -> this milestone) would slip through.
    for task in tx.tasks_for_org(org_id, None)? {
        if let Some(milestone) = &task.milestone_id {
            graph
                .entry(node("milestone", milestone))
                .or_default()
                .push(node("task", &task.id));
        }
    }
    Ok(graph)
}

/// Would `from -> to` close a loop in the org's dependency graph?
pub(crate) fn creates_cycle(
    tx: &mut Tx<'_>,
    org_id: &str,
    from: &str,
    to: &str,
) -> MiniResult<bool> {
    let graph = org_dependency_graph(tx, org_id)?;
    let mut queue = VecDeque::from([to.to_owned()]);
    let mut seen = HashSet::new();
    while let Some(next) = queue.pop_front() {
        if next == from {
            return Ok(true);
        }
        if !seen.insert(next.clone()) {
            continue;
        }
        if seen.len() > 100_000 {
            return Err(MiniError::invalid(
                "The dependency graph is too large to safely validate.",
            ));
        }
        if let Some(edges) = graph.get(&next) {
            queue.extend(edges.iter().cloned());
        }
    }
    Ok(false)
}

fn dependency_json(d: &PortfolioDependency) -> Value {
    json!({
        "id": d.id, "portfolioId": d.portfolio_id, "shareId": d.share_id,
        "dependentKind": d.dependent_kind, "dependentId": d.dependent_id,
        "dependentProjectId": d.dependent_project_id, "createdBy": d.created_by, "createdAt": d.created_at,
    })
}

/// What one live shared item looked like when the lead marked the portfolio reviewed.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapItem {
    kind: String,
    item_id: String,
    project_id: String,
    title: String,
    due: Option<String>,
    done: bool,
}

/// The portfolio at a review: live shared items and dependencies (dependency id -> "dependent -> blocker").
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    items: BTreeMap<String, SnapItem>,
    dependencies: BTreeMap<String, String>,
}

type Live<'a> = HashMap<String, (Item, &'a PortfolioShare)>;

/// Item state by node, for live shares only. An item deleted since sharing simply drops out.
fn live_items<'a>(tx: &mut Tx<'_>, shares: &'a [PortfolioShare]) -> Live<'a> {
    let mut live = HashMap::new();
    for s in shares.iter().filter(|s| s.withdrawn_at.is_none()) {
        if let Ok(item) = load_item(tx, &s.kind, &s.item_id) {
            live.insert(node(&s.kind, &s.item_id), (item, s));
        }
    }
    live
}

fn snapshot_of(live: &Live<'_>, shares: &[PortfolioShare], deps: &[PortfolioDependency]) -> Snapshot {
    let items = live
        .iter()
        .map(|(key, (item, s))| {
            (
                key.clone(),
                SnapItem {
                    kind: s.kind.clone(),
                    item_id: s.item_id.clone(),
                    project_id: s.project_id.clone(),
                    title: item.title.clone(),
                    due: item.due.clone(),
                    done: item.done,
                },
            )
        })
        .collect();
    let dependencies = deps
        .iter()
        .filter_map(|d| {
            let share = shares.iter().find(|s| s.id == d.share_id)?;
            Some((
                d.id.clone(),
                format!(
                    "{} -> {}",
                    node(&d.dependent_kind, &d.dependent_id),
                    node(&share.kind, &share.item_id)
                ),
            ))
        })
        .collect();
    Snapshot { items, dependencies }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewIn {
    pub review_version: Option<String>,
}

/// Record only what the lead saw, not edits or another review that arrived after the lead opened the view.
pub fn record_review(tx: &mut Tx<'_>, user: &User, portfolio_id: &str, input: ReviewIn) -> MiniResult<Value> {
    let p = find_portfolio(tx, portfolio_id)?;
    if !access(tx, &p, user)? {
        return Err(MiniError::forbidden("Only the portfolio lead can mark it reviewed."));
    }
    let Some(expected) = input.review_version.as_deref() else {
        return Err(MiniError::new(ErrorCode::Conflict, "Update Team Board before marking this portfolio reviewed.")
            .with_detail(json!({"reason": "portfolio_review_version_required"})));
    };
    let shown = read_portfolio(tx, user, portfolio_id)?;
    if shown["reviewVersion"].as_str() != Some(expected) {
        return Err(MiniError::new(ErrorCode::Conflict, "The portfolio changed. Refresh it before marking it reviewed.")
            .with_detail(json!({"reason": "portfolio_review_stale"})));
    }
    let shares = tx.portfolio_shares(&p.id)?;
    let deps = tx.portfolio_dependencies(&p.id)?;
    let live = live_items(tx, &shares);
    let snapshot = serde_json::to_string(&snapshot_of(&live, &shares, &deps))
        .map_err(|e| MiniError::internal(format!("review snapshot: {e}")))?;
    let review = PortfolioReview {
        id: new_id("pfr"),
        portfolio_id: p.id.clone(),
        reviewed_by: user.id.clone(),
        reviewed_at: now_ms(),
        snapshot,
    };
    tx.insert_portfolio_review(&review)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "portfolio.review",
        "portfolio",
        &p.id,
        json!({"items": live.len(), "dependencies": deps.len()}),
    )?;
    Ok(json!({"review": review_json(&review)}))
}

fn review_json(r: &PortfolioReview) -> Value {
    json!({"id": r.id, "reviewedBy": r.reviewed_by, "reviewedAt": r.reviewed_at})
}

fn is_late(item: &Item, today: &str) -> bool {
    !item.done && item.due.as_deref().is_some_and(|d| d < today)
}

/// Who decides what happens next about a blocker: the lead of the blocker's project; the portfolio lead when that project
/// has none (`source` says which).
fn decision_owner(tx: &mut Tx<'_>, p: &PortfolioRow, blocker_project_id: &str) -> MiniResult<Value> {
    let project_lead = find_project(tx, blocker_project_id)?.lead_user_id;
    let (user_id, source) = match project_lead {
        Some(id) => (id, "project_lead"),
        None => (p.lead_user_id.clone(), "portfolio_lead"),
    };
    let name = tx.user_by_id(&user_id)?.map(|u| u.name);
    Ok(json!({"userId": user_id, "name": name, "source": source}))
}

/// The one read path. Lead: every shared item, every dependency, what changed since the last review, and what is at risk
/// with the reason and who decides next. Limited viewer: shared items only (title, date, done), and a dependency only when
/// both of its ends are shared; no review mark, no risk, no counts.
pub fn read_portfolio(tx: &mut Tx<'_>, user: &User, portfolio_id: &str) -> MiniResult<Value> {
    let p = find_portfolio(tx, portfolio_id)?;
    let lead = access(tx, &p, user)?;
    let shares = tx.portfolio_shares(&p.id)?;
    let deps = tx.portfolio_dependencies(&p.id)?;
    let mut projects = Vec::new();
    for id in &p.project_ids {
        let project = find_project(tx, id)?;
        let workspace = find_workspace(tx, &project.workspace_id)?;
        // A project a viewer cannot otherwise see still shows by name: the lead put it in the portfolio.
        projects.push(json!({"id": project.id, "name": project.name, "workspaceName": workspace.name}));
    }
    let today = today_string();
    let live = live_items(tx, &shares);
    // The lead's last review, if any; the viewer never reads it.
    let review = if lead { tx.latest_portfolio_review(&p.id)? } else { None };
    let before: Option<Snapshot> = review
        .as_ref()
        .and_then(|r| serde_json::from_str(&r.snapshot).ok());
    let mut items = Vec::new();
    for (key, (item, s)) in &live {
        let mut entry = json!({
            "shareId": s.id, "projectId": s.project_id, "kind": s.kind, "itemId": s.item_id,
            "title": item.title, "due": item.due, "done": item.done, "late": is_late(item, &today),
        });
        if let Some(before) = &before {
            let mut changes = Vec::new();
            match before.items.get(key) {
                None => changes.push("added"),
                Some(old) => {
                    if old.due != item.due {
                        changes.push("due_changed");
                        entry["previousDue"] = json!(old.due);
                    }
                    if !old.done && item.done {
                        changes.push("completed");
                    }
                    if old.done && !item.done {
                        changes.push("reopened");
                    }
                    if old.title != item.title {
                        changes.push("retitled");
                    }
                }
            }
            entry["changes"] = json!(changes);
        }
        items.push(entry);
    }
    items.sort_by(|a, b| {
        (a["projectId"].as_str(), a["itemId"].as_str())
            .cmp(&(b["projectId"].as_str(), b["itemId"].as_str()))
    });
    let mut dependencies = Vec::new();
    let mut risks = Vec::new();
    for d in &deps {
        let Some(share) = shares.iter().find(|s| s.id == d.share_id) else {
            continue;
        };
        let blocker_key = node(&share.kind, &share.item_id);
        let blocker = live.get(&blocker_key);
        let dependent = live.get(&node(&d.dependent_kind, &d.dependent_id));
        if !lead && (blocker.is_none() || dependent.is_none()) {
            continue;
        }
        let blocker_done = blocker.is_some_and(|(i, _)| i.done);
        let mut entry = dependency_json(d);
        entry["blockerVisible"] = json!(blocker.is_some());
        entry["blockerDone"] = json!(blocker_done);
        if !lead {
            // The viewer already knows both items; nothing else about the edge.
            entry = json!({
                "id": d.id, "shareId": d.share_id, "dependentKind": d.dependent_kind,
                "dependentId": d.dependent_id, "blockerDone": blocker_done,
            });
        } else {
            if before.as_ref().is_some_and(|b| !b.dependencies.contains_key(&d.id)) {
                entry["changes"] = json!(["added"]);
            }
            if let Some((blocker, _)) = blocker.filter(|(i, _)| !i.done) {
                // The lead sees the dependent even when its own project never shared it.
                let dependent = load_item(tx, &d.dependent_kind, &d.dependent_id).ok();
                if dependent.as_ref().is_some_and(|i| i.done) {
                    dependencies.push(entry);
                    continue;
                }
                let mut reasons = Vec::new();
                if is_late(blocker, &today) {
                    reasons.push("late_blocker");
                }
                if before
                    .as_ref()
                    .and_then(|b| b.items.get(&blocker_key))
                    .is_some_and(|old| old.done)
                {
                    reasons.push("reopened_blocker");
                }
                let dependent_due = dependent.as_ref().and_then(|i| i.due.as_deref());
                if blocker.due.as_deref().zip(dependent_due).is_some_and(|(b, d)| b > d) {
                    reasons.push("blocker_due_after_dependent");
                }
                if !reasons.is_empty() {
                    risks.push(json!({
                        "dependencyId": d.id, "reasons": reasons,
                        "blockerItemId": share.item_id, "blockerProjectId": share.project_id,
                        "dependentItemId": d.dependent_id, "dependentProjectId": d.dependent_project_id,
                        "decisionOwner": decision_owner(tx, &p, &share.project_id)?,
                    }));
                }
            }
        }
        dependencies.push(entry);
    }
    let mut out = json!({
        "portfolio": {"id": p.id, "name": p.name, "leadUserId": p.lead_user_id},
        "projects": projects, "items": items, "dependencies": dependencies,
        "view": if lead { "lead" } else { "limited" },
    });
    if lead {
        out["portfolio"] = portfolio_head(&p);
        out["atRisk"] = json!(risks.iter().map(|r| r["dependencyId"].clone()).collect::<Vec<_>>());
        out["risks"] = json!(risks);
        out["review"] = json!(review.as_ref().map(review_json));
        if let Some(before) = &before {
            out["removedSince"] = removed_since(before, &live, &deps, &shares);
        }
        out["withdrawn"] = json!(shares
            .iter()
            .filter(|s| s.withdrawn_at.is_some())
            .map(share_json)
            .collect::<Vec<_>>());
        // The lead view is already in deterministic order. Include the preceding review and current
        // risks in the version as well as the live items and dependencies. Do not send it to viewers.
        let bytes = serde_json::to_vec(&out).map_err(|e| MiniError::internal(format!("review version: {e}")))?;
        out["reviewVersion"] = json!(hex::encode(Sha256::digest(bytes)));
    }
    Ok(out)
}

/// Items and dependencies that were in the last review and are gone now (withdrawn, deleted, or the dependency removed).
fn removed_since(
    before: &Snapshot,
    live: &Live<'_>,
    deps: &[PortfolioDependency],
    shares: &[PortfolioShare],
) -> Value {
    let now = snapshot_of(live, shares, deps);
    let items: Vec<&SnapItem> = before
        .items
        .iter()
        .filter(|(key, _)| !now.items.contains_key(*key))
        .map(|(_, item)| item)
        .collect();
    let dependencies: Vec<&String> = before
        .dependencies
        .keys()
        .filter(|id| !now.dependencies.contains_key(*id))
        .collect();
    json!({"items": items, "dependencies": dependencies})
}

fn today_string() -> String {
    let (y, m, d) = mini_contract::civil_from_days(now_ms().div_euclid(86_400_000));
    format!("{y:04}-{m:02}-{d:02}")
}
