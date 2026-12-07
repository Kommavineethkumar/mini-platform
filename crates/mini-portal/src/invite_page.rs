use axum::{
    extract::{Path, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use mini_contract::ErrorCode;
use serde_json::Value;

use crate::{http::PortalState, review_page::asset, service::orgs};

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
    let html = format!(r#"<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mini invitation</title><link rel="stylesheet" href="../review/app.css"><main><p>Mini Portal · <span id="host"></span></p>{content}</main><script type="module" src="assets/app.js"></script></html>"#);
    (status, asset("text/html; charset=utf-8", html)).into_response()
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
}
