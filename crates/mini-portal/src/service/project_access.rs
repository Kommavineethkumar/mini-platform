//! Who can use a project and why, and one access change previewed, made and verified.
//!
//! Every answer comes from the permission table ([`perm::allowed`]) over roles read from the store ([`perm::resolve`]),
//! as the endpoints themselves decide. [`SURFACES`] names each place a teammate meets a project and the permissions its
//! endpoints check there. A preview edits the person's resolved roles the way the change would ([`Change::after`]) and
//! asks the table again. Apply checks that nothing moved since the preview (its `fingerprint`), then makes the change
//! through the member endpoints' own path (`orgs::add_scope_member` / `orgs::remove_scope_member`, which carry the same
//! permission check, audit and lead cleanup). It resolves the person again from the store and refuses, rolling everything
//! back, unless every surface came out as previewed.
//!
//! Someone taken off a project or workspace they can then no longer see gets a notice ([`note_removal`]). Their own
//! `/me/access-notices` and the `404` of that project or workspace ([`removal_notice`], used by `perm::require`) say who
//! removed them and when. Nobody else ever has that notice, so the 404 tells nobody else anything.
//!
//! Not in [`SURFACES`], and why:
//! * snapshots shared by secret link (`visibility: link`) open for anyone holding the link, member or not, until they
//!   expire or are revoked. A preview counts them under `stillReachable` instead;
//! * conversations also need the person to be in them (`messages::can_read`): the surface says whether the scope still
//!   lets them read, not which conversations they are in;
//! * org-wide places (org conversations, the catalog, the model gateway, snapshots without a project) do not depend on
//!   the project; leaving the org is offboarding, not one of these changes;
//! * the shared project home, team search, task graph, kits and change sets (Prompts 21–27) are not built yet. Each one
//!   becomes one more [`Surface`] when it is.

use super::orgs::{self, find_project, find_ws, MemberIn};
use super::{audit, conflict, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Roles, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult, ScopeKind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashSet};

/// One place a teammate meets a project: the permissions its endpoints check on the project, all of them.
pub struct Surface {
    pub key: &'static str,
    pub label: &'static str,
    pub perms: &'static [Perm],
    /// Used by the person's Agents (their registered bots), which act with their owner's access.
    pub agent: bool,
}

pub const SURFACES: &[Surface] = &[
    // projects::get, project_management (ViewProject); the event hub's `Audience::Project`, on every delivery and replay
    Surface { key: "project", label: "Open the project and get its live updates", perms: &[Perm::ViewProject], agent: false },
    // the board, task, comment and dependency reads; task links in the inbox (`discussion::inbox`)
    Surface { key: "tasks.read", label: "Read tasks, comments and task links in their inbox", perms: &[Perm::ReadTasks], agent: false },
    Surface { key: "tasks.write", label: "Create, edit, move and comment on tasks", perms: &[Perm::WriteTasks], agent: false },
    // collab rooms (`collab::open` + capabilities): Canvas and its frame feedback live in project rooms
    Surface { key: "canvas.read", label: "Open Canvas and the project's other shared rooms", perms: &[Perm::ReadCollab], agent: false },
    Surface { key: "canvas.write", label: "Edit Canvas and leave feedback in shared rooms", perms: &[Perm::WriteCollab], agent: false },
    // snapshots::list / open for an `org` snapshot shared to the project (research packets included)
    Surface { key: "packets", label: "Open research packets and snapshots shared to the project", perms: &[Perm::ReadOrg, Perm::ViewProject], agent: false },
    // messages::open / can_read (also the inbox's conversation links), then require_write
    Surface { key: "conversations.read", label: "Read project conversations they are in, and their inbox links", perms: &[Perm::ReadOrg, Perm::ViewProject], agent: false },
    Surface { key: "conversations.write", label: "Start and write in project conversations", perms: &[Perm::ReadOrg, Perm::WriteMessages], agent: false },
    // tasks::work: the owner's queue and claims (`own_bot_task`, `work_for_owner` filtered by ReadTasks)
    Surface { key: "agent.work", label: "Their Agents claim and run project work already given to them", perms: &[Perm::ReadTasks], agent: true },
    // validate_assignee (the owner's WriteTasks) and a lead bot's subtasks (`acting_as`, created as the owner)
    Surface { key: "agent.assign", label: "Their Agents can be given new project work and split it into subtasks", perms: &[Perm::WriteTasks], agent: true },
];

fn opens(r: &Roles, s: &Surface) -> bool {
    s.perms.iter().all(|p| perm::allowed(r, *p))
}

/// One change to someone's access, as the manager asks for it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Change {
    RemoveProjectMember { user_id: String },
    SetProjectRole { user_id: String, role: String },
    RemoveWorkspaceMember { user_id: String },
}

impl Change {
    fn user_id(&self) -> &str {
        match self {
            Change::RemoveProjectMember { user_id }
            | Change::SetProjectRole { user_id, .. }
            | Change::RemoveWorkspaceMember { user_id } => user_id,
        }
    }

    /// The person's roles once the change is made: the same roles with one membership edited, the way `perm::resolve`
    /// would read them back (scoped roles count only with an active org membership).
    fn after(&self, before: &Roles) -> MiniResult<Roles> {
        let mut r = before.clone();
        let counted = r.org.is_some() || r.is_operator;
        match self {
            Change::RemoveProjectMember { .. } => r.project = None,
            Change::SetProjectRole { role, .. } => {
                // Parse first so an invalid role is rejected even when the grant is not counted.
                let parsed = ProjectRole::parse(role)?;
                r.project = counted.then_some(parsed);
            }
            Change::RemoveWorkspaceMember { .. } => r.workspace = None,
        }
        Ok(r)
    }

    /// Whether there is a membership row for the change to touch.
    fn touches(&self, before: &Roles) -> bool {
        match self {
            Change::RemoveProjectMember { .. } => before.project.is_some(),
            Change::SetProjectRole { role, .. } => before.project.map(|p| p.as_str()) != Some(role.as_str()),
            Change::RemoveWorkspaceMember { .. } => before.workspace.is_some(),
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct ApplyIn {
    pub change: Change,
    pub fingerprint: String,
}

/// The project a manager is looking at, after checking they manage it.
struct Scope {
    project: Project,
    workspace: Workspace,
}

impl Scope {
    fn open(tx: &mut Tx<'_>, caller: &User, project_id: &str) -> MiniResult<Self> {
        let project = find_project(tx, project_id)?;
        perm::require(tx, caller, Perm::ManageProject, &Target::Project(project.id.clone()))?;
        let workspace = find_ws(tx, &project.workspace_id)?;
        Ok(Self { project, workspace })
    }

    fn org_id(&self) -> &str {
        &self.project.org_id
    }

    fn roles(&self, tx: &mut Tx<'_>, person: &User) -> MiniResult<Roles> {
        perm::resolve(tx, person, &Target::Project(self.project.id.clone()))
    }

    /// The other workspace the person takes part through, when they are here that way.
    fn through(&self, tx: &mut Tx<'_>, user_id: &str) -> MiniResult<Option<String>> {
        Ok(super::project_shares::sources(tx, &self.project.id)?.remove(user_id))
    }

    /// The person's Agents: the bots they registered in the org, which work with their access.
    fn agents(&self, tx: &mut Tx<'_>, user_id: &str) -> MiniResult<Vec<BotMember>> {
        Ok(tx.bot_members(self.org_id())?.into_iter().filter(|b| b.owner_user_id == user_id).collect())
    }
}

fn digest(mut lines: Vec<String>) -> String {
    lines.sort();
    hex::encode(Sha256::digest(lines.join("\n").as_bytes()))[..16].to_string()
}

fn member_rows(tx: &mut Tx<'_>, tag: &str, scope: MemberScope, id: &str, only: Option<&str>) -> MiniResult<Vec<String>> {
    Ok(tx
        .scope_members(scope, id)?
        .into_iter()
        .filter(|m| only.is_none_or(|u| m.user_id == u))
        .map(|m| format!("{tag}:{id}:{}:{}", m.user_id, m.role))
        .collect())
}

/// A hash of who can use this project, as `GET …/access` lists it: the org's members, the workspace's and the
/// project's. It tells a reader the list moved; it does not authorise a change (that takes a preview's fingerprint).
fn view_fingerprint(tx: &mut Tx<'_>, s: &Scope) -> MiniResult<String> {
    let mut lines: Vec<String> = tx
        .org_members(s.org_id())?
        .into_iter()
        .map(|(m, _)| format!("o:{}:{}:{}", m.user_id, m.role, m.status))
        .collect();
    lines.extend(member_rows(tx, "w", MemberScope::Workspace, &s.workspace.id, None)?);
    lines.extend(member_rows(tx, "p", MemberScope::Project, &s.project.id, None)?);
    Ok(digest(lines))
}

/// A hash of one change and of the state that decides its outcome: the change itself (kind, person, role) and the
/// project; the person's org membership; this project's members and lead; the person's workspace role; and for a
/// workspace removal, the workspace lead and each project of the workspace with the person's role and lead there.
/// Apply refuses a fingerprint that is not this, so it makes exactly the change that was previewed, on the state that
/// was previewed. Edits elsewhere (another project the person is not in, another person's workspace role) leave it.
fn change_fingerprint(tx: &mut Tx<'_>, s: &Scope, change: &Change) -> MiniResult<String> {
    let uid = change.user_id();
    let mut lines = vec![format!("c:{}:{}", s.project.id, json!(change))];
    if let Some(m) = tx.org_member(s.org_id(), uid)? {
        lines.push(format!("o:{}:{}", m.role, m.status));
    }
    lines.extend(member_rows(tx, "p", MemberScope::Project, &s.project.id, None)?);
    lines.push(format!("pl:{}", s.project.lead_user_id.as_deref().unwrap_or("")));
    lines.extend(member_rows(tx, "w", MemberScope::Workspace, &s.workspace.id, Some(uid))?);
    if matches!(change, Change::RemoveWorkspaceMember { .. }) {
        lines.push(format!("wl:{}", s.workspace.lead_user_id.as_deref() == Some(uid)));
        for p in tx.projects_for_workspace(&s.workspace.id)?.into_iter().filter(|p| p.id != s.project.id) {
            lines.push(format!("s:{}:{}", p.id, p.lead_user_id.as_deref() == Some(uid)));
            lines.extend(member_rows(tx, "sp", MemberScope::Project, &p.id, Some(uid))?);
        }
    }
    Ok(digest(lines))
}

// ---------------------------------------------------------------- why someone can use it

/// The paths that open the project for someone with these roles, each in words.
fn reasons(r: &Roles, ws: &Workspace, from: Option<&str>) -> Vec<Value> {
    let counted = r.org.is_some() || r.is_operator;
    let mut out = Vec::new();
    if r.is_operator {
        out.push(json!({"kind": "operator", "text": "operates this Portal, which opens every project"}));
    }
    if let Some(role) = r.org.filter(|o| o.is_admin()) {
        out.push(json!({"kind": "org", "role": role,
            "text": format!("is an organisation {role}, which opens every project in the organisation")}));
    }
    if let Some(role) = r.workspace.filter(|_| counted) {
        out.push(json!({"kind": "workspace", "role": role, "scopeId": ws.id, "scopeName": ws.name,
            "text": format!("is a {role} of the workspace “{}”, which holds this project", ws.name)}));
    }
    if let Some(role) = r.project.filter(|_| counted) {
        out.push(match from {
            Some(other) => json!({"kind": "share", "role": role, "scopeName": other,
                "text": format!("takes part as a {role} through the workspace “{other}”, which chose them")}),
            None => json!({"kind": "project", "role": role, "text": format!("is a direct project {role}")}),
        });
    }
    out
}

fn surface_list(r: &Roles) -> Vec<Value> {
    SURFACES.iter().map(|s| json!({"key": s.key, "allowed": opens(r, s)})).collect()
}

fn agent_json(b: &BotMember) -> Value {
    json!({"address": b.address, "name": b.name, "workspaceId": b.workspace_id})
}

/// Everyone with a path into the project: org owners and admins, workspace members, project members.
fn candidates(tx: &mut Tx<'_>, s: &Scope) -> MiniResult<BTreeSet<String>> {
    let mut ids: BTreeSet<String> = tx
        .org_members(s.org_id())?
        .into_iter()
        .filter(|(m, _)| m.status == MemberStatus::Active && m.role.is_admin())
        .map(|(m, _)| m.user_id)
        .collect();
    ids.extend(tx.scope_members(MemberScope::Workspace, &s.workspace.id)?.into_iter().map(|m| m.user_id));
    ids.extend(tx.scope_members(MemberScope::Project, &s.project.id)?.into_iter().map(|m| m.user_id));
    Ok(ids)
}

fn person_json(tx: &mut Tx<'_>, s: &Scope, person: &User) -> MiniResult<Value> {
    let r = s.roles(tx, person)?;
    let agents: Vec<Value> = s.agents(tx, &person.id)?.iter().map(agent_json).collect();
    let from = s.through(tx, &person.id)?;
    Ok(json!({
        "user": user_brief(tx, &person.id)?,
        "orgRole": r.org,
        "canOpen": perm::allowed(&r, Perm::ViewProject),
        "reasons": reasons(&r, &s.workspace, from.as_deref()),
        "surfaces": surface_list(&r),
        "agents": agents,
    }))
}

fn surfaces_meta() -> Vec<Value> {
    SURFACES
        .iter()
        .map(|s| json!({"key": s.key, "label": s.label, "agent": s.agent, "checks": s.perms.iter().map(|p| format!("{p:?}")).collect::<Vec<_>>()}))
        .collect()
}

/// `GET /projects/{p}/access`: who can use the project and why (project managers, workspace and org admins).
pub fn access(tx: &mut Tx<'_>, caller: &User, project_id: &str) -> MiniResult<Value> {
    let s = Scope::open(tx, caller, project_id)?;
    let mut people = Vec::new();
    for id in candidates(tx, &s)? {
        if let Some(person) = tx.user_by_id(&id)? {
            people.push(person_json(tx, &s, &person)?);
        }
    }
    people.sort_by_key(|p| p["user"]["name"].as_str().unwrap_or_default().to_lowercase());
    Ok(json!({
        "project": {"id": s.project.id, "name": s.project.name, "workspaceId": s.workspace.id, "workspaceName": s.workspace.name},
        "surfaces": surfaces_meta(),
        "people": people,
        "operatorNote": "Portal operators can open every project, as organisation owners do. They are listed only when they hold a role in this organisation.",
        "fingerprint": view_fingerprint(tx, &s)?,
    }))
}

// ---------------------------------------------------------------- preview

/// Another project of the workspace that a workspace change reaches.
struct Other {
    project: Project,
    before: Roles,
    after: Roles,
    /// Whether the caller can open it. A project they cannot open is only counted, never named.
    visible: bool,
}

/// What a change would do, worked out before it is made and checked again after.
struct Plan {
    scope: Scope,
    person: User,
    after: Roles,
    /// For a workspace change: the workspace's other projects, with the person's roles there after it.
    /// All are verified; only the ones the caller can open are named in what the caller gets back.
    others: Vec<Other>,
    /// Why the caller may not make it: a workspace change takes a workspace (or org) admin.
    held: Option<String>,
    fingerprint: String,
    preview: Value,
}

fn keys(list: &[&Surface]) -> Vec<Value> {
    list.iter().map(|s| json!({"key": s.key, "label": s.label})).collect()
}

/// Splits the surfaces into lost, kept and gained between two sets of roles.
fn diff(before: &Roles, after: &Roles) -> (Vec<&'static Surface>, Vec<&'static Surface>, Vec<&'static Surface>) {
    let (mut lost, mut kept, mut gained) = (Vec::new(), Vec::new(), Vec::new());
    for s in SURFACES {
        match (opens(before, s), opens(after, s)) {
            (true, false) => lost.push(s),
            (true, true) => kept.push(s),
            (false, true) => gained.push(s),
            (false, false) => {}
        }
    }
    (lost, kept, gained)
}

fn labels(list: &[&Surface]) -> String {
    list.iter().map(|s| s.label.to_lowercase()).collect::<Vec<_>>().join("; ")
}

fn summary(name: &str, after: &Roles, ws: &Workspace, from: Option<&str>, lost: &[&Surface], gained: &[&Surface]) -> String {
    let still_opens = perm::allowed(after, Perm::ViewProject);
    let because = || {
        let why: Vec<String> = reasons(after, ws, from).iter().filter_map(|r| r["text"].as_str().map(String::from)).collect();
        format!("they still have access because {name} {}", why.join(", and "))
    };
    match (lost.is_empty(), gained.is_empty(), still_opens) {
        (true, true, true) => format!("Nothing changes for {name}: {}.", because()),
        (true, true, false) => format!("Nothing changes for {name}: they cannot use this project now either."),
        (false, _, false) => format!("{name} loses this project. They will no longer {}.", labels(lost)),
        (false, _, true) => format!("{name} keeps the project but will no longer {}; {}.", labels(lost), because()),
        (true, false, _) => format!("{name} gains: {}.", labels(gained)),
    }
}

/// What stays attributed to the person whatever happens to their access.
fn history(tx: &mut Tx<'_>, s: &Scope, user_id: &str) -> MiniResult<Value> {
    let tasks = tx.tasks_for_project(&s.project.id)?;
    let mut comments = 0;
    for t in &tasks {
        comments += tx.task_comments(&t.id)?.iter().filter(|c| c.author_id == user_id).count();
    }
    let created = tasks.iter().filter(|t| t.created_by == user_id).count();
    let assigned = tasks.iter().filter(|t| t.assignee.as_ref().is_some_and(|a| a.owner() == user_id)).count();
    // No audit count: the audit trail is not indexed by project, and an org-wide count would show
    // the manager activity outside this project. The text below still says audit entries stay.
    Ok(json!({
        "tasksCreated": created, "comments": comments, "tasksAssigned": assigned,
        "text": "Tasks, comments, messages and audit entries they wrote stay as they are, under their name. Removing access never rewrites or deletes authorship.",
        "assignedText": if assigned > 0 { Some("Tasks assigned to them or their Agents stay assigned. If they lose task access, reassign those tasks: they and their Agents no longer see them.") } else { None },
    }))
}

/// Leads the member endpoints clear after this change (`people::drop_stale_leads`).
/// Only projects the caller can open are named; the others are in the workspace's `hiddenProjects` count.
fn leads_cleared(s: &Scope, change: &Change, before: &Roles, others: &[Other], after: &Roles) -> Vec<Value> {
    let uid = change.user_id();
    let lead = |p: &Project| p.lead_user_id.as_deref() == Some(uid);
    let project = |p: &Project| json!({"kind": "project", "id": p.id, "name": p.name});
    match change {
        Change::RemoveProjectMember { .. } if before.project.is_some() && lead(&s.project) => vec![project(&s.project)],
        Change::RemoveWorkspaceMember { .. } if before.workspace.is_some() => {
            let mut out = Vec::new();
            if s.workspace.lead_user_id.as_deref() == Some(uid) {
                out.push(json!({"kind": "workspace", "id": s.workspace.id, "name": s.workspace.name}));
            }
            let here = std::iter::once((&s.project, after));
            for (p, r) in here.chain(others.iter().filter(|o| o.visible).map(|o| (&o.project, &o.after))) {
                if lead(p) && !perm::allowed(r, Perm::ViewProject) {
                    out.push(project(p));
                }
            }
            out
        }
        _ => Vec::new(),
    }
}

/// Snapshots of this project shared by secret link: membership does not close them.
fn link_snapshots(tx: &mut Tx<'_>, s: &Scope) -> MiniResult<Vec<Value>> {
    let now = now_ms();
    let count = tx
        .snapshots_for_org(s.org_id())?
        .into_iter()
        .filter(|(x, _)| x.project_id.as_deref() == Some(s.project.id.as_str()) && x.visibility == "link" && super::snapshots::live(x, now))
        .count();
    Ok(if count == 0 {
        Vec::new()
    } else {
        vec![json!({"kind": "snapshotLinks", "count": count,
            "text": format!("{count} snapshot link(s) shared from this project open for anyone holding the link until they expire. Revoke them under Shared if they should close now.")})]
    })
}

/// What the Portal withdraws, and what it cannot pull back from copies that already left it.
fn withdrawal() -> Value {
    json!({
        "withdrawn": "Everything the Portal serves is checked again on every request and on every event delivery, including a reconnect's replay. Tasks, rooms, packets, conversations, inbox links and live updates close at once, also for their Agents.",
        "notWithdrawable": [
            {"key": "downloads", "text": "Files and copies they already saved or exported, such as Canvas or Notes files, audit CSVs and snapshot text they opened, stay on their devices."},
            {"key": "browserPackets", "text": "Research packets and pages kept in their own Browser profile stay there. Only the copy shared to the Portal closes."},
            {"key": "agentRuns", "text": "Work their Agents already ran keeps its local run logs and files on their devices. Reports already posted stay on the task."},
            {"key": "webhooks", "text": "Audit events the organisation's webhooks already delivered stay with those receivers."},
            {"key": "federation", "text": "Messages already relayed to a partner Portal stay there."},
        ],
    })
}

fn other_projects(tx: &mut Tx<'_>, s: &Scope, caller: &User, person: &User, change: &Change) -> MiniResult<Vec<Other>> {
    if !matches!(change, Change::RemoveWorkspaceMember { .. }) {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for project in tx.projects_for_workspace(&s.workspace.id)?.into_iter().filter(|p| p.id != s.project.id) {
        let target = Target::Project(project.id.clone());
        let before = perm::resolve(tx, person, &target)?;
        let after = change.after(&before)?;
        let visible = perm::can(tx, caller, Perm::ViewProject, &target)?;
        out.push(Other { project, before, after, visible });
    }
    Ok(out)
}

fn hidden_count(others: &[Other]) -> usize {
    others.iter().filter(|o| !o.visible).count()
}

fn workspace_json(tx: &mut Tx<'_>, s: &Scope, person: &User, others: &[Other]) -> MiniResult<Value> {
    let before = perm::resolve(tx, person, &Target::Workspace(s.workspace.id.clone()))?;
    let after = Roles { workspace: None, ..before.clone() };
    let projects: Vec<Value> = others
        .iter()
        .filter(|o| o.visible)
        .map(|o| {
            let (lost, _, _) = diff(&o.before, &o.after);
            json!({"id": o.project.id, "name": o.project.name, "lost": keys(&lost), "canOpenAfter": perm::allowed(&o.after, Perm::ViewProject)})
        })
        .collect();
    let hidden = hidden_count(others);
    Ok(json!({
        "id": s.workspace.id, "name": s.workspace.name,
        "losesWorkspace": perm::allowed(&before, Perm::ViewWorkspace) && !perm::allowed(&after, Perm::ViewWorkspace),
        "otherProjects": projects,
        "hiddenProjects": hidden,
        "hiddenNote": (hidden > 0).then(|| format!(
            "{hidden} other project{} in this workspace that you cannot open would also change. They are not named here.",
            if hidden == 1 { "" } else { "s" }
        )),
    }))
}

const WORKSPACE_ADMIN_ONLY: &str =
    "Removing someone from the workspace takes a workspace admin or an organisation admin. You can preview it but not apply it.";

fn plan(tx: &mut Tx<'_>, caller: &User, project_id: &str, change: &Change) -> MiniResult<Plan> {
    let scope = Scope::open(tx, caller, project_id)?;
    // One answer for "no such user" and "a user of another organization", so user ids cannot be probed from here.
    let outside = || MiniError::not_found("That person is not in this organisation.");
    if tx.org_member(scope.org_id(), change.user_id())?.is_none() {
        return Err(outside());
    }
    let person = tx.user_by_id(change.user_id())?.ok_or_else(outside)?;
    let before = scope.roles(tx, &person)?;
    let after = change.after(&before)?;
    let others = other_projects(tx, &scope, caller, &person, change)?;
    let (lost, kept, gained) = diff(&before, &after);
    let agent_lost: Vec<&Surface> = lost.iter().copied().filter(|s| s.agent).collect();
    let agent_kept: Vec<&Surface> = kept.iter().copied().filter(|s| s.agent).collect();
    let agents: Vec<Value> = scope
        .agents(tx, &person.id)?
        .iter()
        .map(|b| json!({"address": b.address, "name": b.name, "lost": keys(&agent_lost), "kept": keys(&agent_kept)}))
        .collect();
    let from = scope.through(tx, &person.id)?;
    // `None`: the caller may make it. Someone another workspace chose is that workspace's to change.
    let held = match (change, &from) {
        (Change::RemoveWorkspaceMember { .. }, _) => {
            let admin = perm::can(tx, caller, Perm::ManageWorkspace, &Target::Workspace(scope.workspace.id.clone()))?;
            (!admin).then(|| WORKSPACE_ADMIN_ONLY.to_string())
        }
        (_, Some(other)) => Some(super::project_shares::theirs(&person.name, other)),
        _ => None,
    };
    let workspace = match change {
        Change::RemoveWorkspaceMember { .. } => Some(workspace_json(tx, &scope, &person, &others)?),
        _ => None,
    };
    let fingerprint = change_fingerprint(tx, &scope, change)?;
    let still = perm::allowed(&after, Perm::ViewProject);
    let preview = json!({
        "change": change,
        "person": user_brief(tx, &person.id)?,
        "membershipChanges": change.touches(&before),
        "accessChanges": !lost.is_empty() || !gained.is_empty() || workspace.as_ref().is_some_and(|w| w["losesWorkspace"] == true),
        "summary": summary(&person.name, &after, &scope.workspace, from.as_deref(), &lost, &gained),
        "canOpenAfter": still,
        "keptBecause": if still { reasons(&after, &scope.workspace, from.as_deref()) } else { Vec::new() },
        "lost": keys(&lost), "kept": keys(&kept), "gained": keys(&gained),
        "agents": agents,
        "workspace": workspace,
        "leadsCleared": leads_cleared(&scope, change, &before, &others, &after),
        "history": history(tx, &scope, &person.id)?,
        "stillReachable": link_snapshots(tx, &scope)?,
        "exported": withdrawal(),
        "canApply": held.is_none(),
        "applyNote": held,
        "fingerprint": fingerprint,
    });
    Ok(Plan { scope, person, after, others, held, fingerprint, preview })
}

/// `POST /projects/{p}/access/preview`: what one change would do, changing nothing.
pub fn preview(tx: &mut Tx<'_>, caller: &User, project_id: &str, change: Change) -> MiniResult<Value> {
    Ok(plan(tx, caller, project_id, &change)?.preview)
}

// ---------------------------------------------------------------- apply and verify

/// Every surface for the person as the store now says, against what the preview said.
fn verify(tx: &mut Tx<'_>, plan: &Plan) -> MiniResult<(bool, Value)> {
    let mut ok = true;
    let mut check = |expected: &Roles, now: &Roles| -> Vec<Value> {
        SURFACES
            .iter()
            .map(|s| {
                let (want, got) = (opens(expected, s), opens(now, s));
                ok &= want == got;
                json!({"key": s.key, "expected": want, "allowed": got, "ok": want == got})
            })
            .collect()
    };
    let now = plan.scope.roles(tx, &plan.person)?;
    let surfaces = check(&plan.after, &now);
    let mut projects = Vec::new();
    for o in &plan.others {
        let fresh = perm::resolve(tx, &plan.person, &Target::Project(o.project.id.clone()))?;
        let surfaces = check(&o.after, &fresh); // checked even when the caller may not see the result
        if o.visible {
            projects.push(json!({"id": o.project.id, "name": o.project.name, "surfaces": surfaces}));
        }
    }
    // An Agent has no credential of its own: it calls the Portal with its owner's sign-in and
    // `acting_as`, and every route it uses (the work queue, `/tasks/{id}/work`, lead subtasks)
    // gates on the owner's permission for the task's scope. So it is checked here by running
    // that same gate, as the owner, for each task of this project assigned to the Agent, and the
    // result says plainly that it acts with the person's access.
    let agent_surfaces: Vec<Value> = surfaces.iter().filter(|v| SURFACES.iter().any(|s| s.agent && v["key"] == s.key)).cloned().collect();
    let read_tasks = SURFACES.iter().find(|s| s.key == "tasks.read").expect("tasks.read is a surface");
    let want = opens(&plan.after, read_tasks);
    let tasks = tx.tasks_for_project(&plan.scope.project.id)?;
    let mut agents = Vec::new();
    for b in plan.scope.agents(tx, &plan.person.id)? {
        let mut checked = Vec::new();
        for t in tasks.iter().filter(|t| t.assignee.as_ref() == Some(&b.address)) {
            let target = Target::Project(t.project_id.clone().unwrap_or_else(|| plan.scope.project.id.clone()));
            let got = perm::can(tx, &plan.person, Perm::ReadTasks, &target)?;
            ok &= want == got;
            checked.push(json!({"taskId": t.id, "expected": want, "allowed": got, "ok": want == got}));
        }
        agents.push(json!({
            "address": b.address,
            "name": b.name,
            "actsAs": "owner",
            "text": format!("{} acts with {}'s access, so it gains or loses exactly what they do.", b.name, plan.person.name),
            "surfaces": agent_surfaces,
            "assignedTasks": checked,
        }));
    }
    let hidden = hidden_count(&plan.others);
    Ok((ok, json!({"ok": ok, "surfaces": surfaces, "agents": agents, "otherProjects": projects, "hiddenProjectsChecked": hidden})))
}

fn make(tx: &mut Tx<'_>, caller: &User, s: &Scope, change: &Change) -> MiniResult<()> {
    let (scope, id) = match change {
        Change::RemoveWorkspaceMember { .. } => (MemberScope::Workspace, s.workspace.id.as_str()),
        _ => (MemberScope::Project, s.project.id.as_str()),
    };
    match change {
        Change::SetProjectRole { user_id, role } => {
            orgs::add_scope_member(tx, caller, scope, id, MemberIn { user_id: user_id.clone(), role: role.clone(), from: None })?;
        }
        _ => {
            orgs::remove_scope_member(tx, caller, scope, id, change.user_id(), None)?;
        }
    }
    Ok(())
}

/// `POST /projects/{p}/access/apply`: makes a previewed change, if nothing moved since, and proves it took.
pub fn apply(tx: &mut Tx<'_>, caller: &User, project_id: &str, input: ApplyIn) -> MiniResult<Value> {
    let plan = plan(tx, caller, project_id, &input.change)?;
    if plan.fingerprint != input.fingerprint {
        return Err(conflict("Access to this project changed since the preview. Preview the change again.")
            .with_detail(json!({"code": "stale_preview", "fingerprint": plan.fingerprint})));
    }
    // Said here because the member endpoint would hide the workspace (404) from a manager of only this project.
    if let Some(why) = &plan.held {
        return Err(MiniError::forbidden(why));
    }
    // Nothing to make or verify: refused rather than recorded as a verified change.
    if plan.preview["membershipChanges"] != json!(true) {
        return Err(conflict("This change would not alter anyone's membership, so there is nothing to apply.")
            .with_detail(json!({"code": "no_change"})));
    }
    make(tx, caller, &plan.scope, &input.change)?;
    let (ok, verification) = verify(tx, &plan)?;
    if !ok {
        return Err(MiniError::internal("The change did not come out as previewed, so nothing was changed.").with_detail(verification));
    }
    let p = &plan.preview;
    // `workspaceId` as `Staffing::audit` (orgs.rs) records it: both become `project.members` with the same scope (events.rs)
    audit(tx, Some(plan.scope.org_id()), Some(caller), "project.access_change", "project", &plan.scope.project.id, json!({
        "workspaceId": plan.scope.project.workspace_id,
        "change": input.change, "userId": plan.person.id, "fingerprint": plan.fingerprint, "summary": p["summary"],
        "lost": p["lost"], "kept": p["kept"], "gained": p["gained"], "agents": p["agents"], "workspace": p["workspace"],
        "leadsCleared": p["leadsCleared"], "verified": true,
    }))?;
    Ok(json!({"preview": plan.preview, "verification": verification, "fingerprint": view_fingerprint(tx, &plan.scope)?}))
}

// ---------------------------------------------------------------- the removed person's side

/// Leaves `user_id` a notice when they were just taken off a project or workspace and can no longer see it. Someone that
/// another path still lets in is told nothing, since nothing changed for them.
pub fn note_removal(tx: &mut Tx<'_>, by: Option<&User>, scope: MemberScope, scope_id: &str, user_id: &str, via: &str) -> MiniResult<()> {
    let Some(person) = tx.user_by_id(user_id)? else {
        return Ok(());
    };
    let (org_id, name, kind, target, view) = match scope {
        MemberScope::Workspace => {
            let w = find_ws(tx, scope_id)?;
            (w.org_id, w.name, "workspace", Target::Workspace(w.id), Perm::ViewWorkspace)
        }
        MemberScope::Project => {
            let p = find_project(tx, scope_id)?;
            (p.org_id, p.name, "project", Target::Project(p.id), Perm::ViewProject)
        }
    };
    if perm::can(tx, &person, view, &target)? {
        return Ok(());
    }
    tx.insert_access_notice(&AccessNotice {
        id: new_id("acn"),
        user_id: person.id,
        org_id,
        scope_kind: kind.into(),
        scope_id: scope_id.into(),
        scope_name: name,
        removed_by: by.map(|u| u.id.clone()),
        via: via.into(),
        at: now_ms(),
    })
}

/// Drops `user_id`'s notices in `org_id` for every project or workspace they can see again. Called wherever access is
/// granted (scope membership, org role), so a notice never outlives the removal it explains: someone let back in and later
/// losing access another way is not shown the old "X removed you" message.
pub fn clear_returned(tx: &mut Tx<'_>, org_id: &str, user_id: &str) -> MiniResult<()> {
    let Some(person) = tx.user_by_id(user_id)? else {
        return Ok(());
    };
    for n in tx.access_notices_for_user(user_id)?.into_iter().filter(|n| n.org_id == org_id) {
        let (view, target) = if n.scope_kind == "workspace" {
            (Perm::ViewWorkspace, Target::Workspace(n.scope_id.clone()))
        } else {
            (Perm::ViewProject, Target::Project(n.scope_id.clone()))
        };
        // a scope deleted since (not found) has nothing to explain either
        if perm::can(tx, &person, view, &target).unwrap_or(true) {
            tx.delete_access_notice(&n.id)?;
        }
    }
    Ok(())
}

fn notice_json(tx: &mut Tx<'_>, n: &AccessNotice) -> MiniResult<Value> {
    let by = n.removed_by.as_deref().map(|id| user_brief(tx, id)).transpose()?;
    let who = by.as_ref().and_then(|b| b["name"].as_str()).unwrap_or("An administrator").to_string();
    let how = if n.via == "access_review" { " in an access review" } else { "" };
    // Their own pending request to be let back in, so "Request access again" reads as asked after a reload.
    let request = if n.scope_kind == "project" {
        tx.project_access_request_pending(&n.scope_id, &n.user_id)?
            .map(|r| json!({"id": r.id, "status": r.status, "createdAt": r.created_at}))
    } else {
        tx.access_request_pending(&n.scope_id, &n.user_id)?
            .map(|r| json!({"id": r.id, "status": r.status, "createdAt": r.created_at}))
    };
    Ok(json!({
        "id": n.id, "orgId": n.org_id, "scopeKind": n.scope_kind, "scopeId": n.scope_id, "scopeName": n.scope_name,
        "removedBy": by, "via": n.via, "at": n.at, "request": request,
        "message": format!("{who} removed you from the {} “{}”{how}. What you wrote there stays, under your name. Ask a project manager or workspace admin if you need access again.", n.scope_kind, n.scope_name),
    }))
}

/// `POST /me/access-notices/{id}/dismiss`: the caller puts away their own notice (and any older one about the same
/// project or workspace), so it leaves their list for good. Anyone else's notice, or an unknown id, is `404`.
pub fn dismiss_notice(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let n = tx
        .access_notices_for_user(&user.id)?
        .into_iter()
        .find(|n| n.id == id)
        .ok_or_else(|| MiniError::not_found("Notice not found."))?;
    tx.access_notices_dismiss(&user.id, &n.scope_kind, &n.scope_id, now_ms())?;
    Ok(json!({"dismissed": true, "id": n.id, "scopeKind": n.scope_kind, "scopeId": n.scope_id}))
}

/// Why `user` cannot see `target` when they once could: the notice left when they were removed from it, or from the
/// workspace that held it (a project made after that removal was never theirs to know about).
pub fn removal_notice(tx: &mut Tx<'_>, user: &User, target: &Target) -> MiniResult<Option<Value>> {
    let (project, ws_id) = match target {
        Target::Project(p) | Target::Scope(ScopeKind::Project, Some(p)) => match tx.project_by_id(p)? {
            Some(pr) => {
                let ws = pr.workspace_id.clone();
                (Some(pr), ws)
            }
            None => return Ok(None),
        },
        Target::Workspace(w) | Target::Scope(ScopeKind::Workspace, Some(w)) => (None, w.clone()),
        _ => return Ok(None),
    };
    let found = tx.access_notices_for_user(&user.id)?.into_iter().find(|n| {
        let of_workspace = n.scope_kind == "workspace" && n.scope_id == ws_id;
        match &project {
            Some(p) => (n.scope_kind == "project" && n.scope_id == p.id) || (of_workspace && p.created_at <= n.at),
            None => of_workspace,
        }
    });
    found.map(|n| notice_json(tx, &n)).transpose()
}

/// `GET /me/access-notices`: the newest notice per project or workspace the caller still cannot see and has not put
/// away. A put-away notice still explains the `404` of that project or workspace ([`removal_notice`]).
pub fn my_notices(tx: &mut Tx<'_>, user: &User) -> MiniResult<Value> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let dismissed: HashSet<String> = tx.access_notices_dismissed(&user.id)?.into_iter().collect();
    for n in tx.access_notices_for_user(&user.id)? {
        // the newest one decides: putting it away puts away the older ones about the same place too
        if !seen.insert((n.scope_kind.clone(), n.scope_id.clone())) || dismissed.contains(&n.id) {
            continue;
        }
        let (view, target) = if n.scope_kind == "workspace" {
            (Perm::ViewWorkspace, Target::Workspace(n.scope_id.clone()))
        } else {
            (Perm::ViewProject, Target::Project(n.scope_id.clone()))
        };
        // A scope deleted since, or one they were let back into, needs no explanation.
        if let Ok(false) = perm::can(tx, user, view, &target) {
            out.push(notice_json(tx, &n)?);
        }
    }
    Ok(json!({"notices": out}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roles(org: Option<OrgRole>, ws: Option<WsRole>, project: Option<ProjectRole>) -> Roles {
        Roles { org, workspace: ws, project, target: perm::TargetKind::Project, ..Default::default() }
    }

    fn remove(kind: &str) -> Change {
        serde_json::from_value(json!({"kind": kind, "userId": "u"})).unwrap()
    }

    #[test]
    fn every_surface_is_checked_through_the_permission_table_and_keys_are_unique() {
        let keys: HashSet<_> = SURFACES.iter().map(|s| s.key).collect();
        assert_eq!(keys.len(), SURFACES.len());
        assert!(SURFACES.iter().all(|s| !s.perms.is_empty()));
        let member = roles(Some(OrgRole::Member), None, Some(ProjectRole::Member));
        assert!(SURFACES.iter().all(|s| opens(&member, s)), "a project member uses every surface");
        assert!(SURFACES.iter().all(|s| !opens(&roles(Some(OrgRole::Member), None, None), s)));
    }

    #[test]
    fn removing_a_direct_member_loses_everything_but_an_org_admin_keeps_it() {
        let member = roles(Some(OrgRole::Member), None, Some(ProjectRole::Member));
        let (lost, kept, _) = diff(&member, &remove("removeProjectMember").after(&member).unwrap());
        assert_eq!((lost.len(), kept.len()), (SURFACES.len(), 0));
        let admin = roles(Some(OrgRole::Admin), None, Some(ProjectRole::Viewer));
        let (lost, kept, _) = diff(&admin, &remove("removeProjectMember").after(&admin).unwrap());
        assert_eq!((lost.len(), kept.len()), (0, SURFACES.len()));
    }

    #[test]
    fn a_viewer_role_keeps_reading_and_loses_writing_for_the_person_and_their_agents() {
        let member = roles(Some(OrgRole::Member), None, Some(ProjectRole::Member));
        let change: Change = serde_json::from_value(json!({"kind": "setProjectRole", "userId": "u", "role": "viewer"})).unwrap();
        let (lost, kept, _) = diff(&member, &change.after(&member).unwrap());
        let lost: Vec<_> = lost.iter().map(|s| s.key).collect();
        assert_eq!(lost, ["tasks.write", "canvas.write", "conversations.write", "agent.assign"]);
        assert!(kept.iter().any(|s| s.key == "agent.work"));
        assert!(serde_json::from_value::<Change>(json!({"kind": "setProjectRole", "userId": "u", "role": "boss"})).unwrap().after(&member).is_err());
    }

    #[test]
    fn workspace_access_survives_project_removal_and_inactive_members_gain_nothing() {
        let ws_member = roles(Some(OrgRole::Member), Some(WsRole::Member), Some(ProjectRole::Member));
        let (lost, _, _) = diff(&ws_member, &remove("removeProjectMember").after(&ws_member).unwrap());
        assert!(lost.is_empty());
        let (lost, _, _) = diff(&ws_member, &remove("removeWorkspaceMember").after(&ws_member).unwrap());
        assert!(lost.is_empty(), "the direct project membership still opens it");
        let inactive = roles(None, None, None);
        let change: Change = serde_json::from_value(json!({"kind": "setProjectRole", "userId": "u", "role": "manager"})).unwrap();
        assert_eq!(change.after(&inactive).unwrap().project, None);
    }
}
