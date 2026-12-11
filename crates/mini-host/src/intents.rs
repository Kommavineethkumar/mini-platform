//! Intents ("send to …", CONTRACT § 3.8): apps hand content to each other without knowing who handles it.
//!
//! * `GET /api/v1/intents?intent=&context=current` (S) lists the handlers installed in a context. The shell
//!   draws the chooser from it; the sender never sees the list.
//! * `POST /api/v1/intents/deliver` (S) `{from, intent, data, handler}` delivers to the handler the person
//!   picked. An action handler runs through the dispatcher **as the sending app** (`Actor::App {from}`), so
//!   the receiver's rules, approvals and input checks apply; the sender needs no `actions.invoke` grant
//!   (the person chose the handler). A view handler is opened with `params: {intent, data}` (`view.open`).
//!
//! Handler ids are `<appId>/<actionId>` or `<appId>/view:<viewId>`.

use crate::apps;
use crate::caps;
use crate::dispatch;
use crate::state::S;
use mini_contract::{Actor, Context, IntentDef, InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult, STANDARD_INTENTS};
use serde_json::{json, Map, Value};

/// Largest `data` (serialised JSON) an intent may carry. `share.file` base64 is capped at 2 MB decoded.
pub const MAX_DATA_BYTES: usize = 3 * 1024 * 1024;
pub const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
/// How long delivery waits for a person to decide when the receiver's rules ask.
pub const APPROVAL_WAIT_MS: u64 = 120_000;

pub fn handler_id(app_id: &str, def: &IntentDef) -> String {
    match (&def.action, &def.view) {
        (Some(a), _) => format!("{app_id}/{a}"),
        (None, Some(v)) => format!("{app_id}/view:{v}"),
        _ => format!("{app_id}/?"),
    }
}

fn handler_json(app: &InstalledApp, def: &IntentDef) -> Value {
    let mut v = json!({
        "id": handler_id(&app.id, def),
        "intent": def.intent,
        "appId": app.id,
        "appName": app.manifest.name,
        "title": def.title,
        "kind": if def.action.is_some() { "action" } else { "view" },
        "icon": format!("/api/v1/apps/{}/icon", app.id),
    });
    if let Some(a) = &def.action {
        v["action"] = json!(a);
        if let Some(sfx) = app.manifest.action(a).map(|d| dispatch::side_effect_str(d.side_effect)) {
            v["sideEffect"] = json!(sfx);
        }
    }
    if let Some(view) = &def.view {
        v["view"] = json!(view);
    }
    if !def.schemes.is_empty() {
        v["schemes"] = json!(def.schemes);
    }
    if !def.types.is_empty() { v["types"] = json!(def.types); }
    if !def.extensions.is_empty() { v["extensions"] = json!(def.extensions); }
    v
}

/// Is `def` still sound against its own app's manifest (installed before validation existed, or a dev link)?
fn sound(app: &InstalledApp, def: &IntentDef) -> bool {
    match (&def.action, &def.view) {
        (Some(a), None) => app.manifest.action(a).is_some(),
        (None, Some(v)) => app.manifest.views.iter().any(|x| &x.id == v) && app.manifest.entry.ui.is_some(),
        _ => false,
    }
}

/// The scheme of `url` (lowercase), when it has one.
fn scheme_of(url: &str) -> Option<String> {
    let (s, _) = url.split_once(':')?;
    (!s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))).then(|| s.to_ascii_lowercase())
}

/// Does a handler with these `schemes` take this `data`?
pub fn accepts(def: &IntentDef, data: &Value) -> bool {
    if !def.schemes.is_empty() {
        let Some(s) = data.get("url").and_then(Value::as_str).and_then(scheme_of) else { return false };
        if !def.schemes.iter().any(|x| x == &s) { return false; }
    }
    if matches!(def.intent.as_str(), "open.file" | "share.file") && (!def.types.is_empty() || !def.extensions.is_empty()) {
        let mime = data.get("mime").and_then(Value::as_str).map(str::to_owned).or_else(|| {
            data.get("path").or_else(|| data.get("name")).and_then(Value::as_str).map(crate::blob::mime_for)
        });
        let mime_ok = mime.is_some_and(|mime| {
            let mime = mime.to_ascii_lowercase();
            def.types.iter().any(|ty| {
                let ty = ty.to_ascii_lowercase();
                ty.strip_suffix("/*").map(|major| mime.starts_with(&format!("{major}/"))).unwrap_or(ty == mime)
            })
        });
        let ext_ok = data.get("path").or_else(|| data.get("name")).and_then(Value::as_str).and_then(|p| p.rsplit(['/', '\\']).next())
            .and_then(|name| name.rsplit_once('.').map(|(_, ext)| ext))
            .is_some_and(|ext| def.extensions.iter().any(|x| x.trim_start_matches('.').eq_ignore_ascii_case(ext)));
        return mime_ok || ext_ok;
    }
    true
}

/// Every handler for `intent` (or for all intents) among the enabled apps visible in `ctx`, sorted by app
/// name. `exclude` leaves out one app (the sender's own handlers).
pub fn handlers(state: &S, ctx: &Context, intent: Option<&str>, exclude: Option<&str>) -> MiniResult<Vec<(InstalledApp, IntentDef)>> {
    let mut out = Vec::new();
    for app in apps::visible_apps(state, ctx)? {
        if !app.enabled || exclude == Some(app.id.as_str()) {
            continue;
        }
        for def in &app.manifest.intents {
            if intent.is_some_and(|i| i != def.intent) || !sound(&app, def) {
                continue;
            }
            out.push((app.clone(), def.clone()));
        }
    }
    out.sort_by(|a, b| a.0.manifest.name.to_lowercase().cmp(&b.0.manifest.name.to_lowercase()).then(a.1.title.cmp(&b.1.title)));
    Ok(out)
}

pub fn list_json(state: &S, ctx: &Context, intent: Option<&str>, exclude: Option<&str>, data: Option<&Value>) -> MiniResult<Value> {
    let list: Vec<Value> = handlers(state, ctx, intent, exclude)?.iter().filter(|(_, d)| data.map(|v| accepts(d, v)).unwrap_or(true)).map(|(a, d)| handler_json(a, d)).collect();
    Ok(json!({ "handlers": list, "standard": STANDARD_INTENTS }))
}

// ---------------------------------------------------------------- data

fn need_str(data: &Value, k: &str, intent: &str, max: usize) -> MiniResult<()> {
    match data.get(k).and_then(Value::as_str) {
        Some(s) if !s.trim().is_empty() && s.len() <= max => Ok(()),
        Some(_) => Err(MiniError::invalid(format!("{intent}: {k} must be 1–{max} characters"))),
        None => Err(MiniError::invalid(format!("{intent} needs {k}"))),
    }
}

fn opt_str(data: &Value, k: &str, intent: &str, max: usize) -> MiniResult<()> {
    match data.get(k) {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(s)) if s.len() <= max => Ok(()),
        _ => Err(MiniError::invalid(format!("{intent}: {k} must be a string of at most {max} characters"))),
    }
}

fn url_ok(data: &Value, intent: &str) -> MiniResult<()> {
    need_str(data, "url", intent, 8192)?;
    let u = data["url"].as_str().unwrap_or("");
    let s = scheme_of(u).ok_or_else(|| MiniError::invalid(format!("{intent}: url must be an absolute URL")))?;
    if matches!(s.as_str(), "javascript" | "vbscript") {
        return Err(MiniError::invalid(format!("{intent}: {s}: URLs are not allowed")));
    }
    Ok(())
}

/// Check `data` against the standard intent's shape (custom intents only need an object).
pub fn validate_data(intent: &str, data: &Value) -> MiniResult<()> {
    if !data.is_object() {
        return Err(MiniError::invalid("data must be an object"));
    }
    if serde_json::to_vec(data).map(|v| v.len()).unwrap_or(usize::MAX) > MAX_DATA_BYTES {
        return Err(MiniError::invalid("data is larger than 3 MB"));
    }
    const TEXT: usize = 1024 * 1024;
    match intent {
        "share.text" | "create.note" => {
            need_str(data, "text", intent, TEXT)?;
            opt_str(data, "title", intent, 500)
        }
        "share.url" => {
            url_ok(data, intent)?;
            opt_str(data, "title", intent, 500)?;
            opt_str(data, "excerpt", intent, 20_000)
        }
        "open.url" => url_ok(data, intent),
        "open.file" => {
            need_str(data, "path", intent, 4096)?;
            opt_str(data, "mime", intent, 200)?;
            match data.get("page") { None | Some(Value::Null) | Some(Value::Object(_)) | Some(Value::Number(_)) => Ok(()), _ => Err(MiniError::invalid("open.file: page must be an object or number")) }
        }
        "share.file" => {
            if data.get("path").is_some() {
                need_str(data, "path", intent, 4096)?;
                return opt_str(data, "mime", intent, 200);
            }
            need_str(data, "name", intent, 255)?;
            need_str(data, "mime", intent, 200)?;
            need_str(data, "base64", intent, MAX_FILE_BYTES * 4 / 3 + 4)
        }
        "create.task" => {
            need_str(data, "title", intent, 500)?;
            opt_str(data, "notes", intent, 20_000)?;
            match data.get("due") {
                None | Some(Value::Null) | Some(Value::String(_)) | Some(Value::Number(_)) => Ok(()),
                _ => Err(MiniError::invalid("create.task: due must be a date string or a time in milliseconds")),
            }
        }
        "ask.agent" => {
            need_str(data, "prompt", intent, 100_000)?;
            match data.get("attachments") {
                None | Some(Value::Null) => Ok(()),
                Some(Value::Array(a)) if a.len() <= 20 && a.iter().all(|x| x.is_object()) => Ok(()),
                _ => Err(MiniError::invalid("ask.agent: attachments must be at most 20 objects")),
            }
        }
        _ => Ok(()),
    }
}

/// The value at `$.a.b[0]`-style `path` in `data` (`$` is all of it).
fn at_path<'a>(data: &'a Value, path: &str) -> Option<&'a Value> {
    let rest = path.strip_prefix('$')?;
    let mut cur = data;
    for part in rest.split('.').filter(|p| !p.is_empty()) {
        let (key, idx) = match part.split_once('[') {
            Some((k, i)) => (k, i.trim_end_matches(']').parse::<usize>().ok()),
            None => (part, None),
        };
        if !key.is_empty() {
            cur = cur.get(key)?;
        }
        if let Some(i) = idx {
            cur = cur.get(i)?;
        }
    }
    Some(cur)
}

fn text_of(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// `"{$.title}\n{$.url}"` with each `{$…}` replaced by the value's text. Blank runs left by missing parts are squeezed.
fn fill_template(t: &str, data: &Value) -> String {
    let mut out = String::new();
    let mut rest = t;
    while let Some(start) = rest.find("{$") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('}') {
            Some(end) => {
                out.push_str(&at_path(data, &after[..end]).map(text_of).unwrap_or_default());
                rest = &after[end + 1..];
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    let mut squeezed = String::with_capacity(out.len());
    let mut newlines = 0;
    for c in out.trim().chars() {
        if c == '\n' {
            newlines += 1;
            if newlines > 2 {
                continue;
            }
        } else {
            newlines = 0;
        }
        squeezed.push(c);
    }
    squeezed
}

/// The action input for `data`: `data` itself, or the handler's `map` applied to it.
pub fn map_input(def: &IntentDef, data: &Value) -> Value {
    let Some(map) = &def.map else { return data.clone() };
    let mut out = Map::new();
    for (k, spec) in map {
        let v = match spec {
            Value::String(s) if s.starts_with('$') => at_path(data, s).cloned(),
            Value::String(s) if s.contains("{$") => Some(Value::String(fill_template(s, data))).filter(|v| v.as_str() != Some("")),
            other => Some(other.clone()),
        };
        if let Some(v) = v.filter(|v| !v.is_null()) {
            out.insert(k.clone(), v);
        }
    }
    Value::Object(out)
}

// ---------------------------------------------------------------- delivery

pub struct Delivery<'a> {
    pub from: &'a str,
    pub intent: &'a str,
    pub data: &'a Value,
    pub handler: &'a str,
    pub relay_session: Option<&'a str>,
}

/// Deliver an intent to the handler the person picked. Returns `{ok, handler, status, output?, error?, request?}`.
pub async fn deliver(state: &S, ctx: &Context, d: Delivery<'_>) -> MiniResult<Value> {
    let sender = apps::visible_app(state, ctx, d.from)?.ok_or_else(|| MiniError::not_found("The sending app is not installed here."))?;
    if !sender.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", sender.manifest.name)));
    }
    validate_data(d.intent, d.data)?;
    let (app, def) = handlers(state, ctx, Some(d.intent), None)?
        .into_iter()
        .find(|(a, def)| handler_id(&a.id, def) == d.handler)
        .ok_or_else(|| MiniError::not_found("That app no longer handles this. Pick another one."))?;
    if !accepts(&def, d.data) {
        return Err(MiniError::invalid(format!("{} does not open this kind of link.", app.manifest.name)));
    }
    let actor = Actor::App { app_id: sender.id.clone() };
    let summary = format!("{} sent {} to {} ({})", sender.manifest.name, d.intent, app.manifest.name, def.title);
    let base = json!({ "intent": d.intent, "from": sender.id, "handler": d.handler });

    if let Some(view_id) = &def.view {
        let params = json!({ "intent": d.intent, "data": d.data, "from": sender.id });
        let opened = caps::open_view_in(state, ctx, &app.id, &json!({ "viewId": view_id, "params": params }), &actor, d.relay_session)?;
        state.log(&actor, Some(&app.id), "intent.delivered", None, summary, "ok", base.clone(), None, Some(ctx));
        return Ok(json!({ "ok": true, "status": "opened", "handler": d.handler, "appId": app.id, "view": opened }));
    }

    let action = def.action.clone().unwrap_or_default();
    let input = map_input(&def, d.data);
    let req = InvokeRequest { action: action.clone(), input, context: Some(ctx.clone()), task: None, wait_ms: APPROVAL_WAIT_MS, stain: None, claim: None, idempotency_key: None };
    let res = dispatch::invoke_for_intent(state, actor.clone(), req).await;
    let (body, result) = match res {
        Ok(InvokeResponse::Ok { output, .. }) => (json!({ "ok": true, "status": "ok", "handler": d.handler, "appId": app.id, "output": output }), "ok"),
        Ok(InvokeResponse::Pending { request, .. }) => {
            (json!({ "ok": false, "status": "pending", "handler": d.handler, "appId": app.id, "request": request, "error": { "code": "timeout", "message": "Still waiting for your approval in Requests." } }), "pending")
        }
        Ok(InvokeResponse::Denied { error, .. }) => (json!({ "ok": false, "status": "denied", "handler": d.handler, "appId": app.id, "error": error }), "denied"),
        Err(e) => (json!({ "ok": false, "status": "error", "handler": d.handler, "appId": app.id, "error": e }), "error"),
    };
    let mut detail = base;
    detail["action"] = json!(action);
    state.log(&actor, Some(&app.id), "intent.delivered", Some(&action), summary, result, detail, None, Some(ctx));
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn def(v: Value) -> IntentDef {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn map_paths_templates_and_literals() {
        let d = def(json!({"intent": "share.url", "title": "Save", "action": "notes.create.v1",
            "map": {"text": "{$.title}\n{$.url}\n\n{$.excerpt}", "pinned": false, "url": "$.url", "missing": "$.nope", "first": "$.tags[0]"}}));
        let data = json!({"url": "https://a.example/x", "title": "A page", "tags": ["t1"]});
        let out = map_input(&d, &data);
        assert_eq!(out["text"], "A page\nhttps://a.example/x");
        assert_eq!(out["pinned"], false);
        assert_eq!(out["url"], "https://a.example/x");
        assert_eq!(out["first"], "t1");
        assert!(out.get("missing").is_none());
        let plain = def(json!({"intent": "create.task", "title": "Add", "action": "x.y.v1"}));
        assert_eq!(map_input(&plain, &data), data);
    }

    #[test]
    fn standard_data_is_checked() {
        assert!(validate_data("share.url", &json!({"url": "https://a.example"})).is_ok());
        assert!(validate_data("share.url", &json!({"title": "no url"})).is_err());
        assert!(validate_data("open.url", &json!({"url": "javascript:alert(1)"})).is_err());
        assert!(validate_data("open.url", &json!({"url": "not a url"})).is_err());
        assert!(validate_data("share.text", &json!({"text": ""})).is_err());
        assert!(validate_data("create.task", &json!({"title": "T", "due": "2026-11-09"})).is_ok());
        assert!(validate_data("create.task", &json!({"title": "T", "due": [1]})).is_err());
        assert!(validate_data("ask.agent", &json!({"prompt": "why?", "attachments": [{"kind": "text", "title": "log", "text": "x"}]})).is_ok());
        assert!(validate_data("share.file", &json!({"name": "a.txt", "mime": "text/plain", "base64": "aGk="})).is_ok());
        assert!(validate_data("open.file", &json!({"path": "/tmp/report.pdf", "page": 12})).is_ok());
        assert!(validate_data("share.file", &json!({"name": "a.txt"})).is_err());
        assert!(validate_data("acme.custom", &json!({"anything": 1})).is_ok());
        assert!(validate_data("acme.custom", &json!("text")).is_err());
    }

    #[test]
    fn schemes_filter_handlers() {
        let editor = def(json!({"intent": "open.url", "title": "Open in Editor", "view": "main", "schemes": ["file"]}));
        assert!(accepts(&editor, &json!({"url": "file:///tmp/a.rs"})));
        assert!(!accepts(&editor, &json!({"url": "https://a.example"})));
        let any = def(json!({"intent": "open.url", "title": "Open", "view": "main"}));
        assert!(accepts(&any, &json!({"url": "https://a.example"})));
        assert_eq!(handler_id("dev.mini.editor", &editor), "dev.mini.editor/view:main");
    }

    #[test]
    fn file_filters_match_mime_or_extension_case_insensitively() {
        let d = def(json!({"intent":"open.file","title":"Open","view":"main","types":["application/pdf","image/*"],"extensions":[".md"]}));
        assert!(accepts(&d, &json!({"path":"/tmp/report.PDF"})));
        assert!(accepts(&d, &json!({"path":"/tmp/image.bin","mime":"IMAGE/png"})));
        assert!(accepts(&d, &json!({"name":"notes.md"})));
        assert!(!accepts(&d, &json!({"path":"/tmp/data.csv","mime":"text/csv"})));
        let unrestricted = def(json!({"intent":"share.file","title":"Any","view":"main"}));
        assert!(accepts(&unrestricted, &json!({"path":"/tmp/data.csv"})));
    }
}
