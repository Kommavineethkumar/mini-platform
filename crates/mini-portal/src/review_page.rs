//! The phone review page (Prompt 36): a small, self-contained web page served by the portal at `/review`.
//!
//! It is the supported web path for reading a request and its evidence and answering it from a narrow touch screen,
//! with no Mini host, no pairing and no remote terminal. The page holds no data of its own: it signs in and calls the
//! same `/portal/v1` API (and so the same permissions) as every other client. The files are fixed text compiled into
//! the binary; nothing in them depends on the person or the organisation.

use axum::{
    http::{header, HeaderName, HeaderValue},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};

use crate::http::PortalState;

const INDEX: &str = r##"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>Mini review</title>
<link rel="stylesheet" href="/review/app.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="bar">
  <a class="brand" href="#/" id="home-link">Mini review</a>
  <span id="who" class="who" hidden></span>
  <button type="button" id="signout" class="quiet" hidden>Sign out</button>
</header>
<div id="net" class="banner" role="status" hidden></div>
<main id="main" tabindex="-1">
  <noscript><p>Mini review needs JavaScript to sign in and send your reply.</p></noscript>
</main>
<div id="live" class="sr" role="status" aria-live="polite"></div>
<script src="/review/app.js"></script>
</body>
</html>
"##;
const SCRIPT: &str = include_str!("review_ui/app.js");
const STYLE: &str = include_str!("review_ui/app.css");

/// Scripts and styles come only from this origin, the page cannot be framed, and it sends no referrer: a task id in the
/// address never reaches another site.
const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; \
                   base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub(crate) fn asset(content_type: &'static str, body: impl IntoResponse) -> Response {
    asset_with(content_type, CSP, body)
}

/// [`asset`] under another page's policy, for a page that needs one more thing than the review page (a logo, say).
pub(crate) fn asset_with(content_type: &'static str, csp: &'static str, body: impl IntoResponse) -> Response {
    (
        [
            (header::CONTENT_TYPE, HeaderValue::from_static(content_type)),
            // A signed-in page and its script are never kept by a shared cache or the back-forward cache.
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
            (header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(csp)),
            (header::REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
            (header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
            (HeaderName::from_static("x-frame-options"), HeaderValue::from_static("DENY")),
        ],
        body,
    )
        .into_response()
}

async fn index() -> Response {
    asset("text/html; charset=utf-8", INDEX)
}

async fn script() -> Response {
    asset("text/javascript; charset=utf-8", SCRIPT)
}

async fn style() -> Response {
    asset("text/css; charset=utf-8", STYLE)
}

/// `/review`, `/review/`, `/review/app.js` and `/review/app.css`, mounted at the portal root.
pub fn routes() -> Router<PortalState> {
    Router::new()
        .route("/review", get(index))
        .route("/review/", get(index))
        .route("/review/app.js", get(script))
        .route("/review/app.css", get(style))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_loads_only_its_own_files_and_has_no_inline_code() {
        assert!(INDEX.contains(r#"src="/review/app.js""#) && INDEX.contains(r#"href="/review/app.css""#));
        assert!(!INDEX.contains("<style") && !INDEX.contains("onclick="), "the policy forbids inline code");
        assert!(INDEX.contains("width=device-width, initial-scale=1"), "zoom is never disabled");
        assert!(!INDEX.contains("user-scalable") && !INDEX.contains("maximum-scale"));
        assert!(!CSP.contains("unsafe-inline") && !CSP.contains("unsafe-eval") && CSP.contains("frame-ancestors 'none'"));
    }

    #[test]
    fn script_never_puts_a_draft_in_a_notification_title_or_url() {
        assert!(!SCRIPT.contains("new Notification") && !SCRIPT.contains("setAppBadge") && !SCRIPT.contains("serviceWorker"));
        assert!(!SCRIPT.contains("innerHTML") && !SCRIPT.contains("document.write") && !SCRIPT.contains("eval("));
        assert!(SCRIPT.contains(r#"document.title = "Mini review""#));
    }
}
