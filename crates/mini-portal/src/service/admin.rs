//! Templates, policies, audit, devices, agent requests, org overview and operator views.

use super::*;
use crate::store::CountTable;
use mini_contract::ScopeKind;
use std::collections::BTreeMap;

// ---------------------------------------------------------------- templates

fn check_items(tx: &mut Tx<'_>, items: &[TemplateItem]) -> MiniResult<()> {
    let mut seen = std::collections::HashSet::new();
    if items.len() > 200 {
        return Err(MiniError::invalid("A template can list at most 200 apps."));
    }
    for i in items {
        if !seen.insert(i.package_id.clone()) {
            return Err(MiniError::invalid(format!("{} is listed twice.", i.package_id)));
        }
        if tx.package_by_id(&i.package_id)?.is_none() {
            return Err(MiniError::invalid(format!("Unknown package {}.", i.package_id)));
        }
        if i.required {
            let version = match &i.version {
                Some(version) => tx.version(&i.package_id, version)?,
                None => tx.versions(&i.package_id)?.into_iter().max_by_key(|v| semver::Version::parse(&v.version).ok()),
            };
            if version.is_some_and(|v| v.manifest["audience"].as_str() == Some("person")) {
                return Err(MiniError::invalid(format!("{} is person-only and cannot be required by an organisation or workspace template.", i.package_id)));
            }
        }
        if let Some(v) = &i.version {
            if tx.version(&i.package_id, v)?.is_none() {
                return Err(MiniError::invalid(format!("{} has no version {v}.", i.package_id)));
            }
        }
    }
    Ok(())
}

pub fn create_template(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    scope_kind: ScopeKind,
    scope_id: Option<&str>,
    name: &str,
    items: Vec<TemplateItem>,
) -> MiniResult<Template> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let scope_id = template_scope(tx, &org.id, scope_kind, scope_id)?;
    insert_template(tx, user, org.id, scope_kind, scope_id, name, items)
}

fn template_scope(tx: &mut Tx<'_>, org: &str, scope_kind: ScopeKind, scope_id: Option<&str>) -> MiniResult<String> {
    match scope_kind {
        ScopeKind::Org => Ok(org.to_string()),
        ScopeKind::Workspace => {
            let w = orgs::find_ws(tx, scope_id.ok_or_else(|| MiniError::invalid("scopeId is required for workspace templates."))?)?;
            if w.org_id != org {
                return Err(MiniError::invalid("That workspace is not in this organisation."));
            }
            Ok(w.id)
        }
        _ => Err(MiniError::invalid("Templates are for an org or a workspace.")),
    }
}

fn insert_template(tx: &mut Tx<'_>, user: &User, org: String, scope_kind: ScopeKind, scope_id: String, name: &str, items: Vec<TemplateItem>) -> MiniResult<Template> {
    check_items(tx, &items)?;
    let t = Template {
        id: new_id("tpl"),
        org_id: org,
        scope_kind,
        scope_id,
        name: clean_name(name, "Template name")?,
        items,
        updated_by: user.id.clone(),
        updated_at: now_ms(),
    };
    tx.insert_template(&t)?;
    audit(tx, Some(&t.org_id), Some(user), "template.create", "template", &t.id, json!({"name": t.name, "items": t.items.len()}))?;
    Ok(t)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TemplateCreationIn {
    expected_actor_id: String,
    expected_org_id: String,
    scope_kind: ScopeKind,
    scope_id: String,
    name: String,
    items: Vec<TemplateItem>,
}

fn template_operation_org(tx: &mut Tx<'_>, user: &User, org_key: &str, operation: &str) -> MiniResult<Org> {
    if !(16..=128).contains(&operation.len())
        || !operation.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err(MiniError::invalid("Invalid template operation ID."));
    }
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    Ok(org)
}

fn template_receipt(org: &str, operation: &str, state: &str) -> Value {
    json!({"orgId": org, "operationId": operation, "state": state})
}

fn recorded_template(tx: &mut Tx<'_>, org: &str, id: &str) -> MiniResult<Template> {
    tx.template_by_id(id)?.filter(|t| t.org_id == org)
        .ok_or_else(|| MiniError::not_found("Recorded template is unavailable."))
}

fn existing_template_receipt(t: &Template, operation: &str, created_at: i64) -> Value {
    let mut result = template_receipt(&t.org_id, operation, if t.updated_at == created_at { "recorded" } else { "changed" });
    result["templateId"] = json!(t.id);
    result["scopeKind"] = json!(t.scope_kind);
    result["scopeId"] = json!(t.scope_id);
    result["createdAt"] = json!(created_at);
    result
}

pub fn read_template_creation(tx: &mut Tx<'_>, user: &User, org_key: &str, operation: &str) -> MiniResult<Value> {
    let org = template_operation_org(tx, user, org_key, operation)?;
    let Some(receipt) = tx.template_creation(&org.id, &user.id, operation)? else {
        return Ok(template_receipt(&org.id, operation, "not_recorded"));
    };
    template_creation_outcome(tx, &org.id, operation, receipt)
}

fn template_creation_outcome(tx: &mut Tx<'_>, org: &str, operation: &str, receipt: crate::store::TemplateCreation) -> MiniResult<Value> {
    if receipt.closed {
        return Ok(template_receipt(org, operation, "closed"));
    }
    let Some(id) = receipt.template_id else {
        return Ok(template_receipt(org, operation, "removed"));
    };
    let t = recorded_template(tx, org, &id)?;
    Ok(existing_template_receipt(&t, operation, receipt.created_at))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TemplateCreationCloseIn {
    expected_actor_id: String,
    expected_org_id: String,
}

pub fn close_template_creation(tx: &mut Tx<'_>, user: &User, org_key: &str, operation: &str, input: TemplateCreationCloseIn) -> MiniResult<Value> {
    let org = template_operation_org(tx, user, org_key, operation)?;
    verify_template_actor(user, &org, &input.expected_actor_id, &input.expected_org_id)?;
    if let Some(receipt) = tx.template_creation(&org.id, &user.id, operation)? {
        return template_creation_outcome(tx, &org.id, operation, receipt);
    }
    tx.close_template_creation(&org.id, &user.id, operation, now_ms())?;
    Ok(template_receipt(&org.id, operation, "closed"))
}

fn verify_template_actor(user: &User, org: &Org, actor: &str, org_id: &str) -> MiniResult<()> {
    if actor != user.id {
        return Err(MiniError::forbidden("The signed-in administrator changed. Review the template again."));
    }
    if org_id != org.id {
        return Err(conflict("The organisation changed. Review the template again."));
    }
    Ok(())
}

pub fn write_template_creation(tx: &mut Tx<'_>, user: &User, org_key: &str, operation: &str, input: TemplateCreationIn) -> MiniResult<Value> {
    let org = template_operation_org(tx, user, org_key, operation)?;
    verify_template_actor(user, &org, &input.expected_actor_id, &input.expected_org_id)?;
    if let Some(receipt) = tx.template_creation(&org.id, &user.id, operation)? {
        let Some(id) = &receipt.template_id else {
            return template_creation_outcome(tx, &org.id, operation, receipt);
        };
        let t = recorded_template(tx, &org.id, id)?;
        if t.updated_at != receipt.created_at {
            return Ok(existing_template_receipt(&t, operation, receipt.created_at));
        }
        if t.scope_kind != input.scope_kind || t.scope_id != input.scope_id || t.name != clean_name(&input.name, "Template name")? || t.items != input.items {
            return Err(conflict("This operation already recorded different template details."));
        }
        return Ok(existing_template_receipt(&t, operation, receipt.created_at));
    }
    let scope_id = template_scope(tx, &org.id, input.scope_kind, Some(&input.scope_id))?;
    if scope_id != input.scope_id {
        return Err(conflict("The template destination changed. Review it again."));
    }
    let t = insert_template(tx, user, org.id, input.scope_kind, scope_id, &input.name, input.items)?;
    tx.record_template_creation(&t, operation)?;
    Ok(existing_template_receipt(&t, operation, t.updated_at))
}

pub fn list_templates(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    // The org's own templates apply to everyone in it; a workspace's are for the people who can open that workspace.
    let mut templates = Vec::new();
    for t in tx.templates_for_org(&org.id)? {
        if t.scope_kind != ScopeKind::Workspace || perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(t.scope_id.clone()))? {
            templates.push(t);
        }
    }
    Ok(json!({"templates": templates}))
}

#[derive(Debug, Deserialize)]
pub struct TemplatePatch {
    pub name: Option<String>,
    pub items: Option<Vec<TemplateItem>>,
}

fn template_for_edit(tx: &mut Tx<'_>, user: &User, id: &str, expected: Option<i64>) -> MiniResult<Template> {
    let t = tx.template_by_id(id)?.ok_or_else(|| MiniError::not_found("Template not found."))?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(t.org_id.clone()))?;
    if expected.is_some_and(|stamp| stamp != t.updated_at) {
        return Err(MiniError::new(ErrorCode::Conflict, "This template changed. Review its current apps before trying again."));
    }
    Ok(t)
}

pub fn update_template(tx: &mut Tx<'_>, user: &User, id: &str, p: TemplatePatch) -> MiniResult<Template> {
    update_template_at(tx, user, id, p, None)
}

pub fn update_template_at(tx: &mut Tx<'_>, user: &User, id: &str, p: TemplatePatch, expected: Option<i64>) -> MiniResult<Template> {
    let mut t = template_for_edit(tx, user, id, expected)?;
    if let Some(n) = p.name {
        t.name = clean_name(&n, "Template name")?;
    }
    if let Some(items) = p.items {
        check_items(tx, &items)?;
        t.items = items;
    }
    t.updated_by = user.id.clone();
    let next = t.updated_at.checked_add(1).ok_or_else(|| MiniError::new(ErrorCode::Conflict, "This template cannot be advanced."))?;
    t.updated_at = now_ms().max(next);
    tx.update_template(&t)?;
    audit(tx, Some(&t.org_id), Some(user), "template.update", "template", &t.id, json!({"name": t.name, "items": t.items.len()}))?;
    Ok(t)
}

pub fn delete_template(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    delete_template_at(tx, user, id, None)
}

pub fn delete_template_at(tx: &mut Tx<'_>, user: &User, id: &str, expected: Option<i64>) -> MiniResult<Value> {
    let t = template_for_edit(tx, user, id, expected)?;
    tx.delete_template(&t.id)?;
    audit(tx, Some(&t.org_id), Some(user), "template.delete", "template", &t.id, json!({"name": t.name}))?;
    Ok(json!({"ok": true}))
}

/// Apps a member should have for an org (and optionally a workspace): org templates, then workspace
/// templates overriding per package, plus listings marked `required` in those scopes. Nothing is
/// installed server-side; hosts install what this returns.
pub fn effective_template(tx: &mut Tx<'_>, user: &User, org_key: &str, ws: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let ws = match ws.filter(|w| !w.is_empty()) {
        Some(w) => {
            let w = orgs::find_ws(tx, w)?;
            if w.org_id != org.id {
                return Err(MiniError::invalid("That workspace is not in this organisation."));
            }
            perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))?;
            Some(w)
        }
        None => None,
    };
    let templates = tx.templates_for_org(&org.id)?;
    // packageId → (item, source, templateId)
    let mut merged: BTreeMap<String, (TemplateItem, &'static str, String)> = BTreeMap::new();
    for t in templates.iter().filter(|t| t.scope_kind == ScopeKind::Org) {
        for i in &t.items {
            merged.insert(i.package_id.clone(), (i.clone(), "org", t.id.clone()));
        }
    }
    if let Some(w) = &ws {
        for t in templates.iter().filter(|t| t.scope_kind == ScopeKind::Workspace && t.scope_id == w.id) {
            for i in &t.items {
                merged.insert(i.package_id.clone(), (i.clone(), "workspace", t.id.clone()));
            }
        }
    }
    let catalog = packages::catalog_items(tx, user, Some(&org.id), ws.as_ref().map(|w| w.id.as_str()), None, None)?;
    // A retired app is put on nobody's Mini, whoever once asked for it.
    for id in tx.app_retired_in(&org.id)? {
        merged.remove(&id);
    }
    let catalog = catalog.into_iter().filter(|c| c["retired"].is_null());
    let by_pkg: BTreeMap<String, Value> =
        catalog.map(|c| (c["packageId"].as_str().unwrap_or_default().to_string(), c)).collect();
    // required listings count as required template items
    for (pid, c) in &by_pkg {
        let required = c["availability"] == "required";
        let scope_kind = c["scopeKind"].as_str().unwrap_or_default();
        if required && (scope_kind == "org" || scope_kind == "workspace") {
            let entry = merged.entry(pid.clone()).or_insert_with(|| {
                (TemplateItem { package_id: pid.clone(), version: None, required: true }, "listing", String::new())
            });
            entry.0.required = true;
        }
    }
    let mut items = Vec::new();
    for (pid, (item, source, tid)) in merged {
        let c = by_pkg.get(&pid);
        let version = item.version.clone().or_else(|| c.and_then(|c| c["version"].as_str().map(String::from)));
        items.push(json!({
            "packageId": pid, "version": version, "required": item.required, "source": source,
            "templateId": if tid.is_empty() { Value::Null } else { Value::String(tid) },
            "available": c.is_some(),
            "name": c.map(|c| c["name"].clone()), "icon": c.map(|c| c["icon"].clone()),
            "sha256": c.filter(|c| c["version"].as_str() == version.as_deref()).map(|c| c["sha256"].clone()),
        }));
    }
    Ok(json!({"orgId": org.id, "workspaceId": ws.map(|w| w.id), "items": items}))
}

// ---------------------------------------------------------------- policies

pub fn list_policies(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    // A draft is for the people who write it; everyone reads what is published.
    let editor = perm::can(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for area in PolicyArea::ALL {
        let published = tx.policy_published(&org.id, *area)?;
        let draft = if editor { tx.policy_draft(&org.id, *area)? } else { None };
        out.push(json!({"area": area, "published": published, "draft": draft}));
    }
    Ok(json!({"policies": out}))
}

/// What a host needs: the **published** policies of the org, readable by any active member.
pub fn effective_policy(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = serde_json::Map::new();
    for area in PolicyArea::ALL {
        if let Some(p) = tx.policy_published(&org.id, *area)? {
            let by = user_brief(tx, &p.published_by)?;
            out.insert(area.as_str().to_string(), json!({"version": p.version, "publishedAt": p.published_at, "publishedBy": by, "json": p.json}));
        }
    }
    Ok(json!({"orgId": org.id, "policies": out}))
}

/// What the Portal refuses in a policy, whichever way it is written.
fn check_policy(area: PolicyArea, json: &Value) -> MiniResult<()> {
    if !json.is_object() {
        return Err(MiniError::invalid("A policy must be a JSON object."));
    }
    if area == PolicyArea::Data {
        if let Some(v) = json.get("snapshotPayloadLimitBytes") {
            if v.as_u64().is_none_or(|n| n > 1_099_511_627_776) {
                return Err(MiniError::invalid("snapshotPayloadLimitBytes must be a whole number from 0 to 1099511627776."));
            }
        }
    }
    for key in ["reviewOwnPublish", "memberShare"] {
        if area == PolicyArea::Publishing && json.get(key).is_some_and(|v| !v.is_boolean()) {
            return Err(MiniError::invalid(format!("{key} must be true or false.")));
        }
    }
    if serde_json::to_vec(&json).map(|v| v.len()).unwrap_or(0) > 256 * 1024 {
        return Err(MiniError::invalid("A policy must be under 256 KB."));
    }
    Ok(())
}

/// `expected`: the time of the version the person was looking at (the draft, else the published one, 0 for neither).
fn still_that_policy(tx: &mut Tx<'_>, org: &str, area: PolicyArea, expected: Option<i64>) -> MiniResult<()> {
    let Some(seen) = expected else { return Ok(()) };
    let now = match tx.policy_draft(org, area)? {
        Some(d) => Some(d),
        None => tx.policy_published(org, area)?,
    };
    super::still_that_version(seen, now.as_ref().map(|p| p.published_at), "this policy", "policy", || json!(now))
}

pub fn put_policy_draft(tx: &mut Tx<'_>, user: &User, org_key: &str, area: &str, body: Value, expected: Option<i64>) -> MiniResult<Policy> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = PolicyArea::parse(area)?;
    still_that_policy(tx, &org.id, area, expected)?;
    let json = match body {
        Value::Object(mut m) if m.len() == 1 && m.contains_key("json") => m.remove("json").unwrap_or(Value::Null),
        other => other,
    };
    check_policy(area, &json)?;
    let next = tx.policy_published(&org.id, area)?.map(|p| p.version + 1).unwrap_or(1);
    let now = now_ms();
    let p = match tx.policy_draft(&org.id, area)? {
        Some(mut d) => {
            d.json = json;
            d.version = next;
            d.published_by = user.id.clone();
            d.published_at = now;
            tx.update_policy(&d)?;
            d
        }
        None => {
            let d = Policy {
                id: new_id("pol"),
                org_id: org.id.clone(),
                area,
                version: next,
                json,
                published_by: user.id.clone(),
                published_at: now,
                is_draft: true,
            };
            tx.insert_policy(&d)?;
            d
        }
    };
    audit(tx, Some(&org.id), Some(user), "policy.draft", "policy", &p.id, json!({"area": area, "version": p.version}))?;
    Ok(p)
}

pub fn publish_policy(tx: &mut Tx<'_>, user: &User, org_key: &str, area: &str, expected: Option<i64>) -> MiniResult<Policy> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = PolicyArea::parse(area)?;
    still_that_policy(tx, &org.id, area, expected)?;
    let mut d = tx.policy_draft(&org.id, area)?.ok_or_else(|| MiniError::not_found("There is no draft to publish."))?;
    d.version = tx.policy_published(&org.id, area)?.map(|p| p.version + 1).unwrap_or(1);
    d.is_draft = false;
    d.published_by = user.id.clone();
    d.published_at = now_ms();
    tx.update_policy(&d)?;
    audit(tx, Some(&org.id), Some(user), "policy.publish", "policy", &d.id, json!({"area": area, "version": d.version}))?;
    Ok(d)
}

/// Changes only the named keys of the policy in force, at once: one switch in Settings, without the editor. Everything else in
/// force stays, and a draft someone is working on keeps its other edits and is not published; it takes the same keys, so
/// publishing it later does not undo the change.
pub fn set_policy_keys(tx: &mut Tx<'_>, user: &User, org_key: &str, area: &str, body: Value) -> MiniResult<Policy> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = PolicyArea::parse(area)?;
    let Value::Object(keys) = body else { return Err(MiniError::invalid("Send the keys to change as a JSON object.")) };
    if keys.is_empty() {
        return Err(MiniError::invalid("Name at least one key to change."));
    }
    let with = |json: Option<&Value>| {
        let mut m = json.and_then(Value::as_object).cloned().unwrap_or_default();
        m.extend(keys.clone());
        Value::Object(m)
    };
    let now_in_force = tx.policy_published(&org.id, area)?;
    let json = with(now_in_force.as_ref().map(|p| &p.json));
    check_policy(area, &json)?;
    let draft = tx.policy_draft(&org.id, area)?;
    let p = match now_in_force {
        Some(p) if p.json == json => p,
        before => {
            let p = Policy {
                id: new_id("pol"),
                org_id: org.id.clone(),
                area,
                version: before.map(|p| p.version + 1).unwrap_or(1),
                json,
                published_by: user.id.clone(),
                published_at: now_ms(),
                is_draft: false,
            };
            tx.insert_policy(&p)?;
            let names: Vec<&String> = keys.keys().collect();
            audit(tx, Some(&org.id), Some(user), "policy.publish", "policy", &p.id, json!({"area": area, "version": p.version, "keys": names}))?;
            p
        }
    };
    if let Some(mut d) = draft {
        d.json = with(Some(&d.json));
        d.version = p.version + 1;
        d.published_at = now_ms();
        tx.update_policy(&d)?;
    }
    Ok(p)
}

// ---------------------------------------------------------------- audit

#[allow(clippy::too_many_arguments)]
pub fn query_audit(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    actor: Option<String>,
    action: Option<String>,
    target: Option<String>,
    since: Option<i64>,
    limit: Option<i64>,
) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadAudit, &Target::Org(org.id.clone()))?;
    let rows = tx.audit(&AuditQuery {
        org_id: Some(org.id.clone()),
        actor: actor.filter(|s| !s.is_empty()),
        action: action.filter(|s| !s.is_empty()),
        target: target.filter(|s| !s.is_empty()),
        since,
        limit: limit.unwrap_or(100).clamp(1, 1000),
    })?;
    let mut names: BTreeMap<String, Value> = BTreeMap::new();
    let mut out = Vec::new();
    for r in rows {
        let actor = match &r.actor_user_id {
            Some(a) => {
                if !names.contains_key(a) {
                    let b = user_brief(tx, a)?;
                    names.insert(a.clone(), b);
                }
                names[a].clone()
            }
            None => Value::Null,
        };
        let mut v = serde_json::to_value(&r).unwrap_or(Value::Null);
        v["actor"] = actor;
        out.push(v);
    }
    Ok(json!({"audit": out}))
}

#[allow(clippy::too_many_arguments)]
pub fn audit_csv_rows(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    actor: Option<String>,
    action: Option<String>,
    target: Option<String>,
    since: Option<i64>,
    limit: Option<i64>,
) -> MiniResult<Vec<String>> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadAudit, &Target::Org(org.id.clone()))?;
    let rows = tx.audit(&AuditQuery {
        org_id: Some(org.id),
        actor: actor.filter(|v| !v.is_empty()),
        action: action.filter(|v| !v.is_empty()),
        target: target.filter(|v| !v.is_empty()),
        since,
        limit: limit.unwrap_or(1000).clamp(1, 10_000),
    })?;
    fn cell(value: &str) -> String {
        let safe=if value.chars().next().is_some_and(|c| matches!(c,'='|'+'|'-'|'@')) { format!("'{value}") } else { value.to_owned() };
        format!("\"{}\"", safe.replace('"', "\"\""))
    }
    let mut csv=vec!["id,orgId,actorUserId,actorKind,action,targetKind,targetId,detail,at\r\n".to_string()];
    for r in rows {
        let cells=[r.id,r.org_id.unwrap_or_default(),r.actor_user_id.unwrap_or_default(),r.actor_kind,r.action,r.target_kind,r.target_id,r.detail.to_string(),r.at.to_string()];
        csv.push(format!("{}\r\n", cells.iter().map(|c|cell(c)).collect::<Vec<_>>().join(",")));
    }
    Ok(csv)
}

// ---------------------------------------------------------------- devices

pub fn org_devices(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageDevices, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for d in tx.devices_for_org(&org.id)? {
        let mut v = serde_json::to_value(&d).unwrap_or(Value::Null);
        v["user"] = user_brief(tx, &d.user_id)?;
        out.push(v);
    }
    Ok(json!({"devices": out}))
}

pub fn set_device_status(tx: &mut Tx<'_>, user: &User, org_key: &str, device_id: &str, approve: bool) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageDevices, &Target::Org(org.id.clone()))?;
    let mut d = tx.device_by_id(device_id)?.ok_or_else(|| MiniError::not_found("Device not found."))?;
    if tx.org_member(&org.id, &d.user_id)?.is_none_or(|m| m.status == MemberStatus::Removed) {
        return Err(MiniError::not_found("Device not found."));
    }
    if approve && d.status == DeviceStatus::Revoked {
        return Err(conflict("A revoked device must sign in again as a new device."));
    }
    d.status = if approve { DeviceStatus::Approved } else { DeviceStatus::Revoked };
    tx.update_device(&d)?;
    let revoked_tokens = if approve { 0 } else { tx.delete_device_tokens(&d.id)? };
    audit(
        tx,
        Some(&org.id),
        Some(user),
        if approve { "device.approve" } else { "device.revoke" },
        "device",
        &d.id,
        json!({"userId": d.user_id, "tokensRevoked": revoked_tokens}),
    )?;
    Ok(json!({"device": d}))
}

// ---------------------------------------------------------------- agent requests

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequestIn {
    pub summary: String,
    #[serde(default)]
    pub detail: Value,
    #[serde(default)]
    pub risk: Option<String>,
    #[serde(default)]
    pub routed_to_role: Option<String>,
    #[serde(default)]
    pub expires_in_ms: Option<i64>,
}

pub fn create_agent_request(tx: &mut Tx<'_>, user: &User, org_key: &str, input: AgentRequestIn) -> MiniResult<AgentRequest> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let summary = input.summary.trim();
    if summary.is_empty() || summary.chars().count() > 500 {
        return Err(MiniError::invalid("summary must be 1–500 characters."));
    }
    let role = input.routed_to_role.unwrap_or_else(|| "admin".into());
    if role != "admin" && role != "approver" {
        return Err(MiniError::invalid("routedToRole must be admin or approver."));
    }
    if serde_json::to_vec(&input.detail).map(|v| v.len()).unwrap_or(0) > 64 * 1024 {
        return Err(MiniError::invalid("detail must be under 64 KB."));
    }
    let now = now_ms();
    let ttl = input.expires_in_ms.unwrap_or(3600 * 1000).clamp(60 * 1000, 7 * 24 * 3600 * 1000);
    let r = AgentRequest {
        id: new_id("areq"),
        org_id: org.id.clone(),
        user_id: user.id.clone(),
        summary: summary.to_string(),
        detail: input.detail,
        risk: Risk::parse(input.risk.as_deref().unwrap_or("medium"))?,
        status: AgentRequestStatus::Pending,
        routed_to_role: role,
        decided_by: None,
        decided_at: None,
        note: None,
        created_at: now,
        expires_at: now + ttl,
        allowed_for: None,
    };
    tx.insert_agent_request(&r)?;
    audit(tx, Some(&org.id), Some(user), "agent_request.create", "agent_request", &r.id, json!({"summary": r.summary, "risk": r.risk, "routedTo": r.routed_to_role, "requesterId": r.user_id}))?;
    Ok(r)
}

fn expire(tx: &mut Tx<'_>, mut r: AgentRequest) -> MiniResult<AgentRequest> {
    if r.status == AgentRequestStatus::Pending && r.expires_at <= now_ms() {
        r.status = AgentRequestStatus::Expired;
        tx.update_agent_request(&r)?;
    }
    Ok(r)
}

fn decider_perm(r: &AgentRequest) -> Perm {
    if r.routed_to_role == "approver" {
        Perm::DecideAgentApprover
    } else {
        Perm::DecideAgentAdmin
    }
}

pub fn list_agent_requests(tx: &mut Tx<'_>, user: &User, org_key: &str, status: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let status = status.filter(|s| !s.is_empty()).map(AgentRequestStatus::parse).transpose()?;
    let t = Target::Org(org.id.clone());
    let admin = perm::can(tx, user, Perm::DecideAgentAdmin, &t)?;
    let approver = perm::can(tx, user, Perm::DecideAgentApprover, &t)?;
    let mut out = Vec::new();
    for r in tx.agent_requests_for_org(&org.id, None)? {
        let r = expire(tx, r)?;
        if status.map(|s| s != r.status).unwrap_or(false) {
            continue;
        }
        let visible = r.user_id == user.id || admin || (approver && r.routed_to_role == "approver");
        if visible {
            let mut v = serde_json::to_value(&r).unwrap_or(Value::Null);
            v["user"] = user_brief(tx, &r.user_id)?;
            out.push(v);
        }
    }
    Ok(json!({"requests": out}))
}

pub fn get_agent_request(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let r = tx.agent_request_by_id(id)?.ok_or_else(|| MiniError::not_found("Request not found."))?;
    let r = expire(tx, r)?;
    // Who asked reads it while they are here, like its event.
    let own = r.user_id == user.id && perm::can(tx, user, Perm::ReadOrg, &Target::Org(r.org_id.clone()))?;
    if !own && !perm::can(tx, user, decider_perm(&r), &Target::Org(r.org_id.clone()))? {
        return Err(MiniError::not_found("Request not found."));
    }
    Ok(json!({"request": r}))
}

#[derive(Debug, Deserialize)]
pub struct AgentDecideIn {
    pub decision: String,
    #[serde(default)]
    pub note: Option<String>,
}

pub fn decide_agent_request(tx: &mut Tx<'_>, user: &User, id: &str, input: AgentDecideIn) -> MiniResult<AgentRequest> {
    let r = tx.agent_request_by_id(id)?.ok_or_else(|| MiniError::not_found("Request not found."))?;
    perm::require(tx, user, decider_perm(&r), &Target::Org(r.org_id.clone()))?;
    let mut r = expire(tx, r)?;
    match r.status {
        AgentRequestStatus::Pending => {}
        AgentRequestStatus::Expired => {
            return Err(MiniError::new(mini_contract::ErrorCode::RequestExpired, "This request expired."))
        }
        s => return Err(conflict(format!("This request is already {s}."))),
    }
    // Allow once, Allow for this task (only where the Mac's card offered a task yes) or Don't allow. An admin never makes a
    // lasting line on the person's Mac (T7): an older client's `allow_always` covers this one request, as it always did.
    let (status, allowed_for) = match input.decision.as_str() {
        "allow" | "allow_once" | "allow_always" | "approve" => (AgentRequestStatus::Allowed, Some("once")),
        "allow_task" if card_offers_task(&r.detail) => (AgentRequestStatus::Allowed, Some("task")),
        "allow_task" => {
            return Err(MiniError::invalid("This request can only be allowed once.").with_detail(json!({ "reason": "task_not_offered" })))
        }
        "deny" | "reject" => (AgentRequestStatus::Denied, None),
        other => return Err(MiniError::invalid(format!("decision must be allow, allow_task or deny (got '{other}')"))),
    };
    r.status = status;
    r.allowed_for = allowed_for.map(String::from);
    r.decided_by = Some(user.id.clone());
    r.decided_at = Some(now_ms());
    r.note = input.note.map(|n| n.trim().chars().take(2000).collect::<String>()).filter(|n| !n.is_empty());
    tx.update_agent_request(&r)?;
    audit(
        tx,
        Some(&r.org_id),
        Some(user),
        "agent_request.decide",
        "agent_request",
        &r.id,
        json!({"decision": input.decision, "status": r.status, "allowedFor": r.allowed_for, "routedTo": r.routed_to_role, "requesterId": r.user_id}),
    )?;
    Ok(r)
}

/// Whether the card the person's Mac built for this request (`detail.card`, TRUST-SPEC.md 5.2) offers a yes for the task:
/// "Allow for this task" (T) or "Allow for this task, {place} only" (T·). A blocked or flagged card (text from other sites,
/// a likely injection) offers none, and neither does a request with no card (an older Mac). The Mac decides again from its
/// own card when it reads the answer; this only keeps the Portal from storing a choice the card never offered.
pub fn card_offers_task(detail: &Value) -> bool {
    let card = &detail["card"];
    let flagged = card["flags"].as_array().is_some_and(|f| f.iter().any(|x| matches!(x.as_str(), Some("injection" | "stained"))));
    let blocked = card["blocked"].as_str().is_some_and(|b| !b.trim().is_empty());
    let offered = card["offers"].as_array().is_some_and(|o| o.iter().any(|x| x["id"].as_str() == Some("task")));
    offered && !flagged && !blocked
}

// ---------------------------------------------------------------- overview and operator

pub const DAY_MS: i64 = 24 * 3600 * 1000;

pub fn day_string(ms: i64) -> String {
    crate::tasks::date_after(ms, 0)
}

pub fn overview(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadAudit, &Target::Org(org.id.clone()))?;
    let now = now_ms();
    let members = tx.org_members(&org.id)?;
    let mut by_role: BTreeMap<&str, i64> = BTreeMap::new();
    let (mut active, mut offboarding) = (0, 0);
    for (m, _) in &members {
        match m.status {
            MemberStatus::Active => {
                active += 1;
                *by_role.entry(m.role.as_str()).or_default() += 1;
            }
            MemberStatus::Offboarding => offboarding += 1,
            MemberStatus::Removed => {}
        }
    }
    let invited = tx.invites_for_org(&org.id)?.iter().filter(|i| i.state(now) == "pending").count();
    let devices = tx.devices_for_org(&org.id)?;
    let mut dev_counts: BTreeMap<&str, i64> = BTreeMap::new();
    for d in &devices {
        *dev_counts.entry(d.status.as_str()).or_default() += 1;
    }
    let mut listing_counts: BTreeMap<&str, i64> = ListingStatus::ALL.iter().map(|s| (s.as_str(), 0)).collect();
    for l in tx.listings(None, Some(&org.id))? {
        *listing_counts.entry(l.status.as_str()).or_default() += 1;
    }
    let pending_agent = tx.agent_requests_for_org(&org.id, Some(AgentRequestStatus::Pending))?
        .iter()
        .filter(|r| r.expires_at > now)
        .count();
    let days = 14;
    let since = (now.div_euclid(DAY_MS) - (days - 1)) * DAY_MS;
    let mut per_day: BTreeMap<String, i64> = (0..days).map(|i| (day_string(since + i * DAY_MS), 0)).collect();
    for (day_bucket, count) in tx.audit_day_counts(&org.id, since)? {
        *per_day.entry(day_string(day_bucket * DAY_MS)).or_default() += count;
    }
    Ok(json!({
        "orgId": org.id,
        "members": {"total": active + offboarding, "active": active, "offboarding": offboarding, "byRole": by_role},
        "invited": invited,
        "devices": {"total": devices.len(), "byStatus": dev_counts},
        "pendingApprovals": {"listings": listing_counts["pending"], "agentRequests": pending_agent,
                             "total": listing_counts["pending"] + pending_agent as i64},
        "listings": listing_counts,
        "activity": per_day.into_iter().map(|(day, count)| json!({"day": day, "count": count})).collect::<Vec<_>>(),
    }))
}

pub fn admin_orgs(tx: &mut Tx<'_>, user: &User) -> MiniResult<Value> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    let mut out = Vec::new();
    for o in tx.all_orgs()? {
        let members = tx.org_members(&o.id)?.iter().filter(|(m, _)| m.status == MemberStatus::Active).count();
        let workspaces = tx.workspaces_for_org(&o.id)?.len();
        let mut v = orgs::org_json(&o, None);
        v["members"] = json!(members);
        v["workspaces"] = json!(workspaces);
        out.push(v);
    }
    Ok(json!({"orgs": out}))
}

/// Operator-only: block (or unblock) one package version in every scope at once. Approvers can only
/// block the listing of their own scope (`packages::decide`); this is the separate, explicit action
/// for pulling a version from the whole portal. A blocked version is not offered in any catalog,
/// cannot be downloaded by anyone, and cannot be listed again until the operator unblocks it.
pub fn set_version_block(
    tx: &mut Tx<'_>,
    user: &User,
    package_id: &str,
    version: &str,
    block: bool,
    note: Option<&str>,
) -> MiniResult<Value> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    let mut v = tx
        .version(package_id, version)?
        .ok_or_else(|| MiniError::not_found("Package version not found."))?;
    let now = now_ms();
    tx.set_version_block(package_id, version, block.then_some((now, user.id.as_str())))?;
    v.blocked_at = block.then_some(now);
    v.blocked_by = block.then(|| user.id.clone());
    let note: Option<String> = note.map(|n| n.trim().chars().take(2000).collect()).filter(|n: &String| !n.is_empty());
    audit(
        tx,
        None,
        Some(user),
        if block { "package.block" } else { "package.unblock" },
        "package",
        package_id,
        json!({"version": version, "note": note}),
    )?;
    Ok(json!({"version": v}))
}

pub fn admin_stats(tx: &mut Tx<'_>, user: &User) -> MiniResult<Value> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    let (versions, bytes) = tx.version_count()?;
    let mut listing_counts: BTreeMap<&str, i64> = ListingStatus::ALL.iter().map(|s| (s.as_str(), 0)).collect();
    for l in tx.listings(None, None)? {
        *listing_counts.entry(l.status.as_str()).or_default() += 1;
    }
    Ok(json!({
        "users": tx.table_count(CountTable::Users)?,
        "orgs": tx.table_count(CountTable::Orgs)?,
        "devices": tx.table_count(CountTable::Devices)?,
        "invites": tx.table_count(CountTable::Invites)?,
        "auditRows": tx.table_count(CountTable::AuditRows)?,
        "packages": tx.package_count()?,
        "versions": versions,
        "packageBytes": bytes,
        "listings": listing_counts,
    }))
}

// ---------------------------------------------------------------- live service health (Prompt 49)

pub use crate::health::{HealthBoard, Signal, BACKUP_MAX_AGE_MS, HEALTH_FRESH_MS};
use crate::health::Seen;

#[allow(clippy::too_many_arguments)]
fn component(
    id: &str,
    label: &str,
    workflow: &str,
    status: &str,
    observed_at: Option<i64>,
    now: i64,
    detail: &str,
    next: &str,
) -> Value {
    json!({
        "id": id,
        "label": label,
        "affectedWorkflow": workflow,
        "status": status,
        "observedAt": observed_at,
        "ageMs": observed_at.map(|t| (now - t).max(0)),
        "detail": detail,
        "nextCheck": next,
    })
}

/// A recorded observation as a component: `stale` once it is older than [`HEALTH_FRESH_MS`], `unknown` when absent.
fn from_seen(id: &str, label: &str, workflow: &str, seen: &Option<Seen>, now: i64, next: &str) -> Value {
    match seen {
        None => component(id, label, workflow, "unknown", None, now, "Nothing has reported on this yet.", next),
        Some(s) if now - s.observed_at > HEALTH_FRESH_MS => {
            let d = format!("Last report is {} min old and may no longer be true: {}", (now - s.observed_at) / 60_000, s.detail);
            component(id, label, workflow, "stale", Some(s.observed_at), now, &d, next)
        }
        Some(s) => component(id, label, workflow, s.signal.as_str(), Some(s.observed_at), now, &s.detail, next),
    }
}

/// The operator's backup policy, in hours, as a portal setting. Without it the default is [`BACKUP_MAX_AGE_MS`].
pub const BACKUP_POLICY_KEY: &str = "health_backup_max_age_hours";

/// `PUT /admin/health/policy`: the oldest a backup may be before the console calls it stale (1 hour to a year).
pub fn set_backup_policy(tx: &mut Tx<'_>, user: &User, hours: i64) -> MiniResult<Value> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    if !(1..=24 * 365).contains(&hours) {
        return Err(MiniError::invalid("The backup policy must be between 1 hour and 365 days."));
    }
    tx.put_portal_setting(BACKUP_POLICY_KEY, &hours.to_string())?;
    audit(tx, None, Some(user), "health.policy", "portal", "portal", json!({"backupMaxAgeHours": hours}))?;
    Ok(json!({"backupMaxAgeHours": hours}))
}

/// `GET /admin/health/export`: the health report as a document to save and share. It carries component state,
/// times and next checks only; the report itself holds no transcript, secret, member or organisation data, and
/// this wrapper adds none (portal version and the retention of the report are the only extras).
pub fn health_export(tx: &mut Tx<'_>, user: &User, board: &HealthBoard, events_closed: bool, now: i64) -> MiniResult<Value> {
    let mut r = health_report(tx, user, board, events_closed, now)?;
    r["kind"] = json!("portal-health-export");
    r["redacted"] = json!(true);
    r["portalVersion"] = json!(env!("CARGO_PKG_VERSION"));
    r["note"] = json!("Component state and times only. Contains no transcripts, secrets, member names or organisation data.");
    Ok(r)
}

/// `GET /admin/health`: per-component state for the portal operator. Portal-wide and metadata only: no
/// transcript, secret, member name or any organisation's data. `now` is passed in so tests can fix the clock.
pub fn health_report(tx: &mut Tx<'_>, user: &User, board: &HealthBoard, events_closed: bool, now: i64) -> MiniResult<Value> {
    perm::require(tx, user, Perm::Operate, &Target::Portal)?;
    // Sign-in is probed for real, now: the account store must answer.
    let sign_in = match tx.table_count(CountTable::Users) {
        Ok(n) if n > 0 => component("signIn", "Sign-in", "Teammates signing in and loading their session", "healthy", Some(now), now, "The account store answered just now. This is not a full login.", "Sign in with a test account; if it fails, read the portal log for store or rate-limit errors."),
        Ok(_) => component("signIn", "Sign-in", "Teammates signing in and loading their session", "down", Some(now), now, "The account store holds no accounts.", "Check the data directory the portal was started with."),
        Err(_) => component("signIn", "Sign-in", "Teammates signing in and loading their session", "down", Some(now), now, "The account store did not answer.", "Check disk space and the portal log, then restart the portal."),
    };
    let events_next = "When a client next connects this reads healthy again. If one is connected and it does not, open a board in a second browser to see whether changes arrive, and restart the portal if not.";
    let events = if events_closed {
        component("events", "Collaboration events", "Teammates receiving board, task and message updates live", "down", Some(now), now, "The event hub is shut down: no stream is accepted.", events_next)
    } else {
        from_seen("events", "Collaboration events", "Teammates receiving board, task and message updates live", &board.events_seen(now), now, events_next)
    };
    let provider = from_seen("provider", "Provider", "Teammates running agents on an approved provider", &board.provider_seen(), now, "Send one test request through the Gateway screen and check the provider's status page.");
    let (backup_state, board_max) = board.backup();
    let max_age = tx.portal_setting(BACKUP_POLICY_KEY)?.and_then(|v| v.parse::<i64>().ok()).filter(|h| *h > 0).map(|h| h * 3_600_000).unwrap_or(board_max);
    let backup_next = "Take a backup now and record it, then confirm the policy age on the Server screen.";
    let backup = match backup_state {
        None => component("backup", "Backup", "Recovering the portal after data loss", "unknown", None, now, "No backup has been recorded.", backup_next),
        Some((taken, seen)) => {
            let age = (now - taken).max(0);
            let (status, d) = if age > max_age {
                ("stale", format!("The last backup is {} h old; the policy allows {} h.", age / 3_600_000, max_age / 3_600_000))
            } else {
                ("healthy", format!("The last backup is {} h old; the policy allows {} h.", age / 3_600_000, max_age / 3_600_000))
            };
            let mut c = component("backup", "Backup", "Recovering the portal after data loss", status, Some(seen), now, &d, backup_next);
            c["lastBackupAt"] = json!(taken);
            c["policyMaxAgeMs"] = json!(max_age);
            c
        }
    };
    let components = vec![sign_in, events, provider, backup];
    let attention: Vec<Value> = components.iter().filter(|c| c["status"] != "healthy").map(|c| c["id"].clone()).collect();
    Ok(json!({
        "generatedAt": now,
        "freshWithinMs": HEALTH_FRESH_MS,
        "overall": if attention.is_empty() { "healthy" } else { "attention" },
        "attention": attention,
        "components": components,
    }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn day_strings() {
        assert_eq!(super::day_string(0), "1970-01-01");
        assert_eq!(super::day_string(1_730_000_000_000), "2024-10-27");
        assert_eq!(super::day_string(951_782_400_000), "2000-02-29");
    }
}
