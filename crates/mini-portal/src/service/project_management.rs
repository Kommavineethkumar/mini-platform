//! Project milestones, status updates and rollup summaries.

use crate::boardcfg;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::service::{audit, clean_name};
use crate::store::Tx;
use crate::tasks::{self, TaskRow};
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

fn double_option<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(d)?))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MilestoneIn {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub due_date: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MilestonePatch {
    pub title: Option<String>,
    pub description: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub due_date: Option<Option<String>>,
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUpdateIn {
    pub health: String,
    #[serde(default)]
    pub title: Option<String>,
    pub body: String,
    #[serde(default)]
    pub sync_project_health: Option<bool>,
}

fn find_workspace(tx: &mut dyn Tx, id: &str) -> MiniResult<Workspace> {
    tx.workspace_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Workspace not found."))
}

fn find_project(tx: &mut dyn Tx, id: &str) -> MiniResult<Project> {
    tx.project_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Project not found."))
}

fn milestone_target(m: &Milestone) -> Target {
    m.project_id
        .as_ref()
        .map(|p| Target::Project(p.clone()))
        .unwrap_or_else(|| Target::Workspace(m.workspace_id.clone()))
}

fn milestone_manager_perm(m: &Milestone) -> Perm {
    if m.project_id.is_some() {
        Perm::ManageProject
    } else {
        Perm::ManageWorkspace
    }
}

fn clean_date(value: &str) -> MiniResult<Option<String>> {
    tasks::clean_due(value)
}

fn task_last_columns(tx: &mut dyn Tx, rows: &[TaskRow]) -> MiniResult<HashMap<String, String>> {
    let mut last = HashMap::new();
    for task in rows {
        if last.contains_key(&task.board_id) {
            continue;
        }
        let cfg = boardcfg::load_board_config(
            tx,
            &task.org_id,
            &task.workspace_id,
            task.project_id.as_deref(),
        )?;
        if let Some(column) = cfg.columns.last() {
            last.insert(task.board_id.clone(), column.id.clone());
        }
    }
    Ok(last)
}

fn progress(
    rows: &[TaskRow],
    last_columns: &HashMap<String, String>,
) -> HashMap<String, (i64, i64)> {
    let mut counts = HashMap::new();
    for task in rows {
        if let Some(milestone_id) = &task.milestone_id {
            let entry = counts.entry(milestone_id.clone()).or_insert((0, 0));
            entry.0 += 1;
            if last_columns
                .get(&task.board_id)
                .is_some_and(|last| last == &task.column_id)
            {
                entry.1 += 1;
            }
        }
    }
    counts
}

fn milestone_json(m: &Milestone, counts: &HashMap<String, (i64, i64)>) -> Value {
    let (total, done) = counts.get(&m.id).copied().unwrap_or_default();
    json!({
        "id": m.id, "orgId": m.org_id, "workspaceId": m.workspace_id, "projectId": m.project_id,
        "title": m.title, "description": m.description, "dueDate": m.due_date, "status": m.status,
        "createdBy": m.created_by, "createdAt": m.created_at, "updatedAt": m.updated_at,
        "totalTasks": total, "doneTasks": done,
    })
}

pub fn list_workspace_milestones(
    tx: &mut dyn Tx,
    user: &User,
    workspace_id: &str,
) -> MiniResult<Value> {
    let workspace = find_workspace(tx, workspace_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewWorkspace,
        &Target::Workspace(workspace.id.clone()),
    )?;
    let milestones = tx.milestones_for_workspace(&workspace.id)?;
    let rows = tx.tasks_for_workspace(&workspace.id)?;
    let columns = task_last_columns(tx, &rows)?;
    let counts = progress(&rows, &columns);
    Ok(
        json!({"milestones": milestones.iter().map(|m| milestone_json(m, &counts)).collect::<Vec<_>>() }),
    )
}

pub fn create_workspace_milestone(
    tx: &mut dyn Tx,
    user: &User,
    workspace_id: &str,
    input: MilestoneIn,
) -> MiniResult<Value> {
    let workspace = find_workspace(tx, workspace_id)?;
    perm::require(
        tx,
        user,
        Perm::ManageWorkspace,
        &Target::Workspace(workspace.id.clone()),
    )?;
    let title = clean_name(&input.title, "Milestone title")?;
    let description = input.description.trim().to_string();
    if description.chars().count() > 10_000
        || description
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(MiniError::invalid(
            "description must be at most 10,000 characters and contain no other control characters.",
        ));
    }
    let due_date = input
        .due_date
        .as_deref()
        .map(clean_date)
        .transpose()?
        .flatten();
    let now = now_ms();
    let milestone = Milestone {
        id: new_id("ms"),
        org_id: workspace.org_id.clone(),
        workspace_id: workspace.id.clone(),
        project_id: None,
        title,
        description,
        due_date,
        status: MilestoneStatus::Open,
        created_by: user.id.clone(),
        created_at: now,
        updated_at: now,
    };
    tx.insert_milestone(&milestone)?;
    audit(
        tx,
        Some(&milestone.org_id),
        Some(user),
        "milestone.create",
        "milestone",
        &milestone.id,
        json!({"workspaceId": milestone.workspace_id, "projectId": null, "title": milestone.title}),
    )?;
    Ok(json!({"milestone": milestone_json(&milestone, &HashMap::new())}))
}

pub fn list_project_milestones(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )?;
    let milestones = tx.milestones_for_project(&project.id)?;
    let rows = tx.tasks_for_project(&project.id)?;
    let columns = task_last_columns(tx, &rows)?;
    let counts = progress(&rows, &columns);
    Ok(
        json!({"milestones": milestones.iter().map(|m| milestone_json(m, &counts)).collect::<Vec<_>>() }),
    )
}

pub fn create_project_milestone(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
    input: MilestoneIn,
) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::ManageProject,
        &Target::Project(project.id.clone()),
    )?;
    let title = clean_name(&input.title, "Milestone title")?;
    let description = input.description.trim().to_string();
    if description.chars().count() > 10_000 || description.chars().any(char::is_control) {
        return Err(MiniError::invalid(
            "description must be at most 10,000 characters and contain no control characters.",
        ));
    }
    let due_date = input
        .due_date
        .as_deref()
        .map(clean_date)
        .transpose()?
        .flatten();
    let now = now_ms();
    let milestone = Milestone {
        id: new_id("ms"),
        org_id: project.org_id.clone(),
        workspace_id: project.workspace_id.clone(),
        project_id: Some(project.id.clone()),
        title,
        description,
        due_date,
        status: MilestoneStatus::Open,
        created_by: user.id.clone(),
        created_at: now,
        updated_at: now,
    };
    tx.insert_milestone(&milestone)?;
    audit(
        tx,
        Some(&milestone.org_id),
        Some(user),
        "milestone.create",
        "milestone",
        &milestone.id,
        json!({"workspaceId": milestone.workspace_id, "projectId": milestone.project_id, "title": milestone.title}),
    )?;
    Ok(json!({"milestone": milestone_json(&milestone, &HashMap::new())}))
}

pub fn patch_milestone(
    tx: &mut dyn Tx,
    user: &User,
    id: &str,
    patch: MilestonePatch,
) -> MiniResult<Value> {
    let mut milestone = tx
        .milestone_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Milestone not found."))?;
    let target = milestone_target(&milestone);
    perm::require(tx, user, milestone_manager_perm(&milestone), &target)?;
    if let Some(title) = patch.title {
        milestone.title = clean_name(&title, "Milestone title")?;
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
        milestone.description = description.trim().to_string();
    }
    if let Some(due_date) = patch.due_date {
        milestone.due_date = due_date.map(|d| clean_date(&d)).transpose()?.flatten();
    }
    if let Some(status) = patch.status {
        milestone.status = MilestoneStatus::parse(&status)?;
    }
    milestone.updated_at = now_ms();
    tx.update_milestone(&milestone)?;
    audit(
        tx,
        Some(&milestone.org_id),
        Some(user),
        "milestone.update",
        "milestone",
        &milestone.id,
        json!({"workspaceId": milestone.workspace_id, "projectId": milestone.project_id, "title": milestone.title}),
    )?;
    let rows = tx.tasks_for_workspace(&milestone.workspace_id)?;
    let columns = task_last_columns(tx, &rows)?;
    Ok(json!({"milestone": milestone_json(&milestone, &progress(&rows, &columns))}))
}

pub fn delete_milestone(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let milestone = tx
        .milestone_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Milestone not found."))?;
    perm::require(
        tx,
        user,
        milestone_manager_perm(&milestone),
        &milestone_target(&milestone),
    )?;
    tx.delete_milestone(&milestone.id)?;
    audit(
        tx,
        Some(&milestone.org_id),
        Some(user),
        "milestone.delete",
        "milestone",
        &milestone.id,
        json!({"workspaceId": milestone.workspace_id, "projectId": milestone.project_id, "title": milestone.title}),
    )?;
    Ok(json!({"ok": true}))
}

fn author_json(tx: &mut dyn Tx, author_id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(author_id)? {
        Some(u) => json!({"id": u.id, "name": u.name, "email": u.email}),
        None => json!({"id": author_id, "name": "Unknown", "email": ""}),
    })
}

fn update_json(tx: &mut dyn Tx, update: &ProjectUpdate) -> MiniResult<Value> {
    Ok(
        json!({"id": update.id, "projectId": update.project_id, "health": update.health, "title": update.title,
        "body": update.body, "author": author_json(tx, &update.author_id)?, "createdAt": update.created_at}),
    )
}

fn secret_error(title_hits: &[redact::Finding], body_hits: &[redact::Finding]) -> MiniError {
    let mut findings = Vec::new();
    findings.extend(
        title_hits
            .iter()
            .map(|f| json!({"field": "title", "kind": f.kind, "line": f.line})),
    );
    findings.extend(
        body_hits
            .iter()
            .map(|f| json!({"field": "body", "kind": f.kind, "line": f.line})),
    );
    MiniError::invalid("This update contains what looks like a secret. Remove it before posting.")
        .with_detail(json!({"code": "secret_detected", "findings": findings}))
}

pub fn list_project_updates(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
    limit: Option<i64>,
) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )?;
    let limit = limit.unwrap_or(50).clamp(1, 200);
    let mut updates = Vec::new();
    for update in tx.project_updates(&project.id, limit)? {
        updates.push(update_json(tx, &update)?);
    }
    Ok(json!({"updates": updates}))
}

pub fn create_project_update(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
    input: ProjectUpdateIn,
) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::WriteTasks,
        &Target::Project(project.id.clone()),
    )?;
    let health = ProjectHealth::parse(&input.health)?;
    let title = input
        .title
        .map(|title| title.trim().to_string())
        .filter(|title| !title.is_empty());
    if title
        .as_ref()
        .is_some_and(|t| t.chars().count() > 200 || t.chars().any(char::is_control))
    {
        return Err(MiniError::invalid(
            "title must be at most 200 characters and contain no control characters.",
        ));
    }
    let body = input.body.trim().to_string();
    if body.is_empty()
        || body.chars().count() > 10_000
        || body
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(MiniError::invalid("body must be 1–10,000 characters."));
    }
    let title_hits = title.as_deref().map(redact::scan).unwrap_or_default();
    let body_hits = redact::scan(&body);
    if !title_hits.is_empty() || !body_hits.is_empty() {
        return Err(secret_error(&title_hits, &body_hits));
    }
    let update = ProjectUpdate {
        id: new_id("pup"),
        project_id: project.id.clone(),
        org_id: project.org_id.clone(),
        workspace_id: project.workspace_id.clone(),
        author_id: user.id.clone(),
        health,
        title,
        body,
        created_at: now_ms(),
    };
    tx.insert_project_update(&update)?;
    if input.sync_project_health != Some(false) {
        let mut project = project;
        project.health = Some(health);
        tx.update_project(&project)?;
    }
    audit(
        tx,
        Some(&update.org_id),
        Some(user),
        "project_update.create",
        "project_update",
        &update.id,
        json!({"workspaceId": update.workspace_id, "projectId": update.project_id, "health": update.health, "title": update.title}),
    )?;
    Ok(json!({"update": update_json(tx, &update)?}))
}

pub fn delete_project_update(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let update = tx
        .project_update_by_id(id)?
        .ok_or_else(|| MiniError::not_found("Project update not found."))?;
    let project = find_project(tx, &update.project_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )?;
    perm::require(
        tx,
        user,
        Perm::WriteTasks,
        &Target::Project(project.id.clone()),
    )?;
    let manager = perm::can(
        tx,
        user,
        Perm::ManageProject,
        &Target::Project(project.id.clone()),
    )?;
    if update.author_id != user.id && !manager {
        return Err(MiniError::forbidden(
            "Only the author or a project manager can delete this update.",
        ));
    }
    tx.delete_project_update(&update.id)?;
    audit(
        tx,
        Some(&update.org_id),
        Some(user),
        "project_update.delete",
        "project_update",
        &update.id,
        json!({"workspaceId": update.workspace_id, "projectId": update.project_id, "health": update.health}),
    )?;
    Ok(json!({"ok": true}))
}

#[derive(Debug, Clone)]
struct RollupData {
    tasks_by_project: HashMap<String, Vec<TaskRow>>,
    done_by_task: HashMap<String, bool>,
    blocked_by_project: HashMap<String, i64>,
    member_counts: HashMap<String, i64>,
    milestones_by_project: HashMap<String, Vec<Milestone>>,
    latest_update_by_project: HashMap<String, ProjectUpdate>,
}

fn rollup_data(tx: &mut dyn Tx, workspace: &Workspace) -> MiniResult<RollupData> {
    let tasks = tx.tasks_for_org(&workspace.org_id, None)?;
    let last_column = task_last_columns(tx, &tasks)?;
    let mut tasks_by_project: HashMap<String, Vec<TaskRow>> = HashMap::new();
    let mut task_projects = HashMap::new();
    let mut done_by_task = HashMap::new();
    for task in tasks {
        let done = last_column
            .get(&task.board_id)
            .is_some_and(|column| column == &task.column_id);
        done_by_task.insert(task.id.clone(), done);
        if let Some(project_id) = &task.project_id {
            task_projects.insert(task.id.clone(), project_id.clone());
            tasks_by_project
                .entry(project_id.clone())
                .or_default()
                .push(task);
        }
    }
    let mut blocked_tasks = std::collections::HashSet::new();
    for (task_id, blocker_id) in tx.task_dependency_edges(&workspace.org_id)? {
        if task_projects.contains_key(&task_id) && done_by_task.get(&blocker_id) == Some(&false) {
            blocked_tasks.insert(task_id);
        }
    }
    let mut blocked_by_project = HashMap::new();
    for task_id in blocked_tasks {
        if let Some(project_id) = task_projects.get(&task_id) {
            *blocked_by_project.entry(project_id.clone()).or_insert(0) += 1;
        }
    }
    let member_counts = tx
        .project_member_counts_for_workspace(&workspace.id)?
        .into_iter()
        .collect();
    let mut milestones_by_project: HashMap<String, Vec<Milestone>> = HashMap::new();
    for milestone in tx.milestones_for_workspace(&workspace.id)? {
        if let Some(project_id) = &milestone.project_id {
            milestones_by_project
                .entry(project_id.clone())
                .or_default()
                .push(milestone);
        }
    }
    let mut latest_update_by_project = HashMap::new();
    for update in tx.project_updates_for_workspace(&workspace.id)? {
        latest_update_by_project
            .entry(update.project_id.clone())
            .or_insert(update);
    }
    Ok(RollupData {
        tasks_by_project,
        done_by_task,
        blocked_by_project,
        member_counts,
        milestones_by_project,
        latest_update_by_project,
    })
}

fn project_summary(
    tx: &mut dyn Tx,
    user: &User,
    project: &Project,
    data: &RollupData,
    today: &str,
) -> MiniResult<Value> {
    let own_tasks = data
        .tasks_by_project
        .get(&project.id)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let total = own_tasks.len() as i64;
    let done_count = own_tasks
        .iter()
        .filter(|t| data.done_by_task.get(&t.id) == Some(&true))
        .count() as i64;
    let overdue = own_tasks
        .iter()
        .filter(|t| {
            data.done_by_task.get(&t.id) != Some(&true)
                && t.due.as_deref().is_some_and(|date| date < today)
        })
        .count() as i64;
    let blocked = data
        .blocked_by_project
        .get(&project.id)
        .copied()
        .unwrap_or(0);
    let cfg = boardcfg::load_board_config(
        tx,
        &project.org_id,
        &project.workspace_id,
        Some(&project.id),
    )?;
    let by_column: Vec<Value> = cfg.columns.iter().map(|c| json!({"id": c.id, "name": c.name, "count": own_tasks.iter().filter(|t| t.column_id == c.id).count()})).collect();
    let milestones: &[Milestone] = data
        .milestones_by_project
        .get(&project.id)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let open_milestones = milestones
        .iter()
        .filter(|m| m.status == MilestoneStatus::Open)
        .count();
    let closed_milestones = milestones.len() - open_milestones;
    let today_due = milestones
        .iter()
        .filter(|m| m.status == MilestoneStatus::Open)
        .filter_map(|m| m.due_date.as_deref())
        .filter(|d| *d >= today)
        .min();
    let latest = data.latest_update_by_project.get(&project.id);
    let latest_update = latest
        .map(|u| update_json(tx, u))
        .transpose()?
        .unwrap_or(Value::Null);
    let lead = project
        .lead_user_id
        .as_deref()
        .map(|id| author_json(tx, id))
        .transpose()?
        .unwrap_or(Value::Null);
    let role = tx.scope_member_role(MemberScope::Project, &project.id, &user.id)?;
    let effective_health = project.health.or_else(|| latest.map(|u| u.health));
    let project_json = json!({"id": project.id, "workspaceId": project.workspace_id, "orgId": project.org_id, "slug": project.slug,
        "name": project.name, "description": project.description, "status": project.status, "targetDate": project.target_date,
        "health": project.health, "effectiveHealth": effective_health, "leadUserId": project.lead_user_id, "createdAt": project.created_at, "createdBy": project.created_by, "role": role});
    Ok(json!({
        "effectiveHealth": effective_health,
        "project": project_json,
        "lead": lead,
        "memberCount": data.member_counts.get(&project.id).copied().unwrap_or(0),
        "tasks": {"total": total, "open": total - done_count, "done": done_count, "overdue": overdue, "blocked": blocked, "byColumn": by_column},
        "milestones": {"open": open_milestones, "closed": closed_milestones, "nextDue": today_due},
        "latestUpdate": latest_update,
    }))
}

pub fn workspace_project_summaries(
    tx: &mut dyn Tx,
    user: &User,
    workspace_id: &str,
) -> MiniResult<Value> {
    let workspace = find_workspace(tx, workspace_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewWorkspace,
        &Target::Workspace(workspace.id.clone()),
    )?;
    let today = tasks::date_after(now_ms(), 0);
    let projects = tx.projects_for_workspace(&workspace.id)?;
    let data = rollup_data(tx, &workspace)?;
    let mut summaries = Vec::new();
    for project in projects {
        if perm::can(
            tx,
            user,
            Perm::ViewProject,
            &Target::Project(project.id.clone()),
        )? {
            summaries.push(project_summary(tx, user, &project, &data, &today)?);
        }
    }
    Ok(json!({"projects": summaries}))
}

pub fn project_summary_by_id(tx: &mut dyn Tx, user: &User, project_id: &str) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )?;
    let workspace = find_workspace(tx, &project.workspace_id)?;
    let data = rollup_data(tx, &workspace)?;
    let today = tasks::date_after(now_ms(), 0);
    Ok(json!({"summary": project_summary(tx, user, &project, &data, &today)?}))
}
