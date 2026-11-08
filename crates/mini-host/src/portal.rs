//! Portal client (PORTAL_API.md): accounts, `/me` tree, catalog merge, downloads, templates, proxy, publish.
//! Blocking `ureq` calls run inside `spawn_blocking`. An unreachable portal marks the account `offline`
//! and the cached tree keeps working.

use crate::apps;
use crate::backends::portal_token_item;
use crate::state::{random_token, S};
use mini_contract::{
    new_id, now_ms, CapCall, CapOutput, Context, ErrorCode, Event, MiniError, MiniResult, Scope, ScopeKind,
};
use mini_store::AccountRow;
use serde_json::{json, Value};
use std::time::Duration;

const MAX_BODY: u64 = 60 * 1024 * 1024;

pub struct PortalResponse {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

impl PortalResponse {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
    /// Turn a non-2xx answer into a MiniError, keeping the portal's error code/message when present.
    pub fn into_result(self) -> MiniResult<Value> {
        if self.ok() {
            return Ok(self.json());
        }
        let body = self.json();
        let msg = body["error"]["message"].as_str().unwrap_or("The portal refused the request.").to_string();
        let code: ErrorCode = serde_json::from_value(body["error"]["code"].clone()).unwrap_or(ErrorCode::UpstreamError);
        // Keep the portal's own `detail` (PS1): `{code: "device_pending", reason, deviceId}` is how the shell
        // tells "waiting for an administrator" from a refusal. The host adds `portalStatus` next to it.
        let mut detail = match body["error"]["detail"].clone() {
            Value::Object(m) => Value::Object(m),
            _ => json!({}),
        };
        detail["portalStatus"] = json!(self.status);
        if self.device_pending() {
            detail["reason"] = json!("device_pending");
        }
        Err(MiniError::new(code, msg).with_detail(detail))
    }

    /// `403` with `detail.code == "device_pending"`: this device signed in but an administrator has not approved it.
    pub fn device_pending(&self) -> bool {
        self.status == 403 && self.json()["error"]["detail"]["code"].as_str() == Some("device_pending")
    }
}

/// The account status for a pending device (see [`call`]); `online` and `offline` are the others.
pub const STATUS_PENDING: &str = "pending_approval";

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into()
}

pub fn normalize_url(u: &str) -> MiniResult<String> {
    let u = u.trim().trim_end_matches('/');
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.len() < 10 {
        return Err(MiniError::invalid("Portal address must start with http:// or https://"));
    }
    Ok(u.to_string())
}

fn blocking_request(method: &str, url: &str, token: Option<&str>, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    let a = agent();
    let auth = token.map(|t| format!("Bearer {t}"));
    let upstream = |e: ureq::Error| MiniError::new(ErrorCode::UpstreamError, format!("Could not reach the portal: {e}"));
    let resp = match method {
        "GET" | "DELETE" | "HEAD" => {
            let mut rb = match method {
                "GET" => a.get(url),
                "DELETE" => a.delete(url),
                _ => a.head(url),
            };
            if let Some(h) = &auth {
                rb = rb.header("Authorization", h);
            }
            rb = rb.header("Accept", "application/json");
            rb.call().map_err(upstream)?
        }
        "POST" | "PUT" | "PATCH" => {
            let mut rb = match method {
                "POST" => a.post(url),
                "PUT" => a.put(url),
                _ => a.patch(url),
            };
            if let Some(h) = &auth {
                rb = rb.header("Authorization", h);
            }
            let (bytes, ct) = body.unwrap_or_else(|| (b"{}".to_vec(), "application/json".into()));
            rb = rb.header("Content-Type", &ct).header("Accept", "application/json");
            rb.send(&bytes[..]).map_err(upstream)?
        }
        other => return Err(MiniError::invalid(format!("Unsupported method {other}"))),
    };
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let mut resp = resp;
    let body = resp
        .body_mut()
        .with_config()
        .limit(MAX_BODY)
        .read_to_vec()
        .map_err(|e| MiniError::new(ErrorCode::UpstreamError, format!("Portal answer was cut off: {e}")))?;
    Ok(PortalResponse { status, content_type, body })
}

pub async fn request(method: &str, url: String, token: Option<String>, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    let method = method.to_ascii_uppercase();
    tokio::task::spawn_blocking(move || blocking_request(&method, &url, token.as_deref(), body))
        .await
        .map_err(|e| MiniError::internal(e.to_string()))?
}

fn json_body(v: &Value) -> Option<(Vec<u8>, String)> {
    Some((serde_json::to_vec(v).unwrap_or_default(), "application/json".into()))
}

fn api(url: &str, path: &str) -> String {
    format!("{url}/portal/v1/{}", path.trim_start_matches('/'))
}

// ---------------------------------------------------------------- accounts

pub fn account(state: &S, id: &str) -> MiniResult<AccountRow> {
    state.store.account_get(id)?.ok_or_else(|| MiniError::not_found("No such portal account."))
}

pub fn token(state: &S, acct: &AccountRow) -> MiniResult<String> {
    let item = acct
        .token_item
        .as_deref()
        .ok_or_else(|| MiniError::new(ErrorCode::Unauthenticated, "Sign in to this portal again."))?;
    state.vault()?.secret(item, "token")
}

fn set_status(state: &S, acct: &AccountRow, status: &str) {
    // Compare with what is stored now, not with the row the caller loaded: one refresh makes several calls.
    let current = state.store.account_get(&acct.id).ok().flatten().map(|a| a.status).unwrap_or_else(|| acct.status.clone());
    if current != status {
        let _ = state.store.account_set_status(&acct.id, status);
        state.emit(Event::new("portal.status", json!({ "account": acct.id, "portalUrl": acct.portal_url, "status": status })));
    }
}

/// Authenticated call to an account's portal. Marks the account offline/online.
pub async fn call(state: &S, acct: &AccountRow, method: &str, path: &str, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    let tok = token(state, acct)?;
    match request(method, api(&acct.portal_url, path), Some(tok), body).await {
        Ok(r) => {
            set_status(state, acct, if r.status == 401 { "signed_out" } else if r.device_pending() { STATUS_PENDING } else { "online" });
            Ok(r)
        }
        Err(e) => {
            if e.code == ErrorCode::UpstreamError {
                set_status(state, acct, "offline");
            }
            Err(e)
        }
    }
}

pub async fn connect(state: &S, body: &Value) -> MiniResult<Value> {
    let url = normalize_url(body["portalUrl"].as_str().ok_or_else(|| MiniError::invalid("portalUrl is required"))?)?;
    let email = body["email"].as_str().ok_or_else(|| MiniError::invalid("email is required"))?.trim().to_string();
    let password = body["password"].as_str().ok_or_else(|| MiniError::invalid("password is required"))?.to_string();
    let device = json!({ "name": hostname(), "os": std::env::consts::OS, "miniVersion": env!("CARGO_PKG_VERSION") });
    let vault = state.vault()?.clone();

    let auth = if let Some(invite) = body["inviteToken"].as_str() {
        let name = body["name"].as_str().unwrap_or(&email).to_string();
        let r = request(
            "POST",
            api(&url, "auth/register"),
            None,
            json_body(&json!({ "email": email, "name": name, "password": password, "inviteToken": invite })),
        )
        .await?;
        if r.status == 409 {
            // Existing user: sign in, then accept the invite.
            let login = request("POST", api(&url, "auth/login"), None, json_body(&json!({ "email": email, "password": password, "device": device })))
                .await?
                .into_result()?;
            let tok = login["token"].as_str().unwrap_or_default().to_string();
            request("POST", api(&url, "invites/accept"), Some(tok), json_body(&json!({ "token": invite }))).await?.into_result()?;
            login
        } else {
            r.into_result()?
        }
    } else if body["register"].as_bool().unwrap_or(false) {
        // First-time sign-up on a self-serve portal (or the first operator of a new one).
        let name = body["name"].as_str().unwrap_or(&email).to_string();
        request("POST", api(&url, "auth/register"), None, json_body(&json!({ "email": email, "name": name, "password": password, "setupCode": body["setupCode"] })))
            .await?
            .into_result()?
    } else {
        request("POST", api(&url, "auth/login"), None, json_body(&json!({ "email": email, "password": password, "device": device })))
            .await?
            .into_result()?
    };
    let portal_token = auth["token"].as_str().ok_or_else(|| MiniError::new(ErrorCode::UpstreamError, "Portal did not return a token."))?;
    let user = auth["user"].clone();

    // Reuse the account for the same portal + user.
    let existing = state
        .store
        .account_list()?
        .into_iter()
        .find(|a| a.portal_url == url && a.user["id"] == user["id"]);
    if let Some(old) = existing.as_ref().and_then(|a| a.token_item.clone()) {
        let _ = vault.delete(&old);
    }
    let host = url.split("://").nth(1).unwrap_or(&url).to_string();
    let url_for_item = url.clone();
    let item = {
        let v = vault.clone();
        let it = portal_token_item(&format!("Mini portal ({host})"), &url_for_item, portal_token);
        tokio::task::spawn_blocking(move || v.create(it)).await.map_err(|e| MiniError::internal(e.to_string()))??
    };
    let item_id = item["id"].as_str().ok_or_else(|| MiniError::internal("Vault did not return an item id."))?.to_string();
    let now = now_ms();
    let mut acct = AccountRow {
        id: existing.as_ref().map(|a| a.id.clone()).unwrap_or_else(|| new_id("acct")),
        portal_url: url,
        user,
        me: json!({ "orgs": [] }),
        status: "online".into(),
        token_item: Some(item_id),
        created_at: existing.as_ref().map(|a| a.created_at).unwrap_or(now),
        updated_at: now,
    };
    state.store.account_upsert(&acct)?;
    if let Ok(me) = refresh_me(state, &acct.id).await {
        acct.me = me;
    }
    // `refresh_me` has set the real status (a device an administrator has not approved yet is `pending_approval`).
    let status = state.store.account_get(&acct.id).ok().flatten().map(|a| a.status).unwrap_or_else(|| "online".into());
    acct.status = status.clone();
    state.emit(Event::new("portal.status", json!({ "account": acct.id, "portalUrl": acct.portal_url, "status": status })));
    state.log(&mini_contract::Actor::User, None, "account.connected", None, format!("Connected to {}", acct.portal_url), "ok", json!({ "account": acct.id }), None, None);
    Ok(account_json(&acct))
}

fn hostname() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Mini".into())
}

pub async fn refresh_me(state: &S, id: &str) -> MiniResult<Value> {
    let acct = account(state, id)?;
    let me = call(state, &acct, "GET", "me", None).await?.into_result()?;
    state.store.account_set_me(id, &me)?;
    // The published policy and team skills of each org (cached; a failed fetch keeps the old copy).
    crate::orgdata::sync(state, &acct, &me).await;
    Ok(me)
}

pub async fn refresh_all(state: &S) {
    if let Ok(list) = state.store.account_list() {
        for a in list {
            if let Err(e) = refresh_me(state, &a.id).await {
                tracing::info!(account = %a.id, error = %e.message, "portal unavailable; using cached data");
            }
        }
    }
}

pub fn account_json(a: &AccountRow) -> Value {
    json!({ "id": a.id, "portalUrl": a.portal_url, "user": a.user, "status": a.status, "createdAt": a.created_at, "updatedAt": a.updated_at })
}

/// Account entry for `/contexts`: workspace ids are prefixed `acct_…/ws_…`.
pub fn account_tree(a: &AccountRow) -> Value {
    let orgs: Vec<Value> = a.me["orgs"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|o| {
            let workspaces: Vec<Value> = o["workspaces"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|w| {
                    json!({
                        "id": format!("{}/{}", a.id, w["id"].as_str().unwrap_or_default()),
                        "portalId": w["id"],
                        "name": w["name"],
                        "role": w["role"],
                        "projects": w["projects"].as_array().cloned().unwrap_or_default().into_iter().map(|p| json!({
                            "id": p["id"], "name": p["name"], "role": p["role"]
                        })).collect::<Vec<_>>(),
                    })
                })
                .collect();
            json!({ "id": o["id"], "name": o["name"], "role": o["role"], "workspaces": workspaces })
        })
        .collect();
    json!({
        "id": a.id,
        "portalUrl": a.portal_url,
        "status": a.status,
        "user": { "id": a.user["id"], "email": a.user["email"], "name": a.user["name"] },
        "orgs": orgs,
    })
}

/// Is `ctx` a workspace (and project) that this account's cached tree knows?
pub fn context_known(a: &AccountRow, ctx: &Context) -> bool {
    let Some(raw_ws) = ctx.workspace.strip_prefix(&format!("{}/", a.id)) else { return false };
    a.me["orgs"].as_array().into_iter().flatten().any(|o| {
        (ctx.org.is_none() || o["id"].as_str() == ctx.org.as_deref())
            && o["workspaces"].as_array().into_iter().flatten().any(|w| {
                w["id"].as_str() == Some(raw_ws)
                    && ctx.project.as_ref().is_none_or(|p| {
                        w["projects"].as_array().into_iter().flatten().any(|x| x["id"].as_str() == Some(p))
                    })
            })
    })
}

pub fn raw_workspace(ctx: &Context) -> Option<String> {
    let acct = ctx.account.as_ref()?;
    ctx.workspace.strip_prefix(&format!("{acct}/")).map(String::from)
}

pub async fn disconnect(state: &S, id: &str) -> MiniResult<()> {
    let acct = account(state, id)?;
    if let Ok(tok) = token(state, &acct) {
        let _ = request("POST", api(&acct.portal_url, "auth/logout"), Some(tok), json_body(&json!({}))).await;
    }
    if let (Some(item), Some(v)) = (&acct.token_item, state.vault.as_ref()) {
        let _ = v.delete(item);
    }
    // Remove org-scoped installs from this account.
    let removed: Vec<_> = state
        .store
        .app_list()?
        .into_iter()
        .filter(|a| a.source == format!("portal:{id}") || a.scope.id.as_deref().map(|s| s.starts_with(&format!("{id}/"))).unwrap_or(false))
        .collect();
    for app in removed {
        let _ = apps::uninstall(state, &app.id, &app.scope, false);
    }
    state.store.account_delete(id)?;
    crate::orgdata::forget_account(state, id);
    let ctx = state.current_context()?;
    if ctx.account.as_deref() == Some(id) {
        state.store.active_set(&Context { workspace: String::new(), ..Default::default() })?;
        let ws = state.store.workspace_list()?.into_iter().next();
        let next = match ws {
            Some(w) => w,
            None => state.create_local_workspace("Personal", None)?,
        };
        let c = Context { workspace: next.id, ..Default::default() };
        state.store.active_set(&c)?;
        state.emit(Event::new("context.changed", json!({ "context": c })));
    }
    state.emit(Event::new("portal.status", json!({ "account": id, "status": "removed" })));
    Ok(())
}

// ---------------------------------------------------------------- proxy and capability

pub async fn proxy(state: &S, account_id: &str, method: &str, path: &str, query: Option<&str>, body: Option<(Vec<u8>, String)>) -> MiniResult<PortalResponse> {
    if path.split('/').any(|s| s == "..") {
        return Err(MiniError::invalid("Invalid portal path."));
    }
    let acct = account(state, account_id)?;
    let full = match query {
        Some(q) if !q.is_empty() => format!("{path}?{q}"),
        _ => path.to_string(),
    };
    call(state, &acct, method, &full, body).await
}

/// `portal.api/request {account?, method?, path, query?, body?}` → `{status, body}`.
pub async fn cap_request(state: &S, call: CapCall) -> MiniResult<CapOutput> {
    if call.op != "request" {
        return Err(MiniError::not_found(format!("portal.api has no operation {}.", call.op)));
    }
    let a = &call.args;
    let account_id = a["account"]
        .as_str()
        .map(String::from)
        .or(call.context.account.clone())
        .or_else(|| state.store.account_list().ok().and_then(|l| l.first().map(|x| x.id.clone())))
        .ok_or_else(|| MiniError::invalid("No portal account is connected."))?;
    let method = a["method"].as_str().unwrap_or("GET");
    let path = a["path"].as_str().ok_or_else(|| MiniError::invalid("path is required"))?;
    let query = match &a["query"] {
        Value::Object(m) => Some(
            m.iter()
                .map(|(k, v)| format!("{}={}", enc(k), enc(&v.as_str().map(String::from).unwrap_or_else(|| v.to_string()))))
                .collect::<Vec<_>>()
                .join("&"),
        ),
        Value::String(s) => Some(s.clone()),
        _ => None,
    };
    let body = if a["body"].is_null() { None } else { json_body(&a["body"]) };
    let r = proxy(state, &account_id, method, path, query.as_deref(), body).await?;
    let body = if r.content_type.contains("json") { r.json() } else { Value::String(String::from_utf8_lossy(&r.body).into_owned()) };
    Ok(CapOutput::Json(json!({ "status": r.status, "body": body })))
}

/// The organization's settings for `app_id` in `ctx` (`GET /orgs/{o}/apps/{app}/config`), reduced to what an app needs:
/// `{appId, orgId, level, values, sources, fetchedAt, stale}`. The last good answer is cached, so a Dashboard
/// opened offline still shows the team's layout (`stale: true`). Outside an org, or when the app declares no
/// organization settings, `values` is empty.
pub async fn org_config(state: &S, ctx: &Context, app_id: &str) -> MiniResult<Value> {
    let empty = |org: Option<&str>| json!({ "appId": app_id, "orgId": org, "level": null, "values": {}, "sources": {}, "fetchedAt": null, "stale": false });
    let (Some(account), Some(org)) = (ctx.account.as_deref(), ctx.org.as_deref()) else { return Ok(empty(None)) };
    let key = format!("{account}:{org}:{app_id}:{}:{}", ctx.workspace, ctx.project.as_deref().unwrap_or(""));
    let mut params: Vec<String> = Vec::new();
    if let Some(w) = raw_workspace(ctx) {
        params.push(format!("workspace={}", enc(&w)));
    }
    if let Some(p) = &ctx.project {
        params.push(format!("project={}", enc(p)));
    }
    let path = format!("orgs/{}/apps/{}/config{}", enc(org), enc(app_id), if params.is_empty() { String::new() } else { format!("?{}", params.join("&")) });
    let acct = self::account(state, account)?;
    let fresh = match call(state, &acct, "GET", &path, None).await {
        Ok(r) if r.ok() => Some(r.json()),
        // The portal does not know the app's settings (it declares none, or is not listed for the org): nothing configured.
        Ok(r) if r.status == 404 => return Ok(empty(Some(org))),
        _ => None,
    };
    if let Some(v) = fresh {
        let out = json!({
            "appId": app_id, "orgId": org, "level": v["level"], "values": v["values"], "sources": v["sources"],
            "fetchedAt": now_ms(), "stale": false,
        });
        let _ = state.store.kv_set("core:orgconfig", &key, &out);
        return Ok(out);
    }
    match state.store.kv_get("core:orgconfig", &key)? {
        Some(mut cached) => {
            cached["stale"] = json!(true);
            Ok(cached)
        }
        None => Ok(json!({ "appId": app_id, "orgId": org, "level": null, "values": {}, "sources": {}, "fetchedAt": null, "stale": true })),
    }
}

pub fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---------------------------------------------------------------- catalog, downloads, templates

/// Portal listings for the catalog, normalized to the host listing shape.
pub async fn catalog(state: &S, ctx: &Context, q: Option<&str>) -> Vec<Value> {
    let mut out = Vec::new();
    let Ok(accounts) = state.store.account_list() else { return out };
    for acct in accounts {
        let mut params: Vec<String> = Vec::new();
        if ctx.account.as_deref() == Some(acct.id.as_str()) {
            if let Some(o) = &ctx.org {
                params.push(format!("org={}", enc(o)));
            }
            if let Some(w) = raw_workspace(ctx) {
                params.push(format!("workspace={}", enc(&w)));
            }
            if let Some(p) = &ctx.project {
                params.push(format!("project={}", enc(p)));
            }
        }
        if let Some(q) = q.filter(|q| !q.is_empty()) {
            params.push(format!("q={}", enc(q)));
        }
        let path = if params.is_empty() { "catalog".to_string() } else { format!("catalog?{}", params.join("&")) };
        let resp = match call(state, &acct, "GET", &path, None).await {
            Ok(r) if r.ok() => r.json(),
            _ => continue,
        };
        let items = resp.as_array().cloned().or_else(|| resp["items"].as_array().cloned()).unwrap_or_default();
        for it in items {
            let manifest = it.get("manifest").cloned().unwrap_or(Value::Null);
            let pid = it["packageId"].as_str().or(it["id"].as_str()).or(manifest["id"].as_str()).unwrap_or_default().to_string();
            if pid.is_empty() {
                continue;
            }
            let scope_kind = it["scopeKind"].as_str().or(it["scope"]["kind"].as_str()).or(it["scope_kind"].as_str()).unwrap_or("public");
            let scope_id = it.get("scopeId").cloned().or_else(|| it["scope"].get("id").cloned()).unwrap_or(Value::Null);
            out.push(json!({
                "packageId": pid,
                "version": it["version"].as_str().or(manifest["version"].as_str()).unwrap_or_default(),
                "name": it["name"].as_str().or(manifest["name"].as_str()).unwrap_or(&pid),
                "publisher": publisher_name(it.get("publisher")).or_else(|| publisher_name(manifest.get("publisher"))).unwrap_or_default(),
                "description": it["description"].as_str().or(manifest["description"].as_str()).unwrap_or_default(),
                "icon": it.get("icon").or_else(|| it.get("iconSvg")).cloned().unwrap_or(Value::Null),
                "category": it["category"].as_str().or(manifest["category"].as_str()).unwrap_or("other"),
                "scopeKind": scope_kind,
                "scopeId": scope_id,
                "availability": it["availability"].as_str().unwrap_or("available"),
                "sha256": it.get("sha256").cloned().unwrap_or(Value::Null),
                "manifest": manifest,
                "source": format!("portal:{}", acct.id),
            }));
        }
    }
    out
}

pub async fn download(state: &S, account_id: &str, package_id: &str, version: Option<&str>) -> MiniResult<Vec<u8>> {
    let acct = account(state, account_id)?;
    let pid = enc(package_id);
    let version = match version {
        Some(v) => v.to_string(),
        None => {
            let info = call(state, &acct, "GET", &format!("packages/{pid}"), None).await?.into_result()?;
            info["latestVersion"]
                .as_str()
                .or(info["version"].as_str())
                .or(info["versions"][0]["version"].as_str())
                .ok_or_else(|| MiniError::not_found("The portal has no version of that package."))?
                .to_string()
        }
    };
    let r = call(state, &acct, "GET", &format!("packages/{pid}/versions/{}/download", enc(&version)), None).await?;
    if !r.ok() {
        return Err(r.into_result().unwrap_err());
    }
    Ok(r.body)
}

/// Catalog entries carry the publisher's display name; portals may send a string or `{id, name}`.
fn publisher_name(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        Value::Object(o) => o.get("name").or_else(|| o.get("id")).and_then(Value::as_str).map(String::from),
        _ => None,
    }
}

/// On switch to a portal workspace: install `required` template apps, remember the suggested ones.
pub async fn apply_templates(state: &S, ctx: &Context) -> MiniResult<Value> {
    let (Some(acct_id), Some(org)) = (ctx.account.clone(), ctx.org.clone()) else { return Ok(json!({ "installed": [], "suggested": [] })) };
    let acct = account(state, &acct_id)?;
    let ws = raw_workspace(ctx).unwrap_or_default();
    let resp = call(state, &acct, "GET", &format!("orgs/{}/templates/effective?workspace={}", enc(&org), enc(&ws)), None)
        .await?
        .into_result()?;
    let items = resp.as_array().cloned().or_else(|| resp["items"].as_array().cloned()).unwrap_or_default();
    let scope = Scope { kind: ScopeKind::Workspace, id: Some(ctx.workspace.clone()) };
    let mut installed = Vec::new();
    let mut suggested = Vec::new();
    for it in items {
        let Some(pid) = it["packageId"].as_str() else { continue };
        if it["required"].as_bool().unwrap_or(false) {
            let present = apps::visible_app(state, ctx, pid)?.is_some();
            if present {
                continue;
            }
            // Mini's own ids (`dev.mini.*`) never install from a portal: the template asks for the app, and Mini supplies it from
            // the bundled catalogue (apps::check_namespace). Everything else comes from the portal, as before.
            let fetched = if mini_contract::namespace::id_is_reserved(pid) {
                apps::local_package_bytes(pid).map(|b| (b, "local".to_string()))
            } else {
                download(state, &acct_id, pid, it["version"].as_str()).await.map(|b| (b, format!("portal:{acct_id}")))
            };
            match fetched {
                Ok((bytes, source)) => match apps::begin_install(state, bytes, scope.clone(), &source, true, true) {
                    Ok(_) => installed.push(pid.to_string()),
                    Err(e) => tracing::warn!(package = pid, error = %e.message, "required app install failed"),
                },
                Err(e) => tracing::warn!(package = pid, error = %e.message, "required app download failed"),
            }
        } else {
            suggested.push(it.clone());
        }
    }
    state.store.kv_set("core:suggestions", &ctx.workspace, &Value::Array(suggested.clone()))?;
    if !suggested.is_empty() || !installed.is_empty() {
        state.emit(Event::new("catalog.changed", json!({ "workspace": ctx.workspace, "installed": installed, "suggested": suggested })));
    }
    Ok(json!({ "installed": installed, "suggested": suggested }))
}

/// `POST /api/v1/packages/publish` → portal `POST /packages` (multipart).
pub async fn publish(state: &S, account_id: &str, bytes: Vec<u8>, scope_kind: &str, scope_id: Option<&str>, availability: Option<&str>) -> MiniResult<Value> {
    let pkg = apps::parse_package(bytes)?;
    let acct = account(state, account_id)?;
    let boundary = format!("----mini{}", &random_token("b")[2..26]);
    let mut body = Vec::with_capacity(pkg.bytes.len() + 1024);
    let mut field = |name: &str, value: &str| {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    };
    field("scopeKind", scope_kind);
    if let Some(id) = scope_id {
        field("scopeId", id);
    }
    if let Some(a) = availability {
        field("availability", a);
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}-{}.minipkg\"\r\nContent-Type: application/zip\r\n\r\n",
            pkg.manifest.id, pkg.manifest.version
        )
        .as_bytes(),
    );
    body.extend_from_slice(&pkg.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let r = call(state, &acct, "POST", "packages", Some((body, format!("multipart/form-data; boundary={boundary}")))).await?;
    let out = r.into_result()?;
    state.log(
        &mini_contract::Actor::User,
        Some(&pkg.manifest.id),
        "package.published",
        None,
        format!("Published {} {} to {}", pkg.manifest.name, pkg.manifest.version, acct.portal_url),
        "ok",
        json!({ "scopeKind": scope_kind, "scopeId": scope_id, "sha256": pkg.sha256 }),
        None,
        None,
    );
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resp(status: u16, body: Value) -> PortalResponse {
        PortalResponse { status, content_type: "application/json".into(), body: serde_json::to_vec(&body).unwrap() }
    }

    /// PS1 / PL-26: the portal's `detail` survives, so "waiting for approval" is not a generic refusal.
    #[test]
    fn a_pending_device_keeps_its_detail() {
        let r = resp(403, json!({"error": {"code": "forbidden", "message": "This device is waiting for an administrator.", "detail": {"code": "device_pending", "reason": "device_pending", "deviceId": "dev_1"}}}));
        assert!(r.device_pending());
        let e = r.into_result().unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.message, "This device is waiting for an administrator.");
        let d = e.detail.unwrap();
        assert_eq!((d["code"].as_str(), d["reason"].as_str(), d["deviceId"].as_str(), d["portalStatus"].as_u64()), (Some("device_pending"), Some("device_pending"), Some("dev_1"), Some(403)));
        // an ordinary refusal is not mistaken for it
        let other = resp(403, json!({"error": {"code": "forbidden", "message": "No.", "detail": {"reason": "role"}}}));
        assert!(!other.device_pending());
        assert_eq!(other.into_result().unwrap_err().detail.unwrap()["reason"], "role");
        assert_eq!(resp(500, json!("oops")).into_result().unwrap_err().detail.unwrap(), json!({"portalStatus": 500}));
    }
}
