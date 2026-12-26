//! `storage.person`: an app's person-wide key-value store, and the list of scopes the person can pin data to.
//!
//! `storage.kv` is per app x workspace (`app:<id>:<workspace>`), so a note an app saves in one workspace is invisible in the
//! next. The Agent's memory (docs/research/agent-memory.md § 5.2, owner default Q3: person-wide memory) needs one place that
//! follows the person into every workspace. This capability is that place: `get`, `set`, `delete`, `list` and `getMany`, each
//! as in `storage.kv`, in the namespace `app:<id>:~person`. Everything else about storage stays as it is:
//!
//! * The namespace lives under `app:<id>:`, so uninstalling the app with its data, the per-app storage figures, data export
//!   and the sealing of kv values (data-protection DP3, which seals every value written through the store) all cover it
//!   without a change. A workspace id never starts with `~`, so it cannot be reached through `storage.kv` either.
//! * Only the app itself (its view, its worker, or its own agent runs) can use it. Another app, an external agent and the
//!   CLI cannot name someone else's namespace: the id always comes from the caller.
//! * Org privacy (D19): what an organisation workspace taught must not end up in a store that follows the person into other
//!   organisations. A write made from an org context is refused unless the caller marks it explicitly (`aboutMe: true`, the
//!   person saying "remember this about me"). Reads are allowed everywhere (the person's own preferences go with them), and
//!   deleting is always allowed (forgetting must never be blocked). No org admin can read this store: it is local kv and no
//!   portal endpoint reads it.
//!
//! * One loan ([`lend`]): while the person's own chat with Mini's Agent runs `people.lookup.v1`, People's worker may read
//!   People's store although the Agent is the caller. It covers `get`, `getMany` and `list` of that one run of that one
//!   action, asked for by the Agent's own window with nothing in between, and nothing else.
//! * One value the Agent always reads of its own ([`lend_rules`]): "Your rules", which hold in every job, also in one that
//!   another app, the command bar or an outside agent handed to it. The caller is then not the Agent, and without this the
//!   Agent could not know the rules and would refuse to act at all. It covers `get` of that one key, for the Agent's worker.
//!
//! The extra op `contexts` returns the workspaces and projects the person can scope data to (ids and names only, no roles
//! and no folder paths): an app token cannot read `GET /contexts`, and a project picker needs real project ids.

use crate::portal;
use crate::state::{HostState, S};
use mini_contract::{ActionDef, Actor, BoxFuture, CapCall, CapOutput, Capability, Context, InstalledApp, MiniError, MiniResult, SideEffect};
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock, Weak};

pub const CAPABILITY: &str = "storage.person";
const OPS: &[&str] = &["get", "getMany", "set", "delete", "list", "contexts"];
pub const MAX_VALUE_BYTES: usize = 1024 * 1024;
const MAX_KEY_BYTES: usize = 512;
/// Keys one `getMany` may name, as in `storage.kv`.
const MAX_BATCH_KEYS: usize = 500;

/// The kv namespace of an app's person-wide store.
pub fn namespace(app_id: &str) -> String {
    format!("app:{app_id}:~person")
}

#[derive(Default)]
pub struct PersonCap {
    state: OnceLock<Weak<HostState>>,
}

impl PersonCap {
    pub fn bind(&self, state: &S) {
        let _ = self.state.set(Arc::downgrade(state));
    }
}

/// The actions `(app, action)` that may read their own app's store for a run of Mini's Agent. Adding one is the owner's call:
/// what it answers goes to the person's model.
const LENT_ACTIONS: &[(&str, &str)] = &[("dev.mini.people", "people.lookup.v1")];
const LENT_OPS: &[&str] = &["get", "getMany", "list"];
const AGENT_APP: &str = "dev.mini.agent";
/// Where the Agent keeps the person's own rules (`RULES_KEY` in apps/agent/src/core/person-rules.ts).
const RULES_KEY: &str = "rules:person";

/// The store of one app, lent for reading to one execution of one action. It ends with the `Arc` that [`lend`] gave with it.
pub(crate) struct Lend {
    app_id: String,
    run: Actor,
    /// Only this value, by `get`; `None`: every read.
    only: Option<&'static str>,
    open: Weak<()>,
}

impl Lend {
    /// Is this capability call a read of the lent store, by the run it was lent to, while the action still runs?
    pub(crate) fn covers(&self, actor: &Actor, app_id: &str, capability: &str, op: &str, args: &Value) -> bool {
        let read = match self.only {
            Some(key) => op == "get" && args.get("key").and_then(|k| k.as_str()) == Some(key),
            None => LENT_OPS.contains(&op),
        };
        self.open.strong_count() > 0 && capability == CAPABILITY && read && app_id == self.app_id && actor == &self.run
    }
}

/// Lends `app`'s store to the call that is about to run `def`, when all of this holds; otherwise the store stays shut.
///
/// * The action is one of [`LENT_ACTIONS`], runs in the worker of Mini's own copy of its app (or of a folder linked in developer
///   mode, `dev`), and is declared to change nothing.
/// * `window` is Mini's own Agent: the app whose window made the call itself (`dispatch::invoke_from_view`). A call from a
///   worker (the Agent's too), another app, a recipe, a guest or the command line has none.
/// * The call is a run of that Agent, and no surface is behind it.
/// * The Agent says that the person is there: `unattended` is `false`. True, missing or anything else will not do.
pub(crate) fn lend(dev: bool, window: Option<&InstalledApp>, actor: &Actor, task: Option<&str>, app: &InstalledApp, def: &ActionDef, input: &Value) -> Option<(Lend, Arc<()>)> {
    use crate::apps::{is_first_party, DEV_SOURCE};
    let action = LENT_ACTIONS.contains(&(app.id.as_str(), def.id.as_str()))
        && (is_first_party(app) || (dev && app.source == DEV_SOURCE))
        && def.side_effect == SideEffect::None
        && matches!(def.handler, mini_contract::Handler::Worker);
    let own_window = window.is_some_and(|w| w.id == AGENT_APP && is_first_party(w)) && crate::surfaces::current_claim().is_none();
    let own_run = matches!(actor, Actor::Agent { app_id, run_id } if app_id == AGENT_APP && !run_id.is_empty() && task == Some(run_id.as_str()));
    let attended = input.get("unattended") == Some(&Value::Bool(false));
    if !(action && own_window && own_run && attended) {
        return None;
    }
    let open = Arc::new(());
    Some((Lend { app_id: app.id.clone(), run: actor.clone(), only: None, open: Arc::downgrade(&open) }, open))
}

/// Lets the Agent's worker read the person's own rules while it works for someone else: another app, Mini's own window, the
/// command line or an outside agent. They only ever make it more careful (docs/DECISIONS.md D174). Nothing else of its store
/// is opened, so what it remembers about the person stays out of such a job. A call from the Agent itself needs no loan, and
/// a background surface has only what it declared.
pub(crate) fn lend_rules(actor: &Actor, app: &InstalledApp, def: &ActionDef) -> Option<(Lend, Arc<()>)> {
    let itself = matches!(actor, Actor::App { app_id } | Actor::Agent { app_id, .. } if *app_id == app.id);
    if app.id != AGENT_APP || itself || !matches!(def.handler, mini_contract::Handler::Worker) || crate::surfaces::current_claim().is_some() {
        return None;
    }
    let open = Arc::new(());
    Some((Lend { app_id: app.id.clone(), run: actor.clone(), only: Some(RULES_KEY), open: Arc::downgrade(&open) }, open))
}

/// The app whose store this is: the caller itself (or its own agent runs). Anyone else is refused.
fn owner(actor: &Actor, app_id: Option<&str>) -> MiniResult<String> {
    let own = match actor {
        Actor::App { app_id } | Actor::Agent { app_id, .. } => app_id.clone(),
        _ => return Err(MiniError::forbidden("Only the app itself can use its person-wide storage.")),
    };
    match app_id {
        Some(named) if named != own => Err(MiniError::forbidden("Only the app itself can use its person-wide storage.")),
        _ => Ok(own),
    }
}

fn key_of(args: &Value) -> MiniResult<&str> {
    checked_key(args.get("key").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("`key` is required"))?)
}

fn checked_key(k: &str) -> MiniResult<&str> {
    if k.is_empty() || k.len() > MAX_KEY_BYTES {
        return Err(MiniError::invalid(format!("`key` must be 1-{MAX_KEY_BYTES} bytes")));
    }
    Ok(k)
}

/// The keys of a `getMany`: a list of at most 500, each one a key `get` would take.
fn keys_of(args: &Value) -> MiniResult<Vec<String>> {
    let named = args.get("keys").and_then(|v| v.as_array()).ok_or_else(|| MiniError::invalid("`keys` must be an array"))?;
    if named.len() > MAX_BATCH_KEYS {
        return Err(MiniError::invalid(format!("`keys` may contain at most {MAX_BATCH_KEYS} items")));
    }
    named.iter().map(|k| checked_key(k.as_str().ok_or_else(|| MiniError::invalid("each key must be a string"))?).map(String::from)).collect()
}

/// D19: a write from an organisation's context needs the person's explicit "about me".
pub fn check_write(ctx: &Context, args: &Value) -> MiniResult<()> {
    if ctx.org.is_none() || args.get("aboutMe").and_then(|v| v.as_bool()) == Some(true) {
        return Ok(());
    }
    Err(MiniError::forbidden("Memory learned in an organisation's workspace stays there. Mark it as about you to keep it in your person-wide memory.")
        .with_detail(json!({ "reason": "org_context", "org": ctx.org })))
}

fn contexts(state: &HostState) -> MiniResult<Value> {
    let active = state.current_context()?;
    let mut workspaces: Vec<Value> = state
        .store
        .workspace_list()?
        .iter()
        .map(|w| json!({ "id": w.id, "name": w.name, "kind": "local", "projects": [] }))
        .collect();
    for a in state.store.account_list()? {
        let tree = portal::account_tree(&a);
        for o in tree["orgs"].as_array().cloned().unwrap_or_default() {
            for w in o["workspaces"].as_array().cloned().unwrap_or_default() {
                let projects: Vec<Value> = w["projects"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .iter()
                    .map(|p| json!({ "id": p["id"], "name": p["name"] }))
                    .collect();
                workspaces.push(json!({
                    "id": w["id"], "name": w["name"], "kind": "org", "account": a.id,
                    "org": { "id": o["id"], "name": o["name"] }, "projects": projects,
                }));
            }
        }
    }
    Ok(json!({ "active": active, "workspaces": workspaces }))
}

impl Capability for PersonCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "set" => SideEffect::Local,
            "delete" => SideEffect::Destructive,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.get().and_then(Weak::upgrade);
        Box::pin(async move {
            let app = owner(&call.actor, call.app_id.as_deref())?;
            let ns = namespace(&app);
            let env = &call.env;
            let out = match call.op.as_str() {
                "get" => json!({ "value": env.kv_get(&ns, key_of(&call.args)?)?.unwrap_or(Value::Null) }),
                // Up to 500 values are read and unsealed: off the async threads.
                "getMany" => {
                    let (keys, env) = (keys_of(&call.args)?, call.env.clone());
                    let values = tokio::task::spawn_blocking(move || env.kv_get_many(&ns, &keys))
                        .await
                        .map_err(|_| MiniError::internal("the read stopped before it was done"))??;
                    json!({ "values": values })
                }
                "set" => {
                    let key = key_of(&call.args)?;
                    check_write(&call.context, &call.args)?;
                    let value = call.args.get("value").cloned().unwrap_or(Value::Null);
                    let size = serde_json::to_vec(&value).map(|v| v.len()).unwrap_or(usize::MAX);
                    if size > MAX_VALUE_BYTES {
                        return Err(MiniError::invalid("value is larger than 1 MB").with_detail(json!({ "size": size })));
                    }
                    env.kv_set(&ns, key, &value)?;
                    json!({ "ok": true })
                }
                "delete" => {
                    env.kv_delete(&ns, key_of(&call.args)?)?;
                    json!({ "ok": true })
                }
                "list" => {
                    let prefix = call.args.get("prefix").and_then(|v| v.as_str()).unwrap_or("");
                    let mut keys = env.kv_list(&ns, prefix)?;
                    keys.sort();
                    json!({ "keys": keys })
                }
                "contexts" => {
                    let state = state.ok_or_else(|| MiniError::internal("the host is not running"))?;
                    contexts(&state)?
                }
                other => return Err(MiniError::invalid(format!("storage.person has no operation `{other}`"))),
            };
            Ok(CapOutput::Json(out))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(org: Option<&str>) -> Context {
        Context { account: org.map(|_| "acct_1".into()), org: org.map(String::from), workspace: "w".into(), project: None }
    }

    #[test]
    fn namespace_is_under_the_app_prefix() {
        assert_eq!(namespace("dev.mini.agent"), "app:dev.mini.agent:~person");
        // uninstall with data, storage usage and export all match on this prefix
        assert!(namespace("dev.mini.agent").starts_with("app:dev.mini.agent:"));
    }

    #[test]
    fn only_the_app_itself_reaches_its_store() {
        let me = Actor::App { app_id: "a".into() };
        assert_eq!(owner(&me, Some("a")).unwrap(), "a");
        assert_eq!(owner(&Actor::Agent { app_id: "a".into(), run_id: "r".into() }, None).unwrap(), "a");
        assert!(owner(&me, Some("b")).is_err());
        assert!(owner(&Actor::User, Some("a")).is_err());
        assert!(owner(&Actor::System, Some("a")).is_err());
        assert!(owner(&Actor::External { agent_id: "x".into(), name: "x".into() }, Some("a")).is_err());
    }

    #[test]
    fn org_contexts_may_not_write_unless_the_person_says_it_is_about_them() {
        assert!(check_write(&ctx(None), &json!({ "key": "k" })).is_ok());
        let e = check_write(&ctx(Some("acme")), &json!({ "key": "k" })).unwrap_err();
        assert_eq!(e.detail.as_ref().unwrap()["reason"], "org_context");
        assert!(check_write(&ctx(Some("acme")), &json!({ "key": "k", "aboutMe": false })).is_err());
        assert!(check_write(&ctx(Some("acme")), &json!({ "key": "k", "aboutMe": "yes" })).is_err());
        assert!(check_write(&ctx(Some("acme")), &json!({ "key": "k", "aboutMe": true })).is_ok());
    }

    #[test]
    fn keys_are_bounded() {
        assert!(key_of(&json!({})).is_err());
        assert!(key_of(&json!({ "key": "" })).is_err());
        assert!(key_of(&json!({ "key": "x".repeat(513) })).is_err());
        assert_eq!(key_of(&json!({ "key": "mem/a" })).unwrap(), "mem/a");
    }

    #[test]
    fn a_batch_of_keys_is_bounded_like_storage_kv() {
        assert_eq!(keys_of(&json!({ "keys": ["p/a", "p/b"] })).unwrap(), ["p/a", "p/b"]);
        assert!(keys_of(&json!({ "keys": [] })).unwrap().is_empty());
        assert!(keys_of(&json!({ "keys": vec!["k"; MAX_BATCH_KEYS] })).is_ok());
        for bad in [json!({}), json!({ "keys": "p/a" }), json!({ "keys": [1] }), json!({ "keys": [""] }), json!({ "keys": ["x".repeat(513)] }), json!({ "keys": vec!["k"; MAX_BATCH_KEYS + 1] })] {
            assert!(matches!(keys_of(&bad), Err(e) if e.code == mini_contract::ErrorCode::InvalidInput), "{bad}");
        }
    }

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    /// The provider as the capability router calls it: `app_id` is the app whose code is running.
    async fn cap(h: &crate::Host, actor: Actor, app: &str, ctx: Context, op: &str, args: Value) -> MiniResult<Value> {
        let provider = h.state.caps.get(CAPABILITY).unwrap().clone();
        assert!(provider.ops().contains(&op), "{op}");
        let call = CapCall { actor, app_id: Some(app.into()), context: ctx, op: op.into(), args, constraints: json!({}), env: crate::env::host_env(&h.state) };
        match provider.call(call).await? {
            CapOutput::Json(v) => Ok(v),
            CapOutput::Stream(_) => panic!("a stream"),
        }
    }

    #[tokio::test]
    async fn many_keys_are_read_at_once_in_every_context() {
        let (_dir, h) = host();
        let me = || Actor::App { app_id: "dev.test.mem".into() };
        for (key, value) in [("p/a", json!({ "name": "Asha" })), ("p/b", json!(2))] {
            cap(&h, me(), "dev.test.mem", ctx(None), "set", json!({ "key": key, "value": value })).await.unwrap();
        }
        let ask = json!({ "keys": ["p/a", "p/gone", "p/b"] });
        for at in [ctx(None), ctx(Some("acme"))] {
            let got = cap(&h, me(), "dev.test.mem", at, "getMany", ask.clone()).await.unwrap();
            assert_eq!(got, json!({ "values": { "p/a": { "name": "Asha" }, "p/b": 2 } }), "a key that is not there is left out");
        }
        // The app's own agent run reads it as `get` does, and another app's store is another store.
        let own_run = Actor::Agent { app_id: "dev.test.mem".into(), run_id: "r".into() };
        assert_eq!(cap(&h, own_run, "dev.test.mem", ctx(None), "getMany", json!({ "keys": ["p/b"] })).await.unwrap()["values"]["p/b"], 2);
        let other = Actor::App { app_id: "dev.test.other".into() };
        assert_eq!(cap(&h, other, "dev.test.other", ctx(None), "getMany", ask).await.unwrap(), json!({ "values": {} }));
    }

    #[tokio::test]
    async fn many_keys_are_refused_to_anyone_but_the_app() {
        let (_dir, h) = host();
        cap(&h, Actor::App { app_id: "dev.test.mem".into() }, "dev.test.mem", ctx(None), "set", json!({ "key": "k", "value": "mine" })).await.unwrap();
        for who in [
            Actor::App { app_id: "dev.test.other".into() },
            Actor::Agent { app_id: "dev.test.other".into(), run_id: "r".into() },
            Actor::External { agent_id: "x".into(), name: "x".into() },
            Actor::User,
            Actor::System,
        ] {
            let e = cap(&h, who.clone(), "dev.test.mem", ctx(None), "getMany", json!({ "keys": ["k"] })).await.unwrap_err();
            assert_eq!(e.code, mini_contract::ErrorCode::Forbidden, "{who:?}");
        }
    }

    // ---- the loan to the Agent's lookup. The whole way, through People's real worker: tests/integration/person_scope.rs

    const PEOPLE: &str = "dev.mini.people";
    const LOOKUP: &str = "people.lookup.v1";

    fn app(id: &str, source: &str) -> InstalledApp {
        serde_json::from_value(json!({
            "id": id, "version": "1.0.0", "manifest": crate::dispatch::blank_manifest(), "scope": { "kind": "user" }, "enabled": true,
            "source": source, "sha256": "", "installedAt": 0, "dir": "/nowhere",
        }))
        .unwrap()
    }
    fn def(id: &str, side_effect: &str, handler: &str) -> ActionDef {
        serde_json::from_value(json!({ "id": id, "title": "Look someone up", "input": {}, "output": {}, "sideEffect": side_effect, "handler": handler })).unwrap()
    }
    fn agent(app_id: &str, run_id: &str) -> Actor {
        Actor::Agent { app_id: app_id.into(), run_id: run_id.into() }
    }

    /// The one call that is lent to, to change in one place at a time.
    struct Ask {
        dev: bool,
        window: Option<InstalledApp>,
        actor: Actor,
        task: Option<&'static str>,
        app: InstalledApp,
        def: ActionDef,
        input: Value,
    }
    fn ask() -> Ask {
        Ask {
            dev: false,
            window: Some(app(AGENT_APP, "local")),
            actor: agent(AGENT_APP, "run_1"),
            task: Some("run_1"),
            app: app(PEOPLE, "local"),
            def: def(LOOKUP, "none", "worker"),
            input: json!({ "name": "Asha", "unattended": false }),
        }
    }
    fn lent(change: impl FnOnce(&mut Ask)) -> Option<(Lend, Arc<()>)> {
        let mut a = ask();
        change(&mut a);
        lend(a.dev, a.window.as_ref(), &a.actor, a.task, &a.app, &a.def, &a.input)
    }

    #[test]
    fn the_store_is_lent_to_one_lookup_asked_for_in_the_agents_own_window() {
        assert!(lent(|_| ()).is_some());
        // A linked People counts in developer mode only.
        assert!(lent(|a| (a.app, a.dev) = (app(PEOPLE, "dev"), true)).is_some());

        type Change = fn(&mut Ask);
        let refused: &[(&str, Change)] = &[
            ("nobody is there", |a| a.input = json!({ "name": "Asha", "unattended": true })),
            ("nobody said who is there", |a| a.input = json!({ "name": "Asha" })),
            ("that is not a no", |a| a.input = json!({ "name": "Asha", "unattended": "false" })),
            ("nor is that", |a| a.input = json!({ "name": "Asha", "unattended": null })),
            ("a worker, another app, a recipe, a guest or the command line made the call", |a| a.window = None),
            ("another app's window", |a| a.window = Some(app("dev.test.helper", "local"))),
            ("an app that says it is the Agent", |a| a.window = Some(app(AGENT_APP, "file"))),
            ("a linked Agent", |a| (a.window, a.dev) = (Some(app(AGENT_APP, "dev")), true)),
            ("another agent app", |a| a.actor = agent("dev.test.helper", "run_1")),
            ("a guest", |a| a.actor = Actor::External { agent_id: "x".into(), name: "x".into() }),
            ("the Agent's window outside a run", |a| a.actor = Actor::App { app_id: AGENT_APP.into() }),
            ("the person", |a| a.actor = Actor::User),
            ("Mini", |a| a.actor = Actor::System),
            ("another run's call", |a| a.task = Some("run_2")),
            ("no run", |a| a.task = None),
            ("a run without a name", |a| (a.actor, a.task) = (agent(AGENT_APP, ""), Some(""))),
            ("another action of People", |a| a.def = def("people.list.v1", "none", "worker")),
            ("a lookup of another app", |a| a.app = app("dev.test.people", "local")),
            ("a People that is not Mini's", |a| a.app = app(PEOPLE, "file")),
            ("a linked People outside developer mode", |a| a.app = app(PEOPLE, "dev")),
            ("a lookup that changes something", |a| a.def = def(LOOKUP, "local", "worker")),
            ("a lookup in a view", |a| a.def = def(LOOKUP, "none", "ui")),
        ];
        for (why, change) in refused {
            assert!(lent(change).is_none(), "{why}");
        }
    }

    #[tokio::test]
    async fn nothing_is_lent_behind_a_surface() {
        let surface = serde_json::from_value(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1", "needs": [CAPABILITY] })).unwrap();
        let claim = crate::surfaces::Claim { app_id: AGENT_APP.into(), app_name: "Agent".into(), surface };
        assert!(crate::surfaces::with_claim(claim, async { lent(|_| ()) }).await.is_none());
    }

    #[test]
    fn what_is_lent_is_reading_that_store_until_the_action_is_over() {
        let (it, open) = lent(|_| ()).unwrap();
        let run = agent(AGENT_APP, "run_1");
        for op in ["get", "getMany", "list"] {
            assert!(it.covers(&run, PEOPLE, CAPABILITY, op, &json!({ "key": "p/a" })), "{op}");
        }
        for op in ["set", "delete", "contexts", "anything"] {
            assert!(!it.covers(&run, PEOPLE, CAPABILITY, op, &json!({ "key": "p/a" })), "{op}");
        }
        assert!(!it.covers(&run, "dev.mini.keep", CAPABILITY, "get", &json!({ "key": "p/a" })), "another app's store");
        assert!(!it.covers(&run, PEOPLE, "storage.kv", "get", &json!({ "key": "p/a" })), "another capability");
        assert!(!it.covers(&agent(AGENT_APP, "run_2"), PEOPLE, CAPABILITY, "get", &json!({ "key": "p/a" })), "another run");
        assert!(!it.covers(&agent("dev.test.helper", "run_1"), PEOPLE, CAPABILITY, "get", &json!({ "key": "p/a" })));
        drop(open);
        assert!(!it.covers(&run, PEOPLE, CAPABILITY, "get", &json!({ "key": "p/a" })), "the action is over");
    }
    #[tokio::test]
    async fn the_agent_reads_the_persons_rules_for_whoever_it_works_for_and_nothing_else() {
        let ask = def("agent.ask.v1", "external", "worker");
        let the_agent = app(AGENT_APP, "local");
        let rules = json!({ "key": RULES_KEY });
        for who in [
            Actor::App { app_id: "dev.mini.browser".into() },
            agent("dev.test.helper", "run_1"),
            Actor::External { agent_id: "x".into(), name: "x".into() },
            Actor::User,
            Actor::System,
        ] {
            let (it, open) = lend_rules(&who, &the_agent, &ask).unwrap_or_else(|| panic!("{who:?}"));
            assert!(it.covers(&who, AGENT_APP, CAPABILITY, "get", &rules), "{who:?}");
            for (op, args) in [("get", json!({ "key": "mem2.person" })), ("get", json!({})), ("getMany", json!({ "keys": [RULES_KEY] })), ("list", json!({})), ("set", json!({ "key": RULES_KEY, "value": null })), ("delete", rules.clone())] {
                assert!(!it.covers(&who, AGENT_APP, CAPABILITY, op, &args), "{who:?} {op} {args}");
            }
            assert!(!it.covers(&who, PEOPLE, CAPABILITY, "get", &rules), "another app's store");
            assert!(!it.covers(&agent(AGENT_APP, "run_2"), AGENT_APP, CAPABILITY, "get", &rules), "another caller");
            drop(open);
            assert!(!it.covers(&who, AGENT_APP, CAPABILITY, "get", &rules), "the action is over");
        }
        let browser = Actor::App { app_id: "dev.mini.browser".into() };
        assert!(lend_rules(&browser, &app(PEOPLE, "local"), &ask).is_none(), "only the Agent has them");
        assert!(lend_rules(&browser, &the_agent, &def("agent.ask.v1", "external", "ui")).is_none(), "a view reads its own store");
        assert!(lend_rules(&agent(AGENT_APP, "run_1"), &the_agent, &ask).is_none(), "the Agent itself needs no loan");
        let surface = serde_json::from_value(json!({ "id": "s", "type": "status", "title": "S", "action": "a.b.v1", "needs": [] })).unwrap();
        let claim = crate::surfaces::Claim { app_id: "dev.mini.browser".into(), app_name: "Browser".into(), surface };
        assert!(crate::surfaces::with_claim(claim, async { lend_rules(&browser, &the_agent, &ask) }).await.is_none());
    }
}
