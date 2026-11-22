//! OIDC Single Sign-On configuration, PKCE authorization start and JIT token/identity exchange.

use super::{audit, clean_name, create_session, find_org, find_user, http_url, normalize_email, random_token, DeviceIn};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use base64::Engine;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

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
            "jitProvisioning": row.map_or(true, |r| r.allow_jit),
            "updatedAt": row.map(|r| r.updated_at),
            "redirectUri": redirect_uri,
        }
    })
}

pub fn get_sso(tx: &mut dyn Tx, user: &User, org_key: &str, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let row = tx.org_sso(&org.id)?;
    Ok(sso_view(&org.slug, row.as_ref(), public_url))
}

pub fn put_sso(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value, public_url: Option<&str>) -> MiniResult<Value> {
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
    let auth_ep = str_in("authorizationEndpoint", "authorization_endpoint")
        .unwrap_or_else(|| default_ep(prev.as_ref().map(|p| p.authorization_endpoint.as_str()), "authorize"));
    let token_ep = str_in("tokenEndpoint", "token_endpoint")
        .unwrap_or_else(|| default_ep(prev.as_ref().map(|p| p.token_endpoint.as_str()), "oauth/token"));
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
        .unwrap_or_else(|| prev.as_ref().map_or(true, |p| p.allow_jit));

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

fn url_encode_param(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn pkce_s256(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn start(tx: &mut dyn Tx, org_key: &str, body: Value, public_url: Option<&str>) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let sso = tx
        .org_sso(&org.id)?
        .filter(|s| s.enabled)
        .ok_or_else(|| MiniError::forbidden("Single sign-on is not enabled for this organization."))?;
    let base = public_url.unwrap_or("http://127.0.0.1:7780").trim_end_matches('/');
    let redirect_uri = body
        .get("redirectUri")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{base}/portal/v1/auth/oidc/{}/callback", org.slug));
    http_url(&redirect_uri, "redirectUri")?;

    let state = random_token();
    let nonce = random_token();
    let code_verifier = match body.get("codeVerifier").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) if (43..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~')) => v.to_string(),
        Some(_) => return Err(MiniError::invalid("codeVerifier must be 43 to 128 RFC 7636 characters.")),
        None => format!("{}{}", random_token(), random_token()),
    };
    let challenge = pkce_s256(&code_verifier);
    let now = now_ms();
    tx.insert_oidc_state(&OidcStateRow {
        state: state.clone(),
        org_id: org.id.clone(),
        code_verifier: code_verifier.clone(),
        nonce: nonce.clone(),
        redirect_uri: redirect_uri.clone(),
        expires_at: now + 10 * 60_000,
    })?;
    let sep = if sso.authorization_endpoint.contains('?') { '&' } else { '?' };
    let auth_url = format!(
        "{}{sep}response_type=code&client_id={}&redirect_uri={}&scope={}&state={}&nonce={}&code_challenge={}&code_challenge_method=S256",
        sso.authorization_endpoint,
        url_encode_param(&sso.client_id),
        url_encode_param(&redirect_uri),
        url_encode_param(&sso.scopes),
        url_encode_param(&state),
        url_encode_param(&nonce),
        url_encode_param(&challenge),
    );
    Ok(json!({
        "authorizationUrl": auth_url,
        "state": state,
        "nonce": nonce,
        "codeVerifier": code_verifier,
        "codeChallenge": challenge,
        "redirectUri": redirect_uri,
    }))
}

pub fn exchange(tx: &mut dyn Tx, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let sso = tx
        .org_sso(&org.id)?
        .filter(|s| s.enabled)
        .ok_or_else(|| MiniError::forbidden("Single sign-on is not enabled for this organization."))?;
    let state_token = body.get("state").and_then(Value::as_str).unwrap_or_default().trim();
    if state_token.is_empty() {
        return Err(MiniError::invalid("OIDC state is required."));
    }
    let now = now_ms();
    let st = tx
        .take_oidc_state(state_token, now)?
        .filter(|s| s.org_id == org.id && s.expires_at > now)
        .ok_or_else(|| MiniError::new(ErrorCode::Unauthenticated, "OIDC state is invalid or expired."))?;

    let verifier = body.get("codeVerifier").and_then(Value::as_str).unwrap_or_default().trim();
    if verifier.is_empty() || verifier != st.code_verifier {
        return Err(MiniError::new(ErrorCode::Unauthenticated, "PKCE codeVerifier does not match."));
    }
    if body.get("nonce").and_then(Value::as_str).is_some_and(|n| n != st.nonce) {
        return Err(MiniError::new(ErrorCode::Unauthenticated, "OIDC nonce does not match."));
    }
    let subject = body.get("subject").or_else(|| body.get("sub")).and_then(Value::as_str).unwrap_or_default().trim();
    if subject.is_empty() || subject.len() > 255 || subject.chars().any(char::is_control) {
        return Err(MiniError::invalid("OIDC subject is required."));
    }
    let email = normalize_email(body.get("email").and_then(Value::as_str).unwrap_or_default())?;
    let display_name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|n| clean_name(n, "Name"))
        .transpose()?
        .unwrap_or_else(|| email.split('@').next().unwrap_or("Member").to_string());

    let user = if let Some(ident) = tx.user_identity(&org.id, subject)? {
        find_user(tx, &ident.user_id)?
    } else if let Some((existing, _)) = tx.user_by_email(&email)? {
        // An email address alone never proves who someone is. Attach to an
        // existing account only when the provider says it verified the address
        // AND that account already belongs to this organization.
        let verified = body.get("emailVerified").or_else(|| body.get("email_verified")).and_then(Value::as_bool) == Some(true);
        if !verified {
            return Err(MiniError::forbidden(
                "An account with this email already exists, and the identity provider did not verify the address. Verify the email with your provider, or sign in with your password.",
            ));
        }
        if tx.org_member(&org.id, &existing.id)?.is_none() {
            return Err(MiniError::forbidden(
                "An account with this email already exists but does not belong to this organization, so it cannot be linked by single sign-on. Ask an owner to invite it first.",
            ));
        }
        existing
    } else {
        if !sso.allow_jit {
            return Err(MiniError::forbidden("Just-in-time provisioning is disabled for this organization."));
        }
        let u = User {
            id: new_id("usr"),
            email: email.clone(),
            name: display_name,
            is_operator: false,
            created_at: now,
        };
        tx.insert_user(&u, "!oidc-only")?;
        u
    };

    tx.upsert_user_identity(&UserIdentityRow {
        org_id: org.id.clone(),
        provider_issuer: sso.issuer_url.clone(),
        subject: subject.to_string(),
        user_id: user.id.clone(),
        email: email.clone(),
        created_at: now,
    })?;

    let default_role = OrgRole::parse(&sso.default_role).unwrap_or(OrgRole::Member);
    match tx.org_member(&org.id, &user.id)? {
        Some(m) if m.status == MemberStatus::Active => {}
        Some(mut m) => {
            if !sso.allow_jit {
                return Err(MiniError::forbidden("Your membership in this organization is not active."));
            }
            m.status = MemberStatus::Active;
            m.role = default_role;
            m.joined_at = now;
            m.offboard_at = None;
            m.transfer_to = None;
            tx.upsert_org_member(&m)?;
        }
        None => {
            if !sso.allow_jit {
                return Err(MiniError::forbidden("You are not a member of this organization."));
            }
            tx.upsert_org_member(&OrgMember {
                org_id: org.id.clone(),
                user_id: user.id.clone(),
                role: default_role,
                status: MemberStatus::Active,
                joined_at: now,
                offboard_at: None,
                transfer_to: None,
                title: None,
                manager_user_id: None,
            })?;
        }
    }

    let dev_in: Option<DeviceIn> = body.get("device").and_then(|v| serde_json::from_value(v.clone()).ok());
    let (token, device) = create_session(tx, &user, dev_in)?;
    audit(
        tx,
        Some(&org.id),
        Some(&user),
        "auth.oidc_login",
        "user",
        &user.id,
        json!({"issuer": sso.issuer_url, "subject": subject}),
    )?;
    Ok(json!({
        "token": token,
        "user": user,
        "device": device,
        "orgId": org.id,
    }))
}
