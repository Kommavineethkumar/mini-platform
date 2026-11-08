//! Developer mode (DECISIONS D21, CONTRACT § 3.1.1 "Inspect and developer mode").
//!
//! The core setting `developer.mode` (default off) turns on Inspect Element on every engine. The org policy key
//! `devices.allowDeveloperMode` (default true) can lock it off: the setting is then refused, and every inspect
//! path answers `forbidden`, whatever the setting says.
//!
//! * [`effective_in`] is the one question every inspect path asks.
//! * Only the Mini shell can write the setting (`PUT /api/v1/settings` needs the shell token), so no app, agent or
//!   external agent can turn it on. Agents also cannot call `inspect` ([`refuse_agentic`]).
//! * The Chromium pack runs with the inspector connection only while it is on (`chromium.rs`).

use crate::policy;
use crate::state::HostState;
use mini_contract::{Actor, Context, MiniError, MiniResult};
use serde_json::{json, Value};

/// The core setting.
pub const SETTING: &str = "developer.mode";
/// The org policy key (area `devices`).
pub const POLICY_KEY: &str = "devices.allowDeveloperMode";
/// `detail.reason` of the refusals below.
pub const REASON_OFF: &str = "developer_mode_off";
pub const REASON_LOCKED: &str = "developer_mode_locked";

/// The raw setting (what the person chose), without the organisation's say.
pub fn setting_on(state: &HostState) -> bool {
    state.store.setting_get(SETTING).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

/// May developer mode be on in `ctx`? (`devices.allowDeveloperMode`.)
pub fn allowed_in(state: &HostState, ctx: &Context) -> bool {
    policy::developer_mode_allowed(&policy::effective(state, ctx))
}

/// Is developer mode really on in `ctx`: chosen, and not locked by the organisation.
pub fn effective_in(state: &HostState, ctx: &Context) -> bool {
    setting_on(state) && allowed_in(state, ctx)
}

/// The same for the active context.
pub fn allowed(state: &HostState) -> bool {
    state.current_context().map(|c| allowed_in(state, &c)).unwrap_or(true)
}

pub fn effective(state: &HostState) -> bool {
    state.current_context().map(|c| effective_in(state, &c)).unwrap_or(false)
}

/// What `inspect` answers while developer mode is not on in `ctx`.
pub fn off_error(state: &HostState, ctx: &Context) -> MiniError {
    refusal(allowed_in(state, ctx))
}

fn refusal(allowed: bool) -> MiniError {
    if allowed {
        MiniError::forbidden("Inspect Element needs developer mode. Turn it on in Settings > Developer, then try again.").with_detail(json!({ "reason": REASON_OFF, "code": "forbidden" }))
    } else {
        MiniError::forbidden("Your organization has turned developer mode off, so pages cannot be inspected.").with_detail(json!({ "reason": REASON_LOCKED, "code": "forbidden" }))
    }
}

/// Agents (the built-in agent's runs and external agents) never open inspectors, whatever the mode.
pub fn refuse_agentic(actor: &Actor) -> MiniResult<()> {
    if actor.is_agentic() {
        return Err(MiniError::forbidden("Only the person can open a page inspector; agents cannot.").with_detail(json!({ "reason": "agent", "code": "forbidden" })));
    }
    Ok(())
}

/// Gate for `inspect`: not an agent, and developer mode is on in the call's context.
pub fn gate(state: &HostState, actor: &Actor, ctx: &Context) -> MiniResult<()> {
    refuse_agentic(actor)?;
    if effective_in(state, ctx) {
        Ok(())
    } else {
        Err(off_error(state, ctx))
    }
}

/// Validate a write of the setting (core settings PUT). `null` clears it; anything but a boolean is refused; turning
/// it on is refused while the organisation has it locked off.
pub fn validate_setting(state: &HostState, v: &Value) -> MiniResult<()> {
    match v {
        Value::Null | Value::Bool(false) => Ok(()),
        Value::Bool(true) if allowed(state) => Ok(()),
        Value::Bool(true) => Err(refusal(false)),
        _ => Err(MiniError::invalid("developer.mode must be true or false.")),
    }
}

// ---------------------------------------------------------------- the inspector address

/// The inspector page Chrome serves on its own debugging port: `http://127.0.0.1:<port>/devtools/inspector.html?ws=127.0.0.1:<port>/devtools/page/<targetId>`.
/// `target` is a Chrome target id (hex and nothing else), so the URL can only ever name one page of that browser.
pub fn inspector_url(port: u16, target: &str) -> MiniResult<String> {
    if port == 0 || target.is_empty() || target.len() > 64 || !target.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(MiniError::internal("Chrome gave a page id Mini does not recognise."));
    }
    Ok(format!("http://127.0.0.1:{port}/devtools/inspector.html?ws=127.0.0.1:{port}/devtools/page/{target}"))
}

/// The one origin Chrome is told to accept DevTools sockets from: its own debugging port on the loopback address.
pub fn allowed_origin(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_inspector_url_names_one_page_on_one_loopback_port() {
        let u = inspector_url(43211, "ABCDEF0123456789ABCDEF0123456789").unwrap();
        assert_eq!(u, "http://127.0.0.1:43211/devtools/inspector.html?ws=127.0.0.1:43211/devtools/page/ABCDEF0123456789ABCDEF0123456789");
        assert!(u.starts_with(&allowed_origin(43211)), "the page is served from the origin Chrome allows");
        for bad in ["", "../browser", "a/b", "id?x=1", "zz", &"a".repeat(65)] {
            assert!(inspector_url(43211, bad).is_err(), "{bad}");
        }
        assert!(inspector_url(0, "ab").is_err());
    }

    #[test]
    fn the_allowed_origin_is_exact() {
        for p in [1u16, 9222, 65535] {
            let o = allowed_origin(p);
            assert_eq!(o, format!("http://127.0.0.1:{p}"));
            assert!(!o.contains('*'));
            assert!(!o.ends_with('/'), "an Origin header never has a trailing slash");
        }
    }

    #[test]
    fn agents_never_open_inspectors() {
        assert!(refuse_agentic(&Actor::User).is_ok());
        assert!(refuse_agentic(&Actor::App { app_id: "dev.mini.browser".into() }).is_ok());
        assert!(refuse_agentic(&Actor::System).is_ok());
        assert!(refuse_agentic(&Actor::Agent { run_id: "r".into(), app_id: "dev.mini.agent".into() }).is_err());
        let e = refuse_agentic(&Actor::External { agent_id: "x".into(), name: "Some agent".into() }).unwrap_err();
        assert_eq!(e.detail.unwrap()["reason"], "agent");
    }

    #[test]
    fn refusals_say_which_reason() {
        let off = refusal(true);
        assert_eq!(off.detail.as_ref().unwrap()["reason"], REASON_OFF);
        assert!(off.message.contains("developer mode"));
        let locked = refusal(false);
        assert_eq!(locked.detail.as_ref().unwrap()["reason"], REASON_LOCKED);
        assert!(locked.message.contains("organization"));
    }
}
