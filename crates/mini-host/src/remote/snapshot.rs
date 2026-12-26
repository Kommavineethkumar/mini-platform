//! Remote snapshot assembly: the document `build_snapshot*` returns, put together from the shell mirror,
//! Relay shells, visible apps, pending requests, sessions, agent runs, routines and recent activity.

#[cfg(test)]
use super::probe;
use super::{RelayShellEntry, ShellMirror, REMOTE_APP_ID};
use crate::error::ApiError;
use crate::state::{sha256_hex, HostState, S};
use crate::{apps, bgwork, proactive, schedule};
use mini_contract::{now_ms, Actor, Context, InstalledApp, RequestKind, RequestStatus};
use mini_store::ActivityQuery;
use serde_json::{json, Value};
use std::collections::HashMap;

fn workspace_name_of(state: &HostState, ctx: &Context) -> Option<String> {
    if let Ok(Some(ws)) = state.store.workspace_get(&ctx.workspace) {
        return Some(ws.name);
    }
    None
}

fn fallback_open_views(state: &HostState, workspace: &str) -> (Option<String>, Vec<Value>) {
    let Some(layout) = state.store.layout_get(workspace).ok().flatten() else {
        return (None, Vec::new());
    };
    let mut views = Vec::new();
    let mut active_app = None;
    if let Some(panes) = layout.get("panes").and_then(Value::as_array) {
        for (idx, p) in panes.iter().enumerate() {
            let Some(app_id) = p.get("appId").and_then(Value::as_str) else {
                continue;
            };
            if app_id == "core" {
                continue;
            }
            let view_id = p.get("viewId").and_then(Value::as_str).unwrap_or("main");
            let id = p
                .get("id")
                .and_then(Value::as_str)
                .map(String::from)
                .unwrap_or_else(|| format!("pane_{idx}"));
            let slot = p.get("slot").and_then(Value::as_str).unwrap_or("pane");
            if active_app.is_none() && app_id != REMOTE_APP_ID {
                active_app = Some(app_id.to_string());
            }
            views.push(json!({
                "id": id,
                "appId": app_id,
                "viewId": view_id,
                "slot": slot,
                "focused": idx == 0,
            }));
        }
    }
    for (key, slot_name) in [("dock", "dock"), ("sidebarPanel", "sidebar-panel")] {
        if let Some(d) = layout.get(key).filter(|v| v.is_object()) {
            if let Some(app_id) = d
                .get("appId")
                .and_then(Value::as_str)
                .filter(|a| *a != "core")
            {
                let view_id = d.get("viewId").and_then(Value::as_str).unwrap_or("main");
                let id = d.get("id").and_then(Value::as_str).unwrap_or(slot_name);
                views.push(json!({
                    "id": id,
                    "appId": app_id,
                    "viewId": view_id,
                    "slot": slot_name,
                    "focused": false,
                }));
            }
        }
    }
    (active_app, views)
}

fn read_app_icon_svg(app: &InstalledApp) -> Option<String> {
    if apps::is_first_party(app) {
        // The picture the sidebar has, as `/apps/{id}/icon` serves it.
        if let Some(svg) = crate::icon_pack::icon(&app.id) {
            return Some(svg.to_string());
        }
        if let Some(svg) = apps::local_icon(&app.id).filter(|s| s.len() <= 16_384) {
            return Some(svg);
        }
    }
    let icon_rel = app.manifest.icon.as_deref().unwrap_or("icon.svg");
    if !icon_rel.contains("..") && !icon_rel.starts_with('/') {
        if let Ok(svg) = std::fs::read_to_string(app.dir.join(icon_rel)) {
            if svg.len() <= 16_384 {
                return Some(svg);
            }
        }
    }
    apps::local_icon(&app.id).filter(|s| s.len() <= 16_384)
}

fn build_topbar_actions(state: &HostState, app: &InstalledApp) -> Vec<Value> {
    let Some(tb) = &app.manifest.topbar else {
        return Vec::new();
    };
    if tb.actions.is_empty() {
        return Vec::new();
    }
    let key = if app.id.len() <= 80 {
        format!("topbar.actions.{}", app.id)
    } else {
        format!("topbar.actions.{}", &sha256_hex(app.id.as_bytes())[..16])
    };
    let stored = state.store.setting_get(&key).ok().flatten();
    let show_map = stored
        .as_ref()
        .and_then(|v| v.get("show"))
        .and_then(Value::as_object);
    let order = stored
        .as_ref()
        .and_then(|v| v.get("order"))
        .and_then(Value::as_array);

    let mut by_id: HashMap<&str, &mini_contract::topbar::TopbarAction> =
        tb.actions.iter().map(|a| (a.id.as_str(), a)).collect();
    let mut ordered = Vec::with_capacity(tb.actions.len());
    if let Some(ord) = order {
        for item in ord {
            if let Some(id) = item.as_str() {
                if let Some(act) = by_id.remove(id) {
                    ordered.push(act);
                }
            }
        }
    }
    for act in &tb.actions {
        if by_id.contains_key(act.id.as_str()) {
            ordered.push(act);
        }
    }

    ordered
        .into_iter()
        .map(|a| {
            let shown = show_map
                .and_then(|m| m.get(&a.id))
                .and_then(Value::as_bool)
                .unwrap_or(a.default);
            json!({
                "id": a.id,
                "title": a.title,
                "icon": a.icon,
                "action": a.action,
                "input": a.input,
                "confirm": a.confirm,
                "shortcut": a.shortcut,
                "hidden": !shown,
            })
        })
        .collect()
}

fn build_proactive_alerts(app: &InstalledApp) -> Vec<Value> {
    let Some(raw) = app
        .manifest
        .topbar
        .as_ref()
        .and_then(|t| t.activities.as_ref())
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    raw.iter()
        .filter_map(|v| {
            let id = v.get("id")?.as_str()?;
            let title = v.get("title").and_then(Value::as_str).unwrap_or(id);
            let kind = v.get("kind").and_then(Value::as_str).unwrap_or("generic");
            let priority = v.get("priority").and_then(Value::as_str);
            Some(json!({
                "id": id,
                "title": title,
                "kind": kind,
                "priority": priority,
            }))
        })
        .collect()
}

fn build_app_descriptor(state: &HostState, app: &InstalledApp) -> Option<Value> {
    if !app.enabled {
        return None;
    }
    let derived_kind = serde_json::to_value(app.manifest.derive_kind())
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_else(|| "app".into());
    if matches!(derived_kind.as_str(), "pack" | "extension") {
        return None;
    }

    let views: Vec<Value> = app
        .manifest
        .views
        .iter()
        .map(|v| {
            json!({
                "id": v.id,
                "title": v.title,
                "slots": v.slots,
                "defaultSlot": v.default,
            })
        })
        .collect();

    let actions: Vec<Value> = app
        .manifest
        .actions
        .iter()
        .map(|a| {
            json!({
                "id": a.id,
                "title": a.title,
                "description": a.description,
                "sideEffect": a.side_effect,
                "handler": a.handler,
                "input": a.input,
                "previewed": a.preview.is_some(),
            })
        })
        .collect();

    let widgets: Vec<Value> = app
        .manifest
        .widgets
        .iter()
        .map(|w| {
            json!({
                "id": w.id,
                "title": w.title,
                "description": w.description,
                "action": w.action,
                "refreshSec": w.refresh_sec,
            })
        })
        .collect();

    // Left out of the remote deck: a secret, and a `json` setting, which the deck would draw as one line of text and save that
    // text over (its value may also be as large as the rest of the snapshot).
    let off_deck: std::collections::HashSet<&str> = app
        .manifest
        .settings
        .iter()
        .filter(|s| matches!(s.kind.as_str(), "secret" | "json"))
        .map(|s| s.key.as_str())
        .collect();

    let settings_schema: Vec<Value> = app
        .manifest
        .settings
        .iter()
        .filter(|s| !off_deck.contains(s.key.as_str()))
        .map(|s| {
            json!({
                "key": s.key,
                "type": s.kind,
                "title": s.title,
                "description": s.description,
                "options": if s.options.is_empty() { Value::Null } else { json!(s.options) },
                "default": s.default,
                "min": s.min,
                "max": s.max,
            })
        })
        .collect();

    let mut settings_values = apps::app_settings(state, app)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    settings_values.retain(|k, _| !off_deck.contains(k.as_str()));

    Some(json!({
        "id": app.id,
        "name": app.manifest.name,
        "version": app.version,
        "kind": derived_kind,
        "category": app.manifest.category,
        "iconUrl": format!("/api/v1/apps/{}/icon", app.id),
        "iconLayers": apps::icon_layer_count(&app.manifest),
        "iconSvg": read_app_icon_svg(app),
        "views": views,
        "topbarActions": build_topbar_actions(state, app),
        "proactiveAlerts": build_proactive_alerts(app),
        "actions": actions,
        "widgets": widgets,
        "settingsSchema": settings_schema,
        "settingsValues": settings_values,
    }))
}

fn build_agent_runs(state: &HostState, ctx: &Context) -> Vec<Value> {
    let ns = format!("app:dev.mini.agent:{}", ctx.workspace);
    let Some(runs_val) = state.store.kv_get(&ns, "runs").ok().flatten() else {
        return Vec::new();
    };
    let Some(arr) = runs_val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .take(20)
        .filter_map(|r| {
            let id = r.get("id")?.as_str()?;
            let title = r.get("title").and_then(Value::as_str).unwrap_or("Agent run");
            let status = r.get("status").and_then(Value::as_str).unwrap_or("running");
            Some(json!({
                "id": id,
                "conversationId": r.get("conversationId"),
                "title": title,
                "status": status,
                "paused": r.get("paused"),
                "steps": r.get("steps"),
                "startedAt": r.get("startedAt"),
                "updatedAt": r.get("updatedAt"),
                "preview": r.get("output").or_else(||r.get("summary")).and_then(Value::as_str).map(|text|text.chars().take(4096).collect::<String>()),
            }))
        })
        .collect()
}

/// One schedule as a row of the app's routines, from what `schedule/list` answers.
fn schedule_row(app_id: &str, s: &Value) -> Option<Value> {
    let id = s["id"].as_str()?;
    // On hold (the version here does not have it, or it is not allowed): off, with the reason after its times.
    let hold = s["onHold"]["text"].as_str();
    let times = s["describe"].as_str().unwrap_or_default();
    Some(json!({
        "id": id,
        "appId": app_id,
        "kind": "schedule",
        "label": s["label"].as_str().unwrap_or(id),
        "describe": hold.map_or_else(|| times.to_string(), |why| format!("{times} · {why}")),
        "enabled": hold.is_none() && s["enabled"].as_bool().unwrap_or(true),
        "status": if hold.is_some() || !s["pausedReason"].is_null() { "paused" } else { "enabled" },
        "lastAt": s.get("lastAt"),
        "lastStatus": s.get("lastStatus"),
        "nextAt": s.get("nextAt"),
    }))
}

fn build_routines(state: &HostState, ctx: &Context, visible: &[InstalledApp]) -> Vec<Value> {
    let mut out = Vec::new();
    for app in visible.iter().filter(|a| a.enabled) {
        if let Ok(sched_json) = schedule::handle(state, &app.id, ctx, "list", &json!({})) {
            if let Some(list) = sched_json.get("schedules").and_then(Value::as_array) {
                out.extend(list.iter().filter_map(|s| schedule_row(&app.id, s)));
            }
        }
    }
    let bg = bgwork::list_json(state);
    if let Some(items) = bg.get("items").and_then(Value::as_array) {
        for item in items {
            let Some(app_id) = item.get("appId").and_then(Value::as_str) else {
                continue;
            };
            if !visible.iter().any(|a| a.enabled && a.id == app_id) {
                continue;
            }
            let triggers = item.get("triggers").and_then(Value::as_array);
            if let Some(trigs) = triggers.filter(|t| !t.is_empty()) {
                for t in trigs {
                    let Some(tid) = t.get("id").and_then(Value::as_str) else {
                        continue;
                    };
                    out.push(json!({
                        "id": tid,
                        "appId": app_id,
                        "kind": "service",
                        "label": format!("{} · {}", item.get("name").and_then(Value::as_str).unwrap_or(app_id), tid),
                        "describe": t.get("on"),
                        "enabled": item.get("state").and_then(Value::as_str) != Some("off"),
                        "status": item.get("state"),
                        "lastAt": t.get("lastAt").or_else(|| item.get("lastAt")),
                        "lastStatus": t.get("lastStatus").or_else(|| item.get("lastStatus")),
                        "nextAt": t.get("nextAt").or_else(|| item.get("nextAt")),
                    }));
                }
            }
        }
    }
    out
}

pub(super) fn latest_relay_entry(state: &S) -> Option<(String, RelayShellEntry)> {
    let guard = state
        .remote
        .relay_shells
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    guard
        .iter()
        .max_by(|(id_a, a), (id_b, b)| {
            a.mirror
                .updated_at
                .unwrap_or(0)
                .cmp(&b.mirror.updated_at.unwrap_or(0))
                .then_with(|| id_a.cmp(id_b))
        })
        .map(|(k, v)| (k.clone(), v.clone()))
}

/// Who asks, for the phone: the request's actor, and an app's name beside its id. The phone knows only the apps it can open.
fn phone_actor(state: &S, actor: &Actor) -> Value {
    let mut out = json!(actor);
    if matches!(actor, Actor::App { .. }) {
        out["name"] = json!(crate::app_words::asker(state, actor));
    }
    out
}

/// The phone's stacked form of a host card (spec 5.11): the four cells, title, risk and limits, without the preview. With
/// Agent IDs (Labs) on, also the Agent ID line the full card shows, information only: never the full subject or the fence.
fn phone_card(card: &Value) -> Value {
    let cell = |c: &Value| json!({ "text": c["text"], "source": c["source"], "unknown": c["unknown"], "state": c["state"] });
    let mut out = json!({
        "title": card["title"], "risk": card["risk"], "kind": card["kind"],
        "what": cell(&card["what"]), "where": cell(&card["where"]), "cost": cell(&card["cost"]), "undo": cell(&card["undo"]),
        "blocked": card["blocked"], "flags": card["flags"], "note": card["note"],
    });
    if let (Some(a), Some(o)) = (card.get("agentId").filter(|a| a.is_object()), out.as_object_mut()) {
        let mut id = json!({ "text": a["text"], "server": a["server"], "agent": a["agent"] });
        if a["outside"] == Value::Bool(true) {
            id["outside"] = Value::Bool(true);
        }
        o.insert("agentId".into(), id);
    }
    out
}

pub fn build_snapshot(state: &S) -> Result<Value, ApiError> {
    build_snapshot_for(state, None)
}

pub fn build_snapshot_for(
    state: &S,
    caller_relay_session: Option<&str>,
) -> Result<Value, ApiError> {
    build_snapshot_in(state, caller_relay_session, &state.current_context()?)
}

pub(super) fn build_snapshot_in(
    state: &S,
    caller_relay_session: Option<&str>,
    ctx: &Context,
) -> Result<Value, ApiError> {
    #[cfg(test)]
    probe::build();
    let now = now_ms();
    let visible = apps::visible_apps(state, ctx)?;

    let mirror = state
        .remote
        .shell
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        // A shell that stopped sending is gone: its views and activities are not shown as if they were live.
        .filter(|m| m.is_fresh(now));
    let relay_entry: Option<(String, RelayShellEntry)> = match caller_relay_session {
        Some(sid) => {
            let mut entry = state
                .remote
                .relay_shells
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(sid)
                .cloned()
                .unwrap_or_default();
            if !entry.mirror.is_fresh(now) {
                entry.mirror = ShellMirror::default();
            }
            Some((sid.to_string(), entry))
        }
        None => latest_relay_entry(state).filter(|(_, r)| r.mirror.is_fresh(now)),
    };

    let (active_app_id, focused_item_id, open_views, activities, status_items, presenting) =
        if let Some(m) = mirror {
            (
                m.active_app_id,
                m.focused_item_id,
                m.open_views,
                m.activities,
                m.status_items,
                m.presenting,
            )
        } else {
            let (fallback_active, fallback_views) = fallback_open_views(state, &ctx.workspace);
            let (fb_act, fb_stat, fb_pres) = relay_entry
                .as_ref()
                .map(|(_, r)| {
                    (
                        r.mirror.activities.clone(),
                        r.mirror.status_items.clone(),
                        r.mirror.presenting,
                    )
                })
                .unwrap_or_else(|| (Vec::new(), Vec::new(), false));
            (
                fallback_active,
                None,
                fallback_views,
                fb_act,
                fb_stat,
                fb_pres,
            )
        };

    let relay_shell = relay_entry.map(|(sid, r)| {
        json!({
            "relaySession": sid,
            "activeAppId": r.mirror.active_app_id,
            "focusedItemId": r.mirror.focused_item_id,
            "openViews": r.mirror.open_views,
            "followHostApps": r.follow_host_apps,
        })
    });

    let dnd_enabled = proactive::dnd_active(state, now);
    let dnd_until = state
        .store
        .setting_get(proactive::SETTING_DND_UNTIL)
        .ok()
        .flatten()
        .and_then(|v| v.as_i64())
        .filter(|t| *t > now);
    let agent_mode = state
        .store
        .setting_get("agent.mode")
        .ok()
        .flatten()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_else(|| "ask".into());

    let app_rows: Vec<Value> = visible
        .iter()
        .filter_map(|a| build_app_descriptor(state, a))
        .collect();

    // Expired requests are left out here; the housekeeping sweeper marks them expired and emits their `request.decided`.
    let pending_reqs = state.store.request_list(Some(RequestStatus::Pending), 50)?;
    let requests: Vec<Value> = pending_reqs
        .into_iter()
        .filter(|r| r.expires_at > now)
        // A phone's own terminal ask can only be answered on the computer, so the phone never lists it with an Allow button.
        .filter(|r| !(r.app_id.as_deref() == Some(REMOTE_APP_ID) && r.capability.as_deref() == Some(super::pty::ATTACH_CAPABILITY)))
        .map(|r| {
            let mut obj = json!({
                "id": r.id,
                "kind": r.kind,
                "appId": r.app_id,
                "action": r.action,
                "summary": r.summary,
                "risk": r.risk,
                "actor": phone_actor(state, &r.actor),
                "createdAt": r.created_at,
                "expiresAt": r.expires_at,
            });
            if r.kind == RequestKind::Question {
                if let Some(o) = obj.as_object_mut() {
                    if let Some(p) = r.detail.get("prompt") {
                        o.insert("prompt".into(), p.clone());
                    }
                    if let Some(c) = r.detail.get("choices") {
                        o.insert("choices".into(), c.clone());
                    }
                    if let Some(a) = r.detail.get("allowText") {
                        o.insert("allowText".into(), a.clone());
                    }
                }
            } else {
                if let Some(card) = r.detail.get("card").filter(|c| c.is_object()) {
                    if let Some(o) = obj.as_object_mut() {
                        o.insert("card".into(), phone_card(card));
                    }
                }
                // Labs Stain: the phone says a send carries a value a page showed, by site, before the card is opened. Never
                // the value; display only (the phone's offers are the host's, as ever).
                if let (Some(hint), Some(o)) = (crate::card::request_stain_hint(state, &r.detail), obj.as_object_mut()) {
                    o.insert("stainHint".into(), Value::String(hint));
                }
            }
            obj
        })
        .collect();

    let sessions: Vec<Value> = apps::list_sessions(state, ctx)?
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|s| {
            json!({
                "id": s["id"],
                "appId": s["appId"],
                "title": s["title"],
                "kind": s["kind"],
                "status": s["status"],
                "startedAt": s["startedAt"],
                "preview": if s["kind"] == "terminal" {
                    s["id"].as_str().and_then(|id| state.pty.as_ref()?.attach(id)).map(|(_,_,bytes)| String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(4096)..]).into_owned())
                } else { s.get("preview").and_then(Value::as_str).map(|text| text.chars().take(4096).collect::<String>()) },
            })
        })
        .collect();

    let agent_runs = build_agent_runs(state, ctx);
    let routines = build_routines(state, ctx, &visible);

    let activity_rows: Vec<Value> = state
        .store
        .activity_query(&ActivityQuery {
            limit: 15,
            ..Default::default()
        })?
        .into_iter()
        .map(|a| {
            let actor_val = serde_json::to_value(&a.actor).unwrap_or_default();
            let actor_kind = actor_val
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("user");
            json!({
                "id": a.id,
                "at": a.at,
                "appId": a.app_id,
                "action": a.action,
                "kind": a.kind,
                "summary": a.summary,
                "result": a.result,
                "actorKind": actor_kind,
            })
        })
        .collect();

    Ok(json!({
        "version": 1,
        "contextBoundActions": true,
        "at": now,
        "viewer": {
            "scope": if caller_relay_session.is_some() { "relay" } else { "host" },
            "relaySession": caller_relay_session,
        },
        "host": {
            "version": env!("CARGO_PKG_VERSION"),
            "role": state.role,
            "port": state.port(),
        },
        "context": {
            "account": ctx.account,
            "org": ctx.org,
            "workspace": ctx.workspace,
            "workspaceName": workspace_name_of(state, ctx),
            "project": ctx.project,
        },
        "shell": {
            "activeAppId": active_app_id,
            "focusedItemId": focused_item_id,
            "openViews": open_views,
            "activities": activities,
            "statusItems": status_items,
            "dnd": { "enabled": dnd_enabled, "until": dnd_until },
            "presenting": presenting,
            "agentMode": agent_mode,
        },
        "relayShell": relay_shell,
        "apps": app_rows,
        "requests": requests,
        "sessions": sessions,
        "agentRuns": agent_runs,
        "routines": routines,
        "recentActivity": activity_rows,
    }))
}

#[cfg(test)]
mod phone_card_tests {
    use super::phone_card;
    use serde_json::json;

    fn card() -> serde_json::Value {
        let c = |t: &str| json!({ "text": t, "source": "host" });
        json!({ "title": "Open a ticket", "risk": "medium", "kind": "action", "what": c("Open a ticket"), "where": c("tickets"),
                "cost": c("Free"), "undo": c("Close it"), "preview": { "secret": "x" } })
    }

    #[test]
    fn the_phone_card_keeps_the_agent_id_line_but_not_the_subject_or_fence() {
        let mut full = card();
        full["agentId"] = json!({ "text": "Signs in to tickets with its own agent ID (agent/dev.mini.agent)", "server": "tickets",
            "agent": "agent/dev.mini.agent", "subject": "wimse://mini.example/agent/dev.mini.agent", "workspaces": ["Acme"] });
        let out = phone_card(&full);
        assert_eq!(out["agentId"]["text"], "Signs in to tickets with its own agent ID (agent/dev.mini.agent)");
        assert_eq!(out["agentId"]["agent"], "agent/dev.mini.agent");
        assert!(out["agentId"].get("subject").is_none() && out["agentId"].get("workspaces").is_none() && out["agentId"].get("outside").is_none());
        assert!(out.get("preview").is_none(), "the preview stays off the phone");
        assert_eq!(out["what"]["text"], "Open a ticket");
    }

    #[test]
    fn an_outside_agent_is_marked_and_a_card_without_one_has_no_line() {
        let mut full = card();
        full["agentId"] = json!({ "text": "Gets no agent ID for tickets in this workspace", "server": "tickets", "agent": "agent/x", "outside": true });
        assert_eq!(phone_card(&full)["agentId"]["outside"], true);
        assert!(phone_card(&card()).get("agentId").is_none());
        let mut odd = card();
        odd["agentId"] = json!("not an object");
        assert!(phone_card(&odd).get("agentId").is_none());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_schedule_on_hold_reads_as_off_and_says_why() {
        let on = json!({ "id": "remind", "label": "Morning reminder", "describe": "Daily at 08:00", "enabled": true, "nextAt": 5 });
        let row = schedule_row("dev.mini.habits", &on).unwrap();
        assert_eq!((&row["enabled"], &row["status"], &row["describe"], &row["nextAt"]), (&json!(true), &json!("enabled"), &json!("Daily at 08:00"), &json!(5)));
        let mut held = on;
        held["nextAt"] = Value::Null;
        held["onHold"] = json!({ "reason": "not_in_this_version", "text": "This version of Habits does not have it." });
        let row = schedule_row("dev.mini.habits", &held).unwrap();
        assert_eq!((&row["enabled"], &row["status"], &row["nextAt"]), (&json!(false), &json!("paused"), &Value::Null));
        assert_eq!(row["describe"], "Daily at 08:00 · This version of Habits does not have it.");
    }
}
