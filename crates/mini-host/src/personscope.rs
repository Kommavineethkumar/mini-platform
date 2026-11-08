//! `storage.person`: an app's person-wide key-value store, and the list of scopes the person can pin data to.
//!
//! `storage.kv` is per app x workspace (`app:<id>:<workspace>`), so a note an app saves in one workspace is invisible in the
//! next. The Agent's memory (docs/research/agent-memory.md § 5.2, owner default Q3: person-wide memory) needs one place that
//! follows the person into every workspace. This capability is that place: the same four operations as `storage.kv`, in the
//! namespace `app:<id>:~person`. Everything else about storage stays as it is:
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
//! The extra op `contexts` returns the workspaces and projects the person can scope data to (ids and names only, no roles
//! and no folder paths): an app token cannot read `GET /contexts`, and a project picker needs real project ids.

use crate::portal;
use crate::state::{HostState, S};
use mini_contract::{Actor, BoxFuture, CapCall, CapOutput, Capability, Context, MiniError, MiniResult, SideEffect};
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock, Weak};

pub const CAPABILITY: &str = "storage.person";
const OPS: &[&str] = &["get", "set", "delete", "list", "contexts"];
pub const MAX_VALUE_BYTES: usize = 1024 * 1024;
const MAX_KEY_BYTES: usize = 512;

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
    let k = args.get("key").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("`key` is required"))?;
    if k.is_empty() || k.len() > MAX_KEY_BYTES {
        return Err(MiniError::invalid(format!("`key` must be 1-{MAX_KEY_BYTES} bytes")));
    }
    Ok(k)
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
}
