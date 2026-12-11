//! `host.desktop`: the parts of the capability both the installer and the provider need.
//!
//! An app that declares `host.desktop` names the programs it may read and press in, as bundle ids under `apps`.
//! [`parse_apps`] is the install check; [`granted_apps`] is what a call may reach, and it fails closed: a grant without
//! a usable list reaches no program. [`is_blocked`] names the programs no grant can reach.

use crate::{MiniError, MiniResult};
use serde_json::{Map, Value};

pub const CAPABILITY: &str = "host.desktop";
/// The most programs one app may name.
pub const APPS_MAX: usize = 20;
/// The longest bundle id accepted in a manifest.
pub const BUNDLE_ID_MAX: usize = 155;
/// The longest text `setValue` types, in characters: short enough that the approval card shows all of it. The host
/// checks it before it asks, and the provider again before it types.
pub const SET_VALUE_MAX: usize = 2_000;

/// Programs `host.desktop` never reads or presses in, whatever a grant says. Mini's own choice:
/// - where the person signs in or proves who they are, and where macOS asks for a permission;
/// - where passwords are kept;
/// - terminals and script runners: pressing or typing there runs commands, which `host.process` and `host.pty` gate;
/// - System Settings, where the permission that lets Mini do this is given.
pub const BLOCKED_BUNDLES: &[&str] = &[
    "com.apple.loginwindow",
    "com.apple.SecurityAgent",
    "com.apple.systempreferences",
    "com.apple.Passwords",
    "com.apple.keychainaccess",
    "com.apple.ScreenSharing",
    "com.apple.UserNotificationCenter",
    "com.apple.coreservices.uiagent",
    "com.apple.LocalAuthentication.UIAgent",
    "com.apple.AuthenticationServicesCore.AuthenticationServicesAgent",
    "com.apple.Terminal",
    "com.googlecode.iterm2",
    "dev.warp.Warp-Stable",
    "com.mitchellh.ghostty",
    "net.kovidgoyal.kitty",
    "org.alacritty",
    "com.apple.ScriptEditor2",
    "com.apple.Automator",
    "com.apple.shortcuts",
    "com.1password.1password",
    "com.agilebits.onepassword7",
    "com.bitwarden.desktop",
    "com.lastpass.LastPass",
    "org.keepassxc.keepassxc",
    "com.dashlane.dashlanephonefinal",
];

/// Bundle ids are compared without regard to case, as macOS does.
pub fn same_bundle(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// Is this a program no grant can reach? `own` is Mini's own bundle id. A program without a bundle id is always blocked:
/// a development build of Mini has none, and it must not be able to press its own approval card.
pub fn is_blocked(bundle_id: &str, own: Option<&str>) -> bool {
    let id = bundle_id.trim();
    id.is_empty() || own.is_some_and(|o| same_bundle(o, id)) || BLOCKED_BUNDLES.iter().any(|b| same_bundle(b, id))
}

fn well_formed(id: &str) -> bool {
    !id.is_empty() && id.len() <= BUNDLE_ID_MAX && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// The install check of a `host.desktop` declaration: `apps` is 1 to [`APPS_MAX`] bundle ids, each named once, none of
/// them blocked. There is no "any program": `*` is refused.
pub fn parse_apps(constraints: &Map<String, Value>) -> MiniResult<Vec<String>> {
    let need = || MiniError::invalid(format!("host.desktop needs apps: a list of 1 to {APPS_MAX} bundle ids, like com.apple.Notes"));
    let list = constraints.get("apps").and_then(Value::as_array).ok_or_else(need)?;
    if list.is_empty() || list.len() > APPS_MAX {
        return Err(need());
    }
    let mut out: Vec<String> = Vec::with_capacity(list.len());
    for item in list {
        let id = item.as_str().ok_or_else(need)?;
        if id == "*" {
            return Err(MiniError::invalid("host.desktop cannot ask for every program: name each one in apps by its bundle id"));
        }
        if !well_formed(id) {
            return Err(MiniError::invalid(format!("host.desktop apps has {id:?}, which is not a bundle id (letters, digits, dots, hyphens)")));
        }
        if is_blocked(id, None) {
            return Err(MiniError::invalid(format!("host.desktop cannot be used with {id}: Mini never reads or presses in that program")));
        }
        if out.iter().any(|seen| same_bundle(seen, id)) {
            return Err(MiniError::invalid(format!("host.desktop apps names {id} twice")));
        }
        out.push(id.to_string());
    }
    Ok(out)
}

/// The programs a granted call may reach. Fails closed: a grant whose `apps` is missing, empty, too long or holds
/// anything but bundle ids reaches no program. It never means "any". A program blocked since the grant was made is
/// left out, and the rest of the list stands.
pub fn granted_apps(constraints: &Value) -> Vec<String> {
    let Some(list) = constraints.get("apps").and_then(Value::as_array) else { return Vec::new() };
    if list.is_empty() || list.len() > APPS_MAX || !list.iter().all(|v| v.as_str().is_some_and(well_formed)) {
        return Vec::new();
    }
    list.iter().filter_map(Value::as_str).filter(|id| !is_blocked(id, None)).map(str::to_string).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn apps(v: Value) -> MiniResult<Vec<String>> {
        parse_apps(json!({ "apps": v }).as_object().unwrap())
    }

    #[test]
    fn mini_and_system_security_apps_are_blocked() {
        assert!(is_blocked("dev.mini.app", Some("dev.mini.app")));
        assert!(is_blocked("DEV.MINI.APP", Some("dev.mini.app")));
        for id in ["com.apple.loginwindow", "com.apple.SecurityAgent", "com.apple.systempreferences", "com.apple.Passwords", "com.apple.keychainaccess", "com.1password.1password"] {
            assert!(is_blocked(id, None), "{id}");
        }
        assert!(is_blocked("com.apple.securityagent", None), "case does not matter");
        assert!(!is_blocked("com.apple.Notes", Some("dev.mini.app")));
    }

    #[test]
    fn a_program_without_a_bundle_id_is_blocked() {
        assert!(is_blocked("", None));
        assert!(is_blocked("  ", Some("dev.mini.app")));
    }

    #[test]
    fn terminals_and_permission_dialogs_are_blocked() {
        for id in [
            "com.apple.Terminal",
            "com.googlecode.iterm2",
            "dev.warp.Warp-Stable",
            "com.mitchellh.ghostty",
            "net.kovidgoyal.kitty",
            "org.alacritty",
            "com.apple.ScriptEditor2",
            "com.apple.Automator",
            "com.apple.shortcuts",
            "com.apple.UserNotificationCenter",
            "com.apple.coreservices.uiagent",
            "com.apple.LocalAuthentication.UIAgent",
            "com.apple.AuthenticationServicesCore.AuthenticationServicesAgent",
        ] {
            assert!(is_blocked(id, None), "{id}");
        }
    }

    #[test]
    fn apps_must_be_one_to_twenty_bundle_ids() {
        assert_eq!(apps(json!(["com.apple.mail", "com.apple.Notes"])).unwrap(), vec!["com.apple.mail", "com.apple.Notes"]);
        assert!(parse_apps(json!({}).as_object().unwrap()).is_err(), "apps is required");
        assert!(apps(json!([])).is_err());
        assert!(apps(json!("com.apple.Notes")).is_err());
        assert!(apps(json!(["com.apple.Notes", 7])).is_err());
        assert!(apps(json!(["com.apple.Notes", "com.apple.notes"])).is_err(), "the same program twice");
        assert!(apps(json!(["not a bundle id"])).is_err());
        assert!(apps(json!([""])).is_err());
        let twenty: Vec<String> = (0..APPS_MAX).map(|i| format!("com.example.app{i}")).collect();
        assert_eq!(apps(json!(twenty)).unwrap().len(), APPS_MAX);
        let more: Vec<String> = (0..=APPS_MAX).map(|i| format!("com.example.app{i}")).collect();
        assert!(apps(json!(more)).is_err());
    }

    #[test]
    fn star_is_rejected_at_install() {
        let e = apps(json!(["*"])).unwrap_err();
        assert!(e.message.contains("every program"), "{}", e.message);
        assert!(apps(json!(["com.apple.Notes", "*"])).is_err());
    }

    #[test]
    fn a_blocked_bundle_in_the_list_is_an_error_naming_it() {
        let e = apps(json!(["com.apple.Notes", "com.apple.Terminal"])).unwrap_err();
        assert!(e.message.contains("com.apple.Terminal"), "{}", e.message);
    }

    #[test]
    fn a_grant_without_a_usable_list_reaches_no_program() {
        assert_eq!(granted_apps(&json!({ "apps": ["com.apple.Notes"] })), vec!["com.apple.Notes"]);
        for bad in [json!({}), json!(null), json!({ "apps": [] }), json!({ "apps": "*" }), json!({ "apps": ["*"] }), json!({ "apps": ["com.apple.Notes", 3] })] {
            assert!(granted_apps(&bad).is_empty(), "{bad}");
        }
        assert_eq!(granted_apps(&json!({ "apps": ["com.apple.Terminal", "com.apple.Notes"] })), vec!["com.apple.Notes"], "a program blocked later drops out alone");
    }
}
