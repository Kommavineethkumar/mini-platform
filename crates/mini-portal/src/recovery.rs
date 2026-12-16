//! Server-console-issued local-password recovery. Identity verification is an operator procedure,
//! not an assertion that the server can independently verify a person.
use crate::{service, setup_code, store::Tx};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::json;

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

/// Atomic under the store's write transaction: code consumption, password change, session revocation and audit.
pub fn redeem(tx: &mut dyn Tx, email: &str, code: &str, password_hash: &str) -> MiniResult<()> {
    if code.len() > 128 { return Err(invalid()); }
    validate(tx, email, code)?;
    let (user, _) = tx.user_by_email(email)?.ok_or_else(invalid)?;
    tx.set_password_hash(&user.id, password_hash)?;
    tx.delete_user_tokens(&user.id)?;
    tx.recovery_delete(&user.id)?;
    service::audit(tx, None, None, "auth.recovery_completed", "user", &user.id, json!({"sessionsRevoked": true}))?;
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

/// Signs out every session of the caller except the one asking. Returns how many went.
pub fn revoke_other_sessions(tx: &mut dyn Tx, caller: &service::Caller) -> MiniResult<u64> {
    let revoked = tx.delete_user_tokens_except(&caller.user.id, &caller.token_id)?;
    service::audit(tx, None, Some(&caller.user), "auth.sessions_revoked", "user", &caller.user.id, json!({"sessionsRevoked": revoked}))?;
    Ok(revoked)
}
