//! Widgets (CONTRACT § 3.7): data, not frames. An app declares widgets, each backed by one of its own
//! actions with side effect `none` that returns `WidgetData`; the Dashboard draws them with Mini's own
//! components.
//!
//! `GET /api/v1/widgets?context=current` (S, A with `actions.invoke`) lists the widgets of every enabled
//! app visible in the context. Each one is checked again here (the manifest check at install covers new
//! packages; this covers older installs and dev links): the action must exist, be the app's own and have
//! side effect `none`, otherwise the widget is left out.
//!
//! `validate_data` checks a `WidgetData` value; apps' tests use the SDK's twin (`@mini/sdk` widgets.ts).

use crate::apps;
use crate::state::S;
use mini_contract::{Context, InstalledApp, MiniResult, SideEffect, WidgetDef, WIDGET_MIN_REFRESH_SEC};
use serde_json::{json, Value};

pub use mini_contract::widgets::{KINDS, TINTS};
pub const DEFAULT_REFRESH_SEC: u32 = 300;

/// Why `w` cannot be offered (None: it is sound).
pub fn problem(app: &InstalledApp, w: &WidgetDef) -> Option<String> {
    // A widget with a `source` and no action runs from its source (kv, net, another app's action): AK19.
    if w.action.is_empty() && w.ext.source.is_some() {
        return None;
    }
    match app.manifest.action(&w.action) {
        None => Some(format!("{} is not one of {}'s actions", w.action, app.id)),
        Some(a) if a.side_effect != SideEffect::None => Some(format!("{} has side effect {:?}, not none", w.action, a.side_effect)),
        Some(_) => None,
    }
}

fn widget_json(app: &InstalledApp, w: &WidgetDef) -> Value {
    let sizes: Vec<String> = if w.sizes.is_empty() { vec!["m".into()] } else { w.sizes.clone() };
    let default_size = w.default_size.clone().filter(|d| sizes.contains(d)).unwrap_or_else(|| sizes[0].clone());
    let raw = serde_json::to_value(w).unwrap_or(Value::Null);
    let mut v = json!({
        "key": format!("{}/{}", app.id, w.id),
        "appId": app.id,
        "appName": app.manifest.name,
        "icon": format!("/api/v1/apps/{}/icon", app.id),
        "id": w.id,
        "title": w.title,
        "description": w.description,
        "action": w.action,
        "sizes": sizes,
        "defaultSize": default_size,
        "refreshSec": w.refresh_sec.unwrap_or(DEFAULT_REFRESH_SEC).max(WIDGET_MIN_REFRESH_SEC),
        "input": w.input.clone().unwrap_or_else(|| json!({ "type": "object" })),
        // AK8, AK19: where it may go, what the gallery shows, what a click opens, where its data comes from.
        "placements": w.placements_or_default(),
        "sourceKind": match &w.ext.source { Some(s) if s.kv.is_some() => "kv", Some(s) if s.url.is_some() => "net", Some(_) => "action", None => "worker" },
        "hasDetail": w.ext.detail_action.is_some(),
    });
    // Whatever else the declaration carries (preview, detail, detailAction, needs, privacy, options) reaches the shell as written.
    for k in ["preview", "detail", "detailAction", "needs", "privacy", "options"] {
        if let Some(x) = raw.get(k).filter(|x| !x.is_null()) {
            v[k] = x.clone();
        }
    }
    v
}

/// `{widgets: [...]}` for the enabled apps visible in `ctx`, ordered by app name then manifest order.
pub fn for_context(state: &S, ctx: &Context) -> MiniResult<Value> {
    let mut list = apps::visible_apps(state, ctx)?;
    list.retain(|a| a.enabled && !(ctx.org.is_some() && a.manifest.audience.as_deref() == Some("person")));
    list.sort_by_key(|a| a.manifest.name.to_lowercase());
    let mut out = Vec::new();
    for app in &list {
        for w in &app.manifest.widgets {
            match problem(app, w) {
                None => out.push(widget_json(app, w)),
                Some(p) => tracing::warn!(app = %app.id, widget = %w.id, "widget left out: {p}"),
            }
        }
    }
    Ok(json!({ "widgets": out }))
}

// ---------------------------------------------------------------- WidgetData

/// Check a `WidgetData` value (CONTRACT § 3.7). The one checker lives in `mini_contract::widgets`, so the host, the manifest
/// check (`preview`) and the widget runtime (pulled and pushed data) agree.
pub use mini_contract::widgets::{validate_data, validate_payload};

