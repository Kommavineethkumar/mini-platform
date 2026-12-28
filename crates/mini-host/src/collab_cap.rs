//! `collab.room`: lets an app's worker (or view) read and subscribe to its own live Portal collab rooms.
//!
//! Security & scoping:
//! * An app can ONLY reach its **own** rooms (`app_id` is always taken from the authenticated calling app, never from args).
//! * Access to the workspace/project room is enforced by the Portal using the signed-in user's portal token (viewers get read-only,
//!   non-members get 403).
//! * Personal workspaces (`context.account == None`) never touch the Portal and return `{ live: false, scope: "personal", entries: [] }`.
//! * Subscriptions are lease-based (90 s) and push `app.event` (`name: "collab.room"`) when `portal.collab.ops` arrives or when local
//!   ops succeed, without holding a QuickJS context alive between calls.

use crate::portal;
use crate::state::{HostState, S};
use mini_contract::{now_ms, CapCall, CapOutput, Context, ErrorCode, Event, InstalledApp, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

pub const CAPABILITY: &str = "collab.room";
/// The name of the `app.event` pushed when a subscribed Portal collab room receives new ops.
pub const EVENT: &str = "collab.room";
/// A subscription lasts this long after it was made or renewed.
const LEASE_MS: i64 = 90_000;
const SUBS_PER_APP: usize = 32;
const SUBS_MAX: usize = 256;
const ROOM_MAX_LEN: usize = 120;

#[derive(Default)]
pub struct CollabRoomSubs(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    subs: HashMap<String, Sub>,
}

#[derive(Debug, Clone)]
struct Sub {
    app_id: String,
    account: String,
    org: String,
    scope_kind: String,
    raw_scope_id: String,
    room: String,
    until: i64,
}

fn lock(s: &CollabRoomSubs) -> MutexGuard<'_, Inner> {
    s.0.lock().unwrap_or_else(|e| e.into_inner())
}

fn valid_room(room: &str) -> bool {
    !room.is_empty()
        && room.len() <= ROOM_MAX_LEN
        && room
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn room_arg(call: &CapCall) -> MiniResult<String> {
    let room = call
        .args
        .get("room")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    if !valid_room(room) {
        return Err(MiniError::invalid(
            "`room` must be a non-empty room name (letters, digits, '.', '_', '-').",
        ));
    }
    Ok(room.to_string())
}

/// Resolves the Portal target for `(ctx, requested_scope)` where `requested_scope` is `"workspace"`, `"project"`, or `None` (default).
fn scope_for(ctx: &Context, requested: Option<&str>) -> MiniResult<(&'static str, String)> {
    match requested {
        Some("workspace") => Ok(("workspace", ctx.workspace.clone())),
        Some("project") => {
            let pid = ctx
                .project
                .clone()
                .ok_or_else(|| MiniError::invalid("There is no active project in this context."))?;
            Ok(("project", pid))
        }
        Some(_) => Err(MiniError::invalid("`scope` must be \"workspace\" or \"project\".")),
        None => {
            if let Some(pid) = &ctx.project {
                Ok(("project", pid.clone()))
            } else {
                Ok(("workspace", ctx.workspace.clone()))
            }
        }
    }
}

/// Normalizes a Portal collab room GET response into a consistent JSON shape for workers.
fn normalize_room_response(
    room: &str,
    scope_kind: &str,
    raw_scope_id: &str,
    ctx: &Context,
    raw: Value,
) -> Value {
    let doc = raw.get("doc").filter(|v| v.is_object()).unwrap_or(&raw);
    let head = doc.get("head").and_then(Value::as_u64).unwrap_or(0);
    let entries = normalize_entries(doc.get("entries"));
    let arrangement = doc
        .get("arrangement")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    let role = raw.get("role").cloned().unwrap_or(Value::Null);
    let features = raw
        .get("features")
        .filter(|v| v.is_array())
        .cloned()
        .unwrap_or_else(|| json!([]));
    let mut scope = json!({ "kind": scope_kind });
    if scope_kind == "project" {
        scope["projectId"] = json!(raw_scope_id);
        let raw_ws = ctx
            .account
            .as_deref()
            .and_then(|a| ctx.workspace.strip_prefix(&format!("{a}/")))
            .unwrap_or(&ctx.workspace);
        scope["workspaceId"] = json!(raw_ws);
    } else {
        scope["workspaceId"] = json!(raw_scope_id);
    }
    let mut out = json!({
        "live": true,
        "room": room,
        "scope": scope,
        "head": head,
        "entries": entries,
        "arrangement": arrangement,
        "role": role,
        "features": features,
    });
    // How far this person goes with the shared records of an app made in Mini (CONTRACT § 5), as the Portal says it.
    if let Some(can) = raw["made"]["can"].as_str() {
        out["made"] = json!({ "can": can });
    }
    out
}

/// Converts either a map `{ id: { value, seq, by, at, tomb? } }` or an array `[{ id, value, ... }]` into a clean live entries array.
fn normalize_entries(raw: Option<&Value>) -> Value {
    let mut out = Vec::new();
    match raw {
        Some(Value::Object(map)) => {
            for (id, row) in map {
                let Some(obj) = row.as_object() else { continue };
                if obj.get("tomb").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let mut item = serde_json::Map::new();
                item.insert("id".into(), json!(id));
                item.insert("value".into(), obj.get("value").cloned().unwrap_or(Value::Null));
                if let Some(seq) = obj.get("seq") {
                    item.insert("seq".into(), seq.clone());
                }
                if let Some(by) = obj.get("by") {
                    item.insert("by".into(), by.clone());
                }
                if let Some(at) = obj.get("at") {
                    item.insert("at".into(), at.clone());
                }
                out.push(Value::Object(item));
            }
        }
        Some(Value::Array(list)) => {
            for row in list {
                let Some(obj) = row.as_object() else { continue };
                if obj.get("tomb").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                out.push(Value::Object(obj.clone()));
            }
        }
        _ => {}
    }
    Value::Array(out)
}

async fn read_room(
    state: &S,
    app: &InstalledApp,
    ctx: &Context,
    room: &str,
    requested_scope: Option<&str>,
    since: Option<u64>,
) -> MiniResult<Value> {
    let Some(account) = ctx.account.as_deref() else {
        return Ok(json!({
            "live": false,
            "scope": { "kind": "personal" },
            "room": room,
            "head": 0,
            "entries": [],
            "arrangement": {},
        }));
    };
    let (scope_kind, scope_id) = scope_for(ctx, requested_scope)?;
    let (acct, org, raw_scope) =
        portal::collab_target(state, Some(account), ctx.org.as_deref(), scope_kind, &scope_id)?;
    let enc = portal::enc;
    let mut path = format!(
        "orgs/{}/collab/{}/{}/{}/{}",
        enc(&org),
        enc(scope_kind),
        enc(&raw_scope),
        enc(&app.id),
        enc(room)
    );
    if let Some(s) = since {
        path.push_str(&format!("?since={s}"));
    }
    let resp = portal::call(state, &acct, "GET", &path, None).await?;
    let body = resp.into_result()?;
    Ok(normalize_room_response(room, scope_kind, &raw_scope, ctx, body))
}

async fn subscribe(state: &S, app: &InstalledApp, call: &CapCall) -> MiniResult<Value> {
    if let Some(id) = call.args.get("watchId").and_then(Value::as_str) {
        let mut inner = lock(&state.collab_subs);
        let sub = inner
            .subs
            .get_mut(id)
            .filter(|s| s.app_id == app.id)
            .ok_or_else(|| MiniError::not_found("That room subscription has ended. Start it again."))?;
        sub.until = now_ms() + LEASE_MS;
        return Ok(json!({ "watchId": id, "leaseMs": LEASE_MS }));
    }
    let room = room_arg(call)?;
    let requested_scope = call.args.get("scope").and_then(Value::as_str);
    let Some(account) = call.context.account.as_deref() else {
        return Err(MiniError::invalid(
            "Live team collab subscriptions are only available in a team workspace or project.",
        ));
    };
    let (scope_kind, scope_id) = scope_for(&call.context, requested_scope)?;
    let (acct, org, raw_scope) = portal::collab_target(
        state,
        Some(account),
        call.context.org.as_deref(),
        scope_kind,
        &scope_id,
    )?;
    let watch_id = mini_contract::new_id("cr");
    let now = now_ms();
    {
        let mut inner = lock(&state.collab_subs);
        inner.subs.retain(|_, s| s.until > now);
        if inner.subs.values().filter(|s| s.app_id == app.id).count() >= SUBS_PER_APP
            || inner.subs.len() >= SUBS_MAX
        {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("An app can subscribe to at most {SUBS_PER_APP} collab rooms at once."),
            ));
        }
        inner.subs.insert(
            watch_id.clone(),
            Sub {
                app_id: app.id.clone(),
                account: acct.id.clone(),
                org,
                scope_kind: scope_kind.to_string(),
                raw_scope_id: raw_scope,
                room: room.clone(),
                until: now + LEASE_MS,
            },
        );
    }
    let mut out = json!({ "watchId": watch_id, "leaseMs": LEASE_MS });
    match read_room(state, app, &call.context, &room, requested_scope, None).await {
        Ok(data) => out["data"] = data,
        Err(e) => {
            out["problem"] = json!({
                "code": format!("{:?}", e.code),
                "says": e.message,
            });
        }
    }
    Ok(out)
}

pub(crate) async fn call(state: &S, app: &InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    let out = match call.op.as_str() {
        "read" => {
            let room = room_arg(&call)?;
            let scope = call.args.get("scope").and_then(Value::as_str);
            let since = call.args.get("since").and_then(Value::as_u64);
            read_room(state, app, &call.context, &room, scope, since).await?
        }
        "subscribe" => subscribe(state, app, &call).await?,
        "unsubscribe" => {
            let id = call.args.get("watchId").and_then(Value::as_str).unwrap_or_default();
            let mut inner = lock(&state.collab_subs);
            let ended = inner
                .subs
                .get(id)
                .is_some_and(|s| s.app_id == app.id)
                && inner.subs.remove(id).is_some();
            json!({ "ended": ended })
        }
        op => return Err(MiniError::not_found(format!("{CAPABILITY} has no operation {op}."))),
    };
    Ok(CapOutput::Json(out))
}

/// Pushes an `app.event` (`collab.room`) to every live subscription matching `(app, account, org, scope, room)`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn on_collab_ops(
    state: &HostState,
    app: &str,
    account: &str,
    org: &str,
    scope_kind: &str,
    raw_scope_id: &str,
    room: &str,
    seq: u64,
) {
    let now = now_ms();
    let hits: Vec<String> = {
        let mut inner = lock(&state.collab_subs);
        if inner.subs.is_empty() {
            return;
        }
        inner.subs.retain(|_, s| s.until > now);
        inner
            .subs
            .iter()
            .filter(|(_, s)| {
                s.app_id == app
                    && s.account == account
                    && s.org == org
                    && s.scope_kind == scope_kind
                    && s.raw_scope_id == raw_scope_id
                    && s.room == room
            })
            .map(|(id, _)| id.clone())
            .collect()
    };
    for watch_id in hits {
        state.emit(
            Event::new(
                "app.event",
                json!({
                    "name": EVENT,
                    "data": { "watchId": watch_id, "room": room, "seq": seq, "changed": true }
                }),
            )
            .for_app(app),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn room_names_are_validated_strictly() {
        assert!(valid_room("notes"));
        assert!(valid_room("canvas-boards"));
        assert!(valid_room("abc123.t-tasks"));
        assert!(!valid_room(""));
        assert!(!valid_room("../evil"));
        assert!(!valid_room("a/b"));
        assert!(!valid_room("has space"));
        assert!(!valid_room(&"a".repeat(ROOM_MAX_LEN + 1)));
    }

    #[test]
    fn normalize_entries_drops_tombstones_and_handles_map_and_array() {
        let map = json!({
            "a": { "value": { "title": "Live" }, "seq": 3, "by": "u1", "at": 100 },
            "b": { "value": { "title": "Gone" }, "seq": 4, "tomb": true }
        });
        let rows = normalize_entries(Some(&map));
        let arr = rows.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["id"], "a");
        assert_eq!(arr[0]["value"]["title"], "Live");

        let list = json!([
            { "id": "r1", "value": { "name": "Row 1" }, "seq": 1 },
            { "id": "r2", "value": { "name": "Del" }, "tomb": true }
        ]);
        let rows2 = normalize_entries(Some(&list));
        assert_eq!(rows2.as_array().unwrap().len(), 1);
        assert_eq!(rows2[0]["id"], "r1");
    }
}
