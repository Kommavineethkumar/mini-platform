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

fn scoped_view(tx: &mut dyn Tx, s: &ScopedSkillRow, with_body: bool) -> MiniResult<Value> {
    let mut view = json!({"name":s.name,"description":s.description,"version":s.version,"bytes":s.body.len(),
        "publishedBy":user_brief(tx,&s.created_by)?,"publishedAt":s.created_at,
        "scopeKind":s.scope_kind,"scopeId":s.scope_id});
    if with_body {
        view["body"] = json!(s.body);
    }
    Ok(view)
}

pub fn list_effective(tx: &mut dyn Tx, user: &User, org_key: &str, workspace_id: Option<&str>, project_id: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut by_name: std::collections::BTreeMap<String, Value> = std::collections::BTreeMap::new();
    for s in tx.skills_latest(&org.id)? {
        let mut v = view(tx, &s, true)?; v["scopeKind"] = json!("org"); v["scopeId"] = json!(org.id);
        by_name.insert(s.name, v);
    }
    if let Some(wid) = workspace_id {
        let ws = tx.workspace_by_id(wid)?.ok_or_else(|| MiniError::not_found("Workspace not found."))?;
        if ws.org_id != org.id { return Err(MiniError::invalid("workspace does not belong to this organization.")); }
        perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))?;
        for s in tx.scoped_skills_latest(&org.id, "workspace", wid)? { by_name.insert(s.name.clone(), scoped_view(tx, &s, true)?); }
    }
    if let Some(pid) = project_id {
        let p = tx.project_by_id(pid)?.ok_or_else(|| MiniError::not_found("Project not found."))?;
        if p.org_id != org.id || workspace_id.is_some_and(|w| w != p.workspace_id) { return Err(MiniError::invalid("project does not belong to the requested organization and workspace.")); }
        perm::require(tx, user, Perm::ViewProject, &Target::Project(p.id.clone()))?;
        for s in tx.scoped_skills_latest(&org.id, "project", pid)? { by_name.insert(s.name.clone(), scoped_view(tx, &s, true)?); }
    }
    Ok(json!({"skills":by_name.into_values().collect::<Vec<_>>()}))
}

fn scoped_target(tx: &mut dyn Tx, scope_kind: &str, scope_id: &str) -> MiniResult<(String, Target)> {
    match scope_kind {
        "workspace" => { let w=tx.workspace_by_id(scope_id)?.ok_or_else(||MiniError::not_found("Workspace not found."))?; Ok((w.org_id.clone(),Target::Workspace(w.id))) },
        "project" => { let p=tx.project_by_id(scope_id)?.ok_or_else(||MiniError::not_found("Project not found."))?; Ok((p.org_id.clone(),Target::Project(p.id))) },
        _ => Err(MiniError::invalid("scopeKind must be workspace or project.")),
    }
}

pub fn list_scoped(tx: &mut dyn Tx, user: &User, scope_kind: &str, scope_id: &str) -> MiniResult<Value> {
    let (org_id, target) = scoped_target(tx, scope_kind, scope_id)?;
    let read_perm = if scope_kind == "workspace" { Perm::ViewWorkspace } else { Perm::ViewProject };
    perm::require(tx, user, read_perm, &target)?;
    let mut out = Vec::new();
    for s in tx.scoped_skills_latest(&org_id, scope_kind, scope_id)? { out.push(scoped_view(tx, &s, true)?); }
    Ok(json!({"skills":out}))
}

pub fn get_scoped(tx: &mut dyn Tx, user: &User, scope_kind: &str, scope_id: &str, name: &str, version: Option<i64>) -> MiniResult<Value> {
    let (org_id, target) = scoped_target(tx, scope_kind, scope_id)?;
    let read_perm = if scope_kind == "workspace" { Perm::ViewWorkspace } else { Perm::ViewProject };
    perm::require(tx, user, read_perm, &target)?;
    let rows = tx.scoped_skill_versions(&org_id, scope_kind, scope_id, name)?;
    let row = match version {
        Some(version) => rows.into_iter().find(|s| s.version == version && s.retracted_at.is_none()),
        None => rows.into_iter().find(|s| s.retracted_at.is_none()),
    }
    .ok_or_else(|| MiniError::not_found("Skill not found."))?;
    Ok(json!({"skill": scoped_view(tx, &row, true)?}))
}

pub fn scoped_versions(tx: &mut dyn Tx, user: &User, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<Value> {
    let (org_id, target) = scoped_target(tx, scope_kind, scope_id)?;
    let read_perm = if scope_kind == "workspace" { Perm::ViewWorkspace } else { Perm::ViewProject };
    perm::require(tx, user, read_perm, &target)?;
    let rows = tx.scoped_skill_versions(&org_id, scope_kind, scope_id, name)?;
    if rows.is_empty() {
        return Err(MiniError::not_found("Skill not found."));
    }
    let mut versions = Vec::new();
    for row in rows {
        versions.push(scoped_view(tx, &row, false)?);
    }
    Ok(json!({"versions": versions}))
}

pub fn publish_scoped(tx: &mut dyn Tx, user: &User, scope_kind: &str, scope_id: &str, body: Value) -> MiniResult<Value> {
    let (org_id, target) = scoped_target(tx, scope_kind, scope_id)?;
    let publish_perm = if scope_kind == "workspace" { Perm::ManageWorkspace } else { Perm::ManageProject };
    perm::require(tx, user, publish_perm, &target)?;
    let name=body["name"].as_str().unwrap_or_default().trim().to_string();
    if !valid_name(&name) { return Err(MiniError::invalid("A skill name is 1 to 64 lower case letters, digits, '-' or '_', starting with a letter or digit.")); }
    let description=body["description"].as_str().unwrap_or_default().trim().to_string();
    if description.chars().count()>MAX_DESCRIPTION || description.contains('\n') || description.contains('\0') { return Err(MiniError::invalid("A skill description is one line of up to 300 characters.")); }
    let text=body["body"].as_str().unwrap_or_default().to_string();
    if text.trim().is_empty() || text.len()>MAX_BODY || text.contains('\0') { return Err(MiniError::invalid("A skill body is 1 byte to 64 KB of text.")); }
    let row=ScopedSkillRow { org_id:org_id.clone(), scope_kind:scope_kind.into(), scope_id:scope_id.into(), name:name.clone(), version:tx.scoped_skill_max_version(&org_id,scope_kind,scope_id,&name)?+1,
        description,body:text,created_by:user.id.clone(),created_at:now_ms(),retracted_at:None };
    tx.insert_scoped_skill(&row)?;
    audit(tx,Some(&org_id),Some(user),"skill.publish","skill",&name,json!({"scopeKind":scope_kind,"scopeId":scope_id,"workspaceId":if scope_kind=="workspace"{Some(scope_id)}else{None},"projectId":if scope_kind=="project"{Some(scope_id)}else{None},"version":row.version,"bytes":row.body.len()}))?;
    Ok(json!({"skill":scoped_view(tx,&row,true)?}))
}

pub fn retract_scoped(tx: &mut dyn Tx, user: &User, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<Value> {
    let (org_id,target)=scoped_target(tx,scope_kind,scope_id)?;
    let publish_perm=if scope_kind=="workspace" {Perm::ManageWorkspace}else{Perm::ManageProject};
    perm::require(tx,user,publish_perm,&target)?;
    let n=tx.retract_scoped_skill(&org_id,scope_kind,scope_id,name,now_ms())?;
    if n==0 {return Err(MiniError::not_found("Skill not found."));}
    audit(tx,Some(&org_id),Some(user),"skill.retract","skill",name,json!({"scopeKind":scope_kind,"scopeId":scope_id,"workspaceId":if scope_kind=="workspace"{Some(scope_id)}else{None},"projectId":if scope_kind=="project"{Some(scope_id)}else{None},"versions":n}))?;
    Ok(json!({"ok":true}))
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
