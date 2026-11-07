//! Team skills (docs/PORTAL_API.md § Team skills): versioned instructions an organisation shares with
//! its members' agents. Org level only.

use super::{audit, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde_json::{json, Value};

pub const MAX_BODY: usize = 64 * 1024;
pub const MAX_DESCRIPTION: usize = 300;
pub const MAX_SKILLS: usize = 100;

pub fn valid_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-' || *c == b'_')
}

fn view(tx: &mut dyn Tx, s: &SkillRow, with_body: bool) -> MiniResult<Value> {
    let mut v = json!({
        "name": s.name, "description": s.description, "version": s.version, "bytes": s.body.len(),
        "publishedBy": user_brief(tx, &s.created_by)?, "publishedAt": s.created_at,
    });
    if with_body {
        v["body"] = json!(s.body);
    }
    Ok(v)
}

pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for s in tx.skills_latest(&org.id)? {
        out.push(view(tx, &s, true)?);
    }
    Ok(json!({"skills": out}))
}

pub fn get(tx: &mut dyn Tx, user: &User, org_key: &str, name: &str, version: Option<i64>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let versions = tx.skill_versions(&org.id, name)?;
    let row = match version {
        Some(v) => versions.into_iter().find(|s| s.version == v),
        None => versions.into_iter().next(),
    }
    .ok_or_else(|| MiniError::not_found("Skill not found."))?;
    Ok(json!({"skill": view(tx, &row, true)?}))
}

pub fn versions(tx: &mut dyn Tx, user: &User, org_key: &str, name: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::PublishSkill, &Target::Org(org.id.clone()))?;
    let rows = tx.skill_versions(&org.id, name)?;
    if rows.is_empty() {
        return Err(MiniError::not_found("Skill not found."));
    }
    let mut out = Vec::new();
    for s in &rows {
        out.push(view(tx, s, false)?);
    }
    Ok(json!({"versions": out}))
}

pub fn publish(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::PublishSkill, &Target::Org(org.id.clone()))?;
    let name = body["name"].as_str().unwrap_or_default().trim().to_string();
    if !valid_name(&name) {
        return Err(MiniError::invalid(
            "A skill name is 1 to 64 lower case letters, digits, '-' or '_', starting with a letter or digit.",
        ));
    }
    let description = body["description"].as_str().unwrap_or_default().trim().to_string();
    if description.chars().count() > MAX_DESCRIPTION || description.contains('\n') {
        return Err(MiniError::invalid("A skill description is one line of up to 300 characters."));
    }
    let text = body["body"].as_str().unwrap_or_default().to_string();
    if text.trim().is_empty() || text.len() > MAX_BODY || text.contains('\0') {
        return Err(MiniError::invalid("A skill body is 1 byte to 64 KB of text."));
    }
    let latest = tx.skill_versions(&org.id, &name)?.into_iter().next();
    if let Some(l) = &latest {
        if l.body == text && l.description == description {
            return Ok(json!({"skill": view(tx, l, true)?}));
        }
    } else if tx.skill_names(&org.id)?.len() >= MAX_SKILLS {
        return Err(MiniError::invalid("An organization can have at most 100 skills."));
    }
    let row = SkillRow {
        org_id: org.id.clone(),
        version: tx.skill_max_version(&org.id, &name)? + 1,
        name: name.clone(),
        description,
        body: text,
        created_by: user.id.clone(),
        created_at: now_ms(),
        retracted_at: None,
    };
    tx.insert_skill(&row)?;
    audit(tx, Some(&org.id), Some(user), "skill.publish", "skill", &name, json!({"name": name, "version": row.version, "bytes": row.body.len()}))?;
    Ok(json!({"skill": view(tx, &row, true)?}))
}

pub fn retract(tx: &mut dyn Tx, user: &User, org_key: &str, name: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let n = tx.retract_skill(&org.id, name, now_ms())?;
    if n == 0 {
        return Err(MiniError::not_found("Skill not found."));
    }
    audit(tx, Some(&org.id), Some(user), "skill.retract", "skill", name, json!({"name": name, "versions": n}))?;
    Ok(json!({"ok": true}))
}
