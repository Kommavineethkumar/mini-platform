//! `mini://` links from outside the app (a browser, another app, `open mini://...`). macOS hands them to the running
//! process as `Event::Opened`; the packaged `Info.plist` registers the scheme (`CFBundleURLTypes`).
//!
//! A link is untrusted input: any app on the computer, and any web page, can fire one. [`parse`] therefore accepts
//! only a short allow-list of navigation routes and nothing else. A link only ever moves the person somewhere in Mini
//! (the main window, a Settings section, an app's main view); it carries no arguments, so it cannot start, change or
//! delete anything. Anything with a query, fragment, port, credentials, a nested or unknown path is dropped.
//!
//! * `mini://open` (or `mini://`): bring Mini forward.
//! * `mini://settings` and `mini://settings/<section>`: Settings, at one of [`SETTINGS_SECTIONS`].
//! * `mini://app/<appId>`: an app's main view (the shell ignores an id it does not know).

/// The longest link looked at.
pub const MAX_LINK: usize = 256;
/// The longest app id a link may name (the same shape `ipc` accepts for an app id).
pub const MAX_APP_ID: usize = 128;

/// The Settings sections a link may open (the shell's own list, `ui/shell/src/pages/settings/index.tsx`).
pub const SETTINGS_SECTIONS: &[&str] = &[
    "appearance", "general", "shortcuts", "notifications", "voice", "lasso", "workspaces", "engine", "agent", "models", "agents", "mcp-servers", "vault", "privacy",
    "accounts", "developer", "diagnostics", "running", "about", "relay", "handoff", "labs",
];

/// Where a validated link goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeepLink {
    /// Show the main window.
    Open,
    /// Settings, optionally at a section.
    Settings(Option<&'static str>),
    /// An app's main view.
    App(String),
}

/// The route for `raw`, or `None` when it is not a link this build accepts. The text is checked as it is (no URL
/// parser: nothing it would normalise, decode or resolve is accepted), so the link tested is the link acted on.
pub fn parse(raw: &str) -> Option<DeepLink> {
    const PREFIX: &str = "mini://";
    if raw.len() > MAX_LINK || !raw.get(..PREFIX.len()).is_some_and(|p| p.eq_ignore_ascii_case(PREFIX)) {
        return None;
    }
    let rest = &raw[PREFIX.len()..];
    // No query, fragment, credentials, port, escape, space or control character: only words, dots, dashes and slashes.
    if !rest.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-' | b'/')) {
        return None;
    }
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    if rest.is_empty() {
        return Some(DeepLink::Open);
    }
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.iter().any(|p| p.is_empty()) || parts.len() > 2 {
        return None;
    }
    let route = parts[0].to_ascii_lowercase();
    match (route.as_str(), parts.get(1)) {
        ("open", None) => Some(DeepLink::Open),
        ("settings", None) => Some(DeepLink::Settings(None)),
        ("settings", Some(section)) => SETTINGS_SECTIONS.iter().find(|s| **s == section.to_ascii_lowercase()).map(|s| DeepLink::Settings(Some(s))),
        ("app", Some(id)) if is_app_id(id) => Some(DeepLink::App(id.to_string())),
        _ => None,
    }
}

/// An app id as `ipc` takes it: letters, digits, `.`, `_`, `-`, starting with a letter or digit.
fn is_app_id(s: &str) -> bool {
    (1..=MAX_APP_ID).contains(&s.len()) && s.as_bytes()[0].is_ascii_alphanumeric() && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
}

impl DeepLink {
    /// The `view.open` payload for the shell, or `None` when the link only brings Mini forward.
    pub fn view_open(&self) -> Option<serde_json::Value> {
        use serde_json::json;
        match self {
            DeepLink::Open => None,
            DeepLink::Settings(None) => Some(json!({ "appId": "core", "viewId": "settings", "slot": "pane" })),
            DeepLink::Settings(Some(section)) => Some(json!({ "appId": "core", "viewId": "settings", "slot": "pane", "params": { "section": section } })),
            DeepLink::App(id) => Some(json!({ "appId": id, "viewId": "main", "slot": "pane" })),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_allow_listed_routes_parse() {
        assert_eq!(parse("mini://open"), Some(DeepLink::Open));
        assert_eq!(parse("mini://"), Some(DeepLink::Open));
        assert_eq!(parse("MINI://Open/"), Some(DeepLink::Open));
        assert_eq!(parse("mini://settings"), Some(DeepLink::Settings(None)));
        assert_eq!(parse("mini://settings/running"), Some(DeepLink::Settings(Some("running"))));
        assert_eq!(parse("mini://settings/Diagnostics/"), Some(DeepLink::Settings(Some("diagnostics"))));
        assert_eq!(parse("mini://app/dev.mini.files"), Some(DeepLink::App("dev.mini.files".into())));
    }

    #[test]
    fn anything_else_is_dropped() {
        let long_id = format!("mini://app/{}", "a".repeat(MAX_APP_ID + 1));
        let long = format!("mini://open/{}", "a".repeat(MAX_LINK));
        for bad in [
            "",
            "https://example.com",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "mini://settings/nope",
            "mini://settings/running/extra",
            "mini://app",
            "mini://app/",
            "mini://app/a/b",
            "mini://app/a%2Fb",
            "mini://app/a b",
            "mini://app/../etc",
            "mini://app/..",
            "mini://app/.hidden",
            "mini://open//",
            "mini:open",
            "min",
            "mini://caf\u{e9}",
            "mini://open?x=1",
            "mini://open#frag",
            "mini://user@open",
            "mini://user:pw@settings",
            "mini://settings:80",
            "mini://quit",
            "mini://reset",
            "mini://open/extra",
            "mini://open\n",
            " mini://open",
            &long_id,
            &long,
        ] {
            assert_eq!(parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_link_only_navigates() {
        assert_eq!(DeepLink::Open.view_open(), None);
        let v = DeepLink::Settings(Some("about")).view_open().unwrap();
        assert_eq!(v["params"]["section"], "about");
        let v = DeepLink::App("x.y".into()).view_open().unwrap();
        assert_eq!((v["appId"].as_str(), v["viewId"].as_str()), (Some("x.y"), Some("main")));
    }

    #[test]
    fn every_listed_section_parses() {
        for s in SETTINGS_SECTIONS {
            assert_eq!(parse(&format!("mini://settings/{s}")), Some(DeepLink::Settings(Some(s))));
        }
    }
}
