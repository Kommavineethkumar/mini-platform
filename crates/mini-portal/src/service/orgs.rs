//! Organisations, members, offboarding, invites, workspaces and projects.

use super::*;
use crate::service::admin;
use mini_contract::ScopeKind;

pub const INVITE_TTL_DAYS_DEFAULT: i64 = 7;
pub const INVITE_TTL_DAYS_MAX: i64 = 30;

// ---------------------------------------------------------------- orgs

pub fn create_org(
    tx: &mut dyn Tx,
    user: &User,
    name: &str,
    slug: Option<&str>,
    self_serve: bool,
) -> MiniResult<Org> {
    if !self_serve && !user.is_operator {
        return Err(MiniError::forbidden(
            "Only the portal operator can create organizations here.",
        ));
    }
    let name = clean_name(name, "Organization name")?;
    let slug = match slug {
        Some(s) if !s.trim().is_empty() => check_slug(s.trim())?,
        _ => slugify(&name),
    };
    if tx.org_by_slug(&slug)?.is_some() {
        return Err(conflict(format!(
            "The address '{slug}' is taken. Choose another slug."
        )));
    }
    let now = now_ms();
    let org = Org {
        id: new_id("org"),
        slug,
        name,
        logo_svg: None,
        color: None,
        created_at: now,
        created_by: user.id.clone(),
    };
    tx.insert_org(&org)?;
    tx.upsert_org_member(&OrgMember {
        org_id: org.id.clone(),
        user_id: user.id.clone(),
        role: OrgRole::Owner,
        status: MemberStatus::Active,
        joined_at: now,
        offboard_at: None,
        transfer_to: None,
    })?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "org.create",
        "org",
        &org.id,
        json!({"name": org.name, "slug": org.slug}),
    )?;
    // Default template: every public first-party app, suggested. Admins edit it afterwards.
    let mut items: Vec<TemplateItem> = Vec::new();
    for l in tx.approved_listings_in(&[(ScopeKind::Public, None)])? {
        if !items.iter().any(|i| i.package_id == l.package_id) {
            items.push(TemplateItem {
                package_id: l.package_id,
                version: None,
                required: false,
            });
        }
    }
    admin::create_template(
        tx,
        user,
        &org.id,
        ScopeKind::Org,
        None,
        "Default apps",
        items,
    )?;
    Ok(org)
}

pub fn list_my_orgs(tx: &mut dyn Tx, user: &User) -> MiniResult<Value> {
    let orgs: Vec<Value> = tx
        .orgs_for_user(&user.id)?
        .into_iter()
        .filter(|(_, m)| m.status == MemberStatus::Active)
        .map(|(o, m)| org_json(&o, Some(m.role)))
        .collect();
    Ok(json!({"orgs": orgs}))
}

pub fn org_json(o: &Org, role: Option<OrgRole>) -> Value {
    json!({
        "id": o.id, "slug": o.slug, "name": o.name, "logoSvg": o.logo_svg, "color": o.color,
        "createdAt": o.created_at, "createdBy": o.created_by, "role": role,
    })
}

pub fn get_org(tx: &mut dyn Tx, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let role = tx
        .org_member(&org.id, &user.id)?
        .filter(|m| m.status == MemberStatus::Active)
        .map(|m| m.role);
    Ok(json!({"org": org_json(&org, role)}))
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OrgPatch {
    pub name: Option<String>,
    pub slug: Option<String>,
    pub logo_svg: Option<Option<String>>,
    pub color: Option<Option<String>>,
}

pub fn patch_org(tx: &mut dyn Tx, user: &User, key: &str, p: OrgPatch) -> MiniResult<Value> {
    let mut org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    if let Some(n) = p.name {
        org.name = clean_name(&n, "Organization name")?;
    }
    if let Some(s) = p.slug {
        let s = check_slug(&s)?;
        if s != org.slug && tx.org_by_slug(&s)?.is_some() {
            return Err(conflict(format!("The address '{s}' is taken.")));
        }
        org.slug = s;
    }
    if let Some(logo) = p.logo_svg {
        if let Some(l) = &logo {
            let t = l.trim_start();
            if l.len() > 32 * 1024
                || !(t.starts_with("<svg") || t.starts_with("<?xml"))
                || l.contains("<script")
            {
                return Err(MiniError::invalid(
                    "Logo must be an SVG under 32 KB without scripts.",
                ));
            }
        }
        org.logo_svg = logo;
    }
    if let Some(color) = p.color {
        if let Some(c) = &color {
            let ok = c.len() == 7
                && c.starts_with('#')
                && c[1..].chars().all(|ch| ch.is_ascii_hexdigit());
            if !ok {
                return Err(MiniError::invalid("Colour must look like #3366ff."));
            }
        }
        org.color = color;
    }
    tx.update_org(&org)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "org.update",
        "org",
        &org.id,
        json!({"name": org.name, "slug": org.slug}),
    )?;
    get_org(tx, user, &org.id)
}

// ---------------------------------------------------------------- members

fn member_json(m: &OrgMember, u: &User) -> Value {
    json!({
        "userId": u.id, "email": u.email, "name": u.name, "role": m.role, "status": m.status,
        "joinedAt": m.joined_at, "offboardAt": m.offboard_at, "transferTo": m.transfer_to,
    })
}

pub fn list_members(
    tx: &mut dyn Tx,
    user: &User,
    key: &str,
    q: Option<&str>,
    role: Option<&str>,
    status: Option<&str>,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let role = role
        .filter(|r| !r.is_empty())
        .map(OrgRole::parse)
        .transpose()?;
    let status = status
        .filter(|s| !s.is_empty())
        .map(MemberStatus::parse)
        .transpose()?;
    let q = q.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
    let members: Vec<Value> = tx
        .org_members(&org.id)?
        .into_iter()
        .filter(|(m, _)| match status {
            Some(s) => m.status == s,
            None => m.status != MemberStatus::Removed,
        })
        .filter(|(m, _)| role.map(|r| m.role == r).unwrap_or(true))
        .filter(|(_, u)| {
            q.as_ref()
                .map(|q| u.name.to_lowercase().contains(q) || u.email.contains(q.as_str()))
                .unwrap_or(true)
        })
        .map(|(m, u)| member_json(&m, &u))
        .collect();
    Ok(json!({"members": members}))
}

fn active_owner_count(tx: &mut dyn Tx, org_id: &str) -> MiniResult<usize> {
    Ok(tx
        .org_members(org_id)?
        .iter()
        .filter(|(m, _)| m.role == OrgRole::Owner && m.status == MemberStatus::Active)
        .count())
}

fn caller_is_owner(tx: &mut dyn Tx, user: &User, org_id: &str) -> MiniResult<bool> {
    Ok(user.is_operator
        || tx
            .org_member(org_id, &user.id)?
            .map(|m| m.role == OrgRole::Owner && m.status == MemberStatus::Active)
            .unwrap_or(false))
}

/// Rules for taking an owner out of an org (offboarding, removal): only an owner (or the portal
/// operator) may do it, and the last active owner can never go.
fn guard_owner_removal(
    tx: &mut dyn Tx,
    user: &User,
    org_id: &str,
    m: &OrgMember,
    verb: &str,
) -> MiniResult<()> {
    if m.role != OrgRole::Owner {
        return Ok(());
    }
    if !caller_is_owner(tx, user, org_id)? {
        return Err(MiniError::forbidden(format!(
            "Only an owner can {verb} an owner."
        )));
    }
    if m.status == MemberStatus::Active && active_owner_count(tx, org_id)? <= 1 {
        return Err(conflict(format!(
            "Make someone else an owner before you {verb} the last owner."
        )));
    }
    Ok(())
}

pub fn set_member_role(
    tx: &mut dyn Tx,
    user: &User,
    key: &str,
    member_id: &str,
    role: &str,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let role = OrgRole::parse(role)?;
    let mut m = tx
        .org_member(&org.id, member_id)?
        .filter(|m| m.status != MemberStatus::Removed)
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    if (role == OrgRole::Owner || m.role == OrgRole::Owner) && !caller_is_owner(tx, user, &org.id)?
    {
        return Err(MiniError::forbidden(
            "Only an owner can grant or change the owner role.",
        ));
    }
    if m.role == OrgRole::Owner
        && role != OrgRole::Owner
        && m.status == MemberStatus::Active
        && active_owner_count(tx, &org.id)? <= 1
    {
        return Err(conflict("An organization needs at least one owner."));
    }
    let old = m.role;
    m.role = role;
    tx.upsert_org_member(&m)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "member.role",
        "user",
        member_id,
        json!({"from": old, "to": role}),
    )?;
    let u = find_user(tx, member_id)?;
    Ok(json!({"member": member_json(&m, &u)}))
}

/// Starts offboarding. With `at` in the past (or absent) the member is removed at once.
pub fn offboard(
    tx: &mut dyn Tx,
    user: &User,
    key: &str,
    member_id: &str,
    transfer_to: Option<&str>,
    at: Option<i64>,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mut m = tx
        .org_member(&org.id, member_id)?
        .filter(|m| m.status != MemberStatus::Removed)
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    guard_owner_removal(tx, user, &org.id, &m, "offboard")?;
    if let Some(t) = transfer_to {
        if t == member_id {
            return Err(MiniError::invalid(
                "Transfer to someone other than the person leaving.",
            ));
        }
        let ok = tx
            .org_member(&org.id, t)?
            .map(|m| m.status == MemberStatus::Active)
            .unwrap_or(false);
        if !ok {
            return Err(MiniError::invalid(
                "transferTo must be an active member of this organization.",
            ));
        }
    }
    let now = now_ms();
    let at = at.unwrap_or(now);
    m.status = MemberStatus::Offboarding;
    m.offboard_at = Some(at);
    m.transfer_to = transfer_to.map(String::from);
    tx.upsert_org_member(&m)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "member.offboard",
        "user",
        member_id,
        json!({"at": at, "transferTo": transfer_to}),
    )?;
    if at <= now {
        m = finalize_removal(tx, Some(user), m)?;
    }
    let u = find_user(tx, member_id)?;
    Ok(json!({"member": member_json(&m, &u)}))
}

pub fn remove_member(
    tx: &mut dyn Tx,
    user: &User,
    key: &str,
    member_id: &str,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let m = tx
        .org_member(&org.id, member_id)?
        .filter(|m| m.status != MemberStatus::Removed)
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    guard_owner_removal(tx, user, &org.id, &m, "remove")?;
    let m = finalize_removal(tx, Some(user), m)?;
    let u = find_user(tx, member_id)?;
    Ok(json!({"member": member_json(&m, &u)}))
}

/// Final step of offboarding: memberships dropped, work transferred, tokens and devices revoked.
pub fn finalize_removal(
    tx: &mut dyn Tx,
    actor: Option<&User>,
    mut m: OrgMember,
) -> MiniResult<OrgMember> {
    let now = now_ms();
    tx.remove_user_from_org_scopes(&m.org_id, &m.user_id)?;
    // Pending submissions by the person leaving are withdrawn; their packages move to transferTo.
    let mut transferred = Vec::new();
    for mut l in tx.listings(None, Some(&m.org_id))? {
        if l.requested_by != m.user_id {
            continue;
        }
        if l.status == ListingStatus::Pending {
            l.status = ListingStatus::Withdrawn;
            l.decided_at = Some(now);
            l.note = Some("Requester left the organization".into());
            tx.update_listing(&l)?;
        }
        if let Some(to) = &m.transfer_to {
            if let Some(mut p) = tx.package_by_id(&l.package_id)? {
                if p.publisher_user_id == m.user_id {
                    p.publisher_user_id = to.clone();
                    p.updated_at = now;
                    tx.update_package(&p)?;
                    transferred.push(p.id);
                }
            }
        }
    }
    let tokens = tx.delete_user_tokens(&m.user_id)?;
    let mut devices = 0;
    for mut d in tx.devices_for_user(&m.user_id)? {
        if d.status != DeviceStatus::Revoked {
            d.status = DeviceStatus::Revoked;
            tx.update_device(&d)?;
            devices += 1;
        }
    }
    m.status = MemberStatus::Removed;
    m.offboard_at = Some(m.offboard_at.unwrap_or(now).min(now));
    tx.upsert_org_member(&m)?;
    audit(
        tx,
        Some(&m.org_id),
        actor,
        "member.remove",
        "user",
        &m.user_id,
        json!({"tokensRevoked": tokens, "devicesRevoked": devices, "packagesTransferred": transferred, "transferTo": m.transfer_to}),
    )?;
    Ok(m)
}

/// Completes offboardings whose time has come. Run periodically by the server.
pub fn process_due_offboarding(tx: &mut dyn Tx, now: i64) -> MiniResult<usize> {
    let due = tx.offboarding_due(now)?;
    let n = due.len();
    for m in due {
        finalize_removal(tx, None, m)?;
    }
    tx.delete_expired_tokens(now)?;
    Ok(n)
}

// ---------------------------------------------------------------- invites

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteIn {
    pub email: String,
    #[serde(default = "default_member")]
    pub role: String,
    #[serde(default)]
    pub workspace_ids: Vec<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub expires_in_days: Option<i64>,
}
fn default_member() -> String {
    "member".into()
}

fn invite_json(tx: &mut dyn Tx, i: &Invite) -> MiniResult<Value> {
    Ok(json!({
        "id": i.id, "orgId": i.org_id, "email": i.email, "role": i.role, "workspaceIds": i.workspace_ids,
        "message": i.message, "createdBy": user_brief(tx, &i.created_by)?, "createdAt": i.created_at,
        "expiresAt": i.expires_at, "acceptedAt": i.accepted_at, "acceptedBy": i.accepted_by,
        "revokedAt": i.revoked_at, "status": i.state(now_ms()),
    }))
}

pub fn create_invite(
    tx: &mut dyn Tx,
    user: &User,
    key: &str,
    input: InviteIn,
    public_url: Option<&str>,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let email = normalize_email(&input.email)?;
    let role = OrgRole::parse(&input.role)?;
    if role == OrgRole::Owner && !caller_is_owner(tx, user, &org.id)? {
        return Err(MiniError::forbidden(
            "Only an owner can invite another owner.",
        ));
    }
    if let Some((u, _)) = tx.user_by_email(&email)? {
        if tx
            .org_member(&org.id, &u.id)?
            .map(|m| m.status == MemberStatus::Active)
            .unwrap_or(false)
        {
            return Err(conflict(format!("{email} is already a member.")));
        }
    }
    let mut ws_ids = Vec::new();
    for w in input.workspace_ids {
        let ws = tx.workspace_by_id(&w)?.filter(|ws| ws.org_id == org.id);
        let ws = ws.ok_or_else(|| {
            MiniError::invalid(format!("Workspace {w} is not in this organization."))
        })?;
        if !ws_ids.contains(&ws.id) {
            ws_ids.push(ws.id);
        }
    }
    let message = input
        .message
        .map(|m| m.trim().chars().take(2000).collect::<String>())
        .filter(|m| !m.is_empty());
    let days = input
        .expires_in_days
        .unwrap_or(INVITE_TTL_DAYS_DEFAULT)
        .clamp(1, INVITE_TTL_DAYS_MAX);
    let now = now_ms();
    let raw = random_token();
    let inv = Invite {
        id: new_id("inv"),
        org_id: org.id.clone(),
        email,
        role,
        workspace_ids: ws_ids,
        message,
        created_by: user.id.clone(),
        created_at: now,
        expires_at: now + days * 24 * 3600 * 1000,
        accepted_at: None,
        accepted_by: None,
        revoked_at: None,
    };
    tx.insert_invite(&inv, &hash_token(&raw))?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "invite.create",
        "invite",
        &inv.id,
        json!({"email": inv.email, "role": role}),
    )?;
    let url = public_url.map(|u| format!("{}/invite/{raw}", u.trim_end_matches('/')));
    Ok(json!({"invite": invite_json(tx, &inv)?, "token": raw, "url": url}))
}

pub fn list_invites(tx: &mut dyn Tx, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for i in tx.invites_for_org(&org.id)? {
        out.push(invite_json(tx, &i)?);
    }
    Ok(json!({"invites": out}))
}

pub fn revoke_invite(tx: &mut dyn Tx, user: &User, key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mut inv = tx
        .invite_by_id(id)?
        .filter(|i| i.org_id == org.id)
        .ok_or_else(|| MiniError::not_found("Invite not found."))?;
    if inv.accepted_at.is_some() {
        return Err(conflict("This invite was already accepted."));
    }
    if inv.revoked_at.is_none() {
        inv.revoked_at = Some(now_ms());
        tx.update_invite(&inv)?;
        audit(
            tx,
            Some(&org.id),
            Some(user),
            "invite.revoke",
            "invite",
            &inv.id,
            json!({"email": inv.email}),
        )?;
    }
    Ok(json!({"invite": invite_json(tx, &inv)?}))
}

/// No auth: what the invite page shows before signing in (PM1 step 1).
pub fn preview_invite(tx: &mut dyn Tx, token: &str) -> MiniResult<Value> {
    let inv = tx
        .invite_by_token_hash(&hash_token(token))?
        .ok_or_else(|| MiniError::not_found("This invite link is not valid."))?;
    let org = tx
        .org_by_id(&inv.org_id)?
        .ok_or_else(|| MiniError::not_found("Organization not found."))?;
    let inviter = tx.user_by_id(&inv.created_by)?;
    let mut workspaces = Vec::new();
    for w in &inv.workspace_ids {
        if let Some(ws) = tx.workspace_by_id(w)? {
            workspaces.push(json!({"id": ws.id, "name": ws.name}));
        }
    }
    Ok(json!({
        "org": {"id": org.id, "name": org.name, "slug": org.slug, "logoSvg": org.logo_svg, "color": org.color},
        "inviter": inviter.map(|u| json!({"name": u.name, "email": u.email})),
        "email": inv.email, "role": inv.role, "message": inv.message, "workspaces": workspaces,
        "expiresAt": inv.expires_at, "status": inv.state(now_ms()),
    }))
}

pub fn accept_invite(tx: &mut dyn Tx, user: &User, token: &str) -> MiniResult<Value> {
    let mut inv = tx
        .invite_by_token_hash(&hash_token(token))?
        .ok_or_else(|| MiniError::not_found("This invite link is not valid."))?;
    let now = now_ms();
    match inv.state(now) {
        "pending" => {}
        s => return Err(MiniError::invalid(format!("This invite is {s}."))),
    }
    if inv.email != user.email {
        return Err(MiniError::forbidden(format!(
            "This invite was sent to {}. Sign in with that account to accept it.",
            inv.email
        )));
    }
    let org = tx
        .org_by_id(&inv.org_id)?
        .ok_or_else(|| MiniError::not_found("Organization not found."))?;
    let member = match tx.org_member(&org.id, &user.id)? {
        Some(m) if m.status == MemberStatus::Active => m,
        _ => {
            let m = OrgMember {
                org_id: org.id.clone(),
                user_id: user.id.clone(),
                role: inv.role,
                status: MemberStatus::Active,
                joined_at: now,
                offboard_at: None,
                transfer_to: None,
            };
            tx.upsert_org_member(&m)?;
            m
        }
    };
    let mut workspaces = Vec::new();
    for w in &inv.workspace_ids {
        let Some(ws) = tx.workspace_by_id(w)? else {
            continue;
        };
        if tx
            .scope_member_role(MemberScope::Workspace, &ws.id, &user.id)?
            .is_none()
        {
            tx.set_scope_member(
                MemberScope::Workspace,
                &ws.id,
                &user.id,
                WsRole::Member.as_str(),
            )?;
        }
        workspaces.push(json!({"id": ws.id, "name": ws.name}));
    }
    inv.accepted_at = Some(now);
    inv.accepted_by = Some(user.id.clone());
    tx.update_invite(&inv)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "invite.accept",
        "invite",
        &inv.id,
        json!({"role": member.role}),
    )?;
    let first_ws = inv.workspace_ids.first().cloned();
    let installs = admin::effective_template(tx, user, &org.id, first_ws.as_deref())?;
    Ok(json!({
        "org": org_json(&org, Some(member.role)),
        "membership": {"role": member.role, "status": member.status, "joinedAt": member.joined_at},
        "workspaces": workspaces,
        "installs": installs["items"].clone(),
    }))
}

// ---------------------------------------------------------------- workspaces

fn ws_json(w: &Workspace, role: Option<String>) -> Value {
    json!({"id": w.id, "orgId": w.org_id, "slug": w.slug, "name": w.name, "createdAt": w.created_at,
           "createdBy": w.created_by, "role": role})
}

pub fn find_ws(tx: &mut dyn Tx, id: &str) -> MiniResult<Workspace> {
    tx.workspace_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Workspace not found."))
}
pub fn find_project(tx: &mut dyn Tx, id: &str) -> MiniResult<Project> {
    tx.project_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Project not found."))
}

pub fn list_workspaces(tx: &mut dyn Tx, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for w in tx.workspaces_for_org(&org.id)? {
        if perm::can(
            tx,
            user,
            Perm::ViewWorkspace,
            &Target::Workspace(w.id.clone()),
        )? {
            let role = tx.scope_member_role(MemberScope::Workspace, &w.id, &user.id)?;
            out.push(ws_json(&w, role));
        }
    }
    Ok(json!({"workspaces": out}))
}

pub fn create_workspace(
    tx: &mut dyn Tx,
    user: &User,
    key: &str,
    name: &str,
    slug: Option<&str>,
) -> MiniResult<Workspace> {
    let org = find_org(tx, key)?;
    perm::require(
        tx,
        user,
        Perm::CreateWorkspace,
        &Target::Org(org.id.clone()),
    )?;
    let name = clean_name(name, "Workspace name")?;
    let slug = match slug {
        Some(s) if !s.trim().is_empty() => check_slug(s.trim())?,
        _ => slugify(&name),
    };
    if tx
        .workspaces_for_org(&org.id)?
        .iter()
        .any(|w| w.slug == slug)
    {
        return Err(conflict(format!(
            "A workspace called '{slug}' already exists."
        )));
    }
    let w = Workspace {
        id: new_id("ws"),
        org_id: org.id.clone(),
        slug,
        name,
        created_at: now_ms(),
        created_by: user.id.clone(),
    };
    tx.insert_workspace(&w)?;
    tx.set_scope_member(
        MemberScope::Workspace,
        &w.id,
        &user.id,
        WsRole::Admin.as_str(),
    )?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "workspace.create",
        "workspace",
        &w.id,
        json!({"name": w.name}),
    )?;
    Ok(w)
}

pub fn get_workspace(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let w = find_ws(tx, id)?;
    perm::require(
        tx,
        user,
        Perm::ViewWorkspace,
        &Target::Workspace(w.id.clone()),
    )?;
    let role = tx.scope_member_role(MemberScope::Workspace, &w.id, &user.id)?;
    let projects = list_projects_inner(tx, user, &w)?;
    let mut v = ws_json(&w, role);
    v["projects"] = Value::Array(projects);
    Ok(json!({"workspace": v}))
}

#[derive(Debug, Deserialize, Default)]
pub struct NamePatch {
    pub name: Option<String>,
    pub slug: Option<String>,
}

fn double_option<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(d)?))
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCreateIn {
    pub name: String,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub target_date: Option<String>,
    #[serde(default)]
    pub lead_user_id: Option<String>,
    #[serde(default)]
    pub health: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPatch {
    pub name: Option<String>,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub target_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub lead_user_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub health: Option<Option<String>>,
}

pub fn patch_workspace(tx: &mut dyn Tx, user: &User, id: &str, p: NamePatch) -> MiniResult<Value> {
    let mut w = find_ws(tx, id)?;
    perm::require(
        tx,
        user,
        Perm::ManageWorkspace,
        &Target::Workspace(w.id.clone()),
    )?;
    if let Some(n) = p.name {
        w.name = clean_name(&n, "Workspace name")?;
    }
    if let Some(s) = p.slug {
        let s = check_slug(&s)?;
        if tx
            .workspaces_for_org(&w.org_id)?
            .iter()
            .any(|o| o.slug == s && o.id != w.id)
        {
            return Err(conflict(format!(
                "A workspace called '{s}' already exists."
            )));
        }
        w.slug = s;
    }
    tx.update_workspace(&w)?;
    audit(
        tx,
        Some(&w.org_id),
        Some(user),
        "workspace.update",
        "workspace",
        &w.id,
        json!({"name": w.name}),
    )?;
    get_workspace(tx, user, &w.id)
}

fn withdraw_scope_listings(
    tx: &mut dyn Tx,
    kind: ScopeKind,
    id: &str,
    why: &str,
) -> MiniResult<()> {
    for mut l in tx.listings_for_scope(kind, id)? {
        if matches!(l.status, ListingStatus::Pending | ListingStatus::Approved) {
            l.status = ListingStatus::Withdrawn;
            l.decided_at = Some(now_ms());
            l.note = Some(why.into());
            tx.update_listing(&l)?;
        }
    }
    Ok(())
}

pub fn delete_workspace(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let w = find_ws(tx, id)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(w.org_id.clone()))?;
    for p in tx.projects_for_workspace(&w.id)? {
        withdraw_scope_listings(tx, ScopeKind::Project, &p.id, "Project deleted")?;
    }
    withdraw_scope_listings(tx, ScopeKind::Workspace, &w.id, "Workspace deleted")?;
    tx.delete_templates_for_scope(ScopeKind::Workspace, &w.id)?;
    for p in tx.projects_for_workspace(&w.id)? {
        tx.delete_app_config_scope("project", &p.id)?;
    }
    tx.delete_app_config_scope("workspace", &w.id)?;
    tx.delete_workspace(&w.id)?;
    audit(
        tx,
        Some(&w.org_id),
        Some(user),
        "workspace.delete",
        "workspace",
        &w.id,
        json!({"name": w.name}),
    )?;
    Ok(json!({"ok": true}))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberIn {
    pub user_id: String,
    pub role: String,
}
#[derive(Debug, Deserialize)]
pub struct MembersIn {
    pub members: Vec<MemberIn>,
}

pub fn scope_members(
    tx: &mut dyn Tx,
    user: &User,
    scope: MemberScope,
    id: &str,
) -> MiniResult<Value> {
    let target = match scope {
        MemberScope::Workspace => Target::Workspace(find_ws(tx, id)?.id),
        MemberScope::Project => Target::Project(find_project(tx, id)?.id),
    };
    let view = if scope == MemberScope::Workspace {
        Perm::ViewWorkspace
    } else {
        Perm::ViewProject
    };
    perm::require(tx, user, view, &target)?;
    Ok(json!({"members": tx.scope_members(scope, id)?}))
}

pub fn put_scope_members(
    tx: &mut dyn Tx,
    user: &User,
    scope: MemberScope,
    id: &str,
    input: MembersIn,
) -> MiniResult<Value> {
    let (org_id, target) = match scope {
        MemberScope::Workspace => {
            let w = find_ws(tx, id)?;
            (w.org_id, Target::Workspace(w.id))
        }
        MemberScope::Project => {
            let p = find_project(tx, id)?;
            (p.org_id, Target::Project(p.id))
        }
    };
    let manage = if scope == MemberScope::Workspace {
        Perm::ManageWorkspace
    } else {
        Perm::ManageProject
    };
    perm::require(tx, user, manage, &target)?;
    let mut seen = std::collections::HashSet::new();
    for m in &input.members {
        match scope {
            MemberScope::Workspace => WsRole::parse(&m.role).map(|_| ())?,
            MemberScope::Project => ProjectRole::parse(&m.role).map(|_| ())?,
        }
        if !seen.insert(m.user_id.clone()) {
            return Err(MiniError::invalid(format!(
                "{} is listed twice.",
                m.user_id
            )));
        }
        let active = tx
            .org_member(&org_id, &m.user_id)?
            .map(|om| om.status == MemberStatus::Active)
            .unwrap_or(false);
        if !active {
            return Err(MiniError::invalid(format!(
                "{} is not an active member of the organization.",
                m.user_id
            )));
        }
    }
    tx.clear_scope_members(scope, id)?;
    for m in &input.members {
        tx.set_scope_member(scope, id, &m.user_id, &m.role)?;
    }
    let kind = if scope == MemberScope::Workspace {
        "workspace"
    } else {
        "project"
    };
    audit(
        tx,
        Some(&org_id),
        Some(user),
        &format!("{kind}.members"),
        kind,
        id,
        json!({"count": input.members.len()}),
    )?;
    Ok(json!({"members": tx.scope_members(scope, id)?}))
}

// ---------------------------------------------------------------- projects

fn project_json(p: &Project, role: Option<String>) -> Value {
    json!({"id": p.id, "workspaceId": p.workspace_id, "orgId": p.org_id, "slug": p.slug, "name": p.name,
        "description": p.description, "status": p.status, "health": p.health, "targetDate": p.target_date, "leadUserId": p.lead_user_id,
           "createdAt": p.created_at, "createdBy": p.created_by, "role": role})
}

fn list_projects_inner(tx: &mut dyn Tx, user: &User, w: &Workspace) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for p in tx.projects_for_workspace(&w.id)? {
        let role = tx.scope_member_role(MemberScope::Project, &p.id, &user.id)?;
        out.push(project_json(&p, role));
    }
    Ok(out)
}

pub fn list_projects(tx: &mut dyn Tx, user: &User, ws_id: &str) -> MiniResult<Value> {
    let w = find_ws(tx, ws_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewWorkspace,
        &Target::Workspace(w.id.clone()),
    )?;
    Ok(json!({"projects": list_projects_inner(tx, user, &w)?}))
}

pub fn create_project(
    tx: &mut dyn Tx,
    user: &User,
    ws_id: &str,
    name: &str,
    slug: Option<&str>,
) -> MiniResult<Project> {
    create_project_with_metadata(
        tx,
        user,
        ws_id,
        ProjectCreateIn {
            name: name.to_owned(),
            slug: slug.map(str::to_owned),
            ..ProjectCreateIn::default()
        },
    )
}

pub fn create_project_with_metadata(
    tx: &mut dyn Tx,
    user: &User,
    ws_id: &str,
    input: ProjectCreateIn,
) -> MiniResult<Project> {
    let w = find_ws(tx, ws_id)?;
    perm::require(
        tx,
        user,
        Perm::CreateProject,
        &Target::Workspace(w.id.clone()),
    )?;
    let name = clean_name(&input.name, "Project name")?;
    let slug = match input.slug.as_deref() {
        Some(s) if !s.trim().is_empty() => check_slug(s.trim())?,
        _ => slugify(&name),
    };
    if tx
        .projects_for_workspace(&w.id)?
        .iter()
        .any(|p| p.slug == slug)
    {
        return Err(conflict(format!(
            "A project called '{slug}' already exists in this workspace."
        )));
    }
    let description = input.description.unwrap_or_default();
    if description.chars().count() > 10_000
        || description
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(MiniError::invalid(
            "description must be at most 10,000 characters and contain no other control characters.",
        ));
    }
    let status = input
        .status
        .as_deref()
        .map(ProjectStatus::parse)
        .transpose()?
        .unwrap_or(ProjectStatus::Active);
    let health = input.health.as_deref().map(ProjectHealth::parse).transpose()?;
    let target_date = input
        .target_date
        .as_deref()
        .map(crate::tasks::clean_due)
        .transpose()?
        .flatten();
    if let Some(lead_id) = input.lead_user_id.as_deref() {
        let active_member = tx
            .org_member(&w.org_id, lead_id)?
            .is_some_and(|m| m.status == MemberStatus::Active);
        let can_access_workspace = match tx.user_by_id(lead_id)? {
            Some(lead) => perm::can(
                tx,
                &lead,
                Perm::ViewWorkspace,
                &Target::Workspace(w.id.clone()),
            )?,
            None => false,
        };
        if !active_member || !can_access_workspace {
            return Err(MiniError::invalid(
                "leadUserId must identify an active member who can access this workspace.",
            ));
        }
    }
    let p = Project {
        id: new_id("prj"),
        workspace_id: w.id.clone(),
        org_id: w.org_id.clone(),
        slug,
        name,
        description: description.trim().to_owned(),
        status,
        target_date,
        lead_user_id: input.lead_user_id,
        health,
        created_at: now_ms(),
        created_by: user.id.clone(),
    };
    tx.insert_project(&p)?;
    tx.set_scope_member(
        MemberScope::Project,
        &p.id,
        &user.id,
        ProjectRole::Manager.as_str(),
    )?;
    audit(
        tx,
        Some(&w.org_id),
        Some(user),
        "project.create",
        "project",
        &p.id,
        json!({"name": p.name, "workspaceId": w.id, "projectId": p.id}),
    )?;
    Ok(p)
}

pub fn get_project(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let p = find_project(tx, id)?;
    perm::require(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?;
    let role = tx.scope_member_role(MemberScope::Project, &p.id, &user.id)?;
    Ok(json!({"project": project_json(&p, role)}))
}

pub fn patch_project(
    tx: &mut dyn Tx,
    user: &User,
    id: &str,
    patch: ProjectPatch,
) -> MiniResult<Value> {
    let mut p = find_project(tx, id)?;
    perm::require(
        tx,
        user,
        Perm::ManageProject,
        &Target::Project(p.id.clone()),
    )?;
    if let Some(n) = patch.name {
        p.name = clean_name(&n, "Project name")?;
    }
    if let Some(s) = patch.slug {
        let s = check_slug(&s)?;
        if tx
            .projects_for_workspace(&p.workspace_id)?
            .iter()
            .any(|o| o.slug == s && o.id != p.id)
        {
            return Err(conflict(format!("A project called '{s}' already exists.")));
        }
        p.slug = s;
    }
    if let Some(description) = patch.description {
        if description.chars().count() > 10_000
            || description
                .chars()
                .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
        {
            return Err(MiniError::invalid(
                "description must be at most 10,000 characters and contain no other control characters.",
            ));
        }
        p.description = description.trim().to_owned();
    }
    if let Some(status) = patch.status {
        p.status = ProjectStatus::parse(&status)?;
    }
    if let Some(target_date) = patch.target_date {
        p.target_date = target_date
            .map(|d| crate::tasks::clean_due(&d))
            .transpose()?
            .flatten();
    }
    if let Some(lead_user_id) = patch.lead_user_id {
        if let Some(lead_id) = &lead_user_id {
            let lead = tx.user_by_id(lead_id)?.ok_or_else(|| {
                MiniError::invalid(
                    "leadUserId must identify an active member who can access this project.",
                )
            })?;
            if !tx
                .org_member(&p.org_id, lead_id)?
                .is_some_and(|m| m.status == MemberStatus::Active)
                || !perm::can(tx, &lead, Perm::ViewProject, &Target::Project(p.id.clone()))?
            {
                return Err(MiniError::invalid(
                    "leadUserId must identify an active member who can access this project.",
                ));
            }
        }
        p.lead_user_id = lead_user_id;
    }
    if let Some(health) = patch.health {
        p.health = health.as_deref().map(ProjectHealth::parse).transpose()?;
    }
    tx.update_project(&p)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "project.update",
        "project",
        &p.id,
        json!({"name": p.name, "workspaceId": p.workspace_id, "projectId": p.id}),
    )?;
    get_project(tx, user, &p.id)
}

pub fn delete_project(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let p = find_project(tx, id)?;
    perm::require(
        tx,
        user,
        Perm::ManageWorkspace,
        &Target::Workspace(p.workspace_id.clone()),
    )?;
    withdraw_scope_listings(tx, ScopeKind::Project, &p.id, "Project deleted")?;
    tx.delete_app_config_scope("project", &p.id)?;
    tx.delete_project(&p.id)?;
    audit(
        tx,
        Some(&p.org_id),
        Some(user),
        "project.delete",
        "project",
        &p.id,
        json!({"name": p.name}),
    )?;
    Ok(json!({"ok": true}))
}
