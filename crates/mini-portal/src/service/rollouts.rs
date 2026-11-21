//! Staged rollouts: an org offers a new version to a few pilot workspaces first, and to everyone only after every pilot
//! workspace has reported that it works. An approver can pause, stop or roll back at any point; workspaces outside the pilot
//! keep the version they had the whole time (docs/design/staged-rollout.md).
//!
//! The rollout gates the catalog (`packages::catalog_items`) and downloads (`packages::authorize_download`); it never
//! touches an installed copy. Hosts read the stage from the catalog entry (`rollout`) and roll back themselves, which keeps
//! the app's data (mini-host `updates::rollback`).

use super::*;
use mini_contract::ScopeKind;
use std::collections::{HashMap, HashSet};

fn find(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Rollout> {
    let r = tx.rollout_by_id(id)?.ok_or_else(|| MiniError::not_found("Rollout not found."))?;
    // a non-member learns nothing, not even that it exists
    if !perm::can(tx, user, Perm::ReadOrg, &Target::Org(r.org_id.clone()))? {
        return Err(MiniError::not_found("Rollout not found."));
    }
    Ok(r)
}

fn semver(v: &str, what: &str) -> MiniResult<semver::Version> {
    semver::Version::parse(v).map_err(|_| MiniError::invalid(format!("{what} must be a version such as 1.2.0.")))
}

pub fn rollout_json(tx: &mut dyn Tx, r: &Rollout) -> MiniResult<Value> {
    let mut pilots = Vec::new();
    for w in &r.pilot_workspaces {
        let name = tx.workspace_by_id(w)?.map(|w| w.name);
        let check = r.checks.iter().find(|c| &c.workspace_id == w);
        pilots.push(json!({"workspaceId": w, "name": name, "check": check}));
    }
    let (ready, waiting) = readiness(r);
    Ok(json!({
        "id": r.id, "orgId": r.org_id, "subject": r.subject, "fromVersion": r.from_version, "toVersion": r.to_version,
        "stage": r.stage, "pilots": pilots, "checks": r.checks, "history": r.history,
        "readyToPromote": ready && r.stage == RolloutStage::Pilot, "waitingOn": waiting,
        "createdBy": r.created_by, "createdAt": r.created_at, "updatedAt": r.updated_at,
    }))
}

/// Whether every pilot workspace's latest check passed, and the workspaces still missing a passing check.
fn readiness(r: &Rollout) -> (bool, Vec<String>) {
    let waiting: Vec<String> = r
        .pilot_workspaces
        .iter()
        .filter(|w| !r.checks.iter().any(|c| &c.workspace_id == *w && c.ok))
        .cloned()
        .collect();
    (waiting.is_empty(), waiting)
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
    pub note: Option<String>,
}

pub fn create(tx: &mut dyn Tx, user: &User, org_key: &str, input: CreateIn) -> MiniResult<Value> {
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
    // the org must be able to see the version: a listing in the org (approved, or pending so the rollout can be in
    // place before approval opens it up), or an approved public one
    let listed = tx.listings_for_package(&pkg)?.into_iter().any(|l| {
        l.version == input.to_version
            && matches!(l.status, ListingStatus::Approved | ListingStatus::Pending)
            && (l.status == ListingStatus::Approved || l.org_id.as_deref() == Some(org.id.as_str()))
            && (l.org_id.as_deref() == Some(org.id.as_str()) || l.scope_kind == ScopeKind::Public)
    });
    if !listed {
        return Err(MiniError::invalid("That version is not listed for this organization."));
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
            return Err(MiniError::invalid("Every pilot workspace must be in this organization."));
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
        "subject": r.subject, "fromVersion": r.from_version, "toVersion": r.to_version, "pilots": r.pilot_workspaces,
    }))?;
    Ok(json!({"rollout": rollout_json(tx, &r)?}))
}

pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for r in tx.rollouts_in_org(&org.id)? {
        out.push(rollout_json(tx, &r)?);
    }
    Ok(json!({"rollouts": out}))
}

pub fn get(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let r = find(tx, user, id)?;
    Ok(json!({"rollout": rollout_json(tx, &r)?}))
}

// ---------------------------------------------------------------- checks and stage changes

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckIn {
    pub workspace_id: String,
    pub ok: bool,
    #[serde(default)]
    pub note: Option<String>,
}

/// A pilot workspace reports how the new version went. Its latest report counts.
pub fn report_check(tx: &mut dyn Tx, user: &User, id: &str, input: CheckIn) -> MiniResult<Value> {
    let mut r = find(tx, user, id)?;
    if !r.pilot_workspaces.contains(&input.workspace_id) {
        return Err(MiniError::invalid("Only a pilot workspace reports on a rollout."));
    }
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(input.workspace_id.clone()))?;
    if !matches!(r.stage, RolloutStage::Pilot | RolloutStage::Paused) {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This rollout is {} and takes no more reports.", r.stage)));
    }
    let note = input.note.map(|n| n.trim().chars().take(2000).collect::<String>()).filter(|n| !n.is_empty());
    let now = now_ms();
    r.checks.retain(|c| c.workspace_id != input.workspace_id);
    r.checks.push(RolloutCheck { workspace_id: input.workspace_id.clone(), by: user.id.clone(), ok: input.ok, note, at: now });
    r.updated_at = now;
    tx.put_rollout(&r)?;
    audit(tx, Some(&r.org_id), Some(user), "rollout.check", "rollout", &r.id, json!({
        "workspaceId": input.workspace_id, "ok": input.ok,
    }))?;
    Ok(json!({"rollout": rollout_json(tx, &r)?}))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageIn {
    #[serde(default)]
    pub note: Option<String>,
}

/// The stage changes an approver may make: `promote`, `pause`, `resume`, `stop`, `rollback`.
pub fn change_stage(tx: &mut dyn Tx, user: &User, id: &str, action: &str, input: StageIn) -> MiniResult<Value> {
    let mut r = find(tx, user, id)?;
    perm::require(tx, user, Perm::Approve, &Target::Org(r.org_id.clone()))?;
    use RolloutStage::*;
    let conflict = |r: &Rollout| MiniError::new(ErrorCode::Conflict, format!("A rollout that is {} cannot {action}.", r.stage));
    let next = match (action, r.stage) {
        ("promote", Pilot) => {
            let (ready, waiting) = readiness(&r);
            if !ready {
                let failed: Vec<&String> =
                    r.checks.iter().filter(|c| !c.ok).map(|c| &c.workspace_id).collect();
                return Err(MiniError::new(ErrorCode::Conflict, "Every pilot workspace must report that the new version works first.")
                    .with_detail(json!({"waitingOn": waiting, "failed": failed})));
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
    Ok(json!({"rollout": rollout_json(tx, &r)?}))
}

// ---------------------------------------------------------------- gating

/// How the org's rollouts shape one catalog context: the `(package, version)` pairs it must not offer, and the
/// `rollout` note for each staged package.
#[derive(Debug, Default)]
pub struct Gate {
    pub held: HashSet<(String, String)>,
    pub notes: HashMap<String, Value>,
}

/// Whether a rollout offers its new version to a context in `ws` (none: an org-wide context, outside every pilot).
fn offered(r: &Rollout, ws: Option<&str>) -> bool {
    match r.stage {
        RolloutStage::Pilot => ws.is_some_and(|w| r.pilot_workspaces.iter().any(|p| p == w)),
        RolloutStage::Broad => true,
        RolloutStage::Paused | RolloutStage::Stopped | RolloutStage::RolledBack => false,
    }
}

fn note(r: &Rollout, ws: Option<&str>) -> Value {
    let pilot = ws.is_some_and(|w| r.pilot_workspaces.iter().any(|p| p == w));
    json!({
        "id": r.id, "stage": r.stage, "fromVersion": r.from_version, "toVersion": r.to_version, "pilot": pilot,
        // a host with `toVersion` installed goes back to `fromVersion`, keeping its data
        "rollBack": r.stage == RolloutStage::RolledBack,
    })
}

/// The gate for a catalog context. Only the newest rollout of each app counts; contexts outside an org are not gated.
pub fn gate(tx: &mut dyn Tx, org: Option<&str>, ws: Option<&str>) -> MiniResult<Gate> {
    let mut g = Gate::default();
    let Some(org) = org else { return Ok(g) };
    for r in tx.rollouts_in_org(org)? {
        if r.subject.kind != RolloutSubjectKind::App || g.notes.contains_key(&r.subject.id) {
            continue;
        }
        if !offered(&r, ws) {
            g.held.insert((r.subject.id.clone(), r.to_version.clone()));
        }
        g.notes.insert(r.subject.id.clone(), note(&r, ws));
    }
    Ok(g)
}

/// Whether the org's newest rollout of `package` holds `version` back from `user`: the user is in none of the workspaces
/// it is offered to. Approvers of the org always may download (they test before promoting).
pub fn held_from_user(tx: &mut dyn Tx, user: &User, org: &str, package: &str, version: &str) -> MiniResult<bool> {
    let Some(r) = tx
        .rollouts_in_org(org)?
        .into_iter()
        .find(|r| r.subject.kind == RolloutSubjectKind::App && r.subject.id == package)
    else {
        return Ok(false);
    };
    if r.to_version != version || offered(&r, None) {
        return Ok(false);
    }
    if perm::can(tx, user, Perm::Approve, &Target::Org(org.to_string()))? {
        return Ok(false);
    }
    for w in &r.pilot_workspaces {
        if offered(&r, Some(w)) && perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
            return Ok(false);
        }
    }
    Ok(true)
}
