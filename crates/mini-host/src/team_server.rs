//! The member's side of an app whose own server runs on the team's Portal (mini-portal `app_servers`,
//! docs/design/advanced-apps-server.md).
//!
//! The app does not notice: its screen and its worker call `host.service` as always. In a workspace of a Portal that runs this
//! app for the team, `start` starts nothing here and answers a proxy path that ends in [`MARK`]; requests on it, and the worker's
//! `request`, go to the Portal with the person's own sign-in, which the app never sees.
//!
//! * The version here and the version there must be the same: a screen never talks to another version's server.
//! * Once a workspace is known to share an app, an unreachable Portal is an error, never an empty private copy of the data.

use crate::error::{err, ApiError};
use crate::portal;
use crate::state::S;
use mini_contract::{Context, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::time::Duration;

pub const MARK: &str = "~team";
const NS: &str = "core:teamservers";
const ASK: Duration = Duration::from_secs(5);

fn place(ctx: &Context) -> Option<(&str, String)> {
    Some((ctx.account.as_deref()?, portal::raw_workspace(ctx)?))
}

fn key(ctx: &Context, app: &str) -> String {
    format!("{}:{app}", ctx.workspace)
}

/// Whether this workspace used the team's server when it was last asked.
pub fn known(state: &S, ctx: &Context, app: &str) -> bool {
    state.store.kv_get(NS, &key(ctx, app)).ok().flatten() == Some(Value::Bool(true))
}

/// The answer to `start` when the Portal runs this app for the workspace; `None`: it runs here, as always.
pub async fn start(state: &S, app: &str, version: &str, id: &str, slot: &str, ctx: &Context) -> MiniResult<Option<Value>> {
    let Some((account, ws)) = place(ctx) else { return Ok(None) };
    let acct = portal::account(state, account)?;
    let path = format!("workspaces/{}/app-servers", portal::enc(&ws));
    let was = known(state, ctx, app);
    let theirs = match tokio::time::timeout(ASK, portal::call(state, &acct, "GET", &path, None)).await {
        Ok(Ok(r)) if r.ok() => r.json()["servers"].as_array().into_iter().flatten().find(|s| s["appId"] == app).and_then(|s| s["version"].as_str().map(String::from)),
        // A Portal that does not run apps' servers, or an older one.
        Ok(Ok(r)) if r.status == 404 && (!was || r.json()["error"]["detail"]["code"] == "app_servers_off") => None,
        // The workspace is not theirs any more. Started here, the app would be empty and its team would never see what is written in it.
        Ok(Ok(r)) if r.status == 404 => {
            return Err(MiniError::new(ErrorCode::Forbidden, "This app's data is on your team's Portal, and you are no longer in this workspace.").with_detail(json!({ "reason": "team_left" })));
        }
        _ if was => {
            return Err(MiniError::new(ErrorCode::UpstreamError, "This app's data is on your team's Portal, which cannot be reached right now.").with_detail(json!({ "reason": "team_offline" })));
        }
        _ => return Ok(None),
    };
    if was != theirs.is_some() {
        state.store.kv_set(NS, &key(ctx, app), &json!(theirs.is_some()))?;
    }
    let Some(theirs) = theirs else { return Ok(None) };
    if theirs != version {
        let say = format!("Your team uses version {theirs} of this app, and this computer has {version}. Update the app here, or ask an admin to update it for the team.");
        return Err(MiniError::new(ErrorCode::Conflict, say).with_detail(json!({ "reason": "team_version", "team": theirs, "here": version })));
    }
    Ok(Some(json!({ "service": {
        "id": id, "appId": app, "team": true, "running": true, "port": 0, "transport": "tcp", "pid": null, "exit": null, "stats": null, "logTail": "",
        "proxy": format!("/api/v1/service/{app}/{slot}{MARK}"),
    } })))
}

/// One request to the team's server: status, content type and body. A refusal by the Portal itself is an error.
pub async fn ask(state: &S, app: &str, ctx: &Context, method: &str, target: &str, body: Option<(Vec<u8>, String)>) -> Result<(u16, Option<String>, Vec<u8>), ApiError> {
    let (account, ws) = place(ctx).ok_or_else(|| err(ErrorCode::NotFound, "That service is not running."))?;
    // A server between here and the Portal may tidy the path before it passes it on, and with the person's sign-in on it, `ask/..`
    // would be another call of the Portal's.
    let plain = portal::percent_decode(target.split('?').next().unwrap_or_default());
    if plain.contains("..") || plain.contains('\\') {
        return Err(err(ErrorCode::InvalidInput, "Bad path."));
    }
    let acct = portal::account(state, account)?;
    let url = format!("{}/portal/v1/workspaces/{}/app-servers/{}/ask{target}", acct.portal_url, portal::enc(&ws), portal::enc(app));
    let r = portal::request(method, url, Some(portal::token(state, &acct)?), body).await?;
    if !r.from_app {
        let status = r.status;
        r.into_result()?;
        return Err(err(ErrorCode::UpstreamError, format!("The Portal gave an unexpected answer ({status}).")));
    }
    Ok((r.status, Some(r.content_type).filter(|c| !c.is_empty()), r.body))
}
