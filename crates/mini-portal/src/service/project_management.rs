//! Project milestones, status updates and rollup summaries.

use crate::boardcfg;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::service::orgs::{find_project, find_ws as find_workspace};
use crate::service::projects::project_json as base_project_json;
use crate::service::{audit, clean_name, double_option};
use crate::store::Tx;
use crate::tasks::{self, TaskRow};
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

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

use tasks::clean_due as clean_date;

fn task_last_columns<'a>(
    tx: &mut dyn Tx,
    rows: impl IntoIterator<Item = &'a TaskRow>,
) -> MiniResult<HashMap<String, String>> {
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
        if let Some(column) = cfg.done_column() {
            last.insert(task.board_id.clone(), column.to_string());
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

pub(crate) fn update_json(tx: &mut dyn Tx, update: &ProjectUpdate) -> MiniResult<Value> {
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
    let update = insert_project_update(tx, user, project, input)?;
    Ok(json!({"update": update_json(tx, &update)?}))
}

fn insert_project_update(tx: &mut dyn Tx, user: &User, project: Project, input: ProjectUpdateIn) -> MiniResult<ProjectUpdate> {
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
    Ok(update)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckinOperationIn {
    pub health: String,
    pub body: String,
    pub expected_author_id: String,
    pub expected_org_id: String,
    pub expected_workspace_id: String,
}

fn checkin_project(tx: &mut dyn Tx, user: &User, project_id: &str, operation: &str) -> MiniResult<Project> {
    if !(16..=128).contains(&operation.len())
        || !operation.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err(MiniError::invalid("Invalid check-in operation ID."));
    }
    let project = find_project(tx, project_id)?;
    let target = Target::Project(project.id.clone());
    perm::require(tx, user, Perm::ViewProject, &target)?;
    perm::require(tx, user, Perm::WriteTasks, &target)?;
    Ok(project)
}

fn checkin_receipt(tx: &mut dyn Tx, project: &Project, operation: &str, state: &str, update: Option<&ProjectUpdate>) -> MiniResult<Value> {
    let mut receipt = json!({
        "state": state, "operationId": operation, "orgId": project.org_id, "workspaceId": project.workspace_id, "projectId": project.id
    });
    if let Some(update) = update {
        receipt["update"] = update_json(tx, update)?;
    }
    Ok(receipt)
}

fn recorded_checkin(tx: &mut dyn Tx, project: &Project, author: &str, update_id: &str) -> MiniResult<ProjectUpdate> {
    tx.project_update_by_id(update_id)?
        .filter(|u| u.org_id == project.org_id && u.project_id == project.id && u.author_id == author)
        .ok_or_else(|| MiniError::not_found("Recorded check-in is unavailable."))
}

pub fn read_checkin_operation(tx: &mut dyn Tx, user: &User, project_id: &str, operation: &str) -> MiniResult<Value> {
    let project = checkin_project(tx, user, project_id, operation)?;
    match tx.checkin_operation(&project.org_id, &project.id, &user.id, operation)? {
        None => checkin_receipt(tx, &project, operation, "not_recorded", None),
        Some(None) => checkin_receipt(tx, &project, operation, "removed", None),
        Some(Some(id)) => {
            let update = recorded_checkin(tx, &project, &user.id, &id)?;
            checkin_receipt(tx, &project, operation, "recorded", Some(&update))
        }
    }
}

pub fn write_checkin_operation(tx: &mut dyn Tx, user: &User, project_id: &str, operation: &str, input: CheckinOperationIn) -> MiniResult<Value> {
    let project = checkin_project(tx, user, project_id, operation)?;
    if input.expected_author_id != user.id {
        return Err(MiniError::forbidden("The signed-in author changed. Review the check-in again."));
    }
    if input.expected_org_id != project.org_id || input.expected_workspace_id != project.workspace_id {
        return Err(crate::service::conflict("The check-in project moved. Review the destination again."));
    }
    match tx.checkin_operation(&project.org_id, &project.id, &user.id, operation)? {
        Some(None) => checkin_receipt(tx, &project, operation, "removed", None),
        Some(Some(id)) => {
            let update = recorded_checkin(tx, &project, &user.id, &id)?;
            if update.health.as_str() != ProjectHealth::parse(&input.health)?.as_str() || update.body != input.body.trim() {
                return Err(crate::service::conflict("This check-in operation already has different details."));
            }
            checkin_receipt(tx, &project, operation, "recorded", Some(&update))
        }
        None => {
            let update = insert_project_update(tx, user, project.clone(), ProjectUpdateIn {
                health: input.health, title: None, body: input.body, sync_project_health: Some(false),
            })?;
            tx.insert_checkin_operation(&update, operation)?;
            checkin_receipt(tx, &project, operation, "recorded", Some(&update))
        }
    }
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

#[derive(Debug, Clone, Default)]
struct RollupData {
    tasks_by_project: HashMap<String, Vec<TaskRow>>,
    done_by_task: HashMap<String, bool>,
    blocked_by_project: HashMap<String, i64>,
    member_counts: HashMap<String, i64>,
    milestones_by_project: HashMap<String, Vec<Milestone>>,
    latest_update_by_project: HashMap<String, ProjectUpdate>,
}

fn rollup_tasks(
    tx: &mut dyn Tx,
    workspace_id: &str,
    project_id: Option<&str>,
) -> MiniResult<RollupData> {
    let tasks = match project_id {
        Some(id) => tx.tasks_for_project(id)?,
        None => tx.tasks_for_workspace(workspace_id)?,
    };
    let edges = tx.project_summary_dependency_edges(workspace_id, project_id)?;
    let mut loaded_ids: HashSet<_> = tasks.iter().map(|task| task.id.as_str()).collect();
    let mut external_blockers = Vec::new();
    for (_, blocker_id) in &edges {
        if loaded_ids.insert(blocker_id.as_str()) {
            external_blockers.extend(tx.task_by_id(blocker_id)?);
        }
    }

    let all_tasks = tasks.iter().chain(&external_blockers);
    let last_column = task_last_columns(tx, all_tasks.clone())?;
    let mut data = RollupData::default();
    for task in all_tasks {
        let done = last_column.get(&task.board_id) == Some(&task.column_id);
        data.done_by_task.insert(task.id.clone(), done);
    }
    let blocked_tasks: HashSet<_> = edges
        .into_iter()
        .filter(|(_, blocker_id)| data.done_by_task.get(blocker_id) == Some(&false))
        .map(|(task_id, _)| task_id)
        .collect();
    for task in tasks {
        if let Some(project_id) = &task.project_id {
            if blocked_tasks.contains(&task.id) {
                *data
                    .blocked_by_project
                    .entry(project_id.clone())
                    .or_default() += 1;
            }
            data.tasks_by_project
                .entry(project_id.clone())
                .or_default()
                .push(task);
        }
    }
    Ok(data)
}

fn rollup_data(tx: &mut dyn Tx, workspace: &Workspace) -> MiniResult<RollupData> {
    let mut data = rollup_tasks(tx, &workspace.id, None)?;
    data.member_counts = tx
        .project_member_counts_for_workspace(&workspace.id)?
        .into_iter()
        .collect();
    for milestone in tx.milestones_for_workspace(&workspace.id)? {
        if let Some(project_id) = &milestone.project_id {
            data.milestones_by_project
                .entry(project_id.clone())
                .or_default()
                .push(milestone);
        }
    }
    for update in tx.project_updates_for_workspace(&workspace.id)? {
        // A recurring check's digest (Prompt 34) is a report, not a person's check-in: it never sets the health.
        if tx.is_check_digest(&update.id)? {
            continue;
        }
        data.latest_update_by_project
            .entry(update.project_id.clone())
            .or_insert(update);
    }
    Ok(data)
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
    let mut project_json = base_project_json(project, role);
    project_json["effectiveHealth"] = json!(effective_health);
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

fn rollup_data_for_project(tx: &mut dyn Tx, project: &Project) -> MiniResult<RollupData> {
    let mut data = rollup_tasks(tx, &project.workspace_id, Some(&project.id))?;
    data.member_counts = tx
        .project_member_counts_for_workspace(&project.workspace_id)?
        .into_iter()
        .collect();
    data.milestones_by_project
        .insert(project.id.clone(), tx.milestones_for_project(&project.id)?);
    for update in tx.project_updates(&project.id, 50)? {
        if tx.is_check_digest(&update.id)? {
            continue;
        }
        data.latest_update_by_project.insert(project.id.clone(), update);
        break;
    }
    Ok(data)
}

pub fn project_summary_by_id(tx: &mut dyn Tx, user: &User, project_id: &str) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    perm::require(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )?;
    let data = rollup_data_for_project(tx, &project)?;
    let today = tasks::date_after(now_ms(), 0);
    Ok(json!({"summary": project_summary(tx, user, &project, &data, &today)?}))
}
