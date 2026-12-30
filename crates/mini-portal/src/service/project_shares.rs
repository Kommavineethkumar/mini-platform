//! One project shared between two workspaces of an organisation (docs/PORTAL_API.md § Projects shared between workspaces).
//!
//! The project stays where it is. Someone who manages it offers it to a person who looks after another workspace; that
//! person picks which of their workspaces takes part and which of its people. Each of those people becomes an ordinary
//! direct member of this one project, so every permission check, room, event and removal works as it does for any project
//! member, and nothing else of the owning workspace opens for them.
//!
//! Who decides what:
//! * the owning side (`ManageProject`) offers, sets the level (edit or view) and can stop sharing. It cannot add, change
//!   or remove the other workspace's people ([`refuse_others_people`]);
//! * the other side (`ManageWorkspace` there) chooses its own people, up to that level, and can stop taking part;
//! * someone taking part can always leave.
//!
//! Privacy: an offer names a person, never a workspace, and nothing answers whether they look after one, so a workspace
//! somebody cannot see is never confirmed to them. The other workspace's name is told to the project once it takes part.
//! Someone who leaves their workspace leaves the projects they were in through it ([`person_left`]).

use super::*;
use crate::service::orgs::{find_project, find_ws};
use crate::store::project_shares::{ProjectShare, SharePerson};

const NOTE_MAX: usize = 300;
/// Open offers and active shares one project can have.
const SHARES_MAX: usize = 10;
/// People one workspace can bring into a project.
const PEOPLE_MAX: usize = 100;
/// How long a declined offer still shows to the people who made it.
const DECLINED_SHOWN_MS: i64 = 14 * 24 * 60 * 60 * 1000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferIn {
    pub user_id: String,
    /// `member` (edit) or `viewer` (view).
    pub role: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptIn {
    pub workspace_id: String,
    pub people: Vec<PersonPick>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonPick {
    pub user_id: String,
    /// The share's own level when left out.
    #[serde(default)]
    pub role: Option<String>,
}

#[derive(Deserialize)]
pub struct PersonIn {
    #[serde(default)]
    pub role: Option<String>,
}

#[derive(Deserialize)]
pub struct LevelIn {
    pub role: String,
}

fn level(role: &str) -> MiniResult<&'static str> {
    match role {
        "member" => Ok("member"),
        "viewer" => Ok("viewer"),
        _ => Err(MiniError::invalid("Choose whether the other workspace can edit or view.").with_detail(json!({"field": "role"}))),
    }
}

/// The role someone gets: what was picked for them, never above the share's level.
fn capped(share: &ProjectShare, picked: Option<&str>) -> MiniResult<&'static str> {
    let picked = level(picked.unwrap_or(&share.role))?;
    if share.role == "viewer" && picked != "viewer" {
        return Err(MiniError::invalid("This project is shared to view only.").with_detail(json!({"field": "role"})));
    }
    Ok(picked)
}

fn not_found() -> MiniError {
    MiniError::not_found("This shared project was not found.")
}

fn active_member(tx: &mut Tx<'_>, org: &str, user: &str) -> MiniResult<bool> {
    Ok(tx.org_member(org, user)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest))
}

/// Whether whoever offered the project could still offer it now.
fn offer_stands(tx: &mut Tx<'_>, s: &ProjectShare) -> MiniResult<bool> {
    let Some(by) = tx.user_by_id(&s.offered_by)? else { return Ok(false) };
    Ok((by.is_operator || active_member(tx, &s.org_id, &by.id)?) && perm::can(tx, &by, Perm::ManageProject, &Target::Project(s.project_id.clone()))?)
}

/// The offers waiting for `user`, from people who could still make them.
fn offers_to(tx: &mut Tx<'_>, org: &str, user: &str) -> MiniResult<Vec<ProjectShare>> {
    let mut out = Vec::new();
    for s in tx.project_share_offers_to(org, user)? {
        if offer_stands(tx, &s)? {
            out.push(s);
        }
    }
    Ok(out)
}

fn withdraw(tx: &mut Tx<'_>, by: Option<&User>, mut s: ProjectShare) -> MiniResult<()> {
    (s.status, s.ended_by, s.ended_at) = ("withdrawn".into(), by.map(|u| u.id.clone()), Some(now_ms()));
    tx.project_share_update(&s)?;
    note(tx, by, &s, "project.share_withdraw", json!({}))
}

/// What the caller is to a share: they manage the project, or look after the workspace that takes part, or both.
struct Seen {
    share: ProjectShare,
    project: Project,
    owner: bool,
    partner: bool,
}

fn seen(tx: &mut Tx<'_>, user: &User, share: ProjectShare) -> MiniResult<Seen> {
    let project = tx.project_by_id(&share.project_id)?.ok_or_else(not_found)?;
    let owner = perm::can(tx, user, Perm::ManageProject, &Target::Project(project.id.clone()))?;
    let partner = match &share.workspace_id {
        Some(w) => perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.clone()))?,
        None => false,
    };
    Ok(Seen { share, project, owner, partner })
}

fn open_share(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Seen> {
    let share = tx.project_share_by_id(id)?.ok_or_else(not_found)?;
    seen(tx, user, share)
}

fn active(s: &Seen) -> MiniResult<&str> {
    match (s.share.status.as_str(), s.share.workspace_id.as_deref()) {
        ("active", Some(w)) => Ok(w),
        _ => Err(conflict("This project is no longer shared.")),
    }
}

fn person_json(tx: &mut Tx<'_>, project: &str, p: &SharePerson) -> MiniResult<Value> {
    let role = tx.scope_member_role(MemberScope::Project, project, &p.user_id)?;
    let mut v = user_brief(tx, &p.user_id)?;
    v["role"] = json!(role);
    Ok(v)
}

/// A share as `user` may read it. Who offered it to whom, and their note, are for the two sides that decide.
fn share_json(tx: &mut Tx<'_>, s: &Seen) -> MiniResult<Value> {
    let owner_ws = find_ws(tx, &s.project.workspace_id)?;
    let partner_name = match &s.share.workspace_id {
        Some(w) => tx.workspace_by_id(w)?.map(|w| w.name),
        None => None,
    };
    let mut people = Vec::new();
    if s.share.status == "active" {
        for p in tx.project_share_people(&s.project.id)?.iter().filter(|p| p.share_id == s.share.id) {
            people.push(person_json(tx, &s.project.id, p)?);
        }
        people.sort_by_key(|p| p["name"].as_str().unwrap_or_default().to_lowercase());
    }
    let mut v = json!({
        "id": s.share.id, "projectId": s.project.id, "projectName": s.project.name, "ownerWorkspaceName": owner_ws.name,
        "workspaceName": partner_name, "role": s.share.role, "status": s.share.status, "createdAt": s.share.created_at,
        "decidedAt": s.share.decided_at, "people": people, "managesProject": s.owner, "choosesPeople": s.partner,
    });
    if s.owner || s.partner {
        v["offeredBy"] = user_brief(tx, &s.share.offered_by)?;
        v["offeredTo"] = user_brief(tx, &s.share.offered_to)?;
        v["note"] = json!(s.share.note);
    }
    // Only the side that chooses the people needs its own workspace's id, to list who can take part.
    if s.partner {
        v["workspaceId"] = json!(s.share.workspace_id);
    }
    Ok(v)
}

fn answer(tx: &mut Tx<'_>, user: &User, share: ProjectShare) -> MiniResult<Value> {
    let s = seen(tx, user, share)?;
    Ok(json!({"share": share_json(tx, &s)?}))
}

fn note<'u>(tx: &mut Tx<'_>, user: impl Into<Option<&'u User>>, s: &ProjectShare, action: &str, mut detail: Value) -> MiniResult<()> {
    detail["shareId"] = json!(s.id);
    detail["projectId"] = json!(s.project_id);
    audit(tx, Some(&s.org_id), user.into(), action, "project", &s.project_id, detail)
}

/// `GET /projects/{p}/shares`: the workspaces taking part, for everyone in the project; open and recently declined
/// offers too for those who manage it.
pub fn list(tx: &mut Tx<'_>, user: &User, project: &str) -> MiniResult<Value> {
    let p = find_project(tx, project)?;
    let target = Target::Project(p.id.clone());
    perm::require(tx, user, Perm::ViewProject, &target)?;
    let manages = perm::can(tx, user, Perm::ManageProject, &target)?;
    let mut rows = tx.project_shares_open(&p.id)?;
    if manages {
        // An offer made again since, or already taken up, says more than the old answer.
        let open: std::collections::HashSet<String> = rows.iter().map(|s| s.offered_to.clone()).collect();
        rows.extend(tx.project_shares_declined(&p.id, now_ms() - DECLINED_SHOWN_MS)?.into_iter().filter(|s| !open.contains(&s.offered_to)));
    }
    let mut shares = Vec::new();
    for s in rows.into_iter().filter(|s| manages || s.status == "active") {
        let s = seen(tx, user, s)?;
        shares.push(share_json(tx, &s)?);
    }
    let guest = tx.org_member(&p.org_id, &user.id)?.is_some_and(|m| m.role == OrgRole::Guest);
    Ok(json!({"shares": shares, "canOffer": manages && !guest}))
}

/// `POST /projects/{p}/shares`: offers the project to someone who looks after another workspace.
pub fn offer(tx: &mut Tx<'_>, user: &User, project: &str, input: OfferIn) -> MiniResult<Value> {
    let p = find_project(tx, project)?;
    perm::require(tx, user, Perm::ManageProject, &Target::Project(p.id.clone()))?;
    if tx.org_member(&p.org_id, &user.id)?.is_some_and(|m| m.role == OrgRole::Guest) {
        return Err(MiniError::forbidden("Guests cannot share a project with another workspace."));
    }
    let role = level(&input.role)?;
    let text = input.note.trim();
    if text.chars().count() > NOTE_MAX || text.chars().any(|c| c.is_control() && !"\n\r\t".contains(c)) {
        return Err(MiniError::invalid(format!("A note can have up to {NOTE_MAX} characters.")).with_detail(json!({"field": "note"})));
    }
    if !active_member(tx, &p.org_id, &input.user_id)? {
        return Err(MiniError::invalid("Choose someone in your organisation who is not a guest.").with_detail(json!({"field": "userId"})));
    }
    let mut open = tx.project_shares_open(&p.id)?;
    // One from somebody who can no longer offer it makes place.
    if let Some(i) = open.iter().position(|s| s.status == "offered" && s.offered_to == input.user_id) {
        if !offer_stands(tx, &open[i])? {
            withdraw(tx, Some(user), open.remove(i))?;
        }
    }
    if open.iter().any(|s| s.status == "offered" && s.offered_to == input.user_id) {
        return Err(conflict("They already have an offer for this project."));
    }
    if open.len() >= SHARES_MAX {
        return Err(conflict(format!("A project can be shared with up to {SHARES_MAX} workspaces.")));
    }
    let share = ProjectShare {
        id: new_id("psh"),
        org_id: p.org_id.clone(),
        project_id: p.id.clone(),
        workspace_id: None,
        role: role.into(),
        status: "offered".into(),
        note: text.into(),
        offered_by: user.id.clone(),
        offered_to: input.user_id,
        created_at: now_ms(),
        decided_at: None,
        ended_by: None,
        ended_at: None,
    };
    tx.project_share_insert(&share)?;
    note(tx, user, &share, "project.share_offer", json!({"userId": share.offered_to, "role": share.role}))?;
    answer(tx, user, share)
}

/// `GET /orgs/{org}/project-shares`: the offers waiting for the caller, each with the workspaces they could take part
/// with, and the projects their workspaces take part in now.
pub fn overview(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let waiting = offers_to(tx, &org.id, &user.id)?;
    let mut mine = Vec::new();
    if !waiting.is_empty() {
        for w in tx.workspaces_for_org(&org.id)? {
            if perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))? {
                mine.push(w);
            }
        }
    }
    let mut offers = Vec::new();
    for s in waiting {
        let Some(p) = tx.project_by_id(&s.project_id)? else { continue };
        let owner = find_ws(tx, &p.workspace_id)?;
        let taken: std::collections::HashSet<String> =
            tx.project_shares_open(&p.id)?.into_iter().filter(|o| o.status == "active").filter_map(|o| o.workspace_id).collect();
        let workspaces: Vec<Value> = mine
            .iter()
            .filter(|w| w.id != p.workspace_id && !taken.contains(&w.id))
            .map(|w| json!({"id": w.id, "name": w.name}))
            .collect();
        offers.push(json!({
            "id": s.id, "projectName": p.name, "ownerWorkspaceName": owner.name, "offeredBy": user_brief(tx, &s.offered_by)?,
            "role": s.role, "note": s.note, "createdAt": s.created_at, "workspaces": workspaces,
        }));
    }
    let mut taking_part = Vec::new();
    for s in tx.project_shares_active_in_org(&org.id)? {
        let s = seen(tx, user, s)?;
        if s.partner {
            taking_part.push(share_json(tx, &s)?);
        }
    }
    Ok(json!({"offers": offers, "takingPart": taking_part}))
}

/// The inbox rows of the projects offered to the caller, for `GET /orgs/{org}/notifications?shares=1`: each is there until it is answered.
pub fn notices(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for s in offers_to(tx, org, &user.id)? {
        let (Some(p), Some(by)) = (tx.project_by_id(&s.project_id)?, tx.user_by_id(&s.offered_by)?) else { continue };
        out.push(json!({"id": s.id, "kind": "project_share", "title": p.name, "body": s.note, "sender": by.name,
            "workspaceId": null, "projectId": null, "createdAt": s.created_at, "readAt": null}));
    }
    Ok(out)
}

/// Whether an inbox row is one of these.
pub fn is_notice(id: &str) -> bool {
    id.starts_with("psh_")
}

/// `GET /workspaces/{ws}/project-share-people`: who the workspace could bring into another workspace's project, for
/// those who look after it. Its guests were invited to this workspace alone, so they are not among them.
pub fn eligible(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<Value> {
    let w = find_ws(tx, ws)?;
    perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))?;
    let mut people = Vec::new();
    for m in tx.scope_members(MemberScope::Workspace, &w.id)? {
        if active_member(tx, &w.org_id, &m.user_id)? {
            people.push(json!({"id": m.user_id, "name": m.name, "email": m.email}));
        }
    }
    Ok(json!({"people": people}))
}

/// The offer `id` made to the caller, still open. Anyone else gets the same `404` as for an unknown one.
fn my_offer(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<ProjectShare> {
    let s = tx.project_share_by_id(id)?.filter(|s| s.offered_to == user.id).ok_or_else(not_found)?;
    if s.status != "offered" {
        return Err(conflict(match s.status.as_str() {
            "withdrawn" => "This offer was taken back.",
            _ => "This offer was already answered.",
        }));
    }
    if !offer_stands(tx, &s)? {
        return Err(conflict("This offer was taken back."));
    }
    Ok(s)
}

/// Puts one of the workspace's people into the project.
fn bring_in(tx: &mut Tx<'_>, user: &User, s: &ProjectShare, p: &Project, ws: &str, person: &str, role: &str) -> MiniResult<()> {
    let theirs = tx.scope_member_role(MemberScope::Workspace, ws, person)?.is_some() && active_member(tx, &s.org_id, person)?;
    if !theirs {
        return Err(MiniError::invalid("Choose people from your own workspace. Guests cannot be added.").with_detail(json!({"field": "people"})));
    }
    let shared = tx.project_share_people(&p.id)?;
    let already = shared.iter().any(|x| x.share_id == s.id && x.user_id == person);
    let from = tx.scope_member_role(MemberScope::Project, &p.id, person)?;
    if from.is_some() && !already {
        let name = user_brief(tx, person)?["name"].as_str().unwrap_or("Someone").to_string();
        return Err(conflict(format!("{name} is already in this project.")).with_detail(json!({"userId": person})));
    }
    if !already && shared.iter().filter(|x| x.share_id == s.id).count() >= PEOPLE_MAX {
        return Err(conflict(format!("A workspace can bring up to {PEOPLE_MAX} people into a project.")));
    }
    if from.as_deref() == Some(role) {
        return Ok(());
    }
    tx.set_scope_member(MemberScope::Project, &p.id, person, role)?;
    tx.project_share_person_add(&s.id, person, &user.id, now_ms())?;
    // The same event as any other change to who is in the project (events.rs), so open lists read it again.
    audit(tx, Some(&s.org_id), Some(user), "project.members", "project", &p.id,
          json!({"userId": person, "role": role, "from": from, "workspaceId": p.workspace_id, "shareId": s.id}))?;
    super::project_access::clear_returned(tx, &s.org_id, person)
}

/// Takes one of the workspace's people out of the project, with what goes with any removal: a lead they held there, and
/// a notice that says who did it.
fn take_out(tx: &mut Tx<'_>, by: Option<&User>, s: &ProjectShare, p: &Project, person: &str) -> MiniResult<()> {
    if !tx.project_share_person_remove(&s.id, person)? {
        return Ok(());
    }
    let from = tx.scope_member_role(MemberScope::Project, &p.id, person)?;
    tx.remove_scope_member(MemberScope::Project, &p.id, person)?;
    audit(tx, Some(&s.org_id), by, "project.members", "project", &p.id,
          json!({"userId": person, "role": null, "from": from, "workspaceId": p.workspace_id, "shareId": s.id}))?;
    super::people::drop_stale_leads(tx, by, &p.workspace_id, Some((&p.id, &[person.to_string()])))?;
    super::messages::leave_unseen_channels(tx, &s.org_id, &p.workspace_id, person)?;
    if by.is_some_and(|u| u.id == person) {
        return Ok(()); // they left themselves: nothing to explain
    }
    super::project_access::note_removal(tx, by, MemberScope::Project, &p.id, person, "share")
}

/// `POST /project-shares/{id}/accept {workspaceId, people}`: the person it was offered to takes part with one of the
/// workspaces they look after, and chooses who.
pub fn accept(tx: &mut Tx<'_>, user: &User, id: &str, input: AcceptIn) -> MiniResult<Value> {
    let mut s = my_offer(tx, user, id)?;
    let p = tx.project_by_id(&s.project_id)?.ok_or_else(not_found)?;
    let w = find_ws(tx, &input.workspace_id)?;
    perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(w.id.clone()))?;
    if w.org_id != s.org_id {
        return Err(MiniError::not_found("Workspace not found."));
    }
    if w.id == p.workspace_id {
        return Err(MiniError::invalid("This project already belongs to that workspace.").with_detail(json!({"field": "workspaceId"})));
    }
    if input.people.is_empty() {
        return Err(MiniError::invalid("Choose at least one person.").with_detail(json!({"field": "people"})));
    }
    let taken = tx.project_shares_open(&p.id)?.iter().any(|o| o.status == "active" && o.workspace_id.as_deref() == Some(&w.id));
    if taken {
        return Err(conflict("That workspace already takes part in this project."));
    }
    s.workspace_id = Some(w.id.clone());
    s.status = "active".into();
    s.decided_at = Some(now_ms());
    tx.project_share_update(&s)?;
    note(tx, user, &s, "project.share_accept", json!({"workspaceId": p.workspace_id, "withWorkspaceId": w.id, "count": input.people.len()}))?;
    for person in &input.people {
        let role = capped(&s, person.role.as_deref())?;
        bring_in(tx, user, &s, &p, &w.id, &person.user_id, role)?;
    }
    answer(tx, user, s)
}

/// `POST /project-shares/{id}/decline`.
pub fn decline(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let mut s = my_offer(tx, user, id)?;
    s.status = "declined".into();
    s.decided_at = Some(now_ms());
    tx.project_share_update(&s)?;
    note(tx, user, &s, "project.share_decline", json!({}))?;
    Ok(json!({"declined": true, "id": s.id}))
}

/// `PATCH /project-shares/{id} {role}`: the owning side sets what the other workspace's people can do. It applies to all
/// of them; their own workspace can still hold single people to viewing.
pub fn set_level(tx: &mut Tx<'_>, user: &User, id: &str, input: LevelIn) -> MiniResult<Value> {
    let mut s = open_share(tx, user, id)?;
    if !s.owner {
        return Err(if s.partner { MiniError::forbidden("The people who manage this project choose the level.") } else { not_found() });
    }
    if !matches!(s.share.status.as_str(), "offered" | "active") {
        return Err(conflict("This project is no longer shared."));
    }
    let role = level(&input.role)?;
    if s.share.role != role {
        let from = std::mem::replace(&mut s.share.role, role.into());
        tx.project_share_update(&s.share)?;
        note(tx, user, &s.share, "project.share_level", json!({"workspaceId": s.project.workspace_id, "from": from, "role": role}))?;
        for person in tx.project_share_people(&s.project.id)?.into_iter().filter(|x| x.share_id == s.share.id) {
            tx.set_scope_member(MemberScope::Project, &s.project.id, &person.user_id, role)?;
        }
    }
    Ok(json!({"share": share_json(tx, &s)?}))
}

/// `DELETE /project-shares/{id}`: either side stops. An open offer is taken back by the side that made it.
pub fn end(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let s = open_share(tx, user, id)?;
    if !s.owner && !s.partner {
        return Err(not_found());
    }
    match s.share.status.as_str() {
        "offered" => withdraw(tx, Some(user), s.share)?,
        "active" => finish(tx, user, s.share, &s.project)?,
        _ => {}
    }
    Ok(json!({"ended": true, "id": id}))
}

fn finish(tx: &mut Tx<'_>, user: &User, mut share: ProjectShare, project: &Project) -> MiniResult<()> {
    for person in tx.project_share_people(&project.id)?.into_iter().filter(|x| x.share_id == share.id) {
        take_out(tx, Some(user), &share, project, &person.user_id)?;
    }
    (share.status, share.ended_by, share.ended_at) = ("ended".into(), Some(user.id.clone()), Some(now_ms()));
    tx.project_share_update(&share)?;
    note(tx, user, &share, "project.share_end", json!({"workspaceId": project.workspace_id, "withWorkspaceId": share.workspace_id}))
}

/// `PUT /project-shares/{id}/people/{user} {role?}`: the workspace taking part adds one of its people, or changes what
/// they can do.
pub fn put_person(tx: &mut Tx<'_>, user: &User, id: &str, person: &str, input: PersonIn) -> MiniResult<Value> {
    let s = open_share(tx, user, id)?;
    if !s.partner {
        return Err(if s.owner { MiniError::forbidden(THEIR_CHOICE) } else { not_found() });
    }
    let ws = active(&s)?.to_string();
    let role = capped(&s.share, input.role.as_deref())?;
    bring_in(tx, user, &s.share, &s.project, &ws, person, role)?;
    Ok(json!({"share": share_json(tx, &s)?}))
}

const THEIR_CHOICE: &str = "The other workspace chooses which of its people take part.";

/// `DELETE /project-shares/{id}/people/{user}`: the workspace taking part removes one of its people, or somebody leaves.
pub fn remove_person(tx: &mut Tx<'_>, user: &User, id: &str, person: &str) -> MiniResult<Value> {
    let s = open_share(tx, user, id)?;
    let mine = person == user.id && tx.project_share_people(&s.project.id)?.iter().any(|x| x.share_id == s.share.id && x.user_id == person);
    if !s.partner && !mine {
        return Err(if s.owner { MiniError::forbidden(THEIR_CHOICE) } else { not_found() });
    }
    active(&s)?;
    take_out(tx, Some(user), &s.share, &s.project, person)?;
    // Someone who left can no longer read the project, so they are told only that it is done.
    if !s.partner {
        return Ok(json!({"left": true, "id": id}));
    }
    Ok(json!({"share": share_json(tx, &s)?}))
}

// ---------------------------------------------------------------- what the rest of the Portal asks

/// The workspace each person came through, for a project's member list and its access list.
pub fn sources(tx: &mut Tx<'_>, project: &str) -> MiniResult<std::collections::HashMap<String, String>> {
    Ok(tx.project_share_people(project)?.into_iter().map(|p| (p.user_id, p.workspace_name)).collect())
}

pub fn theirs(name: &str, workspace: &str) -> String {
    format!("{name} takes part through {workspace}, which chooses its own people. You can change what {workspace} can do, or stop sharing with it.")
}

/// Refuses a change by the project's own managers to somebody the other workspace chose.
pub fn refuse_others_people(tx: &mut Tx<'_>, project: &str, person: &str) -> MiniResult<()> {
    let Some(workspace) = sources(tx, project)?.remove(person) else { return Ok(()) };
    let name = user_brief(tx, person)?["name"].as_str().unwrap_or("Someone").to_string();
    Err(conflict(theirs(&name, &workspace)).with_detail(json!({"code": "shared_person", "userId": person})))
}

/// The projects of other workspaces that `user` is in through workspace `ws`, each with the workspace it belongs to.
/// One they can open there anyway is left to that workspace, so it is never listed twice.
pub fn shared_here(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<Vec<(Project, String)>> {
    let mut out = Vec::new();
    for s in tx.projects_shared_in(&user.id)?.into_iter().filter(|s| s.workspace_id == ws) {
        if perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(s.owner_workspace_id.clone()))? {
            continue;
        }
        if let Some(p) = tx.project_by_id(&s.project_id)? {
            out.push((p, s.owner_workspace_name));
        }
    }
    Ok(out)
}

/// Whom `user` may be told about by name in `project`: `None` for everyone, when they can open the workspace that holds
/// it or decide who is in the project; otherwise the people in the project itself and those who have worked in it. The
/// other people of its workspace could open the project too, and stay that workspace's business.
pub fn named_people(tx: &mut Tx<'_>, user: &User, project: &Project) -> MiniResult<Option<std::collections::HashSet<String>>> {
    if perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(project.workspace_id.clone()))?
        || perm::can(tx, user, Perm::ManageProject, &Target::Project(project.id.clone()))?
    {
        return Ok(None);
    }
    let mut ids: std::collections::HashSet<String> = tx.project_workers(&project.id)?.into_iter().collect();
    ids.extend(tx.scope_members(MemberScope::Project, &project.id)?.into_iter().map(|m| m.user_id));
    ids.insert(user.id.clone());
    Ok(Some(ids))
}

/// Someone was just taken out of workspace `ws`: they leave the projects they were in through it.
pub fn person_left(tx: &mut Tx<'_>, by: Option<&User>, ws: &str, person: &str) -> MiniResult<()> {
    for s in tx.project_shares_active_of(ws)? {
        if let Some(p) = tx.project_by_id(&s.project_id)? {
            take_out(tx, by, &s, &p, person)?;
        }
    }
    Ok(())
}

/// Someone left the organisation: what they had offered and nobody has answered is taken back.
pub fn offerer_left(tx: &mut Tx<'_>, by: Option<&User>, org: &str, person: &str) -> MiniResult<usize> {
    let open = tx.project_share_offers_by(org, person)?;
    let n = open.len();
    for s in open {
        withdraw(tx, by, s)?;
    }
    Ok(n)
}

/// Workspace `ws` is about to be deleted: it stops taking part everywhere.
pub fn workspace_going(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<()> {
    for s in tx.project_shares_active_of(ws)? {
        if let Some(p) = tx.project_by_id(&s.project_id)? {
            finish(tx, user, s, &p)?;
        }
    }
    Ok(())
}
