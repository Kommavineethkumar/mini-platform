//! Org access settings: how people join (`invite_only`, `domain_auto_join`, `domain_request`), which email domains
//! count, and the single sign-on provider the org has registered.
//!
//! What is enforced today: `domain_auto_join` admits a new account as a `member` when its email domain is on the
//! list (see [`auto_join`]). The portal does not verify email addresses and has no OIDC/SAML sign-in flow yet, so
//! `domain_request` and `ssoProvider` (including `enforceSso`) are recorded for the admin and for clients, and
//! nothing blocks password sign-in.

use super::{audit, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde_json::{json, Value};

pub const JOIN_MODES: &[&str] = &["invite_only", "domain_auto_join", "domain_request"];
pub const MAX_DOMAINS: usize = 20;
/// Public mail providers: anyone can hold an address there, so listing one would open the org to the world.
const PUBLIC_MAIL: &[&str] = &[
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com", "me.com",
    "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com", "yandex.com", "qq.com",
    "163.com", "126.com", "fastmail.com", "hey.com", "tutanota.com",
];

fn default_config() -> Value {
    json!({"joinMode": "invite_only", "allowedDomains": [], "ssoProvider": null})
}

fn view(tx: &mut Tx<'_>, row: Option<&OrgAccessRow>) -> MiniResult<Value> {
    let mut v = row.map(|r| r.config.clone()).filter(Value::is_object).unwrap_or_else(default_config);
    v["updatedAt"] = json!(row.map(|r| r.updated_at));
    v["updatedBy"] = match row {
        Some(r) => user_brief(tx, &r.updated_by)?,
        None => Value::Null,
    };
    Ok(v)
}

pub fn get(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_edit = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let row = tx.org_access(&org.id)?;
    Ok(json!({"access": view(tx, row.as_ref())?, "canEdit": can_edit}))
}

fn domain(d: &str) -> MiniResult<String> {
    let d = d.trim().trim_start_matches('@').to_ascii_lowercase();
    let labels: Vec<&str> = d.split('.').collect();
    let ok = d.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|l| !l.is_empty() && l.len() <= 63 && !l.starts_with('-') && !l.ends_with('-') && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        && labels.last().is_some_and(|t| t.len() >= 2 && t.chars().all(|c| c.is_ascii_alphabetic()));
    if !ok {
        return Err(MiniError::invalid(format!("'{d}' is not a valid email domain (for example acme.com).")));
    }
    if PUBLIC_MAIL.contains(&d.as_str()) {
        return Err(MiniError::invalid(format!("'{d}' is a public mail provider; anyone could join. Use your company domain.")));
    }
    Ok(d)
}

fn url(s: &str) -> MiniResult<String> {
    let t = s.trim();
    let ok = t.len() <= 300
        && !t.chars().any(|c| c.is_control() || c.is_whitespace())
        && (t.starts_with("https://") || t.starts_with("http://localhost") || t.starts_with("http://127.0.0.1"))
        && !t.contains('@');
    if ok { Ok(t.to_string()) } else { Err(MiniError::invalid("The issuer URL is an https:// URL (http:// only for localhost) without credentials.")) }
}

fn sso(v: &Value) -> MiniResult<Value> {
    let kind = v.get("kind").and_then(Value::as_str).unwrap_or_default();
    if !matches!(kind, "oidc" | "saml") {
        return Err(MiniError::invalid("The SSO kind is 'oidc' or 'saml'."));
    }
    let issuer = url(v.get("issuerUrl").and_then(Value::as_str).unwrap_or_default())?;
    let client = v.get("clientId").and_then(Value::as_str).unwrap_or_default().trim().to_string();
    if client.is_empty() || client.chars().count() > 200 || client.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("The SSO client id is 1 to 200 characters."));
    }
    let enforce = match v.get("enforceSso") {
        None | Some(Value::Null) => false,
        Some(b) => b.as_bool().ok_or_else(|| MiniError::invalid("enforceSso must be true or false."))?,
    };
    Ok(json!({"kind": kind, "issuerUrl": issuer, "clientId": client, "enforceSso": enforce}))
}

pub fn put(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let obj = body.as_object().ok_or_else(|| MiniError::invalid("Send a JSON object."))?;
    let old = tx.org_access(&org.id)?;
    let mut cfg = old.as_ref().map(|r| r.config.clone()).filter(Value::is_object).unwrap_or_else(default_config);
    // `base`: what the sender saw in the keys it changes.
    super::still_as_shown(obj.get("base"), "how people join", ["joinMode", "allowedDomains", "ssoProvider"].map(|k| (k, obj.get(k).cloned(), cfg[k].clone())))?;
    let mut changed: Vec<&str> = Vec::new();
    if let Some(m) = obj.get("joinMode") {
        let m = m.as_str().unwrap_or_default();
        if !JOIN_MODES.contains(&m) {
            return Err(MiniError::invalid("joinMode is 'invite_only', 'domain_auto_join' or 'domain_request'."));
        }
        cfg["joinMode"] = json!(m);
        changed.push("joinMode");
    }
    if let Some(d) = obj.get("allowedDomains") {
        let list = d.as_array().ok_or_else(|| MiniError::invalid("allowedDomains must be a list."))?;
        if list.len() > MAX_DOMAINS {
            return Err(MiniError::invalid(format!("At most {MAX_DOMAINS} domains.")));
        }
        let mut out: Vec<String> = Vec::new();
        for item in list {
            let d = domain(item.as_str().unwrap_or_default())?;
            if !out.contains(&d) {
                out.push(d);
            }
        }
        cfg["allowedDomains"] = json!(out);
        changed.push("allowedDomains");
    }
    if let Some(s) = obj.get("ssoProvider") {
        cfg["ssoProvider"] = if s.is_null() { Value::Null } else { sso(s)? };
        changed.push("ssoProvider");
    }
    let mode = cfg["joinMode"].as_str().unwrap_or("invite_only").to_string();
    let domains = cfg["allowedDomains"].as_array().map(|a| a.len()).unwrap_or(0);
    if mode != "invite_only" && domains == 0 {
        return Err(MiniError::invalid("Add at least one email domain for this join mode."));
    }
    let row = OrgAccessRow { org_id: org.id.clone(), config: cfg.clone(), updated_by: user.id.clone(), updated_at: now_ms() };
    tx.put_org_access(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "access.update",
        "org",
        &org.id,
        json!({"changed": changed, "joinMode": mode, "allowedDomains": cfg["allowedDomains"], "sso": cfg["ssoProvider"].get("kind"), "enforceSso": cfg["ssoProvider"].get("enforceSso")}),
    )?;
    Ok(json!({"access": view(tx, Some(&row))?, "canEdit": true}))
}

/// Admits a freshly registered user to every org that auto-joins their email domain, as a `member` (never a
/// role with more reach). Returns the ids of the orgs joined.
pub fn auto_join(tx: &mut Tx<'_>, user: &User) -> MiniResult<Vec<String>> {
    let Some(domain) = user.email.rsplit_once('@').map(|(_, d)| d.to_ascii_lowercase()) else { return Ok(Vec::new()) };
    let mut joined = Vec::new();
    for row in tx.auto_join_access()? {
        let listed = row.config["allowedDomains"].as_array().is_some_and(|a| a.iter().any(|d| d.as_str() == Some(domain.as_str())));
        if !listed || tx.org_member(&row.org_id, &user.id)?.is_some() {
            continue;
        }
        tx.upsert_org_member(&OrgMember {
            org_id: row.org_id.clone(),
            user_id: user.id.clone(),
            role: OrgRole::Member,
            status: MemberStatus::Active,
            joined_at: now_ms(),
            offboard_at: None,
            transfer_to: None,
            title: None,
            manager_user_id: None,
        })?;
        audit(tx, Some(&row.org_id), Some(user), "member.auto_join", "user", &user.id, json!({"domain": domain, "role": "member"}))?;
        joined.push(row.org_id);
    }
    Ok(joined)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn domains_are_normalised_and_public_mail_is_refused() {
        assert_eq!(domain(" @Acme.COM ").unwrap(), "acme.com");
        assert_eq!(domain("eng.acme.co.uk").unwrap(), "eng.acme.co.uk");
        for bad in ["acme", "a b.com", "-x.com", "acme.c", "acme..com", "gmail.com", "@outlook.com", ""] {
            assert!(domain(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn sso_needs_a_safe_issuer() {
        assert!(sso(&json!({"kind": "oidc", "issuerUrl": "https://login.acme.com", "clientId": "abc"})).is_ok());
        assert!(sso(&json!({"kind": "oidc", "issuerUrl": "http://login.acme.com", "clientId": "abc"})).is_err());
        assert!(sso(&json!({"kind": "oidc", "issuerUrl": "https://u:p@login.acme.com", "clientId": "abc"})).is_err());
        assert!(sso(&json!({"kind": "ldap", "issuerUrl": "https://x.com", "clientId": "abc"})).is_err());
        assert!(sso(&json!({"kind": "saml", "issuerUrl": "https://x.com", "clientId": ""})).is_err());
    }
}
