//! Sharing an app with people of a workspace or project (docs/design/builder-share.md): who a listing is for, stopping, and the
//! inbox rows that tell people. The permissions are the listing's own (`packages`): naming people only ever makes a listing's
//! audience smaller, and an approver of the scope still lets it through.

use super::*;
use mini_contract::ScopeKind;
use std::collections::{HashMap, HashSet};

/// The most people one listing names. More than that is what "everyone in the workspace" is for.
pub const MAX_PEOPLE: usize = 50;

const SCOPED: [ScopeKind; 2] = [ScopeKind::Workspace, ScopeKind::Project];

fn target(kind: ScopeKind, id: Option<&str>) -> Target {
    Target::Scope(kind, id.map(String::from))
}

/// The people a listing asks to be for, checked: only in a workspace or project, each one able to see it now, without repeats
/// and without the person who shares (they always see their own). `None` stays everyone.
pub fn clean_people(tx: &mut Tx<'_>, user: &User, kind: ScopeKind, id: Option<&str>, people: Option<Vec<String>>) -> MiniResult<Option<Vec<String>>> {
    let Some(asked) = people else { return Ok(None) };
    if !SCOPED.contains(&kind) {
        return Err(MiniError::invalid("Only an app shared in a workspace or project can be for chosen people."));
    }
    let mut out: Vec<String> = Vec::new();
    for p in asked {
        let p = p.trim();
        if !p.is_empty() && p != user.id && !out.iter().any(|x| x == p) {
            out.push(p.to_string());
        }
    }
    if out.is_empty() {
        return Err(MiniError::invalid("Choose at least one person to share with."));
    }
    if out.len() > MAX_PEOPLE {
        return Err(MiniError::invalid(format!("Choose at most {MAX_PEOPLE} people, or share with everyone here.")));
    }
    for p in &out {
        let there = match tx.user_by_id(p)? {
            Some(u) => can_see(tx, &u, kind, id)?,
            None => false,
        };
        if !there {
            // one answer for someone elsewhere and for nobody, so it tells nothing about who has an account
            return Err(MiniError::invalid("Someone you chose is not in this workspace any more. Choose again.").with_detail(json!({"reason": "not_here", "userId": p})));
        }
    }
    out.sort();
    Ok(Some(out))
}

fn can_see(tx: &mut Tx<'_>, u: &User, kind: ScopeKind, id: Option<&str>) -> MiniResult<bool> {
    match kind {
        ScopeKind::Workspace => perm::can(tx, u, Perm::ViewWorkspace, &target(kind, id)),
        ScopeKind::Project => perm::can(tx, u, Perm::ViewProject, &target(kind, id)),
        _ => Ok(false),
    }
}

/// Whether the listing is for `user`, by its people alone: everyone, one of the people it names, or whoever asked for it.
pub fn is_for(l: &Listing, user: &str) -> bool {
    l.people.as_ref().is_none_or(|p| l.requested_by == user || p.iter().any(|x| x == user))
}

/// Keeps the approved listings that are for `user`. In one workspace or project, the listing approved last says who the app is
/// for: naming fewer people takes the app, older versions too, from the others, and sharing with everyone gives it to all.
pub fn keep_for(listings: &mut Vec<Listing>, user: &str) {
    if listings.iter().all(|l| l.people.is_none()) {
        return;
    }
    let mut last: HashMap<(String, Option<String>), (i64, bool)> = HashMap::new();
    for l in listings.iter().filter(|l| SCOPED.contains(&l.scope_kind)) {
        let at = l.decided_at.unwrap_or(l.requested_at);
        let e = last.entry((l.package_id.clone(), l.scope_id.clone())).or_insert((i64::MIN, true));
        if at >= e.0 {
            *e = (at, is_for(l, user));
        }
    }
    listings.retain(|l| !SCOPED.contains(&l.scope_kind) || last.get(&(l.package_id.clone(), l.scope_id.clone())).is_none_or(|x| x.1));
}

/// [`keep_for`] for one approved listing.
pub fn shown_to(tx: &mut Tx<'_>, user: &User, l: &Listing) -> MiniResult<bool> {
    if !SCOPED.contains(&l.scope_kind) {
        return Ok(true);
    }
    let mut all: Vec<Listing> = tx
        .listings_for_package(&l.package_id)?
        .into_iter()
        .filter(|x| x.status == ListingStatus::Approved && x.scope_kind == l.scope_kind && x.scope_id == l.scope_id)
        .collect();
    keep_for(&mut all, &user.id);
    Ok(all.iter().any(|x| x.id == l.id))
}

/// A new request by the same person for the same version takes the place of the one before it, so changing who an app is for
/// leaves one listing, not a pile of them.
pub fn replace_older(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<()> {
    for mut old in tx.listings_for_package(&l.package_id)? {
        let same = old.id != l.id && old.version == l.version && old.scope_kind == l.scope_kind && old.scope_id == l.scope_id && old.requested_by == l.requested_by;
        let live = old.status == ListingStatus::Pending || (old.status == ListingStatus::Approved && l.status == ListingStatus::Approved);
        if same && live && SCOPED.contains(&l.scope_kind) {
            old.status = ListingStatus::Withdrawn;
            old.decided_at = Some(now_ms());
            old.note = Some("Replaced by a newer choice of who it is for".into());
            tx.update_listing(&old)?;
        }
    }
    Ok(())
}

/// Whether a member may share this app alone, besides being let to share in the scope: it is their own, not another person's the
/// org also publishes, and the last answer an approver gave about it there was not a no. After a no, or a block, an approver
/// says yes first.
pub fn own_and_not_refused(tx: &mut Tx<'_>, user: &User, package_id: &str, kind: ScopeKind, scope: &str) -> MiniResult<bool> {
    if tx.package_by_id(package_id)?.is_none_or(|p| p.publisher_user_id != user.id) {
        return Ok(false);
    }
    Ok(!was_refused(tx, &user.id, package_id, kind, scope)?)
}

/// Whether the last answer that someone other than `asker` gave about this app in this place was a no.
pub fn was_refused(tx: &mut Tx<'_>, asker: &str, package_id: &str, kind: ScopeKind, scope: &str) -> MiniResult<bool> {
    let mut said: Vec<Listing> = tx
        .listings_for_package(package_id)?
        .into_iter()
        .filter(|l| l.scope_kind == kind && l.scope_id.as_deref() == Some(scope))
        .filter(|l| matches!(l.status, ListingStatus::Approved | ListingStatus::Rejected | ListingStatus::Blocked))
        .filter(|l| l.decided_by.as_deref().is_some_and(|by| by != asker))
        .collect();
    said.sort_by_key(|l| std::cmp::Reverse(l.decided_at));
    for l in said {
        // A version that did not pass the vibe check went back to be changed: no person said no.
        if l.status == ListingStatus::Rejected && vibe::answered_by_bot(tx, &l)?.is_some() {
            continue;
        }
        return Ok(l.status != ListingStatus::Approved);
    }
    Ok(false)
}

/// Tells the people an approved listing is for, once per app: someone who could already get it hears of new versions as updates.
pub fn tell_shared(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<()> {
    let (Some(org), Some(scope)) = (l.org_id.clone(), l.scope_id.clone()) else { return Ok(()) };
    if !SCOPED.contains(&l.scope_kind) || l.status != ListingStatus::Approved {
        return Ok(());
    }
    let mut before: Vec<Listing> = tx
        .listings_for_package(&l.package_id)?
        .into_iter()
        .filter(|x| x.id != l.id && x.status == ListingStatus::Approved && x.scope_kind == l.scope_kind && x.scope_id == l.scope_id)
        .collect();
    before.sort_by_key(|x| x.decided_at.unwrap_or(x.requested_at));
    let last = before.last();
    let who: Vec<String> = match &l.people {
        Some(p) => p.clone(),
        None => {
            let kind = if l.scope_kind == ScopeKind::Workspace { MemberScope::Workspace } else { MemberScope::Project };
            tx.scope_members(kind, &scope)?.into_iter().map(|m| m.user_id).collect()
        }
    };
    for person in who {
        if person == l.requested_by || last.is_some_and(|x| is_for(x, &person)) {
            continue;
        }
        tx.listing_notice_put(&org, &l.id, ListingNoticeKind::Shared, &person, &l.requested_by)?;
    }
    Ok(())
}

/// Tells those who can let a waiting listing through, and says who they are: the workspace's or project's own admins, or the organisation's when there are none.
pub fn tell_approvers(tx: &mut Tx<'_>, l: &Listing) -> MiniResult<Vec<String>> {
    let (Some(org), Some(scope)) = (l.org_id.clone(), l.scope_id.clone()) else { return Ok(Vec::new()) };
    let kind = match l.scope_kind {
        ScopeKind::Workspace => MemberScope::Workspace,
        ScopeKind::Project => MemberScope::Project,
        _ => return Ok(Vec::new()),
    };
    let mut near: HashSet<String> = tx.scope_members(kind, &scope)?.into_iter().map(|m| m.user_id).collect();
    near.remove(&l.requested_by);
    let mut told = Vec::new();
    for ids in [near.into_iter().collect::<Vec<_>>(), org_admins(tx, &org)?] {
        if !told.is_empty() {
            break;
        }
        for id in ids {
            let Some(u) = tx.user_by_id(&id)? else { continue };
            if id != l.requested_by && perm::can(tx, &u, Perm::Approve, &target(l.scope_kind, l.scope_id.as_deref()))? {
                tx.listing_notice_put(&org, &l.id, ListingNoticeKind::Review, &id, &l.requested_by)?;
                told.push(id);
            }
        }
    }
    Ok(told)
}

fn org_admins(tx: &mut Tx<'_>, org: &str) -> MiniResult<Vec<String>> {
    Ok(tx.org_members(org)?.into_iter()
        .filter(|(m, _)| m.status == MemberStatus::Active && matches!(m.role, OrgRole::Owner | OrgRole::Admin))
        .map(|(m, _)| m.user_id)
        .collect())
}

/// Tells whoever asked what came of it, when someone else decided.
pub fn tell_requester(tx: &mut Tx<'_>, l: &Listing, decider: &User) -> MiniResult<()> {
    match (&l.org_id, SCOPED.contains(&l.scope_kind) && l.requested_by != decider.id) {
        (Some(org), true) => tx.listing_notice_put(org, &l.id, ListingNoticeKind::Decided, &l.requested_by, &decider.id),
        _ => Ok(()),
    }
}

/// The reader's inbox rows about shared apps that still hold: the app can still be got, the request still waits, the answer still stands.
pub fn notices(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for (listing, mut row) in tx.listing_notices(org, &user.id)? {
        let Some(l) = tx.listing_by_id(&listing)? else { continue };
        let holds = match row["kind"].as_str().map(ListingNoticeKind::parse).transpose()? {
            Some(ListingNoticeKind::Shared) => packages::listing_visible(tx, user, &l)? && !app_keeping::is_retired(tx, Some(org), &l.package_id)?,
            // While the place's bot is checking it, there is nothing for a person to do yet.
            Some(ListingNoticeKind::Review) => l.status == ListingStatus::Pending && !vibe::bot_has_it(tx, &l)? && perm::can(tx, user, Perm::Approve, &target(l.scope_kind, l.scope_id.as_deref()))?,
            Some(ListingNoticeKind::Decided) => matches!(l.status, ListingStatus::Approved | ListingStatus::Rejected | ListingStatus::Blocked)
                && can_see(tx, user, l.scope_kind, l.scope_id.as_deref())?,
            None => false,
        };
        if !holds {
            continue;
        }
        let project = if l.scope_kind == ScopeKind::Project { l.scope_id.clone() } else { None };
        let workspace = match &project {
            Some(p) => tx.project_by_id(p)?.map(|p| p.workspace_id),
            None => l.scope_id.clone(),
        };
        row["title"] = json!(tx.package_by_id(&l.package_id)?.map(|p| p.name));
        row["body"] = json!(if row["kind"] == "app_decided" { l.note.clone().unwrap_or_default() } else { String::new() });
        // The bot's answer is not its owner's: the row says who really looked.
        if row["kind"] == "app_decided" {
            if let Some(bot) = vibe::answered_by_bot(tx, &l)? {
                row["sender"] = json!(bot);
            }
        }
        row["packageId"] = json!(l.package_id);
        row["version"] = json!(l.version);
        row["status"] = json!(l.status);
        row["workspaceId"] = json!(workspace);
        row["projectId"] = json!(project);
        out.push(row);
    }
    Ok(out)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopIn {
    pub scope_kind: String,
    #[serde(default)]
    pub scope_id: Option<String>,
}

/// `POST /packages/{id}/unshare`: takes back everything the caller listed of this app in one place, every version at once, so an
/// older version does not come back in the catalog when the newest is withdrawn. Copies people added stay with them.
pub fn stop(tx: &mut Tx<'_>, user: &User, package_id: &str, input: StopIn) -> MiniResult<Value> {
    let kind = crate::model::parse_scope(&input.scope_kind)?;
    let all: Vec<Listing> = tx
        .listings_for_package(package_id)?
        .into_iter()
        .filter(|l| l.scope_kind == kind && l.scope_id == input.scope_id && matches!(l.status, ListingStatus::Pending | ListingStatus::Approved))
        .collect();
    let (mine, others): (Vec<_>, Vec<_>) = all.into_iter().partition(|l| l.requested_by == user.id);
    if mine.is_empty() {
        return Err(MiniError::not_found("You are not sharing this app here."));
    }
    let withdrawn = mine.len();
    for l in mine {
        packages::withdraw(tx, user, &l.id)?;
    }
    // Someone else's share of the same app stands, and the caller is told: it is theirs, or an admin's, to end.
    let mut left = Vec::new();
    for l in others.iter().filter(|l| l.status == ListingStatus::Approved) {
        if packages::listing_visible(tx, user, l)? {
            left.push(user_brief(tx, &l.requested_by)?);
        }
    }
    Ok(json!({"withdrawn": withdrawn, "stillSharedBy": left}))
}
