//! Staged rollouts: an org offers a new version to a few pilot workspaces first, and to everyone only after every pilot
//! workspace has reported that it works. An approver can pause, stop or roll back at any point; workspaces outside the pilot
//! keep the version they had the whole time (docs/design/staged-rollout.md).
//!
//! The rollout gates the catalog (`packages::catalog_items`) and downloads (`packages::authorize_download`); it never
//! touches an installed copy. Hosts read the stage from the catalog entry (`rollout`) and roll back themselves, which keeps
//! the app's data (mini-host `updates::rollback`).

use super::*;
use crate::store::RolloutPromotionOutcome;
use mini_contract::ScopeKind;
use std::collections::{HashMap, HashSet};

/// What one caller may see of a rollout: all of it (whoever may approve for the org manages rollouts), or only the
/// pilot workspaces the caller can view.
enum View {
    Manage,
    Pilots(Vec<String>),
}

fn can_manage(tx: &mut Tx<'_>, user: &User, org_id: &str) -> MiniResult<bool> {
    perm::can(tx, user, Perm::Approve, &Target::Org(org_id.to_string()))
}

/// The caller's view of `r`, or `None` when it should learn nothing about it: not a manager, and in no pilot workspace.
fn view(tx: &mut Tx<'_>, user: &User, r: &Rollout) -> MiniResult<Option<View>> {
    if !perm::can(tx, user, Perm::ReadOrg, &Target::Org(r.org_id.clone()))? {
        return Ok(None);
    }
    if can_manage(tx, user, &r.org_id)? {
        return Ok(Some(View::Manage));
    }
    let mut seen = Vec::new();
    for w in &r.pilot_workspaces {
        if perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
            seen.push(w.clone());
        }
    }
    Ok((!seen.is_empty()).then_some(View::Pilots(seen)))
}

/// A rollout the caller may see; anyone else gets the same 404 as for a rollout that does not exist.
fn find(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<(Rollout, View)> {
    let nf = || MiniError::not_found("Rollout not found.");
    let r = tx.rollout_by_id(id)?.ok_or_else(nf)?;
    let v = view(tx, user, &r)?.ok_or_else(nf)?;
    Ok((r, v))
}

fn semver(v: &str, what: &str) -> MiniResult<semver::Version> {
    semver::Version::parse(v).map_err(|_| MiniError::invalid(format!("{what} must be a version such as 1.2.0.")))
}

/// The rollout as `view` may see it: pilot workspaces, their checks and `waitingOn` are cut down to the visible pilots.
fn rollout_json(tx: &mut Tx<'_>, user: &User, r: &Rollout, view: &View) -> MiniResult<Value> {
    let shown = |w: &String| match view {
        View::Manage => true,
        View::Pilots(seen) => seen.contains(w),
    };
    let mut pilots = Vec::new();
    for w in r.pilot_workspaces.iter().filter(|w| shown(w)) {
        let name = tx.workspace_by_id(w)?.map(|w| w.name);
        let check = r.checks.iter().find(|c| &c.workspace_id == w);
        let can_report = matches!(r.stage, RolloutStage::Pilot | RolloutStage::Paused)
            && perm::can(tx, user, Perm::WriteTasks, &Target::Workspace(w.clone()))?;
        pilots.push(json!({"workspaceId": w, "name": name, "check": check, "canReport": can_report}));
    }
    let checks: Vec<&RolloutCheck> = r.checks.iter().filter(|c| shown(&c.workspace_id)).collect();
    let (ready, waiting) = readiness(r);
    let waiting: Vec<String> = waiting.into_iter().filter(|w| shown(w)).collect();
    let mut report = json!({
        "id": r.id, "orgId": r.org_id, "subject": r.subject, "fromVersion": r.from_version, "toVersion": r.to_version,
        "stage": r.stage, "pilots": pilots, "checks": checks, "history": r.history,
        "readyToPromote": ready && r.stage == RolloutStage::Pilot, "waitingOn": waiting,
        "createdBy": r.created_by, "createdAt": r.created_at, "updatedAt": r.updated_at,
    });
    if let Some(requirement) = r.portal_requirement {
        report["portalRequirement"] = json!(requirement);
        report["portalWaitingOn"] = json!(portal_waiting(r).into_iter().filter(|w| shown(w)).collect::<Vec<_>>());
    }
    if matches!(view, View::Manage) {
        report["promotionReceiptSupported"] = json!(true);
        report["promotionAttemptClosureSupported"] = json!(true);
    }
    if ready && matches!(view, View::Manage) {
        if let Some(binding) = promotion_review(r) {
            report["promotionReview"] = json!(binding);
        }
    }
    Ok(report)
}

fn portal_ready(r: &Rollout, workspace: &str) -> bool {
    r.portal_requirement.is_none_or(|required| r.checks.iter().any(|c| {
        c.workspace_id == workspace && c.revision.is_some() && c.portal_observation.as_ref().is_some_and(|o|
            o.capability == required && o.status == RolloutPortalStatus::Supported)
    }))
}

fn portal_waiting(r: &Rollout) -> Vec<String> {
    r.pilot_workspaces.iter().filter(|w| !portal_ready(r, w)).cloned().collect()
}

/// Both the latest functional check and any explicitly required Portal observation must pass.
fn readiness(r: &Rollout) -> (bool, Vec<String>) {
    let waiting: Vec<String> = r.pilot_workspaces.iter()
        .filter(|w| !r.checks.iter().any(|c| &c.workspace_id == *w && c.ok) || !portal_ready(r, w))
        .cloned()
        .collect();
    (waiting.is_empty(), waiting)
}

/// Match the exact reports the approver saw, not just whether a newer set also passes.
fn promotion_review(r: &Rollout) -> Option<String> {
    if r.stage != RolloutStage::Pilot || r.portal_requirement.is_none() {
        return None;
    }
    let mut checks = r.checks.iter().map(|check| (&check.workspace_id, check.revision)).collect::<Vec<_>>();
    checks.sort();
    Some(hash_token(&json!([r.id, r.to_version, r.history.len(), checks]).to_string()))
}

// ---------------------------------------------------------------- create, list

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateIn {
    pub subject: RolloutSubject,
    pub to_version: String,
    #[serde(default)]
    pub from_version: Option<String>,
    pub pilot_workspaces: Vec<String>,
    #[serde(default)]
    pub portal_requirement: Option<RolloutPortalCapability>,
    #[serde(default)]
    pub note: Option<String>,
}

pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, input: CreateIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::Approve, &Target::Org(org.id.clone()))?;
    let to = semver(&input.to_version, "toVersion")?;
    match input.subject.kind {
        RolloutSubjectKind::App => {}
        RolloutSubjectKind::Kit => {
            return Err(MiniError::invalid("Workspace kits cannot be rolled out yet: this portal has no kits to stage."))
        }
    }
    let pkg = input.subject.id.trim().to_string();
    tx.package_by_id(&pkg)?.ok_or_else(|| MiniError::not_found("Package not found."))?;
    let v = tx.version(&pkg, &input.to_version)?.ok_or_else(|| MiniError::not_found("That version was never published."))?;
    if v.blocked_at.is_some() {
        return Err(MiniError::invalid("That version was blocked by the portal operator."));
    }
    let live = |l: &Listing| l.version == input.to_version && matches!(l.status, ListingStatus::Approved | ListingStatus::Pending);
    let listings = tx.listings_for_package(&pkg)?;
    // a public listing (approved or pending) puts the version in reach of anyone, signed in or not: no org can hold
    // it back, so it is not staged at all rather than staged in appearance only
    if listings.iter().any(|l| live(l) && l.scope_kind == ScopeKind::Public) {
        return Err(MiniError::new(
            ErrorCode::Conflict,
            "That version is listed publicly, so anyone can download it; it cannot be held back in a staged rollout.",
        ));
    }
    // the org must be able to see the version: a listing in the org, approved or pending (so the rollout can be in
    // place before approval opens it up)
    let listed = listings.iter().any(|l| live(l) && l.org_id.as_deref() == Some(org.id.as_str()));
    if !listed {
        return Err(MiniError::invalid("That version is not listed for this organisation."));
    }
    if let Some(from) = &input.from_version {
        if semver(from, "fromVersion")? >= to {
            return Err(MiniError::invalid("fromVersion must be older than toVersion."));
        }
        tx.version(&pkg, from)?.ok_or_else(|| MiniError::not_found("fromVersion was never published."))?;
    }
    let mut pilots: Vec<String> = Vec::new();
    for w in &input.pilot_workspaces {
        let ws = orgs::find_ws(tx, w)?;
        if ws.org_id != org.id {
            return Err(MiniError::invalid("Every pilot workspace must be in this organisation."));
        }
        if !pilots.contains(&ws.id) {
            pilots.push(ws.id);
        }
    }
    if pilots.is_empty() {
        return Err(MiniError::invalid("Choose at least one pilot workspace."));
    }
    let open = tx.rollouts_in_org(&org.id)?.into_iter().any(|r| {
        r.subject.kind == input.subject.kind
            && r.subject.id == pkg
            && matches!(r.stage, RolloutStage::Pilot | RolloutStage::Paused)
    });
    if open {
        return Err(MiniError::new(ErrorCode::Conflict, "This app already has a rollout in progress. Finish or stop it first."));
    }
    let now = now_ms();
    let r = Rollout {
        id: new_id("rol"),
        org_id: org.id.clone(),
        subject: RolloutSubject { kind: input.subject.kind, id: pkg },
        from_version: input.from_version,
        to_version: input.to_version,
        portal_requirement: input.portal_requirement,
        pilot_workspaces: pilots,
        stage: RolloutStage::Pilot,
        checks: Vec::new(),
        history: vec![RolloutEvent { stage: RolloutStage::Pilot, by: user.id.clone(), at: now, note: input.note }],
        created_by: user.id.clone(),
        created_at: now,
        updated_at: now,
    };
    tx.put_rollout(&r)?;
    audit(tx, Some(&org.id), Some(user), "rollout.create", "rollout", &r.id, json!({
        "subject": r.subject, "fromVersion": r.from_version, "toVersion": r.to_version, "pilots": r.pilot_workspaces, "portalRequirement":r.portal_requirement,
    }))?;
    Ok(json!({"rollout": rollout_json(tx, user, &r, &View::Manage)?}))
}

pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for r in tx.rollouts_in_org(&org.id)? {
        if let Some(v) = view(tx, user, &r)? {
            out.push(rollout_json(tx, user, &r, &v)?);
        }
    }
    Ok(json!({"rollouts": out}))
}

pub fn get(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let (r, v) = find(tx, user, id)?;
    Ok(json!({"rollout": rollout_json(tx, user, &r, &v)?}))
}

// ---------------------------------------------------------------- checks and stage changes

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckIn {
    pub workspace_id: String,
    pub ok: bool,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub portal_observation: Option<RolloutPortalObservation>,
    #[serde(default)]
    pub expected_check_revision: Option<u32>,
}

/// A pilot workspace reports how the new version went. Its latest report counts. Only someone who may write in that
/// workspace reports for it (the rule for writing tasks: no org guests, no read-only viewers), and the permission is
/// checked before anything about the pilot list is said.
pub fn report_check(tx: &mut Tx<'_>, user: &User, id: &str, input: CheckIn) -> MiniResult<Value> {
    let (mut r, v) = find(tx, user, id)?;
    perm::require(tx, user, Perm::WriteTasks, &Target::Workspace(input.workspace_id.clone()))?;
    if !r.pilot_workspaces.contains(&input.workspace_id) {
        return Err(MiniError::invalid("Only a pilot workspace reports on a rollout."));
    }
    if !matches!(r.stage, RolloutStage::Pilot | RolloutStage::Paused) {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This rollout is {} and takes no more reports.", r.stage)));
    }
    if let Some(observation) = &input.portal_observation {
        if Some(observation.capability) != r.portal_requirement {
            return Err(MiniError::invalid("Report the Portal capability this rollout requires."));
        }
        if observation.portal_version.len() > 48 {
            return Err(MiniError::invalid("The reported Portal version is too long."));
        }
        semver(&observation.portal_version, "The reported Portal version")?;
    }
    let revision = if r.portal_requirement.is_some() {
        // Capture this workspace's revision before the tester exercises the feature. A
        // delayed result must not replace a newer check, even if both share a timestamp.
        let expected = input.expected_check_revision
            .ok_or_else(|| MiniError::invalid("Read the pilot check before testing and provide expectedCheckRevision."))?;
        let current = r.checks.iter().find(|c| c.workspace_id == input.workspace_id)
            .and_then(|c| c.revision).unwrap_or(0);
        if expected != current {
            return Err(MiniError::new(ErrorCode::Conflict, "The pilot check changed. Refresh and recheck the Portal workflow.")
                .with_detail(json!({"currentCheckRevision":current})));
        }
        Some(current.checked_add(1)
            .ok_or_else(|| MiniError::new(ErrorCode::Conflict, "The pilot check has reached its revision limit."))?)
    } else {
        None
    };
    let note = input.note.map(|n| n.trim().chars().take(2000).collect::<String>()).filter(|n| !n.is_empty());
    let now = now_ms();
    r.checks.retain(|c| c.workspace_id != input.workspace_id);
    r.checks.push(RolloutCheck { workspace_id: input.workspace_id.clone(), by: user.id.clone(), ok: input.ok, note, at: now, revision, portal_observation: input.portal_observation.clone() });
    r.updated_at = now;
    tx.put_rollout(&r)?;
    audit(tx, Some(&r.org_id), Some(user), "rollout.check", "rollout", &r.id, json!({
        "workspaceId": input.workspace_id, "ok": input.ok, "checkRevision":revision, "portalObservation": input.portal_observation,
    }))?;
    Ok(json!({"rollout": rollout_json(tx, user, &r, &v)?}))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageIn {
    #[serde(default)]
    pub expected_review: Option<String>,
    #[serde(default)]
    pub attempt_id: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PromotionReceiptQuery {
    pub expected_review: String,
}

fn promotion_receipt_view(r: &Rollout, review: &str, version: &str, at: i64) -> Value {
    json!({"rolloutId":r.id,"orgId":r.org_id,"subject":r.subject,"expectedReview":review,
        "toVersion":version,"promotedAt":at})
}

pub fn read_promotion_receipt(
    tx: &mut Tx<'_>, user: &User, id: &str, query: PromotionReceiptQuery,
) -> MiniResult<Value> {
    let missing = || MiniError::not_found("This exact promotion receipt is unavailable.");
    let (r, view) = find(tx, user, id).map_err(|error| {
        if error.code == ErrorCode::NotFound { missing() } else { error }
    })?;
    let expected = query.expected_review;
    if !matches!(view, View::Manage) || expected.len() != 64
        || !expected.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    {
        return Err(missing());
    }
    let (actor, review, version, at) = tx.rollout_promotion_receipt(&r.id)?.ok_or_else(missing)?;
    if actor != user.id || review != expected {
        return Err(missing());
    }
    Ok(json!({"promotionReceipt":promotion_receipt_view(&r, &review, &version, at)}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PromotionAttemptReview {
    pub attempt_id: String,
    pub expected_review: String,
    pub to_version: String,
}

fn review_digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

fn attempt_id(s: &str) -> bool {
    let bytes = s.as_bytes();
    bytes.len() == 36 && bytes[14] == b'4' && matches!(bytes[19], b'8' | b'9' | b'a' | b'b')
        && s.bytes().enumerate().all(|(i,b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' }
            else { b.is_ascii_digit() || matches!(b, b'a'..=b'f') })
}

pub fn promotion_attempt_outcome(
    tx: &mut Tx<'_>, user: &User, id: &str, input: PromotionAttemptReview, close: bool,
) -> MiniResult<Value> {
    let missing = || MiniError::not_found("This exact promotion attempt is unavailable.");
    let (r, view) = find(tx, user, id)?;
    if !matches!(view, View::Manage) || r.portal_requirement.is_none()
        || !attempt_id(&input.attempt_id) || !review_digest(&input.expected_review) || r.to_version != input.to_version
    {
        return Err(missing());
    }
    let mut outcome = tx.rollout_promotion_outcome(&r.id, &user.id, &input.attempt_id)?;
    if let Some(row) = outcome.as_ref() {
        if row.review != input.expected_review || row.version != input.to_version { return Err(missing()); }
    } else if close {
        if tx.count_closed_rollout_promotion_attempts(&r.id, &user.id)? >= 16 {
            return Err(MiniError::new(ErrorCode::RateLimited, "This rollout reached your attempt closure limit."));
        }
        let row = RolloutPromotionOutcome {
            review: input.expected_review.clone(), version: input.to_version.clone(), recorded: false, decided_at: now_ms(),
        };
        tx.insert_rollout_promotion_outcome(&r.id, &user.id, &input.attempt_id, &row)?;
        outcome = Some(row);
    }
    let state = match outcome.as_ref().map(|row| row.recorded) {
        None => "unknown", Some(true) => "recorded", Some(false) => "closed",
    };
    Ok(json!({"attempt":{
        "rolloutId":r.id, "orgId":r.org_id, "attemptId":input.attempt_id, "expectedReview":input.expected_review,
        "toVersion":input.to_version, "state":state, "decidedAt":outcome.as_ref().map(|row| row.decided_at),
    }}))
}

/// The stage changes an approver may make: `promote`, `pause`, `resume`, `stop`, `rollback`.
pub fn change_stage(tx: &mut Tx<'_>, user: &User, id: &str, action: &str, input: StageIn) -> MiniResult<Value> {
    let (mut r, _) = find(tx, user, id)?;
    perm::require(tx, user, Perm::Approve, &Target::Org(r.org_id.clone()))?;
    if let Some(attempt) = input.attempt_id.as_deref() {
        if action != "promote" || !attempt_id(attempt) || !input.expected_review.as_deref().is_some_and(review_digest) {
            return Err(MiniError::invalid("A promotion attempt needs an ID and an exact review."));
        }
        if tx.rollout_promotion_outcome(&r.id, &user.id, attempt)?.is_some() {
            return Err(MiniError::new(ErrorCode::Conflict, "This promotion attempt already has an outcome. Check it without resending."));
        }
    }
    use RolloutStage::*;
    let conflict = |r: &Rollout| MiniError::new(ErrorCode::Conflict, format!("A rollout that is {} cannot {action}.", r.stage));
    let next = match (action, r.stage) {
        ("promote", Pilot) => {
            let (ready, waiting) = readiness(&r);
            if !ready {
                let failed: Vec<&String> =
                    r.checks.iter().filter(|c| !c.ok).map(|c| &c.workspace_id).collect();
                let portal = portal_waiting(&r);
                let message = if portal.is_empty() { "Every pilot workspace must report that the new version works first." }
                    else { "Every pilot workspace must report that the required Portal feature works before promotion." };
                let mut detail = json!({"waitingOn": waiting, "failed": failed});
                if let Some(required) = r.portal_requirement {
                    detail["portalRequirement"] = json!(required);
                    detail["portalWaitingOn"] = json!(portal);
                }
                return Err(MiniError::new(ErrorCode::Conflict, message).with_detail(detail));
            }
            if input.expected_review.as_ref().is_some_and(|expected| promotion_review(&r).as_ref() != Some(expected)) {
                return Err(MiniError::new(ErrorCode::Conflict, "The pilot checks changed. Review the latest reports before promoting."));
            }
            Broad
        }
        ("pause", Pilot) => Paused,
        ("resume", Paused) => Pilot,
        ("stop", Pilot | Paused | Broad) => Stopped,
        ("rollback", Pilot | Paused | Broad | Stopped) => {
            if r.from_version.is_none() {
                return Err(MiniError::invalid("There is no earlier version to go back to. Stop the rollout instead."));
            }
            RolledBack
        }
        ("promote" | "pause" | "resume" | "stop" | "rollback", _) => return Err(conflict(&r)),
        _ => return Err(MiniError::not_found("Unknown rollout action.")),
    };
    let now = now_ms();
    let note = input.note.map(|n| n.trim().chars().take(2000).collect::<String>()).filter(|n| !n.is_empty());
    r.stage = next;
    r.history.push(RolloutEvent { stage: next, by: user.id.clone(), at: now, note });
    r.updated_at = now;
    tx.put_rollout(&r)?;
    audit(tx, Some(&r.org_id), Some(user), &format!("rollout.{action}"), "rollout", &r.id, json!({"stage": next}))?;
    let mut reply = json!({"rollout": rollout_json(tx, user, &r, &View::Manage)?});
    if let Some(review) = input.expected_review.as_deref().filter(|_| action == "promote") {
        tx.insert_rollout_promotion_receipt(&r.id, &user.id, review, &r.to_version, now)?;
        if let Some(attempt) = input.attempt_id.as_deref() {
            tx.insert_rollout_promotion_outcome(&r.id, &user.id, attempt, &RolloutPromotionOutcome {
                review: review.into(), version: r.to_version.clone(), recorded: true, decided_at: now,
            })?;
        }
        reply["promotionReceipt"] = promotion_receipt_view(&r, review, &r.to_version, now);
    }
    Ok(reply)
}

// ---------------------------------------------------------------- gating

/// How the org's rollouts shape one catalog context: the `(package, version)` pairs it must not offer, and the
/// `rollout` note for each staged package where the caller should see one.
#[derive(Debug, Default)]
pub struct Gate {
    pub held: HashSet<(String, String)>,
    pub notes: HashMap<String, Value>,
}

/// Whether a rollout offers its new version to a context in `ws` (none: an org-wide context, outside every pilot).
fn offered(r: &Rollout, ws: Option<&str>) -> bool {
    match r.stage {
        RolloutStage::Pilot => is_pilot(r, ws),
        RolloutStage::Broad => true,
        RolloutStage::Paused | RolloutStage::Stopped | RolloutStage::RolledBack => false,
    }
}

fn is_pilot(r: &Rollout, ws: Option<&str>) -> bool {
    ws.is_some_and(|w| r.pilot_workspaces.iter().any(|p| p == w))
}

fn note(r: &Rollout, ws: Option<&str>) -> Value {
    json!({
        "id": r.id, "stage": r.stage, "fromVersion": r.from_version, "toVersion": r.to_version, "pilot": is_pilot(r, ws),
        // a host with `toVersion` installed goes back to `fromVersion`, keeping its data
        "rollBack": r.stage == RolloutStage::RolledBack,
    })
}

/// The rollout that decides whether `(package, version)` is offered: the newest of `rollouts` (newest first) that
/// staged that version. A version stays held after its rollout is stopped or rolled back, even once a newer rollout
/// of the app exists, until a later rollout of that same version reaches everyone (`broad`).
fn deciding<'a>(rollouts: &'a [Rollout], package: &str, version: &str) -> Option<&'a Rollout> {
    rollouts
        .iter()
        .find(|r| r.subject.kind == RolloutSubjectKind::App && r.subject.id == package && r.to_version == version)
}

/// The gate for one caller's catalog context; contexts outside an org are not gated. Each staged version is held
/// unless its deciding rollout offers it here. The `rollout` note (newest rollout of each app) is shown only in a pilot
/// workspace of that rollout and to those who manage the org's rollouts; everyone else sees the catalog entry exactly
/// as it would be without a rollout.
pub fn gate(tx: &mut Tx<'_>, user: &User, org: Option<&str>, ws: Option<&str>) -> MiniResult<Gate> {
    let mut g = Gate::default();
    let Some(org) = org else { return Ok(g) };
    let rollouts: Vec<Rollout> =
        tx.rollouts_in_org(org)?.into_iter().filter(|r| r.subject.kind == RolloutSubjectKind::App).collect();
    if rollouts.is_empty() {
        return Ok(g);
    }
    let manage = can_manage(tx, user, org)?;
    let (mut decided, mut noted) = (HashSet::new(), HashSet::new());
    // newest first, so the first rollout seen for a version is its deciding one (`deciding`)
    for r in &rollouts {
        let key = (r.subject.id.clone(), r.to_version.clone());
        if decided.insert(key.clone()) && !offered(r, ws) {
            g.held.insert(key);
        }
        if noted.insert(r.subject.id.clone()) && (manage || is_pilot(r, ws)) {
            g.notes.insert(r.subject.id.clone(), note(r, ws));
        }
    }
    Ok(g)
}

/// Whether the org's rollouts hold `version` of `package` back from `user`: its deciding rollout does not offer it to
/// any workspace the user can see. Those who manage the org's rollouts always may download (they test before
/// promoting).
pub fn held_from_user(tx: &mut Tx<'_>, user: &User, org: &str, package: &str, version: &str) -> MiniResult<bool> {
    let rollouts = tx.rollouts_in_org(org)?;
    let Some(r) = deciding(&rollouts, package, version) else { return Ok(false) };
    if offered(r, None) || can_manage(tx, user, org)? {
        return Ok(false);
    }
    for w in &r.pilot_workspaces {
        if offered(r, Some(w)) && perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Whether any org holds `version` of `package` back from some of its members. Such a version may not be listed
/// publicly: a public listing is downloadable by anyone, so no org could keep holding it back.
pub fn held_by_any_org(tx: &mut Tx<'_>, package: &str, version: &str) -> MiniResult<bool> {
    let rollouts = tx.rollouts_of_subject(package)?;
    let mut orgs: Vec<&str> = rollouts.iter().map(|r| r.org_id.as_str()).collect();
    orgs.sort_unstable();
    orgs.dedup();
    Ok(orgs.into_iter().any(|org| {
        let mine: Vec<Rollout> = rollouts.iter().filter(|r| r.org_id == org).cloned().collect();
        deciding(&mine, package, version).is_some_and(|r| r.stage != RolloutStage::Broad)
    }))
}
