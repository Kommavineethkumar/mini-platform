//! Links clicked outside Mini (`mini://open?app=…&view=…` in mail, a chat, a web page), and the two shorter spellings the
//! shell reads: `ai://chat/<chat id>` (a chat in the Agent, D92) and `mini://settings[/<section>]`. An invite to a team is
//! `mini://join?portal=…&token=…` ([`is_join_route`]).
//!
//! The operating system gives the desktop the address: as an Apple event on macOS, as an argument of a new launch on
//! Linux and Windows (which a second launch passes on with `POST /api/v1/links/open`). The host checks two things and
//! nothing more. That the text is worth carrying ([`acceptable`]: it is a `mini:` or `ai://` address, it is short, it has no
//! control characters), and that the view it asks for has said a link from outside may open it ([`admit`]: the view's
//! manifest carries `outsideLinks: true`). A link that fails either is dropped here: it is not kept, the shell is not
//! told and no window comes forward. What a carried link means, and every other rule about it, is decided in one
//! place: `parseOpenLink` in `ui/shell/src/state/openLink.ts`, the same parser a link pasted into the command palette
//! goes through, which applies the opt-in rule again to a link that came from outside.
//!
//! * **One link at a time.** A newer click replaces an older one that nobody took ([`Inbox::hold`]): ten clicks while
//!   Mini starts open one view, the last one, not ten.
//! * **Held until the shell is ready.** Nothing is pushed. The shell takes the link (`POST /api/v1/links/take`, shell
//!   only) once it has loaded and Mini is unlocked; [`ARRIVED_EVENT`] only tells a shell that is already up to ask.
//!   The event carries no address, so no app learns what was clicked.
//! * **Not forever.** A link nobody took within [`KEEP`] is dropped: a view must not open by itself long after the
//!   click that asked for it.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::routing::post;
use axum::{Extension, Json, Router};
use mini_contract::{ErrorCode, Event};
use serde_json::{json, Value};

use crate::auth::Caller;
use crate::background::Background;
use crate::error::{err, ApiResult};
use crate::state::HostState;

type S = std::sync::Arc<HostState>;

/// The scheme, with its colon. Compared without regard to case, as the shell does.
pub const SCHEME: &str = "mini:";
/// The Agent's own links. With the slashes: `ai:` alone is ordinary text, not an address.
pub const AGENT_SCHEME: &str = "ai://";
/// What an `ai://` link opens, whatever else it says.
const AGENT_VIEW: (&str, &str) = ("dev.mini.agent", "main");
/// The longest address carried. The same number as `LINK_MAX_LENGTH` in the shell's parser, which refuses anything
/// longer anyway: this only keeps the host from holding text nobody will read.
pub const MAX_LENGTH: usize = 2048;
/// How long an untaken link is kept: long enough to unlock Mini after a click, short enough that the view still
/// belongs to the click.
pub const KEEP: Duration = Duration::from_secs(10 * 60);
/// Host event: a link is waiting (`{}`). Host-wide; it names no app and carries no address.
pub const ARRIVED_EVENT: &str = "link.arrived";

/// Whether `text` is worth handing to the shell at all. This is transport hygiene, not the link's rules: every rule
/// about apps, views and parameters lives in the shell's parser and is applied there to whatever passes here.
pub fn acceptable(text: &str) -> Option<&str> {
    let text = text.trim();
    if !is_link_argument(text) || text.len() > MAX_LENGTH || text.chars().any(char::is_control) {
        return None;
    }
    Some(text)
}

/// Why the host did not carry a link that asks for a view. Logged, never shown: the text is a stranger's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// Not `mini://open?…`, or not readable the one strict way the host reads it.
    Unreadable,
    /// The view exists and its manifest does not say `outsideLinks: true`.
    NotOptedIn,
}

fn starts_with(text: &str, scheme: &str) -> bool {
    text.get(..scheme.len()).is_some_and(|s| s.eq_ignore_ascii_case(scheme))
}

fn plain_name(n: &str) -> bool {
    n.len() <= 32 && n.starts_with(|c: char| c.is_ascii_alphabetic()) && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// `mini://settings` or `mini://settings/<section>`, with nothing after it. It only moves the person to Settings, as the
/// desktop's own list of routes does on a Mac; which sections there are is the shell's to say.
fn is_settings_route(text: &str) -> bool {
    let Some(rest) = text.get(SCHEME.len()..).filter(|_| starts_with(text, SCHEME)).and_then(|r| r.strip_prefix("//")) else {
        return false;
    };
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let (route, section) = rest.split_once('/').map_or((rest, None), |(r, s)| (r, Some(s)));
    route.eq_ignore_ascii_case("settings") && section.is_none_or(|s| (1..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-'))
}

/// An invite to a team, `mini://join?portal=<address>&token=<code>`: exactly those two, once each. It only fills the link in where
/// a person joins (the shell's `joinLink.ts`, which reads it again); nothing is asked of that address and nobody joins by it.
fn is_join_route(text: &str) -> bool {
    let Some(rest) = text.get(SCHEME.len()..).filter(|_| starts_with(text, SCHEME)).and_then(|r| r.strip_prefix("//")) else {
        return false;
    };
    let Some((route, query)) = rest.split_once('?') else { return false };
    let names: Vec<_> = query.split('&').map(|pair| pair.split_once('=').map_or("", |(name, _)| name)).collect();
    route.strip_suffix('/').unwrap_or(route).eq_ignore_ascii_case("join")
        && !query.contains(['#', '?'])
        && matches!(names.as_slice(), ["portal", "token"] | ["token", "portal"])
}

/// Whether an `ai://` link is one the shell reads: nothing, `chat` or `chat/<chat id>`, then plain `name=value` pairs that
/// name no app and no view, so the view it opens is always [`AGENT_VIEW`].
fn is_agent_link(text: &str) -> bool {
    let Some(rest) = text.get(AGENT_SCHEME.len()..).filter(|_| starts_with(text, AGENT_SCHEME)) else {
        return false;
    };
    let (path, query) = rest.split_once('?').map_or((rest, None), |(p, q)| (p, Some(q)));
    let path = path.strip_suffix('/').unwrap_or(path);
    let (route, id) = path.split_once('/').map_or((path, None), |(r, i)| (r, Some(i)));
    let plain_id = |v: &str| (1..=64).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'));
    if !path.is_empty() && !(route.eq_ignore_ascii_case("chat") && id.is_none_or(plain_id)) {
        return false;
    }
    let mut seen = Vec::new();
    for pair in query.map(|q| q.split('&')).into_iter().flatten() {
        let Some((name, value)) = pair.split_once('=') else { return false };
        if !plain_name(name) || matches!(name, "app" | "view") || seen.contains(&name) || value.contains(['#', '?']) {
            return false;
        }
        seen.push(name);
    }
    true
}

/// The app and view a link asks for, read strictly: `mini://open?` (any letter case, a `/` before the `?` allowed), then
/// `name=value` pairs split on `&`. Nothing is decoded. A name must be plain (`[A-Za-z][A-Za-z0-9_]{0,31}`) and appear
/// once, and the values of `app` and `view` must be plain ids, so no reader that does decode (the shell's) can find a
/// different app or view in the same text than the one checked here.
fn target(text: &str) -> Option<(&str, Option<&str>)> {
    if starts_with(text, AGENT_SCHEME) {
        return is_agent_link(text).then_some((AGENT_VIEW.0, Some(AGENT_VIEW.1)));
    }
    let rest = text.get(SCHEME.len()..)?.strip_prefix("//")?;
    let (route, query) = rest.split_once('?')?;
    if !route.strip_suffix('/').unwrap_or(route).eq_ignore_ascii_case("open") || query.contains('#') {
        return None;
    }
    let plain_id = |v: &str| (1..=128).contains(&v.len()) && v.starts_with(|c: char| c.is_ascii_alphanumeric()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    let (mut app, mut view, mut seen) = (None, None, Vec::new());
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=')?;
        if !plain_name(name) || seen.contains(&name) {
            return None;
        }
        seen.push(name);
        match name {
            "app" if plain_id(value) => app = Some(value),
            "view" if plain_id(value) => view = Some(value),
            "app" | "view" => return None,
            _ => {}
        }
    }
    Some((app?, view))
}

/// The rule for a link that arrives from outside Mini (CONTRACT § 5, "Links from outside Mini"): it may ask for a
/// view only when that view's manifest opts in with `outsideLinks: true`. Without `view` the app's first view is the
/// one asked for, as in the shell. A link to an app that is not installed, is switched off, or has no such view opens
/// nothing anywhere, so it is carried for the shell to say so in words; the shell applies this same rule again, and
/// every other one, when it reads the link.
pub fn admit(apps: &[mini_contract::InstalledApp], text: &str) -> Result<(), Refused> {
    if is_settings_route(text) || is_join_route(text) {
        return Ok(()); // Mini's own page: no app starts, and no manifest speaks for it
    }
    let (app_id, view_id) = target(text).ok_or(Refused::Unreadable)?;
    let Some(app) = apps.iter().find(|a| a.id == app_id).filter(|a| a.enabled) else {
        return Ok(());
    };
    let view = match view_id {
        Some(id) => app.manifest.views.iter().find(|v| v.id == id),
        None => app.manifest.views.first(),
    };
    match view {
        Some(v) if !v.outside_links => Err(Refused::NotOptedIn),
        _ => Ok(()),
    }
}

/// Whether a process argument is a link the operating system passed (`mini "mini://open?…"`), as opposed to a command.
pub fn is_link_argument(arg: &str) -> bool {
    starts_with(arg, SCHEME) || starts_with(arg, AGENT_SCHEME)
}

/// The one link waiting for the shell. Lives in `HostState`.
#[derive(Default)]
pub struct Inbox {
    held: Mutex<Option<(String, Instant)>>,
}

impl Inbox {
    /// Keep `url` for the shell, in place of whatever was waiting. `false` when it is not [`acceptable`] (and then
    /// what was waiting stays).
    pub fn hold(&self, url: &str) -> bool {
        self.hold_at(url, Instant::now())
    }

    /// The waiting link, once. `None` when there is none, or it waited longer than [`KEEP`].
    pub fn take(&self) -> Option<String> {
        self.take_at(Instant::now())
    }

    fn hold_at(&self, url: &str, now: Instant) -> bool {
        let Some(url) = acceptable(url) else { return false };
        *self.held.lock().unwrap_or_else(|e| e.into_inner()) = Some((url.to_string(), now));
        true
    }

    fn take_at(&self, now: Instant) -> Option<String> {
        let (url, since) = self.held.lock().unwrap_or_else(|e| e.into_inner()).take()?;
        (now.saturating_duration_since(since) <= KEEP).then_some(url)
    }
}

/// A link arrived from outside: keep it, tell a loaded shell, and ask the desktop for a window (a click on a link is
/// a request to see Mini). `false` when the text was not [`acceptable`] or not [`admit`]ted; nothing happens then: no
/// link is kept, no event goes out and no window is asked for. This is the one door for a link from outside (the
/// desktop's `Event::Opened`, a launch argument, and a second launch's `POST /api/v1/links/open` all end here).
pub fn arrived(state: &HostState, bg: &Background, url: &str) -> bool {
    let verdict = match (acceptable(url), state.cached_apps()) {
        (None, _) => Ok(()), // `hold` below says why
        (Some(text), Ok(apps)) => admit(&apps, text),
        // The app list could not be read: nothing can be shown to have opted in.
        (Some(_), Err(_)) => Err(Refused::NotOptedIn),
    };
    if let Err(why) = verdict {
        tracing::info!(len = url.len(), ?why, "a link from outside Mini was not carried");
        return false;
    }
    if !state.links.hold(url) {
        tracing::info!(len = url.len(), "a link from outside Mini was not carried: not a short mini: address");
        return false;
    }
    state.emit(Event::new(ARRIVED_EVENT, json!({})));
    bg.request_open();
    true
}

// ---------------------------------------------------------------- HTTP

pub fn router(state: S, bg: Background) -> Router {
    Router::new()
        .route("/api/v1/links/open", post(open))
        .route("/api/v1/links/take", post(take))
        .layer(Extension(bg))
        .with_state(state)
}

/// What a second launch with a link does (CLI token), in place of `POST /api/v1/background/open`.
async fn open(State(s): State<S>, Extension(bg): Extension<Background>, c: Caller, crate::api::JsonBody(body): crate::api::JsonBody<Value>) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let url = body.get("url").and_then(Value::as_str).unwrap_or_default();
    crate::background::offer_activation(Some(&body));
    if !arrived(&s, &bg, url) {
        return Err(err(ErrorCode::InvalidInput, "That is not a Mini link."));
    }
    Ok(Json(json!({ "ok": true })))
}

/// The shell asks for the waiting link. Shell only: an address someone clicked is not for apps or the CLI to read.
async fn take(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(json!({ "url": s.links.take() })))
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINK: &str = "mini://open?app=dev.mini.canvas&view=main&go=me:1,me:2";

    fn app(id: &str, enabled: bool, views: &[(&str, bool)]) -> mini_contract::InstalledApp {
        let views: Vec<Value> = views.iter().map(|(v, out)| json!({ "id": v, "title": "View", "slots": ["pane"], "outsideLinks": out })).collect();
        let manifest: mini_contract::Manifest = serde_json::from_value(json!({
            "schema": "mini.app/v1", "id": id, "name": "App", "version": "1.0.0", "publisher": { "id": "mini", "name": "Mini" },
            "entry": { "ui": "ui/index.html" }, "views": views
        }))
        .unwrap();
        mini_contract::InstalledApp {
            id: id.into(),
            version: "1.0.0".into(),
            manifest: manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled,
            required: false,
            source: "local".into(),
            sha256: "0".repeat(64),
            installed_at: 0,
            dir: std::env::temp_dir().join("mini-links-test-not-used"),
        }
    }

    fn apps() -> Vec<mini_contract::InstalledApp> {
        vec![
            app("dev.mini.canvas", true, &[("main", true), ("history", false)]),
            app("dev.mini.files", true, &[("main", false), ("share", true)]),
            app("dev.mini.off", false, &[("main", false)]),
        ]
    }

    #[test]
    fn a_view_that_opted_in_is_admitted_and_one_that_did_not_is_refused() {
        let apps = apps();
        assert_eq!(admit(&apps, LINK), Ok(()));
        assert_eq!(admit(&apps, "MINI://Open/?app=dev.mini.canvas&view=main"), Ok(()), "scheme and route in any case, a slash before the query");
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.canvas&view=history"), Err(Refused::NotOptedIn));
        assert_eq!(admit(&apps, "mini://open?view=share&app=dev.mini.files"), Ok(()), "order does not matter");
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.files&view=main"), Err(Refused::NotOptedIn));
    }

    #[test]
    fn without_a_view_the_first_view_is_the_one_that_must_opt_in() {
        let apps = apps();
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.canvas"), Ok(()));
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.files"), Err(Refused::NotOptedIn), "its first view did not opt in, though another did");
    }

    #[test]
    fn a_link_that_can_open_nothing_is_left_for_the_shell_to_explain() {
        let apps = apps();
        assert_eq!(admit(&apps, "mini://open?app=dev.not.installed&view=main"), Ok(()));
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.off&view=main"), Ok(()), "switched off: the shell refuses it and says so");
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.canvas&view=nope"), Ok(()), "no such view: nothing to open");
    }

    #[test]
    fn a_link_the_host_cannot_read_one_way_only_is_refused() {
        let apps = apps();
        for bad in [
            "mini://open",
            "mini://open?",
            "mini:open?app=dev.mini.canvas",
            "mini:///open?app=dev.mini.canvas",
            "mini://settings/about?app=dev.mini.canvas",
            "mini://settings/a/b",
            "mini://settings/%61bout",
            "mini://settings//",
            "mini://open/x?app=dev.mini.canvas",
            "mini://app/dev.mini.files",
            "mini://open?view=main",
            // A second reader that decodes must not find another app or view than the one checked.
            "mini://open?app=dev.mini.canvas&app=dev.mini.files",
            "mini://open?app=dev.mini.canvas&view=main&view=history",
            "mini://open?app=dev.mini.canvas&%76iew=history",
            "mini://open?app=dev.mini.canvas&vi%65w=history",
            "mini://open?app=dev.mini.canvas&view=hist%6fry",
            "mini://open?app=dev.mini.canvas&view=main+x",
            "mini://open?app=dev.mini.canvas&view=",
            "mini://open?app=dev.mini.canvas&view",
            "mini://open?app=dev.mini.canvas&&view=main",
            "mini://open?app=dev.mini.canvas;view=history",
            "mini://open?app=dev.mini.canvas&view=main#x",
            "mini://open?app=../x",
        ] {
            assert_eq!(admit(&apps, bad), Err(Refused::Unreadable), "{bad}");
        }
        // Names are case-sensitive for every reader: `VIEW` is one more param (which the shell refuses), not the view.
        assert_eq!(admit(&apps, "mini://open?app=dev.mini.files&VIEW=share"), Err(Refused::NotOptedIn));
    }

    #[test]
    fn a_settings_route_is_carried_on_every_system() {
        for ok in ["mini://settings", "mini://settings/", "MINI://Settings/about", "mini://settings/mcp-servers"] {
            assert_eq!(admit(&apps(), ok), Ok(()), "{ok}");
        }
    }

    #[test]
    fn an_invite_is_carried_when_it_says_a_portal_and_a_code_and_nothing_else() {
        for ok in ["mini://join?portal=https%3A%2F%2Facme.test&token=abc_def-123", "MINI://Join/?token=abc&portal=https%3A%2F%2Facme.test"] {
            assert_eq!(acceptable(ok), Some(ok));
            assert_eq!(admit(&apps(), ok), Ok(()), "{ok}");
        }
        for bad in [
            "mini://join", "mini://join?", "mini://join?token=abc", "mini://join?portal=a&token=b&token=c", "mini://join?portal=a&token=b&name=x",
            "mini://join?portal=a&token=b#c", "mini://join/x?portal=a&token=b", "mini:join?portal=a&token=b",
        ] {
            assert_eq!(admit(&apps(), bad), Err(Refused::Unreadable), "{bad}");
        }
    }

    #[test]
    fn an_agent_link_opens_the_agents_own_view_or_nothing() {
        let agent = |out: bool| vec![app("dev.mini.agent", true, &[("panel", false), ("main", out)])];
        for ok in ["ai://", "AI://chat", "ai://chat/", "ai://chat/conv_0a1b", "ai://chat/conv_0a1b?ws=local:me", "ai://?ws=local:me"] {
            assert_eq!(acceptable(ok), Some(ok));
            assert_eq!(admit(&agent(true), ok), Ok(()), "{ok}");
            assert_eq!(admit(&agent(false), ok), Err(Refused::NotOptedIn), "{ok}: the view's manifest decides, as for any link");
        }
        for bad in [
            "ai://run/conv_1",
            "ai://chat/conv_1/x",
            "ai://chat/..",
            "ai://chat/a%2Fb",
            "ai://chat/conv_1?view=panel",
            "ai://chat/conv_1?app=dev.mini.files",
            "ai://chat/conv_1?%61pp=dev.mini.files",
            "ai://chat/conv_1?ws=a&ws=b",
            "ai://chat/conv_1?ws",
            "ai://chat/conv_1?",
            "ai://chat/conv_1#x",
            "ai://chat?ws=a?b",
            "ai://summarize this",
        ] {
            assert_eq!(admit(&agent(true), bad), Err(Refused::Unreadable), "{bad}");
        }
        assert_eq!(acceptable("ai: sum this up"), None, "ordinary text is not an address");
        assert!(is_link_argument("ai://chat/conv_1") && !is_link_argument("ai"));
    }

    #[test]
    fn only_a_short_clean_mini_address_is_carried() {
        assert_eq!(acceptable(LINK), Some(LINK));
        assert_eq!(acceptable("  MINI://open?app=a.b  \n"), Some("MINI://open?app=a.b"), "trimmed; the scheme's case does not matter");
        // The host does not judge what a mini: address means: the shell's parser refuses this one, with a reason.
        assert_eq!(acceptable("mini://nonsense"), Some("mini://nonsense"));
        for bad in ["", "mini", "https://example.com/?x=mini://open", "file:///etc/passwd", "javascript:alert(1)", "minix://open", "--profile"] {
            assert_eq!(acceptable(bad), None, "{bad:?}");
        }
        assert_eq!(acceptable("mini://open?app=a.b\u{0}&view=main"), None, "a control character");
        assert_eq!(acceptable("mini://open?app=a.b\r\nHost: x"), None, "a line break inside");
        let longest = format!("mini://open?app={}", "a".repeat(MAX_LENGTH - 16));
        assert_eq!(longest.len(), MAX_LENGTH);
        assert!(acceptable(&longest).is_some());
        assert!(acceptable(&format!("{longest}a")).is_none(), "one over the limit");
        // A multi-byte character across the scheme's length is not a panic.
        assert_eq!(acceptable("miné://open"), None);
    }

    #[test]
    fn a_link_argument_is_told_from_a_command() {
        assert!(is_link_argument(LINK));
        assert!(is_link_argument("Mini:open"));
        for other in ["open", "mini", "serve", "--background", "minimal", "é"] {
            assert!(!is_link_argument(other), "{other:?}");
        }
    }

    #[test]
    fn a_link_is_held_until_taken_and_given_once() {
        let inbox = Inbox::default();
        assert_eq!(inbox.take(), None, "nothing arrived");
        assert!(inbox.hold(LINK));
        assert_eq!(inbox.take().as_deref(), Some(LINK));
        assert_eq!(inbox.take(), None, "taken once");
    }

    #[test]
    fn a_newer_link_replaces_one_nobody_took() {
        let inbox = Inbox::default();
        for n in 0..10 {
            assert!(inbox.hold(&format!("mini://open?app=a.b&view=v{n}")));
        }
        assert_eq!(inbox.take().as_deref(), Some("mini://open?app=a.b&view=v9"));
        assert_eq!(inbox.take(), None, "ten clicks, one link");
    }

    #[test]
    fn text_that_is_not_carried_leaves_the_waiting_link_alone() {
        let inbox = Inbox::default();
        assert!(inbox.hold(LINK));
        assert!(!inbox.hold("https://example.com/"));
        assert_eq!(inbox.take().as_deref(), Some(LINK));
    }

    #[test]
    fn a_link_nobody_took_in_time_is_dropped() {
        let inbox = Inbox::default();
        let t0 = Instant::now();
        assert!(inbox.hold_at(LINK, t0));
        assert_eq!(inbox.take_at(t0 + KEEP).as_deref(), Some(LINK), "still in time");
        assert!(inbox.hold_at(LINK, t0));
        assert_eq!(inbox.take_at(t0 + KEEP + Duration::from_secs(1)), None, "too late");
        assert_eq!(inbox.take_at(t0), None, "and gone, not kept for a later ask");
    }
}
