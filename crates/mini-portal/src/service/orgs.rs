//! Organisations, members, offboarding, invites, workspaces and projects.

use super::*;
use crate::service::admin;
use mini_contract::ScopeKind;

pub const INVITE_TTL_DAYS_DEFAULT: i64 = 7;
pub const INVITE_TTL_DAYS_MAX: i64 = 30;

// ---------------------------------------------------------------- orgs

pub fn create_org(
    tx: &mut Tx<'_>,
    user: &User,
    name: &str,
    slug: Option<&str>,
    self_serve: bool,
) -> MiniResult<Org> {
    if !self_serve && !user.is_operator {
        return Err(MiniError::forbidden(
            "Only the portal operator can create organisations here.",
        ));
    }
    let name = clean_name(name, "Organisation name")?;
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
        shared_bots: None,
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
        title: None,
        manager_user_id: None,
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

pub fn list_my_orgs(tx: &mut Tx<'_>, user: &User) -> MiniResult<Value> {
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

pub fn get_org(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let role = tx
        .org_member(&org.id, &user.id)?
        .filter(|m| m.status == MemberStatus::Active)
        .map(|m| m.role);
    let mut v = org_json(&org, role);
    // whether colleagues see and assign each other's bots, and whether the org chose that or follows the portal's default
    v["sharedBots"] = json!(super::bots::shared(tx, &org)?);
    v["sharedBotsChoice"] = json!(org.shared_bots);
    Ok(json!({"org": v}))
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OrgPatch {
    pub name: Option<String>,
    pub slug: Option<String>,
    /// `null` removes the logo (or the colour); left out, it stays as it is.
    #[serde(default, deserialize_with = "double_option")]
    pub logo_svg: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub color: Option<Option<String>>,
    /// Colleagues see and assign each other's bots (`true`), or each person's bots are theirs alone (`false`); `null` follows
    /// the portal's default (`MINI_PORTAL_SHARED_BOTS`).
    #[serde(default, deserialize_with = "double_option")]
    pub shared_bots: Option<Option<bool>>,
}

pub fn patch_org(tx: &mut Tx<'_>, user: &User, key: &str, p: OrgPatch) -> MiniResult<Value> {
    let mut org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    if let Some(n) = p.name {
        org.name = clean_name(&n, "Organisation name")?;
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
    let sharing = p.shared_bots.filter(|s| *s != org.shared_bots);
    if let Some(s) = sharing {
        org.shared_bots = s;
    }
    tx.update_org(&org)?;
    let mut detail = json!({"name": org.name, "slug": org.slug});
    if sharing.is_some() {
        detail["sharedBots"] = json!(org.shared_bots);
    }
    audit(tx, Some(&org.id), Some(user), "org.update", "org", &org.id, detail)?;
    get_org(tx, user, &org.id)
}

// ---------------------------------------------------------------- members

use super::people::member_json;

/// A member as `user` may see them. A guest gets everybody's name, and an email and when they leave only for themself.
fn member_seen(m: &OrgMember, u: &User, user: &User, full: bool) -> Value {
    let mut v = member_json(m, u, full);
    if !full && u.id != user.id {
        v["email"] = json!("");
        v["offboardAt"] = Value::Null;
        v["transferTo"] = Value::Null;
    }
    v
}

pub fn get_member(tx: &mut Tx<'_>, user: &User, key: &str, member_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let full = user.is_operator || tx.org_member(&org.id, &user.id)?.is_some_and(|m| m.role != OrgRole::Guest);
    let missing = || MiniError::not_found("Member not found.");
    let m = tx.org_member(&org.id, member_id)?.filter(|m| m.status != MemberStatus::Removed).ok_or_else(missing)?;
    let u = tx.user_by_id(member_id)?.ok_or_else(missing)?;
    Ok(json!({"member": member_seen(&m, &u, user, full)}))
}

#[derive(Deserialize, Default)]
pub struct MembersQuery {
    q: Option<String>,
    role: Option<String>,
    status: Option<String>,
    limit: Option<usize>,
    cursor: Option<String>,
    /// `profile`: `q` also looks at titles and at what people can help with, for whoever may read those.
    within: Option<String>,
}

pub fn list_members(tx: &mut Tx<'_>, user: &User, key: &str, query: &MembersQuery) -> MiniResult<Value> {
    let MembersQuery { q, role, status, limit, cursor, within } = query;
    let (limit, cursor) = (*limit, cursor.as_deref());
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let role = role.as_deref()
        .filter(|r| !r.is_empty())
        .map(OrgRole::parse)
        .transpose()?;
    let status = status.as_deref()
        .filter(|s| !s.is_empty())
        .map(MemberStatus::parse)
        .transpose()?;
    let q = q.as_deref().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
    // A guest sees who is here, not how to reach them or how the company is organised (titles and reporting lines).
    let full = user.is_operator || tx.org_member(&org.id, &user.id)?.is_some_and(|m| m.role != OrgRole::Guest);
    let finder = match &q {
        Some(q) if full && within.as_deref() == Some("profile") => Some(super::profiles::Finder::new(tx, &org.id, q)?),
        _ => None,
    };
    let now = now_ms();
    // `status=removed` lists only people who can still be restored, each with when that ends.
    let removed_only = status == Some(MemberStatus::Removed);
    if cursor.is_some() && limit.is_none() {
        return Err(MiniError::invalid("A member cursor needs a page limit."));
    }
    if limit.is_some_and(|n| !(1..=200).contains(&n)) {
        return Err(MiniError::invalid("Member page limit must be between 1 and 200."));
    }
    let matches = |(m, u): &(OrgMember, User)| {
        (match status {
            Some(MemberStatus::Removed) => full && restore_window(m, now).is_some(),
            Some(s) => m.status == s,
            None => m.status != MemberStatus::Removed,
        }) && role.map(|r| m.role == r).unwrap_or(true)
            && match (&finder, &q) {
                (Some(f), _) => f.find(m, u).is_some(),
                (None, Some(q)) => u.name.to_lowercase().contains(q) || (full && u.email.contains(q.as_str())),
                (None, None) => true,
            }
    };
    // The unpaged form is kept for old clients. Paged requests scan bounded
    // batches in stable ID order; applying filters before selecting the next
    // cursor retains the legacy Unicode name matching and restore-window rules.
    let mut selected = Vec::new();
    let mut next = None;
    if let Some(limit) = limit {
        let mut after = cursor.unwrap_or("").to_owned();
        loop {
            let batch = tx.org_members_after(&org.id, &after, 200)?;
            let exhausted = batch.len() < 200;
            let Some((_, last)) = batch.last() else { break };
            after = last.id.clone();
            for pair in batch.into_iter().filter(&matches) {
                if selected.len() == limit {
                    next = selected.last().map(|(_, u): &(OrgMember, User)| u.id.clone());
                    break;
                }
                selected.push(pair);
            }
            if next.is_some() || exhausted { break; }
        }
    } else {
        selected = tx.org_members(&org.id)?.into_iter().filter(matches).collect();
    }
    let members: Vec<Value> = selected.into_iter()
        .map(|(m, u)| {
            let mut v = member_seen(&m, &u, user, full);
            if let Some(found) = finder.as_ref().and_then(|f| f.find(&m, &u)).flatten() {
                v["found"] = found.to_json();
            }
            if let Some((until, days)) = removed_only.then(|| restore_window(&m, now)).flatten() {
                v["removedAt"] = json!(m.offboard_at);
                v["restoreUntil"] = json!(until);
                v["daysLeft"] = json!(days);
            }
            v
        })
        .collect();
    if limit.is_some() {
        Ok(json!({"members": members, "nextCursor": next}))
    } else {
        Ok(json!({"members": members}))
    }
}

fn active_owner_count(tx: &mut Tx<'_>, org_id: &str) -> MiniResult<usize> {
    Ok(tx
        .org_members(org_id)?
        .iter()
        .filter(|(m, _)| m.role == OrgRole::Owner && m.status == MemberStatus::Active)
        .count())
}

pub(super) fn caller_is_owner(tx: &mut Tx<'_>, user: &User, org_id: &str) -> MiniResult<bool> {
    Ok(user.is_operator
        || tx
            .org_member(org_id, &user.id)?
            .map(|m| m.role == OrgRole::Owner && m.status == MemberStatus::Active)
            .unwrap_or(false))
}

/// Rules for taking an owner out of an org (offboarding, removal): only an owner (or the portal
/// operator) may do it, and the last active owner can never go.
fn guard_owner_removal(
    tx: &mut Tx<'_>,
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
    tx: &mut Tx<'_>,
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
        return Err(conflict("An organisation needs at least one owner."));
    }
    let old = m.role;
    m.role = role;
    tx.upsert_org_member(&m)?;
    super::project_access::clear_returned(tx, &org.id, member_id)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "member.role",
        "user",
        member_id,
        json!({"from": old, "to": role}),
    )?;
    // A role can be what let them see a project they lead (an admin sees every one).
    if role != old {
        for w in tx.workspaces_for_org(&org.id)? {
            super::people::drop_stale_leads(tx, Some(user), &w.id, None)?;
            super::messages::leave_unseen_channels(tx, &org.id, &w.id, member_id)?;
        }
    }
    let u = find_user(tx, member_id)?;
    // An open invite stands while whoever sent it may still send one like it. The operator may in every organization.
    if role != old && !u.is_operator {
        close_invites(tx, Some(user), &org.id, |i| i.created_by == u.id && (!role.is_admin() || (role != OrgRole::Owner && i.role == OrgRole::Owner)))?;
    }
    Ok(json!({"member": member_json(&m, &u, true)}))
}

/// Starts offboarding. With `at` in the past (or absent) the member is removed at once.
pub fn offboard(
    tx: &mut Tx<'_>,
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
                "transferTo must be an active member of this organisation.",
            ));
        }
    }
    let now = now_ms();
    // A time that has passed means now: the days to bring them back count from when they were removed.
    let at = at.unwrap_or(now).max(now);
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
    let u = find_user(tx, member_id)?;
    if at <= now {
        m = finalize_removal(tx, Some(user), m)?;
    } else {
        // Accepting an invite calls the offboarding off (`accept_invite`), so from here it takes one sent after this. The ones they
        // sent close now too, as in `finalize_removal`: they manage nobody from here on.
        close_invites(tx, Some(user), &org.id, |i| i.email == u.email || (i.created_by == u.id && !u.is_operator))?;
    }
    Ok(json!({"member": member_json(&m, &u, true)}))
}

pub fn remove_member(
    tx: &mut Tx<'_>,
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
    Ok(json!({"member": member_json(&m, &u, true)}))
}

/// An owner issues a one-time password-reset code for a member who forgot their password. The
/// owner hands the code over by another channel and the member redeems it with
/// `POST /auth/recover`, exactly like a server-console code. Nothing changes until it is redeemed.
///
/// Guards against using this to take over an account:
/// - only an active owner of this org (or the portal operator) may issue one;
/// - the member must be active here, not the caller, and not the portal operator;
/// - every other org the person is active in must also be owned by the caller, so an owner of one
///   org can never reach into another org's data through a shared account;
/// - the account must have a local password (identity-provider accounts reset there).
pub fn issue_member_password_reset(
    tx: &mut Tx<'_>,
    user: &User,
    key: &str,
    member_id: &str,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let target = guard_member_password_reset(tx, user, &org, member_id)?;
    let (code, expires_at) =
        crate::recovery::put_code(tx, member_id, crate::recovery::OWNER_TTL_MS)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "auth.recovery_issued",
        "user",
        member_id,
        json!({"channel": "org_owner"}),
    )?;
    Ok(json!({"code": code, "expiresAt": expires_at, "email": target.email}))
}

/// Whether `user` may reset this member's password as things stand now (`issue_member_password_reset`). Asked when the code
/// is made and again when it is used: a code does not outlast its issuer's right to hand it out.
pub(crate) fn guard_member_password_reset(tx: &mut Tx<'_>, user: &User, org: &Org, member_id: &str) -> MiniResult<User> {
    if !caller_is_owner(tx, user, &org.id)? {
        return Err(MiniError::forbidden(
            "Only an owner can reset a member's password.",
        ));
    }
    if member_id == user.id {
        return Err(MiniError::invalid(
            "Change your own password from Settings instead.",
        ));
    }
    tx.org_member(&org.id, member_id)?
        .filter(|m| m.status == MemberStatus::Active)
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    let target = find_user(tx, member_id)?;
    if target.is_operator {
        return Err(MiniError::forbidden(
            "The portal operator's password can only be reset from the server console.",
        ));
    }
    for (other, m) in tx.orgs_for_user(member_id)? {
        if other.id != org.id
            && m.status == MemberStatus::Active
            && !caller_is_owner(tx, user, &other.id)?
        {
            return Err(MiniError::forbidden(
                "This person also belongs to another organisation. Ask the portal operator to reset their password.",
            ));
        }
    }
    let has_local_password = tx
        .user_by_email(&target.email)?
        .is_some_and(|(_, hash)| hash.starts_with("$argon2"));
    if !has_local_password {
        return Err(MiniError::invalid(
            "This account signs in with an identity provider. Reset the password there.",
        ));
    }
    Ok(target)
}

/// How long after a removal the person can be brought back.
pub const RESTORE_WINDOW_DAYS: i64 = 30;
const DAY_MS: i64 = 86_400_000;

/// When a removed member can no longer be restored (ms); `None` when the row carries no removal time.
fn restore_until(m: &OrgMember) -> Option<i64> {
    m.offboard_at.map(|t| t.saturating_add(RESTORE_WINDOW_DAYS * DAY_MS))
}

/// A removed member inside the restore window: whole days left (at least 1) and the end of the window.
fn restore_window(m: &OrgMember, now: i64) -> Option<(i64, i64)> {
    let until = restore_until(m).filter(|u| *u > now)?;
    Some((until, ((until - now) + DAY_MS - 1) / DAY_MS))
}

/// `POST /orgs/{o}/members/{u}/restore`: brings back a removed member within `RESTORE_WINDOW_DAYS`, with the role they
/// had. Only the membership row returns: workspace and project seats, the reporting line, tokens and (revoked) devices
/// do not, so the person signs in again and is added back to what they need. Restoring an active member changes nothing.
pub fn restore_member(
    tx: &mut Tx<'_>,
    user: &User,
    key: &str,
    member_id: &str,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mut m = tx
        .org_member(&org.id, member_id)?
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    match m.status {
        MemberStatus::Active => {
            let u = find_user(tx, member_id)?;
            return Ok(json!({"member": member_json(&m, &u, true)}));
        }
        MemberStatus::Offboarding => {
            return Err(conflict("This person is still being offboarded, not removed yet.")
                .with_detail(json!({"code": "not_removed"})));
        }
        MemberStatus::Removed => {}
    }
    if m.role == OrgRole::Owner && !caller_is_owner(tx, user, &org.id)? {
        return Err(MiniError::forbidden("Only an owner can restore an owner."));
    }
    let now = now_ms();
    if restore_window(&m, now).is_none() {
        return Err(conflict(format!(
            "This person was removed more than {RESTORE_WINDOW_DAYS} days ago and can no longer be restored. Invite them again instead."
        ))
        .with_detail(json!({"code": "restore_window_passed", "removedAt": m.offboard_at, "restoreUntil": restore_until(&m)})));
    }
    let removed_at = m.offboard_at;
    m.status = MemberStatus::Active;
    m.offboard_at = None;
    m.transfer_to = None;
    tx.upsert_org_member(&m)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "member.restore",
        "user",
        member_id,
        json!({"role": m.role, "removedAt": removed_at}),
    )?;
    let u = find_user(tx, member_id)?;
    Ok(json!({"member": member_json(&m, &u, true)}))
}

/// `DELETE /orgs/{o}/members/{u}/offboard`: calls off a removal that was scheduled and has not happened yet. Nothing of theirs
/// was taken away meanwhile, so they are back where they were, with their places, devices and sign-ins.
pub fn call_off_offboarding(tx: &mut Tx<'_>, user: &User, key: &str, member_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mut m = tx.org_member(&org.id, member_id)?.ok_or_else(|| MiniError::not_found("Member not found."))?;
    if m.role == OrgRole::Owner && !caller_is_owner(tx, user, &org.id)? {
        return Err(MiniError::forbidden("Only an owner can keep an owner."));
    }
    match m.status {
        // Somebody else called it off first.
        MemberStatus::Active => {}
        MemberStatus::Removed => {
            return Err(conflict("They were already removed. You can restore them from Removed people.").with_detail(json!({"code": "already_removed"})));
        }
        MemberStatus::Offboarding => {
            let at = m.offboard_at;
            m.status = MemberStatus::Active;
            m.offboard_at = None;
            m.transfer_to = None;
            tx.upsert_org_member(&m)?;
            // Leads were kept while it was pending; now that they have permissions again, ask once more (`accept_invite`).
            for w in tx.workspaces_for_org(&org.id)? {
                super::people::drop_stale_leads(tx, Some(user), &w.id, None)?;
            }
            // An invitation sent to bring them back has nothing left to do.
            let u = find_user(tx, member_id)?;
            close_invites(tx, Some(user), &org.id, |i| i.email == u.email)?;
            audit(tx, Some(&org.id), Some(user), "member.restore", "user", member_id, json!({"role": m.role, "calledOff": at}))?;
        }
    }
    let u = find_user(tx, member_id)?;
    Ok(json!({"member": member_json(&m, &u, true)}))
}

/// Revokes the org's open invites that `which` picks; returns how many.
fn close_invites(tx: &mut Tx<'_>, actor: Option<&User>, org_id: &str, which: impl Fn(&Invite) -> bool) -> MiniResult<usize> {
    let now = now_ms();
    let mut closed = 0;
    for mut inv in tx.invites_for_org(org_id)? {
        if inv.state(now) != "pending" || !which(&inv) {
            continue;
        }
        inv.revoked_at = Some(now);
        tx.update_invite(&inv)?;
        audit(tx, Some(org_id), actor, "invite.revoke", "invite", &inv.id, json!({"email": inv.email}))?;
        closed += 1;
    }
    Ok(closed)
}

/// Final step of offboarding: memberships dropped, open invites to and from the person closed, work transferred, tokens
/// and devices revoked.
pub fn finalize_removal(
    tx: &mut Tx<'_>,
    actor: Option<&User>,
    mut m: OrgMember,
) -> MiniResult<OrgMember> {
    let now = now_ms();
    // Whoever was to take the work over may have left since the day was set. Then it goes the way it does with nobody named.
    if let Some(to) = m.transfer_to.clone() {
        if !tx.org_member(&m.org_id, &to)?.is_some_and(|x| x.status == MemberStatus::Active) {
            m.transfer_to = None;
        }
    }
    tx.remove_user_from_org_scopes(&m.org_id, &m.user_id)?;
    super::messages::leave_channels(tx, &m.org_id, &m.user_id)?;
    // Coming back, and whoever they had asked in, takes a new invite from someone who is here. The operator still manages
    // every organization, so what they sent stands.
    let leaver = find_user(tx, &m.user_id)?;
    let invites = close_invites(tx, actor, &m.org_id, |i| i.email == leaver.email || (i.created_by == leaver.id && !leaver.is_operator))?;
    // Pending submissions by the person leaving are withdrawn; their packages move to transferTo.
    let mut transferred = Vec::new();
    for mut l in tx.listings(None, Some(&m.org_id))? {
        if l.requested_by != m.user_id {
            continue;
        }
        if l.status == ListingStatus::Pending {
            l.status = ListingStatus::Withdrawn;
            l.decided_at = Some(now);
            l.note = Some("Requester left the organisation".into());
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
    super::people::leave_reporting_line(tx, actor, &mut m)?;
    m.status = MemberStatus::Removed;
    m.offboard_at = Some(m.offboard_at.unwrap_or(now).min(now));
    tx.upsert_org_member(&m)?;
    super::app_keeping::owner_left(tx, actor, &m.org_id, &leaver, m.transfer_to.as_deref())?;
    if !leaver.is_operator {
        super::project_shares::offerer_left(tx, actor, &m.org_id, &leaver.id)?;
    }
    for w in tx.workspaces_for_org(&m.org_id)? {
        super::people::drop_stale_leads(tx, actor, &w.id, None)?;
        // Nobody else can open what they kept for themselves, so it goes with them.
        tx.collab_delete_own(&w.id, Some(&m.user_id))?;
    }
    audit(
        tx,
        Some(&m.org_id),
        actor,
        "member.remove",
        "user",
        &m.user_id,
        json!({"tokensRevoked": tokens, "devicesRevoked": devices, "invitesRevoked": invites, "packagesTransferred": transferred, "transferTo": m.transfer_to}),
    )?;
    Ok(m)
}

/// Completes offboardings whose time has come. Run periodically by the server. Each row is read again before it is
/// finalized: finalizing one person moves their reports (who may be due in the same sweep) to a new manager.
pub fn process_due_offboarding(tx: &mut Tx<'_>, now: i64) -> MiniResult<usize> {
    let mut n = 0;
    for due in tx.offboarding_due(now)? {
        let Some(m) = tx.org_member(&due.org_id, &due.user_id)?.filter(|m| m.status == MemberStatus::Offboarding) else {
            continue;
        };
        finalize_removal(tx, None, m)?;
        n += 1;
    }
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
    /// Projects to join as `member`: each in one of `workspace_ids`, or one the inviter can see.
    #[serde(default)]
    pub project_ids: Vec<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub expires_in_days: Option<i64>,
    /// Optional client-generated key for one reviewed recipient operation.
    #[serde(default)]
    pub operation_id: Option<String>,
}
fn default_member() -> String {
    "member".into()
}

fn invite_json(tx: &mut Tx<'_>, i: &Invite) -> MiniResult<Value> {
    Ok(json!({
        "id": i.id, "orgId": i.org_id, "email": i.email, "role": i.role, "workspaceIds": i.workspace_ids, "projectIds": i.project_ids,
        "message": i.message, "createdBy": user_brief(tx, &i.created_by)?, "createdAt": i.created_at,
        "expiresAt": i.expires_at, "acceptedAt": i.accepted_at, "acceptedBy": i.accepted_by,
        "revokedAt": i.revoked_at, "status": i.state(now_ms()),
    }))
}

// A separate id namespace gives existing invite rows a durable operation lookup
// without storing client keys or invite codes. This id is not an access token.
fn invite_operation_row(org: &str, issuer: &str, operation: &str) -> MiniResult<String> {
    if !(16..=128).contains(&operation.len())
        || !operation.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err(MiniError::invalid("Invalid invitation operation ID."));
    }
    let scope = json!(["invite-create-v1", org, issuer, operation]);
    Ok(format!("inv_op_{}", hash_token(&scope.to_string())))
}

fn invite_receipt(tx: &mut Tx<'_>, inv: &Invite) -> MiniResult<Value> {
    Ok(json!({"invite": invite_json(tx, inv)?, "recovered": true}))
}

pub fn get_invite_operation(
    tx: &mut Tx<'_>,
    user: &User,
    key: &str,
    operation: &str,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let id = invite_operation_row(&org.id, &user.id, operation)?;
    let inv = tx
        .invite_by_id(&id)?
        .filter(|i| i.org_id == org.id && i.created_by == user.id)
        .ok_or_else(|| MiniError::not_found("Invitation operation not found."))?;
    invite_receipt(tx, &inv)
}

pub fn create_invite(
    tx: &mut Tx<'_>,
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
    let (ws_ids, project_ids) = invite_targets(tx, user, &org.id, input.workspace_ids, input.project_ids)?;
    let message = input
        .message
        .map(|m| m.trim().chars().take(2000).collect::<String>())
        .filter(|m| !m.is_empty());
    let days = input
        .expires_in_days
        .unwrap_or(INVITE_TTL_DAYS_DEFAULT)
        .clamp(1, INVITE_TTL_DAYS_MAX);
    let id = match input.operation_id {
        Some(operation) => {
            let id = invite_operation_row(&org.id, &user.id, &operation)?;
            if let Some(existing) = tx.invite_by_id(&id)? {
                if existing.org_id != org.id
                    || existing.created_by != user.id
                    || existing.email != email
                    || existing.role != role
                    || existing.workspace_ids != ws_ids
                    || existing.project_ids != project_ids
                    || existing.message != message
                    || existing.expires_at - existing.created_at != days * 24 * 3600 * 1000
                {
                    return Err(conflict("This invitation operation already has different details."));
                }
                return invite_receipt(tx, &existing);
            }
            id
        }
        None => new_id("inv"),
    };
    require_invitable_email(tx, &org.id, &email)?;
    let now = now_ms();
    let inv = Invite {
        id,
        org_id: org.id.clone(),
        email,
        role,
        workspace_ids: ws_ids,
        project_ids,
        message,
        created_by: user.id.clone(),
        created_at: now,
        expires_at: now + days * 24 * 3600 * 1000,
        accepted_at: None,
        accepted_by: None,
        revoked_at: None,
    };
    issue_invite(tx, user, &inv, public_url)
}

fn invite_targets(
    tx: &mut Tx<'_>, user: &User, org_id: &str, workspaces: Vec<String>, projects: Vec<String>,
) -> MiniResult<(Vec<String>, Vec<String>)> {
    let mut ws_ids = Vec::new();
    for w in workspaces {
        let ws = tx.workspace_by_id(&w)?.filter(|ws| ws.org_id == org_id);
        let ws = ws.ok_or_else(|| {
            MiniError::invalid(format!("Workspace {w} is not in this organisation."))
        })?;
        if !ws_ids.contains(&ws.id) {
            ws_ids.push(ws.id);
        }
    }
    let mut project_ids = Vec::new();
    for id in projects {
        let p = tx.project_by_id(&id)?.filter(|p| p.org_id == org_id);
        let ok = match &p {
            Some(p) => ws_ids.contains(&p.workspace_id) || perm::can(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?,
            None => false,
        };
        let p = p.filter(|_| ok).ok_or_else(|| MiniError::invalid(format!("Project {id} is not in this organisation.")))?;
        if !project_ids.contains(&p.id) {
            project_ids.push(p.id);
        }
    }
    Ok((ws_ids, project_ids))
}

fn require_invitable_email(tx: &mut Tx<'_>, org_id: &str, email: &str) -> MiniResult<()> {
    if let Some((u, _)) = tx.user_by_email(email)? {
        if tx
            .org_member(org_id, &u.id)?
            .map(|m| m.status == MemberStatus::Active)
            .unwrap_or(false)
        {
            return Err(conflict(format!("{email} is already a member.")));
        }
    }
    Ok(())
}

fn issue_invite(tx: &mut Tx<'_>, user: &User, inv: &Invite, public_url: Option<&str>) -> MiniResult<Value> {
    let raw = random_token();
    tx.insert_invite(inv, &hash_token(&raw))?;
    audit(
        tx,
        Some(&inv.org_id),
        Some(user),
        "invite.create",
        "invite",
        &inv.id,
        json!({"email": inv.email, "role": inv.role, "workspaceIds": inv.workspace_ids, "projectIds": inv.project_ids}),
    )?;
    let url = public_url.and_then(crate::invite_public_origin).map(|origin| format!("{origin}/invite/{raw}"));
    Ok(json!({"invite": invite_json(tx, inv)?, "token": raw, "url": url}))
}

/// Only the original issuer can replace a recoverable invite. Every prior invite has at most
/// one deterministic child; the child can in turn be replaced if its own reply is lost.
fn invite_replacement_ids(
    tx: &mut Tx<'_>, user: &User, key: &str, id: &str,
) -> MiniResult<(Invite, String)> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let suffix = id.strip_prefix("inv_op_").or_else(|| id.strip_prefix("inv_replacement_"));
    if !suffix.is_some_and(|key| key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Err(MiniError::not_found("Recoverable invitation not found."));
    }
    let prior = tx.invite_by_id(id)?
        .filter(|i| i.org_id == org.id && i.created_by == user.id)
        .ok_or_else(|| MiniError::not_found("Recoverable invitation not found."))?;
    let scope = json!(["invite-replacement-v1", org.id, user.id, prior.id]);
    Ok((prior, format!("inv_replacement_{}", hash_token(&scope.to_string()))))
}

pub fn get_invite_replacement(
    tx: &mut Tx<'_>, user: &User, key: &str, prior_id: &str,
) -> MiniResult<Value> {
    let (prior, id) = invite_replacement_ids(tx, user, key, prior_id)?;
    let replacement = tx.invite_by_id(&id)?
        .filter(|i| i.org_id == prior.org_id && i.created_by == user.id)
        .ok_or_else(|| MiniError::not_found("Invitation replacement not found."))?;
    invite_receipt(tx, &replacement)
}

pub fn replace_invite(
    tx: &mut Tx<'_>, user: &User, key: &str, prior_id: &str, public_url: Option<&str>,
) -> MiniResult<Value> {
    let (prior, id) = invite_replacement_ids(tx, user, key, prior_id)?;
    if let Some(existing) = tx.invite_by_id(&id)? {
        if existing.org_id != prior.org_id || existing.created_by != user.id {
            return Err(conflict("The replacement cannot be verified."));
        }
        return invite_receipt(tx, &existing);
    }
    let now = now_ms();
    if prior.state(now) != "pending" {
        return Err(conflict("Only a pending invitation can be replaced."));
    }
    if prior.role == OrgRole::Owner && !caller_is_owner(tx, user, &prior.org_id)? {
        return Err(MiniError::forbidden("Only an owner can invite another owner."));
    }
    require_invitable_email(tx, &prior.org_id, &prior.email)?;
    // Do not silently drop a deleted or no-longer-visible scope while issuing new access.
    invite_targets(tx, user, &prior.org_id, prior.workspace_ids.clone(), prior.project_ids.clone())?;
    let replacement = Invite { id, created_at: now, ..prior };
    // Both mutations and their audit entries commit in the same write transaction.
    revoke_invite(tx, user, key, prior_id)?;
    issue_invite(tx, user, &replacement, public_url)
}

pub fn list_invites(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for i in tx.invites_for_org(&org.id)? {
        out.push(invite_json(tx, &i)?);
    }
    Ok(json!({"invites": out}))
}

pub fn revoke_invite(tx: &mut Tx<'_>, user: &User, key: &str, id: &str) -> MiniResult<Value> {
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

/// No auth: what the invite page shows before signing in (PM1 step 1). An invite that can no longer be used has only its
/// state and expiry; `org` is then a stand-in, since every Mini reads an answer without an org's id and name as an
/// unknown link and would not say what became of it.
pub fn preview_invite(tx: &mut Tx<'_>, token: &str) -> MiniResult<Value> {
    let inv = tx
        .invite_by_token_hash(&hash_token(token))?
        .ok_or_else(|| MiniError::not_found("This invite link is not valid."))?;
    let status = inv.state(now_ms());
    if status != "pending" {
        return Ok(json!({
            "org": {"id": "org", "name": "your team", "slug": "", "logoSvg": null, "color": null},
            "inviter": null, "email": "", "role": OrgRole::Member, "message": null, "workspaces": [], "projects": [],
            "expiresAt": inv.expires_at, "status": status,
        }));
    }
    let org = tx
        .org_by_id(&inv.org_id)?
        .ok_or_else(|| MiniError::not_found("Organisation not found."))?;
    let inviter = tx.user_by_id(&inv.created_by)?;
    let mut workspaces = Vec::new();
    for w in &inv.workspace_ids {
        if let Some(ws) = tx.workspace_by_id(w)? {
            workspaces.push(json!({"id": ws.id, "name": ws.name}));
        }
    }
    let mut projects = Vec::new();
    for p in &inv.project_ids {
        if let Some(p) = tx.project_by_id(p)? {
            projects.push(json!({"id": p.id, "name": p.name, "workspaceId": p.workspace_id}));
        }
    }
    Ok(json!({
        "org": {"id": org.id, "name": org.name, "slug": org.slug, "logoSvg": org.logo_svg, "color": org.color},
        // A guest is told who invited them by name, as everywhere else (`guest_view`).
        "inviter": inviter.map(|u| json!({"name": u.name, "email": if inv.role == OrgRole::Guest { "" } else { u.email.as_str() }})),
        "email": inv.email, "role": inv.role, "message": inv.message, "workspaces": workspaces, "projects": projects,
        "expiresAt": inv.expires_at, "status": status,
    }))
}

/// Why an invite that is not pending cannot be used. An expired one says who to ask; it names no team or person,
/// so the refusal tells the holder nothing the link did not already.
pub fn unusable_invite(state: &str) -> MiniError {
    match state {
        "expired" => MiniError::invalid("This invite has expired. Ask the person who invited you to send a new one."),
        s => MiniError::invalid(format!("This invite is {s}.")),
    }
}

pub fn accept_invite(tx: &mut Tx<'_>, user: &User, token: &str) -> MiniResult<Value> {
    let mut inv = tx
        .invite_by_token_hash(&hash_token(token))?
        .ok_or_else(|| MiniError::not_found("This invite link is not valid."))?;
    let now = now_ms();
    // The same person replaying their own accepted link (a retry after a dropped connection, a second click)
    // gets the same answer as the first time, as long as they are still a member. Anyone else, or a member
    // who has since been removed, cannot use a spent link.
    let replay = inv.state(now) == "accepted"
        && inv.accepted_by.as_deref() == Some(user.id.as_str())
        && tx.org_member(&inv.org_id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active);
    match inv.state(now) {
        "pending" => {}
        _ if replay => {}
        s => return Err(unusable_invite(s)),
    }
    if inv.email != user.email {
        return Err(MiniError::forbidden(format!(
            "This invite was sent to {}. Sign in with that account to accept it.",
            inv.email
        )));
    }
    let org = tx
        .org_by_id(&inv.org_id)?
        .ok_or_else(|| MiniError::not_found("Organisation not found."))?;
    let mut came_back = false;
    let member = match tx.org_member(&org.id, &user.id)? {
        Some(m) if m.status == MemberStatus::Active => m,
        // Coming back before a scheduled offboarding is final calls it off; their row (role, title, manager) stays.
        Some(mut m) if m.status == MemberStatus::Offboarding => {
            m.status = MemberStatus::Active;
            m.offboard_at = None;
            m.transfer_to = None;
            tx.upsert_org_member(&m)?;
            came_back = true;
            m
        }
        _ => {
            let m = OrgMember {
                org_id: org.id.clone(),
                user_id: user.id.clone(),
                role: inv.role,
                status: MemberStatus::Active,
                joined_at: now,
                offboard_at: None,
                transfer_to: None,
                title: None,
                manager_user_id: None,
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
        if replay && !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))? {
            continue;
        }
        if !replay
            && tx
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
    let mut projects = Vec::new();
    for p in &inv.project_ids {
        let Some(p) = tx.project_by_id(p)?.filter(|p| p.org_id == org.id) else {
            continue;
        };
        if replay && !perm::can(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))? {
            continue;
        }
        if !replay && tx.scope_member_role(MemberScope::Project, &p.id, &user.id)?.is_none() {
            tx.set_scope_member(MemberScope::Project, &p.id, &user.id, ProjectRole::Member.as_str())?;
        }
        projects.push(json!({"id": p.id, "name": p.name, "workspaceId": p.workspace_id}));
    }
    // Leads were kept while the offboarding was pending; now that they have permissions again, ask once more.
    if came_back {
        for w in tx.workspaces_for_org(&org.id)? {
            super::people::drop_stale_leads(tx, Some(user), &w.id, None)?;
        }
    }
    if !replay {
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
    }
    // A workspace deleted since the invite went out is not one of `workspaces`: asking for its apps would refuse the whole invite.
    let first_ws = workspaces.first().and_then(|w| w["id"].as_str());
    let installs = admin::effective_template(tx, user, &org.id, first_ws)?;
    Ok(json!({
        "org": org_json(&org, Some(member.role)),
        "membership": {"role": member.role, "status": member.status, "joinedAt": member.joined_at},
        "workspaces": workspaces,
        "projects": projects,
        "installs": installs["items"].clone(),
    }))
}

// ---------------------------------------------------------------- workspaces

fn ws_json(w: &Workspace, role: Option<String>) -> Value {
    json!({"id": w.id, "orgId": w.org_id, "slug": w.slug, "name": w.name, "description": w.description,
           "leadUserId": w.lead_user_id, "createdAt": w.created_at, "createdBy": w.created_by, "role": role})
}

pub fn find_ws(tx: &mut Tx<'_>, id: &str) -> MiniResult<Workspace> {
    tx.workspace_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Workspace not found."))
}
pub fn find_project(tx: &mut Tx<'_>, id: &str) -> MiniResult<Project> {
    tx.project_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Project not found."))
}

pub fn list_workspaces(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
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
    tx: &mut Tx<'_>,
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
        description: String::new(),
        lead_user_id: None,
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
    super::profiles::bring_hours(tx, &w.id, &user.id)?;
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

pub fn get_workspace(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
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
#[serde(rename_all = "camelCase")]
pub struct WorkspacePatch {
    pub name: Option<String>,
    pub slug: Option<String>,
    pub description: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub lead_user_id: Option<Option<String>>,
    /// What the sender saw in the fields it changes ([`super::still_as_shown`]).
    #[serde(default)]
    pub base: Option<Value>,
}

pub const WS_DESCRIPTION_MAX: usize = 2000;

pub use super::projects::{
    create_project, create_project_with_metadata, delete_project, get_project, list_projects,
    patch_project, ProjectCreateIn, ProjectPatch,
};
use super::projects::list_projects_inner;

pub fn patch_workspace(tx: &mut Tx<'_>, user: &User, id: &str, mut p: WorkspacePatch) -> MiniResult<Value> {
    let mut w = find_ws(tx, id)?;
    perm::require(
        tx,
        user,
        Perm::ManageWorkspace,
        &Target::Workspace(w.id.clone()),
    )?;
    let description = super::merge_text(p.base.as_ref(), "description", &mut p.description, &w.description);
    super::still_as_shown(p.base.as_ref(), "this workspace", [
        ("name", p.name.as_ref().map(|v| json!(v.trim())), json!(w.name)),
        ("description", description, json!(w.description)),
        ("leadUserId", p.lead_user_id.as_ref().map(|v| json!(v)), json!(w.lead_user_id)),
    ])?;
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
    if let Some(d) = p.description {
        let d = d.trim();
        if d.chars().count() > WS_DESCRIPTION_MAX || d.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t')) {
            return Err(MiniError::invalid(format!(
                "A description is at most {WS_DESCRIPTION_MAX} characters."
            )));
        }
        w.description = d.to_string();
    }
    if let Some(lead) = p.lead_user_id {
        let lead = lead.filter(|l| !l.trim().is_empty());
        if let Some(l) = &lead {
            let active = tx.org_member(&w.org_id, l)?.is_some_and(|m| m.status == MemberStatus::Active);
            if !active || tx.scope_member_role(MemberScope::Workspace, &w.id, l)?.is_none() {
                return Err(MiniError::invalid("The lead must be a member of this workspace."));
            }
        }
        w.lead_user_id = lead;
    }
    tx.update_workspace(&w)?;
    audit(
        tx,
        Some(&w.org_id),
        Some(user),
        "workspace.update",
        "workspace",
        &w.id,
        json!({"name": w.name, "workspaceId": w.id, "leadUserId": w.lead_user_id}),
    )?;
    get_workspace(tx, user, &w.id)
}

pub(super) fn withdraw_scope_listings(
    tx: &mut Tx<'_>,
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

pub fn delete_workspace(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let w = find_ws(tx, id)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(w.org_id.clone()))?;
    super::project_shares::workspace_going(tx, user, &w.id)?;
    for p in tx.projects_for_workspace(&w.id)? {
        withdraw_scope_listings(tx, ScopeKind::Project, &p.id, "Project deleted")?;
    }
    withdraw_scope_listings(tx, ScopeKind::Workspace, &w.id, "Workspace deleted")?;
    tx.delete_templates_for_scope(ScopeKind::Workspace, &w.id)?;
    for p in tx.projects_for_workspace(&w.id)? {
        tx.delete_app_config_scope("project", &p.id)?;
        tx.collab_delete_scope("project", &p.id)?;
        tx.conversations_delete_scope(&ConversationScope::Project { workspace: w.id.clone(), project: p.id.clone() })?;
    }
    tx.delete_app_config_scope("workspace", &w.id)?;
    tx.collab_delete_scope("workspace", &w.id)?;
    tx.collab_delete_own(&w.id, None)?;
    tx.conversations_delete_scope(&ConversationScope::Workspace(w.id.clone()))?;
    tx.revoke_snapshots_of_workspace(&w.id, now_ms(), &user.id)?;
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
    /// The role they had when this was chosen, null for somebody who was not here (`still_their_role`).
    #[serde(default, deserialize_with = "super::double_option")]
    pub from: Option<Option<String>>,
}
#[derive(Debug, Deserialize)]
pub struct MemberOut {
    pub from: Option<String>,
}
#[derive(Debug, Deserialize)]
pub struct MembersIn {
    pub members: Vec<MemberIn>,
}

pub fn scope_members(
    tx: &mut Tx<'_>,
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
    let kind = if scope == MemberScope::Workspace { ScopeKind::Workspace } else { ScopeKind::Project };
    Ok(json!({"members": members_json(tx, scope, id)?, "mayShareAlone": perm::may_share_alone(tx, user, kind, id)?}))
}

/// The members of a workspace or project. Someone who is in a project through another workspace that takes part in it
/// also says which one (`fromWorkspace`).
fn members_json(tx: &mut Tx<'_>, scope: MemberScope, id: &str) -> MiniResult<Vec<Value>> {
    let from = match scope {
        MemberScope::Project => super::project_shares::sources(tx, id)?,
        MemberScope::Workspace => Default::default(),
    };
    let mut out = Vec::new();
    for m in tx.scope_members(scope, id)? {
        let workspace = from.get(&m.user_id).cloned();
        let mut v = json!(m);
        if let Some(w) = workspace {
            v["fromWorkspace"] = json!(w);
        }
        out.push(v);
    }
    Ok(out)
}

/// A workspace or project whose members are being changed, after checking the caller may change them.
struct Staffing {
    scope: MemberScope,
    id: String,
    org_id: String,
    workspace_id: String,
}

impl Staffing {
    fn open(tx: &mut Tx<'_>, user: &User, scope: MemberScope, id: &str) -> MiniResult<Self> {
        let (org_id, workspace_id, target, manage) = match scope {
            MemberScope::Workspace => {
                let w = find_ws(tx, id)?;
                (w.org_id, w.id.clone(), Target::Workspace(w.id), Perm::ManageWorkspace)
            }
            MemberScope::Project => {
                let p = find_project(tx, id)?;
                (p.org_id, p.workspace_id, Target::Project(p.id), Perm::ManageProject)
            }
        };
        perm::require(tx, user, manage, &target)?;
        Ok(Self { scope, id: id.to_string(), org_id, workspace_id })
    }

    fn check(&self, tx: &mut Tx<'_>, m: &MemberIn) -> MiniResult<()> {
        match self.scope {
            MemberScope::Workspace => WsRole::parse(&m.role).map(|_| ())?,
            MemberScope::Project => ProjectRole::parse(&m.role).map(|_| ())?,
        }
        let active = tx
            .org_member(&self.org_id, &m.user_id)?
            .is_some_and(|om| om.status == MemberStatus::Active);
        if !active {
            return Err(MiniError::invalid(format!(
                "{} is not an active member of the organisation.",
                m.user_id
            )));
        }
        Ok(())
    }

    fn audit(&self, tx: &mut Tx<'_>, user: &User, mut detail: Value) -> MiniResult<()> {
        // the workspace a project's member change belongs to travels with its event (events.rs)
        detail["workspaceId"] = json!(self.workspace_id);
        let kind = match self.scope {
            MemberScope::Workspace => "workspace",
            MemberScope::Project => "project",
        };
        audit(tx, Some(&self.org_id), Some(user), &format!("{kind}.members"), kind, &self.id, detail)
    }

    /// Clears the leads that the people who `left` no longer qualify for, tells those who lost sight of the scope why,
    /// and answers with the member list.
    fn done(&self, tx: &mut Tx<'_>, user: &User, left: &[String], granted: &[&str]) -> MiniResult<Value> {
        for member in granted {
            super::project_access::clear_returned(tx, &self.org_id, member)?;
        }
        if !left.is_empty() {
            let project = (self.scope == MemberScope::Project).then_some((self.id.as_str(), left));
            super::people::drop_stale_leads(tx, Some(user), &self.workspace_id, project)?;
        }
        for member in left {
            super::project_access::note_removal(tx, Some(user), self.scope, &self.id, member, "members")?;
            if self.scope == MemberScope::Workspace {
                super::project_shares::person_left(tx, Some(user), &self.id, member)?;
            }
            super::messages::leave_unseen_channels(tx, &self.org_id, &self.workspace_id, member)?;
        }
        Ok(json!({"members": members_json(tx, self.scope, &self.id)?}))
    }
}

/// `PUT …/members`: replaces the whole list.
pub fn put_scope_members(
    tx: &mut Tx<'_>,
    user: &User,
    scope: MemberScope,
    id: &str,
    input: MembersIn,
) -> MiniResult<Value> {
    let s = Staffing::open(tx, user, scope, id)?;
    let mut seen = std::collections::HashSet::new();
    for m in &input.members {
        s.check(tx, m)?;
        if !seen.insert(m.user_id.clone()) {
            return Err(MiniError::invalid(format!(
                "{} is listed twice.",
                m.user_id
            )));
        }
    }
    let before = tx.scope_members(scope, id)?;
    if scope == MemberScope::Project {
        // people another workspace chose stay as they are: a list that drops or changes one of them is refused
        for m in &before {
            if !input.members.iter().any(|n| n.user_id == m.user_id && n.role == m.role) {
                super::project_shares::refuse_others_people(tx, id, &m.user_id)?;
            }
        }
    }
    let left: Vec<String> = before.into_iter().map(|m| m.user_id).filter(|u| !seen.contains(u)).collect();
    tx.clear_scope_members(scope, id)?;
    for m in &input.members {
        tx.set_scope_member(scope, id, &m.user_id, &m.role)?;
    }
    if scope == MemberScope::Workspace {
        for m in &input.members {
            super::profiles::bring_hours(tx, id, &m.user_id)?;
        }
    }
    // Check missing recipients only after the replacement is complete, so a
    // teammate retained on the list does not temporarily lose coverage.
    for member in &left {
        tx.reconcile_review_coverage_access(crate::store::review_coverage::CoverageScope::member(scope, id), member)?;
    }
    s.audit(tx, user, json!({"count": input.members.len()}))?;
    let granted: Vec<&str> = input.members.iter().map(|m| m.user_id.as_str()).collect();
    s.done(tx, user, &left, &granted)
}

/// `POST …/members {userId, role}`: adds one person, or changes their role. Asking for what is already there changes nothing.
pub fn add_scope_member(
    tx: &mut Tx<'_>,
    user: &User,
    scope: MemberScope,
    id: &str,
    input: MemberIn,
) -> MiniResult<Value> {
    let s = Staffing::open(tx, user, scope, id)?;
    s.check(tx, &input)?;
    let current = tx.scope_member_role(scope, id, &input.user_id)?;
    super::still_their_role(input.from.as_ref().map(|r| r.as_deref()), current.as_deref())?;
    if current.as_deref() != Some(input.role.as_str()) {
        if scope == MemberScope::Project {
            super::project_shares::refuse_others_people(tx, id, &input.user_id)?;
        }
        tx.set_scope_member(scope, id, &input.user_id, &input.role)?;
        if scope == MemberScope::Workspace {
            super::profiles::bring_hours(tx, id, &input.user_id)?;
        }
        s.audit(tx, user, json!({"userId": input.user_id, "role": input.role, "from": current}))?;
    }
    s.done(tx, user, &[], &[input.user_id.as_str()])
}

/// `DELETE …/members/{user}`: removes one person. Removing someone who is not there changes nothing.
pub fn remove_scope_member(
    tx: &mut Tx<'_>,
    user: &User,
    scope: MemberScope,
    id: &str,
    member_id: &str,
    from: Option<&str>,
) -> MiniResult<Value> {
    let s = Staffing::open(tx, user, scope, id)?;
    let Some(current) = tx.scope_member_role(scope, id, member_id)? else {
        return s.done(tx, user, &[], &[]);
    };
    super::still_their_role(from.map(Some), Some(&current))?;
    if scope == MemberScope::Project {
        super::project_shares::refuse_others_people(tx, id, member_id)?;
    }
    tx.remove_scope_member(scope, id, member_id)?;
    s.audit(tx, user, json!({"userId": member_id, "role": null, "from": current}))?;
    s.done(tx, user, &[member_id.to_string()], &[])
}
