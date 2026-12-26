use axum::{
    extract::{Path, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use mini_contract::ErrorCode;
use serde_json::Value;

use crate::{http::PortalState, review_page::{asset, asset_with}, service::orgs};

/// The review page's policy, plus pictures written into the page itself: the organisation's logo. An SVG shown by `<img>`
/// runs no script and loads nothing, so a logo cannot act on this page.
const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; \
                   base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub(crate) async fn private_response(mut res: Response) -> Response {
    // Also cover early rejections from the preview rate limiter and path extractor.
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res.headers_mut().insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res
}

pub(crate) async fn script() -> Response {
    asset("text/javascript; charset=utf-8", include_str!("invite_ui/app.js"))
}

fn escaped(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// The organisation's logo as an `<img>`, or nothing. Every byte that is not a letter or a digit is percent-encoded, so the
/// logo's own text can never leave the attribute it sits in.
pub(crate) fn logo(org: &Value) -> String {
    let Some(svg) = org["logoSvg"].as_str().map(str::trim).filter(|s| s.starts_with("<svg") || s.starts_with("<?xml")) else {
        return String::new();
    };
    let mut data = String::with_capacity(svg.len() * 2);
    for b in svg.bytes() {
        if b.is_ascii_alphanumeric() { data.push(b as char) } else { data.push_str(&format!("%{b:02X}")) }
    }
    format!(r#"<img class="org-logo" alt="" width="48" height="48" src="data:image/svg+xml;charset=utf-8,{data}">"#)
}

/// The organisation's colour for the page's script to use (the policy allows no inline style), or nothing.
fn colour(org: &Value) -> String {
    org["color"].as_str()
        .filter(|c| c.len() == 7 && c.starts_with('#') && c.bytes().skip(1).all(|b| b.is_ascii_hexdigit()))
        .map(|c| format!(r#"<meta name="org-colour" content="{c}">"#))
        .unwrap_or_default()
}

fn form(preview: &Value) -> String {
    let email = preview["email"].as_str().unwrap_or_default();
    let readonly = if email.is_empty() { "" } else { "readonly" };
    let workspace_names = preview["workspaces"].as_array().into_iter().flatten()
        .filter_map(|w| w["name"].as_str()).map(escaped).collect::<Vec<_>>();
    let workspaces = if workspace_names.is_empty() { String::new() } else {
        format!("<p>Workspaces: {}</p>", workspace_names.join(", "))
    };
    // The email field is rendered here because `readonly` is conditional: a bare `{readonly}` inside the
    // tag would leave the template unparseable as HTML.
    let email_field = format!(
        r#"<label>Email <input type="email" id="email" autocomplete="username" value="{}"{} required></label>"#,
        escaped(email), if readonly.is_empty() { String::new() } else { format!(" {readonly}") });
    format!(include_str!("invite_ui/form.html"), org = escaped(preview["org"]["name"].as_str().unwrap_or_default()),
        email_field = email_field, workspaces = workspaces)
}

pub(crate) async fn landing(State(s): State<PortalState>, Path(token): Path<String>) -> Response {
    let preview = s.store.read(move |tx| orgs::preview_invite(tx, &token)).await;
    // Only an invitation that can still be used shows whose it is.
    let (colour, logo) = preview.as_ref().ok().filter(|p| p["status"] == "pending")
        .map(|p| (colour(&p["org"]), logo(&p["org"]))).unwrap_or_default();
    let (status, content) = match preview {
        Ok(p) if p["status"] == "pending" => (StatusCode::OK, form(&p)),
        Ok(p) if p["status"] == "accepted" => (StatusCode::OK, include_str!("invite_ui/recover.html").into()),
        Ok(p) => {
            let reason = match p["status"].as_str() {
                Some("expired") => "expired",
                _ => "been revoked",
            };
            (StatusCode::GONE, format!("<h1>This invitation has {reason}.</h1><p>Ask your inviter for a new link.</p>"))
        }
        Err(e) if e.code == ErrorCode::NotFound => (StatusCode::NOT_FOUND, "<h1>This invitation is invalid.</h1>".into()),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "<h1>Unable to load the invitation. Try again later.</h1>".into()),
    };
    let html = format!(r#"<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mini invitation</title>{colour}<link rel="stylesheet" href="../review/app.css"><main><p>Mini Portal · <span id="host"></span></p>{logo}{content}</main><script type="module" src="assets/app.js"></script></html>"#);
    (status, asset_with("text/html; charset=utf-8", CSP, html)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invite_fields_render_as_text() {
        let preview = serde_json::json!({"org":{"name":"A & B"},"email":"a\"@example.org",
            "workspaces":[{"name":"<Sales>"}]});
        let body = form(&preview);
        assert!(body.contains("Join A &amp; B"));
        assert!(body.contains("Workspaces: &lt;Sales&gt;"));
        assert!(body.contains(r#"value="a&quot;@example.org" readonly"#));
    }

    #[test]
    fn an_organisations_look_cannot_add_markup() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg"><text>"><b id=x></text></svg>"#;
        let img = logo(&serde_json::json!({"logoSvg": svg}));
        assert!(img.starts_with("<img class=\"org-logo\"") && img.ends_with("\">"), "{img}");
        assert_eq!(img.matches('<').count(), 1, "the logo's own markup is encoded: {img}");
        assert_eq!(img.matches('"').count(), 10, "no quote of the logo's own: {img}");
        assert_eq!(colour(&serde_json::json!({"color": "#1f4fd1"})), "<meta name=\"org-colour\" content=\"#1f4fd1\">");
        for bad in [Value::Null, "<b>".into(), "".into()] {
            assert_eq!(logo(&serde_json::json!({"logoSvg": bad})), "");
        }
        for bad in [Value::Null, "red".into(), "#12\"><b".into(), "#12345é".into()] {
            assert_eq!(colour(&serde_json::json!({"color": bad})), "");
        }
        assert!(CSP.contains("img-src data:") && !CSP.contains("unsafe-inline"));
    }
}
