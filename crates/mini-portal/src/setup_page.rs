//! Setting a portal up from a browser: the page at `/setup`, and the portal's front page at `/`.
//!
//! `/setup` holds no data of its own. It creates the first account with the one-time code the server printed, names the
//! team and its first workspace, sets who may join and the address people use, and makes invitations, all through the same
//! `/portal/v1` calls as every other client. The code arrives after `#` in the printed link, so it is never sent in an
//! address, never logged by a proxy and never in a referrer.

use axum::{
    extract::State,
    response::{IntoResponse, Redirect, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};

use crate::{http::{ApiError, PortalState}, review_page::asset};

/// Where people get Mini (docs/DISTRIBUTION.md).
pub(crate) const DOWNLOADS: &str = "https://mini-platform-downloads.web.app/";

const FRONT: &str = include_str!("setup_ui/front.html");
const INDEX: &str = include_str!("setup_ui/index.html");
const SCRIPT: &str = include_str!("setup_ui/app.js");
const STYLE: &str = include_str!("setup_ui/app.css");

async fn needs_operator(s: &PortalState) -> Result<bool, ApiError> {
    Ok(s.store.read(|tx| tx.user_count()).await? == 0)
}

/// `GET /portal/v1/setup` (no sign-in): what the page needs before anyone has an account. Registering already tells as much.
pub(crate) async fn status(State(s): State<PortalState>) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!({"needsOperator": needs_operator(&s).await?, "openSignUp": s.self_serve()})))
}

/// `/`: a portal nobody runs yet leads to its setup; any other says what it is.
pub(crate) async fn front(State(s): State<PortalState>) -> Response {
    match needs_operator(&s).await {
        Ok(true) => Redirect::to("/setup").into_response(),
        Ok(false) => asset("text/html; charset=utf-8", FRONT.replace("{downloads}", DOWNLOADS)),
        Err(e) => e.into_response(),
    }
}

async fn index() -> Response {
    asset("text/html; charset=utf-8", INDEX.replace("{downloads}", DOWNLOADS))
}

async fn script() -> Response {
    asset("text/javascript; charset=utf-8", SCRIPT)
}

async fn style() -> Response {
    asset("text/css; charset=utf-8", STYLE)
}

pub(crate) fn routes() -> Router<PortalState> {
    Router::new()
        .route("/setup", get(index))
        .route("/setup/", get(index))
        .route("/setup/app.js", get(script))
        .route("/setup/app.css", get(style))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_load_only_their_own_files_and_hold_no_inline_code() {
        for page in [INDEX, FRONT] {
            assert!(!page.contains("<style") && !page.contains(" style=") && !page.contains("onclick="), "the policy forbids inline code");
            assert!(page.contains("width=device-width, initial-scale=1") && page.contains("{downloads}"));
        }
        assert!(INDEX.contains(r#"src="/setup/app.js""#) && INDEX.contains(r#"href="/setup/app.css""#));
        assert!(DOWNLOADS.starts_with("https://"));
    }

    #[test]
    fn the_script_keeps_the_code_and_the_password_to_itself() {
        for kept in ["localStorage", "sessionStorage", "document.cookie", "innerHTML", "document.write", "eval(", "console."] {
            assert!(!SCRIPT.contains(kept), "{kept}");
        }
        // The code leaves the address bar and the history as soon as it is read.
        assert!(SCRIPT.contains("history.replaceState"));
    }
}
