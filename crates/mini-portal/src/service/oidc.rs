//! OIDC single sign-on configuration.

use super::{audit, find_org, http_url, still_as_shown};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde_json::{json, Value};

fn sso_view(org_slug: &str, row: Option<&SsoRow>, public_url: Option<&str>) -> Value {
    let base = public_url.unwrap_or("http://127.0.0.1:7780").trim_end_matches('/');
    let redirect_uri = format!("{base}/portal/v1/auth/oidc/{org_slug}/callback");
    json!({
        "sso": {
            "enabled": row.is_some_and(|r| r.enabled),
            "issuer": row.map_or("", |r| r.issuer_url.as_str()),
            "authorizationEndpoint": row.map_or("", |r| r.authorization_endpoint.as_str()),
            "tokenEndpoint": row.map_or("", |r| r.token_endpoint.as_str()),
            "clientId": row.map_or("", |r| r.client_id.as_str()),
            "clientSecretSet": row.is_some_and(|r| !r.client_secret.is_empty()),
            "scopes": row.map_or("openid profile email", |r| r.scopes.as_str()),
            "defaultRole": row.map_or("member", |r| r.default_role.as_str()),
            "jitProvisioning": row.is_none_or(|r| r.allow_jit),
            "updatedAt": row.map(|r| r.updated_at),
            "redirectUri": redirect_uri,
        }
    })
}

pub fn get_sso(tx: &mut Tx<'_>, user: &User, org_key: &str, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let row = tx.org_sso(&org.id)?;
    Ok(sso_view(&org.slug, row.as_ref(), public_url))
}

pub fn put_sso(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let prev = tx.org_sso(&org.id)?;
    let enabled = body.get("enabled").and_then(Value::as_bool).unwrap_or_else(|| prev.as_ref().is_some_and(|p| p.enabled));
    let str_in = |k1: &str, k2: &str| body.get(k1).or_else(|| body.get(k2)).and_then(Value::as_str).map(|s| s.trim().to_string());

    let issuer = str_in("issuer", "issuerUrl").unwrap_or_else(|| prev.as_ref().map(|p| p.issuer_url.clone()).unwrap_or_default());
    let default_ep = |prev_ep: Option<&str>, suffix: &str| {
        prev_ep
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| if issuer.is_empty() { String::new() } else { format!("{}/{suffix}", issuer.trim_end_matches('/')) })
    };
    // A form sends one that was left empty as "": it follows from the issuer then, also when one was saved before.
    let endpoint = |sent: Option<String>, prev_ep: Option<&str>, suffix: &str| match sent {
        Some(s) if s.is_empty() => default_ep(None, suffix),
        Some(s) => s,
        None => default_ep(prev_ep, suffix),
    };
    let auth_ep = endpoint(
        str_in("authorizationEndpoint", "authorization_endpoint"),
        prev.as_ref().map(|p| p.authorization_endpoint.as_str()),
        "authorize",
    );
    let token_ep = endpoint(
        str_in("tokenEndpoint", "token_endpoint"),
        prev.as_ref().map(|p| p.token_endpoint.as_str()),
        "oauth/token",
    );
    let client_id = str_in("clientId", "client_id").unwrap_or_else(|| prev.as_ref().map(|p| p.client_id.clone()).unwrap_or_default());
    let client_secret = body
        .get("clientSecret")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| prev.as_ref().map(|p| p.client_secret.clone()).unwrap_or_default());
    let scopes = str_in("scopes", "scope")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| prev.as_ref().map(|p| p.scopes.clone()).unwrap_or_else(|| "openid profile email".into()));
    let default_role_str = str_in("defaultRole", "default_role")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| prev.as_ref().map(|p| p.default_role.clone()).unwrap_or_else(|| "member".into()));
    let role = OrgRole::parse(&default_role_str)?;
    if matches!(role, OrgRole::Owner) {
        return Err(MiniError::invalid("SSO defaultRole cannot be owner."));
    }
    let allow_jit = body
        .get("jitProvisioning")
        .or_else(|| body.get("allowJit"))
        .and_then(Value::as_bool)
        .unwrap_or_else(|| prev.as_ref().is_none_or(|p| p.allow_jit));

    for (val, label) in [(&issuer, "SSO issuer"), (&auth_ep, "authorizationEndpoint"), (&token_ep, "tokenEndpoint")] {
        if enabled || !val.is_empty() {
            http_url(val, label)?;
        }
    }
    if enabled && (client_id.is_empty() || client_id.len() > 256 || client_id.chars().any(char::is_control)) {
        return Err(MiniError::invalid("SSO clientId is required when enabled."));
    }

    let row = SsoRow {
        org_id: org.id.clone(),
        issuer_url: issuer,
        authorization_endpoint: auth_ep,
        token_endpoint: token_ep,
        client_id,
        client_secret,
        scopes,
        default_role: role.as_str().into(),
        allow_jit,
        enabled,
        updated_by: user.id.clone(),
        updated_at: now_ms(),
    };
    let was = sso_view(&org.slug, prev.as_ref(), None)["sso"].take();
    let mut now = sso_view(&org.slug, Some(&row), None)["sso"].take();
    let fields = ["enabled", "issuer", "authorizationEndpoint", "tokenEndpoint", "clientId", "scopes", "defaultRole", "jitProvisioning"];
    // A secret is never shown, so a form cannot say which one it replaces: with a new one it goes by when all of this was saved last.
    let new_secret = body.get("clientSecret").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty());
    let saved_at = ("updatedAt", new_secret.then_some(Value::Bool(true)), was["updatedAt"].clone());
    let shown = fields.map(|k| (k, Some(now[k].take()), was[k].clone()));
    still_as_shown(body.get("base"), "single sign-on", shown.into_iter().chain([saved_at]))?;
    tx.upsert_org_sso(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "sso.update",
        "org",
        &org.id,
        json!({"enabled": row.enabled, "issuer": row.issuer_url, "defaultRole": row.default_role, "jitProvisioning": row.allow_jit}),
    )?;
    Ok(sso_view(&org.slug, Some(&row), public_url))
}
