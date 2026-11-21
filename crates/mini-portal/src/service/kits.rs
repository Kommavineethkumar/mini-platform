//! Workspace kits (docs/PORTAL_API.md § Workspace kits): a team workflow published as a versioned starting
//! point. A kit names the Mini apps it needs, a layout, entry links and optional team instructions. It carries no
//! sessions, local paths or secrets: the body is checked against a fixed shape on the way in, so a hand-made or
//! stale client cannot publish more than a recipient should ever receive. Org level; admins publish, members read.
//! A kit is applied by the person's own shell; the Portal never installs or rearranges anything.

use super::{audit, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde_json::{json, Map, Value};

pub const MAX_BODY: usize = 32 * 1024;
pub const MAX_KITS: usize = 50;
pub const MAX_APPS: usize = 40;
pub const MAX_LINKS: usize = 20;
pub const MAX_PANES: usize = 12;
pub const MAX_INSTRUCTIONS: usize = 8000;
const MAX_TEXT: usize = 200;
const MAX_URL: usize = 2000;

/// Keys that mean "somebody's session, machine or credential". Refused at any depth.
const FORBIDDEN_KEYS: &[&str] = &[
    "params", "session", "sessions", "sessionid", "conversation", "conversationid", "threadid", "path", "paths", "cwd", "token",
    "secret", "password", "apikey", "api_key", "credentials", "env", "command",
];
/// Text that looks like a local path (not checked inside a web address, where `/users/` is just a page).
const LOCAL_PATHS: &[&str] = &["/users/", "/home/", "/private/", "/var/folders/", "~/", "c:\\", "file://"];
/// Text that looks like a credential.
const SECRETS: &[&str] = &[
    "bearer ", "-----begin", "sk-live", "sk-ant", "sk-proj", "ghp_", "gho_", "xoxb-", "password=", "token=", "secret=", "api_key=",
];

fn bad(m: impl Into<String>) -> MiniError {
    MiniError::invalid(m.into())
}

fn view(tx: &mut dyn Tx, k: &KitRow, with_body: bool) -> MiniResult<Value> {
    let mut v = json!({
        "name": k.name, "description": k.description, "version": k.version, "bytes": k.body.len(),
        "publishedBy": user_brief(tx, &k.created_by)?, "publishedAt": k.created_at,
    });
    if with_body {
        v["body"] = serde_json::from_str(&k.body).unwrap_or(Value::Null);
    }
    Ok(v)
}

/// An http(s) address with a host, no `user:pass@`, no query string and no whitespace (a query can carry a token).
fn valid_link(url: &str) -> bool {
    let rest = match url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) {
        Some(r) => r,
        None => return false,
    };
    let authority = rest.split(['/', '#']).next().unwrap_or("");
    !authority.is_empty()
        && !authority.contains('@')
        && !url.contains('?')
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

fn valid_app_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'-' || c == b'_')
}

fn text<'a>(o: &'a Map<String, Value>, key: &str, max: usize, what: &str) -> MiniResult<&'a str> {
    let s = o.get(key).and_then(Value::as_str).map(str::trim).unwrap_or("");
    if s.is_empty() || s.chars().count() > max || s.contains('\0') {
        return Err(bad(format!("{what} must be 1-{max} characters.")));
    }
    Ok(s)
}

fn only(o: &Map<String, Value>, allowed: &[&str], what: &str) -> MiniResult<()> {
    match o.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(k) => Err(bad(format!("{what} has an unknown field \"{k}\"."))),
        None => Ok(()),
    }
}

fn obj<'a>(v: &'a Value, what: &str) -> MiniResult<&'a Map<String, Value>> {
    v.as_object().ok_or_else(|| bad(format!("{what} must be an object.")))
}

/// Walks the whole body once: no key that names a session or credential, no string that looks like a local path or secret.
fn scan(v: &Value, at: &str) -> MiniResult<()> {
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                if FORBIDDEN_KEYS.contains(&k.to_ascii_lowercase().as_str()) {
                    return Err(bad(format!("A kit cannot carry \"{k}\" ({at}). It would send one person's sessions, paths or secrets to the team.")));
                }
                scan(x, &format!("{at}.{k}"))?;
            }
        }
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                scan(x, &format!("{at}[{i}]"))?;
            }
        }
        Value::String(s) => {
            let low = s.to_ascii_lowercase();
            let is_url = low.starts_with("http://") || low.starts_with("https://");
            let hit = SECRETS
                .iter()
                .find(|p| low.contains(*p))
                .or_else(|| if is_url { None } else { LOCAL_PATHS.iter().find(|p| low.contains(*p)) })
                .copied()
                .or_else(|| s.contains("AKIA").then_some("AKIA"));
            if let Some(p) = hit {
                return Err(bad(format!("{at} contains \"{p}\", which looks like a local path or a secret. Remove it before publishing.")));
            }
        }
        _ => {}
    }
    Ok(())
}

fn check_version(s: &str, what: &str) -> MiniResult<()> {
    let ok = !s.is_empty() && s.len() <= 32 && s.split('.').all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_digit()));
    ok.then_some(()).ok_or_else(|| bad(format!("{what} must look like 1.4.0.")))
}

/// The one shape a kit may have. Returns the compact JSON that is stored.
pub fn clean_body(body: &Value) -> MiniResult<String> {
    let o = obj(body, "The kit body")?;
    only(o, &["format", "host", "apps", "layout", "links", "instructions"], "The kit")?;
    if o.get("format").and_then(Value::as_i64) != Some(1) {
        return Err(bad("The kit body must declare format 1."));
    }
    scan(body, "kit")?;
    if let Some(h) = o.get("host") {
        let h = obj(h, "host")?;
        only(h, &["minVersion"], "host")?;
        if let Some(v) = h.get("minVersion") {
            check_version(v.as_str().unwrap_or(""), "host.minVersion")?;
        }
    }
    let apps = o.get("apps").and_then(Value::as_array).ok_or_else(|| bad("apps must be a list."))?;
    if apps.is_empty() || apps.len() > MAX_APPS {
        return Err(bad(format!("A kit names 1-{MAX_APPS} apps.")));
    }
    let mut seen = std::collections::HashSet::new();
    for a in apps {
        let a = obj(a, "An app entry")?;
        only(a, &["appId", "required"], "An app entry")?;
        let id = a.get("appId").and_then(Value::as_str).unwrap_or("");
        if !valid_app_id(id) {
            return Err(bad(format!("\"{id}\" is not an app id.")));
        }
        if !seen.insert(id.to_string()) {
            return Err(bad(format!("{id} is listed twice.")));
        }
        if !a.get("required").map_or(true, Value::is_boolean) {
            return Err(bad("required must be true or false."));
        }
    }
    let layout = obj(o.get("layout").ok_or_else(|| bad("A kit needs a layout."))?, "layout")?;
    only(layout, &["mode", "weights", "dock", "panes", "sidePanel"], "layout")?;
    if !matches!(layout.get("mode").and_then(Value::as_i64), Some(1..=3)) {
        return Err(bad("layout.mode must be 1, 2 or 3."));
    }
    let weights = layout.get("weights").and_then(Value::as_array).ok_or_else(|| bad("layout.weights must be a list."))?;
    if weights.is_empty() || weights.len() > 3 || !weights.iter().all(|w| w.as_f64().is_some_and(|n| n > 0.0 && n <= 1000.0)) {
        return Err(bad("layout.weights must be 1-3 positive numbers."));
    }
    if let Some(d) = layout.get("dock").filter(|d| !d.is_null()) {
        let d = obj(d, "layout.dock")?;
        only(d, &["size", "span", "appId", "viewId"], "layout.dock")?;
    }
    let panes = layout.get("panes").and_then(Value::as_array).ok_or_else(|| bad("layout.panes must be a list."))?;
    if panes.len() > MAX_PANES {
        return Err(bad(format!("A kit layout has at most {MAX_PANES} panes.")));
    }
    for p in panes {
        let p = obj(p, "A pane")?;
        only(p, &["col", "appId", "viewId", "size"], "A pane")?;
        for k in ["appId", "viewId"] {
            if !p.get(k).and_then(Value::as_str).is_some_and(valid_app_id) {
                return Err(bad(format!("A pane needs a valid {k}.")));
            }
        }
    }
    if let Some(s) = layout.get("sidePanel").filter(|s| !s.is_null()) {
        only(obj(s, "layout.sidePanel")?, &["appId", "viewId"], "layout.sidePanel")?;
    }
    if let Some(links) = o.get("links") {
        let links = links.as_array().ok_or_else(|| bad("links must be a list."))?;
        if links.len() > MAX_LINKS {
            return Err(bad(format!("A kit has at most {MAX_LINKS} entry links.")));
        }
        for l in links {
            let l = obj(l, "A link")?;
            only(l, &["title", "url", "optional"], "A link")?;
            text(l, "title", MAX_TEXT, "A link title")?;
            let url = text(l, "url", MAX_URL, "A link address")?;
            if !valid_link(url) {
                return Err(bad("An entry link must be an http(s) address with no sign-in details or query string."));
            }
        }
    }
    if let Some(i) = o.get("instructions") {
        let i = i.as_str().ok_or_else(|| bad("instructions must be text."))?;
        if i.chars().count() > MAX_INSTRUCTIONS || i.contains('\0') {
            return Err(bad(format!("Team instructions are at most {MAX_INSTRUCTIONS} characters.")));
        }
    }
    let out = serde_json::to_string(body).map_err(|e| bad(e.to_string()))?;
    if out.len() > MAX_BODY {
        return Err(bad("A kit is limited to 32 KiB."));
    }
    Ok(out)
}

fn clean_input(body: &Value) -> MiniResult<(String, String, String)> {
    let name = body["name"].as_str().unwrap_or_default().trim().to_string();
    if !super::skills::valid_name(&name) {
        return Err(bad("A kit name is 1 to 64 lower-case letters, digits, '-' or '_', starting with a letter or digit."));
    }
    let description = body["description"].as_str().unwrap_or_default().trim().to_string();
    if description.chars().count() > super::skills::MAX_DESCRIPTION || description.contains('\n') || description.contains('\0') {
        return Err(bad("A kit description is one line of up to 300 characters."));
    }
    Ok((name, description, clean_body(&body["body"])?))
}

pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for k in tx.kits_latest(&org.id)? {
        out.push(view(tx, &k, false)?);
    }
    Ok(json!({"kits": out}))
}

pub fn get(tx: &mut dyn Tx, user: &User, org_key: &str, name: &str, version: Option<i64>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let versions = tx.kit_versions(&org.id, name)?;
    let row = match version {
        Some(v) => versions.into_iter().find(|k| k.version == v),
        None => versions.into_iter().next(),
    }
    .ok_or_else(|| MiniError::not_found("Kit not found."))?;
    Ok(json!({"kit": view(tx, &row, true)?}))
}

pub fn versions(tx: &mut dyn Tx, user: &User, org_key: &str, name: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let rows = tx.kit_versions(&org.id, name)?;
    if rows.is_empty() {
        return Err(MiniError::not_found("Kit not found."));
    }
    let mut out = Vec::new();
    for k in &rows {
        out.push(view(tx, k, false)?);
    }
    Ok(json!({"versions": out}))
}

/// Publishing the same content again is a no-op that returns the current version, so a retry never makes a v3 nobody changed.
pub fn publish(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let (name, description, text) = clean_input(&body)?;
    let latest = tx.kit_versions(&org.id, &name)?.into_iter().next();
    if let Some(l) = &latest {
        if l.body == text && l.description == description {
            return Ok(json!({"kit": view(tx, l, true)?}));
        }
    } else if tx.kit_names(&org.id)?.len() >= MAX_KITS {
        return Err(bad(format!("An organization can have at most {MAX_KITS} kits.")));
    }
    let row = KitRow {
        org_id: org.id.clone(),
        version: tx.kit_max_version(&org.id, &name)? + 1,
        name: name.clone(),
        description,
        body: text,
        created_by: user.id.clone(),
        created_at: now_ms(),
        retracted_at: None,
    };
    tx.insert_kit(&row)?;
    audit(tx, Some(&org.id), Some(user), "kit.publish", "kit", &name, json!({"name": name, "version": row.version, "bytes": row.body.len()}))?;
    Ok(json!({"kit": view(tx, &row, true)?}))
}

pub fn retract(tx: &mut dyn Tx, user: &User, org_key: &str, name: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let n = tx.retract_kit(&org.id, name, now_ms())?;
    if n == 0 {
        return Err(MiniError::not_found("Kit not found."));
    }
    audit(tx, Some(&org.id), Some(user), "kit.retract", "kit", name, json!({"name": name, "versions": n}))?;
    Ok(json!({"ok": true}))
}
