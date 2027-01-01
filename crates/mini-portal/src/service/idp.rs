//! Identity-provider group onboarding: map a provider group to a workspace role, preview what a
//! provisioning event would change, then apply it.
//!
//! The provider (a mock in tests, a SCIM/OIDC bridge later) sends a snapshot of group membership as
//! `{"groups": {"<group>": ["<subject>", ...]}}`. People are matched on the OIDC identity
//! (issuer subject, `user_identities`), never on a display name. Rules:
//! - Preview and apply share one plan; preview writes nothing.
//! - A group that is absent from the snapshot is a missing claim: nothing is granted or removed for it.
//! - A snapshot with no `groups` at all is a provider outage: nothing changes and the event is not consumed.
//! - Apply is idempotent: a replayed `eventId` is a no-op, and a new event for the same state changes nothing.
//! - Leaving a group revokes only the access the group gave: a seat given by hand before, with the same role, stays.
//!   Someone left with no other access is removed
//!   through the offboarding step (`orgs::finalize_removal`), which keeps tasks and comments they authored.
//! - Owners and admins are never removed by a reconcile, so a provider fault cannot lock the org out; the preview
//!   names each one it keeps and why (`protectedNotes`).
//! - Someone in two groups mapped to the same workspace gets the highest role of the two (`admin` > `member` >
//!   `viewer`), never a role no mapping gives. Leaving one group keeps the seat while the other still grants it,
//!   at that group's role. A group missing from the snapshot keeps its grants as they are and never changes a role.

use super::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const EVENT_MEMORY: usize = 500;
const REVIEWED_EVENT_ID_MAX_BYTES: usize = 128;
const PREPARED_PREFIX: &str = "idp_review_";
const PREPARE_WINDOW_MS: i64 = 2 * 60 * 1000;
const MAX_ACTIVE_PREPARATIONS: usize = 128;
const PREPARATION_HISTORY_MS: i64 = 24 * 60 * 60 * 1000;
const MAX_RETAINED_PREPARATIONS: usize = 512;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreparedApply {
    actor: String,
    event_id: String,
    review_binding: String,
    expires_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    closed_at: Option<i64>,
}

impl PreparedApply {
    fn active(&self, now: i64) -> bool {
        self.closed_at.is_none() && self.expires_at > now
    }

    fn retained(&self, now: i64) -> bool {
        now < self.expires_at.max(self.closed_at.unwrap_or(0)).saturating_add(PREPARATION_HISTORY_MS)
    }

    fn status(&self, now: i64) -> Value {
        let state = if self.closed_at.is_some() { "closed" }
            else if self.active(now) { "prepared" }
            else { "window-elapsed" };
        json!({"eventId":self.event_id,"reviewBinding":self.review_binding,
            "expiresAt":self.expires_at,"state":state,"closedAt":self.closed_at})
    }
}

#[derive(PartialEq, Eq)]
enum ApplyMode { Provider, Reviewed, Prepared }

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewedApplyReceipt {
    actor: String,
    event_id: String,
    review_binding: String,
    recorded_at: i64,
}


/// Provider group name to the subjects in it.
type Groups = BTreeMap<String, Vec<String>>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Mapping {
    group: String,
    workspace_id: String,
    role: String,
}

/// Access that a group gave someone, so that leaving the group can take exactly that back.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
struct Grant {
    user_id: String,
    group: String,
    workspace_id: String,
}

fn key(kind: &str, org_id: &str) -> String {
    format!("idp.{kind}.{org_id}")
}

fn load<T: serde::de::DeserializeOwned>(tx: &mut Tx<'_>, kind: &str, org_id: &str) -> MiniResult<Vec<T>> {
    Ok(match tx.portal_setting(&key(kind, org_id))? {
        Some(s) => serde_json::from_str(&s).map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?,
        None => Vec::new(),
    })
}

fn save<T: Serialize>(tx: &mut Tx<'_>, kind: &str, org_id: &str, v: &[T]) -> MiniResult<()> {
    let s = serde_json::to_string(v).map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?;
    tx.put_portal_setting(&key(kind, org_id), &s)
}

pub fn get_mappings(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    Ok(json!({"mappings": load::<Mapping>(tx, "mappings", &org.id)?}))
}

/// `PUT …/idp/mappings {mappings: [{group, workspaceId, role}], base?}`: replaces the whole list. `base.mappings` is the list
/// it was made from: with another one saved by now, nothing is written.
pub fn put_mappings(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let mappings: Vec<Mapping> = serde_json::from_value(body.get("mappings").cloned().unwrap_or(Value::Null))
        .map_err(|_| MiniError::invalid("mappings must be a list of {group, workspaceId, role}."))?;
    let mut seen = BTreeSet::new();
    let mut clean = Vec::new();
    for m in mappings {
        let group = m.group.trim().to_string();
        if group.is_empty() || group.chars().count() > 256 || group.chars().any(|c| c.is_control()) {
            return Err(MiniError::invalid("A group name is 1 to 256 characters."));
        }
        WsRole::parse(&m.role)?;
        let in_org = tx.workspace_by_id(&m.workspace_id)?.is_some_and(|w| w.org_id == org.id);
        if !in_org {
            return Err(MiniError::invalid(format!("{} is not a workspace of this organisation.", m.workspace_id)));
        }
        if !seen.insert((group.clone(), m.workspace_id.clone())) {
            return Err(MiniError::invalid(format!("{group} is mapped to that workspace twice.")));
        }
        clean.push(Mapping { group, ..m });
    }
    let saved = json!(load::<Mapping>(tx, "mappings", &org.id)?);
    super::still_as_shown(body.get("base"), "the group mappings", [("mappings", Some(json!(clean)), saved)])?;
    save(tx, "mappings", &org.id, &clean)?;
    audit(tx, Some(&org.id), Some(user), "idp.mappings", "org", &org.id, json!({"count": clean.len()}))?;
    Ok(json!({"mappings": clean}))
}

/// Who has access because of which group, and why.
pub fn grants(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mappings: Vec<Mapping> = load(tx, "mappings", &org.id)?;
    let mut out = Vec::new();
    for g in load::<Grant>(tx, "managed", &org.id)? {
        let role = tx.scope_member_role(MemberScope::Workspace, &g.workspace_id, &g.user_id)?;
        let u = find_user(tx, &g.user_id)?;
        let mapped = mappings.iter().find(|m| m.group == g.group && m.workspace_id == g.workspace_id);
        out.push(json!({
            "userId": g.user_id, "email": u.email, "group": g.group, "workspaceId": g.workspace_id,
            "role": role, "mapped": mapped.is_some(),
            "reason": format!("Member of provider group '{}'.", g.group),
        }));
    }
    Ok(json!({"grants": out}))
}

struct Change {
    user_id: String,
    email: String,
    group: String,
    workspace_id: String,
    from: Option<String>,
    to: Option<String>,
}

#[derive(Default)]
struct Plan {
    gains: Vec<Change>,
    changes: Vec<Change>,
    losses: Vec<Change>,
    /// People who lose their last access and are removed from the organization.
    removals: Vec<String>,
    /// Owners and admins who lose a group's access but are never removed.
    protected: Vec<String>,
    /// The same people, with the reason in words.
    protected_notes: Vec<Value>,
    pending_sign_in: Vec<Value>,
    skipped_groups: Vec<Value>,
    /// Grants after apply.
    next_grants: BTreeSet<Grant>,
}

fn change_json(c: &Change) -> Value {
    let why = match (&c.from, &c.to) {
        (None, Some(to)) => format!("Joined provider group '{}': gains workspace role {to}.", c.group),
        (Some(from), Some(to)) => format!("Provider group '{}' sets workspace role {to} (was {from}).", c.group),
        (Some(from), None) => format!("Left provider group '{}': loses workspace role {from}.", c.group),
        (None, None) => String::new(),
    };
    json!({
        "userId": c.user_id, "email": c.email, "group": c.group, "workspaceId": c.workspace_id,
        "from": c.from, "to": c.to, "reason": why,
    })
}

fn parse_groups(body: &Value) -> MiniResult<Option<Groups>> {
    let Some(g) = body.get("groups").filter(|g| !g.is_null()) else {
        return Ok(None);
    };
    let bad = || MiniError::invalid("groups must map each group name to a list of subjects.");
    let obj = g.as_object().ok_or_else(bad)?;
    let mut out = BTreeMap::new();
    for (name, list) in obj {
        let list = list.as_array().ok_or_else(bad)?;
        let subjects = list.iter().map(|s| s.as_str().map(|s| s.trim().to_string()).ok_or_else(bad)).collect::<Result<Vec<_>, _>>()?;
        out.insert(name.clone(), subjects.into_iter().filter(|s| !s.is_empty()).collect());
    }
    Ok(Some(out))
}

/// Reads only. Works out what the snapshot would change.
fn plan(tx: &mut Tx<'_>, org: &Org, groups: &BTreeMap<String, Vec<String>>) -> MiniResult<Plan> {
    let mappings: Vec<Mapping> = load(tx, "mappings", &org.id)?;
    let managed: BTreeSet<Grant> = load::<Grant>(tx, "managed", &org.id)?.into_iter().collect();
    let mut p = Plan { next_grants: managed.clone(), ..Plan::default() };
    // One effective role per person and workspace: the highest role any of their groups gives. A skipped group
    // (a missing claim) keeps the grants it already had, as a candidate that is never itself applied.
    let rank = |r: &str| match r {
        "admin" => 3,
        "member" => 2,
        "viewer" => 1,
        _ => 0,
    };
    // (workspace, user) -> (group, role, fresh): `fresh` marks a grant the snapshot itself asserts.
    type WantedGrants = BTreeMap<(String, String), Vec<(String, String, bool)>>;
    let mut want: WantedGrants = BTreeMap::new();
    let mut dropped: Vec<Grant> = Vec::new();
    for m in &mappings {
        let Some(subjects) = groups.get(&m.group) else {
            p.skipped_groups.push(json!({
                "group": m.group,
                "reason": "The provider sent no claim for this group, so nothing was granted or removed.",
            }));
            for g in managed.iter().filter(|g| g.group == m.group && g.workspace_id == m.workspace_id) {
                want.entry((g.workspace_id.clone(), g.user_id.clone())).or_default().push((m.group.clone(), m.role.clone(), false));
            }
            continue;
        };
        let mut desired = BTreeSet::new();
        for subject in subjects {
            let linked = tx.user_identity(&org.id, subject)?;
            let active = match &linked {
                Some(i) => tx.org_member(&org.id, &i.user_id)?.is_some_and(|om| om.status == MemberStatus::Active),
                None => false,
            };
            match linked {
                Some(i) if active => {
                    desired.insert(i.user_id);
                }
                _ => p.pending_sign_in.push(json!({
                    "group": m.group, "subject": subject, "workspaceId": m.workspace_id,
                    "reason": "Not an active member yet; access follows their first sign-in and the next reconcile.",
                })),
            }
        }
        for g in managed.iter().filter(|g| g.group == m.group && g.workspace_id == m.workspace_id) {
            p.next_grants.remove(g);
            if !desired.contains(&g.user_id) {
                dropped.push(g.clone());
            }
        }
        for uid in desired {
            p.next_grants.insert(Grant { user_id: uid.clone(), group: m.group.clone(), workspace_id: m.workspace_id.clone() });
            want.entry((m.workspace_id.clone(), uid)).or_default().push((m.group.clone(), m.role.clone(), true));
        }
    }
    for ((workspace_id, uid), entries) in &want {
        if !entries.iter().any(|e| e.2) {
            continue;
        }
        let best = entries.iter().fold(&entries[0], |b, e| if rank(&e.1) > rank(&b.1) { e } else { b });
        let current = tx.scope_member_role(MemberScope::Workspace, workspace_id, uid)?;
        if current.as_deref() == Some(best.1.as_str()) {
            // A seat somebody gave them by hand, which no group gave before either: it stays theirs when they leave the group.
            if !managed.iter().any(|g| g.user_id == *uid && g.workspace_id == *workspace_id) {
                p.next_grants.retain(|g| g.user_id != *uid || g.workspace_id != *workspace_id);
            }
            continue;
        }
        let c = Change {
            user_id: uid.clone(),
            email: find_user(tx, uid)?.email,
            group: best.0.clone(),
            workspace_id: workspace_id.clone(),
            from: current.clone(),
            to: Some(best.1.clone()),
        };
        if current.is_some() { p.changes.push(c) } else { p.gains.push(c) }
    }
    let mut lost: BTreeSet<(String, String)> = BTreeSet::new();
    for g in &dropped {
        if want.contains_key(&(g.workspace_id.clone(), g.user_id.clone())) || !lost.insert((g.workspace_id.clone(), g.user_id.clone())) {
            continue;
        }
        let current = tx.scope_member_role(MemberScope::Workspace, &g.workspace_id, &g.user_id)?;
        if current.is_some() {
            p.losses.push(Change {
                user_id: g.user_id.clone(),
                email: find_user(tx, &g.user_id)?.email,
                group: g.group.clone(),
                workspace_id: g.workspace_id.clone(),
                from: current,
                to: None,
            });
        }
    }
    // Someone with no group access left and no other workspace seat is offboarded, unless they run the org.
    let departed: BTreeSet<String> = p.losses.iter().map(|c| c.user_id.clone()).collect();
    for uid in departed {
        if p.next_grants.iter().any(|g| g.user_id == uid) {
            continue;
        }
        let Some(om) = tx.org_member(&org.id, &uid)?.filter(|m| m.status == MemberStatus::Active) else {
            continue;
        };
        if matches!(om.role, OrgRole::Owner | OrgRole::Admin) {
            p.protected_notes.push(json!({
                "userId": uid, "email": find_user(tx, &uid)?.email,
                "reason": format!("Kept in the organisation because they are an org {}. Their access from the group is removed, but a provider change never removes someone who can run the organisation.", if om.role == OrgRole::Owner { "owner" } else { "admin" }),
            }));
            p.protected.push(uid);
            continue;
        }
        let mut other_seat = false;
        for w in tx.workspaces_for_org(&org.id)? {
            let lost_here = p.losses.iter().any(|c| c.user_id == uid && c.workspace_id == w.id);
            if !lost_here && tx.scope_member_role(MemberScope::Workspace, &w.id, &uid)?.is_some() {
                other_seat = true;
            }
        }
        if !other_seat {
            p.removals.push(uid);
        }
    }
    // A provider fault must never leave the org without someone who can sign in locally and fix it.
    let survivors = tx
        .org_members(&org.id)?
        .iter()
        .filter(|(m, _)| m.status == MemberStatus::Active && matches!(m.role, OrgRole::Owner | OrgRole::Admin))
        .filter(|(m, _)| !p.removals.contains(&m.user_id))
        .count();
    if survivors == 0 {
        return Err(conflict("This reconcile would leave the organisation without an owner or admin, so nothing was changed."));
    }
    Ok(p)
}

fn plan_json(p: &Plan) -> Value {
    json!({
        "gain": p.gains.iter().map(change_json).collect::<Vec<_>>(),
        "change": p.changes.iter().map(change_json).collect::<Vec<_>>(),
        "lose": p.losses.iter().map(change_json).collect::<Vec<_>>(),
        "removeFromOrganization": p.removals,
        "removalEffects": removal_effects(!p.removals.is_empty() || !p.losses.is_empty()),
        "protected": p.protected,
        "protectedNotes": p.protected_notes,
        "pendingSignIn": p.pending_sign_in,
        "skippedGroups": p.skipped_groups,
    })
}

/// What a removal does, in plain words, so a preview shows it before anyone applies it.
fn removal_effects(any: bool) -> Value {
    if !any {
        return Value::Null;
    }
    json!({
        "revokes": "Workspace access the group gave. A person with no other access also loses organisation membership, sign-in tokens and devices (the same final step as offboarding and access reviews).",
        "keeps": "Everything the person wrote or created: tasks, comments, messages and audit history keep their author.",
    })
}

fn snapshot(tx: &mut Tx<'_>, user: &User, org_key: &str, body: &Value) -> MiniResult<(Org, Option<Groups>)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let groups = parse_groups(body)?;
    Ok((org, groups))
}

fn outage() -> Value {
    json!({
        "applied": false, "duplicate": false,
        "reason": "The identity provider sent no group data. Nothing was granted or removed, and the event can be retried.",
    })
}

/// Bind both the submitted snapshot and normalized membership effects to this administrator.
fn review_binding(org: &Org, user: &User, groups: &Groups, p: &Plan) -> String {
    hash_token(&json!(["idp-reviewed-snapshot-v1", org.id, user.id, groups, plan_json(p), p.next_grants]).to_string())
}

/// `POST …/idp/preview {groups}`: what a reconcile would do. Writes nothing.
pub fn preview(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let (org, groups) = snapshot(tx, user, org_key, &body)?;
    let Some(groups) = groups else {
        return Ok(outage());
    };
    let planned = plan(tx, &org, &groups)?;
    let mut v = plan_json(&planned);
    v["applied"] = json!(false);
    v["reviewBinding"] = json!(review_binding(&org, user, &groups, &planned));
    v["preparedApply"] = json!(true);
    Ok(v)
}

/// `POST …/idp/apply {eventId, groups}`: reconciles workspace access to the snapshot.
pub fn apply(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    apply_snapshot(tx, user, org_key, &body, ApplyMode::Provider)
}

/// Interactive apply has a distinct route; an older Portal cannot silently ignore a review binding.
pub fn apply_reviewed(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    apply_snapshot(tx, user, org_key, &body, ApplyMode::Reviewed)
}

fn exact_review_binding(body: &Value) -> MiniResult<&str> {
    body.get("reviewBinding").and_then(Value::as_str)
        .filter(|s| s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .ok_or_else(|| MiniError::invalid("Preview and review the exact group snapshot before applying it."))
}

fn changed_review() -> MiniError {
    conflict("The group snapshot's impact changed. Preview it again before applying.")
        .with_detail(json!({"reason":"idp_review_changed"}))
}

pub fn prepare_reviewed(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let (org, groups) = snapshot(tx, user, org_key, &body)?;
    let groups = groups.ok_or_else(|| MiniError::invalid("Group data is missing. Get a current snapshot before preparing."))?;
    let binding = exact_review_binding(&body)?;
    if binding != review_binding(&org, user, &groups, &plan(tx, &org, &groups)?) {
        return Err(changed_review());
    }
    let now = now_ms();
    let mut active: Vec<PreparedApply> = load(tx, "reviewed_preparations", &org.id)?;
    active.retain(|r| r.retained(now));
    let address = |r: &PreparedApply| json!({
        "eventId": r.event_id, "reviewBinding": r.review_binding, "expiresAt": r.expires_at,
    });
    if let Some(existing) = active.iter().find(|r| r.actor == user.id && r.active(now)) {
        if existing.review_binding != binding {
            return Err(conflict("An earlier reviewed group application is still prepared. Check it before preparing another."));
        }
        // The same review returns its original address and deadline, not a renewed hold.
        return Ok(address(existing));
    }
    if active.iter().filter(|r| r.active(now)).count() >= MAX_ACTIVE_PREPARATIONS {
        return Err(conflict("Too many reviewed group applications are prepared. Check after an earlier one expires."));
    }
    if active.len() >= MAX_RETAINED_PREPARATIONS {
        return Err(conflict("Too many recent preparations. Check after the retained history expires."));
    }
    let next = PreparedApply {
        actor: user.id.clone(),
        event_id: new_id("idp_review"),
        review_binding: binding.to_owned(),
        expires_at: now + PREPARE_WINDOW_MS,
        closed_at: None,
    };
    let result = address(&next);
    active.push(next);
    save(tx, "reviewed_preparations", &org.id, &active)?;
    Ok(result)
}

pub fn commit_reviewed(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    apply_snapshot(tx, user, org_key, &body, ApplyMode::Prepared)
}

fn recorded_apply(tx: &mut Tx<'_>, actor: &str, org: &str, event_id: &str) -> MiniResult<Option<ReviewedApplyReceipt>> {
    let events: Vec<String> = load(tx, "events", org)?;
    if !events.iter().any(|id| id == event_id) {
        return Ok(None);
    }
    Ok(load::<ReviewedApplyReceipt>(tx, "reviewed_receipts", org)?
        .into_iter().find(|r| r.actor == actor && r.event_id == event_id))
}
fn receipt_json(receipt: &ReviewedApplyReceipt) -> Value {
    json!({"eventId":receipt.event_id,"reviewBinding":receipt.review_binding,"recordedAt":receipt.recorded_at})
}

fn find_preparation(actor: &str, event_id: &str, now: i64, records: &[PreparedApply]) -> MiniResult<usize> {
    records.iter().position(|r| r.actor == actor && r.event_id == event_id && r.retained(now))
        .ok_or_else(|| MiniError::not_found("No matching reviewed group preparation is recorded."))
}

/// Report a historical apply without reading the snapshot, recalculating roles, or attempting the write again.
pub fn reviewed_apply_receipt(tx: &mut Tx<'_>, user: &User, org_key: &str, event_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    recorded_apply(tx, &user.id, &org.id, event_id)?.map(|r| receipt_json(&r))
        .ok_or_else(|| MiniError::not_found("No matching reviewed group application is recorded."))
}

pub fn prepared_status(tx: &mut Tx<'_>, user: &User, org_key: &str, event_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    if event_id.starts_with(PREPARED_PREFIX) {
        if let Some(receipt) = recorded_apply(tx, &user.id, &org.id, event_id)? {
            let mut view = receipt_json(&receipt);
            view["state"] = json!("applied");
            return Ok(view);
        }
    }
    let records: Vec<PreparedApply> = load(tx, "reviewed_preparations", &org.id)?;
    let now = now_ms();
    let i = find_preparation(&user.id, event_id, now, &records)?;
    Ok(records[i].status(now))
}

pub fn close_prepared(tx: &mut Tx<'_>, user: &User, org_key: &str, event_id: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let binding = exact_review_binding(&body)?;
    if event_id.starts_with(PREPARED_PREFIX) {
        if let Some(receipt) = recorded_apply(tx, &user.id, &org.id, event_id)? {
            if receipt.review_binding != binding {
                return Err(changed_review());
            }
            let mut view = receipt_json(&receipt);
            view["state"] = json!("applied");
            return Ok(view);
        }
    }
    let now = now_ms();
    let mut records: Vec<PreparedApply> = load(tx, "reviewed_preparations", &org.id)?;
    let i = find_preparation(&user.id, event_id, now, &records)?;
    let current = &mut records[i];
    if current.review_binding != binding {
        return Err(changed_review());
    }
    if current.active(now) {
        return Err(conflict("The reviewed group preparation can still be submitted. Check again after its deadline."));
    }
    if current.closed_at.is_some() {
        return Ok(current.status(now));
    }
    current.closed_at = Some(now);
    let view = current.status(now);
    save(tx, "reviewed_preparations", &org.id, &records)?;
    Ok(view)
}

fn apply_snapshot(tx: &mut Tx<'_>, user: &User, org_key: &str, body: &Value, mode: ApplyMode) -> MiniResult<Value> {
    let (org, groups) = snapshot(tx, user, org_key, body)?;
    let reviewed = mode != ApplyMode::Provider;
    let binding = reviewed.then(|| exact_review_binding(body)).transpose()?;
    let event_id = body.get("eventId").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    let event_id = event_id.ok_or_else(|| MiniError::invalid("eventId is required, so a replayed event can be recognised."))?;
    if reviewed && event_id.len() > REVIEWED_EVENT_ID_MAX_BYTES {
        return Err(MiniError::invalid("A reviewed group event ID is at most 128 bytes."));
    }
    if event_id.starts_with(PREPARED_PREFIX) != (mode == ApplyMode::Prepared) {
        return Err(MiniError::invalid("A prepared event ID can only be used on the prepared commit route."));
    }
    let prepared = if mode == ApplyMode::Prepared {
        let active: Vec<PreparedApply> = load(tx, "reviewed_preparations", &org.id)?;
        let now = now_ms();
        let r = &active[find_preparation(&user.id, event_id, now, &active)?];
        if r.closed_at.is_some() {
            return Err(conflict("The reviewed group preparation was closed.")
                .with_detail(json!({"reason":"idp_preparation_closed"})));
        }
        if !r.active(now) {
            return Err(conflict("The reviewed group preparation expired.")
                .with_detail(json!({"reason":"idp_preparation_expired"})));
        }
        if binding != Some(r.review_binding.as_str()) {
            return Err(changed_review());
        }
        Some(active)
    } else {
        None
    };
    let mut events: Vec<String> = load(tx, "events", &org.id)?;
    if events.iter().any(|e| e == event_id) {
        if reviewed {
            return Err(conflict("That group event ID is already in use. Check the current membership before applying again."));
        }
        return Ok(json!({"applied": false, "duplicate": true, "reason": "This event was already applied; nothing changed."}));
    }
    let Some(groups) = groups else {
        if reviewed {
            return Err(MiniError::invalid("Group data is missing. Get a current snapshot before applying."));
        }
        return Ok(outage());
    };
    let p = plan(tx, &org, &groups)?;
    if binding.is_some_and(|binding| binding != review_binding(&org, user, &groups, &p)) {
        return Err(changed_review());
    }
    for c in p.gains.iter().chain(&p.changes) {
        let role = c.to.as_deref().unwrap_or_default();
        tx.set_scope_member(MemberScope::Workspace, &c.workspace_id, &c.user_id, role)?;
        super::profiles::bring_hours(tx, &c.workspace_id, &c.user_id)?;
        audit(tx, Some(&org.id), Some(user), "idp.grant", "user", &c.user_id, json!({"eventId": event_id, "group": c.group, "workspaceId": c.workspace_id, "from": c.from, "to": c.to}))?;
    }
    for c in &p.losses {
        tx.remove_scope_member(MemberScope::Workspace, &c.workspace_id, &c.user_id)?;
        super::people::drop_stale_leads(tx, Some(user), &c.workspace_id, None)?;
        super::project_shares::person_left(tx, Some(user), &c.workspace_id, &c.user_id)?;
        super::messages::leave_unseen_channels(tx, &org.id, &c.workspace_id, &c.user_id)?;
        audit(tx, Some(&org.id), Some(user), "idp.revoke", "user", &c.user_id, json!({"eventId": event_id, "group": c.group, "workspaceId": c.workspace_id, "from": c.from}))?;
    }
    for uid in &p.removals {
        if let Some(mut m) = tx.org_member(&org.id, uid)? {
            m.transfer_to = None;
            m.offboard_at = None;
            super::orgs::finalize_removal(tx, Some(user), m)?;
            audit(tx, Some(&org.id), Some(user), "idp.remove", "user", uid, json!({"eventId": event_id}))?;
        }
    }
    let next: Vec<Grant> = p.next_grants.iter().cloned().collect();
    save(tx, "managed", &org.id, &next)?;
    // Receipts share the replay window. Applying again after expiry cannot inherit old evidence.
    events.push(event_id.to_string());
    let evicted = events.len() > EVENT_MEMORY;
    if evicted {
        events.drain(..events.len() - EVENT_MEMORY);
    }
    if binding.is_some() || evicted {
        let mut receipts: Vec<ReviewedApplyReceipt> = load(tx, "reviewed_receipts", &org.id)?;
        let previous_len = receipts.len();
        receipts.retain(|r| r.event_id != event_id && events.contains(&r.event_id));
        if let Some(binding) = binding {
            receipts.push(ReviewedApplyReceipt {
                actor: user.id.clone(),
                event_id: event_id.to_owned(),
                review_binding: binding.to_owned(),
                recorded_at: now_ms(),
            });
        }
        if binding.is_some() || receipts.len() != previous_len {
            save(tx, "reviewed_receipts", &org.id, &receipts)?;
        }
    }
    save(tx, "events", &org.id, &events)?;
    if let Some(mut active) = prepared {
        active.retain(|r| r.event_id != event_id);
        save(tx, "reviewed_preparations", &org.id, &active)?;
    }
    let mut v = plan_json(&p);
    v["applied"] = json!(true);
    v["duplicate"] = json!(false);
    Ok(v)
}

/// `PUT …/idp/groups/{group} {eventId, members}`: the provisioning route for one provider group. A SCIM or OIDC
/// bridge sends the group's current members; this reconciles only that group and leaves every other group alone.
pub fn reconcile_group(tx: &mut Tx<'_>, user: &User, org_key: &str, group: &str, body: Value) -> MiniResult<Value> {
    let members = match body.get("members") {
        Some(m) if !m.is_null() => m.clone(),
        _ => return apply(tx, user, org_key, json!({"eventId": body.get("eventId")})),
    };
    let mut b = json!({"groups": {}});
    b["groups"][group] = members;
    b["eventId"] = body.get("eventId").cloned().unwrap_or(Value::Null);
    if body.get("dryRun").and_then(|v| v.as_bool()).unwrap_or(false) {
        return preview(tx, user, org_key, b);
    }
    apply(tx, user, org_key, b)
}
