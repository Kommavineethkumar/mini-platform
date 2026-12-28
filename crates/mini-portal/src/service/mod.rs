//! Business logic. Every function takes a [`Tx`] and the calling user; HTTP handlers and the demo
//! seed both go through here, so seed data follows the same rules as API calls.

pub mod access;
pub mod access_reviews;
pub mod admin;
pub mod announcements;
pub mod app_use;
pub mod blocked_escalation;
pub mod bots;
pub mod builder_starters;
pub mod check_digests;
pub mod boundary_release;
pub mod collab;
pub mod decisions;
pub mod document_review;
pub mod deliverable;
pub mod evidence_grant;
pub mod external_review;
pub mod gateway;
pub mod handoffs;
#[cfg(feature = "agent-progress-checkpoints")]
pub mod agent_progress;
pub mod gateway_log;
pub mod joint_run;
pub mod message_questions;
pub mod message_search;
pub mod message_changes;
pub mod message_later;
pub mod message_marks;
pub mod message_pins;
pub mod message_polls;
pub mod message_saved;
pub mod thanks;
pub mod messages;
pub mod network;
pub mod idp;
pub mod oidc;
pub mod orgs;
pub mod app_keeping;
pub mod app_sharing;
pub mod packages;
pub mod people;
pub mod policy_preview;
pub mod project_access;
pub mod portfolio;
pub mod project_management;
pub mod project_transfer;
pub mod project_search;
pub mod projects;
pub mod kits;
pub mod knowledge;
pub mod knowledge_read;
pub mod release_decision;
pub mod rollouts;
pub mod restore_proof;
pub mod time_away;
pub mod skills;
pub mod snapshots;
pub mod playbooks;
pub mod review_coverage;
pub mod research_packets;
pub mod webhook_inbox;
pub mod webhooks;
pub mod agent_services;
pub mod shared_action_fixture;
pub mod work_orders;
pub mod p107_fixture_dispatch;
pub mod workspace_access;
pub mod profiles;
pub mod project_access_request;
pub mod project_shares;
pub mod vibe;

pub use crate::crypto::hmac_sha256;

use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use base64::Engine;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub(crate) fn double_option<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::deserialize(d)?))
}

pub fn http_url(raw: &str, what: &str) -> MiniResult<String> {
    let v = raw.trim();
    let valid = v.split_once("://").is_some_and(|(scheme, rest)| {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
        (scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
            && !authority.is_empty()
            && !authority.starts_with(':')
            && !authority.contains('@')
            && !rest.chars().any(char::is_control)
            && !rest.chars().any(char::is_whitespace)
    });
    if !valid {
        return Err(MiniError::invalid(format!("{what} must be a valid http or https URL.")));
    }
    Ok(v.to_owned())
}

pub const TOKEN_TTL_MS: i64 = 30 * 24 * 3600 * 1000;
/// Default sliding expiry refresh interval per token (5 minutes on a 30-day TTL).
/// Override with `MINI_PORTAL_TOKEN_TOUCH_SECS` (clamped 10..=86400).
pub const TOKEN_TOUCH_MS: i64 = 300 * 1000;

/// Effective sliding expiry refresh interval (ms), read once from `MINI_PORTAL_TOKEN_TOUCH_SECS`.
pub fn token_touch_ms() -> i64 {
    static MS: std::sync::OnceLock<i64> = std::sync::OnceLock::new();
    *MS.get_or_init(|| {
        std::env::var("MINI_PORTAL_TOKEN_TOUCH_SECS")
            .ok()
            .and_then(|s| s.trim().parse::<i64>().ok())
            .map(|secs| secs.clamp(10, 86_400) * 1000)
            .unwrap_or(TOKEN_TOUCH_MS)
    })
}

/// The authenticated caller of a request.
#[derive(Debug, Clone)]
pub struct Caller {
    pub user: User,
    pub token_id: String,
    pub device_id: Option<String>,
    /// Status of the device the token is bound to (`None` for plain session tokens).
    pub device_status: Option<DeviceStatus>,
}

impl Caller {
    /// The token is bound to a device an administrator has not approved yet.
    pub fn device_pending(&self) -> bool {
        self.device_status == Some(DeviceStatus::Pending)
    }

    /// `403 forbidden` with `detail.code = "device_pending"`: what a pending device gets from every
    /// endpoint except the ones that let it show "waiting for approval".
    pub fn pending_error(&self) -> MiniError {
        MiniError::forbidden("This device is waiting for approval by an administrator of your organisation.")
            .with_detail(json!({"code": "device_pending", "reason": "device_pending", "deviceId": self.device_id}))
    }
}

// ---------------------------------------------------------------- helpers

pub fn random_token() -> String {
    let mut b = [0u8; 32];
    rand::Rng::fill(&mut rand::rng(), &mut b);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

pub fn hash_token(raw: &str) -> String {
    hex::encode(Sha256::digest(raw.as_bytes()))
}

pub fn audit(
    tx: &mut Tx<'_>,
    org_id: Option<&str>,
    actor: Option<&User>,
    action: &str,
    target_kind: &str,
    target_id: &str,
    detail: Value,
) -> MiniResult<()> {
    tx.insert_audit(&AuditRow {
        id: new_id("aud"),
        org_id: org_id.map(String::from),
        actor_user_id: actor.map(|u| u.id.clone()),
        actor_kind: if actor.is_some() {
            "user".into()
        } else {
            "system".into()
        },
        action: action.into(),
        target_kind: target_kind.into(),
        target_id: target_id.into(),
        detail,
        at: now_ms(),
    })
}

pub fn normalize_email(email: &str) -> MiniResult<String> {
    let e = email.trim().to_ascii_lowercase();
    let ok = e.len() <= 254
        && e.split_once('@')
            .map(|(l, d)| !l.is_empty() && d.contains('.') && !d.starts_with('.'))
            .unwrap_or(false)
        && !e.contains(char::is_whitespace)
        && e.matches('@').count() == 1;
    if ok {
        Ok(e)
    } else {
        Err(MiniError::invalid("Enter a valid email address."))
    }
}

pub fn clean_name(name: &str, what: &str) -> MiniResult<String> {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > 120 || n.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid(format!(
            "{what} must be 1–120 characters."
        )));
    }
    Ok(n.to_string())
}

pub fn slugify(name: &str) -> String {
    let mut s = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            s.push(c);
        } else if !s.ends_with('-') && !s.is_empty() {
            s.push('-');
        }
    }
    let s = s.trim_end_matches('-').chars().take(48).collect::<String>();
    let s = s.trim_end_matches('-').to_string();
    if s.is_empty() {
        "x".into()
    } else {
        s
    }
}

pub fn check_slug(slug: &str) -> MiniResult<String> {
    let ok = !slug.is_empty()
        && slug.len() <= 48
        && slug
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !slug.starts_with('-')
        && !slug.ends_with('-');
    if ok {
        Ok(slug.to_string())
    } else {
        Err(MiniError::invalid(
            "Slug must be 1–48 characters: a–z, 0–9 and '-'.",
        ))
    }
}

pub fn conflict(msg: impl Into<String>) -> MiniError {
    MiniError::new(ErrorCode::Conflict, msg)
}

/// A change to somebody's access that names the role it was made from (`from`, null for nobody) is refused when that is not their role
/// any more: a teammate changed it in the meantime, and the list the change was made on is old.
pub fn still_their_role(from: Option<Option<&str>>, now: Option<&str>) -> MiniResult<()> {
    if from.is_none_or(|was| was == now) {
        return Ok(());
    }
    Err(conflict("Someone else changed their access in the meantime.").with_detail(json!({"code": "access_changed", "role": now})))
}

/// One field of a settings form: its key, what the form asks for (`None` when it leaves the field alone), and what it is now.
pub type FormField<'a> = (&'a str, Option<Value>, Value);

/// A settings form sends `base`: the values it showed for the fields it changes. A field that has something else in it by now, and not what
/// the form asks for, is refused with what it has (`detail.current`; every such field in `detail.conflicts`), so a teammate's change is never
/// lost unseen. A field that `base` does not name is not checked, and without `base` nothing is: older windows do not send it.
pub fn still_as_shown<'a>(base: Option<&Value>, what: &str, fields: impl IntoIterator<Item = FormField<'a>>) -> MiniResult<()> {
    let Some(base) = base.and_then(Value::as_object) else { return Ok(()) };
    let mut first: Option<(String, Value)> = None;
    let mut all = serde_json::Map::new();
    for (key, wanted, current) in fields {
        let (Some(wanted), Some(shown)) = (wanted, base.get(key)) else { continue };
        if same_value(shown, &current) || same_value(&wanted, &current) {
            continue;
        }
        first.get_or_insert_with(|| (key.to_string(), current.clone()));
        all.insert(key.to_string(), current);
    }
    let Some((field, current)) = first else { return Ok(()) };
    Err(conflict(format!("A teammate changed {what} while you had it open, so nothing was saved. Look at the latest before you save again."))
        .with_detail(json!({"reason": "field_conflict", "field": field, "current": current, "conflicts": all})))
}

/// A longer text that two people changed in different lines keeps both changes, as a task's notes do: `wanted` becomes both, and nothing is
/// left to check. Otherwise what [`still_as_shown`] is to judge.
pub fn merge_text(base: Option<&Value>, key: &str, wanted: &mut Option<String>, current: &str) -> Option<Value> {
    let mine = json!(wanted.as_ref()?.trim());
    let shown = base.and_then(|b| b[key].as_str()).filter(|shown| *shown != current);
    if let Some(Value::String(both)) = shown.and_then(|shown| collab::merge_value(&json!(shown), &mine, &json!(current))) {
        *wanted = Some(both);
        return None;
    }
    Some(mine)
}

/// The same for settings that are saved whole: the writer names the time of the version it changed (0 when there was none).
pub fn still_that_version(seen: i64, now: Option<i64>, what: &str, field: &str, current: impl FnOnce() -> Value) -> MiniResult<()> {
    if seen == now.unwrap_or(0) {
        return Ok(());
    }
    Err(conflict(format!("A teammate changed {what} while you had it open, so nothing was saved. Look at the latest before you save again."))
        .with_detail(json!({"reason": "field_conflict", "field": field, "current": current()})))
}

/// Equal as a window sees them: `1` and `1.0` are one number, a text box has its own line ends, and an empty text is the same as none.
fn same_value(a: &Value, b: &Value) -> bool {
    let empty = |v: &Value| v.is_null() || v.as_str() == Some("");
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x == y || x.as_f64() == y.as_f64(),
        (Value::String(x), Value::String(y)) => x == y || x.replace("\r\n", "\n") == y.replace("\r\n", "\n"),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(x, y)| same_value(x, y)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same_value(v, w))),
        _ => a == b || (empty(a) && empty(b)),
    }
}

/// Org by id or slug.
pub fn find_org(tx: &mut Tx<'_>, key: &str) -> MiniResult<Org> {
    if let Some(o) = tx.org_by_id(key)? {
        return Ok(o);
    }
    tx.org_by_slug(key)?
        .ok_or_else(|| MiniError::not_found("Organisation not found."))
}

pub fn find_user(tx: &mut Tx<'_>, id: &str) -> MiniResult<User> {
    tx.user_by_id(id)?
        .ok_or_else(|| MiniError::not_found("User not found."))
}

pub fn user_brief(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(id)? {
        Some(u) => json!({"id": u.id, "name": u.name, "email": u.email}),
        None => json!({"id": id, "name": "Unknown", "email": null}),
    })
}

// ---------------------------------------------------------------- auth

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceIn {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub os: String,
    #[serde(default)]
    pub mini_version: String,
}

/// Creates a user. The first user of a portal becomes the operator. When `closed` is set (no
/// self-serve), registration needs a valid invite for that email (or must be the first user).
pub fn register(
    tx: &mut Tx<'_>,
    email: &str,
    name: &str,
    password_hash: &str,
    invite_token: Option<&str>,
    closed: bool,
) -> MiniResult<(User, String, Option<Value>)> {
    register_with_setup(
        tx,
        email,
        name,
        password_hash,
        invite_token,
        closed,
        SetupGate::Trusted,
    )
}

/// How the operator account of a new portal is authorised.
#[derive(Clone, Copy)]
pub enum SetupGate<'a> {
    /// In-process callers that already hold the data directory (the demo seed).
    Trusted,
    /// The HTTP path: the first account needs the one-time setup code.
    Code(Option<&'a str>),
}

/// The account details a registration is made from.
#[derive(Clone, Copy)]
pub struct Signup<'a> {
    pub email: &'a str,
    pub name: &'a str,
    pub password_hash: &'a str,
    pub invite_token: Option<&'a str>,
}

/// [`register`], with the operator bootstrap check. The setup code is checked and used up in the same
/// transaction that creates the operator, so two requests cannot both win.
pub fn register_with_setup(
    tx: &mut Tx<'_>,
    email: &str,
    name: &str,
    password_hash: &str,
    invite_token: Option<&str>,
    closed: bool,
    gate: SetupGate<'_>,
) -> MiniResult<(User, String, Option<Value>)> {
    let (user, token, accepted, _) = register_with_setup_and_device(
        tx,
        &Signup { email, name, password_hash, invite_token },
        closed,
        gate,
        None,
    )?;
    Ok((user, token, accepted))
}

/// For a new Mini device, establish organisation membership before applying the device policy.
pub fn register_with_setup_and_device(
    tx: &mut Tx<'_>,
    signup: &Signup<'_>,
    closed: bool,
    gate: SetupGate<'_>,
    device: Option<DeviceIn>,
) -> MiniResult<(User, String, Option<Value>, Option<Device>)> {
    let Signup { email, name, password_hash, invite_token } = *signup;
    let email = normalize_email(email)?;
    let name = clean_name(name, "Name")?;
    if tx.user_by_email(&email)?.is_some() {
        return Err(conflict(
            "An account with this email already exists. Sign in instead.",
        ));
    }
    let first = tx.user_count()? == 0;
    if first {
        if let SetupGate::Code(given) = gate {
            crate::setup_code::consume(tx, given)?;
        }
    }
    if let Some(t) = invite_token {
        let inv = tx
            .invite_by_token_hash(&hash_token(t))?
            .ok_or_else(|| MiniError::not_found("This invite link is not valid."))?;
        if inv.state(now_ms()) != "pending" {
            return Err(orgs::unusable_invite(inv.state(now_ms())));
        }
        if inv.email != email {
            return Err(MiniError::forbidden(
                "This invite was sent to a different email address.",
            ));
        }
    } else if closed && !first {
        return Err(MiniError::forbidden(
            "Registration on this portal needs an invite.",
        ));
    }
    let user = User {
        id: new_id("usr"),
        email,
        name,
        is_operator: first,
        created_at: now_ms(),
    };
    tx.insert_user(&user, password_hash)?;
    audit(
        tx,
        None,
        Some(&user),
        "auth.register",
        "user",
        &user.id,
        json!({"operator": first}),
    )?;
    let accepted = match invite_token {
        Some(t) => Some(orgs::accept_invite(tx, &user, t)?),
        None => None,
    };
    access::auto_join(tx, &user)?;
    let (token, device) = create_session(tx, &user, device)?;
    Ok((user, token, accepted, device))
}

/// Issues a token; registers (or refreshes) a device when `device` is given.
pub fn create_session(
    tx: &mut Tx<'_>,
    user: &User,
    device: Option<DeviceIn>,
) -> MiniResult<(String, Option<Device>)> {
    let now = now_ms();
    let device = match device {
        None => None,
        Some(d) => Some(register_device(tx, user, d, now)?),
    };
    let raw = random_token();
    let row = TokenRow {
        id: new_id("tok"),
        user_id: user.id.clone(),
        device_id: device.as_ref().map(|d| d.id.clone()),
        kind: if device.is_some() {
            TokenKind::Device
        } else {
            TokenKind::Session
        },
        created_at: now,
        expires_at: now + TOKEN_TTL_MS,
        last_used_at: now,
    };
    tx.insert_token(&row, &hash_token(&raw))?;
    Ok((raw, device))
}

/// `devices.approval` of a published devices policy: `auto` (approved at once), `if_compliant` (approved when this
/// Mini is at least `minVersion`, otherwise an admin decides) or `manual` (an admin approves every new device).
/// A policy stored before the form existed has only the boolean `requireApproval`; it still means `manual` (true) or
/// `auto` (false). A policy that says nothing approves, like every key an org has not published. `approval` wins
/// when both are present: the form writes it, and the boolean is a leftover (migration 6 removes it).
pub fn device_needs_approval(policy: &Value, mini_version: &str) -> bool {
    let mode = match policy.get("approval").and_then(Value::as_str) {
        Some(m @ ("auto" | "if_compliant" | "manual")) => m,
        _ => match policy.get("requireApproval").and_then(Value::as_bool) {
            Some(true) => "manual",
            _ => "auto",
        },
    };
    match mode {
        "manual" => true,
        "if_compliant" => {
            let min = policy
                .get("minVersion")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|v| !v.is_empty());
            match min {
                // A device that does not say which Mini it runs cannot show it is compliant.
                Some(min) => {
                    !matches!((parse_version(mini_version), parse_version(min)), (Some(have), Some(min)) if have >= min)
                        && parse_version(min).is_some()
                }
                None => false,
            }
        }
        _ => false,
    }
}

fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches('v').split(['-', '+']).next()?;
    let mut it = core.split('.');
    let a = it.next()?.parse().ok()?;
    let b = it.next().unwrap_or("0").parse().ok()?;
    let c = it.next().unwrap_or("0").parse().ok()?;
    Some((a, b, c))
}

fn register_device(tx: &mut Tx<'_>, user: &User, d: DeviceIn, now: i64) -> MiniResult<Device> {
    let trim = |s: &str, n: usize, dflt: &str| {
        let t: String = s
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(n)
            .collect();
        if t.is_empty() {
            dflt.to_string()
        } else {
            t
        }
    };
    let name = trim(&d.name, 80, "Unnamed device");
    let os = trim(&d.os, 40, "unknown");
    let ver = trim(&d.mini_version, 40, "unknown");
    if let Some(id) = &d.id {
        if let Some(mut existing) = tx.device_by_id(id)? {
            if existing.user_id != user.id {
                return Err(MiniError::forbidden(
                    "This device belongs to another account.",
                ));
            }
            if existing.status == DeviceStatus::Revoked {
                return Err(MiniError::forbidden(
                    "This device was revoked by an administrator.",
                ));
            }
            existing.name = name;
            existing.os = os;
            existing.mini_version = ver;
            existing.last_seen_at = now;
            tx.update_device(&existing)?;
            return Ok(existing);
        }
    }
    // the orgs whose device policy holds this device back until an admin approves it
    let approving_orgs: Vec<String> = tx
        .orgs_for_user(&user.id)?
        .into_iter()
        .filter(|(o, m)| {
            m.status == MemberStatus::Active
                && tx
                    .policy_published(&o.id, PolicyArea::Devices)
                    .ok()
                    .flatten()
                    .is_some_and(|p| device_needs_approval(&p.json, &ver))
        })
        .map(|(o, _)| o.id)
        .collect();
    let needs_approval = !approving_orgs.is_empty();
    let dev = Device {
        id: new_id("dev"),
        user_id: user.id.clone(),
        name,
        os,
        mini_version: ver,
        status: if needs_approval {
            DeviceStatus::Pending
        } else {
            DeviceStatus::Approved
        },
        created_at: now,
        last_seen_at: now,
    };
    tx.insert_device(&dev)?;
    audit(
        tx,
        None,
        Some(user),
        "device.register",
        "device",
        &dev.id,
        json!({"name": dev.name, "os": dev.os, "status": dev.status, "orgIds": approving_orgs}),
    )?;
    Ok(dev)
}

/// Looks up a bearer token. Returns the caller and whether its sliding expiry should be refreshed.
pub fn authenticate(tx: &mut Tx<'_>, raw: &str) -> MiniResult<(Caller, bool)> {
    let (caller, stale, _) = authenticate_with_expiry(tx, raw)?;
    Ok((caller, stale))
}

/// Like [`authenticate`], also returning the token's `expires_at` timestamp (unix ms).
pub(crate) fn authenticate_with_expiry(tx: &mut Tx<'_>, raw: &str) -> MiniResult<(Caller, bool, i64)> {
    let unauth = || {
        MiniError::new(
            ErrorCode::Unauthenticated,
            "Sign in again: your session is missing or expired.",
        )
    };
    if raw.is_empty() || raw.len() > 200 {
        return Err(unauth());
    }
    let (caller, stale, expires_at, _) = authenticate_hash(tx, &hash_token(raw))?;
    Ok((caller, stale, expires_at))
}

/// Authenticate by pre-hashed SHA-256 hex token digest, returning `(caller, stale, expires_at, last_used_at)`.
pub(crate) fn authenticate_hash(
    tx: &mut Tx<'_>,
    token_hash: &str,
) -> MiniResult<(Caller, bool, i64, i64)> {
    let unauth = || {
        MiniError::new(
            ErrorCode::Unauthenticated,
            "Sign in again: your session is missing or expired.",
        )
    };
    let t = tx.token_by_hash(token_hash)?.ok_or_else(unauth)?;
    let now = now_ms();
    if t.expires_at <= now {
        return Err(unauth());
    }
    let user = tx.user_by_id(&t.user_id)?.ok_or_else(unauth)?;
    // A token bound to a device is only as good as the device: revoked → dead (401), pending →
    // limited (see `Caller::device_pending`), approved → normal.
    let device_status = match &t.device_id {
        None => None,
        Some(id) => match tx.device_by_id(id)? {
            Some(d) if d.status != DeviceStatus::Revoked => Some(d.status),
            _ => return Err(unauth()),
        },
    };
    let stale = now - t.last_used_at > token_touch_ms();
    Ok((
        Caller {
            user,
            token_id: t.id,
            device_id: t.device_id,
            device_status,
        },
        stale,
        t.expires_at,
        t.last_used_at,
    ))
}

pub fn touch(tx: &mut Tx<'_>, caller: &Caller) -> MiniResult<()> {
    let now = now_ms();
    tx.touch_token(&caller.token_id, now, now + TOKEN_TTL_MS)?;
    if let Some(d) = &caller.device_id {
        tx.touch_device(d, now)?;
    }
    Ok(())
}

pub fn logout(tx: &mut Tx<'_>, caller: &Caller) -> MiniResult<Value> {
    tx.delete_token(&caller.token_id)?;
    audit(
        tx,
        None,
        Some(&caller.user),
        "auth.logout",
        "token",
        &caller.token_id,
        json!({}),
    )?;
    Ok(json!({"ok": true}))
}

/// Sets a new password for the signed-in user (the caller already proved the current one) and signs
/// out every other session; the caller's own token stays valid.
pub fn change_password(tx: &mut Tx<'_>, caller: &Caller, password_hash: &str) -> MiniResult<Value> {
    tx.set_password_hash(&caller.user.id, password_hash)?;
    let revoked = tx.delete_user_tokens_except(&caller.user.id, &caller.token_id)?;
    audit(
        tx,
        None,
        Some(&caller.user),
        "auth.password_changed",
        "user",
        &caller.user.id,
        json!({"otherSessionsRevoked": revoked}),
    )?;
    Ok(json!({"ok": true, "otherSessionsRevoked": revoked}))
}

/// `GET /me`: the user plus their orgs → workspaces → projects they can see.
pub fn me(tx: &mut Tx<'_>, user: &User) -> MiniResult<Value> {
    let mut ws_roles = std::collections::HashMap::new();
    let mut proj_roles = std::collections::HashMap::new();
    for (scope, scope_id, role) in tx.scope_roles_for_user(&user.id)? {
        match scope {
            MemberScope::Workspace => {
                ws_roles.insert(scope_id, role);
            }
            MemberScope::Project => {
                proj_roles.insert(scope_id, role);
            }
        }
    }
    let shared_in = tx.projects_shared_in(&user.id)?;
    let mut orgs = Vec::new();
    for (org, m) in tx.orgs_for_user(&user.id)? {
        if m.status != MemberStatus::Active {
            continue;
        }
        let mut shared_with: std::collections::HashMap<String, Vec<String>> = Default::default();
        for s in tx.project_shares_active_in_org(&org.id)? {
            if let Some(w) = s.workspace_id.as_deref().map(|w| tx.workspace_by_id(w)).transpose()?.flatten() {
                shared_with.entry(s.project_id).or_default().push(w.name);
            }
        }
        let org_admin = user.is_operator || m.role.is_admin();
        let opens_ws = |id: &str| org_admin || ws_roles.get(id).is_some_and(|r| WsRole::parse(r).is_ok());
        let mut wss = Vec::new();
        for ws in tx.workspaces_for_org(&org.id)? {
            let ws_role = ws_roles.get(&ws.id).cloned();
            if !opens_ws(&ws.id) {
                continue;
            }
            let mut projects = Vec::new();
            for p in tx.projects_for_workspace(&ws.id)? {
                let role = proj_roles.get(&p.id).cloned();
                let mut v = json!({"id": p.id, "slug": p.slug, "name": p.name, "role": role});
                if let Some(with) = shared_with.get(&p.id) {
                    v["sharedWith"] = json!(with);
                }
                projects.push(v);
            }
            // Another workspace's project this one takes part in, for the people it chose. Whoever opens the owning
            // workspace too finds it there instead, so a project is never in the tree twice.
            for s in shared_in.iter().filter(|s| s.workspace_id == ws.id && !opens_ws(&s.owner_workspace_id)) {
                let Some(p) = tx.project_by_id(&s.project_id)? else { continue };
                let role = proj_roles.get(&p.id).cloned();
                projects.push(json!({"id": p.id, "slug": p.slug, "name": p.name, "role": role, "sharedFrom": s.owner_workspace_name}));
            }
            wss.push(json!({"id": ws.id, "slug": ws.slug, "name": ws.name, "role": ws_role, "projects": projects}));
        }
        orgs.push(json!({
            "id": org.id, "slug": org.slug, "name": org.name, "color": org.color, "logoSvg": org.logo_svg,
            "role": m.role, "status": m.status, "workspaces": wss,
        }));
    }
    Ok(json!({"user": user, "orgs": orgs, "researchPacketRevisions": true, "researchPacketClosure": 1, "researchPacketPrepareReceipt": 1, "projectAnswerSharing": 1, "projectShares": 1, "workshopPublication": 1, "workshopPublicationReceipt": 1, "rolloutPortalChecks": 2}))
}

pub fn my_devices(tx: &mut Tx<'_>, user: &User) -> MiniResult<Value> {
    Ok(json!({"devices": tx.devices_for_user(&user.id)?}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_and_emails() {
        assert_eq!(slugify("Mini 1.4"), "mini-1-4");
        assert_eq!(slugify("  Acme, Inc. "), "acme-inc");
        assert_eq!(slugify("!!!"), "x");
        assert!(check_slug("mini-1-4").is_ok());
        assert!(check_slug("Bad Slug").is_err());
        assert_eq!(
            normalize_email(" Priya@Acme.Test ").unwrap(),
            "priya@acme.test"
        );
        assert!(normalize_email("nope").is_err());
        assert!(normalize_email("a@b@c.d").is_err());
        assert_eq!(random_token().len(), 43);
        assert_ne!(random_token(), random_token());
    }

    #[test]
    fn device_approval_modes() {
        let p = |v: Value| device_needs_approval(&v, "1.2.0");
        assert!(
            !p(json!({})),
            "an org that publishes nothing about it approves"
        );
        assert!(!p(json!({"approval": "auto"})));
        assert!(p(json!({"approval": "manual"})));
        // the older boolean still works, and the form's choice wins when both are there
        assert!(p(json!({"requireApproval": true})));
        assert!(!p(json!({"requireApproval": false})));
        assert!(!p(json!({"requireApproval": true, "approval": "auto"})));
        assert!(p(json!({"requireApproval": false, "approval": "manual"})));
        // "if compliant": at least the minimum Mini version, else an admin decides
        assert!(
            !p(json!({"approval": "if_compliant"})),
            "no minimum, nothing to fail"
        );
        assert!(!p(
            json!({"approval": "if_compliant", "minVersion": "1.2.0"})
        ));
        assert!(!p(
            json!({"approval": "if_compliant", "minVersion": "1.1.9"})
        ));
        assert!(
            p(json!({"approval": "if_compliant", "minVersion": "1.10.0"})),
            "versions compare as numbers"
        );
        assert!(device_needs_approval(
            &json!({"approval": "if_compliant", "minVersion": "1.0.0"}),
            "unknown"
        ));
        assert!(
            !p(json!({"approval": "if_compliant", "minVersion": "oops"})),
            "a broken minimum never locks anyone out"
        );
        assert!(
            !p(json!({"approval": "maybe"})),
            "an unknown mode is ignored"
        );
    }
}
