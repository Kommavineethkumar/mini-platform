//! Same-organization service directory. A listing describes a team-owned service; it never dispatches work.
#[path = "service_stewardship.rs"]
pub mod stewardship;
#[path = "service_rehearsals.rs"]
pub mod rehearsals;

use super::{audit, conflict, work_orders::{self, in_ws, leads, workspace, WorkOrderIn}};
use crate::model::{User, WorkOrderRow, WorkOrderStatus};
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServiceSpec {
    name: String,
    required_inputs: String,
    output: String,
    lead_time_days: u16,
    excludes: String,
    requester_workspace_ids: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct ServiceRevision {
    pub id: String,
    pub revision: i64,
    pub org_id: String,
    pub workspace_id: String,
    pub owner_id: String,
    pub spec: ServiceSpec,
    pub retired: bool,
    pub created_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Revise {
    expected_revision: i64,
    listing: ServiceSpec,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Retire {
    expected_revision: i64,
}

pub(super) fn describe(tx: &mut Tx<'_>, row: &ServiceRevision, managed: bool) -> MiniResult<Value> {
    let provider = workspace(tx, &row.workspace_id)?;
    let person = tx.user_by_id(&row.owner_id)?.map(|u| u.name).unwrap_or_else(|| "Former member".into());
    let s = &row.spec;
    let mut view = json!({
        "id":row.id, "revision":row.revision, "team":{"id":provider.id,"name":provider.name},
        "owner":{"id":row.owner_id,"name":person}, "name":s.name, "requiredInputs":s.required_inputs, "output":s.output,
        "leadTimeDays":s.lead_time_days, "excludes":s.excludes, "retired":row.retired, "createdAt":row.created_at,
    });
    if managed { view["requesterWorkspaceIds"] = json!(s.requester_workspace_ids); }
    Ok(view)
}

fn can_request(tx: &mut Tx<'_>, requester: &crate::model::Workspace, row: &ServiceRevision) -> MiniResult<bool> {
    if row.retired || row.org_id != requester.org_id || !row.spec.requester_workspace_ids.contains(&requester.id) { return Ok(false); }
    let Some(owner) = tx.user_by_id(&row.owner_id)? else { return Ok(false); };
    in_ws(tx, &owner, Perm::WriteTasks, &row.workspace_id)
}

pub(super) fn assignee_task_access(tx: &mut Tx<'_>, order: &WorkOrderRow) -> MiniResult<&'static str> {
    let access = match order.owner_user_id.as_deref() {
        None => "unassigned",
        Some(id) => match tx.user_by_id(id)? {
            Some(assignee) if in_ws(tx, &assignee, Perm::WriteTasks, &order.to_workspace_id)? => "can_write_tasks",
            _ => "needs_review",
        },
    };
    Ok(access)
}

/// Requesters see listing freshness under the directory rules. Receiving leads may also inspect
/// the unchanged assignment's current team task access, without acting on the order.
pub(super) fn work_order_listing_status(tx: &mut Tx<'_>, user: &User, order: &WorkOrderRow) -> MiniResult<Option<Value>> {
    let Some(pinned) = tx.work_order_service(&order.id)? else { return Ok(None) };
    let mut view = json!({"pinnedRevision": pinned.revision});
    let Some(current) = tx.latest_service(&pinned.id)? else { return Ok(Some(view)); };
    if current.revision < pinned.revision || current.workspace_id != pinned.workspace_id || current.workspace_id != order.to_workspace_id {
        return Ok(Some(view));
    }
    let steward_changed = current.owner_id != pinned.owner_id;
    if in_ws(tx, user, Perm::WriteTasks, &order.from_workspace_id)? {
        let requester = workspace(tx, &order.from_workspace_id)?;
        if can_request(tx, &requester, &current)? {
            view["currentListing"] = json!({"revision": current.revision, "stewardChanged": steward_changed});
        }
    }
    if steward_changed && current.revision > pinned.revision && !current.retired && order.status == WorkOrderStatus::Accepted
        && order.owner_user_id.as_deref() != Some(current.owner_id.as_str())
        && in_ws(tx, user, Perm::WriteTasks, &order.to_workspace_id)?
    {
        let receiving = workspace(tx, &order.to_workspace_id)?;
        if !leads(tx, user, &receiving)? { return Ok(Some(view)); }
        let access = assignee_task_access(tx, order)?;
        view["assignmentReview"] = json!({"stewardRevision": current.revision, "assigneeAccess": access, "canCheckNominee": true});
    }
    Ok(Some(view))
}

pub fn list(tx: &mut Tx<'_>, user: &User, ws_id: &str) -> MiniResult<Value> {
    perm::require(tx, user, Perm::WriteTasks, &Target::Workspace(ws_id.to_string()))?;
    let ws = workspace(tx, ws_id)?;
    let mut offered = Vec::new();
    let mut managed = Vec::new();
    let lead = leads(tx, user, &ws)?;
    for row in tx.service_directory(&ws.org_id, &ws.id, lead)? {
        if can_request(tx, &ws, &row)? { offered.push(describe(tx, &row, false)?); }
        if lead && row.workspace_id == ws.id {
            let mut listing = describe(tx, &row, true)?;
            listing["canRevise"] = json!(!row.retired && row.owner_id == user.id);
            managed.push(listing);
        }
    }
    let requester_teams: Vec<Value> = if lead {
        tx.workspaces_for_org(&ws.org_id)?.into_iter().filter(|team| team.id != ws.id)
            .map(|team| json!({"id": team.id, "name": team.name})).collect()
    } else { Vec::new() };
    Ok(json!({"offered": offered, "managed": managed, "canManage": lead, "requesterTeams": requester_teams}))
}

fn current_offer(tx: &mut Tx<'_>, ws: &crate::model::Workspace, id: &str, revision: i64) -> MiniResult<ServiceRevision> {
    let row = tx.latest_service(id)?.ok_or_else(|| MiniError::not_found("Service not found."))?;
    if !can_request(tx, ws, &row)? { return Err(MiniError::not_found("Service is no longer available to this team.")); }
    if row.revision != revision { return Err(conflict("This service has a newer listing. Open it from the directory again.")); }
    Ok(row)
}

pub fn open(tx: &mut Tx<'_>, user: &User, ws_id: &str, id: &str, revision: i64) -> MiniResult<Value> {
    perm::require(tx, user, Perm::WriteTasks, &Target::Workspace(ws_id.to_string()))?;
    let ws = workspace(tx, ws_id)?;
    let row = current_offer(tx, &ws, id, revision)?;
    Ok(json!({"listing": describe(tx, &row, false)?}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServiceRequest {
    objective: String,
    acceptance: String,
    #[serde(default)]
    links: Vec<crate::model::WorkOrderLink>,
    key: String,
}

pub fn request(tx: &mut Tx<'_>, user: &User, ws_id: &str, id: &str, revision: i64, input: ServiceRequest) -> MiniResult<Value> {
    perm::require(tx, user, Perm::WriteTasks, &Target::Workspace(ws_id.to_string()))?;
    let ws = workspace(tx, ws_id)?;
    let key = work_orders::request_key(Some(&input.key))?
        .ok_or_else(|| MiniError::invalid("A key is required to request a service."))?;

    // A lost confirmation can be recovered even after the offering changes. This branch cannot create a new order.
    let to = if let Some(prior) = tx.work_order_by_key(&ws.id, key)? {
        let same = prior.requested_by == user.id && tx.work_order_service(&prior.id)?
            .is_some_and(|s| s.id == id && s.revision == revision);
        if !same { return Err(conflict("That key was already used for a different work order.")); }
        prior.to_workspace_id
    } else {
        current_offer(tx, &ws, id, revision)?.workspace_id
    };
    work_orders::create_with_service(tx, user, ws_id, WorkOrderIn {
        to, objective: input.objective, acceptance: input.acceptance, links: input.links, key: Some(key.to_owned()),
    }, Some((id, revision)))
}

/// Read-only reconciliation. A missing row is deliberately not a claim that a delayed request cannot arrive.
pub fn receipt(tx: &mut Tx<'_>, user: &User, ws_id: &str, id: &str, revision: i64, key: &str) -> MiniResult<Value> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws_id.to_string()))?;
    let ws = workspace(tx, ws_id)?;
    let key = work_orders::request_key(Some(key))?
        .ok_or_else(|| MiniError::invalid("A key is required to check the receipt."))?;
    let pending = || json!({"state":"unconfirmed"});
    let Some(order) = tx.work_order_by_key(&ws.id, key)?
        .filter(|w| w.org_id == ws.org_id && w.requested_by == user.id) else { return Ok(pending()); };
    let Some(service) = tx.work_order_service(&order.id)?
        .filter(|s| s.id == id && s.revision == revision) else { return Ok(pending()); };
    // The original requester can read their submitted order even if the service is now retired or offered elsewhere.
    let listing = describe(tx, &service, false)?;
    Ok(json!({"state":"recorded","order":{
        "id":order.id, "status":order.status, "to":listing["team"], "service":listing,
    }}))
}

fn clean(label: &str, s: &str, cap: usize) -> MiniResult<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > cap || s.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
        return Err(MiniError::invalid(format!("{label} must contain 1–{cap} characters.")));
    }
    if !crate::redact::scan(s).is_empty() { return Err(MiniError::invalid("Remove anything that looks like a secret before publishing.")); }
    Ok(s.into())
}

fn validated(tx: &mut Tx<'_>, org: &str, host: &str, mut s: ServiceSpec) -> MiniResult<ServiceSpec> {
    s.name = clean("Name", &s.name, 120)?;
    if s.name.chars().any(char::is_control) { return Err(MiniError::invalid("A listing name must be on one line.")); }
    s.required_inputs = clean("Required inputs", &s.required_inputs, 2000)?;
    s.output = clean("Expected output", &s.output, 2000)?;
    s.excludes = clean("Excluded requests", &s.excludes, 2000)?;
    if !(1..=90).contains(&s.lead_time_days) { return Err(MiniError::invalid("Lead time must be 1–90 days.")); }
    if !(1..=12).contains(&s.requester_workspace_ids.len()) { return Err(MiniError::invalid("Choose 1–12 requesting teams.")); }
    s.requester_workspace_ids.sort(); s.requester_workspace_ids.dedup();
    for id in &s.requester_workspace_ids {
        if id == host || !tx.workspace_by_id(id)?.is_some_and(|w| w.org_id == org) {
            return Err(MiniError::invalid("Requesters must be other teams in the same organisation."));
        }
    }
    Ok(s)
}

fn lead_workspace(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<crate::model::Workspace> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(id.to_string()))?;
    let w = workspace(tx, id)?;
    if !leads(tx, user, &w)? { return Err(MiniError::forbidden("Only this team's leads can publish or retire service listings.")); }
    Ok(w)
}

fn save(tx: &mut Tx<'_>, actor: &User, row: ServiceRevision, action: &str) -> MiniResult<Value> {
    tx.insert_service_revision(&row)?;
    audit(tx, Some(&row.org_id), Some(actor), action, "agent_service", &row.id,
        json!({"workspaceId":row.workspace_id,"revision":row.revision}))?;
    Ok(json!({"listing": describe(tx, &row, true)?}))
}

pub fn publish(tx: &mut Tx<'_>, user: &User, ws: &str, spec: ServiceSpec) -> MiniResult<Value> {
    let w = lead_workspace(tx, user, ws)?;
    let spec = validated(tx, &w.org_id, &w.id, spec)?;
    save(tx, user, ServiceRevision {
        id: new_id("svc"), revision: 1, org_id: w.org_id, workspace_id: w.id, owner_id: user.id.clone(),
        spec, retired: false, created_at: now_ms(),
    }, "agent_service.publish")
}

fn current(tx: &mut Tx<'_>, user: &User, ws: &str, id: &str, expected: i64) -> MiniResult<ServiceRevision> {
    let w = lead_workspace(tx, user, ws)?;
    let row = tx.latest_service(id)?.filter(|r| r.workspace_id == w.id && r.org_id == w.org_id)
        .ok_or_else(|| MiniError::not_found("Service not found."))?;
    if row.retired || row.revision != expected { return Err(conflict("This listing changed or retired. Open the latest listing first.")); }
    Ok(row)
}

pub fn revise(tx: &mut Tx<'_>, user: &User, ws: &str, id: &str, input: Revise) -> MiniResult<Value> {
    let mut row = current(tx, user, ws, id, input.expected_revision)?;
    if row.owner_id != user.id {
        return Err(MiniError::forbidden("Only the service owner can revise this listing. A team lead can retire it."));
    }
    row.spec = validated(tx, &row.org_id, &row.workspace_id, input.listing)?;
    row.revision += 1;
    row.created_at = now_ms();
    save(tx, user, row, "agent_service.revise")
}

pub fn retire(tx: &mut Tx<'_>, user: &User, ws: &str, id: &str, input: Retire) -> MiniResult<Value> {
    let mut row = current(tx, user, ws, id, input.expected_revision)?;
    row.retired = true;
    row.revision += 1;
    row.created_at = now_ms();
    save(tx, user, row, "agent_service.retire")
}
