//! Project CRUD and project-level PM metadata (status, health, targetDate, leadUserId).

use super::orgs::{find_project, find_ws, withdraw_scope_listings};
use super::{audit, check_slug, clean_name, conflict, double_option, merge_text, slugify, still_as_shown};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult, ScopeKind};
use serde::Deserialize;
use serde_json::{json, Value};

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
    /// What the sender saw in the fields it changes ([`still_as_shown`]).
    #[serde(default)]
    pub base: Option<Value>,
}

pub(crate) fn project_json(p: &Project, role: Option<String>) -> Value {
    json!({
        "id": p.id, "workspaceId": p.workspace_id, "orgId": p.org_id, "slug": p.slug, "name": p.name,
        "description": p.description, "status": p.status, "health": p.health,
        "targetDate": p.target_date, "leadUserId": p.lead_user_id,
        "createdAt": p.created_at, "createdBy": p.created_by, "role": role,
    })
}

pub(super) fn list_projects_inner(tx: &mut Tx<'_>, user: &User, w: &Workspace) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for p in tx.projects_for_workspace(&w.id)? {
        let role = tx.scope_member_role(MemberScope::Project, &p.id, &user.id)?;
        out.push(project_json(&p, role));
    }
    // Another workspace's project this one takes part in, for the people it chose.
    for (p, from) in super::project_shares::shared_here(tx, user, &w.id)? {
        let role = tx.scope_member_role(MemberScope::Project, &p.id, &user.id)?;
        let mut v = project_json(&p, role);
        v["sharedFrom"] = json!(from);
        out.push(v);
    }
    Ok(out)
}

fn clean_project_description(raw: &str) -> MiniResult<String> {
    if raw.chars().count() > 10_000 || raw.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')) {
        return Err(MiniError::invalid(
            "description must be at most 10,000 characters and contain no other control characters.",
        ));
    }
    Ok(raw.trim().to_owned())
}

fn validate_project_lead(tx: &mut Tx<'_>, org_id: &str, lead_id: &str, perm_needed: Perm, target: &Target, scope_label: &str) -> MiniResult<()> {
    let active = tx.org_member(org_id, lead_id)?.is_some_and(|m| m.status == MemberStatus::Active);
    let allowed = match tx.user_by_id(lead_id)? {
        Some(lead) => perm::can(tx, &lead, perm_needed, target)?,
        None => false,
    };
    if !active || !allowed {
        return Err(MiniError::invalid(format!(
            "leadUserId must identify an active member who can access this {scope_label}."
        )));
    }
    Ok(())
}

pub fn list_projects(tx: &mut Tx<'_>, user: &User, ws_id: &str) -> MiniResult<Value> {
    let w = find_ws(tx, ws_id)?;
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))?;
    Ok(json!({ "projects": list_projects_inner(tx, user, &w)? }))
}

pub fn create_project(tx: &mut Tx<'_>, user: &User, ws_id: &str, name: &str, slug: Option<&str>) -> MiniResult<Project> {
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

pub fn create_project_with_metadata(tx: &mut Tx<'_>, user: &User, ws_id: &str, input: ProjectCreateIn) -> MiniResult<Project> {
    let w = find_ws(tx, ws_id)?;
    perm::require(tx, user, Perm::CreateProject, &Target::Workspace(w.id.clone()))?;
    let name = clean_name(&input.name, "Project name")?;
    let there = tx.projects_for_workspace(&w.id)?;
    let slug = match input.slug.as_deref() {
        Some(s) if !s.trim().is_empty() => check_slug(s.trim())?,
        _ => {
            // Made from the letters a to z of the name. Another script has none, so names that differ can come out the same:
            // then the next free number goes behind. A project with this very name is one that is there already.
            let base = slugify(&name);
            let named = there.iter().any(|p| p.name.to_lowercase() == name.to_lowercase());
            let (mut slug, mut n) = (base.clone(), 2);
            while !named && there.iter().any(|p| p.slug == slug) {
                slug = format!("{}-{n}", base.chars().take(40).collect::<String>());
                n += 1;
            }
            slug
        }
    };
    if there.iter().any(|p| p.slug == slug) {
        return Err(conflict(format!("A project called '{slug}' already exists in this workspace.")));
    }
    let description = clean_project_description(&input.description.unwrap_or_default())?;
    let status = input.status.as_deref().map(ProjectStatus::parse).transpose()?.unwrap_or(ProjectStatus::Active);
    let health = input.health.as_deref().map(ProjectHealth::parse).transpose()?;
    let target_date = input.target_date.as_deref().map(crate::tasks::clean_due).transpose()?.flatten();
    if let Some(lead_id) = input.lead_user_id.as_deref() {
        validate_project_lead(tx, &w.org_id, lead_id, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()), "workspace")?;
    }
    let p = Project {
        id: new_id("prj"),
        workspace_id: w.id.clone(),
        org_id: w.org_id.clone(),
        slug,
        name,
        description,
        status,
        target_date,
        lead_user_id: input.lead_user_id,
        health,
        created_at: now_ms(),
        created_by: user.id.clone(),
    };
    tx.insert_project(&p)?;
    tx.set_scope_member(MemberScope::Project, &p.id, &user.id, ProjectRole::Manager.as_str())?;
    audit(tx, Some(&w.org_id), Some(user), "project.create", "project", &p.id, json!({"name": p.name, "workspaceId": w.id, "projectId": p.id}))?;
    Ok(p)
}

pub fn get_project(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let p = find_project(tx, id)?;
    perm::require(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?;
    let role = tx.scope_member_role(MemberScope::Project, &p.id, &user.id)?;
    Ok(json!({ "project": project_json(&p, role) }))
}

pub fn patch_project(tx: &mut Tx<'_>, user: &User, id: &str, mut patch: ProjectPatch) -> MiniResult<Value> {
    let mut p = find_project(tx, id)?;
    perm::require(tx, user, Perm::ManageProject, &Target::Project(p.id.clone()))?;
    let description = merge_text(patch.base.as_ref(), "description", &mut patch.description, &p.description);
    let now = project_json(&p, None);
    still_as_shown(patch.base.as_ref(), "this project", [
        ("name", patch.name.as_ref().map(|v| json!(v.trim())), now["name"].clone()),
        ("description", description, now["description"].clone()),
        ("status", patch.status.as_ref().map(|v| json!(v)), now["status"].clone()),
        ("targetDate", patch.target_date.as_ref().map(|v| json!(v)), now["targetDate"].clone()),
        ("leadUserId", patch.lead_user_id.as_ref().map(|v| json!(v)), now["leadUserId"].clone()),
        ("health", patch.health.as_ref().map(|v| json!(v)), now["health"].clone()),
    ])?;
    if let Some(n) = patch.name {
        p.name = clean_name(&n, "Project name")?;
    }
    if let Some(s) = patch.slug {
        let s = check_slug(&s)?;
        if tx.projects_for_workspace(&p.workspace_id)?.iter().any(|o| o.slug == s && o.id != p.id) {
            return Err(conflict(format!("A project called '{s}' already exists.")));
        }
        p.slug = s;
    }
    if let Some(description) = patch.description {
        p.description = clean_project_description(&description)?;
    }
    if let Some(status) = patch.status {
        p.status = ProjectStatus::parse(&status)?;
    }
    if let Some(target_date) = patch.target_date {
        p.target_date = target_date.map(|d| crate::tasks::clean_due(&d)).transpose()?.flatten();
    }
    if let Some(lead_user_id) = patch.lead_user_id {
        if let Some(lead_id) = &lead_user_id {
            validate_project_lead(tx, &p.org_id, lead_id, Perm::ViewProject, &Target::Project(p.id.clone()), "project")?;
        }
        p.lead_user_id = lead_user_id;
    }
    if let Some(health) = patch.health {
        p.health = health.as_deref().map(ProjectHealth::parse).transpose()?;
    }
    tx.update_project(&p)?;
    audit(tx, Some(&p.org_id), Some(user), "project.update", "project", &p.id, json!({"name": p.name, "workspaceId": p.workspace_id, "projectId": p.id}))?;
    get_project(tx, user, &p.id)
}

pub fn delete_project(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let p = find_project(tx, id)?;
    perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(p.workspace_id.clone()))?;
    withdraw_scope_listings(tx, ScopeKind::Project, &p.id, "Project deleted")?;
    tx.delete_app_config_scope("project", &p.id)?;
    tx.collab_delete_scope("project", &p.id)?;
    tx.conversations_delete_scope(&ConversationScope::Project { workspace: p.workspace_id.clone(), project: p.id.clone() })?;
    tx.revoke_snapshots_of_project(&p.id, now_ms(), &user.id)?;
    tx.delete_project(&p.id)?;
    audit(tx, Some(&p.org_id), Some(user), "project.delete", "project", &p.id, json!({"name": p.name}))?;
    Ok(json!({ "ok": true }))
}
