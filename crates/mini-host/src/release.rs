//! Release gates (D7; docs/design/data-protection.md § 6, DP5): the CLI, MCP clients and other apps get
//! metadata freely, and sealed content only after an approval in the shell.
//!
//! * `via` is decided from the token (`cli` for the CLI token, `mcp` for external agents, `integration` for an
//!   app calling another app's action), never from the request body.
//! * An action returns sealed content when its manifest says `reads: "sealed"` or it is one of the first-party
//!   actions listed in [`BUILTIN_SEALED`] (their manifests are owned by other lanes).
//! * Setting `privacy.release.<via>`: `ask` (default), `allow`, `deny`. Existing allow rules and `allow_task`
//!   approvals still apply; a deny rule always wins.

use crate::dispatch::{self, Verdict};
use crate::state::HostState;
use mini_contract::{ActionDef, Actor, ApprovalRequest, Context, ErrorCode, MiniError, MiniResult, RuleDecision};
use serde_json::{json, Value};

/// First-party actions that return the person's sealed content.
pub const BUILTIN_SEALED: &[&str] = &["agent.memory.recall.v1", "terminal.output.v1", "browser.history.search.v1", "agent.conversation.read.v1"];

pub fn reads_sealed(def: &ActionDef) -> bool {
    def.reads.as_deref() == Some("sealed") || BUILTIN_SEALED.contains(&def.id.as_str())
}

/// The channel of a call: the one decided from the token, else `integration` for an app reading another app's data.
pub fn effective_via(via: Option<&'static str>, actor: &Actor, action_app: &str) -> Option<&'static str> {
    via.or(match actor {
        Actor::App { app_id } if app_id != action_app => Some("integration"),
        _ => None,
    })
}

pub fn mode(state: &HostState, via: &str) -> String {
    match state.store.setting_get(&format!("privacy.release.{via}")) {
        Ok(Some(Value::String(s))) if matches!(s.as_str(), "ask" | "allow" | "deny") => s,
        _ => "ask".into(),
    }
}

/// Apply the gate to the verdict the normal rules produced.
pub fn gate(state: &HostState, via: &str, actor: &Actor, def: &ActionDef, target: Option<&str>, ctx: &Context, verdict: Verdict) -> MiniResult<Verdict> {
    if matches!(verdict, Verdict::Deny(_)) {
        return Ok(verdict);
    }
    match mode(state, via).as_str() {
        "deny" => Ok(Verdict::Deny(
            MiniError::new(ErrorCode::DeniedByRule, format!("Mini does not hand your private content to {} (Settings, Privacy and data).", via_label(via)))
                .with_detail(json!({ "policy": format!("privacy.release.{via}"), "via": via })),
        )),
        "allow" => Ok(verdict),
        _ => {
            if matches!(verdict, Verdict::Ask) {
                return Ok(verdict);
            }
            // An explicit allow rule the person made is respected; the default "the person may do anything" is not.
            let rules = dispatch::live_rules(state)?;
            let kinds = [actor.kind_str(), "any"];
            if let Some(r) = dispatch::matching_rule(&rules, &kinds, &def.id, target, ctx) {
                if r.decision == RuleDecision::Allow {
                    return Ok(verdict);
                }
            }
            Ok(Verdict::Ask)
        }
    }
}

pub fn via_label(via: &str) -> &'static str {
    match via {
        "cli" => "the command line",
        "mcp" => "external agents",
        _ => "other apps",
    }
}

/// Record the channel on a request the dispatcher is about to create.
pub fn mark_request(r: &mut ApprovalRequest, via: &str, sealed: bool) {
    r.via = Some(via.to_string());
    if let Value::Object(m) = &mut r.detail {
        m.insert("via".into(), json!(via));
        if sealed {
            m.insert("sealed".into(), json!(true));
        }
    }
    if sealed {
        r.summary = format!("{} (private content, through {})", r.summary, via_label(via));
        if r.risk == mini_contract::Risk::Low {
            r.risk = mini_contract::Risk::Medium;
        }
    }
}
