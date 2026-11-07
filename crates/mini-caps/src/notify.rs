//! `notify` — island, toast, badge and status. These only emit events; the shell renders them.
//!
//! `status` (CONTRACT § 5, "Top-bar status items"): one small item per app in the top band's right side,
//! `{icon, text?, tooltip?, progress?, tint?, menu?}` or `{clear: true}`. Emits `status {appId, item}`
//! (`item: null` clears). Clicks come back to the app as `command status.click` / `status.menu {id}`.
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};

pub struct NotifyCap;

const MAX_TEXT: usize = 500;

fn text_of(args: &Value) -> MiniResult<String> {
    let t = arg_str(args, "text")?;
    if t.chars().count() > MAX_TEXT {
        return Err(MiniError::invalid(format!(
            "`text` is longer than {MAX_TEXT} characters"
        )));
    }
    Ok(t.to_string())
}

pub const STATUS_TINTS: &[&str] = &["accent", "agent", "ok", "warn", "danger"];
const STATUS_MENU_MAX: usize = 12;

fn opt_text(args: &Value, k: &str, max: usize) -> MiniResult<Option<String>> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.chars().count() <= max && !s.chars().any(char::is_control) => {
            Ok(Some(s.trim().to_string()).filter(|s| !s.is_empty()))
        }
        Some(_) => Err(MiniError::invalid(format!("`{k}` must be text of at most {max} characters"))),
    }
}

/// A kit icon name (`download`, `mic` …) or a small `data:` image.
fn status_icon(s: &str) -> bool {
    let name = !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    let image = s.len() <= 8 * 1024
        && ["data:image/svg+xml", "data:image/png", "data:image/webp"].iter().any(|p| s.starts_with(p));
    name || image
}

/// Validate a `notify/status` call. `Ok(None)` clears the item.
pub fn status_item(args: &Value) -> MiniResult<Option<Value>> {
    if args.get("clear").and_then(Value::as_bool) == Some(true) {
        return Ok(None);
    }
    let icon = opt_text(args, "icon", 8 * 1024)?.ok_or_else(|| MiniError::invalid("`icon` is required (or `clear: true`)"))?;
    if !status_icon(&icon) {
        return Err(MiniError::invalid("`icon` must be an icon name like download, or a data: image of at most 8 KB"));
    }
    let mut item = json!({ "icon": icon, "at": now_ms() });
    if let Some(t) = opt_text(args, "text", 40)? {
        item["text"] = json!(t);
    }
    if let Some(t) = opt_text(args, "tooltip", 200)? {
        item["tooltip"] = json!(t);
    }
    match args.get("progress") {
        None | Some(Value::Null) => {}
        Some(v) => match v.as_f64().filter(|f| f.is_finite() && (0.0..=1.0).contains(f)) {
            Some(f) => item["progress"] = json!(f),
            None => return Err(MiniError::invalid("`progress` is a fraction between 0 and 1")),
        },
    }
    if let Some(t) = opt_text(args, "tint", 10)? {
        if !STATUS_TINTS.contains(&t.as_str()) {
            return Err(MiniError::invalid(format!("`tint` must be one of {}", STATUS_TINTS.join(", "))));
        }
        item["tint"] = json!(t);
    }
    match args.get("menu") {
        None | Some(Value::Null) => {}
        Some(Value::Array(a)) if a.len() <= STATUS_MENU_MAX => {
            let mut menu = Vec::new();
            for m in a {
                let id = opt_text(m, "id", 100)?.ok_or_else(|| MiniError::invalid("every menu item needs an id"))?;
                let label = opt_text(m, "label", 80)?.ok_or_else(|| MiniError::invalid("every menu item needs a label"))?;
                menu.push(json!({ "id": id, "label": label }));
            }
            item["menu"] = json!(menu);
        }
        Some(_) => return Err(MiniError::invalid(format!("`menu` must be a list of at most {STATUS_MENU_MAX} items"))),
    }
    Ok(Some(item))
}

impl Capability for NotifyCap {
    fn id(&self) -> &'static str {
        "notify"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["island", "toast", "badge", "status"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let app = app_id_of(&call);
            match call.op.as_str() {
                "island" => {
                    let state = arg_str(&call.args, "state")?;
                    if state.is_empty() || state.len() > 32 {
                        return Err(MiniError::invalid("`state` must be 1–32 characters"));
                    }
                    let text = text_of(&call.args)?;
                    let progress = match call.args.get("progress") {
                        None | Some(Value::Null) => Value::Null,
                        Some(v) => {
                            let f = v
                                .as_f64()
                                .filter(|f| f.is_finite() && (0.0..=1.0).contains(f));
                            match f {
                                Some(f) => json!(f),
                                None => {
                                    return Err(MiniError::invalid(
                                        "`progress` is a fraction between 0 and 1",
                                    ))
                                }
                            }
                        }
                    };
                    call.env.emit(
                        Event::new("island", json!({ "appId": app, "state": state, "text": text, "progress": progress }))
                            .for_app(&app),
                    );
                }
                "toast" => {
                    let text = text_of(&call.args)?;
                    let action = call.args.get("action").cloned().unwrap_or(Value::Null);
                    call.env.emit(
                        Event::new(
                            "toast",
                            json!({ "appId": app, "text": text, "action": action }),
                        )
                        .for_app(&app),
                    );
                }
                "badge" => {
                    let count = call
                        .args
                        .get("count")
                        .and_then(Value::as_u64)
                        .filter(|c| *c <= 1_000_000)
                        .ok_or_else(|| {
                            MiniError::invalid(
                                "`count` must be a whole number (0 clears the badge)",
                            )
                        })?;
                    // Persist so the shell can restore badges after a reload; failure is not fatal.
                    let _ = call.env.kv_set("core:badges", &app, &json!(count));
                    call.env.emit(
                        Event::new("badge", json!({ "appId": app, "count": count })).for_app(&app),
                    );
                }
                "status" => {
                    let item = status_item(&call.args)?;
                    call.env.emit(Event::new("status", json!({ "appId": app, "item": item })).for_app(&app));
                }
                other => return Err(unknown_op("notify", other)),
            }
            json(json!({ "ok": true }))
        })
    }
}
