//! Publishing, catalog visibility, downloads and listing approvals.

use super::*;
use crate::scan::ScanResult;
use mini_contract::ScopeKind;
use std::collections::{BTreeMap, BTreeSet, HashMap};

fn semver_of(v: &str) -> semver::Version {
    semver::Version::parse(v).unwrap_or_else(|_| semver::Version::new(0, 0, 0))
}

/// The org a listing scope belongs to; validates the scope exists.
pub fn scope_org(tx: &mut Tx<'_>, kind: ScopeKind, id: Option<&str>) -> MiniResult<Option<String>> {
    Ok(match (kind, id) {
        (ScopeKind::Org, Some(o)) => Some(find_org(tx, o)?.id),
        (ScopeKind::Workspace, Some(w)) => Some(orgs::find_ws(tx, w)?.org_id),
        (ScopeKind::Project, Some(p)) => Some(orgs::find_project(tx, p)?.org_id),
        (ScopeKind::Org | ScopeKind::Workspace | ScopeKind::Project, None) => {
            return Err(MiniError::invalid("scopeId is required for this scope."))
        }
        _ => None,
    })
}

fn scope_target(l: &Listing) -> Target {
    Target::Scope(l.scope_kind, l.scope_id.clone())
}

/// Whether `user` can see an approved listing (members of the scope, or the owner of a user listing).
pub fn listing_visible(tx: &mut Tx<'_>, user: &User, l: &Listing) -> MiniResult<bool> {
    if l.status != ListingStatus::Approved || !app_sharing::shown_to(tx, user, l)? {
        return Ok(false);
    }
    Ok(match l.scope_kind {
        ScopeKind::Public => true,
        ScopeKind::User => l.scope_id.as_deref() == Some(user.id.as_str()),
        ScopeKind::Org => perm::can(tx, user, Perm::ReadOrg, &scope_target(l))?,
        ScopeKind::Workspace => perm::can(tx, user, Perm::ViewWorkspace, &scope_target(l))?,
        ScopeKind::Project => perm::can(tx, user, Perm::ViewProject, &scope_target(l))?,
    })
}

#[derive(Debug, Clone)]
pub struct PublishIn {
    pub scope_kind: ScopeKind,
    pub scope_id: Option<String>,
    pub availability: Availability,
    /// The people it is for, by user id (`app_sharing`). `None`: everyone who can see the scope.
    pub people: Option<Vec<String>>,
    /// The vibe check whoever shares it ran, with their word that they read it (`vibe`).
    pub vibe: Option<vibe::VibeIn>,
}

/// Package ids are claimed by their first publisher. May `user` add a version to (or list) the
/// existing package `p`? A personal package: only its publisher. A package first published into an
/// org (`publisher_org_id`) belongs to that org: its publisher and any other active member of the
/// org may publish new versions into a scope of that org (`target_org`), provided they also pass
/// the usual publish permission for that scope. Nobody else, and nobody who left the org.
fn may_publish_version(tx: &mut Tx<'_>, user: &User, p: &Package, target_org: Option<&str>) -> MiniResult<bool> {
    let Some(org) = p.publisher_org_id.as_deref() else {
        return Ok(p.publisher_user_id == user.id);
    };
    let active = tx.org_member(org, &user.id)?.map(|m| m.status == MemberStatus::Active).unwrap_or(false);
    Ok(active && (p.publisher_user_id == user.id || target_org == Some(org)))
}

/// Whether the app is this person's own: they publish it and, when it belongs to an org, are still there.
pub(super) fn is_publisher(tx: &mut Tx<'_>, user: &User, p: &Package) -> MiniResult<bool> {
    if p.publisher_user_id != user.id {
        return Ok(false);
    }
    match p.publisher_org_id.as_deref() {
        Some(org) if !user.is_operator => Ok(tx.org_member(org, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active)),
        _ => Ok(true),
    }
}

/// Checks done before the blob is written: permission, ownership, new version.
pub fn check_publish(tx: &mut Tx<'_>, user: &User, scan: &ScanResult, input: &PublishIn) -> MiniResult<()> {
    let m = scan.manifest.as_ref().ok_or_else(|| MiniError::invalid("Package has no valid manifest."))?;
    let scope_id = normalized_scope_id(user, input)?;
    let target_org = scope_org(tx, input.scope_kind, scope_id.as_deref())?;
    // `dev.mini.*` (app id or publisher id) is Mini's namespace: only the portal's operator, who owns the instance, publishes it
    // (the seed does). Clients refuse such packages from a portal anyway (mini-host `apps::check_namespace`); refusing the upload
    // here keeps them out of the catalogue and tells the author why.
    if mini_contract::namespace::manifest_claims(m) && !user.is_operator {
        return Err(MiniError::forbidden(format!(
            "{} uses a name reserved for apps that come with Mini ({}). Only the portal operator can publish those; pick your own id, like com.yourcompany.app.",
            m.name, m.id
        )));
    }
    perm::require(tx, user, Perm::Publish, &Target::Scope(input.scope_kind, scope_id.clone()))?;
    app_sharing::clean_people(tx, user, input.scope_kind, scope_id.as_deref(), input.people.clone())?;
    if input.availability == Availability::Required {
        if !matches!(input.scope_kind, ScopeKind::Org | ScopeKind::Workspace) || input.people.is_some() {
            return Err(MiniError::invalid("Only org and workspace listings for everyone can be required."));
        }
        if m.audience.as_deref() == Some("person") {
            return Err(MiniError::invalid("A person-only app cannot be required in an organisation or workspace."));
        }
        perm::require(tx, user, Perm::RequireListing, &Target::Scope(input.scope_kind, scope_id))?;
    }
    app_keeping::refuse_if_retired(tx, target_org.as_deref(), &m.id)?;
    if let Some(p) = tx.package_by_id(&m.id)? {
        if !may_publish_version(tx, user, &p, target_org.as_deref())? {
            return Err(conflict(format!("{} is owned by another publisher.", m.id)));
        }
    }
    if tx.version(&m.id, &m.version)?.is_some() {
        return Err(conflict(format!("{} {} already exists. Bump the version and try again.", m.id, m.version)));
    }
    Ok(())
}

fn normalized_scope_id(user: &User, input: &PublishIn) -> MiniResult<Option<String>> {
    Ok(match input.scope_kind {
        ScopeKind::User => {
            if let Some(id) = &input.scope_id {
                if id != &user.id {
                    return Err(MiniError::forbidden("You can only publish privately to your own account."));
                }
            }
            Some(user.id.clone())
        }
        ScopeKind::Public => None,
        _ => input.scope_id.clone(),
    })
}

/// Records a scanned upload (the blob is already stored under its sha256) and its first listing.
pub fn publish(tx: &mut Tx<'_>, user: &User, scan: &ScanResult, input: PublishIn) -> MiniResult<Value> {
    check_publish(tx, user, scan, &input)?;
    let m = scan.manifest.clone().ok_or_else(|| MiniError::invalid("Package has no valid manifest."))?;
    let now = now_ms();
    let mut manifest_json = serde_json::to_value(&m).map_err(|e| MiniError::internal(e.to_string()))?;
    if let (Some(os), Some(o)) = (&scan.org_settings, manifest_json.as_object_mut()) {
        o.insert("orgSettings".into(), os.clone());
    }
    // A package first published into an org scope is owned by that org (see `may_publish_version`).
    let owner_org = scope_org(tx, input.scope_kind, normalized_scope_id(user, &input)?.as_deref())?;
    match tx.package_by_id(&m.id)? {
        None => tx.insert_package(&Package {
            id: m.id.clone(),
            name: m.name.clone(),
            description: m.description.clone(),
            category: m.category.clone(),
            icon_svg: scan.icon_svg.clone(),
            publisher_user_id: user.id.clone(),
            publisher_org_id: owner_org,
            created_at: now,
            updated_at: now,
        })?,
        Some(mut p) => {
            let newest = tx.versions(&m.id)?.iter().map(|v| semver_of(&v.version)).max();
            if newest.map(|n| semver_of(&m.version) > n).unwrap_or(true) {
                p.name = m.name.clone();
                p.description = m.description.clone();
                p.category = m.category.clone();
                p.icon_svg = scan.icon_svg.clone();
                p.updated_at = now;
                tx.update_package(&p)?;
            }
        }
    }
    tx.insert_version(&PackageVersion {
        package_id: m.id.clone(),
        version: m.version.clone(),
        manifest: manifest_json,
        sha256: scan.sha256.clone(),
        size: scan.size as i64,
        blob_key: scan.sha256.clone(),
        scan: scan.to_json(),
        created_by: user.id.clone(),
        created_at: now,
        blocked_at: None,
        blocked_by: None,
    })?;
    audit(
        tx,
        None,
        Some(user),
        "package.upload",
        "package",
        &m.id,
        json!({"version": m.version, "sha256": scan.sha256, "size": scan.size}),
    )?;
    let listing = request_listing_inner(tx, user, &m.id, &m.version, input)?;
    let pkg = tx.package_by_id(&m.id)?;
    let ver = tx.version(&m.id, &m.version)?;
    Ok(json!({"package": pkg, "version": ver, "listing": listing_json(tx, &listing)?}))
}

/// Asks for an existing version to be listed in another scope (publisher only).
pub fn request_listing(tx: &mut Tx<'_>, user: &User, package_id: &str, version: &str, input: PublishIn) -> MiniResult<Value> {
    let p = tx.package_by_id(package_id)?.ok_or_else(|| MiniError::not_found("Package not found."))?;
    if !may_publish_version(tx, user, &p, None)? {
        return Err(MiniError::forbidden("Only the publisher can list this package."));
    }
    let package_version = tx.version(package_id, version)?.ok_or_else(|| MiniError::not_found("Version not found."))?;
    let scope_id = normalized_scope_id(user, &input)?;
    perm::require(tx, user, Perm::Publish, &Target::Scope(input.scope_kind, scope_id.clone()))?;
    let org_id = scope_org(tx, input.scope_kind, scope_id.as_deref())?;
    app_keeping::refuse_if_retired(tx, org_id.as_deref(), package_id)?;
    let people = app_sharing::clean_people(tx, user, input.scope_kind, scope_id.as_deref(), input.people.clone())?;
    if input.availability == Availability::Required {
        if !matches!(input.scope_kind, ScopeKind::Org | ScopeKind::Workspace) || people.is_some() {
            return Err(MiniError::invalid("Only org and workspace listings for everyone can be required."));
        }
        if package_version.manifest["audience"].as_str() == Some("person") {
            return Err(MiniError::invalid("A person-only app cannot be required in an organisation or workspace."));
        }
        perm::require(tx, user, Perm::RequireListing, &Target::Scope(input.scope_kind, scope_id.clone()))?;
    }
    let dup = tx.listings_for_package(package_id)?.into_iter().any(|l| {
        l.version == version
            && l.scope_kind == input.scope_kind
            && l.scope_id == scope_id
            // the same version for other people is a change of who it is for, not a repeat
            && (l.status == ListingStatus::Blocked || l.people == people)
            && matches!(l.status, ListingStatus::Pending | ListingStatus::Approved | ListingStatus::Blocked)
    });
    if dup {
        return Err(conflict("This version is already listed or waiting for approval in that scope."));
    }
    let l = request_listing_inner(tx, user, package_id, version, input)?;
    Ok(json!({"listing": listing_json(tx, &l)?}))
}

fn request_listing_inner(tx: &mut Tx<'_>, user: &User, package_id: &str, version: &str, input: PublishIn) -> MiniResult<Listing> {
    let scope_id = normalized_scope_id(user, &input)?;
    let org_id = scope_org(tx, input.scope_kind, scope_id.as_deref())?;
    let target = Target::Scope(input.scope_kind, scope_id.clone());
    if tx.version(package_id, version)?.map(|v| v.blocked_at.is_some()).unwrap_or(false) {
        return Err(MiniError::forbidden("This version was blocked by the portal operator."));
    }
    // A block belongs to the scope it was made in: it only stops listing it there again.
    let blocked_here = tx.listings_for_package(package_id)?.iter().any(|l| {
        l.version == version
            && l.scope_kind == input.scope_kind
            && l.scope_id == scope_id
            && l.status == ListingStatus::Blocked
    });
    if blocked_here {
        return Err(MiniError::forbidden("This version was blocked by an approver for that scope."));
    }
    if input.scope_kind == ScopeKind::Public && super::rollouts::held_by_any_org(tx, package_id, version)? {
        return Err(conflict(
            "An organisation is holding this version back in a staged rollout. List it publicly once that rollout has reached everyone."
                .to_string(),
        ));
    }
    // An org whose publishing policy says `reviewOwnPublish` has every project publish reviewed by someone else,
    // maintainers' own included (P46-WS1); `decide` then refuses the requester.
    let review_own = input.scope_kind == ScopeKind::Project
        && match org_id.as_deref() {
            Some(o) => perm::org_policy(tx, o)?.review_own_publish,
            None => false,
        };
    let people = app_sharing::clean_people(tx, user, input.scope_kind, scope_id.as_deref(), input.people)?;
    let approver = perm::can(tx, user, Perm::Approve, &target)?;
    // A member's own app for their own workspace needs nobody's yes while the org allows it (`memberShare`). A required app always does.
    let alone = !approver
        && input.availability != Availability::Required
        && match scope_id.as_deref() {
            Some(id) => perm::may_share_alone(tx, user, input.scope_kind, id)? && app_sharing::own_and_not_refused(tx, user, package_id, input.scope_kind, id)?,
            None => false,
        };
    // The place may ask for a vibe check. A version that is in use here already had what was asked, so changing who it is for asks nothing again.
    let rule = vibe::rule_for(tx, org_id.as_deref(), input.scope_kind, scope_id.as_deref())?;
    let here_already = tx.listings_for_package(package_id)?.iter().any(|l| {
        l.version == version && l.scope_kind == input.scope_kind && l.scope_id == scope_id && l.status == ListingStatus::Approved
    });
    if !here_already {
        vibe::passed_or_refused(tx, &rule, org_id.as_deref(), input.scope_kind, scope_id.as_deref(), approver, input.vibe.as_ref())?;
    }
    let looked_at = here_already || vibe::lets_through(&rule, approver, input.vibe.as_ref());
    let auto = !review_own && (approver || alone) && looked_at;
    let now = now_ms();
    let l = Listing {
        id: new_id("lst"),
        package_id: package_id.into(),
        version: version.into(),
        scope_kind: input.scope_kind,
        scope_id,
        org_id: org_id.clone(),
        availability: input.availability,
        status: if auto { ListingStatus::Approved } else { ListingStatus::Pending },
        requested_by: user.id.clone(),
        requested_at: now,
        decided_by: auto.then(|| user.id.clone()),
        decided_at: auto.then_some(now),
        note: auto.then(|| if alone { "Shared by a member: this organisation lets members share in their own workspace" } else { "Auto-approved: publisher can approve this scope" }.to_string()),
        people,
    };
    tx.insert_listing(&l)?;
    vibe::keep_shared(tx, &l, user, approver, input.vibe.as_ref())?;
    let mut asked = if auto { app_sharing::tell_shared(tx, &l).map(|()| Vec::new())? } else { app_sharing::tell_approvers(tx, &l)? };
    if let (false, Some(owner)) = (auto, vibe::bot_owner(&rule)) {
        asked = vec![owner];
    }
    app_sharing::replace_older(tx, &l)?;
    audit(
        tx,
        org_id.as_deref(),
        Some(user),
        if auto { "listing.approve" } else { "listing.request" },
        "listing",
        &l.id,
        json!({"packageId": package_id, "version": version, "scope": {"kind": l.scope_kind, "id": l.scope_id},
               "availability": l.availability, "auto": auto, "memberShare": alone, "scopeKind": l.scope_kind, "scopeId": l.scope_id, "people": l.people, "requestedBy": l.requested_by, "asked": asked,
               "vibe": input.vibe.as_ref().is_some_and(|v| v.confirmed)}),
    )?;
    Ok(l)
}

pub fn listing_json(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<Value> {
    let pkg = tx.package_by_id(&l.package_id)?;
    let ver = tx.version(&l.package_id, &l.version)?;
    let scope_name = match (l.scope_kind, l.scope_id.as_deref()) {
        (ScopeKind::Org, Some(id)) => tx.org_by_id(id)?.map(|o| o.name),
        (ScopeKind::Workspace, Some(id)) => tx.workspace_by_id(id)?.map(|w| w.name),
        (ScopeKind::Project, Some(id)) => tx.project_by_id(id)?.map(|p| p.name),
        (ScopeKind::User, _) => Some("Only me".into()),
        (ScopeKind::Public, _) => Some("Public".into()),
        _ => None,
    };
    let people = match &l.people {
        Some(p) => json!(p.iter().map(|id| user_brief(tx, id)).collect::<MiniResult<Vec<_>>>()?),
        None => Value::Null,
    };
    Ok(json!({
        "id": l.id, "packageId": l.package_id, "version": l.version,
        "name": pkg.as_ref().map(|p| p.name.clone()), "description": pkg.as_ref().map(|p| p.description.clone()),
        "category": pkg.as_ref().map(|p| p.category.clone()), "icon": pkg.as_ref().and_then(|p| p.icon_svg.clone()),
        "scope": {"kind": l.scope_kind, "id": l.scope_id, "name": scope_name},
        "scopeKind": l.scope_kind, "scopeId": l.scope_id, "orgId": l.org_id,
        "availability": l.availability, "status": l.status,
        "requestedBy": user_brief(tx, &l.requested_by)?, "requestedAt": l.requested_at,
        "decidedBy": match &l.decided_by { Some(d) => user_brief(tx, d)?, None => Value::Null },
        "decidedAt": l.decided_at, "note": l.note, "people": people,
        "sha256": ver.as_ref().map(|v| v.sha256.clone()), "size": ver.as_ref().map(|v| v.size),
        "versionBlockedAt": ver.as_ref().and_then(|v| v.blocked_at),
        "scan": ver.as_ref().map(|v| v.scan.clone()),
        "capabilities": ver.as_ref().map(|v| v.manifest.get("capabilities").cloned().unwrap_or(json!([]))),
        "vibe": vibe::view(tx, l)?,
    }))
}

// ---------------------------------------------------------------- catalog

#[derive(Debug, Default, Clone)]
pub struct CatalogQuery {
    pub org: Option<String>,
    pub workspace: Option<String>,
    pub project: Option<String>,
    pub q: Option<String>,
}

/// Resolved catalog context: `(org, workspace, project)` ids after permission checks.
pub fn resolve_context(
    tx: &mut Tx<'_>,
    user: &User,
    org: Option<&str>,
    ws: Option<&str>,
    project: Option<&str>,
) -> MiniResult<(Option<String>, Option<String>, Option<String>)> {
    let org = org.filter(|s| !s.is_empty());
    let ws = ws.filter(|s| !s.is_empty());
    let project = project.filter(|s| !s.is_empty());
    let mut org_id = match org {
        Some(o) => Some(find_org(tx, o)?.id),
        None => None,
    };
    let mut ws_id = ws.map(String::from);
    let mut project_id = None;
    if let Some(p) = project {
        let p = orgs::find_project(tx, p)?;
        if ws_id.as_deref().map(|w| w != p.workspace_id).unwrap_or(false) {
            return Err(MiniError::invalid("That project is not in that workspace."));
        }
        perm::require(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?;
        ws_id = Some(p.workspace_id.clone());
        project_id = Some(p.id);
    }
    if let Some(w) = &ws_id {
        let w = orgs::find_ws(tx, w)?;
        if org_id.as_deref().map(|o| o != w.org_id).unwrap_or(false) {
            return Err(MiniError::invalid("That workspace is not in that organisation."));
        }
        perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))?;
        org_id = Some(w.org_id);
    }
    if let Some(o) = &org_id {
        perm::require(tx, user, Perm::ReadOrg, &Target::Org(o.clone()))?;
    }
    Ok((org_id, ws_id, project_id))
}

/// Approved listings visible in a context, latest approved version per package, without the apps the organisation retired.
pub fn catalog(tx: &mut Tx<'_>, user: &User, q: &CatalogQuery) -> MiniResult<Value> {
    listed(tx, user, q, false)
}
/// `GET /retired-apps`: the retired ones of the same catalogue, each with `retired`. Whoever needs its records can still add one.
pub fn retired(tx: &mut Tx<'_>, user: &User, q: &CatalogQuery) -> MiniResult<Value> {
    listed(tx, user, q, true)
}
fn listed(tx: &mut Tx<'_>, user: &User, q: &CatalogQuery, retired: bool) -> MiniResult<Value> {
    let (org, ws, project) = resolve_context(tx, user, q.org.as_deref(), q.workspace.as_deref(), q.project.as_deref())?;
    let mut items = catalog_items(tx, user, org.as_deref(), ws.as_deref(), project.as_deref(), q.q.as_deref())?;
    items.retain(|i| i["retired"].is_null() != retired);
    let mut result = json!({"context": {"org": org, "workspace": ws, "project": project}});
    result["items"] = Value::Array(items);
    Ok(result)
}

/// Visible catalog for an already-resolved context (permission checks done by the caller). An app the organisation retired says so in
/// `retired`: copies of it are still set up by what the catalogue holds.
pub fn catalog_items(
    tx: &mut Tx<'_>,
    user: &User,
    org: Option<&str>,
    ws: Option<&str>,
    project: Option<&str>,
    q: Option<&str>,
) -> MiniResult<Vec<Value>> {
    let mut scopes = vec![(ScopeKind::Public, None), (ScopeKind::User, Some(user.id.clone()))];
    if let Some(o) = org {
        scopes.push((ScopeKind::Org, Some(o.to_string())));
    }
    if let Some(w) = ws {
        scopes.push((ScopeKind::Workspace, Some(w.to_string())));
    }
    if let Some(p) = project {
        scopes.push((ScopeKind::Project, Some(p.to_string())));
    }
    let mut listings = tx.approved_listings_in(&scopes)?;
    app_sharing::keep_for(&mut listings, &user.id);
    // a version an org is staging reaches only the workspaces its rollout offers it to (service::rollouts)
    let gate = super::rollouts::gate(tx, user, org, ws)?;
    // latest version per package; for that version prefer a `required` listing, then the narrowest scope
    let rank = |k: ScopeKind| match k {
        ScopeKind::Project => 0,
        ScopeKind::Workspace => 1,
        ScopeKind::Org => 2,
        ScopeKind::User => 3,
        ScopeKind::Public => 4,
    };
    let mut best: HashMap<String, Listing> = HashMap::new();
    // Filter within the authorized listing set before loading manifests and scan data.
    let q = q.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
    if listings.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<_> = listings.iter().map(|l| l.package_id.as_str()).collect();
    let mut packages = HashMap::new();
    for (p, publisher) in tx.catalog_packages(&ids)? {
        if let Some(q) = &q {
            let hay = format!("{} {} {} {}", p.id, p.name, p.description, p.category).to_lowercase();
            if !hay.contains(q.as_str()) {
                continue;
            }
        }
        packages.insert(p.id.clone(), (p, publisher));
    }
    if packages.is_empty() {
        return Ok(Vec::new());
    }
    let matches: Vec<_> = listings.iter()
        .filter(|l| packages.contains_key(&l.package_id))
        .map(|l| l.id.as_str())
        .collect();
    let mut versions = HashMap::new();
    for v in tx.versions_for_listings(&matches)? {
        versions.insert((v.package_id.clone(), v.version.clone()), v);
    }
    // Only expose blocked versions that the caller could otherwise see.
    let mut blocked: HashMap<String, BTreeMap<String, i64>> = HashMap::new();
    for l in listings {
        let key = (l.package_id.clone(), l.version.clone());
        let Some(ver) = versions.get(&key) else { continue };
        if let Some(at) = ver.blocked_at {
            if !gate.held.contains(&key) {
                blocked.entry(l.package_id.clone()).or_default().insert(l.version.clone(), at);
            }
            continue;
        }
        if gate.held.contains(&key) {
            continue;
        }
        let replace = match best.get(&l.package_id) {
            None => true,
            Some(b) => {
                let (lv, bv) = (semver_of(&l.version), semver_of(&b.version));
                lv > bv
                    || (lv == bv
                        && ((l.availability == Availability::Required && b.availability != Availability::Required)
                            || (l.availability == b.availability && rank(l.scope_kind) < rank(b.scope_kind))))
            }
        };
        if replace {
            best.insert(l.package_id.clone(), l);
        }
    }
    let gone: BTreeSet<String> = match org {
        Some(o) => tx.app_retired_in(o)?.into_iter().collect(),
        None => BTreeSet::new(),
    };
    let mut out = Vec::with_capacity(best.len());
    let mut ls: Vec<Listing> = best.into_values().collect();
    ls.sort_by(|a, b| a.package_id.cmp(&b.package_id));
    for l in ls {
        let Some((p, publisher_name)) = packages.remove(&l.package_id) else { continue };
        let key = (l.package_id.clone(), l.version.clone());
        let Some(v) = versions.remove(&key) else { continue };
        let mut item = json!({
            "listingId": l.id, "packageId": p.id, "version": l.version, "name": p.name,
            "description": p.description, "category": p.category, "icon": p.icon_svg,
            "publisher": {
                "id": p.publisher_user_id, "name": publisher_name,
                "manifest": v.manifest.get("publisher").cloned(),
            },
            "scope": {"kind": l.scope_kind, "id": l.scope_id}, "scopeKind": l.scope_kind, "scopeId": l.scope_id,
            "availability": l.availability, "sha256": v.sha256, "size": v.size,
            "publishedAt": l.decided_at.unwrap_or(l.requested_at),
        });
        if l.people.is_some() {
            item["forPeople"] = json!(true);
        }
        if let (Some(o), true) = (org, gone.contains(&p.id)) {
            item["retired"] = app_keeping::retired_json(tx, user, o, &p.id)?.unwrap_or_default();
            item["availability"] = json!(Availability::Available);
        }
        item["manifest"] = v.manifest;
        // what the package says of itself and of this version; absent when it says nothing
        if let Some(words) = v.scan.get("listing").filter(|w| w.is_object()) {
            item["listing"] = words.clone();
        }
        // newest first; absent when none is blocked, so an older host sees the same entry as before
        if let Some(b) = blocked.get(&p.id) {
            let mut list: Vec<(&String, &i64)> = b.iter().collect();
            list.sort_by_key(|a| std::cmp::Reverse(semver_of(a.0)));
            item["blockedVersions"] = list.into_iter().map(|(v, at)| json!({"version": v, "blockedAt": at})).collect();
        }
        // only where the caller should see the rollout; elsewhere the entry is the same as without one
        if let Some(n) = gate.notes.get(&p.id) {
            item["rollout"] = n.clone();
        }
        out.push(item);
    }
    Ok(out)
}

// ---------------------------------------------------------------- packages and downloads

fn can_review(tx: &mut Tx<'_>, user: &User, l: &Listing) -> MiniResult<bool> {
    Ok(l.status == ListingStatus::Pending && perm::can(tx, user, Perm::Approve, &scope_target(l))?)
}

/// Anyone who can see a project may read (and download, to try) its pending listings, but not decide them (P46-WS1).
fn can_read_pending_in_project(tx: &mut Tx<'_>, user: &User, l: &Listing) -> MiniResult<bool> {
    Ok(l.status == ListingStatus::Pending
        && l.scope_kind == ScopeKind::Project
        && app_sharing::is_for(l, &user.id)
        && perm::can(tx, user, Perm::ViewProject, &scope_target(l))?)
}

/// Download authorization: publisher (one who left the app's org: only of a version they uploaded), a visible approved listing of that version, or a reviewer of
/// a pending listing of that version. Returns the version row (blob key and sha256).
pub fn authorize_download(tx: &mut Tx<'_>, user: &User, package_id: &str, version: &str) -> MiniResult<PackageVersion> {
    let nf = || MiniError::not_found("Package not found.");
    let p = tx.package_by_id(package_id)?.ok_or_else(nf)?;
    let v = tx.version(package_id, version)?.ok_or_else(nf)?;
    let listings: Vec<Listing> =
        tx.listings_for_package(package_id)?.into_iter().filter(|l| l.version == version).collect();
    // Only an operator-wide block stops every download. A block made by an approver applies to
    // that listing alone (it is no longer visible), so the other listings keep working.
    if v.blocked_at.is_some() {
        return Err(MiniError::forbidden("This version was blocked by the portal operator."));
    }
    let mut ok = is_publisher(tx, user, &p)? || (p.publisher_user_id == user.id && v.created_by == user.id);
    for l in &listings {
        if ok {
            break;
        }
        if can_review(tx, user, l)? || can_read_pending_in_project(tx, user, l)? {
            ok = true;
            break;
        }
        // an org that is staging this version hands it only to the workspaces its rollout offers it to
        let held = match &l.org_id {
            Some(org) if l.scope_kind != ScopeKind::Public => super::rollouts::held_from_user(tx, user, org, package_id, version)?,
            _ => false,
        };
        ok = !held && listing_visible(tx, user, l)?;
    }
    if !ok {
        return Err(nf());
    }
    audit(tx, None, Some(user), "package.download", "package", package_id, json!({"version": version}))?;
    Ok(v)
}

fn visible_versions(tx: &mut Tx<'_>, user: &User, p: &Package) -> MiniResult<Vec<(PackageVersion, Vec<Listing>)>> {
    let mine = is_publisher(tx, user, p)?;
    let all = tx.listings_for_package(&p.id)?;
    let mut out = Vec::new();
    for v in tx.versions(&p.id)? {
        let mut ls = Vec::new();
        for l in all.iter().filter(|l| l.version == v.version) {
            if mine || listing_visible(tx, user, l)? || can_review(tx, user, l)? {
                ls.push(l.clone());
            }
        }
        if mine || (p.publisher_user_id == user.id && v.created_by == user.id) || !ls.is_empty() {
            out.push((v, ls));
        }
    }
    out.sort_by_key(|v| std::cmp::Reverse(semver_of(&v.0.version)));
    Ok(out)
}

pub fn get_package(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let p = tx.package_by_id(id)?.ok_or_else(|| MiniError::not_found("Package not found."))?;
    let versions = visible_versions(tx, user, &p)?;
    if versions.is_empty() {
        return Err(MiniError::not_found("Package not found."));
    }
    let latest = versions
        .iter()
        .find(|(v, ls)| v.blocked_at.is_none() && ls.iter().any(|l| l.status == ListingStatus::Approved));
    let latest_version = latest.map(|(v, _)| v.version.clone());
    let publisher = user_brief(tx, &p.publisher_user_id)?;
    Ok(json!({
        "package": p, "publisher": publisher, "latestVersion": latest_version,
        "isPublisher": p.publisher_user_id == user.id,
    }))
}

/// A listing as `user` gets it: what was said about an app is for whoever shared it and those who let it in, not for everyone who
/// can see it.
fn listing_for(tx: &mut Tx<'_>, user: &User, l: &Listing) -> MiniResult<Value> {
    let mut shown = listing_json(tx, l)?;
    if l.requested_by != user.id && !perm::can(tx, user, Perm::Approve, &scope_target(l))? {
        shown["vibe"] = Value::Null;
    }
    Ok(shown)
}

pub fn list_versions(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let p = tx.package_by_id(id)?.ok_or_else(|| MiniError::not_found("Package not found."))?;
    let versions = visible_versions(tx, user, &p)?;
    if versions.is_empty() {
        return Err(MiniError::not_found("Package not found."));
    }
    let mut out = Vec::new();
    for (v, ls) in versions {
        let mut listings = Vec::new();
        for l in &ls {
            listings.push(listing_for(tx, user, l)?);
        }
        out.push(json!({
            "version": v.version, "sha256": v.sha256, "size": v.size, "manifest": v.manifest, "scan": v.scan,
            "blockedAt": v.blocked_at, "createdAt": v.created_at, "createdBy": v.created_by, "listings": listings,
        }));
    }
    Ok(json!({"versions": out}))
}

// ---------------------------------------------------------------- approvals

/// Pending listings the caller can decide. `scope=public` is the operator queue. With `project`, every pending
/// listing of that project, for anyone who can see the project: read only, deciding still needs `Approve` (P46-WS1).
pub fn pending(tx: &mut Tx<'_>, user: &User, org: Option<&str>, scope: Option<&str>, project: Option<&str>) -> MiniResult<Value> {
    let scope = scope.filter(|s| !s.is_empty()).map(crate::model::parse_scope).transpose()?;
    if let Some(p) = project.filter(|s| !s.is_empty()) {
        if scope.is_some_and(|s| s != ScopeKind::Project) {
            return Err(MiniError::invalid("The project filter only works with scope=project."));
        }
        let p = orgs::find_project(tx, p)?;
        perm::require(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?;
        if let Some(o) = org.filter(|s| !s.is_empty()) {
            if find_org(tx, o)?.id != p.org_id {
                return Err(MiniError::invalid("That project is not in that organisation."));
            }
        }
        let mut out = Vec::new();
        for l in tx.listings(Some(ListingStatus::Pending), Some(&p.org_id))? {
            let here = l.scope_kind == ScopeKind::Project && l.scope_id.as_deref() == Some(p.id.as_str());
            if here && (app_sharing::is_for(&l, &user.id) || can_review(tx, user, &l)?) {
                out.push(listing_for(tx, user, &l)?);
            }
        }
        return Ok(json!({"listings": out}));
    }
    let org_id = match org.filter(|s| !s.is_empty()) {
        Some(o) => {
            let o = find_org(tx, o)?;
            perm::require(tx, user, Perm::ReadOrg, &Target::Org(o.id.clone()))?;
            Some(o.id)
        }
        None => None,
    };
    if scope == Some(ScopeKind::Public) && !user.is_operator {
        return Err(MiniError::forbidden("Only the portal operator reviews public listings."));
    }
    let mut out = Vec::new();
    for l in tx.listings(Some(ListingStatus::Pending), org_id.as_deref())? {
        if scope.map(|s| s != l.scope_kind).unwrap_or(false) {
            continue;
        }
        if perm::can(tx, user, Perm::Approve, &scope_target(&l))? {
            out.push(listing_json(tx, &l)?);
        }
    }
    Ok(json!({"listings": out}))
}

#[derive(Debug, Deserialize)]
pub struct DecideIn {
    pub decision: String,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub availability: Option<String>,
    /// Capability ids the reviewer looked at; on a project listing, approve needs every new or widened one (P46-WS1).
    #[serde(default)]
    pub acknowledged: Option<Vec<String>>,
    /// Where the place asks for a vibe check: `cleared`, or `skipped` to let it in without one.
    #[serde(default)]
    pub vibe: Option<String>,
}

/// What one capability reaches, as its manifest entry states it: hosts, roots and whether it may write.
#[derive(Debug, Default)]
struct CapReach {
    hosts: BTreeSet<String>,
    roots: BTreeSet<String>,
    write: bool,
}

/// The capabilities of a stored manifest by id. Absent `hosts` or `roots` count as none (as Builder reads them), a
/// single-string `roots` as a list of one, and only `mode: "rw"` writes. An id listed twice reaches the union.
fn cap_reach(manifest: &Value) -> BTreeMap<String, CapReach> {
    let strings = |v: Option<&Value>| -> Vec<String> {
        match v {
            Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
            Some(Value::String(s)) => vec![s.clone()],
            _ => Vec::new(),
        }
    };
    let mut out: BTreeMap<String, CapReach> = BTreeMap::new();
    for c in manifest.get("capabilities").and_then(Value::as_array).into_iter().flatten() {
        let Some(id) = c.get("id").and_then(Value::as_str) else { continue };
        let r = out.entry(id.to_string()).or_default();
        r.hosts.extend(strings(c.get("hosts")));
        r.roots.extend(strings(c.get("roots")));
        r.write |= c.get("mode").and_then(Value::as_str) == Some("rw");
    }
    out
}

/// Capability ids of `next` that are new against `prev`, or reach a host or root `prev` did not, or write where `prev`
/// only read. With no `prev` every capability is new. Narrowing or removing needs no acknowledgement.
fn new_or_widened(next: &Value, prev: Option<&Value>) -> Vec<String> {
    let before = prev.map(cap_reach).unwrap_or_default();
    cap_reach(next)
        .into_iter()
        .filter(|(id, r)| match before.get(id) {
            None => true,
            Some(b) => !r.hosts.is_subset(&b.hosts) || !r.roots.is_subset(&b.roots) || (r.write && !b.write),
        })
        .map(|(id, _)| id)
        .collect()
}

/// The newest approved version of `l`'s package in the same project scope (other than `l`), skipping versions the
/// operator blocked: the one a reviewer compares capabilities against.
fn last_approved_in_scope(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<Option<PackageVersion>> {
    let mut best: Option<PackageVersion> = None;
    for o in tx.listings_for_package(&l.package_id)? {
        if o.id == l.id || o.status != ListingStatus::Approved || o.scope_kind != l.scope_kind || o.scope_id != l.scope_id {
            continue;
        }
        let Some(v) = tx.version(&o.package_id, &o.version)? else { continue };
        if v.blocked_at.is_none() && best.as_ref().is_none_or(|b| semver_of(&v.version) > semver_of(&b.version)) {
            best = Some(v);
        }
    }
    Ok(best)
}

/// Whether an app asks for something that a person has to allow, and that the version in use in the same place does not.
pub fn asks_for_new_access(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<bool> {
    let Some(v) = tx.version(&l.package_id, &l.version)? else { return Ok(true) };
    let before = last_approved_in_scope(tx, l)?;
    Ok(new_or_widened(&v.manifest, before.as_ref().map(|b| &b.manifest)).iter().any(|id| !mini_contract::AUTO_GRANTED.contains(&id.as_str())))
}

pub fn decide(tx: &mut Tx<'_>, user: &User, id: &str, input: DecideIn) -> MiniResult<Value> {
    let mut l = tx.listing_by_id(id)?.ok_or_else(|| MiniError::not_found("Listing not found."))?;
    let target = scope_target(&l);
    perm::require(tx, user, Perm::Approve, &target)?;
    let note = input.note.map(|n| n.trim().chars().take(2000).collect::<String>()).filter(|n| !n.is_empty());
    // trimmed, without blanks or repeats, at most 200 ids of 200 characters
    let acknowledged = input.acknowledged.map(|ids| {
        let mut seen = BTreeSet::new();
        ids.into_iter()
            .map(|i| i.trim().chars().take(200).collect::<String>())
            .filter(|i| !i.is_empty() && seen.insert(i.clone()))
            .take(200)
            .collect::<Vec<String>>()
    });
    let mut project_ack: Option<Value> = None;
    let mut vibe_said: Option<String> = None;
    let now = now_ms();
    match input.decision.as_str() {
        "approve" | "reject" => {
            if l.status != ListingStatus::Pending {
                return Err(conflict(format!("This listing is already {}.", l.status)));
            }
            if let Some(a) = input.availability.as_deref() {
                l.availability = Availability::parse(a)?;
            }
            if l.availability == Availability::Required && input.decision == "approve" {
                if !matches!(l.scope_kind, ScopeKind::Org | ScopeKind::Workspace) {
                    return Err(MiniError::invalid("Only org and workspace listings can be required."));
                }
                if tx.version(&l.package_id, &l.version)?.is_some_and(|v| v.manifest["audience"].as_str() == Some("person")) {
                    return Err(MiniError::invalid("A person-only app cannot be required in an organisation or workspace."));
                }
                perm::require(tx, user, Perm::RequireListing, &target)?;
            }
            if input.decision == "approve" {
                vibe_said = vibe::said_with_yes(tx, &l, input.vibe.as_deref())?;
            }
            // The workshop's review gate on project listings, held here so a hand-made call cannot skip it (P46-WS1).
            if l.scope_kind == ScopeKind::Project {
                if l.requested_by == user.id {
                    return Err(MiniError::forbidden("Someone other than the person who submitted this has to review it."));
                }
                if input.decision == "reject" && note.is_none() {
                    return Err(MiniError::invalid("Say why it is rejected, so the author knows what to change."));
                }
                if input.decision == "approve" {
                    let ver = tx.version(&l.package_id, &l.version)?.ok_or_else(|| MiniError::not_found("Version not found."))?;
                    let prev = last_approved_in_scope(tx, &l)?;
                    let given: Vec<String> = acknowledged.clone().unwrap_or_default();
                    let missing: Vec<String> = new_or_widened(&ver.manifest, prev.as_ref().map(|p| &p.manifest))
                        .into_iter()
                        .filter(|id| !given.contains(id))
                        .collect();
                    if !missing.is_empty() {
                        return Err(MiniError::invalid(format!(
                            "Acknowledge the new or widened permissions before approving: {}.",
                            missing.join(", ")
                        ))
                        .with_detail(json!({"missing": missing, "against": prev.map(|p| p.version)})));
                    }
                    project_ack = Some(json!({"acknowledged": given, "against": prev.map(|p| p.version)}));
                }
            }
            l.status = if input.decision == "approve" { ListingStatus::Approved } else { ListingStatus::Rejected };
        }
        "block" => {
            if !matches!(l.status, ListingStatus::Pending | ListingStatus::Approved) {
                return Err(conflict(format!("This listing is already {}.", l.status)));
            }
            // The block applies to this listing, i.e. to the scope the approver has authority
            // over (checked above). Other listings of the same version are untouched; blocking
            // a version everywhere is the operator's separate action (`admin::block_version`).
            l.status = ListingStatus::Blocked;
        }
        other => return Err(MiniError::invalid(format!("decision must be approve, reject or block (got '{other}')"))),
    }
    l.decided_by = Some(user.id.clone());
    l.decided_at = Some(now);
    l.note = note;
    tx.update_listing(&l)?;
    app_sharing::tell_shared(tx, &l)?;
    if l.status == ListingStatus::Approved {
        app_sharing::replace_older(tx, &l)?;
    }
    app_sharing::tell_requester(tx, &l, user)?;
    let mut detail = json!({"packageId": l.package_id, "version": l.version, "availability": l.availability, "note": l.note,
               "scopeKind": l.scope_kind, "scopeId": l.scope_id, "people": l.people, "requestedBy": l.requested_by});
    if let Some(said) = vibe_said {
        detail["vibe"] = json!(said);
    }
    if let Some(Value::Object(ack)) = project_ack {
        detail.as_object_mut().expect("object").extend(ack);
    }
    audit(tx, l.org_id.as_deref(), Some(user), &format!("listing.{}", input.decision), "listing", &l.id, detail)?;
    Ok(json!({"listing": listing_json(tx, &l)?}))
}

pub fn withdraw(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let mut l = tx.listing_by_id(id)?.ok_or_else(|| MiniError::not_found("Listing not found."))?;
    if l.requested_by != user.id {
        return Err(MiniError::forbidden("Only the person who requested this listing can withdraw it."));
    }
    if !matches!(l.status, ListingStatus::Pending | ListingStatus::Approved) {
        return Err(conflict(format!("This listing is already {}.", l.status)));
    }
    l.status = ListingStatus::Withdrawn;
    l.decided_at = Some(now_ms());
    tx.update_listing(&l)?;
    audit(tx, l.org_id.as_deref(), Some(user), "listing.withdraw", "listing", &l.id, json!({"packageId": l.package_id, "version": l.version, "scopeKind": l.scope_kind, "scopeId": l.scope_id, "people": l.people, "requestedBy": l.requested_by}))?;
    Ok(json!({"listing": listing_json(tx, &l)?}))
}

/// Listings in an org's scopes. Owners/admins/approvers see all; others see their own requests.
pub fn org_listings(tx: &mut Tx<'_>, user: &User, key: &str, status: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let status = status.filter(|s| !s.is_empty()).map(ListingStatus::parse).transpose()?;
    let all = perm::can(tx, user, Perm::ReadAudit, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for l in tx.listings(status, Some(&org.id))? {
        if all || l.requested_by == user.id {
            out.push(listing_json(tx, &l)?);
        }
    }
    Ok(json!({"listings": out}))
}
