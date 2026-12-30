//! Every permission decision goes through [`can`]: roles are resolved from the store into a
//! [`Roles`] snapshot and checked by the pure function [`allowed`], which the unit tests cover.

use crate::model::*;
use crate::store::Tx;
use mini_contract::{MiniError, MiniResult, ScopeKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Perm {
    /// See the org, its members, policies, catalog, templates. Any active member.
    ReadOrg,
    /// Members, invites, roles, offboarding.
    ManageMembers,
    /// Org settings (name, logo, colour) and deleting workspaces.
    ManageOrg,
    /// See the organisation knowledge repository at all. Any active member (what a folder shows is decided by its `ACCESS` file).
    ReadKnowledge,
    /// Connect, disconnect and sync the organisation knowledge repository. Org owners and admins.
    ManageKnowledge,
    CreateWorkspace,
    ViewWorkspace,
    /// Rename a workspace, replace its members.
    ManageWorkspace,
    CreateProject,
    ViewProject,
    /// Rename a project, replace its members, delete it.
    ManageProject,
    /// Submit a package for a scope (target is the scope).
    Publish,
    /// Approve/reject/block a listing for a scope (target is the scope).
    Approve,
    /// Mark a listing `required` (org/workspace scopes only).
    RequireListing,
    EditTemplates,
    EditPolicies,
    /// Publish a team skill: org owner, admin or developer.
    PublishSkill,
    /// Publish, edit and retire shared team bots: org owner, admin or developer (editing needs ownership or admin).
    PublishBot,
    /// Spend from the org model gateway (meter a request): org members except guests.
    UseGateway,
    ReadAudit,
    /// Share a read-only snapshot: org members except guests.
    CreateSnapshot,
    ManageDevices,
    /// Decide agent requests routed to `admin`.
    DecideAgentAdmin,
    /// Decide agent requests routed to `approver`.
    DecideAgentApprover,
    /// Portal operator functions (`/admin/*`).
    Operate,
    /// Read a workspace or project Team board (target is the workspace or project).
    ReadTasks,
    /// Create, edit, move and comment on tasks: org members except guests and viewers.
    WriteTasks,
    /// Read a collab room of a workspace or project (target is that scope): anyone who can see the scope.
    ReadCollab,
    /// Change the shared entries of a collab room: everyone who can see the scope except guests and viewers.
    WriteCollab,
    /// Change the shared arrangement of a collab room. Same people as [`Perm::WriteCollab`] today; kept apart so
    /// a room policy can later narrow one without the other.
    ArrangeCollab,
    /// Drop a collab room: owner, admin or manager of the scope.
    ManageCollab,
    /// Start a conversation, or send in one (target is its scope): org members except guests, and in a workspace or
    /// project not its viewers. Reading stays with the conversation's members.
    WriteMessages,
}

#[derive(Debug, Clone)]
pub enum Target {
    Portal,
    Org(String),
    Workspace(String),
    Project(String),
    /// A listing scope: `(kind, id)`; id is `None` for public, the user id for user scope.
    Scope(ScopeKind, Option<String>),
}

/// Org policy switches that affect permissions (published `publishing` policy).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OrgPolicy {
    pub approver_can_approve_org: bool,
    pub publish_requires_developer: bool,
    /// `reviewOwnPublish`: a publish into a project waits for someone else's review even when the
    /// publisher could approve it (P46-WS1).
    pub review_own_publish: bool,
    /// `memberShare`: a member may let their own app into a workspace they work in without an admin (D26, D31). On unless the
    /// org turns it off.
    pub member_share: bool,
}

impl Default for OrgPolicy {
    fn default() -> Self {
        Self { approver_can_approve_org: false, publish_requires_developer: false, review_own_publish: false, member_share: true }
    }
}

/// Everything [`allowed`] needs about one user and one target.
#[derive(Debug, Clone, Default)]
pub struct Roles {
    pub user_id: String,
    pub is_operator: bool,
    /// Active org membership role (offboarding/removed members have none).
    pub org: Option<OrgRole>,
    pub workspace: Option<WsRole>,
    pub project: Option<ProjectRole>,
    pub policy: OrgPolicy,
    /// What kind of target the roles were resolved for.
    pub target: TargetKind,
    /// For `Scope(User, id)`: is it the caller's own scope.
    pub own_user_scope: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum TargetKind {
    #[default]
    Portal,
    Org,
    Workspace,
    Project,
    User,
    Public,
}

/// The permission table (docs/PORTAL_API.md § Roles). Operators act as org owners on every org.
pub fn allowed(r: &Roles, perm: Perm) -> bool {
    use OrgRole::*;
    let op = r.is_operator;
    let org_admin = op || r.org.map(|o| o.is_admin()).unwrap_or(false);
    let org_member = op || r.org.is_some();
    let non_guest_member = op || r.org.is_some_and(|role| role != Guest);
    let ws_admin = r.workspace == Some(WsRole::Admin);
    let ws_member = r.workspace.is_some();
    let pm = r.project == Some(ProjectRole::Manager);
    let proj_member = r.project.is_some();
    let can_see_ws = org_member && (org_admin || ws_member);
    let can_see_project = org_member && (org_admin || ws_member || proj_member);
    // Read-only by scoped role: a `viewer` membership with no managing role above it (design § 2.1 rule 5).
    let viewer = !org_admin
        && !ws_admin
        && !pm
        && (r.workspace == Some(WsRole::Viewer) || r.project == Some(ProjectRole::Viewer));
    let can_see_target = match r.target {
        TargetKind::Workspace => can_see_ws,
        TargetKind::Project => can_see_project,
        _ => false,
    };
    let publisher_role = match r.org {
        _ if op => true,
        Some(Guest) | None => false,
        Some(Member) => !r.policy.publish_requires_developer,
        Some(_) => true,
    };
    let t = r.target;
    match perm {
        Perm::Operate => op,
        Perm::ReadOrg | Perm::ReadKnowledge => org_member,
        Perm::ManageMembers
        | Perm::ManageOrg
        | Perm::ManageKnowledge
        | Perm::CreateWorkspace
        | Perm::EditTemplates
        | Perm::EditPolicies => org_admin,
        Perm::ManageDevices | Perm::DecideAgentAdmin => org_admin,
        Perm::UseGateway => op || r.org.map(|o| o != Guest).unwrap_or(false),
        Perm::PublishSkill | Perm::PublishBot => op || matches!(r.org, Some(Owner) | Some(Admin) | Some(Developer)),
        Perm::DecideAgentApprover => org_admin || r.org == Some(Approver),
        Perm::ReadAudit => org_admin || r.org == Some(Approver),
        Perm::CreateSnapshot => op || r.org.map(|o| o != Guest).unwrap_or(false),
        Perm::ViewWorkspace => can_see_ws,
        Perm::ManageWorkspace | Perm::CreateProject => non_guest_member && (org_admin || ws_admin),
        Perm::ViewProject => can_see_project,
        Perm::ReadTasks => match t {
            TargetKind::Workspace => can_see_ws,
            TargetKind::Project => can_see_project,
            _ => false,
        },
        Perm::WriteTasks | Perm::WriteCollab | Perm::ArrangeCollab => {
            non_guest_member && !viewer && can_see_target
        }
        Perm::ReadCollab => can_see_target,
        Perm::WriteMessages => match t {
            TargetKind::Org => non_guest_member,
            TargetKind::Workspace | TargetKind::Project => non_guest_member && !viewer && can_see_target,
            _ => false,
        },
        Perm::ManageCollab => {
            non_guest_member
                && match t {
                    TargetKind::Workspace => org_admin || ws_admin,
                    TargetKind::Project => org_admin || ws_admin || pm,
                    _ => false,
                }
        }
        Perm::ManageProject => non_guest_member && (org_admin || ws_admin || pm),
        Perm::Publish => match t {
            TargetKind::User => r.own_user_scope,
            TargetKind::Public => true,
            TargetKind::Org => publisher_role,
            TargetKind::Workspace => publisher_role && can_see_ws && !viewer,
            TargetKind::Project => publisher_role && can_see_project && !viewer,
            TargetKind::Portal => false,
        },
        Perm::Approve => match t {
            TargetKind::User => r.own_user_scope,
            TargetKind::Public => op,
            TargetKind::Org => {
                org_admin || (r.org == Some(Approver) && r.policy.approver_can_approve_org)
            }
            TargetKind::Workspace => org_member && (org_admin || ws_admin),
            TargetKind::Project => org_member && (org_admin || ws_admin || pm),
            TargetKind::Portal => false,
        },
        Perm::RequireListing => match t {
            TargetKind::Org => org_admin,
            TargetKind::Workspace => org_member && (org_admin || ws_admin),
            _ => false,
        },
    }
}

/// The caller's effective collaboration role in a workspace or project (design § 2.1, same order as the SDK's
/// `effectiveRole`): what peers see in presence and what a room load reports.
pub fn collab_role(r: &Roles) -> &'static str {
    let project = r.target == TargetKind::Project;
    match r.org {
        _ if r.is_operator => return "owner",
        Some(OrgRole::Owner) => return "owner",
        Some(OrgRole::Admin) => return "admin",
        _ => {}
    }
    if r.workspace == Some(WsRole::Admin) {
        return if project { "manager" } else { "admin" };
    }
    if project && r.project == Some(ProjectRole::Manager) {
        return "manager";
    }
    if r.workspace == Some(WsRole::Viewer) || (project && r.project == Some(ProjectRole::Viewer)) {
        return "viewer";
    }
    match r.org {
        Some(OrgRole::Guest) => "guest",
        Some(OrgRole::Developer) => "developer",
        Some(OrgRole::Approver) => "approver",
        Some(_) => "member",
        // No active org membership: fail closed.
        None => "viewer",
    }
}

/// Resolves the caller's roles for `target` and checks `perm`.
pub fn can(tx: &mut Tx<'_>, user: &User, perm: Perm, target: &Target) -> MiniResult<bool> {
    let need_policy = matches!(perm, Perm::Publish | Perm::Approve);
    let roles = resolve_with(tx, user, target, need_policy, true)?;
    Ok(allowed(&roles, perm))
}

/// Which of an organisation's `members` [`can`] do `perm` in one of its workspaces or projects. The same answer as asking for
/// each of them, from one read of the seats there: a board lists the people it can be given to every time it is opened.
pub fn members_who_can(tx: &mut Tx<'_>, members: Vec<(OrgMember, User)>, perm: Perm, target: &Target) -> MiniResult<Vec<(OrgMember, User)>> {
    let (workspace, project) = match target {
        Target::Workspace(w) => (w.clone(), None),
        Target::Project(p) => {
            let p = tx.project_by_id(p)?.ok_or_else(|| MiniError::not_found("Project not found."))?;
            (p.workspace_id, Some(p.id))
        }
        _ => return Err(MiniError::internal("only a workspace or a project has seats")),
    };
    let mut seats = |scope, id: &str| -> MiniResult<std::collections::HashMap<String, String>> {
        Ok(tx.scope_members(scope, id)?.into_iter().map(|m| (m.user_id, m.role)).collect())
    };
    let in_workspace = seats(MemberScope::Workspace, &workspace)?;
    let in_project = match &project {
        Some(p) => seats(MemberScope::Project, p)?,
        None => Default::default(),
    };
    let kind = if project.is_some() { TargetKind::Project } else { TargetKind::Workspace };
    let policy = match (perm, members.first()) {
        (Perm::Publish | Perm::Approve, Some((m, _))) => org_policy(tx, &m.org_id)?,
        _ => OrgPolicy::default(),
    };
    Ok(members
        .into_iter()
        .filter(|(m, u)| {
            let org = (m.status == MemberStatus::Active).then_some(m.role);
            let counts = org.is_some() || u.is_operator;
            let role = |of: &std::collections::HashMap<String, String>| if counts { of.get(&u.id).cloned() } else { None };
            let roles = Roles {
                user_id: u.id.clone(),
                is_operator: u.is_operator,
                org,
                workspace: role(&in_workspace).and_then(|s| WsRole::parse(&s).ok()),
                project: role(&in_project).and_then(|s| ProjectRole::parse(&s).ok()),
                target: kind,
                policy,
                ..Default::default()
            };
            allowed(&roles, perm)
        })
        .collect())
}

/// Like [`can`], returning resolved [`Roles`] on success or `forbidden`/`not_found` on failure.
pub fn require_roles(tx: &mut Tx<'_>, user: &User, perm: Perm, target: &Target) -> MiniResult<Roles> {
    let need_policy = matches!(perm, Perm::Publish | Perm::Approve);
    let roles = resolve_with(tx, user, target, need_policy, true)?;
    if allowed(&roles, perm) {
        return Ok(roles);
    }
    // Hide the existence of orgs/workspaces/projects from people who cannot see them.
    let visible = match roles.target {
        TargetKind::Org => allowed(&roles, Perm::ReadOrg),
        TargetKind::Workspace => allowed(&roles, Perm::ViewWorkspace),
        TargetKind::Project => allowed(&roles, Perm::ViewProject),
        _ => true,
    };
    if visible {
        Err(MiniError::forbidden(
            "You don't have permission to do that here.",
        ))
    } else {
        Err(hidden(tx, user, target))
    }
}

/// Like [`can`], but returns `forbidden` (or `not_found` when the caller cannot even see it).
pub fn require(tx: &mut Tx<'_>, user: &User, perm: Perm, target: &Target) -> MiniResult<()> {
    require_roles(tx, user, perm, target).map(|_| ())
}

/// `not_found`, in the words an id that does not exist gets, so the answer never tells the two apart; for someone who was removed from it, with who removed them and when (`access_removed`). Only they have
/// that notice, and they knew the project already, so nobody learns of a project they never had.
fn hidden(tx: &mut Tx<'_>, user: &User, target: &Target) -> MiniError {
    let unknown = match target {
        Target::Org(_) | Target::Scope(ScopeKind::Org, _) => "Organisation not found.",
        Target::Workspace(_) | Target::Scope(ScopeKind::Workspace, _) => "Workspace not found.",
        Target::Project(_) | Target::Scope(ScopeKind::Project, _) => "Project not found.",
        _ => "Not found.",
    };
    match crate::service::project_access::removal_notice(tx, user, target) {
        Ok(Some(notice)) => MiniError::not_found(notice["message"].as_str().unwrap_or(unknown))
            .with_detail(serde_json::json!({"code": "access_removed", "notice": notice})),
        _ => MiniError::not_found(unknown),
    }
}

pub fn resolve(tx: &mut Tx<'_>, user: &User, target: &Target) -> MiniResult<Roles> {
    resolve_with(tx, user, target, true, false)
}

fn resolve_with(
    tx: &mut Tx<'_>,
    user: &User,
    target: &Target,
    need_policy: bool,
    skip_scopes_for_admin: bool,
) -> MiniResult<Roles> {
    let mut r = Roles {
        user_id: user.id.clone(),
        is_operator: user.is_operator,
        ..Default::default()
    };
    let (org_id, ws_id, project_id, kind) = match target {
        Target::Portal => (None, None, None, TargetKind::Portal),
        Target::Org(o) | Target::Scope(ScopeKind::Org, Some(o)) => {
            (Some(o.clone()), None, None, TargetKind::Org)
        }
        Target::Workspace(w) | Target::Scope(ScopeKind::Workspace, Some(w)) => {
            let ws = tx
                .workspace_by_id(w)?
                .ok_or_else(|| MiniError::not_found("Workspace not found."))?;
            (Some(ws.org_id), Some(ws.id), None, TargetKind::Workspace)
        }
        Target::Project(p) | Target::Scope(ScopeKind::Project, Some(p)) => {
            let pr = tx
                .project_by_id(p)?
                .ok_or_else(|| MiniError::not_found("Project not found."))?;
            (
                Some(pr.org_id),
                Some(pr.workspace_id),
                Some(pr.id),
                TargetKind::Project,
            )
        }
        Target::Scope(ScopeKind::User, id) => {
            r.own_user_scope = id.as_deref().map(|i| i == user.id).unwrap_or(true);
            (None, None, None, TargetKind::User)
        }
        Target::Scope(ScopeKind::Public, _) => (None, None, None, TargetKind::Public),
        Target::Scope(_, None) => {
            return Err(MiniError::invalid("scopeId is required for this scope"))
        }
    };
    r.target = kind;
    if let Some(org_id) = &org_id {
        // Workspace and Project rows already reference a valid org via FK; only Org targets need an existence check.
        if kind == TargetKind::Org && tx.org_by_id(org_id)?.is_none() {
            return Err(MiniError::not_found("Organisation not found."));
        }
        if let Some(m) = tx.org_member(org_id, &user.id)? {
            if m.status == MemberStatus::Active {
                r.org = Some(m.role);
            }
        }
        if need_policy {
            r.policy = org_policy(tx, org_id)?;
        }
    }
    let is_org_admin = r.is_operator || r.org.is_some_and(|o| o.is_admin());
    if (r.org.is_some() || r.is_operator) && !(skip_scopes_for_admin && is_org_admin) {
        if let Some(ws) = &ws_id {
            r.workspace = tx
                .scope_member_role(MemberScope::Workspace, ws, &user.id)?
                .and_then(|s| WsRole::parse(&s).ok());
        }
        if let Some(p) = &project_id {
            r.project = tx
                .scope_member_role(MemberScope::Project, p, &user.id)?
                .and_then(|s| ProjectRole::parse(&s).ok());
        }
    }
    Ok(r)
}

/// Reads the published `publishing` policy of an org.
pub fn org_policy(tx: &mut Tx<'_>, org_id: &str) -> MiniResult<OrgPolicy> {
    let Some(p) = tx.policy_published(org_id, PolicyArea::Publishing)? else {
        return Ok(OrgPolicy::default());
    };
    Ok(OrgPolicy {
        approver_can_approve_org: p
            .json
            .get("approverCanApproveOrg")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        publish_requires_developer: p.json.get("publishRequires").and_then(|v| v.as_str())
            == Some("developer"),
        review_own_publish: p.json.get("reviewOwnPublish").and_then(|v| v.as_bool()).unwrap_or(false),
        member_share: p.json.get("memberShare").and_then(|v| v.as_bool()).unwrap_or(true),
    })
}

/// Whether this person may share an app they made in this scope without anyone's yes: whoever may approve there, and, in a
/// workspace, whoever may publish there while the org's `memberShare` is on. Guests and viewers may not publish at all.
pub fn may_share_alone(tx: &mut Tx<'_>, user: &User, kind: ScopeKind, scope: &str) -> MiniResult<bool> {
    let target = Target::Scope(kind, Some(scope.to_string()));
    if can(tx, user, Perm::Approve, &target)? {
        return Ok(true);
    }
    if kind != ScopeKind::Workspace || !can(tx, user, Perm::Publish, &target)? {
        return Ok(false);
    }
    let Some(ws) = tx.workspace_by_id(scope)? else { return Ok(false) };
    Ok(org_policy(tx, &ws.org_id)?.member_share)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roles(
        target: TargetKind,
        org: Option<OrgRole>,
        ws: Option<WsRole>,
        p: Option<ProjectRole>,
    ) -> Roles {
        Roles {
            user_id: "u".into(),
            org,
            workspace: ws,
            project: p,
            target,
            ..Default::default()
        }
    }

    #[test]
    fn org_admin_matrix() {
        for role in OrgRole::ALL {
            let r = roles(TargetKind::Org, Some(*role), None, None);
            let admin = matches!(role, OrgRole::Owner | OrgRole::Admin);
            assert_eq!(allowed(&r, Perm::ManageMembers), admin, "{role}");
            // `events::Audience::OrgAdmin` (checked as `ManageDevices`) also routes the invite list's events
            assert_eq!(allowed(&r, Perm::ManageDevices), allowed(&r, Perm::ManageMembers), "{role}");
            assert_eq!(allowed(&r, Perm::CreateWorkspace), admin, "{role}");
            assert_eq!(allowed(&r, Perm::EditTemplates), admin, "{role}");
            assert_eq!(allowed(&r, Perm::EditPolicies), admin, "{role}");
            assert_eq!(
                allowed(&r, Perm::ReadAudit),
                admin || *role == OrgRole::Approver,
                "{role}"
            );
            assert!(allowed(&r, Perm::ReadOrg));
            assert_eq!(allowed(&r, Perm::Approve), admin, "org approval {role}");
            assert_eq!(
                allowed(&r, Perm::Publish),
                *role != OrgRole::Guest,
                "publish {role}"
            );
        }
        assert!(!allowed(
            &roles(TargetKind::Org, None, None, None),
            Perm::ReadOrg
        ));
    }

    #[test]
    fn knowledge_permissions_follow_org_read_and_manage() {
        let member = roles(TargetKind::Org, Some(OrgRole::Member), None, None);
        let admin = roles(TargetKind::Org, Some(OrgRole::Admin), None, None);
        assert!(allowed(&member, Perm::ReadKnowledge));
        assert!(!allowed(&member, Perm::ManageKnowledge));
        assert!(allowed(&admin, Perm::ManageKnowledge));
        assert!(!allowed(&roles(TargetKind::Org, None, None, None), Perm::ReadKnowledge));
    }

    #[test]
    fn approver_policy_and_publish_floor() {
        let mut r = roles(TargetKind::Org, Some(OrgRole::Approver), None, None);
        assert!(!allowed(&r, Perm::Approve));
        r.policy.approver_can_approve_org = true;
        assert!(allowed(&r, Perm::Approve));
        let mut m = roles(TargetKind::Org, Some(OrgRole::Member), None, None);
        assert!(allowed(&m, Perm::Publish));
        m.policy.publish_requires_developer = true;
        assert!(!allowed(&m, Perm::Publish));
        let mut d = roles(TargetKind::Org, Some(OrgRole::Developer), None, None);
        d.policy.publish_requires_developer = true;
        assert!(allowed(&d, Perm::Publish));
    }

    #[test]
    fn workspace_and_project_routing() {
        let member = Some(OrgRole::Member);
        // workspace: ws admin or org admin approve; plain member does not
        assert!(allowed(
            &roles(TargetKind::Workspace, member, Some(WsRole::Admin), None),
            Perm::Approve
        ));
        assert!(!allowed(
            &roles(TargetKind::Workspace, member, Some(WsRole::Member), None),
            Perm::Approve
        ));
        assert!(allowed(
            &roles(TargetKind::Workspace, Some(OrgRole::Admin), None, None),
            Perm::Approve
        ));
        // project manager approves project listings but not workspace ones
        let pm = roles(
            TargetKind::Project,
            member,
            Some(WsRole::Member),
            Some(ProjectRole::Manager),
        );
        assert!(allowed(&pm, Perm::Approve));
        assert!(allowed(&pm, Perm::ManageProject));
        assert!(!allowed(&pm, Perm::CreateProject));
        assert!(!allowed(
            &roles(
                TargetKind::Project,
                member,
                Some(WsRole::Member),
                Some(ProjectRole::Member)
            ),
            Perm::Approve
        ));
        // creating projects: ws admin or org admin
        assert!(allowed(
            &roles(TargetKind::Workspace, member, Some(WsRole::Admin), None),
            Perm::CreateProject
        ));
        assert!(!allowed(
            &roles(TargetKind::Workspace, member, Some(WsRole::Member), None),
            Perm::CreateProject
        ));
        // visibility: not a ws member → cannot see or publish into it
        let outsider = roles(TargetKind::Workspace, member, None, None);
        assert!(!allowed(&outsider, Perm::ViewWorkspace));
        assert!(!allowed(&outsider, Perm::Publish));
        // a removed/offboarding member (org None) gets nothing even with a stale ws role
        let gone = roles(TargetKind::Workspace, None, Some(WsRole::Admin), None);
        assert!(!allowed(&gone, Perm::ViewWorkspace));
        assert!(!allowed(&gone, Perm::Approve));
    }

    #[test]
    fn public_user_and_required() {
        let mut r = roles(TargetKind::Public, None, None, None);
        assert!(allowed(&r, Perm::Publish));
        assert!(!allowed(&r, Perm::Approve));
        r.is_operator = true;
        assert!(allowed(&r, Perm::Approve));
        let mut u = roles(TargetKind::User, None, None, None);
        u.own_user_scope = true;
        assert!(allowed(&u, Perm::Publish) && allowed(&u, Perm::Approve));
        u.own_user_scope = false;
        assert!(!allowed(&u, Perm::Publish));
        // required: only org/workspace scopes, only admins
        assert!(allowed(
            &roles(TargetKind::Org, Some(OrgRole::Admin), None, None),
            Perm::RequireListing
        ));
        assert!(!allowed(
            &roles(TargetKind::Org, Some(OrgRole::Approver), None, None),
            Perm::RequireListing
        ));
        assert!(allowed(
            &roles(
                TargetKind::Workspace,
                Some(OrgRole::Member),
                Some(WsRole::Admin),
                None
            ),
            Perm::RequireListing
        ));
        assert!(!allowed(
            &roles(
                TargetKind::Project,
                Some(OrgRole::Owner),
                None,
                Some(ProjectRole::Manager)
            ),
            Perm::RequireListing
        ));
    }

    #[test]
    fn team_board_read_write() {
        let ws =
            |org: Option<OrgRole>, w: Option<WsRole>| roles(TargetKind::Workspace, org, w, None);
        // members of the workspace read and write; guests only read
        let member = ws(Some(OrgRole::Member), Some(WsRole::Member));
        assert!(allowed(&member, Perm::ReadTasks) && allowed(&member, Perm::WriteTasks));
        let guest = ws(Some(OrgRole::Guest), Some(WsRole::Member));
        assert!(allowed(&guest, Perm::ReadTasks) && !allowed(&guest, Perm::WriteTasks));
        // not in the workspace: nothing (an org member who is not a workspace member cannot see it)
        let outsider = ws(Some(OrgRole::Member), None);
        assert!(!allowed(&outsider, Perm::ReadTasks) && !allowed(&outsider, Perm::WriteTasks));
        // org admins see every workspace; removed members nothing
        assert!(allowed(&ws(Some(OrgRole::Admin), None), Perm::WriteTasks));
        assert!(!allowed(&ws(None, Some(WsRole::Admin)), Perm::ReadTasks));
        // a project: workspace members see it, project members see it
        let p = |org, w, pr| roles(TargetKind::Project, org, w, pr);
        assert!(allowed(
            &p(Some(OrgRole::Member), Some(WsRole::Member), None),
            Perm::WriteTasks
        ));
        assert!(allowed(
            &p(Some(OrgRole::Member), None, Some(ProjectRole::Member)),
            Perm::WriteTasks
        ));
        assert!(!allowed(
            &p(Some(OrgRole::Guest), None, Some(ProjectRole::Member)),
            Perm::WriteTasks
        ));
        assert!(allowed(
            &p(Some(OrgRole::Guest), None, Some(ProjectRole::Member)),
            Perm::ReadTasks
        ));
        // other targets never have boards
        assert!(!allowed(
            &roles(TargetKind::Org, Some(OrgRole::Owner), None, None),
            Perm::ReadTasks
        ));
    }

    #[test]
    fn viewers_read_but_never_write() {
        let member = Some(OrgRole::Member);
        let ws = roles(TargetKind::Workspace, member, Some(WsRole::Viewer), None);
        for p in [Perm::ViewWorkspace, Perm::ReadTasks, Perm::ReadCollab] {
            assert!(allowed(&ws, p), "{p:?}");
        }
        for p in [
            Perm::WriteTasks,
            Perm::WriteCollab,
            Perm::ArrangeCollab,
            Perm::ManageCollab,
            Perm::ManageWorkspace,
            Perm::CreateProject,
            Perm::Publish,
            Perm::Approve,
        ] {
            assert!(!allowed(&ws, p), "{p:?}");
        }
        assert_eq!(collab_role(&ws), "viewer");
        // a project viewer, and a workspace viewer looking at a project of that workspace
        for r in [
            roles(TargetKind::Project, member, None, Some(ProjectRole::Viewer)),
            roles(TargetKind::Project, member, Some(WsRole::Viewer), None),
            roles(TargetKind::Project, member, Some(WsRole::Member), Some(ProjectRole::Viewer)),
            roles(TargetKind::Project, member, Some(WsRole::Viewer), Some(ProjectRole::Member)),
        ] {
            assert!(allowed(&r, Perm::ViewProject) && allowed(&r, Perm::ReadCollab) && allowed(&r, Perm::ReadTasks));
            assert!(!allowed(&r, Perm::WriteCollab) && !allowed(&r, Perm::ArrangeCollab) && !allowed(&r, Perm::WriteTasks));
            assert!(!allowed(&r, Perm::ManageCollab) && !allowed(&r, Perm::ManageProject));
            assert_eq!(collab_role(&r), "viewer");
        }
        // a managing role above the viewer membership wins
        let admin = roles(TargetKind::Workspace, Some(OrgRole::Admin), Some(WsRole::Viewer), None);
        assert!(allowed(&admin, Perm::WriteCollab) && allowed(&admin, Perm::ManageCollab));
        let pm = roles(TargetKind::Project, member, Some(WsRole::Viewer), Some(ProjectRole::Manager));
        assert!(allowed(&pm, Perm::WriteCollab) && allowed(&pm, Perm::ManageCollab));
        assert_eq!(collab_role(&pm), "manager");
    }

    #[test]
    fn collab_rooms_follow_the_scope_and_guests_stay_read_only() {
        let ws = |org, w| roles(TargetKind::Workspace, org, w, None);
        let member = ws(Some(OrgRole::Member), Some(WsRole::Member));
        assert!(allowed(&member, Perm::ReadCollab) && allowed(&member, Perm::WriteCollab) && allowed(&member, Perm::ArrangeCollab));
        assert!(!allowed(&member, Perm::ManageCollab));
        assert_eq!(collab_role(&member), "member");
        let guest = ws(Some(OrgRole::Guest), Some(WsRole::Member));
        assert!(allowed(&guest, Perm::ReadCollab));
        assert!(!allowed(&guest, Perm::WriteCollab) && !allowed(&guest, Perm::ArrangeCollab) && !allowed(&guest, Perm::ManageCollab));
        assert_eq!(collab_role(&guest), "guest");
        // a guest who is workspace admin still cannot drop rooms (guests manage nothing)
        assert!(!allowed(&ws(Some(OrgRole::Guest), Some(WsRole::Admin)), Perm::ManageCollab));
        let outsider = ws(Some(OrgRole::Member), None);
        assert!(!allowed(&outsider, Perm::ReadCollab) && !allowed(&outsider, Perm::WriteCollab));
        assert!(!allowed(&ws(None, Some(WsRole::Admin)), Perm::ReadCollab), "removed member");
        let wsadmin = ws(Some(OrgRole::Member), Some(WsRole::Admin));
        assert!(allowed(&wsadmin, Perm::ManageCollab));
        assert_eq!(collab_role(&wsadmin), "admin");
        let in_project = roles(TargetKind::Project, Some(OrgRole::Developer), Some(WsRole::Admin), None);
        assert!(allowed(&in_project, Perm::ManageCollab));
        assert_eq!(collab_role(&in_project), "manager");
        assert_eq!(collab_role(&roles(TargetKind::Project, Some(OrgRole::Developer), None, Some(ProjectRole::Member))), "developer");
        // rooms exist only in workspaces and projects
        let org = roles(TargetKind::Org, Some(OrgRole::Owner), None, None);
        assert!(!allowed(&org, Perm::ReadCollab) && !allowed(&org, Perm::WriteCollab) && !allowed(&org, Perm::ManageCollab));
    }

    #[test]
    fn guests_and_viewers_do_not_write_messages() {
        let member = Some(OrgRole::Member);
        let org = |role| roles(TargetKind::Org, Some(role), None, None);
        assert!(allowed(&org(OrgRole::Member), Perm::WriteMessages) && allowed(&org(OrgRole::Approver), Perm::WriteMessages));
        assert!(!allowed(&org(OrgRole::Guest), Perm::WriteMessages));
        assert!(!allowed(&roles(TargetKind::Org, None, None, None), Perm::WriteMessages), "removed member");
        let ws = |o, w| roles(TargetKind::Workspace, o, w, None);
        assert!(allowed(&ws(member, Some(WsRole::Member)), Perm::WriteMessages));
        assert!(!allowed(&ws(member, Some(WsRole::Viewer)), Perm::WriteMessages));
        assert!(!allowed(&ws(Some(OrgRole::Guest), Some(WsRole::Member)), Perm::WriteMessages));
        assert!(!allowed(&ws(member, None), Perm::WriteMessages), "cannot see the workspace");
        assert!(allowed(&ws(Some(OrgRole::Admin), Some(WsRole::Viewer)), Perm::WriteMessages), "an org admin above the viewer membership");
        assert!(!allowed(&roles(TargetKind::Project, member, Some(WsRole::Member), Some(ProjectRole::Viewer)), Perm::WriteMessages));
        assert!(allowed(&roles(TargetKind::Project, member, None, Some(ProjectRole::Member)), Perm::WriteMessages));
    }

    #[test]
    fn operator_is_owner_everywhere() {
        let mut r = roles(TargetKind::Project, None, None, None);
        r.is_operator = true;
        assert!(
            allowed(&r, Perm::ViewProject)
                && allowed(&r, Perm::Approve)
                && allowed(&r, Perm::ManageProject)
        );
        assert!(allowed(&r, Perm::Operate));
        assert!(!allowed(
            &roles(TargetKind::Portal, Some(OrgRole::Owner), None, None),
            Perm::Operate
        ));
    }
}
