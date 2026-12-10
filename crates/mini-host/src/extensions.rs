//! Bind declarative app slots to data from installed add-ons. Discovery and calls
//! share the same visibility, version, capability and failure checks. Nothing in a
//! contribution is executable in the host view, and clients cannot name actions.
use crate::api::{view_authority, JsonBody};
use crate::auth::{live_token, Caller};
use crate::error::{err, forbidden, ApiResult};
use crate::state::{HostState, S};
use crate::{apps, dispatch};
use axum::extract::{Query, State};
use axum::Json;
use mini_contract::extensions::{accepts, Contribution, ExtensionPoint, MAX_TIMEOUT_MS};
use mini_contract::{Actor, Context, ErrorCode, Event, InstalledApp, InvokeRequest, InvokeResponse, Manifest, MiniError, MiniResult, Scope};
use mini_store::TokenKind;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct List {
    point: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Call {
    point: String,
    id: String,
    call: String,
    input: Value,
}

/// A matching live host can reject a broken declaration before the package
/// replaces its predecessor. Other scopes and later host upgrades are matched
/// again at use time, without ever binding to an out-of-scope host.
pub(crate) fn check_install(s: &HostState, manifest: &Manifest, scope: &Scope) -> MiniResult<()> {
    if manifest.contributes.is_none() {
        return Ok(());
    }
    let ctx = s.current_context()?;
    if apps::scope_in_context(scope, &ctx) {
        for target in &manifest.extends {
            if let Some(host) = apps::visible_app(s, &ctx, &target.app)?.filter(|h| h.enabled) {
                if let Some(p) = host.manifest.extension_points.iter().find(|p| p.id == target.point) {
                    manifest.contributions_for(&host.id, p)?;
                }
            }
        }
    }
    Ok(())
}

fn caller(s: &S, c: &Caller) -> ApiResult<(Context, InstalledApp)> {
    let Actor::App { app_id } = &c.actor else { return Err(forbidden("Only an app may use its extension points.")) };
    if c.kind != TokenKind::App || c.surface.is_some() || c.read_only {
        return Err(forbidden("This token cannot use extension points."));
    }
    let (ctx, host) = match view_authority(c)? {
        Some(view) => (view.context.clone(), view.app(s, app_id)?),
        None => {
            let ctx = s.current_context()?;
            let host = apps::visible_app(s, &ctx, app_id)?.filter(|h| h.enabled).ok_or_else(|| forbidden("The host app is unavailable."))?;
            (ctx, host)
        }
    };
    dispatch::grant_constraints(s, &host, "actions.invoke")?;
    Ok((ctx, host))
}

fn point<'a>(host: &'a InstalledApp, id: &str) -> MiniResult<&'a ExtensionPoint> {
    host.manifest.extension_points.iter().find(|p| p.id == id).ok_or_else(|| MiniError::not_found("This app does not provide that extension point."))
}

fn granted(s: &S, plugin: &InstalledApp) -> bool {
    plugin.manifest.capabilities.iter().all(|cap| dispatch::grant_constraints(s, plugin, &cap.id).is_ok())
}

type Install = (String, Scope, String, i64);
pub(crate) type Failures = HashMap<Install, Vec<Instant>>;

fn key(plugin: &InstalledApp) -> Install {
    (plugin.id.clone(), plugin.scope.clone(), plugin.sha256.clone(), plugin.installed_at)
}

// Three consecutive worker failures within a minute pause this installation for
// one minute. A new package version starts with a clean history.
fn paused(s: &S, plugin: &InstalledApp) -> bool {
    let history = s.extension_failures.lock().unwrap_or_else(|p| p.into_inner());
    history.get(&key(plugin)).is_some_and(|v| v.len() >= 3 && v.last().is_some_and(|t| t.elapsed() < Duration::from_secs(60)))
}

fn record(s: &S, host: &InstalledApp, plugin: &InstalledApp, failed: bool) {
    let mut history = s.extension_failures.lock().unwrap_or_else(|p| p.into_inner());
    if !failed {
        history.remove(&key(plugin));
        return;
    }
    let window = Duration::from_secs(60);
    history.retain(|_, v| v.last().is_some_and(|t| t.elapsed() < window));
    let v = history.entry(key(plugin)).or_default();
    if v.len() >= 3 {
        return;
    }
    v.retain(|t| t.elapsed() < window);
    v.push(Instant::now());
    if v.len() == 3 {
        drop(history);
        s.log(
            &Actor::System,
            Some(&plugin.id),
            "extension.paused",
            None,
            "Paused add-on after three failures",
            "error",
            json!({"retryAfterMs":60000}),
            None,
            None,
        );
        s.emit(Event::new("extension.paused", json!({"pluginId":plugin.id,"retryAfterMs":60000})).for_app(&host.id));
        // Only identify the affected point owners, never broadcast the plugin or
        // its payload. A weak reference keeps the timer from holding Mini open.
        let owners: Vec<_> = plugin.manifest.extends.iter().map(|e| e.app.clone()).collect();
        let refresh = move |s: &HostState| {
            for owner in &owners {
                s.emit(Event::new("extensions.changed", Value::Null).for_app(owner));
            }
        };
        refresh(s);
        let weak = std::sync::Arc::downgrade(s);
        tokio::spawn(async move {
            tokio::time::sleep(window).await;
            if let Some(s) = weak.upgrade() {
                refresh(&s);
            }
        });
    }
}

fn active(s: &S, host: &InstalledApp, p: &ExtensionPoint, plugin: &InstalledApp) -> Vec<Contribution> {
    // Old installs may predate validation. A malformed or incompatible plugin
    // cannot prevent discovery of another plugin or break the host app.
    let Ok(rows) = plugin.manifest.contributions_for(&host.id, p) else { return vec![] };
    if rows.is_empty() || paused(s, plugin) || !granted(s, plugin) {
        return vec![];
    }
    rows
}

pub(crate) async fn list(State(s): State<S>, c: Caller, Query(q): Query<List>) -> ApiResult<Json<Value>> {
    let (ctx, host) = caller(&s, &c)?;
    let p = point(&host, &q.point)?;
    let apps = s.cached_apps()?;
    let mut results = Vec::new();
    for (i, enabled) in apps::visible_indices(&apps, &ctx) {
        let plugin = &apps[i];
        if !enabled || plugin.manifest.contributes.is_none() {
            continue;
        }
        for row in active(&s, &host, p, plugin) {
            let id = format!("{}/{}", plugin.id, row.id);
            results.push((
                &plugin.manifest.publisher.id,
                id.clone(),
                json!({
                    "id":id, "pluginId":plugin.id, "title":row.title, "point":p.id, "slot":p.ui.slot,
                    "calls":row.handlers.keys().collect::<Vec<_>>()
                }),
            ));
        }
    }
    results.sort_by(|a, b| a.0.cmp(b.0).then_with(|| a.1.cmp(&b.1)));
    Ok(Json(Value::Array(results.into_iter().map(|(_, _, v)| v).collect())))
}

pub(crate) async fn call(State(s): State<S>, c: Caller, JsonBody(body): JsonBody<Call>) -> ApiResult<Json<Value>> {
    // Include transient disable/re-enable and revoke/restore in the stale check.
    // A view is bound to its own context, not the shell's current selection.
    let revisions = || (s.store.app_revision(), s.store.grants_revision(), c.instance.is_none().then(|| s.store.active_revision()));
    let before = revisions();
    let stale = || err(ErrorCode::Conflict, "Extension availability changed. Refresh and try again.");
    let missing = || err(ErrorCode::NotFound, "The requested contribution is unavailable.");
    let (ctx, host) = caller(&s, &c)?;
    let p = point(&host, &body.point)?;
    let (plugin_id, id) = body.id.split_once('/').ok_or_else(missing)?;
    let plugin = apps::visible_app(&s, &ctx, plugin_id)?.filter(|a| a.enabled).ok_or_else(missing)?;
    let row = active(&s, &host, p, &plugin).into_iter().find(|row| row.id == id).ok_or_else(missing)?;
    let call = p.calls.iter().find(|c| c.id == body.call).ok_or_else(|| err(ErrorCode::InvalidInput, "Unknown extension call."))?;
    let action = row.handlers.get(&body.call).and_then(|a| plugin.manifest.action(a)).ok_or_else(missing)?;
    if !accepts(&action.input, &body.input) || call.input.as_ref().is_some_and(|schema| !accepts(schema, &body.input)) {
        return Err(err(ErrorCode::InvalidInput, "Input does not match this extension call."));
    }
    let req = InvokeRequest { action: action.id.clone(), input: body.input, context: Some(ctx), task: None, wait_ms: 0, stain: None, claim: None };
    if before != revisions() {
        return Err(stale());
    }
    let result = dispatch::invoke_extension(&s, &host, &plugin, req, call.timeout_ms.unwrap_or(MAX_TIMEOUT_MS)).await;
    live_token(&s, &c.token_hash)?;
    if before != revisions() || !granted(&s, &plugin) || dispatch::grant_constraints(&s, &host, "actions.invoke").is_err() {
        return Err(stale());
    }
    let output = match result {
        Ok(InvokeResponse::Ok { output, .. })
            if accepts(&action.output, &output) && call.output.as_ref().is_none_or(|schema| accepts(schema, &output)) =>
        {
            Ok(output)
        }
        Ok(InvokeResponse::Ok { .. }) => Err(MiniError::new(ErrorCode::WorkerError, "Add-on returned data outside the extension contract.")),
        Ok(InvokeResponse::Pending { request, expires_at, .. }) => {
            return Err(MiniError::forbidden("This extension call needs approval. Retry after approval.")
                .with_detail(json!({"request": request, "expiresAt": expires_at}))
                .into())
        }
        Ok(InvokeResponse::Denied { error, .. }) => return Err(error.into()),
        Err(e) if matches!(e.code, ErrorCode::WorkerError | ErrorCode::Timeout) => Err(e),
        Err(e) => return Err(e.into()),
    };
    record(&s, &host, &plugin, output.is_err());
    Ok(Json(json!({"output":output?})))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{auth, HostBuilder};
    use mini_contract::{now_ms, BoxFuture, Grant, HostEnv, RuleDecision, ScopeKind, WorkerExecutor};
    use std::sync::Arc;

    const HOST: &str = "dev.test.editor";
    const PLUGIN: &str = "dev.test.quote";
    const POINT: &str = "editor.selection";
    const ACTION: &str = "quote.format.v1";

    struct Worker;

    impl WorkerExecutor for Worker {
        fn run(
            &self,
            app: InstalledApp,
            action: String,
            input: Value,
            actor: Actor,
            _: Context,
            _: Option<String>,
            _: Arc<dyn HostEnv>,
        ) -> BoxFuture<'static, MiniResult<Value>> {
            Box::pin(async move {
                assert_eq!(app.id, PLUGIN);
                assert_eq!(action, ACTION);
                assert_eq!(actor, Actor::App { app_id: HOST.into() });
                match input["text"].as_str().unwrap() {
                    "sleep" => std::future::pending().await,
                    "invalid" => Ok(json!({"text":false})),
                    "slow" => {
                        tokio::time::sleep(Duration::from_millis(25)).await;
                        Ok(input)
                    }
                    _ => Ok(json!({"text":format!("> {}", input["text"].as_str().unwrap())})),
                }
            })
        }
    }

    fn install(s: &S, id: &str, extra: Value) -> InstalledApp {
        let mut data = json!({
            "schema":"mini.app/v1","id":id,"version":"1.0.0","name":id,
            "publisher":{"id":"dev.test","name":"Acme"}
        });
        data.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        let manifest: Manifest = serde_json::from_value(data).unwrap();
        manifest.validate().unwrap();
        let app = InstalledApp {
            id: id.into(),
            version: manifest.version.clone(),
            manifest,
            enabled: true,
            required: false,
            source: "file".into(),
            sha256: "0".repeat(64),
            installed_at: now_ms(),
            dir: s.profile.join("apps").join(id),
            scope: Scope { kind: ScopeKind::User, id: None },
        };
        s.store.app_upsert(&app).unwrap();
        app
    }

    fn setup() -> (tempfile::TempDir, crate::Host, InstalledApp, Caller) {
        let tmp = tempfile::tempdir().unwrap();
        let h = HostBuilder::new(tmp.path().join("profile")).memory_keystore().port(0).ui_dir(None).worker(Arc::new(Worker)).build().unwrap();
        let s = &h.state;
        s.current_context().unwrap();
        let schema = json!({"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false});
        let host = install(
            s,
            HOST,
            json!({
                "entry":{"ui":"index.html"},"views":[{"id":"editor","title":"Editor","slots":["pane"]}],
                "capabilities":[{"id":"actions.invoke","reason":"Run installed add-ons"}],
                "extensionPoints":[{"id":POINT,"version":"1.1.0","title":"Selection","ui":{"slot":"context-menu","mode":"data"},
                    "calls":[{"id":"format","input":schema,"output":schema,"timeoutMs":150}]}]
            }),
        );
        s.store
            .grant_insert(&Grant {
                id: "grant-test".into(),
                app_id: HOST.into(),
                capability: "actions.invoke".into(),
                constraints: json!({}),
                scope: host.scope,
                decision: RuleDecision::Allow,
                granted_by: "install".into(),
                created_at: now_ms(),
                expires_at: None,
            })
            .unwrap();
        let plugin = install(
            s,
            PLUGIN,
            json!({
                "entry":{"worker":"worker.js"},"extends":[{"app":HOST,"point":POINT,"range":"^1.0.0"}],
                "contributes":{(POINT):[{"id":"quote","title":"Quote","handlers":{"format":ACTION}}]},
                "actions":[{"id":ACTION,"title":"Quote selection","sideEffect":"none","handler":"worker"}]
            }),
        );
        let (token, _) = s.mint_token(TokenKind::App, Some(HOST), None, json!({}), None).unwrap();
        let c = auth::resolve(s, &token).unwrap();
        (tmp, h, plugin, c)
    }

    async fn discover(s: &S, c: &Caller) -> ApiResult<Value> {
        list(State(s.clone()), c.clone(), Query(List { point: POINT.into() })).await.map(|v| v.0)
    }

    async fn invoke(s: &S, c: &Caller, input: Value) -> ApiResult<Value> {
        let req = Call { point: POINT.into(), id: format!("{PLUGIN}/quote"), call: "format".into(), input };
        call(State(s.clone()), c.clone(), JsonBody(req)).await.map(|v| v.0)
    }

    #[tokio::test]
    async fn dispatches_as_app_with_data_only_and_rechecks_every_install_change() {
        let (_tmp, h, mut plugin, c) = setup();
        let s = &h.state;
        assert_eq!(
            discover(s, &c).await.unwrap(),
            json!([{"id":format!("{PLUGIN}/quote"),"pluginId":PLUGIN,"title":"Quote","point":POINT,"slot":"context-menu","calls":["format"]}])
        );
        assert_eq!(invoke(s, &c, json!({"text":"abc"})).await.unwrap(), json!({"output":{"text":"> abc"}}));
        assert_eq!(invoke(s, &c, json!({"text":2})).await.unwrap_err().0.code, ErrorCode::InvalidInput);
        s.store.app_set_enabled(PLUGIN, &plugin.scope, false).unwrap();
        assert_eq!(discover(s, &c).await.unwrap(), json!([]));
        assert_eq!(invoke(s, &c, json!({"text":"abc"})).await.unwrap_err().0.code, ErrorCode::NotFound);
        s.store.app_set_enabled(PLUGIN, &plugin.scope, true).unwrap();
        assert_eq!(discover(s, &c).await.unwrap().as_array().unwrap().len(), 1);
        plugin.manifest.extends[0].range = "^2.0.0".into();
        s.store.app_upsert(&plugin).unwrap();
        assert_eq!(discover(s, &c).await.unwrap(), json!([]));
        plugin.manifest.extends[0].range = "^1.0.0".into();
        plugin.manifest.contributes.as_mut().unwrap()[POINT][0]["handlers"] = json!({"foreign":ACTION});
        assert!(check_install(s, &plugin.manifest, &plugin.scope).is_err());
        s.store.app_upsert(&plugin).unwrap();
        assert_eq!(discover(s, &c).await.unwrap(), json!([]));
    }

    #[tokio::test]
    async fn no_shell_surface_wrong_scope_or_revoked_grants() {
        let (_tmp, h, mut plugin, c) = setup();
        let s = &h.state;
        let shell = auth::resolve(s, h.shell_token()).unwrap();
        assert_eq!(discover(s, &shell).await.unwrap_err().0.code, ErrorCode::Forbidden);
        let mut surface = c.clone();
        surface.surface = Some("widget".into());
        assert_eq!(discover(s, &surface).await.unwrap_err().0.code, ErrorCode::Forbidden);
        s.store.app_delete(PLUGIN, &plugin.scope).unwrap();
        plugin.scope = Scope { kind: ScopeKind::Workspace, id: Some("local:other".into()) };
        s.store.app_upsert(&plugin).unwrap();
        assert_eq!(discover(s, &c).await.unwrap(), json!([]));
        plugin.scope = Scope { kind: ScopeKind::User, id: None };
        plugin.manifest.capabilities = serde_json::from_value(json!([{"id":"actions.invoke","reason":"Run actions"}])).unwrap();
        s.store.app_upsert(&plugin).unwrap();
        assert_eq!(discover(s, &c).await.unwrap(), json!([]));
        s.store.grant_delete("grant-test").unwrap();
        assert_eq!(discover(s, &c).await.unwrap_err().0.code, ErrorCode::CapabilityNotGranted);
    }

    #[tokio::test]
    async fn refuses_a_result_if_the_add_on_changed_while_running() {
        let (_tmp, h, plugin, c) = setup();
        let s = &h.state;
        let (output, _) = tokio::join!(biased;
            invoke(s,&c,json!({"text":"slow"})),
            async {
                s.store.app_set_enabled(PLUGIN,&plugin.scope,false).unwrap();
                s.store.app_set_enabled(PLUGIN,&plugin.scope,true).unwrap();
            }
        );
        assert_eq!(output.unwrap_err().0.code, ErrorCode::Conflict);
    }

    #[tokio::test]
    async fn timeouts_and_bad_outputs_pause_only_the_failing_installation() {
        let (_tmp, h, mut plugin, c) = setup();
        let s = &h.state;
        assert_eq!(invoke(s, &c, json!({"text":"sleep"})).await.unwrap_err().0.code, ErrorCode::Timeout);
        for _ in 0..2 {
            assert_eq!(invoke(s, &c, json!({"text":"invalid"})).await.unwrap_err().0.code, ErrorCode::WorkerError);
        }
        assert_eq!(discover(s, &c).await.unwrap(), json!([]));
        plugin.sha256 = "1".repeat(64);
        s.store.app_upsert(&plugin).unwrap();
        assert_eq!(discover(s, &c).await.unwrap().as_array().unwrap().len(), 1);
    }
}
