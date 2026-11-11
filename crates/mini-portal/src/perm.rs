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
    /// Create, edit, move and comment on tasks: org members except guests.
    WriteTasks,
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
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct OrgPolicy {
    pub approver_can_approve_org: bool,
    pub publish_requires_developer: bool,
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
    let publisher_role = match r.org {
        _ if op => true,
        Some(Guest) | None => false,
        Some(Member) => !r.policy.publish_requires_developer,
        Some(_) => true,
    };
    let t = r.target;
    match perm {
        Perm::Operate => op,
        Perm::ReadOrg => org_member,
        Perm::ManageMembers
        | Perm::ManageOrg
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
        Perm::WriteTasks => {
            let not_guest = op || r.org.map(|o| o != Guest).unwrap_or(false);
            not_guest
                && match t {
                    TargetKind::Workspace => can_see_ws,
                    TargetKind::Project => can_see_project,
                    _ => false,
                }
        }
        Perm::ManageProject => non_guest_member && (org_admin || ws_admin || pm),
        Perm::Publish => match t {
            TargetKind::User => r.own_user_scope,
            TargetKind::Public => true,
            TargetKind::Org => publisher_role,
            TargetKind::Workspace => publisher_role && can_see_ws,
            TargetKind::Project => publisher_role && can_see_project,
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

/// Resolves the caller's roles for `target` and checks `perm`.
pub fn can(tx: &mut dyn Tx, user: &User, perm: Perm, target: &Target) -> MiniResult<bool> {
    let roles = resolve(tx, user, target)?;
    Ok(allowed(&roles, perm))
}

/// Like [`can`], but returns `forbidden` (or `not_found` when the caller cannot even see it).
pub fn require(tx: &mut dyn Tx, user: &User, perm: Perm, target: &Target) -> MiniResult<()> {
    let roles = resolve(tx, user, target)?;
    if allowed(&roles, perm) {
        return Ok(());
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
        Err(MiniError::not_found("Not found."))
    }
}

pub fn resolve(tx: &mut dyn Tx, user: &User, target: &Target) -> MiniResult<Roles> {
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
        if tx.org_by_id(org_id)?.is_none() {
            return Err(MiniError::not_found("Organization not found."));
        }
        if let Some(m) = tx.org_member(org_id, &user.id)? {
            if m.status == MemberStatus::Active {
                r.org = Some(m.role);
            }
        }
        r.policy = org_policy(tx, org_id)?;
    }
    if r.org.is_some() || r.is_operator {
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
pub fn org_policy(tx: &mut dyn Tx, org_id: &str) -> MiniResult<OrgPolicy> {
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
    })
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
