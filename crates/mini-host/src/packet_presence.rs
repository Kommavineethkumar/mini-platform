//! Private send-check facts explicitly written by their owning apps, not journal discovery.
//! The fact joins the same guarded CAS as the preparation or held send. Dashboard reads only this fixed projection.
use crate::{apps, dispatch, portal, state::S};
use mini_contract::{Actor, CapCall, CapOutput, Context, InstalledApp, MiniError, MiniResult, RuleDecision};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const DASHBOARD: &str = "dev.mini.dashboard";

#[derive(Clone, Copy)]
pub(crate) enum Sender {
    Browser,
    Agent,
    AgentFixture,
    AgentPublication,
}

impl Sender {
    fn app(self) -> &'static str {
        match self { Self::Browser => "dev.mini.browser", Self::Agent | Self::AgentFixture | Self::AgentPublication => "dev.mini.agent" }
    }
    fn view(self) -> &'static str {
        match self { Self::Browser => "packet-send-checks", Self::Agent => "agent-send-checks", Self::AgentFixture | Self::AgentPublication => "playbook-checks" }
    }
    fn field(self) -> &'static str {
        match self { Self::Browser => "packetCheckFact", Self::Agent => "agentReviewFact", Self::AgentFixture => "agentFixtureFact", Self::AgentPublication => "agentPublicationFact" }
    }
    fn prefix(self) -> &'static str {
        match self { Self::Browser => "browser.packet.fact.v1", Self::Agent => "agent.review.fact.v1", Self::AgentFixture => "agent.fixture.fact.v1", Self::AgentPublication => "agent.publication.fact.v1" }
    }
}

fn trusted(app: &InstalledApp, actor: &Actor, id: &str) -> bool {
    app.id == id && apps::is_first_party(app) && matches!(actor, Actor::App { app_id } if app_id == id)
}

fn scope(state: &S, ctx: &Context) -> MiniResult<Option<String>> {
    if ctx.project.is_none() || dispatch::known_context(state, ctx)?.as_ref() != Some(ctx) {
        return Ok(None);
    }
    let Some(account) = ctx.account.as_deref() else { return Ok(None) };
    let row = portal::account(state, account)?;
    if row.status != "online" || row.token_item.is_none() {
        return Ok(None);
    }
    Ok(row.me["user"]["id"].as_str().filter(|id| !id.is_empty()).map(String::from))
}

fn key(sender: Sender, ctx: &Context, author: &str) -> String {
    let binding = json!([ctx.account, ctx.org, ctx.workspace, ctx.project, author]);
    format!("{}.{:x}", sender.prefix(), Sha256::digest(binding.to_string()))
}

/// Only the exact first-party owning app may attach a known human/project fact.
/// Old or disconnected packages can still use their ordinary journal.
pub(crate) fn append_fact(state: &S, app: &InstalledApp, call: &mut CapCall) -> MiniResult<()> {
    let Some(sender) = [Sender::Browser, Sender::Agent, Sender::AgentFixture, Sender::AgentPublication].into_iter()
        .find(|s| trusted(app, &call.actor, s.app()) && call.args.get(s.field()).is_some())
    else { return Ok(()) };
    let Some(fact) = call.args.get(sender.field()).and_then(Value::as_object) else { return Ok(()) };
    let preparation = matches!(sender, Sender::Browser) && fact.get("stage").and_then(Value::as_str) == Some("preparation");
    if fact.len() != (if preparation { 4 } else { 3 }) || (fact.contains_key("stage") && !preparation) {
        return Ok(());
    }
    let (Some(project), Some(author), Some(pending)) = (
        fact.get("project").and_then(Value::as_str), fact.get("author").and_then(Value::as_str), fact.get("pending").and_then(Value::as_bool),
    ) else { return Ok(()) };
    if matches!(sender, Sender::AgentFixture | Sender::AgentPublication)
        && (call.context.project.as_deref() != Some(project) || !app.manifest.views.iter().any(|v| v.id == sender.view()))
    {
        return Ok(());
    }
    let target = Context { project: Some(project.into()), ..call.context.clone() };
    if scope(state, &target)?.as_deref() != Some(author) {
        return Ok(());
    }
    let fact_key = key(sender, &target, author);
    let Some(entries) = call.args.get_mut("entries").and_then(Value::as_object_mut) else { return Ok(()) };
    let mut projection = json!({ "pending": pending, "sha256": app.sha256, "installedAt": app.installed_at });
    if preparation && pending {
        projection["stage"] = json!("preparation");
    }
    entries.insert(fact_key, projection);
    Ok(())
}

pub(crate) fn read(state: &S, app: &InstalledApp, call: &CapCall, sender: Sender) -> MiniResult<CapOutput> {
    read_facts(state, app, call, sender, None)
}

pub(crate) fn read_playbook_checks(state: &S, app: &InstalledApp, call: &CapCall) -> MiniResult<CapOutput> {
    read_facts(state, app, call, Sender::AgentFixture, Some(Sender::AgentPublication))
}

// The two playbook facts share the exact same owning app and view. Never expose which one is pending.
fn read_facts(state: &S, app: &InstalledApp, call: &CapCall, owner_kind: Sender, other: Option<Sender>) -> MiniResult<CapOutput> {
    if !trusted(app, &call.actor, DASHBOARD) {
        return Err(MiniError::forbidden("Only Dashboard can read this private check summary."));
    }
    if !state.store.grants_for(&app.id, "shell.views")?.iter().any(|g| g.decision == RuleDecision::Allow) {
        return Err(MiniError::forbidden("Allow Dashboard to open app checks first."));
    }
    let answer = |status| Ok(CapOutput::Json(json!({ "status": status })));
    let expected: Context = serde_json::from_value(call.args.get("expectedContext").cloned().unwrap_or(Value::Null))
        .map_err(|_| MiniError::invalid("An exact expected context is required."))?;
    if expected != call.context || !apps::visible_app(state, &expected, DASHBOARD)?
        .is_some_and(|d| d.enabled && d.scope == app.scope && d.sha256 == app.sha256 && d.installed_at == app.installed_at)
    {
        return answer("unavailable");
    }
    let Some(author) = scope(state, &expected)? else { return answer("unavailable") };
    let id = owner_kind.app();
    let Some(owner) = apps::visible_app(state, &expected, id)?
        .filter(|b| b.enabled && apps::is_first_party(b) && b.manifest.views.iter().any(|v| v.id == owner_kind.view()))
    else { return answer("unavailable") };
    let namespace = format!("app:{id}:{}", expected.workspace);
    let mut unavailable_fact = false;
    for sender in std::iter::once(owner_kind).chain(other) {
        let found = match state.store.kv_get(&namespace, &key(sender, &expected, &author)) {
            Ok(Some(found)) => found,
            Ok(None) => continue,
            Err(_) if other.is_some() => {
                unavailable_fact = true;
                continue;
            }
            Err(error) => return Err(error),
        };
        let preparation = matches!(sender, Sender::Browser) && found["stage"].as_str() == Some("preparation");
        let valid = found.as_object().is_some_and(|o| o.len() == (if preparation { 4 } else { 3 })
            && (preparation || !o.contains_key("stage")))
            && found["sha256"].as_str() == Some(owner.sha256.as_str())
            && found["installedAt"].as_i64() == Some(owner.installed_at);
        match (valid, found["pending"].as_bool()) {
            (true, Some(true)) => return answer(if preparation { "preparation" } else { "pending" }),
            (true, Some(false)) if matches!(sender, Sender::Browser) && !preparation => return answer("clear"),
            _ => {}
        }
    }
    // Older Agent checks were not backfilled. No tracked entries is not proof of no historical check.
    answer(if unavailable_fact { "unavailable" } else { "unknown" })
}
