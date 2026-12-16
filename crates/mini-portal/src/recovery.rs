//! Server-console-issued local-password recovery. Identity verification is an operator procedure,
//! not an assertion that the server can independently verify a person.
use crate::{service, setup_code, store::Tx, two_step};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};

const TTL_MS: i64 = 15 * 60 * 1000;
pub(crate) fn invalid() -> MiniError {
    MiniError::new(ErrorCode::Unauthenticated, "The recovery code is invalid or expired.")
}

/// Must only be invoked by a trusted local server operator after independent identity verification.
pub fn issue(tx: &mut dyn Tx, email: &str) -> MiniResult<String> {
    let email = service::normalize_email(email)?;
    let (user, hash) = tx.user_by_email(&email)?.ok_or_else(|| MiniError::not_found("No such local-password account."))?;
    if !hash.starts_with("$argon2") { return Err(MiniError::invalid("This account has no local password. Use the identity provider.")); }
    let (code, _) = put_code(tx, &user.id, TTL_MS)?;
    service::audit(tx, None, None, "auth.recovery_issued", "user", &user.id, json!({"channel": "server_console"}))?;
    Ok(code)
}

/// How long an owner-issued code lasts. Longer than the console code because the owner has to
/// hand it to the person by another channel.
pub const OWNER_TTL_MS: i64 = 24 * 60 * 60 * 1000;

/// Store a fresh one-time code for `user_id` (replacing any earlier one) and return it with its expiry.
/// Callers own the authorization check and the audit row.
pub(crate) fn put_code(tx: &mut dyn Tx, user_id: &str, ttl_ms: i64) -> MiniResult<(String, i64)> {
    let code = setup_code::generate();
    let expires_at = now_ms() + ttl_ms;
    tx.recovery_put(user_id, &setup_code::hash_code(&code), expires_at)?;
    Ok((code, expires_at))
}

/// Atomic under the store's write transaction: code consumption, password change, two-step sign-in off, session
/// revocation and audit. Two-step sign-in goes off because this is the way back for someone who lost their
/// authenticator and their recovery codes: after it, the new password alone signs in. This holds for every code,
/// from the server console or from an org owner.
pub fn redeem(tx: &mut dyn Tx, email: &str, code: &str, password_hash: &str) -> MiniResult<()> {
    if code.len() > 128 { return Err(invalid()); }
    validate(tx, email, code)?;
    let (user, _) = tx.user_by_email(email)?.ok_or_else(invalid)?;
    tx.set_password_hash(&user.id, password_hash)?;
    tx.delete_user_tokens(&user.id)?;
    tx.recovery_delete(&user.id)?;
    let two_step_off = two_step::clear_for_reset(tx, &user.id)?;
    service::audit(tx, None, None, "auth.recovery_completed", "user", &user.id, json!({"sessionsRevoked": true, "twoStepTurnedOff": two_step_off}))?;
    Ok(())
}

/// Cheap preflight; redemption calls this again inside the same write transaction as consumption.
pub(crate) fn validate(tx: &mut dyn Tx, email: &str, code: &str) -> MiniResult<()> {
    let (user, old_hash) = tx.user_by_email(email)?.ok_or_else(invalid)?;
    if !old_hash.starts_with("$argon2") { return Err(invalid()); }
    let (hash, expiry) = tx.recovery_get(&user.id)?.ok_or_else(invalid)?;
    if expiry <= now_ms() || !setup_code::ct_eq(hash.as_bytes(), setup_code::hash_code(code).as_bytes()) { return Err(invalid()); }
    Ok(())
}

/// `POST /me/devices/{id}/revoke`: a person signs one of their own devices out. The device is marked revoked, as when
/// an admin does it, so its sessions end at once and it has to sign in again as a new device. The device asking is
/// refused: that is what signing out is for. Someone else's device is `404`, the same as one that does not exist.
pub fn revoke_own_device(tx: &mut dyn Tx, caller: &service::Caller, device_id: &str) -> MiniResult<Value> {
    let mut device = tx.device_by_id(device_id)?.filter(|d| d.user_id == caller.user.id)
        .ok_or_else(|| MiniError::not_found("Device not found."))?;
    if caller.device_id.as_deref() == Some(device.id.as_str()) {
        return Err(MiniError::invalid("This is the device you are using. Sign out of this account here instead.")
            .with_detail(json!({"code": "current_device"})));
    }
    device.status = crate::model::DeviceStatus::Revoked;
    tx.update_device(&device)?;
    let revoked = tx.delete_device_tokens(&device.id)?;
    service::audit(tx, None, Some(&caller.user), "device.revoke", "device", &device.id,
        json!({"userId": device.user_id, "tokensRevoked": revoked, "by": "self"}))?;
    Ok(json!({"ok": true, "device": device, "sessionsRevoked": revoked}))
}

/// Signs out every session of the caller except the one asking. Returns how many went.
pub fn revoke_other_sessions(tx: &mut dyn Tx, caller: &service::Caller) -> MiniResult<u64> {
    let revoked = tx.delete_user_tokens_except(&caller.user.id, &caller.token_id)?;
    service::audit(tx, None, Some(&caller.user), "auth.sessions_revoked", "user", &caller.user.id, json!({"sessionsRevoked": revoked}))?;
    Ok(revoked)
}
