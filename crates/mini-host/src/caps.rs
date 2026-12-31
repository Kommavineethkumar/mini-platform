//! Capability calls: declared + granted check, agent rules, routing to providers, built-ins
//! (`actions.invoke`, `shell.views`, `activity.read`, `portal.api`, `browser.data`, `skills.write`,
//! `shell.launcher`, `web.data`).

use crate::dispatch::{self, Verdict};
use crate::state::S;
use crate::{apps, desktop_gate, portal};
use mini_contract::{
    now_ms, Actor, BoxFuture, CapCall, CapOutput, Context, ErrorCode, Event, InstalledApp, InvokeRequest, MiniError, MiniResult, RequestKind,
    RequestStatus, Scope, SideEffect,
};
use serde_json::{json, Value};
use std::sync::Arc;

const BUILTIN: &[&str] = &["actions.invoke", "shell.views", "activity.read", "portal.api", "browser.data", "skills.write", crate::launcher::CAPABILITY, crate::everyday::CAPABILITY, crate::webdata::CAPABILITY, crate::webapi::CAPABILITY, crate::shareddata::CAPABILITY, crate::collab_cap::CAPABILITY];
const CAP_WAIT_MS: u64 = 120_000;
pub(crate) const OPEN_HERE_EVENT: &str = "view.open.here";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct ViewAuthority {
    pub context: Context,
    pub scope: Scope,
    pub sha256: String,
    pub installed_at: i64,
}

impl ViewAuthority {
    pub(crate) fn app_arc(&self, state: &crate::state::HostState, app_id: &str) -> MiniResult<Arc<InstalledApp>> {
        if dispatch::known_context(state, &self.context)?.as_ref() != Some(&self.context) {
            return Err(MiniError::forbidden("This view's workspace or project is no longer available."));
        }
        apps::visible_app_arc(state, &self.context, app_id)?
            .filter(|app| app.enabled && app.scope == self.scope && app.sha256 == self.sha256 && app.installed_at == self.installed_at)
            .ok_or_else(|| MiniError::forbidden("This view's installation changed. Reopen the view to continue."))
    }

    pub(crate) fn app(&self, state: &crate::state::HostState, app_id: &str) -> MiniResult<InstalledApp> {
        self.app_arc(state, app_id).map(|app| (*app).clone())
    }
}

fn builtin_side_effect(cap: &str, op: &str) -> SideEffect {
    match (cap, op) {
        ("activity.read", _) => SideEffect::None,
        ("shell.views", _) => SideEffect::None,
        ("portal.api", _) => SideEffect::External,
        ("skills.write", _) => SideEffect::Local,
        (crate::launcher::CAPABILITY, "update") => SideEffect::Local,
        (crate::everyday::CAPABILITY, "set") => SideEffect::Local,
        // the target action's own class is applied by the dispatcher
        ("actions.invoke", _) => SideEffect::None,
        _ => SideEffect::None,
    }
}

pub fn side_effect_of(state: &S, cap: &str, op: &str) -> SideEffect {
    if BUILTIN.contains(&cap) {
        return builtin_side_effect(cap, op);
    }
    state.caps.get(cap).map(|c| c.op_side_effect(op)).unwrap_or(SideEffect::External)
}

fn process_context(state: &S, ctx: &Context, app_id: &str, args: &Value) -> MiniResult<Context> {
    Ok({
        if let Some(raw) = args.get("context").filter(|v| !v.is_null()) {
            if !raw.is_object() { return Err(MiniError::invalid("context must be an object")); }
            let mut requested = ctx.clone();
            if let Some(w) = raw.get("workspace") {
                requested.workspace = w.as_str().filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid("Invalid workspace"))?.into();
                requested.project = None;
                requested.account = None;
                requested.org = None;
            }
            if let Some(p) = raw.get("project") {
                requested.project = Some(p.as_str().filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid("Invalid project"))?.into());
            }
            let resolved = dispatch::known_context(state, &requested)?.ok_or_else(|| MiniError::forbidden("Unknown process context"))?;
            if apps::visible_app(state, &resolved, app_id)?.is_none() { return Err(MiniError::forbidden("App is unavailable in process context")); }
            resolved
        } else { ctx.clone() }
    })
}

/// The refusal for an app that has no install where the call runs.
fn not_here(state: &S, app_id: &str) -> MiniResult<MiniError> {
    Ok(match apps::find_app_arc(state, app_id)? {
        Some(app) => MiniError::forbidden(format!("{} is not in this workspace.", app.manifest.name)).with_detail(json!({ "reason": "not_in_workspace", "appId": app_id })),
        None => MiniError::forbidden("This app is not installed."),
    })
}

/// The checked capability path, shared by the HTTP route and `HostEnv::cap` (workers).
pub async fn call(state: &S, actor: Actor, app_id: String, ctx: Option<Context>, cap: &str, op: &str, args: Value) -> MiniResult<CapOutput> {
    call_in(state, actor, app_id, ctx, cap, op, args, None, None).await
}

/// A read of the app's person-wide store that it was lent (personscope.rs `lend`): judged and written down as the run's own
/// call, and answered as the app's. Only `HostEnvImpl::cap` calls it, after `Lend::covers`.
pub(crate) async fn call_lent(state: &S, actor: Actor, app_id: String, ctx: Context, cap: &str, op: &str, args: Value) -> MiniResult<CapOutput> {
    call_as(state, actor, app_id, Some(ctx), cap, op, args, None, None, true).await
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn call_in(
    state: &S,
    actor: Actor,
    app_id: String,
    ctx: Option<Context>,
    cap: &str,
    op: &str,
    args: Value,
    relay_session: Option<&str>,
    view: Option<&ViewAuthority>,
) -> MiniResult<CapOutput> {
    call_as(state, actor, app_id, ctx, cap, op, args, relay_session, view, false).await
}

#[allow(clippy::too_many_arguments)]
async fn call_as(
    state: &S,
    actor: Actor,
    app_id: String,
    ctx: Option<Context>,
    cap: &str,
    op: &str,
    args: Value,
    relay_session: Option<&str>,
    view: Option<&ViewAuthority>,
    lent: bool,
) -> MiniResult<CapOutput> {
    let ctx = if let Some(view) = view {
        view.context.clone()
    } else {
        dispatch::effective_context(state, &actor, ctx.as_ref())?
    };
    // A process, and the skills a run lists or reads (CONTRACT § 3.9), may name the run's own workspace and project:
    // checked like any context, so a run never lists the skills of a project the person cannot see.
    let ctx = if cap == "host.process" && matches!(op, "run" | "start" | "runClosed" | "startClosed" | "runOnline" | "startOnline") || cap == "actions.invoke" && matches!(op, "skills" | "skill" | "skillsForResume") {
        process_context(state, &ctx, &app_id, &args)?
    } else { ctx };
    if !mini_contract::CAPABILITIES.contains(&cap) {
        return Err(MiniError::not_found(format!("Unknown capability {cap}.")));
    }
    let app: Arc<InstalledApp> = if let Some(view) = view {
        if ctx != view.context {
            return Err(MiniError::forbidden("This view cannot use that workspace or project."));
        }
        view.app_arc(state, &app_id)?
    } else {
        match apps::visible_app_arc(state, &ctx, &app_id)? {
            Some(a) => a,
            // Installed, but not for the place this call runs in: what was accepted for one workspace opens nothing in another. A
            // view keeps its own place (above); this is a token without one, or a run whose place is gone.
            None => return Err(not_here(state, &app_id)?),
        }
    };
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    // A copy that reads an older shape of data than the data is in does not run (Task 13, ruling 29).
    apps::migrate::check_open(state, &app)?;
    // `host.git` runs this computer's git in the app's granted folders: like the terminals, it only exists where Mini
    // runs on a computer (a phone has no work trees to inspect).
    if cap == "host.git" && state.role == "mobile" {
        return Err(MiniError::new(ErrorCode::UnsupportedRole, "Git is only available where Mini runs on a computer."));
    }
    // Vault use is asked per use (CONTRACT § 3): accepting `vault` at install only lets the app ask. It is silent only
    // under an explicit allow rule or an "always allow" the person gave on an earlier request of the same kind; a deny rule
    // blocks it. Who started the action changes nothing: this code is only ever reached by an app's (the person's own pages
    // use `/vault/items`), and a person who presses a button in an app has not said that it may read their saved logins.
    let per_use_vault = cap == "vault" && (matches!(op, "fill" | "saveLogin") || VAULT_MANAGES.contains(&op));
    let constraints = match dispatch::grant_constraints(state, &app, cap) {
        Ok(c) => c,
        // Opening its own views and reading its own team collab rooms need no declaration (each checks the caller's own app id).
        Err(e) if matches!(e.code, ErrorCode::CapabilityNotDeclared | ErrorCode::CapabilityNotGranted) && (cap == "shell.views" || cap == crate::collab_cap::CAPABILITY) => json!({}),
        // "Allow once" (access.rs): one call from the app itself, gone as soon as it is taken. A lent call is a run's, not the app's.
        Err(e) if e.code == ErrorCode::CapabilityNotGranted && !lent => match state.access.take_once(state, &actor, &app, cap, op) {
            Some(limits) => limits,
            None => return Err(e),
        },
        Err(e) => return Err(e),
    };
    // `notify/toast`'s undo button runs an action as the person: the provider may only accept the calling app's
    // own actions, and the list comes from the installed manifest, never from what the app declared as constraints.
    let constraints = if cap == "notify" {
        json!({ mini_caps::notify::OWN_ACTIONS: app.manifest.actions.iter().map(|a| a.id.clone()).collect::<Vec<_>>() })
    } else {
        constraints
    };
    if crate::service::asks_workspace(cap, op, &args) {
        crate::service::check_workspace_grant(state, &app)?;
    }
    if per_use_vault {
        // An action the person or Mini started asks as the app whose code it runs.
        let asker = match &actor {
            Actor::User | Actor::System => Actor::App { app_id: app.id.clone() },
            _ => actor.clone(),
        };
        vault_check(state, &asker, &app, op, &args, &ctx).await?;
    }
    // `host.desktop` reaches other programs: off until its Labs switch is on, off on this computer once any organisation
    // the person belongs to says so (not only the one the call runs in: a window of another program is the same window
    // from a personal workspace), and asked per use for every caller, not only the agent. A host without the provider
    // answers below as for any other.
    let per_use_desktop = cap == desktop_gate::CAPABILITY && state.caps.contains_key(cap);
    if per_use_desktop {
        let allowed_by_org = crate::policy::desktop_control_allowed_on_device(state, &ctx)?;
        if let Some(e) = desktop_gate::refusal(op, desktop_gate::lab_on(state), allowed_by_org) {
            return Err(e);
        }
        if desktop_gate::asks(op) {
            // The provider answers an app or its agent only (`owner` in mini-desktop), and a snapshot belongs to the app
            // that took it. Say so before a card goes up: a yes to a call that cannot run is a yes the person gave for
            // nothing.
            if matches!(actor, Actor::External { .. }) {
                return Err(MiniError::forbidden("Only an app you allowed can read and press in other programs."));
            }
            if !matches!(actor, Actor::User | Actor::System) {
                desktop_check(state, &actor, &app, op, &args, &constraints, &ctx).await?;
            }
        }
    }

    #[cfg(feature = "agent-progress-checkpoints")]
    if cap == "portal.api" && portal::agent_progress::is_operation(op) && (view.is_none() || relay_session.is_some()
        || !matches!(&actor, Actor::App { app_id } if app_id == "dev.mini.agent"))
    {
        return Err(MiniError::forbidden("Only the bound local Agent view can use this progress request."));
    }

    // `skills.write` is only for the first-party Agent's own window on this computer. A run is refused here, before the rules and agent
    // mode below, so the person is never asked to approve a save that is certain to fail. The refusal is logged here
    // (the dispatcher's own log below runs only for calls that get past this point).
    if cap == "skills.write" && matches!(op, "check" | "save" | "update" | "reset" | "remove") {
        if let Err(e) = crate::skills::check_caller_context(&app, &actor, &ctx, relay_session.is_some()) {
            let rule_id = format!("cap:{cap}.{op}");
            state.log(&actor, Some(&app.id), "capability.call", Some(&rule_id), format!("Refused skills.write.{op}"), "error", json!({ "error": e }), task_of(&actor), Some(&ctx));
            return Err(e);
        }
    }

    // Said before the rules below, so nobody is asked about a request that is certain to be refused.
    if matches!(cap, "net.fetch" | mini_caps::listen::CAPABILITY) {
        let refused = if cap == "net.fetch" { crate::net_ask::refuse_agents(&actor, &args) } else { refuse_listen(&actor, &app.id, relay_session.is_some(), view.is_some()) };
        if let Err(e) = refused {
            let rule_id = format!("cap:{cap}.{op}");
            state.log(&actor, Some(&app.id), "capability.denied", Some(&rule_id), format!("Refused {cap}.{op}"), "denied", json!({ "error": e }), task_of(&actor), Some(&ctx));
            return Err(e);
        }
    }

    // Rules and agent mode apply when the agent drives its own app (the agent app's view or
    // worker). When another app's worker implements an action the agent already got through the
    // dispatcher, that action's decision covers its implementation; grants still apply.
    let side = side_effect_of(state, cap, op);
    // An app's own `storage.kv` is private to it and is only reached from its worker code while running an
    // action the dispatcher already decided (PAR5: the Agent's `agent.memory.remember.v1` writes its kv);
    // asking again for that nested write would double every approval, so it is not gated here.
    let own_storage = matches!(cap, "storage.kv" | "storage.docs");
    let gated = !per_use_vault && !per_use_desktop && !own_storage && matches!(&actor, Actor::Agent { app_id: a, .. } if a == &app.id);
    let mut rule_id_cache: Option<String> = None;
    if gated {
        let rule_id = rule_id_cache.get_or_insert_with(|| format!("cap:{cap}.{op}")).as_str();
        let target = dispatch::where_target(&args);
        match dispatch::evaluate(state, &actor, rule_id, side, target.as_deref(), &ctx)? {
            Verdict::Allow => {}
            Verdict::Deny(e) => {
                state.log(&actor, Some(&app.id), "capability.denied", Some(rule_id), format!("Blocked {cap}.{op}"), "denied", json!({ "error": e }), task_of(&actor), Some(&ctx));
                return Err(e);
            }
            Verdict::Ask => {
                let hash = dispatch::input_hash(&args);
                if !dispatch::has_allowance(state, &actor, rule_id, task_of(&actor), Some(&hash))? {
                    ask_for_capability(state, &actor, &app, cap, op, &args, RequestKind::Capability).await?;
                }
            }
        }
    }

    // Whoever started the call, the app's own code makes it: a rule that keeps apps from this holds, whatever they were allowed before.
    if !gated && !per_use_vault && !per_use_desktop {
        let rule_id = rule_id_cache.get_or_insert_with(|| format!("cap:{cap}.{op}")).as_str();
        if let Some(e) = dispatch::capability_denied(state, &app.id, rule_id, side, dispatch::where_target(&args).as_deref(), &ctx)? {
            state.log(&actor, Some(&app.id), "capability.denied", Some(rule_id), format!("Blocked {cap}.{op}"), "denied", json!({ "error": e }), task_of(&actor), Some(&ctx));
            return Err(e);
        }
    }

    // Labs "Stain": a page an agent run fetches is indexed by its addresses (stain_origins.rs); keep what was asked for.
    let fetch_args = (cap == "net.fetch" && matches!(actor, Actor::Agent { .. })).then(|| args.clone());
    let mut call = CapCall {
        actor: if lent { Actor::App { app_id: app.id.clone() } } else { actor.clone() },
        app_id: Some(app.id.clone()),
        context: ctx.clone(),
        op: op.to_string(),
        args,
        constraints,
        env: crate::env::host_env(state),
    };
    if cap == "storage.kv" && op == "compareExchangeMany" {
        crate::packet_presence::append_fact(state, &app, &mut call)?;
    }
    let records = cap == "storage.kv" && side != SideEffect::None && crate::widgetrt::writes_records(&call.args);
    let entry = (cap == "notify" && op == "activity").then(|| call.args.get("id").and_then(Value::as_str).unwrap_or_default().to_string());
    let result = match cap {
        "shell.views" if op == "readPacketCheck" => crate::packet_presence::read(state, &app, &call, crate::packet_presence::Sender::Browser),
        "shell.views" if op == "readAgentCheck" => crate::packet_presence::read(state, &app, &call, crate::packet_presence::Sender::Agent),
        "shell.views" if op == "readFixtureCheck" => crate::packet_presence::read(state, &app, &call, crate::packet_presence::Sender::AgentFixture),
        "shell.views" if op == "readPublicationCheck" => crate::packet_presence::read(state, &app, &call, crate::packet_presence::Sender::AgentPublication),
        "shell.views" if op == "readPlaybookCheck" => crate::packet_presence::read_playbook_checks(state, &app, &call),
        "actions.invoke" => actions_invoke(state, &app, call, view.is_some()).await,
        "shell.views" => shell_views(state, &app, call, relay_session),
        "activity.read" => activity_read(state, call),
        #[cfg(feature = "agent-progress-checkpoints")]
        "portal.api" if portal::agent_progress::is_operation(op) => portal::agent_progress::request(state, &app, call, relay_session, view).await,
        "portal.api" => portal::cap_request(state, call).await,
        "vault" if call.op == "fill" && call.args.get("requestId").is_some() => vault_answer_auth(state, &app, call).await,
        "notify" if call.op == "sessions" => notify_sessions(state, &app, call),
        "notify" if call.op == "dnd" => notify_dnd(state, &app),
        "skills.write" => skills_write(state, &app, call).await,
        crate::launcher::CAPABILITY => crate::launcher::call(state, &app, &call, relay_session),
        crate::everyday::CAPABILITY => crate::everyday::call(state, &app, &call),
        crate::webdata::CAPABILITY => crate::webdata::call(state, &app, call).await,
        crate::webapi::CAPABILITY => crate::webapi::call(state, &app, call).await,
        crate::shareddata::CAPABILITY => crate::shareddata::call(state, &app, call).await,
        crate::collab_cap::CAPABILITY => crate::collab_cap::call(state, &app, call).await,
        "browser.data" => Err(MiniError::new(
            ErrorCode::UnsupportedRole,
            "browser.data is reserved for the first-party Browser app and is not available yet.",
        )),
        other => match state.caps.get(other) {
            Some(provider) => {
                if !provider.ops().contains(&op) {
                    return Err(MiniError::not_found(format!("{other} has no operation {op}.")));
                }
                while_allowed(state, &app, cap, op, provider.call(call)).await
            }
            None => Err(MiniError::new(
                ErrorCode::UnsupportedRole,
                format!("The {other} capability is not available in this host."),
            )),
        },
    };
    // An update of an entry that is not up does nothing, which only the host can tell the app (CONTRACT § 3.11).
    let result = match (result, entry) {
        (Ok(CapOutput::Json(mut out)), Some(id)) => {
            out["up"] = json!(state.live_entries.is_up(&app.id, &id));
            Ok(CapOutput::Json(out))
        }
        (r, _) => r,
    };
    if let (Some(fetch_args), Ok(CapOutput::Json(out))) = (&fetch_args, &result) {
        crate::stain_origins::note_fetch(state, &actor, fetch_args, out);
    }
    // What this app shares may be another now: whoever watches it hears of it (shareddata.rs).
    if side != SideEffect::None && cap.starts_with("storage.") && result.is_ok() {
        crate::shareddata::wrote(state, &app.id, &ctx);
    }
    if records && result.is_ok() {
        state.widgets.touched(&app.id);
    }
    if cap == "host.pty" && op == "spawn" && result.is_ok() {
        state.emit(Event::new("sessions.changed", json!({ "appId": app.id })));
    }
    // What the app really used, for its page in the Library: a count and a time, nothing about the call.
    if result.is_ok() {
        state.access.used(&app.id, cap, actor.is_agentic());
    }
    if actor.is_agentic() {
        // SQLite's writer can block. Await the audit write to keep it and its event ahead of the reply.
        let state = state.clone();
        let rule_id = rule_id_cache.unwrap_or_else(|| format!("cap:{cap}.{op}"));
        let summary = format!("{} used {cap}.{op}", actor.label());
        let (status, detail) = match &result {
            Ok(_) => ("ok", json!({})),
            Err(e) => ("error", json!({ "error": e })),
        };
        let write = move || {
            state.log(
                &actor,
                Some(&app.id),
                "capability.call",
                Some(&rule_id),
                summary,
                status,
                detail,
                task_of(&actor),
                Some(&ctx),
            );
        };
        if let Err(e) = tokio::task::spawn_blocking(write).await {
            if e.is_panic() {
                std::panic::resume_unwind(e.into_panic());
            }
        }
    }
    result
}

/// Run a call that can leave something running, and hold it to the app's access for as long as it takes: the access is checked before a
/// call starts, and the person may take it back while a terminal is opening or a command runs. A command that is waited for ends with
/// this future (mini-caps kills its process group when the call is dropped). A terminal or a background program that got through is
/// ended here, because the sweep of [`apps::access_taken`] may have run just before it was there to be found.
async fn while_allowed(state: &S, app: &InstalledApp, cap: &str, op: &str, call: BoxFuture<'static, MiniResult<CapOutput>>) -> MiniResult<CapOutput> {
    let watches = cap == "host.fs" && op == "watch";
    if !watches && !matches!(cap, "host.pty" | "host.process" | mini_caps::listen::CAPABILITY) {
        return call.await;
    }
    let mut taken = state.taken.subscribe();
    let gone = || apps::refuse_removed(state, app).err().or_else(|| dispatch::grant_constraints(state, app, cap).err());
    // Taken back, or the app removed, since the check in `call_as`, before anybody was listening.
    if let Some(e) = gone() {
        return Err(e);
    }
    let waited_for = cap == "host.process" && matches!(op, "run" | "runClosed" | "runOnline" | "confined");
    tokio::pin!(call);
    let out = loop {
        tokio::select! {
            out = &mut call => break out,
            _ = taken.changed(), if waited_for => if let Some(e) = gone() { return Err(e) },
        }
    };
    if out.is_ok() && (watches || matches!(op, "spawn" | "start" | "startClosed" | "startOnline" | "confinedStart" | "serve")) {
        if let Some(e) = gone() {
            apps::end_work_of(state, &app.id, cap);
            return Err(e);
        }
    }
    out
}

/// `net.listen` opens a port on this computer, so only a view the person has open may ask: not an agent (whichever app it acts
/// through), not a worker, a routine or anything else that runs with nobody there, and not a view opened over Relay, whose
/// person sits at another computer than the one that would listen. The server ends with that view's stream.
fn refuse_listen(actor: &Actor, app_id: &str, remote: bool, view: bool) -> MiniResult<()> {
    let no = |message: &str, reason: &str| Err(MiniError::forbidden(message).with_detail(json!({ "reason": reason })));
    if !matches!(actor, Actor::App { app_id: a } if a == app_id) {
        return no("Only the person can do this, in the app's own window.", "agent");
    }
    if remote {
        return no("This works only on the computer itself, not from another device.", "remote");
    }
    if !view {
        return no("This works only while the app is open, from its own window.", "background");
    }
    Ok(())
}

/// The package id of the Vault app that comes with Mini.
const FIRST_PARTY_VAULT_ID: &str = "dev.mini.vault";

/// What the Vault app does with the person's items on its own page. Any other app is asked for each use of one of these.
const VAULT_MANAGES: [&str; 16] = ["list", "health", "create", "delete", "totpCode", "totpCodes", "setTotp", "deleted", "restore", "purge", "earlier", "putBack", "forgetEarlier", "update", "organise", "renameTag"];

/// Is this the genuine first-party Vault app managing its own vault items (CONTRACT § 3)? Only then is the per-use
/// credential question skipped. All of these must hold:
/// - the actor is the app itself (`Actor::App` with this app's id), never the Agent, an external agent or a person's proxy;
/// - the id is `dev.mini.vault`, the installed copy counts as first party ([`crate::apps::is_first_party`]) and its package
///   hash is one baked into this binary ([`crate::apps::is_bundled_package`]), so a developer-linked folder, a sideloaded
///   file or any other package that names itself `dev.mini.vault` is still asked;
/// - the app declares `vault` in its manifest;
/// - the op is Vault's own management of items ([`VAULT_MANAGES`]). `fill` (a secret handed to a
///   web page) and `use` are not management and keep the question.
///
/// The vault being locked is not decided here; the provider still refuses.
fn vault_manages_own_items(actor: &Actor, app: &mini_contract::InstalledApp, op: &str) -> bool {
    matches!(actor, Actor::App { app_id } if app_id == &app.id)
        && app.id == FIRST_PARTY_VAULT_ID
        && crate::apps::is_first_party(app)
        && crate::apps::is_bundled_package(&app.sha256)
        && app.manifest.declares("vault").is_some()
        && VAULT_MANAGES.contains(&op)
}

/// The one kind of vault use an "always allow" from a card is a yes to. A card no longer gives one (a saved login is high risk, so a
/// lasting yes is a rule made in Settings), but people have them from before. It is what the card showed, so a yes to seeing the names of
/// saved logins does not delete one: read from the request it was made from, or from `op`, where an update wrote it down
/// (apps.rs). When neither is there any more, it is a yes to seeing the names, and the rest is asked.
pub(crate) fn vault_yes_op(state: &crate::state::HostState, g: &mini_contract::Grant) -> String {
    let kept = g.constraints.get("op").and_then(Value::as_str).map(str::to_string);
    let asked = || crate::trust::action_of_grant(state, &g.id).and_then(|a| a.strip_prefix("cap:vault.").map(str::to_string));
    kept.or_else(asked).unwrap_or_else(|| "list".into())
}

fn vault_yes_covers(state: &S, g: &mini_contract::Grant, op: &str) -> bool {
    g.decision == mini_contract::RuleDecision::Allow && g.granted_by == dispatch::GRANTED_BY_REQUEST && vault_yes_op(state, g) == op
}

/// Per-use vault check: a matching rule decides; an "always allow" grant from an earlier request
/// of the same kind ([`vault_yes_covers`]) lets it through (never `saveLogin`, `update` or `setTotp`, which are asked every time); the first-party Vault managing its own items ([`vault_manages_own_items`]) needs no
/// question unless the person set a rule that says to ask; otherwise the person is asked (or an
/// `allow_once`/`allow_task` for exactly this call is used).
async fn vault_check(state: &S, actor: &Actor, app: &mini_contract::InstalledApp, op: &str, args: &Value, ctx: &Context) -> MiniResult<()> {
    let rule_id = format!("cap:vault.{op}");
    let rules = dispatch::live_rules(state)?;
    let kinds: &[&str] = match actor {
        Actor::App { .. } => &["app", "any"],
        other => &[other.kind_str(), "any"],
    };
    if let Some(r) = dispatch::matching_rule(&rules, kinds, &rule_id, None, ctx) {
        match r.decision {
            mini_contract::RuleDecision::Allow => return Ok(()),
            mini_contract::RuleDecision::Deny => {
                return Err(MiniError::new(ErrorCode::DeniedByRule, format!("A rule blocks {rule_id}.")).with_detail(json!({ "rule": r.id })));
            }
            mini_contract::RuleDecision::Ask => {}
        }
    } else {
        let always = state.store.grants_for(&app.id, "vault")?.iter().any(|g| vault_yes_covers(state, g, op));
        // A lasting yes never covers writing a password: saving a login is asked every time, whoever asks.
        if (always && !matches!(op, "saveLogin" | "update" | "setTotp")) || vault_manages_own_items(actor, app, op) {
            return Ok(());
        }
    }
    let hash = dispatch::input_hash(args);
    if dispatch::has_allowance(state, actor, &rule_id, task_of(actor), Some(&hash))? {
        return Ok(());
    }
    ask_for_capability(state, actor, app, "vault", op, args, RequestKind::Credential).await
}

/// Per-use approval for `host.desktop`. A deny rule blocks. Listing and reading windows may be covered by an allow rule or
/// by a yes for this task; pressing and typing are covered only by a yes for exactly this call. Unlike the vault, an
/// "always allow" grant made from an earlier request never silences this: the grant says which programs, not when.
async fn desktop_check(state: &S, actor: &Actor, app: &InstalledApp, op: &str, args: &Value, constraints: &Value, ctx: &Context) -> MiniResult<()> {
    let cap = desktop_gate::CAPABILITY;
    let rule_id = format!("cap:{cap}.{op}");
    let acts = desktop_gate::acts(op);
    // Text the provider would refuse is refused here, before the person is shown a card for it.
    if op == "setValue" {
        desktop_gate::typed_text(args)?;
    }
    if actor.is_agentic() {
        // An agent's call is judged as any other capability call of its is: read-only mode and the organisation's ceiling
        // refuse it, and a line written for one guest agent counts for that agent only. Only a rule lets reading through
        // unasked; Full mode on its own never does.
        match dispatch::evaluate_detailed(state, actor, &rule_id, side_effect_of(state, cap, op), None, ctx, None)? {
            (Verdict::Deny(e), _) => {
                state.log(actor, Some(&app.id), "capability.denied", Some(&rule_id), format!("Blocked {cap}.{op}"), "denied", json!({ "error": e }), task_of(actor), Some(ctx));
                return Err(e);
            }
            (Verdict::Allow, Some(_)) if !acts => return Ok(()),
            _ => {}
        }
    } else {
        let rules = dispatch::live_rules(state)?;
        if let Some(r) = dispatch::matching_rule(&rules, &["app", "any"], &rule_id, None, ctx) {
            match r.decision {
                mini_contract::RuleDecision::Deny => {
                    return Err(MiniError::new(ErrorCode::DeniedByRule, format!("A rule blocks {rule_id}.")).with_detail(json!({ "rule": r.id })));
                }
                mini_contract::RuleDecision::Allow if !acts => return Ok(()),
                _ => {}
            }
        }
    }
    let hash = dispatch::input_hash(args);
    let covered = if acts {
        dispatch::has_once_allowance(state, actor, &rule_id, task_of(actor), &hash)?
    } else {
        dispatch::has_allowance(state, actor, &rule_id, task_of(actor), Some(&hash))?
    };
    if covered {
        return Ok(());
    }
    // The card names the control as the other program shows it now. A snapshot that is gone, or was taken by someone
    // else, is refused here, before the person is asked about something that could not happen.
    // `snapshot_left`: how long that snapshot can still be acted on. A yes that comes later could not be carried out,
    // and would be spent on a refusal, so the person is not asked for longer than that.
    let mut snapshot_left: Option<u64> = None;
    let target = if acts {
        let provider = state.caps.get(cap).ok_or_else(|| MiniError::new(ErrorCode::UnsupportedRole, format!("The {cap} capability is not available in this host.")))?;
        let describe = CapCall {
            actor: actor.clone(),
            app_id: Some(app.id.clone()),
            context: ctx.clone(),
            op: "describe".into(),
            args: json!({ "snapshot": args.get("snapshot"), "element": args.get("element") }),
            constraints: constraints.clone(),
            env: crate::env::host_env(state),
        };
        match provider.call(describe).await? {
            CapOutput::Json(described) => {
                snapshot_left = described.get("expiresInMs").and_then(Value::as_u64);
                Some(desktop_gate::Target::of(&described))
            }
            CapOutput::Stream(_) => return Err(MiniError::internal("host.desktop described a control as a stream.")),
        }
    } else {
        None
    };
    // A card that would close before anyone could read it is not shown: the caller is told to look again instead.
    if let Some(left) = snapshot_left.filter(|left| desktop_too_late(*left)) {
        return Err(MiniError::new(ErrorCode::Conflict, "That snapshot is about to run out. Take a new one, then ask again.")
            .with_detail(json!({ "reason": "snapshot_expiring", "expiresInMs": left })));
    }
    let who = if actor.is_agentic() { actor.name() } else { app.manifest.name.clone() };
    let mut req = dispatch::new_request(
        RequestKind::Capability,
        actor,
        Some(&app.id),
        Some(&rule_id),
        Some(cap),
        desktop_gate::summary(&who, op, args, target.as_ref()),
        // `constraints` rides along so a grant written from an Always answer keeps the programs the install review named.
        json!({ "op": op, "args": args, "appName": app.manifest.name, "constraints": constraints }),
        dispatch::risk_for(side_effect_of(state, cap, op)),
        task_of(actor),
    );
    req.capability = Some(cap.to_string());
    crate::card::attach(&mut req, &crate::card::CardInputs::default());
    if let Some(mut card) = crate::card::of(&req) {
        desktop_gate::shape_card(&mut card, &req);
        req.detail["card"] = serde_json::to_value(card).map_err(|e| MiniError::internal(e.to_string()))?;
    }
    let wait_ms = desktop_wait_ms(snapshot_left);
    req.expires_at = req.expires_at.min(req.created_at.saturating_add(i64::try_from(wait_ms).unwrap_or(i64::MAX)));
    let req = dispatch::create_request_bound(state, req, Some(&hash))?;
    let decided = dispatch::wait_request(state, &req.id, wait_ms).await?;
    match decided.status {
        RequestStatus::Allowed => dispatch::use_decided(state, &decided),
        RequestStatus::Denied => Err(MiniError::new(ErrorCode::RequestDenied, "The request was denied.").with_detail(json!({ "request": decided.id }))),
        _ => Err(MiniError::new(ErrorCode::RequestExpired, "Nobody answered the request in time.").with_detail(json!({ "request": decided.id }))),
    }
}

/// How long a `host.desktop` request waits for its answer: the usual wait, or less when the snapshot it is about runs out
/// sooner. A second is left for the answer to travel, so a yes given at the last moment still finds the snapshot there.
fn desktop_wait_ms(snapshot_left: Option<u64>) -> u64 {
    const MARGIN_MS: u64 = 1000;
    snapshot_left.map_or(CAP_WAIT_MS, |left| left.saturating_sub(MARGIN_MS).min(CAP_WAIT_MS))
}

/// The least time a person is given to read a `host.desktop` card and answer it.
const DESKTOP_ANSWER_MS: u64 = 15_000;

/// Whether the snapshot a `press` or `setValue` is about has too little time left to ask about: the card would be up for
/// less than [`DESKTOP_ANSWER_MS`], and the caller would be told nobody answered when nobody could have.
fn desktop_too_late(snapshot_left: u64) -> bool {
    desktop_wait_ms(Some(snapshot_left)) < DESKTOP_ANSWER_MS
}

fn task_of(actor: &Actor) -> Option<&str> {
    match actor {
        Actor::Agent { run_id, .. } => Some(run_id.as_str()),
        _ => None,
    }
}

/// Whether the vault already holds a login for the site and sign-in name a `saveLogin` call names (the one whose password
/// the call would replace). False when the vault is locked or cannot be read: the call fails there, and nothing is replaced.
async fn saved_login_exists(state: &S, args: &Value) -> bool {
    let text = |key: &str| args.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let (profile, site, username) = (state.profile.clone(), text("site"), text("username"));
    tokio::task::spawn_blocking(move || mini_caps::vault::Vault::open(&profile).is_ok_and(|v| !v.logins_for(&site, username.trim()).is_empty()))
        .await
        .unwrap_or(false)
}

async fn ask_for_capability(
    state: &S,
    actor: &Actor,
    app: &mini_contract::InstalledApp,
    cap: &str,
    op: &str,
    args: &Value,
    kind: RequestKind,
) -> MiniResult<()> {
    let side = side_effect_of(state, cap, op);
    let who = if actor.is_agentic() { actor.name() } else { app.manifest.name.clone() };
    let summary = match (cap, op) {
        ("vault", "create") => {
            let kind = args.get("kind").and_then(Value::as_str).unwrap_or("vault");
            let name = args.get("name").and_then(Value::as_str).filter(|s| !s.is_empty());
            match name {
                Some(name) => format!("{who} wants to add {kind} “{name}” to your vault"),
                None => format!("{who} wants to add a {kind} to your vault"),
            }
        }
        // The Browser's "Save login" offer (through Vault's `vault.login.save.v1`): the site and the sign-in name, never the password.
        ("vault", "saveLogin") => {
            let text = |key: &str| args.get(key).and_then(Value::as_str).map(|s| s.chars().filter(|c| !c.is_control()).take(80).collect::<String>()).filter(|s| !s.trim().is_empty());
            // Another app saving through Vault's own action (the Browser's offer) is named: the person answers that app.
            let (who, through) = match actor {
                Actor::App { app_id } if app_id != &app.id => {
                    let caller = crate::apps::find_app(state, app_id).ok().flatten().map_or_else(|| crate::app_words::name_from_id(app_id), |a| a.manifest.name.clone());
                    (caller, format!(", through {}", app.manifest.name))
                }
                _ => (who.clone(), String::new()),
            };
            let asked = match (text("site"), text("username")) {
                (Some(site), Some(name)) => format!("{who} wants to save the login “{name}” for {site} to your vault{through}"),
                (Some(site), None) => format!("{who} wants to save a login for {site} to your vault{through}"),
                _ => format!("{who} wants to save a login to your vault{through}"),
            };
            // Vault keeps one login per site and sign-in name: when it holds this one, allowing changes its password.
            if saved_login_exists(state, args).await {
                format!("{asked}. This replaces the password already saved for it.")
            } else {
                asked
            }
        }
        ("vault", "list") => format!("{who} wants to see the names of your saved logins and keys"),
        ("vault", "health") => format!("{who} wants to see which of your saved passwords are weak or used more than once"),
        ("vault", "delete") => if args.get("forever").and_then(Value::as_bool) == Some(true) { format!("{who} wants to permanently delete a saved item from your vault") } else { match args.get("ids").and_then(Value::as_array).map_or(1, Vec::len) { 1 => format!("{who} wants to delete a saved item from your vault"), n => format!("{who} wants to delete {n} saved items from your vault") } },
        ("vault", "deleted") => format!("{who} wants to see the names of items you deleted from your vault"),
        ("vault", "restore") => format!("{who} wants to bring a deleted item back to your vault"),
        ("vault", "purge") => format!("{who} wants to take deleted items away from your vault for good"),
        ("vault", "earlier") => format!("{who} wants to see when the password of a saved login was changed"),
        ("vault", "putBack") => format!("{who} wants to put an earlier password back on a saved login"),
        ("vault", "forgetEarlier") => format!("{who} wants to forget the earlier passwords of a saved login"),
        // The site decides where a password is filled in, so a new one is named.
        ("vault", "update") => {
            let has = |f: &str| args.get(f).is_some_and(|v| !v.is_null());
            let what: Vec<&str> = [("password", "its password"), ("key", "its key"), ("text", "its text"), ("notes", "its notes"), ("username", "its username"), ("provider", "its provider"), ("name", "its name")].iter().filter(|(f, _)| has(f)).map(|(_, w)| *w).collect();
            let site = args.get("site").and_then(Value::as_str).map(|s| format!("the site it is used on, to {}", s.chars().take(200).collect::<String>()));
            let all: Vec<String> = site.into_iter().chain(what.into_iter().map(str::to_owned)).collect();
            format!("{who} wants to change a saved item in your vault: {}", all.join(", "))
        }
        ("vault", "organise") => format!("{who} wants to change the tags and favourites of your saved items"),
        ("vault", "renameTag") => format!("{who} wants to rename or remove a tag on your saved items"),
        ("vault", "totpCodes") => format!("{who} wants to read the current 2FA codes of all your saved logins"),
        ("vault", "setTotp") => format!("{who} wants to {} the 2FA setup key of a saved login in your vault", if args.get("replace").and_then(Value::as_bool) == Some(true) { "replace" } else { "add" }),
        ("vault", "totpCode") => format!("{who} wants to read a current 2FA code from your vault"),
        _ => format!("{who} wants to use {cap} ({op})"),
    };
    // Never put secret-looking args into the request detail.
    let shown_args = match args {
        Value::Object(m) => Value::Object(
            m.iter()
                .filter(|(key, _)| !dispatch::secret_key(key) && !matches!(key.to_ascii_lowercase().as_str(), "text" | "notes" | "body" | "content"))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect(),
        ),
        _ => Value::Null,
    };
    let mut req = dispatch::new_request(
        kind,
        actor,
        Some(&app.id),
        Some(&format!("cap:{cap}.{op}")),
        Some(cap),
        summary,
        json!({ "op": op, "args": shown_args, "appName": app.manifest.name }),
        dispatch::risk_for(side),
        task_of(actor),
    );
    req.capability = Some(cap.to_string());
    let hash = dispatch::input_hash(args);
    let req = dispatch::create_request_bound(state, req, Some(&hash))?;
    // The card lives only as long as the call waiting on it: when the wait runs out, or the caller goes away, it is
    // withdrawn (Expired, announced), so no live Allow card is left for a call that already failed. A no-op once answered.
    let _withdraw = dispatch::WithdrawOnDrop::new(state, &req.id);
    let decided = dispatch::wait_request(state, &req.id, CAP_WAIT_MS).await?;
    match decided.status {
        RequestStatus::Allowed => dispatch::use_decided(state, &decided),
        RequestStatus::Denied => Err(MiniError::new(ErrorCode::RequestDenied, "The request was denied.")
            .with_detail(json!({ "request": decided.id }))),
        _ => Err(MiniError::new(ErrorCode::RequestExpired, "Nobody answered the request in time.")
            .with_detail(json!({ "request": decided.id }))),
    }
}

/// The `idempotencyKey` of an `actions.invoke/invoke` call. A key that is there but is not text is refused, as the HTTP
/// route refuses it: dropping it would run a retry twice while the caller believes the call is protected.
fn invoke_key_arg(args: &Value) -> MiniResult<Option<String>> {
    match args.get("idempotencyKey") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(key)) => Ok(Some(key.clone())),
        Some(_) => Err(MiniError::invalid("idempotencyKey must be 1 to 200 printable characters")),
    }
}

/// `from_view`: called by an open view, not by a worker. Only then can its word that the person is there count (ask_every.rs).
/// The request `request` names, when the calling app put it up. Any other is as one that is not there.
fn own_request(state: &S, call: &CapCall) -> MiniResult<mini_contract::ApprovalRequest> {
    let id = call.args.get("request").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("request is required"))?;
    let r = dispatch::get_request(state, id)?;
    let mine = call.app_id.as_deref();
    let owned = match &r.actor {
        Actor::App { app_id } | Actor::Agent { app_id, .. } => Some(app_id.as_str()) == mine,
        _ => false,
    } || r.app_id.as_deref() == mine && r.actor == call.actor;
    if owned { Ok(r) } else { Err(MiniError::not_found("No such request.")) }
}

async fn actions_invoke(state: &S, app: &InstalledApp, call: CapCall, from_view: bool) -> MiniResult<CapOutput> {
    match call.op.as_str() {
        "invoke" => {
            let action = call.args.get("action").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("action is required"))?;
            let task = call.args.get("task").and_then(|v| v.as_str()).map(String::from).or_else(|| match &call.actor {
                Actor::Agent { run_id, .. } => Some(run_id.clone()),
                _ => None,
            });
            let idempotency_key = invoke_key_arg(&call.args)?;
            let req = InvokeRequest {
                action: action.into(),
                input: call.args.get("input").cloned().unwrap_or(json!({})),
                context: Some(call.context.clone()),
                task: task.clone(),
                wait_ms: call.args.get("waitMs").and_then(|v| v.as_u64()).unwrap_or(0),
                // Trust (TRUST-HOST.md Part 2): checked by the dispatcher; a stained call is never covered by a rule or a task yes.
                stain: call.args.get("stain").filter(|v| !v.is_null()).cloned(),
                private: call.args.get("private").filter(|v| !v.is_null()).cloned(),
                claim: None,
                idempotency_key,
                attended: from_view && call.args.get("attended") == Some(&Value::Bool(true)),
            };
            // External agents acting through the app keep their identity; otherwise the calling app.
            let actor = match &call.actor {
                Actor::External { .. } | Actor::Agent { .. } => call.actor.clone(),
                _ => Actor::App { app_id: call.app_id.clone().unwrap_or_default() },
            };
            let terms = dispatch::CallTerms::of(&call.args);
            let resp = Box::pin(dispatch::invoke_from_app(state, actor, req, terms, app)).await?;
            Ok(CapOutput::Json(serde_json::to_value(resp).map_err(|e| MiniError::internal(e.to_string()))?))
        }
        "list" => {
            let actions = if call.args.get("connect").and_then(|v| v.as_bool()) == Some(true) {
                crate::env::list_actions_with_connect(state, &call.context)?
            } else {
                let named = |key: &str| call.args.get(key).and_then(Value::as_array).map(|l| l.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(",")).filter(|l| !l.is_empty());
                let (ids, apps) = (named("ids"), named("apps"));
                crate::env::list_actions(state, &call.context, crate::env::Wanted { ids: ids.as_deref(), apps: apps.as_deref() })?
            };
            Ok(CapOutput::Json(json!({ "actions": crate::app_limits::marked(state, &actions)? })))
        }
        "wait" => {
            // Same as GET /api/v1/requests/{id}/wait, for workers (no HTTP).
            let id = own_request(state, &call)?.id;
            let timeout = call.args.get("timeoutMs").and_then(|v| v.as_u64()).unwrap_or(30_000);
            let r = dispatch::wait_request(state, &id, timeout).await?;
            Ok(CapOutput::Json(serde_json::to_value(r).map_err(|e| MiniError::internal(e.to_string()))?))
        }
        // The caller no longer needs an answer: the request leaves the person's list, unless it was answered first.
        "withdraw" => {
            let id = own_request(state, &call)?.id;
            dispatch::withdraw_request(state, &id);
            Ok(CapOutput::Json(json!({ "status": dispatch::get_request(state, &id)?.status })))
        }
        // Skills (CONTRACT § 3.9): names and descriptions, then one skill's text by id. No path is ever taken.
        "skillsForResume" => {
            if app.id != "dev.mini.agent" || !apps::is_first_party(app)
                || !matches!(&call.actor, Actor::App { app_id } if app_id == &app.id)
            {
                return Err(MiniError::forbidden("Only Mini Agent can check team skills for Resume."));
            }
            Ok(CapOutput::Json(crate::skills::list_fresh_team_json(state, &call.context).await?))
        }
        "skills" | "skill" => {
            let state = state.clone();
            let value = tokio::task::spawn_blocking(move || {
                if call.op == "skills" {
                    return crate::skills::list_json(&state, &call.context);
                }
                let id = call.args
                    .get("id")
                    .or_else(|| call.args.get("name"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| MiniError::invalid("id is required"))?;
                crate::skills::read_json(&state, &call.context, id)
            })
            .await
            .map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(value))
        }
        // How one of the caller's own keyed calls went (receipts.rs), asked without sending it again: a run that goes on
        // after Mini was closed learns whether the call it was cut off in had run.
        "outcome" => {
            let key = invoke_key_arg(&call.args)?.ok_or_else(|| MiniError::invalid("idempotencyKey is required"))?;
            crate::receipts::validate_key(&key)?;
            let task = call.args.get("task").and_then(|v| v.as_str());
            let actor = dispatch::effective_actor(state, call.actor.clone(), task, Some(app))?;
            Ok(CapOutput::Json(crate::receipts::outcome(state, &crate::receipts::caller(&actor), &key)?))
        }
        // A question inside a task (CONTRACT § 4): agent runs only; the caller waits with `wait`.
        "ask" => {
            let task = call.args.get("task").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("task is required"))?;
            let actor = dispatch::effective_actor(state, call.actor.clone(), Some(task), Some(app))?;
            let r = dispatch::ask_question(state, &actor, &call.args)?;
            Ok(CapOutput::Json(json!({ "request": r.id, "expiresAt": r.expires_at })))
        }
        // Several changes shown as one list, with one yes for all of them (CONTRACT § 4.3, together.rs): agent runs only.
        "together" => {
            let task = call.args.get("task").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("task is required"))?;
            let actor = dispatch::effective_actor(state, call.actor.clone(), Some(task), Some(app))?;
            let named: Option<Context> = call.args.get("context").filter(|c| !c.is_null()).map(|c| serde_json::from_value(c.clone())).transpose().map_err(|_| MiniError::invalid("context must name a workspace"))?;
            Ok(CapOutput::Json(crate::together::propose(state, &actor, app, &call.args, named.as_ref().or(Some(&call.context)))?))
        }
        "endTask" => {
            let task = call.args.get("task").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("task is required"))?;
            dispatch::end_task(state, &call.actor, task)?;
            Ok(CapOutput::Json(json!({})))
        }
        // Stain (TRUST-HOST.md Part 2): which of the app's chats its own run belongs to, so the run starts with what the
        // host kept for that chat's earlier runs (stain_origins.rs `link_chat`). Only the app's own, live run; the app is the
        // one the host verified from the token and the workspace is the call's own, so no caller can name another app's chat.
        "stainChat" => {
            let task = call.args.get("task").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("task is required"))?;
            let chat = match call.args.get("chat") {
                None | Some(Value::Null) => None,
                Some(Value::String(c)) => Some(c.clone()),
                Some(_) => return Err(MiniError::invalid("chat must be a string or null.").with_detail(json!({ "reason": "bad_chat" }))),
            };
            let actor = dispatch::effective_actor(state, call.actor.clone(), Some(task), Some(app))?;
            let mine = matches!(&actor, Actor::Agent { run_id, app_id } if run_id == task && app_id == &app.id);
            if !mine {
                return Err(MiniError::forbidden("Only the app's own agent run can name its chat."));
            }
            dispatch::claim_task(state, &actor, task);
            if state.task_owners.lock().unwrap().get(task).map(String::as_str) != Some(format!("app:{}", app.id).as_str()) {
                return Err(MiniError::forbidden("That task belongs to another app or agent."));
            }
            // A run that ended can still leave its chat (a later run then takes in nothing from it), never join one.
            if chat.is_some() && state.ended_tasks.lock().unwrap().contains(task) {
                return Err(MiniError::new(ErrorCode::Conflict, "That run has ended.").with_detail(json!({ "reason": "task_ended" })));
            }
            let state = state.clone();
            let space = call.context.workspace.clone();
            let out = tokio::task::spawn_blocking(move || crate::stain_origins::link_chat(&state, &actor, &space, chat.as_deref()))
                .await
                .map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(out))
        }
        // Earned leash (TRUST-HOST.md Part 4): the app's Replay rewound steps of one of its runs. Only that app's own calls
        // are read, and the host takes which line approved each step from its own activity rows.
        "rewound" => {
            let body: crate::leash::RewoundBody =
                serde_json::from_value(call.args.clone()).map_err(|_| MiniError::invalid("task is required").with_detail(json!({ "reason": "bad_task" })))?;
            let state = state.clone();
            let app_id = app.id.clone();
            let out = tokio::task::spawn_blocking(move || crate::leash::rewound(&state, &body, Some(&app_id))).await.map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(serde_json::to_value(out).map_err(|e| MiniError::internal(e.to_string()))?))
        }
        // Stain (TRUST-HOST.md Part 2): what the person vouched for on the app's own pending stained request, from its card.
        "vouched" => {
            let state = state.clone();
            let (app_id, args) = (app.id.clone(), call.args.clone());
            let out = tokio::task::spawn_blocking(move || crate::trust::vouch_on_request(&state, &app_id, &args)).await.map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(out))
        }
        // Stain (TRUST-HOST.md Part 2): is this address, carried in the app's own pending stained request, the person's own?
        "own" => {
            let state = state.clone();
            let (app_id, args) = (app.id.clone(), call.args.clone());
            let out = tokio::task::spawn_blocking(move || crate::trust::own_on_request(&state, &app_id, &args)).await.map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(out))
        }
        // Stain (TRUST-HOST.md Part 2): the person swapped an address a page gave the app's own pending stained request for one
        // they trust, on its card. The request's input, card and input hash are rewritten; it still asks.
        "swap" => {
            let state = state.clone();
            let (app_id, args) = (app.id.clone(), call.args.clone());
            let out = tokio::task::spawn_blocking(move || crate::trust::swap_on_request(&state, &app_id, &args)).await.map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(out))
        }
        // Stain (TRUST-HOST.md Part 2): Undo on the card for the swaps on the app's own pending stained request. The request's
        // input, card and input hash go back to the call as it was asked; it still asks.
        "unswap" => {
            let state = state.clone();
            let (app_id, args) = (app.id.clone(), call.args.clone());
            let out = tokio::task::spawn_blocking(move || crate::trust::unswap_on_request(&state, &app_id, &args)).await.map_err(|e| MiniError::internal(e.to_string()))??;
            Ok(CapOutput::Json(out))
        }
        other => Err(MiniError::not_found(format!("actions.invoke has no operation {other}."))),
    }
}

fn shell_views(
    state: &S,
    app: &mini_contract::InstalledApp,
    call: CapCall,
    relay_session: Option<&str>,
) -> MiniResult<CapOutput> {
    let target = call.args.get("appId").and_then(|v| v.as_str()).unwrap_or(&app.id).to_string();
    if target != app.id {
        // Other apps' views need an explicit (non-automatic) grant.
        let explicit = state.store.grants_for(&app.id, "shell.views")?.iter().any(|g| g.decision == mini_contract::RuleDecision::Allow);
        if !explicit {
            if app.manifest.declares("shell.views").is_some() {
                return Err(dispatch::not_allowed(app, "shell.views"));
            }
            return Err(MiniError::new(ErrorCode::CapabilityNotGranted, "Apps can only open their own views."));
        }
    }
    match call.op.as_str() {
        "open" => {
            let view = open_view_in(state, &call.context, &target, &call.args, &call.actor, relay_session)?;
            Ok(CapOutput::Json(view))
        }
        "openHere" => Ok(CapOutput::Json(open_view_here(state, &call.context, &target, &call.args, &call.actor, relay_session)?)),
        "move" | "close" => {
            let instance = call.args.get("instance").and_then(|v| v.as_str()).ok_or_else(|| MiniError::invalid("instance is required"))?;
            let mut payload = json!({ "appId": target, "instance": instance, "slot": call.args.get("slot") });
            if let Some(sid) = relay_session.filter(|s| !s.is_empty()) {
                payload["relaySession"] = json!(sid);
            }
            state.emit(Event::new(&format!("view.{}", call.op), payload));
            Ok(CapOutput::Json(json!({})))
        }
        other => Err(MiniError::not_found(format!("shell.views has no operation {other}."))),
    }
}

/// Open an exact pane only if the caller and receiving shell are still in the same context.
fn open_view_here(
    state: &S,
    ctx: &Context,
    app_id: &str,
    args: &Value,
    by: &Actor,
    relay_session: Option<&str>,
) -> MiniResult<Value> {
    if !matches!(by, Actor::App { .. }) || args.get("context").is_some() || args.get("params").is_some() {
        return Err(MiniError::forbidden("This open is only for an app's current context."));
    }
    let expected: Context = serde_json::from_value(args.get("expectedContext").cloned().unwrap_or(Value::Null))
        .map_err(|_| MiniError::invalid("An exact expected context is required."))?;
    if &expected != ctx || dispatch::known_context(state, ctx)?.as_ref() != Some(ctx) {
        return Err(MiniError::forbidden("The workspace or project changed before opening the view."));
    }
    let view_id = args.get("viewId").and_then(Value::as_str).filter(|id| !id.is_empty())
        .ok_or_else(|| MiniError::invalid("An exact viewId is required."))?;
    let app = apps::visible_app(state, ctx, app_id)?
        .filter(|app| app.enabled)
        .ok_or_else(|| MiniError::not_found("That app is not available here."))?;
    if !app.manifest.views.iter().any(|v| v.id == view_id && v.slots.iter().any(|slot| slot == "pane")) {
        return Err(MiniError::not_found("That exact pane is not available here."));
    }
    apps::migrate::check_open(state, &app)?;
    let mut payload = json!({
        "appId": app.id, "viewId": view_id, "slot": "pane",
        "context": ctx, "sha256": app.sha256, "installedAt": app.installed_at,
    });
    if let Some(sid) = relay_session.filter(|s| !s.is_empty()) {
        payload["relaySession"] = json!(sid);
    }
    state.emit(Event::new(OPEN_HERE_EVENT, payload.clone()));
    Ok(payload)
}

/// Validate and emit `view.open`.
/// Core pages the shell can open for `appId: "core"` (settings may carry a sub-route, e.g. `settings/accounts`).
const CORE_PAGES: [&str; 11] = ["commands", "settings", "library", "requests", "activity", "onboarding", "map", "progress", "reminders", "vault", "widgets"];

/// The context a `view.open` targets (`args.context`, CONTRACT § 5 `openView`). Without one it is the caller's context.
/// With one it must be a workspace the person has: a local workspace, or an account/org/workspace/project from the
/// cached account tree. A portal workspace may be named bare (`ws_2` with `account`) or prefixed (`acct_1/ws_2`).
/// A project the cached tree does not list yet (made a moment ago) falls back to its workspace; anything else unknown
/// is refused, so an app can never move the person into a context they do not have.
pub fn target_context(state: &S, ctx: &Context, args: &Value) -> MiniResult<Option<Context>> {
    let Some(raw) = args.get("context").filter(|v| !v.is_null()) else { return Ok(None) };
    let bad = || MiniError::invalid("context must be an object with a workspace.");
    let mut want: Context = serde_json::from_value(raw.clone()).map_err(|_| bad())?;
    want.workspace = want.workspace.trim().to_string();
    if want.workspace.is_empty() || want.workspace.len() > 400 {
        return Err(bad());
    }
    for v in [&mut want.account, &mut want.org, &mut want.project] {
        if v.as_deref().is_some_and(|x| x.trim().is_empty()) {
            *v = None;
        }
    }
    if let Some(acct) = &want.account {
        if !mini_contract::is_personal_workspace_id(&want.workspace) && !want.workspace.starts_with(&format!("{acct}/")) {
            let bare = want.workspace.rsplit('/').next().unwrap_or_default().to_string();
            want.workspace = format!("{acct}/{bare}");
        }
    }
    if let Some(k) = dispatch::known_context(state, &want)? {
        return Ok(Some(k));
    }
    if want.project.is_some() {
        let ws_only = Context { project: None, ..want.clone() };
        if let Some(k) = dispatch::known_context(state, &ws_only)? {
            return Ok(Some(k));
        }
    }
    if want == *ctx {
        return Ok(Some(ctx.clone()));
    }
    Err(MiniError::not_found("That workspace is not one of yours."))
}

pub fn open_view(state: &S, ctx: &Context, app_id: &str, args: &Value, by: &Actor) -> MiniResult<Value> {
    open_view_in(state, ctx, app_id, args, by, None)
}

pub fn open_view_in(
    state: &S,
    ctx: &Context,
    app_id: &str,
    args: &Value,
    by: &Actor,
    relay_session: Option<&str>,
) -> MiniResult<Value> {
    // A cross-context open is checked against the target context: the app must be there, not where the person is now.
    let target = target_context(state, ctx, args)?;
    let ctx = target.as_ref().unwrap_or(ctx);
    let instance = match args.get("instance") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.len() > 128 || trimmed.chars().any(char::is_control) {
                return Err(MiniError::invalid("instance must be 1 to 128 printable characters."));
            }
            Some(trimmed.to_string())
        }
        Some(_) => return Err(MiniError::invalid("instance must be a string.")),
    };
    let new_instance = match args.get("newInstance") {
        None | Some(Value::Null) => None,
        Some(Value::Bool(b)) => Some(*b),
        Some(_) => return Err(MiniError::invalid("newInstance must be a boolean.")),
    };
    let with_options = |mut payload: Value| {
        if let Some(t) = &target {
            payload["context"] = serde_json::to_value(t).unwrap_or(Value::Null);
        }
        if let Some(inst) = &instance {
            payload["instance"] = json!(inst);
        }
        if let Some(ni) = new_instance {
            payload["newInstance"] = json!(ni);
        }
        if let Some(sid) = relay_session.filter(|s| !s.is_empty()) {
            payload["relaySession"] = json!(sid);
        }
        payload
    };
    if app_id == "core" {
        let view_id = args.get("viewId").or_else(|| args.get("view")).and_then(|v| v.as_str()).unwrap_or("library").to_string();
        let page = view_id.split('/').next().unwrap_or_default();
        if !CORE_PAGES.contains(&page) {
            return Err(MiniError::not_found(format!("Mini has no page {view_id}.")));
        }
        let core_slot = match args.get("slot") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if matches!(s.as_str(), "full-page" | "pane" | "dock" | "sidebar-panel" | "window") => Some(s.clone()),
            Some(Value::String(s)) => return Err(MiniError::invalid(format!("View {view_id} cannot be shown in {s}."))),
            Some(_) => return Err(MiniError::invalid("slot must be a string.")),
        };
        let mut payload = with_options(json!({
            "appId": "core",
            "viewId": view_id,
            "params": args.get("params").cloned().unwrap_or(Value::Null),
            "by": by,
        }));
        if let Some(slot) = core_slot {
            payload["slot"] = json!(slot);
        }
        state.emit(Event::new("view.open", payload.clone()));
        return Ok(payload);
    }
    let app = apps::visible_app(state, ctx, app_id)?.ok_or_else(|| MiniError::not_found("That app is not installed here."))?;
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    apps::migrate::check_open(state, &app)?;
    let view_id = args
        .get("viewId")
        .or_else(|| args.get("view"))
        .and_then(|v| v.as_str())
        .map(String::from)
        .or_else(|| app.manifest.views.first().map(|v| v.id.clone()))
        .ok_or_else(|| MiniError::invalid("This app has no views."))?;
    let view = app
        .manifest
        .views
        .iter()
        .find(|v| v.id == view_id)
        .ok_or_else(|| MiniError::not_found(format!("{} has no view {view_id}.", app.manifest.name)))?;
    let slot = match args.get("slot").and_then(|v| v.as_str()) {
        Some(s) => {
            if s != "window" && !view.slots.iter().any(|x| x == s) {
                return Err(MiniError::invalid(format!("View {view_id} cannot be shown in {s}.")));
            }
            s.to_string()
        }
        None => view.default.clone().or_else(|| view.slots.first().cloned()).unwrap_or_else(|| "pane".into()),
    };
    let payload = with_options(json!({
        "appId": app.id,
        "version": app.version,
        "viewId": view_id,
        "slot": slot,
        "params": args.get("params").cloned().unwrap_or(Value::Null),
        "by": by,
    }));
    state.emit(Event::new("view.open", payload.clone()));
    Ok(payload)
}

fn activity_read(state: &S, call: CapCall) -> MiniResult<CapOutput> {
    if call.op != "list" {
        return Err(MiniError::not_found(format!("activity.read has no operation {}.", call.op)));
    }
    let a = &call.args;
    let q = mini_store::ActivityQuery {
        actor_kind: a.get("actor").and_then(|v| v.as_str()).map(Into::into),
        app_id: a.get("app").and_then(|v| v.as_str()).map(Into::into),
        q: a.get("q").and_then(|v| v.as_str()).map(Into::into),
        since: a.get("since").and_then(|v| v.as_i64()),
        before: a.get("before").and_then(|v| v.as_i64()),
        limit: a.get("limit").and_then(|v| v.as_u64()).unwrap_or(100) as usize,
        ..Default::default()
    };
    let items = state.store.activity_query(&q)?;
    Ok(CapOutput::Json(json!({ "items": items })))
}

/// `skills.write` (CONTRACT § 3.9): `check` says whether the caller may save; `save` creates one profile skill; `update`
/// changes one (or makes a personal copy of a bundled one); `reset` removes that copy; `remove` takes away a skill
/// the person saved. `call_in`
/// has already refused every caller but the first-party Agent's own window ([`crate::skills::check_caller_context`]), so
/// the Save click is the consent. The dispatcher logs only agentic callers, so the save is logged here.
async fn skills_write(state: &S, app: &InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    if !matches!(call.op.as_str(), "check" | "save" | "update" | "reset" | "remove") {
        return Err(MiniError::not_found(format!("skills.write has no operation {}.", call.op)));
    }
    let (state, app) = (state.clone(), app.clone());
    let value = tokio::task::spawn_blocking(move || {
        let action = format!("cap:skills.write.{}", call.op);
        let log = |summary: String, result: &str, detail: Value| {
            state.log(&call.actor, Some(&app.id), "capability.call", Some(&action), summary, result, detail, task_of(&call.actor), Some(&call.context));
        };
        if call.op == "check" {
            return Ok(json!({ "ok": true }));
        }
        let name = call.args.get("name").and_then(Value::as_str).unwrap_or_default();
        let shown = crate::skills::one_line(name, 64);
        let text = |key: &str| call.args.get(key).and_then(Value::as_str).ok_or_else(|| MiniError::invalid(format!("{key} is required")));
        let done = match call.op.as_str() {
            "reset" => crate::skills::reset(&state, &call.context, name),
            "remove" => crate::skills::remove(&state, name),
            op => text("description").and_then(|d| {
                text("body").and_then(|b| if op == "update" { crate::skills::update(&state, &call.context, name, d, b, call.args.get("was").and_then(Value::as_str)) } else { crate::skills::save(&state, &call.context, name, d, b) })
            }),
        };
        match (&done, call.op.as_str()) {
            (Ok(v), "save") => log(format!("Saved the skill {shown}"), "ok", json!({ "id": v["id"], "bytes": v["bytes"] })),
            (Ok(v), "update") if v["copied"] == true => log(format!("Made your own copy of the skill {shown}"), "ok", json!({ "id": v["id"], "bytes": v["bytes"] })),
            (Ok(v), "update") => log(format!("Changed the skill {shown}"), "ok", json!({ "id": v["id"], "bytes": v["bytes"] })),
            (Ok(_), "remove") => log(format!("Removed the skill {shown}"), "ok", json!({ "name": shown })),
            (Ok(v), _) if v["reset"] == true => log(format!("Went back to the built-in skill {shown}"), "ok", json!({ "name": v["name"] })),
            (Ok(_), _) => {}
            (Err(e), "save") => log(format!("Could not save the skill {shown}"), "error", json!({ "error": e })),
            (Err(e), "update") => log(format!("Could not change the skill {shown}"), "error", json!({ "error": e })),
            (Err(e), "remove") => log(format!("Could not remove the skill {shown}"), "error", json!({ "error": e })),
            (Err(e), _) => log(format!("Could not go back to the built-in skill {shown}"), "error", json!({ "error": e })),
        }
        done
    })
    .await
    .map_err(|e| MiniError::internal(e.to_string()))??;
    Ok(CapOutput::Json(value))
}

/// The login's site as a bare lower-case host (`https://Example.com/login` and `example.com` both give `example.com`).
fn site_host(site: &str) -> String {
    let s = site.trim().to_ascii_lowercase();
    let s = s.split_once("://").map(|(_, r)| r).unwrap_or(&s);
    let s = s.split(['/', '?', '#']).next().unwrap_or("");
    let s = s.rsplit_once('@').map(|(_, h)| h).unwrap_or(s);
    s.split(':').next().unwrap_or("").to_string()
}

/// `vault/fill {webviewId, itemId, requestId, host}`: answer a page's HTTP-auth prompt with a stored login
/// (CONTRACT § 3). The host reads the login and calls `host.webview/answerAuth` itself as `Actor::System`
/// (naming the app that owns the page, as `fillCredentials` does), so the app never sees the password.
async fn vault_answer_auth(state: &S, app: &mini_contract::InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    let arg = |k: &str| call.args.get(k).and_then(|v| v.as_str()).filter(|v| !v.is_empty()).ok_or_else(|| MiniError::invalid(format!("{k} is required")));
    let (webview, item, request, host) = (arg("webviewId")?.to_string(), arg("itemId")?.to_string(), arg("requestId")?.to_string(), arg("host")?.to_ascii_lowercase());
    let vault = state.vault()?.clone();
    let (username, password, title) = {
        let (item, host) = (item.clone(), host.clone());
        tokio::task::spawn_blocking(move || -> MiniResult<(String, String, String)> {
            let meta = vault.list(None)?.into_iter().find(|m| m["id"].as_str() == Some(item.as_str())).ok_or_else(|| MiniError::not_found("No such vault item."))?;
            if meta["kind"].as_str() != Some("login") {
                return Err(MiniError::invalid("Only logins can answer a sign-in prompt."));
            }
            let site = site_host(meta["site"].as_str().unwrap_or_default());
            if site.is_empty() || !(host == site || host.ends_with(&format!(".{site}"))) {
                return Err(MiniError::forbidden("That login is for a different site than the one asking.").with_detail(json!({ "reason": "site_mismatch" })));
            }
            Ok((vault.secret(&item, "username")?, vault.secret(&item, "password")?, meta["title"].as_str().or(meta["name"].as_str()).unwrap_or_default().to_string()))
        })
        .await
        .map_err(|e| MiniError::internal(e.to_string()))??
    };
    let args = json!({ "id": webview, "requestId": request, "username": username, "password": password, "appId": app.id });
    call.env.cap(Actor::System, app.id.clone(), call.context.clone(), "host.webview".into(), "answerAuth".into(), args).await?;
    state.log(&call.actor, Some(&app.id), "vault.auth_filled", None, format!("Filled {title} for {host}"), "ok", json!({ "item": item, "host": host }), None, Some(&call.context));
    Ok(CapOutput::Json(json!({ "ok": true })))
}

/// `notify/sessions {sessions: [{id, title, status?, viewId?, params?}]}`: the app says which sessions (chats, runs, anything with a
/// view to reopen) it has right now. The list replaces the app's earlier one; `[]` clears it. `GET /api/v1/sessions` lists them next to
/// the terminals, and `sessions.changed` fires (CONTRACT § 3.8, CR HF3).
/// `notify/dnd {}` → `{on, until}`: whether Mini's Do Not Disturb is on now, and when it ends if it was set to end (CR RH4).
/// The same reader as the top-bar alerts and native notifications ([`crate::proactive::dnd_active`]), so an app that holds its
/// own alerts back while the person is not to be disturbed agrees with Mini. `until` is null when Do Not Disturb is off, or on
/// with no end. `outside` says whether this app's notices show outside Mini's window at all (Settings > Notifications, for this
/// app), so an app that promises to tell the person something can say where; null where there is no desktop to show them on.
/// Nothing else about the person's settings is read.
fn notify_dnd(state: &S, app: &mini_contract::InstalledApp) -> MiniResult<CapOutput> {
    let now = now_ms();
    let on = crate::proactive::dnd_active(state, now);
    let until = state.store.setting_get(crate::proactive::SETTING_DND_UNTIL).ok().flatten().and_then(|v| v.as_i64()).filter(|t| on && *t > now);
    let enabled = state.store.setting_get(crate::proactive::SETTING_DND).ok().flatten().and_then(|v| v.as_bool()) == Some(true);
    // Switched on with no end: `dnd.enabled` wins over an older `dnd.until`, so there is no end to report.
    let until = if enabled { None } else { until };
    Ok(CapOutput::Json(json!({ "on": on, "until": until, "outside": crate::delivery::shows_outside(state, &app.id) })))
}

fn notify_sessions(state: &S, app: &mini_contract::InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    const MAX_SESSIONS: usize = 50;
    let rows = call.args.get("sessions").and_then(|v| v.as_array()).ok_or_else(|| MiniError::invalid("sessions must be a list."))?;
    if rows.len() > MAX_SESSIONS {
        return Err(MiniError::invalid(format!("An app can publish at most {MAX_SESSIONS} sessions.")));
    }
    let text = |row: &Value, k: &str, max: usize| -> MiniResult<Option<String>> {
        match row.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if !s.trim().is_empty() && s.chars().count() <= max => Ok(Some(s.trim().to_string())),
            _ => Err(MiniError::invalid(format!("A session's {k} must be 1 to {max} characters."))),
        }
    };
    let mut out: Vec<Value> = Vec::new();
    for row in rows {
        let id = text(row, "id", 100)?.ok_or_else(|| MiniError::invalid("Every session needs an id."))?;
        if out.iter().any(|r| r["id"] == json!(id)) {
            return Err(MiniError::invalid(format!("Session {id} is listed twice.")));
        }
        let title = text(row, "title", 120)?.ok_or_else(|| MiniError::invalid("Every session needs a title."))?;
        let status = text(row, "status", 20)?.unwrap_or_else(|| "running".into());
        if !matches!(status.as_str(), "running" | "background" | "idle") {
            return Err(MiniError::invalid("A session's status is running, background or idle."));
        }
        let mut item = json!({ "appId": app.id, "id": id, "title": title, "status": status, "kind": "session", "startedAt": row.get("startedAt").and_then(|v| v.as_i64()).unwrap_or_else(now_ms) });
        if let Some(v) = text(row, "viewId", 60)? {
            item["viewId"] = json!(v);
        }
        if let Some(p) = row.get("params").filter(|p| !p.is_null()) {
            if serde_json::to_vec(p).map(|b| b.len()).unwrap_or(usize::MAX) > 4096 {
                return Err(MiniError::invalid("A session's params can be at most 4 KB."));
            }
            item["params"] = p.clone();
        }
        out.push(item);
    }
    let count = out.len();
    let changed = {
        let mut all = state.app_sessions.lock().unwrap();
        let before = all.get(&app.id).cloned().unwrap_or_default();
        let same = before.len() == out.len() && before.iter().zip(&out).all(|(a, b)| a["id"] == b["id"] && a["title"] == b["title"] && a["status"] == b["status"] && a["viewId"] == b["viewId"] && a["params"] == b["params"]);
        if out.is_empty() {
            all.remove(&app.id);
        } else if !same {
            all.insert(app.id.clone(), out);
        } else {
            // Nothing changed: keep the original start times and stay quiet.
        }
        !same
    };
    if changed {
        state.emit(Event::new("sessions.changed", json!({ "appId": app.id })));
    }
    Ok(CapOutput::Json(json!({ "count": count })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::HostBuilder;
    use std::time::Duration;

    #[test]
    fn only_an_open_view_on_this_computer_may_open_a_port() {
        let app = |id: &str| Actor::App { app_id: id.into() };
        let why = |actor: Actor, remote, view| refuse_listen(&actor, "a.b.c", remote, view).err().map(|e| e.detail.unwrap()["reason"].as_str().unwrap().to_string());
        assert_eq!(why(app("a.b.c"), false, true), None);
        // A worker, a routine or anything else with no view behind it.
        assert_eq!(why(app("a.b.c"), false, false).as_deref(), Some("background"));
        assert_eq!(why(app("a.b.c"), true, true).as_deref(), Some("remote"));
        for actor in [Actor::Agent { run_id: "r".into(), app_id: "a.b.c".into() }, Actor::Agent { run_id: "r".into(), app_id: "dev.mini.agent".into() }, Actor::External { agent_id: "x".into(), name: "X".into() }, Actor::User, Actor::System, app("d.e.f")] {
            assert_eq!(why(actor.clone(), false, true).as_deref(), Some("agent"), "{actor:?}");
        }
    }

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let st = &host.state;
        st.store
            .workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 })
            .unwrap();
        st.store
            .account_upsert(&mini_store::AccountRow {
                id: "acct_1".into(),
                portal_url: "https://portal.example".into(),
                user: json!({ "id": "u_1", "email": "a@example.com", "name": "A" }),
                me: json!({ "orgs": [{ "id": "org_b", "name": "B", "role": "member", "workspaces": [
                    { "id": "ws_b", "name": "Team B", "role": "member", "projects": [{ "id": "prj_1", "name": "Launch", "role": "member" }] }
                ] }] }),
                status: "online".into(),
                token_item: None,
                created_at: 1,
                updated_at: 1,
            })
            .unwrap();
        (dir, host)
    }

    fn here() -> Context {
        Context { workspace: "local:ws_home".into(), ..Default::default() }
    }

    #[test]
    fn an_agentic_capability_yields_for_its_audit_write_and_replies_after_it() {
        use std::future::Future;
        use std::task::Waker;

        let (_d, h) = host();
        let app = InstalledApp {
            id: "dev.test.audit".into(),
            version: "1.0.0".into(),
            manifest: dispatch::blank_manifest().into(),
            scope: Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: String::new(),
            installed_at: 0,
            dir: Default::default(),
        };
        h.state.store.app_upsert(&app).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .max_blocking_threads(1)
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let (release, held) = std::sync::mpsc::channel();
            let (started, ready) = tokio::sync::oneshot::channel();
            let blocker = tokio::task::spawn_blocking(move || {
                let _ = started.send(());
                let _ = held.recv();
            });
            ready.await.unwrap();

            let actor = Actor::External { agent_id: "ag".into(), name: "Agent".into() };
            let mut events = h.state.events.subscribe();
            let mut pending = std::pin::pin!(call(
                &h.state,
                actor.clone(),
                app.id.clone(),
                Some(here()),
                "shell.views",
                "close",
                json!({ "instance": "view_1" }),
            ));
            let first = pending.as_mut().poll(&mut std::task::Context::from_waker(Waker::noop()));
            release.send(()).unwrap();
            blocker.await.unwrap();
            assert!(first.is_pending(), "the synchronous capability must yield for its audit write");
            assert!(matches!(pending.await, Ok(CapOutput::Json(v)) if v == json!({})));

            let query = mini_store::ActivityQuery {
                app_id: Some(app.id),
                limit: 10,
                ..Default::default()
            };
            let rows = h.state.store.activity_query(&query).unwrap();
            assert_eq!(rows.len(), 1);
            let row = &rows[0];
            assert_eq!(row.actor, actor);
            assert_eq!(row.kind, "capability.call");
            assert_eq!(row.action.as_deref(), Some("cap:shell.views.close"));
            assert_eq!(row.result, "ok");
            assert_eq!(row.context.as_ref(), Some(&here()));
            assert_eq!(events.try_recv().unwrap().kind, "view.close");
            let event = events.try_recv().unwrap();
            assert_eq!(event.kind, "activity.appended");
            assert_eq!(event.payload["activity"]["id"], row.id);
        });
    }

    #[test]
    fn capability_skill_reads_yield_to_the_blocking_pool() {
        use std::future::Future;
        use std::task::Waker;

        let (_dir, h) = host();
        let path = h.state.profile.join("skills/triage");
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(
            path.join("SKILL.md"),
            "---\nname: triage\ndescription: Triage\n---\nSort by sender.",
        )
        .unwrap();
        let app = InstalledApp {
            id: "dev.test.skills".into(),
            version: "1.0.0".into(),
            manifest: dispatch::blank_manifest().into(),
            scope: Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: String::new(),
            installed_at: 0,
            dir: Default::default(),
        };
        tokio::runtime::Builder::new_current_thread()
            .max_blocking_threads(1)
            .enable_all()
            .build()
            .unwrap()
            .block_on(async {
                for (op, args) in [("skills", json!({})), ("skill", json!({ "name": "triage" }))] {
                    let (release, held) = std::sync::mpsc::channel::<()>();
                    let (started, ready) = tokio::sync::oneshot::channel();
                    let blocker = tokio::task::spawn_blocking(move || {
                        let _ = started.send(());
                        let _ = held.recv();
                    });
                    ready.await.unwrap();
                    let call = CapCall {
                        actor: Actor::App { app_id: app.id.clone() },
                        app_id: Some(app.id.clone()),
                        context: here(),
                        op: op.into(),
                        args,
                        constraints: json!({}),
                        env: crate::env::host_env(&h.state),
                    };
                    let mut pending = std::pin::pin!(actions_invoke(&h.state, &app, call, false));
                    let first = pending
                        .as_mut()
                        .poll(&mut std::task::Context::from_waker(Waker::noop()));
                    drop(release);
                    blocker.await.unwrap();
                    assert!(first.is_pending(), "{op} must yield before reading skills");
                    let Ok(CapOutput::Json(value)) = pending.await else {
                        panic!("{op} must return a skill response");
                    };
                    if op == "skills" {
                        assert_eq!(value["skills"][0]["id"], "profile:triage");
                    } else {
                        assert_eq!(value["body"], "Sort by sender.");
                    }
                }
            });
    }

    #[test]
    fn a_caller_learns_how_its_own_call_went_without_sending_it_again() {
        use crate::receipts;
        let (_dir, h) = host();
        let app = |id: &str| InstalledApp {
            id: id.into(),
            version: "1.0.0".into(),
            manifest: dispatch::blank_manifest().into(),
            scope: Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: String::new(),
            installed_at: 0,
            dir: Default::default(),
        };
        let ask = |id: &str, args: Value| {
            let app = app(id);
            let call = CapCall {
                actor: Actor::App { app_id: app.id.clone() },
                app_id: Some(app.id.clone()),
                context: here(),
                op: "outcome".into(),
                args,
                constraints: json!({}),
                env: crate::env::host_env(&h.state),
            };
            let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
            rt.block_on(actions_invoke(&h.state, &app, call, true)).map(|out| match out {
                CapOutput::Json(v) => v,
                _ => panic!("expected JSON"),
            })
        };
        let args = json!({ "task": "run_1", "idempotencyKey": "run_1:3:a" });
        assert_eq!(ask("dev.test.one", args.clone()).unwrap(), json!({ "state": "not_started" }));
        assert_eq!(ask("dev.test.one", json!({ "task": "run_1" })).unwrap_err().code, ErrorCode::InvalidInput);

        let me = receipts::caller(&Actor::App { app_id: "dev.test.one".into() });
        let pending = receipts::Receipt::pending("mail.send.v1", "h".into(), &here(), "inv_1", 42);
        let running = receipts::claim(&h.state, &me, "run_1:3:a", &pending).unwrap().ok().expect("the key is free");
        assert_eq!(ask("dev.test.one", args.clone()).unwrap(), json!({ "state": "running", "action": "mail.send.v1", "startedAt": 42 }));
        // Nobody else learns of it.
        assert_eq!(ask("dev.test.two", args.clone()).unwrap(), json!({ "state": "not_started" }));
        // The host that ran it went away before it could say how it ended.
        drop(running);
        assert_eq!(ask("dev.test.one", args.clone()).unwrap(), json!({ "state": "unknown", "action": "mail.send.v1", "startedAt": 42 }));
        receipts::finish(&h.state, &me, "run_1:3:a", &pending, "error", Some("timeout"));
        assert_eq!(ask("dev.test.one", args).unwrap(), json!({ "state": "done", "outcome": "error", "errorCode": "timeout", "action": "mail.send.v1", "startedAt": 42 }));
    }

    #[test]
    fn process_context_requires_known_context_and_visible_app() {
        let (_d, h) = host();
        assert_eq!(process_context(&h.state, &here(), "missing", &json!({})).unwrap(), here());
        for target in [
            json!({"workspace":"local:unknown"}),
            json!({"workspace":"acct_1/ws_b", "project":"unknown"}),
            json!({"workspace":"acct_1/ws_b", "project":"prj_1"}),
        ] {
            assert_eq!(process_context(&h.state, &here(), "missing", &json!({"context":target})).unwrap_err().code, ErrorCode::Forbidden);
        }
        assert_eq!(process_context(&h.state, &here(), "missing", &json!({"context":{"workspace":3}})).unwrap_err().code, ErrorCode::InvalidInput);
        let app = mini_contract::InstalledApp {
            id: "dev.test.process".into(), version: "1.0.0".into(), manifest: crate::dispatch::blank_manifest().into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true, required: false, source: "local".into(), sha256: String::new(), installed_at: 0, dir: Default::default(),
        };
        h.state.store.app_upsert(&app).unwrap();
        let got = process_context(&h.state, &here(), &app.id, &json!({"context":{"workspace":"acct_1/ws_b","project":"prj_1"}})).unwrap();
        assert_eq!(got.project.as_deref(), Some("prj_1"));
        assert_eq!(got.account.as_deref(), Some("acct_1"));
        assert_eq!(got.org.as_deref(), Some("org_b"));

    }

    #[test]
    fn no_context_keeps_the_callers() {
        let (_d, h) = host();
        assert_eq!(target_context(&h.state, &here(), &json!({ "viewId": "main" })).unwrap(), None);
        assert_eq!(target_context(&h.state, &here(), &json!({ "context": null })).unwrap(), None);
    }

    #[test]
    fn portal_context_resolves_bare_or_prefixed() {
        let (_d, h) = host();
        let want = Context { account: Some("acct_1".into()), org: Some("org_b".into()), workspace: "acct_1/ws_b".into(), project: Some("prj_1".into()) };
        let bare = json!({ "context": { "account": "acct_1", "org": "org_b", "workspace": "ws_b", "project": "prj_1" } });
        assert_eq!(target_context(&h.state, &here(), &bare).unwrap(), Some(want.clone()));
        let prefixed = json!({ "context": { "account": "acct_1", "workspace": "acct_1/ws_b", "project": "prj_1" } });
        assert_eq!(target_context(&h.state, &here(), &prefixed).unwrap(), Some(want));
    }

    #[test]
    fn unlisted_project_falls_back_to_its_workspace() {
        let (_d, h) = host();
        let v = json!({ "context": { "account": "acct_1", "workspace": "ws_b", "project": "prj_new" } });
        let got = target_context(&h.state, &here(), &v).unwrap().unwrap();
        assert_eq!(got.workspace, "acct_1/ws_b");
        assert_eq!(got.project, None);
    }

    #[test]
    fn unknown_or_malformed_contexts_are_refused() {
        let (_d, h) = host();
        for v in [
            json!({ "context": { "account": "acct_1", "workspace": "ws_other" } }),
            json!({ "context": { "account": "acct_9", "workspace": "ws_b" } }),
            json!({ "context": { "workspace": "local:ws_nope" } }),
            json!({ "context": { "account": "acct_1", "org": "org_x", "workspace": "ws_b" } }),
            json!({ "context": { "workspace": "" } }),
            json!({ "context": "local:ws_home" }),
            json!({ "context": { "org": "org_b" } }),
        ] {
            assert!(target_context(&h.state, &here(), &v).is_err(), "{v}");
        }
        let local = json!({ "context": { "workspace": "local:ws_home" } });
        assert_eq!(target_context(&h.state, &here(), &local).unwrap(), Some(here()));
    }

    #[test]
    fn view_open_event_carries_the_target_context() {
        let (_d, h) = host();
        let mut rx = h.state.events.subscribe();
        let args = json!({ "viewId": "library", "context": { "account": "acct_1", "workspace": "ws_b" } });
        let out = open_view(&h.state, &here(), "core", &args, &Actor::User).unwrap();
        assert_eq!(out["context"]["workspace"], "acct_1/ws_b");
        assert_eq!(out["context"]["org"], "org_b");
        let ev = rx.try_recv().unwrap();
        assert_eq!(ev.kind, "view.open");
        assert!(open_view(&h.state, &here(), "core", &json!({ "viewId": "reminders" }), &Actor::User).is_ok());
        let plain = open_view(&h.state, &here(), "core", &json!({ "viewId": "library" }), &Actor::User).unwrap();
        assert!(plain.get("context").is_none());
        assert!(open_view(&h.state, &here(), "dev.mini.teamboard", &json!({ "context": { "workspace": "local:ws_nope" } }), &Actor::User).is_err());
    }

    #[test]
    fn view_open_preserves_instance_new_instance_and_core_slot() {
        let (_d, h) = host();
        let mut rx = h.state.events.subscribe();
        let core_open = open_view(
            &h.state,
            &here(),
            "core",
            &json!({ "viewId": "settings/engine", "slot": "pane", "instance": "pane_2", "newInstance": true }),
            &Actor::User,
        )
        .unwrap();
        assert_eq!(core_open["slot"], "pane");
        assert_eq!(core_open["instance"], "pane_2");
        assert_eq!(core_open["newInstance"], true);
        let ev = rx.try_recv().unwrap();
        assert_eq!(ev.payload["instance"], "pane_2");
        assert_eq!(ev.payload["newInstance"], true);
        assert_eq!(ev.payload["slot"], "pane");

        assert!(open_view(&h.state, &here(), "core", &json!({ "viewId": "library", "instance": "" }), &Actor::User).is_err());
        assert!(open_view(&h.state, &here(), "core", &json!({ "viewId": "library", "newInstance": "yes" }), &Actor::User).is_err());
        assert!(open_view(&h.state, &here(), "core", &json!({ "viewId": "library", "slot": "bogus" }), &Actor::User).is_err());
    }

    /// The Vault app as installed from the bundled catalogue (the only way it counts as first party).
    fn bundled_vault() -> mini_contract::InstalledApp {
        let pkg = crate::apps::parse_package(crate::apps::local_package_bytes(FIRST_PARTY_VAULT_ID).unwrap()).unwrap();
        mini_contract::InstalledApp {
            id: pkg.manifest.id.clone(), version: pkg.manifest.version.clone(), manifest: pkg.manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true, required: false, source: "local".into(), sha256: pkg.sha256, installed_at: 0, dir: Default::default(),
        }
    }

    fn as_app(app: &mini_contract::InstalledApp) -> Actor {
        Actor::App { app_id: app.id.clone() }
    }

    #[test]
    fn vault_exemption_is_only_for_the_bundled_vault_managing_items() {
        let vault = bundled_vault();
        for op in VAULT_MANAGES {
            assert!(vault_manages_own_items(&as_app(&vault), &vault, op), "{op}");
        }
        // Not management of items: a secret handed to a web page, and `use`.
        for op in ["fill", "use", "generatePassword"] {
            assert!(!vault_manages_own_items(&as_app(&vault), &vault, op), "{op}");
        }
        // Same id and bytes, but not installed from Mini: a developer link, a file, a portal.
        for source in ["dev", "file", "portal:acct_1"] {
            let other = mini_contract::InstalledApp { source: source.into(), ..bundled_vault() };
            assert!(!vault_manages_own_items(&as_app(&other), &other, "list"), "{source}");
        }
        // Same id, claims `local`, but the package is not one baked into the binary.
        let forged = mini_contract::InstalledApp { sha256: "0".repeat(64), ..bundled_vault() };
        assert!(!vault_manages_own_items(&as_app(&forged), &forged, "list"));
        // Any other app, even a first-party one with a real bundled package.
        let notes = crate::apps::parse_package(crate::apps::local_package_bytes("dev.mini.notes").unwrap()).unwrap();
        let notes = mini_contract::InstalledApp { id: notes.manifest.id.clone(), manifest: notes.manifest.into(), sha256: notes.sha256, ..bundled_vault() };
        assert!(!vault_manages_own_items(&as_app(&notes), &notes, "list"));
        // The Vault id on another package's bytes.
        let renamed = mini_contract::InstalledApp { manifest: notes.manifest.clone(), sha256: notes.sha256.clone(), ..bundled_vault() };
        assert!(!vault_manages_own_items(&as_app(&renamed), &renamed, "list"));
        // Anyone but the app itself.
        let agent = Actor::Agent { run_id: "run_1".into(), app_id: vault.id.clone() };
        let external = Actor::External { agent_id: "x".into(), name: "x".into() };
        let other_app = Actor::App { app_id: "dev.test.other".into() };
        for actor in [agent, external, other_app, Actor::User, Actor::System] {
            assert!(!vault_manages_own_items(&actor, &vault, "list"), "{actor:?}");
        }
    }

    #[tokio::test]
    async fn bundled_vault_calls_raise_no_approval_request() {
        let (_d, h) = host();
        let vault = bundled_vault();
        for op in VAULT_MANAGES {
            let done = tokio::time::timeout(Duration::from_secs(2), vault_check(&h.state, &as_app(&vault), &vault, op, &json!({}), &here())).await;
            assert!(matches!(done, Ok(Ok(()))), "{op}: {done:?}");
        }
        assert!(h.state.store.request_list(None, 10).unwrap().is_empty());
    }

    #[tokio::test]
    async fn same_id_from_another_source_and_other_first_party_apps_are_still_asked() {
        let (_d, h) = host();
        let dev = mini_contract::InstalledApp { source: "dev".into(), ..bundled_vault() };
        let notes = crate::apps::parse_package(crate::apps::local_package_bytes("dev.mini.notes").unwrap()).unwrap();
        let notes = mini_contract::InstalledApp { id: notes.manifest.id.clone(), manifest: notes.manifest.into(), sha256: notes.sha256, ..bundled_vault() };
        for (n, app) in [&dev, &notes].into_iter().enumerate() {
            // Asking waits for the person, so the call is still pending when the timeout fires.
            let done = tokio::time::timeout(Duration::from_millis(400), vault_check(&h.state, &as_app(app), app, "list", &json!({}), &here())).await;
            assert!(done.is_err(), "{}: was not asked", app.id);
            let pending = h.state.store.request_list(None, 10).unwrap();
            assert_eq!(pending.len(), n + 1);
            assert!(pending.iter().any(|r| r.app_id.as_deref() == Some(app.id.as_str()) && r.action.as_deref() == Some("cap:vault.list")));
        }
    }

    #[tokio::test]
    async fn a_deny_rule_still_blocks_the_bundled_vault() {
        let (_d, h) = host();
        let vault = bundled_vault();
        let rule = mini_contract::Rule {
            id: "rule_deny_vault".into(), actor_kind: "app".into(), action_pattern: "cap:vault.list".into(),
            r#where: "*".into(), decision: mini_contract::RuleDecision::Deny, scope: None, source: "local".into(), created_at: 1,
            expires_at: None, created_from: None, kind: None, risk: None, constraints: None,
        };
        h.state.store.rule_insert(&rule).unwrap();
        let err = vault_check(&h.state, &as_app(&vault), &vault, "list", &json!({}), &here()).await.unwrap_err();
        assert_eq!(err.code, ErrorCode::DeniedByRule);
    }

    /// An installed app that is not the bundled Vault (so every vault call it makes is asked about).
    fn plain_app(id: &str, name: &str) -> mini_contract::InstalledApp {
        let mut manifest = crate::dispatch::blank_manifest();
        manifest.name = name.into();
        mini_contract::InstalledApp {
            id: id.into(), version: "1.0.0".into(), manifest: manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true, required: false, source: "file".into(), sha256: String::new(), installed_at: 0, dir: Default::default(),
        }
    }

    fn always_vault_grant(app_id: &str) -> mini_contract::Grant {
        mini_contract::Grant {
            id: format!("gr_always_{app_id}"), app_id: app_id.into(), capability: "vault".into(), constraints: json!({}),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            decision: mini_contract::RuleDecision::Allow, granted_by: dispatch::GRANTED_BY_REQUEST.into(), created_at: 1, expires_at: None,
        }
    }

    /// An "always allow" the person once gave an app for the vault covers reading the list, never writing a password:
    /// `saveLogin` is asked every time.
    #[tokio::test]
    async fn an_always_grant_never_covers_saving_a_login() {
        let (_d, h) = host();
        let app = plain_app("dev.test.keys", "Keys");
        h.state.store.grant_insert(&always_vault_grant(&app.id)).unwrap();
        let listed = tokio::time::timeout(Duration::from_secs(2), vault_check(&h.state, &as_app(&app), &app, "list", &json!({}), &here())).await;
        assert!(matches!(listed, Ok(Ok(()))), "the always grant still covers list: {listed:?}");
        let args = json!({ "site": "example.com", "username": "ava", "password": "pw-not-on-the-card" });
        let saved = tokio::time::timeout(Duration::from_millis(400), vault_check(&h.state, &as_app(&app), &app, "saveLogin", &args, &here())).await;
        assert!(saved.is_err(), "saveLogin went through on an always grant: {saved:?}");
        let edit = json!({ "id": "vit_a", "site": "https://elsewhere.example", "password": "pw-not-on-the-card" });
        let edited = tokio::time::timeout(Duration::from_millis(400), vault_check(&h.state, &as_app(&app), &app, "update", &edit, &here())).await;
        assert!(edited.is_err(), "update went through on an always grant: {edited:?}");
        let pending = h.state.store.request_list(None, 10).unwrap();
        let mut asked: Vec<_> = pending.iter().filter_map(|r| r.action.as_deref()).collect();
        asked.sort_unstable();
        assert_eq!(asked, ["cap:vault.saveLogin", "cap:vault.update"]);
        // The site decides where a password is filled in: the card names the new one.
        assert!(serde_json::to_string(&pending).unwrap().contains("the site it is used on, to https://elsewhere.example, its password"));
        assert!(!serde_json::to_string(&pending).unwrap().contains("pw-not-on-the-card"));
    }

    /// An "always allow" is a yes to the kind of use its card showed: the rest is asked. One that nothing explains any more is a yes to
    /// seeing the names, and an answer from an install or a no is none.
    #[tokio::test]
    async fn an_always_grant_covers_the_kind_of_use_it_was_given_for() {
        let (_d, h) = host();
        let app = plain_app("dev.test.keys", "Keys");
        h.state.store.grant_insert(&always_vault_grant(&app.id)).unwrap();
        for op in ["fill", "totpCode", "create", "delete"] {
            let used = tokio::time::timeout(Duration::from_millis(300), vault_check(&h.state, &as_app(&app), &app, op, &json!({}), &here())).await;
            assert!(used.is_err(), "{op} went through on a yes to seeing the names: {used:?}");
        }
        let kinds = |g: &mini_contract::Grant| ["list", "create", "fill", "totpCode", "delete"].into_iter().filter(|op| vault_yes_covers(&h.state, g, op)).collect::<Vec<_>>();
        let given = |op: &str| mini_contract::Grant { constraints: json!({ "op": op }), ..always_vault_grant(&app.id) };
        assert_eq!(kinds(&always_vault_grant(&app.id)), ["list"]);
        assert_eq!(kinds(&given("fill")), ["fill"]);
        assert!(kinds(&mini_contract::Grant { granted_by: "user".into(), ..given("list") }).is_empty(), "accepted at install");
        assert!(kinds(&mini_contract::Grant { decision: mini_contract::RuleDecision::Deny, ..given("list") }).is_empty());
    }

    /// Another app saves a login through Vault's own action (the Browser's "Save login"): the card names the app that
    /// asked, not Vault, so the person knows whose password offer they are answering.
    #[tokio::test]
    async fn the_save_login_card_names_the_app_that_called_vault() {
        let (_d, h) = host();
        let vault = plain_app("dev.test.vault", "Vault");
        let shopper = plain_app("dev.test.shopper", "Shopper");
        h.state.store.app_upsert(&shopper).unwrap();
        let args = json!({ "site": "example.com", "username": "ava", "password": "pw" });
        let caller = as_app(&shopper);
        let asked = tokio::time::timeout(Duration::from_millis(400), vault_check(&h.state, &caller, &vault, "saveLogin", &args, &here())).await;
        assert!(asked.is_err(), "was not asked");
        // Vault saving from its own screens is still named as Vault.
        let asked = tokio::time::timeout(Duration::from_millis(400), vault_check(&h.state, &as_app(&vault), &vault, "saveLogin", &args, &here())).await;
        assert!(asked.is_err(), "was not asked");
        let mut summaries: Vec<String> = h.state.store.request_list(None, 10).unwrap().into_iter().map(|r| r.summary).collect();
        summaries.sort();
        assert_eq!(
            summaries,
            [
                "Shopper wants to save the login “ava” for example.com to your vault, through Vault".to_string(),
                "Vault wants to save the login “ava” for example.com to your vault".to_string(),
            ]
        );
    }

    #[test]
    fn a_desktop_request_waits_no_longer_than_its_snapshot_lasts() {
        // No age given (an older provider): the usual wait.
        assert_eq!(desktop_wait_ms(None), CAP_WAIT_MS);
        // A fresh snapshot outlives the wait; an older one cuts it short, with a second left for the answer to arrive.
        assert_eq!(desktop_wait_ms(Some(10 * CAP_WAIT_MS)), CAP_WAIT_MS);
        assert_eq!(desktop_wait_ms(Some(CAP_WAIT_MS)), CAP_WAIT_MS - 1000);
        assert_eq!(desktop_wait_ms(Some(30_000)), 29_000);
        assert_eq!(desktop_wait_ms(Some(1000)), 0);
        assert_eq!(desktop_wait_ms(Some(0)), 0);
    }

    #[test]
    fn a_snapshot_about_to_run_out_is_too_late_to_ask_about() {
        // The card has to be up for the reading time, after the second kept for the answer to travel.
        for left in [0, 1000, 5000, DESKTOP_ANSWER_MS, DESKTOP_ANSWER_MS + 999] {
            assert!(desktop_too_late(left), "{left}");
        }
        for left in [DESKTOP_ANSWER_MS + 1000, 30_000, CAP_WAIT_MS, 10 * CAP_WAIT_MS] {
            assert!(!desktop_too_late(left), "{left}");
        }
    }

    #[test]
    fn an_idempotency_key_that_is_not_text_is_refused_not_dropped() {
        assert_eq!(invoke_key_arg(&json!({})).unwrap(), None);
        assert_eq!(invoke_key_arg(&json!({ "idempotencyKey": null })).unwrap(), None);
        assert_eq!(invoke_key_arg(&json!({ "idempotencyKey": "step-1" })).unwrap(), Some("step-1".into()));
        for bad in [json!(1042), json!(true), json!(["step-1"]), json!({ "key": "step-1" })] {
            let e = invoke_key_arg(&json!({ "idempotencyKey": bad })).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidInput, "{bad}");
            assert!(e.message.contains("idempotencyKey"), "{}", e.message);
        }
    }

    /// A `host.desktop` provider that reaches nothing. It says a described control's snapshot has this long left, or, as
    /// an older provider would, does not say.
    struct QuietDesktop(Option<u64>);
    impl mini_contract::Capability for QuietDesktop {
        fn id(&self) -> &'static str {
            desktop_gate::CAPABILITY
        }
        fn ops(&self) -> &'static [&'static str] {
            &["status", "windows", "snapshot", "describe", "press", "setValue"]
        }
        fn op_side_effect(&self, _op: &str) -> SideEffect {
            SideEffect::External
        }
        fn call(&self, call: CapCall) -> mini_contract::BoxFuture<'static, MiniResult<CapOutput>> {
            let left = self.0.filter(|_| call.op == "describe");
            Box::pin(async move {
                Ok(CapOutput::Json(match left {
                    Some(ms) => json!({ "app": { "name": "Notes", "bundleId": "com.apple.Notes" }, "window": "Notes", "role": "Button", "label": "Save", "actions": ["press"], "expiresInMs": ms }),
                    None => json!({ "ok": true }),
                }))
            })
        }
    }

    /// The profile of [`host`] (a personal workspace, and an account in `org_b`) with the provider, the Labs switch on
    /// and an app that was granted `host.desktop`.
    fn desk_host() -> (tempfile::TempDir, crate::Host) {
        desk_host_with(QuietDesktop(None))
    }

    fn desk_host_with(provider: QuietDesktop) -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capability(std::sync::Arc::new(provider)).build().unwrap();
        let st = &host.state;
        st.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
        st.store
            .account_upsert(&mini_store::AccountRow {
                id: "acct_1".into(),
                portal_url: "https://portal.example".into(),
                user: json!({ "id": "u_1", "email": "a@example.com", "name": "A" }),
                me: json!({ "orgs": [{ "id": "org_b", "name": "B", "role": "member", "workspaces": [{ "id": "ws_b", "name": "Team B", "role": "member", "projects": [] }] }] }),
                status: "online".into(),
                token_item: None,
                created_at: 1,
                updated_at: 1,
            })
            .unwrap();
        let mut manifest = dispatch::blank_manifest();
        manifest.id = "test.desk".into();
        manifest.name = "Desk".into();
        manifest.capabilities.push(serde_json::from_value(json!({ "id": "host.desktop", "apps": ["com.apple.Notes"], "reason": "File a note" })).unwrap());
        let scope = mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None };
        st.store
            .app_upsert(&InstalledApp {
                id: manifest.id.clone(), manifest: manifest.into(), version: "1.0.0".into(), scope: scope.clone(),
                enabled: true, required: false, source: "local".into(), sha256: String::new(), installed_at: 0, dir: Default::default(),
            })
            .unwrap();
        st.store
            .grant_insert(&mini_contract::Grant {
                id: "grant_desk".into(), app_id: "test.desk".into(), capability: "host.desktop".into(), constraints: json!({ "apps": ["com.apple.Notes"] }),
                scope, decision: mini_contract::RuleDecision::Allow, granted_by: "install".into(), created_at: 1, expires_at: None,
            })
            .unwrap();
        st.store.setting_set(desktop_gate::SETTING, &json!(true)).unwrap();
        (dir, host)
    }

    async fn desk_windows(h: &crate::Host, ctx: Context) -> MiniResult<CapOutput> {
        call(&h.state, Actor::User, "test.desk".into(), Some(ctx), desktop_gate::CAPABILITY, "windows", json!({})).await
    }

    #[tokio::test]
    async fn an_outside_agent_is_refused_before_the_person_is_asked_about_another_program() {
        let (_d, h) = desk_host();
        let outside = Actor::External { agent_id: "ag".into(), name: "Agent".into() };
        // `QuietDesktop` would answer anyone, so the refusal is the gate's; the time limit fails the test if a card went up
        // and the call sat waiting for an answer.
        for op in ["windows", "snapshot", "press", "setValue"] {
            let made = call(&h.state, outside.clone(), "test.desk".into(), Some(here()), desktop_gate::CAPABILITY, op, json!({ "value": "x" }));
            let Ok(Err(e)) = tokio::time::timeout(std::time::Duration::from_secs(5), made).await else { panic!("{op}: asked, or allowed") };
            assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
            assert!(e.message.contains("Only an app you allowed"), "{op}: {}", e.message);
        }
        assert_eq!(h.state.store.request_count_pending().unwrap(), 0);
        // The switch and the organisation's rule still answer first, with their own reasons.
        h.state.store.setting_set(desktop_gate::SETTING, &json!(false)).unwrap();
        let Err(e) = call(&h.state, outside, "test.desk".into(), Some(here()), desktop_gate::CAPABILITY, "windows", json!({})).await else { panic!("allowed with the switch off") };
        assert_eq!(e.detail.as_ref().and_then(|d| d["reason"].as_str()), Some("lab_off"));
    }

    #[tokio::test]
    async fn a_press_on_a_snapshot_about_to_run_out_is_refused_without_asking() {
        // Four seconds left: the card would close before anyone could answer it, and the caller would hear "nobody answered".
        let (_d, h) = desk_host_with(QuietDesktop(Some(4000)));
        let app = Actor::App { app_id: "test.desk".into() };
        for (op, args) in [("press", json!({ "snapshot": "s1", "element": 1 })), ("setValue", json!({ "snapshot": "s1", "element": 1, "value": "x" }))] {
            let made = call(&h.state, app.clone(), "test.desk".into(), Some(here()), desktop_gate::CAPABILITY, op, args);
            let Ok(Err(e)) = tokio::time::timeout(std::time::Duration::from_secs(5), made).await else { panic!("{op}: asked, or allowed") };
            assert_eq!(e.code, ErrorCode::Conflict, "{op}");
            assert_eq!(e.detail.as_ref().and_then(|d| d["reason"].as_str()), Some("snapshot_expiring"), "{op}");
            assert_eq!(e.detail.as_ref().and_then(|d| d["expiresInMs"].as_u64()), Some(4000), "{op}");
        }
        assert_eq!(h.state.store.request_count_pending().unwrap(), 0);

        // With time to answer, the person is asked: the request is there, waiting.
        let (_d, h) = desk_host_with(QuietDesktop(Some(60_000)));
        let made = call(&h.state, app, "test.desk".into(), Some(here()), desktop_gate::CAPABILITY, "press", json!({ "snapshot": "s1", "element": 1 }));
        assert!(tokio::time::timeout(std::time::Duration::from_millis(300), made).await.is_err(), "answered without asking");
        assert_eq!(h.state.store.request_count_pending().unwrap(), 1);
    }

    fn publish_devices(h: &crate::Host, devices: Value) {
        let policies = json!({ "devices": { "version": 1, "json": devices } });
        crate::orgdata::put(&h.state, "acct_1", "org_b", crate::orgdata::OrgEntry { policies: policies.as_object().unwrap().clone(), ..Default::default() });
    }

    #[tokio::test]
    async fn an_org_that_turns_desktop_control_off_turns_it_off_in_a_personal_workspace_too() {
        let (_d, h) = desk_host();
        let in_org = || Context { account: Some("acct_1".into()), org: Some("org_b".into()), workspace: "acct_1/ws_b".into(), ..Default::default() };
        // Nothing published, then an explicit yes: allowed in both places.
        assert!(desk_windows(&h, here()).await.is_ok());
        publish_devices(&h, json!({ "allowDesktopControl": true }));
        for ctx in [here(), in_org()] {
            assert!(desk_windows(&h, ctx.clone()).await.is_ok(), "{ctx:?}");
        }
        // The same profile after the organisation says no: refused in the org's workspace and in the personal one.
        publish_devices(&h, json!({ "allowDesktopControl": false }));
        for ctx in [in_org(), here()] {
            let Err(e) = desk_windows(&h, ctx.clone()).await else { panic!("allowed in {ctx:?}") };
            assert_eq!(e.code, ErrorCode::DeniedByRule, "{ctx:?}");
            assert_eq!(e.detail.as_ref().and_then(|d| d["reason"].as_str()), Some("org_policy"), "{ctx:?}");
        }
        // `status` still says what is missing.
        assert!(call(&h.state, Actor::User, "test.desk".into(), Some(here()), desktop_gate::CAPABILITY, "status", json!({})).await.is_ok());
    }

    /// What a rule or a mode decides about `host.git` rests on each op's class: an agent may look without asking, and
    /// asks before it changes anything, talks to another computer or throws work away.
    #[test]
    fn an_agent_looks_at_git_freely_and_asks_before_anything_else() {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).capability(std::sync::Arc::new(mini_caps::git::GitCap)).build().unwrap();
        let st = &host.state;
        let agent = Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.editor".into() };
        let verdict = |op: &str, mode: &str| dispatch::evaluate_with_mode(st, &agent, &format!("cap:host.git.{op}"), side_effect_of(st, "host.git", op), None, &here(), Some(mode)).unwrap();
        let looks = ["status", "diff", "branches", "worktrees", "log", "show", "commitInfo", "blame", "conflicts", "mergeState"];
        let remote = ["push", "pushBranch", "fetch", "pull"];
        let loses = ["discard", "worktreeRemove", "mergeAbort", "stash"];
        let here_only = ["stage", "unstage", "stageHunk", "unstageHunk", "commit", "merge", "worktreeAdd", "switchBranch", "resolve", "mergeContinue"];
        for (ops, side) in [(&looks[..], SideEffect::None), (&remote[..], SideEffect::External), (&loses[..], SideEffect::Destructive), (&here_only[..], SideEffect::Local)] {
            for op in ops {
                assert_eq!(side_effect_of(st, "host.git", op), side, "{op}");
                let looking = side == SideEffect::None;
                assert_eq!((matches!(verdict(op, "read"), Verdict::Allow), matches!(verdict(op, "read"), Verdict::Deny(_))), (looking, !looking), "{op} in read mode");
                assert_eq!((matches!(verdict(op, "ask"), Verdict::Allow), matches!(verdict(op, "ask"), Verdict::Ask)), (looking, !looking), "{op} in ask mode");
            }
        }
        // Every op is in one of the lists: a new one has to be put in its class here too.
        let mut all: Vec<&str> = [&looks[..], &remote[..], &loses[..], &here_only[..]].concat();
        let mut known = st.caps.get("host.git").unwrap().ops().to_vec();
        all.sort_unstable();
        known.sort_unstable();
        assert_eq!(all, known);
    }

    /// A per-use vault card lives only as long as the call waiting on it: once the caller gives up, the card is
    /// withdrawn (Expired and announced) rather than left live for minutes after the call already failed.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_vault_ask_whose_caller_gives_up_leaves_no_live_card() {
        let (_d, h) = host();
        let app = InstalledApp {
            id: "dev.test.keys".into(),
            version: "1.0.0".into(),
            manifest: dispatch::blank_manifest().into(),
            scope: Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: String::new(),
            installed_at: 0,
            dir: Default::default(),
        };
        h.state.store.app_upsert(&app).unwrap();
        let mut events = h.state.events.subscribe();
        let args = json!({ "site": "github.com" });
        let ask = ask_for_capability(&h.state, &Actor::User, &app, "vault", "list", &args, RequestKind::Credential);
        assert!(tokio::time::timeout(Duration::from_millis(300), ask).await.is_err(), "nobody answered, so the call still waits");
        assert_eq!(h.state.store.request_count_pending().unwrap(), 0, "the card went with its caller");
        let rows = h.state.store.request_list(Some(RequestStatus::Expired), 10).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].kind, RequestKind::Credential);
        let mut announced = false;
        while let Ok(ev) = events.try_recv() {
            announced |= ev.kind == "request.decided" && ev.payload["request"]["id"] == rows[0].id.as_str();
        }
        assert!(announced, "the withdrawn card is announced so the inbox drops it");
    }
}
