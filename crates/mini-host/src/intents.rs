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
        Some(s) if !s.trim().is_empty() && s.chars().count() <= max => Ok(()),
        Some(_) => Err(MiniError::invalid(format!("{intent}: {k} must be 1–{max} characters"))),
        None => Err(MiniError::invalid(format!("{intent} needs {k}"))),
    }
}

fn opt_str(data: &Value, k: &str, intent: &str, max: usize) -> MiniResult<()> {
    match data.get(k) {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(s)) if s.chars().count() <= max => Ok(()),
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

/// Largest `back` (serialised JSON): ids that open the thing again, never its content.
pub const MAX_BACK_BYTES: usize = 4096;
/// The intents whose `data` may say how to open the thing again in the sending app (`back`).
const WITH_BACK: &[&str] = &["share.text", "share.url", "create.note", "create.task", "create.event", "ask.agent", "focus.start"];

/// `back: {view, params}`: view params of the SENDING app. Which app that is comes from the host (`from`), never from `back`.
fn back_ok(data: &Value, intent: &str) -> MiniResult<()> {
    let back = match data.get("back") {
        None | Some(Value::Null) => return Ok(()),
        Some(b @ Value::Object(_)) => b,
        Some(_) => return Err(MiniError::invalid(format!("{intent}: back must be {{view, params}}"))),
    };
    if !back.get("view").and_then(Value::as_str).is_some_and(|v| !v.trim().is_empty() && v.len() <= 64) {
        return Err(MiniError::invalid(format!("{intent}: back.view must be 1–64 characters")));
    }
    if !back.get("params").is_some_and(Value::is_object) {
        return Err(MiniError::invalid(format!("{intent}: back.params must be an object")));
    }
    if serde_json::to_vec(back).map(|v| v.len()).unwrap_or(usize::MAX) > MAX_BACK_BYTES {
        return Err(MiniError::invalid(format!("{intent}: back is larger than 4 KB")));
    }
    Ok(())
}

/// A moment in an event: unix ms, or a local ISO string.
fn opt_time(data: &Value, k: &str, intent: &str) -> MiniResult<()> {
    match data.get(k) {
        None | Some(Value::Null) | Some(Value::Number(_)) => Ok(()),
        Some(Value::String(s)) if !s.trim().is_empty() && s.len() <= 64 => Ok(()),
        _ => Err(MiniError::invalid(format!("{intent}: {k} must be a date string or a time in milliseconds"))),
    }
}

/// Check `data` against the standard intent's shape (custom intents only need an object).
pub fn validate_data(intent: &str, data: &Value) -> MiniResult<()> {
    if !data.is_object() {
        return Err(MiniError::invalid("data must be an object"));
    }
    if serde_json::to_vec(data).map(|v| v.len()).unwrap_or(usize::MAX) > MAX_DATA_BYTES {
        return Err(MiniError::invalid("data is larger than 3 MB"));
    }
    if WITH_BACK.contains(&intent) {
        back_ok(data, intent)?;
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
        "create.event" => {
            need_str(data, "title", intent, 500)?;
            opt_str(data, "notes", intent, 20_000)?;
            opt_time(data, "start", intent)?;
            opt_time(data, "end", intent)?;
            if data.get("url").is_some_and(|u| !u.is_null()) {
                url_ok(data, intent)?;
                if !matches!(data["url"].as_str().and_then(scheme_of).as_deref(), Some("http" | "https")) {
                    return Err(MiniError::invalid("create.event: url must start with http:// or https://"));
                }
            }
            Ok(())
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
    Value::Object(map.iter().filter_map(|(k, spec)| Some((k.clone(), resolve(spec, data)?))).collect())
}

/// One `map` value against `data`: a `$.path`, a `{$.path}` template, or the literal itself. Missing, null and empty are `None`.
fn resolve(spec: &Value, data: &Value) -> Option<Value> {
    let v = match spec {
        Value::String(s) if s.starts_with('$') => at_path(data, s).cloned(),
        Value::String(s) if s.contains("{$") => Some(Value::String(fill_template(s, data))).filter(|v| v.as_str() != Some("")),
        other => Some(other.clone()),
    };
    v.filter(|v| !v.is_null())
}

/// What opens the thing the action made (`IntentDef.result` read from the action's `output`): `{appId, view, params}`. None when
/// the handler names no view, when any of its params is not in the output (the view would open on something else), or when they
/// are too big to be ids.
fn open_made(app: &InstalledApp, def: &IntentDef, output: &Value) -> Option<Value> {
    let r = def.result.as_ref()?;
    if app.manifest.entry.ui.is_none() || !app.manifest.views.iter().any(|v| v.id == r.view) {
        return None;
    }
    let params = r.params.iter().map(|(k, spec)| Some((k.clone(), resolve(spec, output)?))).collect::<Option<Map<String, Value>>>()?;
    (serde_json::to_vec(&params).ok()?.len() <= MAX_BACK_BYTES).then(|| json!({ "appId": app.id, "view": r.view, "params": params }))
}

/// What the log keeps of a way back or of what was made, so a page about what the person did can name the thing (it asks the thing's own
/// app, which may say no) and open it: the view and its ids. Never a title, a text, an address or a file's path: when any value is not
/// a plain id nothing is kept, since half a way back opens something else.
fn ids_only(way: &Value) -> Option<Value> {
    let plain = |s: &str| !s.is_empty() && s.len() <= 128 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b':'));
    let (view, params) = (way.get("view")?.as_str().filter(|v| plain(v))?, way.get("params")?.as_object()?);
    let ok = params.len() <= 8 && params.iter().all(|(k, v)| plain(k) && (v.is_number() || v.is_boolean() || v.as_str().is_some_and(plain)));
    ok.then(|| json!({ "view": view, "params": params }))
}

// ---------------------------------------------------------------- delivery

pub struct Delivery<'a> {
    pub from: &'a str,
    pub intent: &'a str,
    pub data: &'a Value,
    pub handler: &'a str,
    pub relay_session: Option<&'a str>,
}

/// Deliver an intent to the handler the person picked. Returns `{ok, handler, status, output?, open?, error?, request?}`. `open` says
/// what opens the thing just made; it is for the shell alone and must not be passed on to the sending app.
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
    let mut base = json!({ "intent": d.intent, "from": sender.id, "handler": d.handler });
    if let Some(back) = d.data.get("back").and_then(ids_only) {
        base["back"] = back;
    }

    if let Some(view_id) = &def.view {
        let params = json!({ "intent": d.intent, "data": d.data, "from": sender.id });
        let opened = caps::open_view_in(state, ctx, &app.id, &json!({ "viewId": view_id, "params": params }), &actor, d.relay_session)?;
        state.log(&actor, Some(&app.id), "intent.delivered", None, summary, "ok", base.clone(), None, Some(ctx));
        return Ok(json!({ "ok": true, "status": "opened", "handler": d.handler, "appId": app.id, "view": opened }));
    }

    let action = def.action.clone().unwrap_or_default();
    let input = map_input(&def, d.data);
    let req = InvokeRequest { action: action.clone(), input, context: Some(ctx.clone()), task: None, wait_ms: APPROVAL_WAIT_MS, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
    let res = dispatch::invoke_for_intent(state, actor.clone(), req).await;
    let mut made = None;
    let (body, result) = match res {
        Ok(InvokeResponse::Ok { output, .. }) => {
            let open = open_made(&app, &def, &output);
            let mut b = json!({ "ok": true, "status": "ok", "handler": d.handler, "appId": app.id, "output": output });
            if let Some(open) = open {
                made = ids_only(&open);
                b["open"] = open;
            }
            (b, "ok")
        }
        Ok(InvokeResponse::Pending { request, .. }) => {
            (json!({ "ok": false, "status": "pending", "handler": d.handler, "appId": app.id, "request": request, "error": { "code": "timeout", "message": "Still waiting for your approval in Requests." } }), "pending")
        }
        Ok(InvokeResponse::Denied { error, .. }) => (json!({ "ok": false, "status": "denied", "handler": d.handler, "appId": app.id, "error": error }), "denied"),
        Err(e) => (json!({ "ok": false, "status": "error", "handler": d.handler, "appId": app.id, "error": e }), "error"),
    };
    let mut detail = base;
    detail["action"] = json!(action);
    if let Some(made) = made {
        detail["made"] = made;
    }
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
        // A limit is in letters, as its message says: a title in Hindi or Japanese takes three bytes for each.
        assert!(validate_data("share.url", &json!({"url": "https://a.example", "title": "नमस्ते दुनिया ".repeat(30)})).is_ok());
        assert!(validate_data("create.task", &json!({"title": "会".repeat(500)})).is_ok());
        assert!(validate_data("create.task", &json!({"title": "会".repeat(501)})).is_err());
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
    fn events_are_checked() {
        let ok = |v: Value| validate_data("create.event", &v).is_ok();
        assert!(ok(json!({"title": "Dentist"})));
        assert!(ok(json!({"title": "Dentist", "notes": "Bring the card", "start": "2026-12-28T10:00", "end": 1798452000000i64, "url": "https://a.example/x", "back": {"view": "main", "params": {"noteId": "n1"}}})));
        assert!(ok(json!({"title": "Dentist", "start": null, "url": null, "back": null, "later": 1})));
        for bad in [
            json!({}), json!({"title": " "}), json!({"title": "x".repeat(501)}), json!({"title": "T", "notes": "x".repeat(20_001)}), json!({"title": "T", "start": [1]}),
            json!({"title": "T", "end": ""}), json!({"title": "T", "start": "x".repeat(65)}), json!({"title": "T", "url": "file:///tmp/a"}), json!({"title": "T", "url": "javascript:alert(1)"}),
            json!({"title": "T", "url": "a.example"}), json!({"title": "T", "url": format!("https://a.example/{}", "x".repeat(8192))}),
        ] {
            assert!(!ok(bad.clone()), "{bad}");
        }
    }

    #[test]
    fn back_is_checked_and_names_the_field() {
        let with = |back: Value| validate_data("share.text", &json!({"text": "hi", "back": back}));
        assert!(with(json!({"view": "main", "params": {"noteId": "n1"}})).is_ok());
        assert!(with(json!({"view": "main", "params": {}, "app": "dev.mini.other"})).is_ok(), "unknown keys pass; the sender is `from`");
        for (bad, says) in [
            (json!("main"), "back must be"),
            (json!({"params": {}}), "back.view"),
            (json!({"view": "", "params": {}}), "back.view"),
            (json!({"view": "x".repeat(65), "params": {}}), "back.view"),
            (json!({"view": "main"}), "back.params"),
            (json!({"view": "main", "params": [1]}), "back.params"),
            (json!({"view": "main", "params": {"t": "x".repeat(4096)}}), "4 KB"),
        ] {
            let e = with(bad.clone()).unwrap_err();
            assert_eq!(e.code, mini_contract::ErrorCode::InvalidInput);
            assert!(e.message.contains(says), "{bad}: {}", e.message);
        }
        for (intent, mut data) in [
            ("share.url", json!({"url": "https://a.example"})), ("create.note", json!({"text": "x"})), ("create.task", json!({"title": "x"})),
            ("create.event", json!({"title": "x"})), ("ask.agent", json!({"prompt": "x"})), ("focus.start", json!({})),
        ] {
            assert!(validate_data(intent, &data).is_ok());
            data["back"] = json!(1);
            assert!(validate_data(intent, &data).is_err(), "{intent}");
        }
        assert!(validate_data("acme.custom", &json!({"back": 1})).is_ok(), "an app's own intent keeps its own words");
    }

    #[test]
    fn the_log_keeps_ids_and_nothing_else() {
        assert_eq!(ids_only(&json!({"view": "main", "params": {"noteId": "n_1", "at": 4}, "app": "x"})), Some(json!({"view": "main", "params": {"noteId": "n_1", "at": 4}})));
        assert_eq!(ids_only(&json!({"view": "main", "params": {"eventId": "e:1", "day": "2026-12-28"}})), Some(json!({"view": "main", "params": {"eventId": "e:1", "day": "2026-12-28"}})));
        for no in [
            json!({"view": "main", "params": {"url": "https://bank.example/me"}}), json!({"view": "main", "params": {"path": "Taxes/2026.pdf"}}), json!({"view": "main", "params": {"title": "Lunch with Ama"}}),
            json!({"view": "main", "params": {"noteId": "n_1", "quote": "two words"}}), json!({"view": "main", "params": {"noteId": "n".repeat(200)}}), json!({"view": "main", "params": {"a": {"b": 1}}}),
            json!({"view": "", "params": {}}), json!({"params": {}}), json!(null),
        ] {
            assert_eq!(ids_only(&no), None, "{no}");
        }
    }

    #[test]
    fn what_the_action_made_can_be_opened() {
        let app = |ui: bool| -> InstalledApp {
            serde_json::from_value(json!({
                "id": "acme.tasks", "version": "1.0.0", "manifest": { "schema": "mini.app/v1", "id": "acme.tasks", "name": "Tasks", "version": "1.0.0", "publisher": {"id": "acme", "name": "Acme"}, "description": "",
                    "entry": if ui { json!({"ui": "ui/index.html"}) } else { json!({}) }, "views": [{"id": "main", "title": "Tasks", "slots": ["pane"]}] },
                "scope": {"kind": "user"}, "enabled": true, "source": "file", "sha256": "x", "installedAt": 0, "dir": "/tmp/acme.tasks"
            }))
            .unwrap()
        };
        let d = |result: Value| def(json!({"intent": "create.task", "title": "Add", "action": "acme.add.v1", "result": result}));
        let output = json!({"task": {"id": "t1", "title": "Call"}});
        let shows = d(json!({"view": "main", "params": {"task": "$.task.id", "tab": "board", "q": "is:{$.task.id}"}}));
        assert_eq!(open_made(&app(true), &shows, &output), Some(json!({"appId": "acme.tasks", "view": "main", "params": {"task": "t1", "tab": "board", "q": "is:t1"}})));
        assert_eq!(open_made(&app(true), &shows, &json!({"task": {}})), None, "nothing to open without the id");
        assert_eq!(open_made(&app(true), &shows, &json!({"task": {"id": "x".repeat(5000)}})), None, "ids only");
        assert_eq!(open_made(&app(false), &shows, &output), None, "no screen to open");
        assert_eq!(open_made(&app(true), &d(json!({"view": "gone"})), &output), None);
        assert_eq!(open_made(&app(true), &def(json!({"intent": "create.task", "title": "Add", "action": "acme.add.v1"})), &output), None);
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
