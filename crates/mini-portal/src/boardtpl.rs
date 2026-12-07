//! Board templates: ready-made columns and fields an org admin picks and adjusts (docs/PORTAL_API.md § Board templates).
//!
//! Four ship with the portal as data (`board_templates.json`): Simple, Software team, Support desk and Marketing.
//! Admins can save any board's setup as a custom template of the org. Applying a template writes the Team board's
//! settings (`columns`, `fields`, `cardFields`, `template`) at the org, a workspace or a project, through the same
//! path as any other app setting, so the permissions, the audit log and the "inherit" rules are the same.

use crate::appconfig::{self, Level, ScopeIds};
use crate::boardcfg::{self, TEAMBOARD_ID, TEMPLATE_KEYS};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::{audit, conflict, find_org, orgs};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

pub const MAX_CUSTOM_TEMPLATES: usize = 50;

fn builtins() -> &'static Vec<Value> {
    static B: OnceLock<Vec<Value>> = OnceLock::new();
    B.get_or_init(|| serde_json::from_str(include_str!("board_templates.json")).expect("board_templates.json is valid"))
}

/// A shipped template by id, as served (with `builtin: true`).
pub fn builtin(id: &str) -> Option<Value> {
    builtins().iter().find(|t| t["id"] == id).cloned().map(|mut t| {
        t["builtin"] = json!(true);
        t
    })
}

pub fn builtin_ids() -> Vec<String> {
    builtins().iter().filter_map(|t| t["id"].as_str().map(String::from)).collect()
}

fn custom_json(r: &BoardTemplateRow) -> Value {
    json!({
        "id": r.id, "name": r.name, "description": r.description, "builtin": false,
        "columns": r.config["columns"], "fields": r.config["fields"], "cardFields": r.config["cardFields"],
        "createdBy": r.created_by, "createdAt": r.created_at,
    })
}

fn find_template(tx: &mut dyn Tx, org_id: &str, id: &str) -> MiniResult<Value> {
    if let Some(t) = builtin(id) {
        return Ok(t);
    }
    match tx.board_template(id)? {
        Some(r) if r.org_id == org_id => Ok(custom_json(&r)),
        _ => Err(MiniError::not_found("Template not found.")),
    }
}

/// `GET /orgs/{org}/board-templates`: the shipped templates, then the org's own.
pub fn list_templates(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out: Vec<Value> = builtin_ids().iter().filter_map(|i| builtin(i)).collect();
    for r in tx.board_templates(&org.id)? {
        out.push(custom_json(&r));
    }
    Ok(json!({"templates": out}))
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SaveIn {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    /// The board to copy: a workspace's, a project's, or (neither) the org default.
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
}

/// `POST /orgs/{org}/board-templates`: saves a board's current setup as an org template (org admins).
pub fn save_template(tx: &mut dyn Tx, user: &User, org_key: &str, input: SaveIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let name = crate::service::clean_name(&input.name, "Template name")?;
    let existing = tx.board_templates(&org.id)?;
    if existing.len() >= MAX_CUSTOM_TEMPLATES {
        return Err(conflict(format!("An organization can keep {MAX_CUSTOM_TEMPLATES} custom templates. Delete one first.")));
    }
    let taken = builtin_ids().iter().filter_map(|i| builtin(i)).any(|t| t["name"].as_str().map(|n| n.eq_ignore_ascii_case(&name)).unwrap_or(false))
        || existing.iter().any(|t| t.name.eq_ignore_ascii_case(&name));
    if taken {
        return Err(conflict(format!("There is already a template called '{name}'.")));
    }
    let (ws, project) = match (input.project_id.as_deref().filter(|s| !s.is_empty()), input.workspace_id.as_deref().filter(|s| !s.is_empty())) {
        (Some(p), _) => {
            let p = orgs::find_project(tx, p)?;
            (Some(p.workspace_id.clone()), Some(p.id))
        }
        (None, Some(w)) => (Some(orgs::find_ws(tx, w)?.id), None),
        (None, None) => (None, None),
    };
    if let Some(w) = &ws {
        if orgs::find_ws(tx, w)?.org_id != org.id {
            return Err(MiniError::not_found("Workspace not found."));
        }
    }
    let layers = appconfig::load_layers(tx, &org.id, TEAMBOARD_ID, ws.as_deref(), project.as_deref())?;
    let cfg = boardcfg::from_effective(&boardcfg::effective_from_layers(&layers));
    let description = input.description.as_deref().map(str::trim).unwrap_or("").to_string();
    if description.chars().count() > 300 {
        return Err(MiniError::invalid("A template description is up to 300 characters."));
    }
    let row = BoardTemplateRow {
        id: new_id("btp"),
        org_id: org.id.clone(),
        name,
        description,
        config: json!({"columns": cfg.columns, "fields": cfg.fields, "cardFields": cfg.card_fields}),
        created_by: user.id.clone(),
        created_at: now_ms(),
    };
    tx.insert_board_template(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "board.template.create",
        "board_template",
        &row.id,
        json!({"name": row.name, "fields": cfg.fields.len(), "columns": cfg.columns.len(), "workspaceId": ws, "projectId": project}),
    )?;
    Ok(json!({"template": custom_json(&row)}))
}

/// `DELETE /orgs/{org}/board-templates/{id}`: custom templates only.
pub fn delete_template(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    if builtin(id).is_some() {
        return Err(MiniError::forbidden("The templates that ship with Mini cannot be deleted."));
    }
    let r = tx.board_template(id)?.filter(|r| r.org_id == org.id).ok_or_else(|| MiniError::not_found("Template not found."))?;
    tx.delete_board_template(&r.id)?;
    audit(tx, Some(&org.id), Some(user), "board.template.delete", "board_template", &r.id, json!({"name": r.name}))?;
    Ok(json!({"ok": true}))
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApplyIn {
    /// `org` (the default for everything), `workspace` or `project`.
    pub level: String,
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    /// Boards that have tasks in a column the template does not have: move those tasks to the template's first column.
    #[serde(default)]
    pub move_tasks: bool,
    /// Also clear this setup from the boards below the chosen level, so they follow it.
    #[serde(default)]
    pub reset_below: bool,
    /// Report what would happen and change nothing.
    #[serde(default)]
    pub dry_run: bool,
}

struct Move {
    board_id: String,
    label: String,
    from: String,
    from_name: String,
    to: String,
    to_name: String,
    tasks: i64,
}

/// `POST /orgs/{org}/board-templates/{id}/apply`.
pub fn apply_template(tx: &mut dyn Tx, user: &User, org_key: &str, template_id: &str, input: ApplyIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let level = Level::parse(&input.level)?;
    let target = match level {
        Level::Org => org.id.clone(),
        Level::Workspace => input.workspace_id.clone().filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid("workspaceId is required to apply a template to a workspace."))?,
        Level::Project => input.project_id.clone().filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid("projectId is required to apply a template to a project board."))?,
    };
    let scope = appconfig::resolve_level(tx, user, level, &target)?;
    if scope.org_id != org.id {
        return Err(MiniError::not_found("Not found."));
    }
    let tpl = find_template(tx, &org.id, template_id)?;
    let schema = appconfig::app_schema(tx, user, &org.id, TEAMBOARD_ID)?;

    // the template as a patch for the level
    let mut patch = Map::new();
    patch.insert("template".into(), json!(template_id));
    patch.insert("columns".into(), tpl["columns"].clone());
    patch.insert("fields".into(), tpl["fields"].clone());
    patch.insert("cardFields".into(), tpl["cardFields"].clone());
    patch.insert("onboarded".into(), json!(true));

    // what the level's row becomes, validated like any other write (without the guard: this function owns the plan)
    let level_id = scope.level_id(level);
    let mut next = appconfig::load_layer(tx, &org.id, TEAMBOARD_ID, level, &level_id)?.unwrap_or_default();
    for (k, v) in &patch {
        let def = schema.defs.iter().find(|d| &d.key == k).ok_or_else(|| MiniError::internal("Team board setting missing"))?;
        let v = appconfig::validate_value(def, v)?;
        next.insert(k.clone(), boardcfg::normalize_setting(k, v, next.get(k))?);
    }

    // Existing review configurations are project-pinned and cannot be rewritten by a template.
    if next.contains_key("reviewWorkflow") {
        return Err(conflict("Turn off this project's review workflow before applying a template."));
    }
    // which tasks would be left in a column that disappears
    let reset: &[&str] = if input.reset_below { TEMPLATE_KEYS } else { &[] };
    let impacts = boardcfg::column_impacts(tx, &scope, level, Some(&next), reset)?;
    let mut moves: Vec<Move> = Vec::new();
    let mut stuck: Vec<Value> = Vec::new();
    for i in &impacts {
        for o in &i.orphans {
            // a column of the same name keeps its tasks; otherwise they go to the first column, when allowed
            let by_name = i.new_columns.iter().find(|c| c.name.eq_ignore_ascii_case(&o.column_name));
            match (by_name, input.move_tasks) {
                (Some(c), _) => moves.push(Move { board_id: i.board_id.clone(), label: i.label.clone(), from: o.column_id.clone(), from_name: o.column_name.clone(), to: c.id.clone(), to_name: c.name.clone(), tasks: o.count }),
                (None, true) => {
                    let c = &i.new_columns[0];
                    moves.push(Move { board_id: i.board_id.clone(), label: i.label.clone(), from: o.column_id.clone(), from_name: o.column_name.clone(), to: c.id.clone(), to_name: c.name.clone(), tasks: o.count });
                }
                (None, false) => stuck.push(json!({"board": i.label, "column": o.column_name, "tasks": o.count, "firstColumn": i.new_columns[0].name})),
            }
        }
    }
    if !stuck.is_empty() {
        let n: i64 = stuck.iter().map(|s| s["tasks"].as_i64().unwrap_or(0)).sum();
        return Err(conflict(format!(
            "{n} task{} sit in columns that '{}' does not have. Choose to move them to the first column, or move them yourself first.",
            if n == 1 { "" } else { "s" },
            tpl["name"].as_str().unwrap_or("this template")
        ))
        .with_detail(json!({"reason": "columns_in_use", "boards": stuck})));
    }
    let moves_json: Vec<Value> = moves
        .iter()
        .map(|m| json!({"board": m.label, "boardId": m.board_id, "from": m.from_name, "to": m.to_name, "tasks": m.tasks}))
        .collect();
    if input.dry_run {
        return Ok(json!({"dryRun": true, "template": template_id, "level": level.as_str(), "moves": moves_json, "boards": impacts.len()}));
    }

    // write
    for m in &moves {
        crate::tasks::move_column_tasks(tx, &m.board_id, &m.from, &m.to)?;
    }
    appconfig::store_level(tx, user, TEAMBOARD_ID, &scope, level, &next)?;
    let mut cleared = 0;
    if input.reset_below {
        cleared = reset_lower_levels(tx, user, &scope, level)?;
    }
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "board.template.apply",
        "app",
        TEAMBOARD_ID,
        json!({"template": template_id, "name": tpl["name"], "level": level.as_str(), "scopeId": level_id,
               "workspaceId": scope.workspace_id, "projectId": scope.project_id,
               "tasksMoved": moves.iter().map(|m| m.tasks).sum::<i64>(), "overridesCleared": cleared}),
    )?;
    let config = appconfig::config_for_scope(tx, user, &schema, &scope)?;
    Ok(json!({"applied": {"template": template_id, "level": level.as_str(), "scopeId": level_id}, "moves": moves_json, "overridesCleared": cleared, "config": config}))
}

/// Drops the template keys from the rows below `level`; returns how many rows changed.
fn reset_lower_levels(tx: &mut dyn Tx, user: &User, scope: &ScopeIds, level: Level) -> MiniResult<usize> {
    let rows = tx.app_configs_for_app(&scope.org_id, TEAMBOARD_ID)?;
    let ws_projects: Vec<String> = match (level, &scope.workspace_id) {
        (Level::Workspace, Some(w)) => tx.projects_for_workspace(w)?.into_iter().map(|p| p.id).collect(),
        _ => vec![],
    };
    let mut changed = 0;
    for r in rows {
        let below = match level {
            Level::Org => r.level == "workspace" || r.level == "project",
            Level::Workspace => r.level == "project" && ws_projects.contains(&r.scope_id),
            Level::Project => false,
        };
        if !below || r.values.contains_key("reviewWorkflow") {
            continue;
        }
        let mut values = r.values.clone();
        for k in TEMPLATE_KEYS {
            values.remove(*k);
        }
        if values.len() == r.values.len() {
            continue;
        }
        let lvl = Level::parse(&r.level)?;
        let sc = ScopeIds {
            org_id: r.org_id.clone(),
            workspace_id: if lvl == Level::Workspace { Some(r.scope_id.clone()) } else { None },
            project_id: if lvl == Level::Project { Some(r.scope_id.clone()) } else { None },
        };
        appconfig::store_level(tx, user, TEAMBOARD_ID, &sc, lvl, &values)?;
        changed += 1;
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shipped_templates_are_valid_and_complete() {
        let ids = builtin_ids();
        assert!(ids.len() >= 4);
        for id in ["simple", "software", "support", "marketing"] {
            let t = builtin(id).unwrap_or_else(|| panic!("{id} ships"));
            let cols = boardcfg::normalize_columns(&t["columns"]).unwrap();
            let fields = boardcfg::normalize_fields(&t["fields"]).unwrap();
            assert!(!cols.is_empty() && !fields.is_empty(), "{id}");
            let card = boardcfg::normalize_card_fields(&t["cardFields"]).unwrap();
            assert!(card.iter().all(|c| fields.iter().any(|f| &f.id == c)), "{id}: card fields exist");
        }
        let names = |id: &str| -> Vec<String> {
            boardcfg::normalize_fields(&builtin(id).unwrap()["fields"]).unwrap().into_iter().map(|f| f.name).collect()
        };
        assert_eq!(names("software"), ["Type", "Priority", "Story points", "Sprint", "Component"]);
        assert_eq!(names("support"), ["Priority", "Customer", "Channel", "SLA due"]);
        assert_eq!(names("marketing"), ["Channel", "Campaign", "Publish date", "Owner"]);
        assert_eq!(names("simple"), ["Priority"]);
    }
}
