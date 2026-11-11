//! Shared team bot blueprints: a role, instructions and guard rails an org (or one workspace) publishes so members
//! can add the bot to their own agent in one click. The portal stores the blueprint; running it is the member's agent.

use super::{audit, clean_name, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde_json::{json, Value};

pub const MAX_BOTS: usize = 100;
pub const MAX_ROLE: usize = 120;
pub const MAX_INSTRUCTIONS: usize = 8_000;
pub const MAX_ACTIONS: usize = 50;
pub const MODES: &[&str] = &["read", "ask"];

fn view(tx: &mut dyn Tx, b: &BotRow) -> MiniResult<Value> {
    Ok(json!({
        "id": b.id, "orgId": b.org_id, "workspaceId": b.workspace_id, "name": b.name, "role": b.role,
        "instructions": b.instructions, "defaultMode": b.default_mode, "recommendedModel": b.recommended_model,
        "scheduleHint": b.schedule_hint, "allowedActions": b.allowed_actions,
        "createdBy": b.created_by, "createdByUser": user_brief(tx, &b.created_by)?,
        "createdAt": b.created_at, "updatedAt": b.updated_at,
    }))
}

fn text(v: &Value, key: &str, max: usize, what: &str) -> MiniResult<Option<String>> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                return Ok(None);
            }
            if t.chars().count() > max || t.contains('\0') {
                return Err(MiniError::invalid(format!("{what} is at most {max} characters.")));
            }
            Ok(Some(t.to_string()))
        }
        Some(_) => Err(MiniError::invalid(format!("{what} must be text."))),
    }
}

/// An action pattern such as `notes.create.v1`, `notes.*` or `*`.
fn valid_action(a: &str) -> bool {
    !a.is_empty() && a.len() <= 100 && a.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '*' | ':'))
}

fn actions(v: &Value) -> MiniResult<Vec<String>> {
    let list = v.as_array().ok_or_else(|| MiniError::invalid("allowedActions must be a list."))?;
    if list.len() > MAX_ACTIONS {
        return Err(MiniError::invalid(format!("At most {MAX_ACTIONS} allowed actions.")));
    }
    let mut out: Vec<String> = Vec::new();
    for a in list {
        let a = a.as_str().unwrap_or_default().trim().to_string();
        if !valid_action(&a) {
            return Err(MiniError::invalid("An allowed action is letters, digits and . _ - : * (for example notes.* or teamboard.task.create.v1)."));
        }
        if !out.contains(&a) {
            out.push(a);
        }
    }
    Ok(out)
}

/// A workspace the bot is scoped to must be in the org, and the author must be able to see it.
fn scope_workspace(tx: &mut dyn Tx, user: &User, org: &Org, id: &str) -> MiniResult<String> {
    let ws = tx.workspace_by_id(id)?.filter(|w| w.org_id == org.id).ok_or_else(|| MiniError::invalid("That workspace is not in this organization."))?;
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))?;
    Ok(ws.id)
}

pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_publish = perm::can(tx, user, Perm::PublishBot, &Target::Org(org.id.clone()))?;
    let is_admin = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for b in tx.bots_for_org(&org.id)? {
        // A bot scoped to a workspace is shown to the people who can see that workspace.
        if let Some(w) = &b.workspace_id {
            if !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
                continue;
            }
        }
        let mut v = view(tx, &b)?;
        v["canEdit"] = json!(is_admin || (can_publish && b.created_by == user.id));
        out.push(v);
    }
    Ok(json!({"bots": out, "canPublish": can_publish}))
}

pub fn create(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::PublishBot, &Target::Org(org.id.clone()))?;
    let name = clean_name(body.get("name").and_then(Value::as_str).unwrap_or_default(), "A bot name")?;
    let role = text(&body, "role", MAX_ROLE, "The role")?.ok_or_else(|| MiniError::invalid("Describe the bot's role."))?;
    let instructions = text(&body, "instructions", MAX_INSTRUCTIONS, "The instructions")?.ok_or_else(|| MiniError::invalid("Write the bot's instructions."))?;
    let mode = body.get("defaultMode").and_then(Value::as_str).unwrap_or("ask");
    if !MODES.contains(&mode) {
        return Err(MiniError::invalid("defaultMode is 'read' or 'ask'."));
    }
    let workspace_id = match body.get("workspaceId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(w) => Some(scope_workspace(tx, user, &org, w)?),
        None => None,
    };
    if tx.bots_for_org(&org.id)?.len() >= MAX_BOTS {
        return Err(MiniError::invalid(format!("An organization can have at most {MAX_BOTS} team bots.")));
    }
    let now = now_ms();
    let bot = BotRow {
        id: new_id("bot"),
        org_id: org.id.clone(),
        workspace_id,
        name,
        role,
        instructions,
        default_mode: mode.to_string(),
        recommended_model: text(&body, "recommendedModel", 120, "The recommended model")?,
        schedule_hint: text(&body, "scheduleHint", 200, "The schedule hint")?,
        allowed_actions: match body.get("allowedActions") {
            None | Some(Value::Null) => Vec::new(),
            Some(a) => actions(a)?,
        },
        created_by: user.id.clone(),
        created_at: now,
        updated_at: now,
    };
    tx.insert_bot(&bot)?;
    audit(tx, Some(&org.id), Some(user), "bot.publish", "bot", &bot.id, json!({"name": bot.name, "role": bot.role, "workspaceId": bot.workspace_id, "defaultMode": bot.default_mode}))?;
    Ok(json!({"bot": view(tx, &bot)?}))
}

/// The bot, if `user` may change it: its author (while still allowed to publish) or an org admin.
fn editable(tx: &mut dyn Tx, user: &User, org: &Org, bot_id: &str) -> MiniResult<BotRow> {
    let bot = tx.bot_by_id(bot_id)?.filter(|b| b.org_id == org.id).ok_or_else(|| MiniError::not_found("Bot not found."))?;
    if let Some(w) = &bot.workspace_id {
        if !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
            return Err(MiniError::not_found("Bot not found."));
        }
    }
    let org_target = Target::Org(org.id.clone());
    if perm::can(tx, user, Perm::ManageOrg, &org_target)? || (bot.created_by == user.id && perm::can(tx, user, Perm::PublishBot, &org_target)?) {
        Ok(bot)
    } else {
        Err(MiniError::forbidden("Only the person who published this bot or an organization admin can change it."))
    }
}

pub fn patch(tx: &mut dyn Tx, user: &User, org_key: &str, bot_id: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut bot = editable(tx, user, &org, bot_id)?;
    let obj = body.as_object().ok_or_else(|| MiniError::invalid("Send a JSON object."))?;
    let mut changed: Vec<&str> = Vec::new();
    if obj.contains_key("name") {
        bot.name = clean_name(body["name"].as_str().unwrap_or_default(), "A bot name")?;
        changed.push("name");
    }
    if obj.contains_key("role") {
        bot.role = text(&body, "role", MAX_ROLE, "The role")?.ok_or_else(|| MiniError::invalid("Describe the bot's role."))?;
        changed.push("role");
    }
    if obj.contains_key("instructions") {
        bot.instructions = text(&body, "instructions", MAX_INSTRUCTIONS, "The instructions")?.ok_or_else(|| MiniError::invalid("Write the bot's instructions."))?;
        changed.push("instructions");
    }
    if let Some(m) = obj.get("defaultMode") {
        let m = m.as_str().unwrap_or_default();
        if !MODES.contains(&m) {
            return Err(MiniError::invalid("defaultMode is 'read' or 'ask'."));
        }
        bot.default_mode = m.to_string();
        changed.push("defaultMode");
    }
    if obj.contains_key("recommendedModel") {
        bot.recommended_model = text(&body, "recommendedModel", 120, "The recommended model")?;
        changed.push("recommendedModel");
    }
    if obj.contains_key("scheduleHint") {
        bot.schedule_hint = text(&body, "scheduleHint", 200, "The schedule hint")?;
        changed.push("scheduleHint");
    }
    if let Some(a) = obj.get("allowedActions") {
        bot.allowed_actions = if a.is_null() { Vec::new() } else { actions(a)? };
        changed.push("allowedActions");
    }
    if let Some(w) = obj.get("workspaceId") {
        bot.workspace_id = match w.as_str().filter(|s| !s.is_empty()) {
            Some(w) => Some(scope_workspace(tx, user, &org, w)?),
            None => None,
        };
        changed.push("workspaceId");
    }
    bot.updated_at = now_ms();
    tx.update_bot(&bot)?;
    audit(tx, Some(&org.id), Some(user), "bot.update", "bot", &bot.id, json!({"name": bot.name, "workspaceId": bot.workspace_id, "changed": changed}))?;
    Ok(json!({"bot": view(tx, &bot)?}))
}

pub fn delete(tx: &mut dyn Tx, user: &User, org_key: &str, bot_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let bot = editable(tx, user, &org, bot_id)?;
    tx.delete_bot(&bot.id)?;
    audit(tx, Some(&org.id), Some(user), "bot.delete", "bot", &bot.id, json!({"name": bot.name, "workspaceId": bot.workspace_id}))?;
    Ok(json!({"ok": true}))
}
