//! Links clicked outside Mini (`mini://open?app=…&view=…` in mail, a chat, a web page).
//!
//! The operating system gives the desktop the address: as an Apple event on macOS, as an argument of a new launch on
//! Linux and Windows (which a second launch passes on with `POST /api/v1/links/open`). The host does **not** read the
//! link. It only decides whether the text is worth carrying ([`acceptable`]: it is a `mini:` address, it is short, it
//! has no control characters) and keeps it until the shell asks for it. What the link means, and whether it may open
//! anything, is decided in one place only: `parseOpenLink` in `ui/shell/src/state/openLink.ts`, the same parser a
//! link pasted into the command palette goes through.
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
    let scheme = text.get(..SCHEME.len())?;
    if !scheme.eq_ignore_ascii_case(SCHEME) || text.len() > MAX_LENGTH || text.chars().any(char::is_control) {
        return None;
    }
    Some(text)
}

/// Whether a process argument is a link the operating system passed (`mini "mini://open?…"`), as opposed to a command.
pub fn is_link_argument(arg: &str) -> bool {
    arg.get(..SCHEME.len()).is_some_and(|s| s.eq_ignore_ascii_case(SCHEME))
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
/// a request to see Mini). `false` when the text was not [`acceptable`]; nothing happens then.
pub fn arrived(state: &HostState, bg: &Background, url: &str) -> bool {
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
