//! Templates, policies, audit, devices, agent requests, org overview and operator views.

use super::*;
use crate::store::CountTable;
use mini_contract::ScopeKind;
use std::collections::BTreeMap;

// ---------------------------------------------------------------- templates

fn check_items(tx: &mut dyn Tx, items: &[TemplateItem]) -> MiniResult<()> {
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
        if let Some(v) = &i.version {
            if tx.version(&i.package_id, v)?.is_none() {
                return Err(MiniError::invalid(format!("{} has no version {v}.", i.package_id)));
            }
        }
    }
    Ok(())
}

pub fn create_template(
    tx: &mut dyn Tx,
    user: &User,
    org_key: &str,
    scope_kind: ScopeKind,
    scope_id: Option<&str>,
    name: &str,
    items: Vec<TemplateItem>,
) -> MiniResult<Template> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let scope_id = match scope_kind {
        ScopeKind::Org => org.id.clone(),
        ScopeKind::Workspace => {
            let w = orgs::find_ws(tx, scope_id.ok_or_else(|| MiniError::invalid("scopeId is required for workspace templates."))?)?;
            if w.org_id != org.id {
                return Err(MiniError::invalid("That workspace is not in this organization."));
            }
            w.id
        }
        _ => return Err(MiniError::invalid("Templates are for an org or a workspace.")),
    };
    check_items(tx, &items)?;
    let t = Template {
        id: new_id("tpl"),
        org_id: org.id.clone(),
        scope_kind,
        scope_id,
        name: clean_name(name, "Template name")?,
        items,
        updated_by: user.id.clone(),
        updated_at: now_ms(),
    };
    tx.insert_template(&t)?;
    audit(tx, Some(&org.id), Some(user), "template.create", "template", &t.id, json!({"name": t.name, "items": t.items.len()}))?;
    Ok(t)
}

pub fn list_templates(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    Ok(json!({"templates": tx.templates_for_org(&org.id)?}))
}

#[derive(Debug, Deserialize)]
pub struct TemplatePatch {
    pub name: Option<String>,
    pub items: Option<Vec<TemplateItem>>,
}

pub fn update_template(tx: &mut dyn Tx, user: &User, id: &str, p: TemplatePatch) -> MiniResult<Template> {
    let mut t = tx.template_by_id(id)?.ok_or_else(|| MiniError::not_found("Template not found."))?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(t.org_id.clone()))?;
    if let Some(n) = p.name {
        t.name = clean_name(&n, "Template name")?;
    }
    if let Some(items) = p.items {
        check_items(tx, &items)?;
        t.items = items;
    }
    t.updated_by = user.id.clone();
    t.updated_at = now_ms();
    tx.update_template(&t)?;
    audit(tx, Some(&t.org_id), Some(user), "template.update", "template", &t.id, json!({"name": t.name, "items": t.items.len()}))?;
    Ok(t)
}

pub fn delete_template(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let t = tx.template_by_id(id)?.ok_or_else(|| MiniError::not_found("Template not found."))?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(t.org_id.clone()))?;
    tx.delete_template(&t.id)?;
    audit(tx, Some(&t.org_id), Some(user), "template.delete", "template", &t.id, json!({"name": t.name}))?;
    Ok(json!({"ok": true}))
}

/// Apps a member should have for an org (and optionally a workspace): org templates, then workspace
/// templates overriding per package, plus listings marked `required` in those scopes. Nothing is
/// installed server-side; hosts install what this returns.
pub fn effective_template(tx: &mut dyn Tx, user: &User, org_key: &str, ws: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let ws = match ws.filter(|w| !w.is_empty()) {
        Some(w) => {
            let w = orgs::find_ws(tx, w)?;
            if w.org_id != org.id {
                return Err(MiniError::invalid("That workspace is not in this organization."));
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
    let by_pkg: BTreeMap<String, Value> =
        catalog.into_iter().map(|c| (c["packageId"].as_str().unwrap_or_default().to_string(), c)).collect();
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

pub fn list_policies(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for area in PolicyArea::ALL {
        let published = tx.policy_published(&org.id, *area)?;
        let draft = tx.policy_draft(&org.id, *area)?;
        out.push(json!({"area": area, "published": published, "draft": draft}));
    }
    Ok(json!({"policies": out}))
}

/// What a host needs: the **published** policies of the org, readable by any active member.
pub fn effective_policy(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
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

pub fn put_policy_draft(tx: &mut dyn Tx, user: &User, org_key: &str, area: &str, body: Value) -> MiniResult<Policy> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = PolicyArea::parse(area)?;
    let json = match body {
        Value::Object(mut m) if m.len() == 1 && m.contains_key("json") => m.remove("json").unwrap_or(Value::Null),
        other => other,
    };
    if !json.is_object() {
        return Err(MiniError::invalid("A policy must be a JSON object."));
    }
    if serde_json::to_vec(&json).map(|v| v.len()).unwrap_or(0) > 256 * 1024 {
        return Err(MiniError::invalid("A policy must be under 256 KB."));
    }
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

pub fn publish_policy(tx: &mut dyn Tx, user: &User, org_key: &str, area: &str) -> MiniResult<Policy> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditPolicies, &Target::Org(org.id.clone()))?;
    let area = PolicyArea::parse(area)?;
    let mut d = tx.policy_draft(&org.id, area)?.ok_or_else(|| MiniError::not_found("There is no draft to publish."))?;
    d.version = tx.policy_published(&org.id, area)?.map(|p| p.version + 1).unwrap_or(1);
    d.is_draft = false;
    d.published_by = user.id.clone();
    d.published_at = now_ms();
    tx.update_policy(&d)?;
    audit(tx, Some(&org.id), Some(user), "policy.publish", "policy", &d.id, json!({"area": area, "version": d.version}))?;
    Ok(d)
}

// ---------------------------------------------------------------- audit

pub fn query_audit(
    tx: &mut dyn Tx,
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

pub fn audit_csv_rows(tx: &mut dyn Tx, user: &User, org_key: &str, actor: Option<String>, action: Option<String>, target: Option<String>, since: Option<i64>, limit: Option<i64>) -> MiniResult<Vec<String>> {
    let org=find_org(tx,org_key)?;
    perm::require(tx,user,Perm::ReadAudit,&Target::Org(org.id.clone()))?;
    let rows=tx.audit(&AuditQuery {org_id:Some(org.id),actor:actor.filter(|v|!v.is_empty()),action:action.filter(|v|!v.is_empty()),target:target.filter(|v|!v.is_empty()),since,limit:limit.unwrap_or(1000).clamp(1,10_000)})?;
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

fn webhook_view(w: &WebhookRow, reveal_secret: bool) -> Value {
    let masked=if w.secret.len()<=4 {"****".to_string()} else {format!("{}***",&w.secret[..4])};
    json!({"id":w.id,"orgId":w.org_id,"url":w.url,"description":w.description,"secret":if reveal_secret {w.secret.clone()} else {masked},"events":w.events,"enabled":w.enabled,"createdBy":w.created_by,"createdAt":w.created_at})
}

fn webhook_url(v: &str) -> MiniResult<String> {
    let v=v.trim();
    let valid = v.split_once("://").is_some_and(|(scheme, rest)| {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
        (scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
            && !authority.is_empty()
            && !authority.starts_with(':')
            && !authority.contains('@')
            && !rest.chars().any(char::is_control)
            && !rest.chars().any(char::is_whitespace)
    });
    if !valid { return Err(MiniError::invalid("Webhook URL must be a valid http or https URL.")); }
    Ok(v.to_owned())
}

fn webhook_events(v: Option<&Value>) -> MiniResult<Vec<String>> {
    let Some(value) = v else { return Ok(vec!["*".into()]); };
    let Some(values)=value.as_array() else {return Err(MiniError::invalid("events must be an array of event names."));};
    if values.is_empty() || values.len()>100 {return Err(MiniError::invalid("events must contain 1 to 100 event names."));}
    let mut out=Vec::new();
    for value in values {
        let Some(name)=value.as_str().map(str::trim).filter(|s|!s.is_empty() && s.len()<=100) else {return Err(MiniError::invalid("Each webhook event name must be 1 to 100 characters."));};
        if !out.iter().any(|e|e==name) {out.push(name.to_owned());}
    }
    Ok(out)
}

pub fn list_webhooks(tx:&mut dyn Tx,user:&User,org_key:&str)->MiniResult<Value>{
    let org=find_org(tx,org_key)?; perm::require(tx,user,Perm::ManageOrg,&Target::Org(org.id.clone()))?;
    Ok(json!({"webhooks":tx.webhooks_for_org(&org.id)?.iter().map(|w|webhook_view(w,false)).collect::<Vec<_>>() }))
}

pub fn create_webhook(tx:&mut dyn Tx,user:&User,org_key:&str,body:Value)->MiniResult<Value>{
    let org=find_org(tx,org_key)?; perm::require(tx,user,Perm::ManageOrg,&Target::Org(org.id.clone()))?;
    let raw_secret=body["secret"].as_str().filter(|s|!s.is_empty()).map(str::to_owned).unwrap_or_else(super::random_token);
    if raw_secret.len()<16 || raw_secret.len()>512 || !raw_secret.is_ascii() {return Err(MiniError::invalid("Webhook secret must be 16 to 512 ASCII bytes."));}
    let description=body.get("description").and_then(Value::as_str).unwrap_or_default().trim().to_string();
    if description.chars().count()>500 || description.chars().any(char::is_control) {return Err(MiniError::invalid("description must be at most 500 characters without control characters."));}
    let row=WebhookRow{id:new_id("whk"),org_id:org.id.clone(),url:webhook_url(body["url"].as_str().unwrap_or_default())?,description,secret:raw_secret.clone(),events:webhook_events(body.get("events"))?,enabled:body.get("enabled").and_then(Value::as_bool).unwrap_or(true),created_by:user.id.clone(),created_at:now_ms()};
    tx.insert_webhook(&row)?; audit(tx,Some(&org.id),Some(user),"webhook.create","webhook",&row.id,json!({"url":row.url,"description":row.description,"events":row.events}))?;
    Ok(json!({"webhook":webhook_view(&row,true),"secret":raw_secret}))
}

pub fn patch_webhook(tx:&mut dyn Tx,user:&User,org_key:&str,id:&str,body:Value)->MiniResult<Value>{
    let org=find_org(tx,org_key)?; perm::require(tx,user,Perm::ManageOrg,&Target::Org(org.id.clone()))?;
    let mut row=tx.webhook_by_id(&org.id,id)?.ok_or_else(||MiniError::not_found("Webhook not found."))?;
    if let Some(url)=body.get("url").and_then(Value::as_str){row.url=webhook_url(url)?;}
    if let Some(description)=body.get("description").and_then(Value::as_str){
        let description=description.trim();
        if description.chars().count()>500 || description.chars().any(char::is_control) {return Err(MiniError::invalid("description must be at most 500 characters without control characters."));}
        row.description=description.into();
    }
    if body.get("events").is_some(){row.events=webhook_events(body.get("events"))?;}
    if let Some(enabled)=body.get("enabled").and_then(Value::as_bool){row.enabled=enabled;}
    if let Some(secret)=body.get("secret").and_then(Value::as_str){if secret.len()<16 || secret.len()>512 || !secret.is_ascii(){return Err(MiniError::invalid("Webhook secret must be 16 to 512 ASCII bytes."));} row.secret=secret.into();}
    tx.update_webhook(&row)?; audit(tx,Some(&org.id),Some(user),"webhook.update","webhook",id,json!({"url":row.url,"description":row.description,"enabled":row.enabled}))?;
    Ok(json!({"webhook":webhook_view(&row,false)}))
}

pub fn delete_webhook(tx:&mut dyn Tx,user:&User,org_key:&str,id:&str)->MiniResult<Value>{
    let org=find_org(tx,org_key)?; perm::require(tx,user,Perm::ManageOrg,&Target::Org(org.id.clone()))?;
    if tx.delete_webhook(&org.id,id)?==0{return Err(MiniError::not_found("Webhook not found."));}
    audit(tx,Some(&org.id),Some(user),"webhook.delete","webhook",id,json!({}))?; Ok(json!({"ok":true}))
}

pub fn webhook_deliveries(tx:&mut dyn Tx,user:&User,org_key:&str,id:&str,limit:Option<i64>)->MiniResult<Value>{
    let org=find_org(tx,org_key)?; perm::require(tx,user,Perm::ManageOrg,&Target::Org(org.id.clone()))?;
    if tx.webhook_by_id(&org.id,id)?.is_none(){return Err(MiniError::not_found("Webhook not found."));}
    let rows=tx.webhook_deliveries(&org.id,id,limit.unwrap_or(100).clamp(1,1000))?;
    let deliveries=rows.into_iter().map(|d|json!({"id":d.id,"webhookId":d.webhook_id,"eventAction":d.event_action,"payload":d.payload,"signature":d.signature,"status":d.status,"attempts":d.attempts,"lastError":d.last_error,"createdAt":d.created_at,"deliveredAt":d.delivered_at})).collect::<Vec<_>>();
    Ok(json!({"deliveries":deliveries}))
}

/// Returns queued requests for a host-owned delivery worker. The transport runs outside the store
/// transaction; call `record_webhook_attempt` after sending each request.
pub fn pending_webhook_dispatches(tx: &mut dyn Tx, org_key: &str, limit: Option<i64>) -> MiniResult<Vec<WebhookDispatch>> {
    let org = find_org(tx, org_key)?;
    let urls: BTreeMap<String, String> = tx.webhooks_for_org(&org.id)?
        .into_iter().filter(|w| w.enabled).map(|w| (w.id, w.url)).collect();
    let rows = tx.pending_webhook_deliveries(&org.id, limit.unwrap_or(100).clamp(1, 1000))?;
    Ok(rows.into_iter().filter_map(|delivery| {
        urls.get(&delivery.webhook_id).map(|url| WebhookDispatch { url: url.clone(), delivery })
    }).collect())
}

/// Records one outbound attempt after the host's HTTP transport finishes.
pub fn record_webhook_attempt(tx: &mut dyn Tx, mut dispatch: WebhookDispatch, result: Result<(), String>) -> MiniResult<Value> {
    if dispatch.delivery.status != "pending" {
        return Err(MiniError::invalid("Webhook delivery is no longer pending."));
    }
    dispatch.delivery.attempts += 1;
    match result {
        Ok(()) => {
            dispatch.delivery.status = "delivered".into();
            dispatch.delivery.last_error = None;
            dispatch.delivery.delivered_at = Some(now_ms());
        }
        Err(error) => {
            dispatch.delivery.status = "failed".into();
            dispatch.delivery.last_error = Some(error.chars().take(1000).collect());
            dispatch.delivery.delivered_at = None;
        }
    }
    if tx.update_webhook_delivery(&dispatch.delivery)? == 0 {
        return Err(MiniError::not_found("Webhook delivery not found."));
    }
    Ok(json!({"delivery":{"id":dispatch.delivery.id,"status":dispatch.delivery.status,"attempts":dispatch.delivery.attempts,"lastError":dispatch.delivery.last_error,"deliveredAt":dispatch.delivery.delivered_at}}))
}

pub fn test_webhook(tx:&mut dyn Tx,user:&User,org_key:&str,id:&str)->MiniResult<Value>{
    let org=find_org(tx,org_key)?; perm::require(tx,user,Perm::ManageOrg,&Target::Org(org.id.clone()))?;
    let w=tx.webhook_by_id(&org.id,id)?.filter(|w|w.enabled).ok_or_else(||MiniError::not_found("Enabled webhook not found."))?;
    let payload=json!({"id":new_id("evt"),"type":"webhook.test","orgId":org.id,"createdAt":now_ms()});
    let body=serde_json::to_vec(&payload).map_err(|e|MiniError::internal(e.to_string()))?;
    let signature=format!("sha256={}",hmac_sha256(w.secret.as_bytes(),&body));
    let row=WebhookDeliveryRow{id:new_id("whd"),webhook_id:w.id.clone(),org_id:org.id.clone(),event_action:"webhook.test".into(),payload,signature,status:"pending".into(),attempts:0,last_error:None,created_at:now_ms(),delivered_at:None};
    tx.insert_webhook_delivery(&row)?; audit(tx,Some(&org.id),Some(user),"webhook.test","webhook",id,json!({"deliveryId":row.id,"status":"pending"}))?;
    Ok(json!({"delivery":{"id":row.id,"status":row.status,"signature":row.signature},"queued":true}))
}

// ---------------------------------------------------------------- OIDC SSO

fn sso_view(org_slug: &str, row: Option<&SsoRow>, public_url: Option<&str>) -> Value {
    let base = public_url.unwrap_or("http://127.0.0.1:7780").trim_end_matches('/');
    let redirect_uri = format!("{base}/portal/v1/auth/oidc/{org_slug}/callback");
    match row {
        Some(r) => json!({
            "sso": {
                "enabled": r.enabled,
                "issuer": r.issuer_url,
                "authorizationEndpoint": r.authorization_endpoint,
                "tokenEndpoint": r.token_endpoint,
                "clientId": r.client_id,
                "clientSecretSet": !r.client_secret.is_empty(),
                "scopes": r.scopes,
                "defaultRole": r.default_role,
                "jitProvisioning": r.allow_jit,
                "updatedAt": r.updated_at,
                "redirectUri": redirect_uri,
            }
        }),
        None => json!({
            "sso": {
                "enabled": false,
                "issuer": "",
                "authorizationEndpoint": "",
                "tokenEndpoint": "",
                "clientId": "",
                "clientSecretSet": false,
                "scopes": "openid profile email",
                "defaultRole": "member",
                "jitProvisioning": true,
                "updatedAt": Value::Null,
                "redirectUri": redirect_uri,
            }
        }),
    }
}

pub fn get_sso(tx: &mut dyn Tx, user: &User, org_key: &str, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let row = tx.org_sso(&org.id)?;
    Ok(sso_view(&org.slug, row.as_ref(), public_url))
}

pub fn put_sso(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let prev = tx.org_sso(&org.id)?;
    let enabled = body.get("enabled").and_then(Value::as_bool).unwrap_or_else(|| prev.as_ref().is_some_and(|p| p.enabled));
    let str_in = |k1: &str, k2: &str| -> Option<String> {
        body.get(k1).or_else(|| body.get(k2)).and_then(Value::as_str).map(|s| s.trim().to_string())
    };
    let issuer = str_in("issuer", "issuerUrl").unwrap_or_else(|| prev.as_ref().map(|p| p.issuer_url.clone()).unwrap_or_default());
    let auth_ep = str_in("authorizationEndpoint", "authorization_endpoint").unwrap_or_else(|| {
        prev.as_ref()
            .map(|p| p.authorization_endpoint.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| if issuer.is_empty() { String::new() } else { format!("{}/authorize", issuer.trim_end_matches('/')) })
    });
    let token_ep = str_in("tokenEndpoint", "token_endpoint").unwrap_or_else(|| {
        prev.as_ref()
            .map(|p| p.token_endpoint.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| if issuer.is_empty() { String::new() } else { format!("{}/oauth/token", issuer.trim_end_matches('/')) })
    });
    let client_id = str_in("clientId", "client_id").unwrap_or_else(|| prev.as_ref().map(|p| p.client_id.clone()).unwrap_or_default());
    let client_secret = match body.get("clientSecret").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        Some(secret) => secret.to_string(),
        None => prev.as_ref().map(|p| p.client_secret.clone()).unwrap_or_default(),
    };
    let scopes = str_in("scopes", "scope")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| prev.as_ref().map(|p| p.scopes.clone()).unwrap_or_else(|| "openid profile email".into()));
    let default_role_str = str_in("defaultRole", "default_role")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| prev.as_ref().map(|p| p.default_role.clone()).unwrap_or_else(|| "member".into()));
    let role = OrgRole::parse(&default_role_str)?;
    if matches!(role, OrgRole::Owner) {
        return Err(MiniError::invalid("SSO defaultRole cannot be owner."));
    }
    let allow_jit = body
        .get("jitProvisioning")
        .or_else(|| body.get("allowJit"))
        .and_then(Value::as_bool)
        .unwrap_or_else(|| prev.as_ref().map(|p| p.allow_jit).unwrap_or(true));

    if enabled {
        let _ = webhook_url(&issuer).map_err(|_| MiniError::invalid("SSO issuer must be a valid http or https URL."))?;
        let _ = webhook_url(&auth_ep).map_err(|_| MiniError::invalid("authorizationEndpoint must be a valid http or https URL."))?;
        let _ = webhook_url(&token_ep).map_err(|_| MiniError::invalid("tokenEndpoint must be a valid http or https URL."))?;
        if client_id.is_empty() || client_id.len() > 256 || client_id.chars().any(char::is_control) {
            return Err(MiniError::invalid("SSO clientId is required when enabled."));
        }
    } else {
        if !issuer.is_empty() {
            let _ = webhook_url(&issuer).map_err(|_| MiniError::invalid("SSO issuer must be a valid http or https URL."))?;
        }
        if !auth_ep.is_empty() {
            let _ = webhook_url(&auth_ep).map_err(|_| MiniError::invalid("authorizationEndpoint must be a valid http or https URL."))?;
        }
        if !token_ep.is_empty() {
            let _ = webhook_url(&token_ep).map_err(|_| MiniError::invalid("tokenEndpoint must be a valid http or https URL."))?;
        }
    }

    let row = SsoRow {
        org_id: org.id.clone(),
        issuer_url: issuer,
        authorization_endpoint: auth_ep,
        token_endpoint: token_ep,
        client_id,
        client_secret,
        scopes,
        default_role: role.as_str().into(),
        allow_jit,
        enabled,
        updated_by: user.id.clone(),
        updated_at: now_ms(),
    };
    tx.upsert_org_sso(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "sso.update",
        "org",
        &org.id,
        json!({"enabled": row.enabled, "issuer": row.issuer_url, "defaultRole": row.default_role, "jitProvisioning": row.allow_jit}),
    )?;
    Ok(sso_view(&org.slug, Some(&row), public_url))
}

fn url_encode_param(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn pkce_s256(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn oidc_start(tx: &mut dyn Tx, org_key: &str, body: Value, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let sso = tx
        .org_sso(&org.id)?
        .filter(|s| s.enabled)
        .ok_or_else(|| MiniError::forbidden("Single sign-on is not enabled for this organization."))?;
    let base = public_url.unwrap_or("http://127.0.0.1:7780").trim_end_matches('/');
    let redirect_uri = body
        .get("redirectUri")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{base}/portal/v1/auth/oidc/{}/callback", org.slug));
    let _ = webhook_url(&redirect_uri).map_err(|_| MiniError::invalid("redirectUri must be a valid http or https URL."))?;

    let state = random_token();
    let nonce = random_token();
    let code_verifier = match body.get("codeVerifier").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) if (43..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~')) => v.to_string(),
        Some(_) => return Err(MiniError::invalid("codeVerifier must be 43 to 128 RFC 7636 characters.")),
        None => format!("{}{}", random_token(), random_token()),
    };
    let challenge = pkce_s256(&code_verifier);
    let now = now_ms();
    tx.insert_oidc_state(&OidcStateRow {
        state: state.clone(),
        org_id: org.id.clone(),
        code_verifier: code_verifier.clone(),
        nonce: nonce.clone(),
        redirect_uri: redirect_uri.clone(),
        expires_at: now + 10 * 60_000,
    })?;
    let sep = if sso.authorization_endpoint.contains('?') { '&' } else { '?' };
    let auth_url = format!(
        "{}{sep}response_type=code&client_id={}&redirect_uri={}&scope={}&state={}&nonce={}&code_challenge={}&code_challenge_method=S256",
        sso.authorization_endpoint,
        url_encode_param(&sso.client_id),
        url_encode_param(&redirect_uri),
        url_encode_param(&sso.scopes),
        url_encode_param(&state),
        url_encode_param(&nonce),
        url_encode_param(&challenge),
    );
    Ok(json!({
        "authorizationUrl": auth_url,
        "state": state,
        "nonce": nonce,
        "codeVerifier": code_verifier,
        "codeChallenge": challenge,
        "redirectUri": redirect_uri,
    }))
}

pub fn oidc_exchange(tx: &mut dyn Tx, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let sso = tx
        .org_sso(&org.id)?
        .filter(|s| s.enabled)
        .ok_or_else(|| MiniError::forbidden("Single sign-on is not enabled for this organization."))?;
    let state_token = body.get("state").and_then(Value::as_str).unwrap_or_default().trim();
    if state_token.is_empty() {
        return Err(MiniError::invalid("OIDC state is required."));
    }
    let now = now_ms();
    let st = tx
        .take_oidc_state(state_token, now)?
        .filter(|s| s.org_id == org.id && s.expires_at > now)
        .ok_or_else(|| MiniError::new(ErrorCode::Unauthenticated, "OIDC state is invalid or expired."))?;

    let verifier = body.get("codeVerifier").and_then(Value::as_str).unwrap_or_default().trim();
    if verifier.is_empty() || pkce_s256(verifier) != pkce_s256(&st.code_verifier) || verifier != st.code_verifier {
        return Err(MiniError::new(ErrorCode::Unauthenticated, "PKCE codeVerifier does not match."));
    }
    if let Some(nonce) = body.get("nonce").and_then(Value::as_str) {
        if nonce != st.nonce {
            return Err(MiniError::new(ErrorCode::Unauthenticated, "OIDC nonce does not match."));
        }
    }
    let subject = body.get("subject").or_else(|| body.get("sub")).and_then(Value::as_str).unwrap_or_default().trim();
    if subject.is_empty() || subject.len() > 255 || subject.chars().any(char::is_control) {
        return Err(MiniError::invalid("OIDC subject is required."));
    }
    let email = normalize_email(body.get("email").and_then(Value::as_str).unwrap_or_default())?;
    let display_name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|n| clean_name(n, "Name"))
        .transpose()?
        .unwrap_or_else(|| email.split('@').next().unwrap_or("Member").to_string());

    let user = if let Some(ident) = tx.user_identity(&org.id, subject)? {
        find_user(tx, &ident.user_id)?
    } else if let Some((existing, _)) = tx.user_by_email(&email)? {
        existing
    } else {
        if !sso.allow_jit {
            return Err(MiniError::forbidden("Just-in-time provisioning is disabled for this organization."));
        }
        let u = User {
            id: new_id("usr"),
            email: email.clone(),
            name: display_name,
            is_operator: false,
            created_at: now,
        };
        tx.insert_user(&u, "!oidc-only")?;
        u
    };

    tx.upsert_user_identity(&UserIdentityRow {
        org_id: org.id.clone(),
        provider_issuer: sso.issuer_url.clone(),
        subject: subject.to_string(),
        user_id: user.id.clone(),
        email: email.clone(),
        created_at: now,
    })?;

    let default_role = OrgRole::parse(&sso.default_role).unwrap_or(OrgRole::Member);
    match tx.org_member(&org.id, &user.id)? {
        Some(m) if m.status == MemberStatus::Active => {}
        Some(mut m) => {
            if !sso.allow_jit {
                return Err(MiniError::forbidden("Your membership in this organization is not active."));
            }
            m.status = MemberStatus::Active;
            m.role = default_role;
            m.joined_at = now;
            m.offboard_at = None;
            m.transfer_to = None;
            tx.upsert_org_member(&m)?;
        }
        None => {
            if !sso.allow_jit {
                return Err(MiniError::forbidden("You are not a member of this organization."));
            }
            tx.upsert_org_member(&OrgMember {
                org_id: org.id.clone(),
                user_id: user.id.clone(),
                role: default_role,
                status: MemberStatus::Active,
                joined_at: now,
                offboard_at: None,
                transfer_to: None,
            })?;
        }
    }

    let dev_in: Option<DeviceIn> = body.get("device").and_then(|v| serde_json::from_value(v.clone()).ok());
    let (token, device) = super::create_session(tx, &user, dev_in)?;
    audit(
        tx,
        Some(&org.id),
        Some(&user),
        "auth.oidc_login",
        "user",
        &user.id,
        json!({"issuer": sso.issuer_url, "subject": subject}),
    )?;
    Ok(json!({
        "token": token,
        "user": user,
        "device": device,
        "orgId": org.id,
    }))
}

// ---------------------------------------------------------------- devices

pub fn org_devices(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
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

pub fn set_device_status(tx: &mut dyn Tx, user: &User, org_key: &str, device_id: &str, approve: bool) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageDevices, &Target::Org(org.id.clone()))?;
    let mut d = tx.device_by_id(device_id)?.ok_or_else(|| MiniError::not_found("Device not found."))?;
    if tx.org_member(&org.id, &d.user_id)?.is_none() {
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

pub fn create_agent_request(tx: &mut dyn Tx, user: &User, org_key: &str, input: AgentRequestIn) -> MiniResult<AgentRequest> {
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
    };
    tx.insert_agent_request(&r)?;
    audit(tx, Some(&org.id), Some(user), "agent_request.create", "agent_request", &r.id, json!({"summary": r.summary, "risk": r.risk, "routedTo": r.routed_to_role, "requesterId": r.user_id}))?;
    Ok(r)
}

fn expire(tx: &mut dyn Tx, mut r: AgentRequest) -> MiniResult<AgentRequest> {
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

pub fn list_agent_requests(tx: &mut dyn Tx, user: &User, org_key: &str, status: Option<&str>) -> MiniResult<Value> {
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

pub fn get_agent_request(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let r = tx.agent_request_by_id(id)?.ok_or_else(|| MiniError::not_found("Request not found."))?;
    let r = expire(tx, r)?;
    if r.user_id != user.id && !perm::can(tx, user, decider_perm(&r), &Target::Org(r.org_id.clone()))? {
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

pub fn decide_agent_request(tx: &mut dyn Tx, user: &User, id: &str, input: AgentDecideIn) -> MiniResult<AgentRequest> {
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
    r.status = match input.decision.as_str() {
        "allow" | "allow_once" | "allow_task" | "allow_always" | "approve" => AgentRequestStatus::Allowed,
        "deny" | "reject" => AgentRequestStatus::Denied,
        other => return Err(MiniError::invalid(format!("decision must be allow or deny (got '{other}')"))),
    };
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
        json!({"decision": input.decision, "status": r.status, "routedTo": r.routed_to_role, "requesterId": r.user_id}),
    )?;
    Ok(r)
}

// ---------------------------------------------------------------- overview and operator

pub const DAY_MS: i64 = 24 * 3600 * 1000;

pub fn day_string(ms: i64) -> String {
    // civil-from-days (Howard Hinnant), UTC
    let z = ms.div_euclid(DAY_MS) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn overview(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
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
    let rows = tx.audit(&AuditQuery { org_id: Some(org.id.clone()), since: Some(since), limit: 100_000, ..Default::default() })?;
    let mut per_day: BTreeMap<String, i64> = (0..days).map(|i| (day_string(since + i * DAY_MS), 0)).collect();
    for r in rows {
        *per_day.entry(day_string(r.at)).or_default() += 1;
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

pub fn admin_orgs(tx: &mut dyn Tx, user: &User) -> MiniResult<Value> {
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
    tx: &mut dyn Tx,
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

pub fn admin_stats(tx: &mut dyn Tx, user: &User) -> MiniResult<Value> {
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

#[cfg(test)]
mod tests {
    #[test]
    fn day_strings() {
        assert_eq!(super::day_string(0), "1970-01-01");
        assert_eq!(super::day_string(1_730_000_000_000), "2024-10-27");
        assert_eq!(super::day_string(951_782_400_000), "2000-02-29");
    }
}
