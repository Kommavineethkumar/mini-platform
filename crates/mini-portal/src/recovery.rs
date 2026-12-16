//! Server-console-issued local-password recovery. Identity verification is an operator procedure,
//! not an assertion that the server can independently verify a person.
use crate::model::{MemberStatus, OrgRole, User};
use crate::perm::{self, Perm, Target};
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
    let code = setup_code::generate();
    tx.recovery_put(&user.id, &setup_code::hash_code(&code), now_ms() + TTL_MS)?;
    service::audit(tx, None, None, "auth.recovery_issued", "user", &user.id, json!({"channel": "server_console"}))?;
    Ok(code)
}

/// `POST /orgs/{org}/members/{user}/reset-code`: an org admin issues the same one-time code for a member of their own
/// org. The admin verifies who is asking, as the operator does at the console; the portal cannot. The code sets a new
/// password (`redeem`), so no password is ever shown to anyone. Until the member uses it, nothing about their account
/// changes: the password they have, their sessions and their two-step sign-in all keep working.
///
/// Refused for: someone who is not a current member of this org (`404`, the same as an unknown person), the admin
/// themself, the portal's operator, an owner unless an owner asks, and, unless the portal's operator asks, anyone who
/// also belongs to another org, because the code opens the whole account and that org did not agree to it.
pub fn issue_for_member(tx: &mut dyn Tx, admin: &User, org_key: &str, member_id: &str) -> MiniResult<Value> {
    let org = match tx.org_by_id(org_key)? {
        Some(o) => o,
        None => tx.org_by_slug(org_key)?.ok_or_else(|| MiniError::not_found("Organization not found."))?,
    };
    perm::require(tx, admin, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let no_member = || MiniError::not_found("Member not found.");
    let member = tx.org_member(&org.id, member_id)?.filter(|m| m.status == MemberStatus::Active).ok_or_else(no_member)?;
    let user = tx.user_by_id(member_id)?.ok_or_else(no_member)?;
    let refuse = |code: &str, message: &str| MiniError::forbidden(message).with_detail(json!({"code": code}));
    if user.id == admin.id {
        return Err(MiniError::invalid("Change your own password in Settings, under Accounts.").with_detail(json!({"code": "own_account"})));
    }
    if user.is_operator {
        return Err(refuse("operator_account", "The portal's operator resets their sign-in at the server console."));
    }
    if member.role == OrgRole::Owner && !admin.is_operator
        && !tx.org_member(&org.id, &admin.id)?.is_some_and(|m| m.status == MemberStatus::Active && m.role == OrgRole::Owner)
    {
        return Err(refuse("owner_account", "Only an owner can reset an owner's sign-in."));
    }
    if !admin.is_operator
        && tx.orgs_for_user(&user.id)?.iter().any(|(o, m)| o.id != org.id && m.status != MemberStatus::Removed)
    {
        return Err(refuse("other_org_member", "This person also belongs to another organization. Ask the portal's operator to reset their sign-in."));
    }
    let Some((_, hash)) = tx.user_by_email(&user.email)? else { return Err(no_member()) };
    if !hash.starts_with("$argon2") {
        return Err(MiniError::invalid("This account has no local password. It signs in with your identity provider.")
            .with_detail(json!({"code": "no_local_password"})));
    }
    let code = setup_code::generate();
    let expires_at = now_ms() + TTL_MS;
    tx.recovery_put(&user.id, &setup_code::hash_code(&code), expires_at)?;
    service::audit(tx, Some(&org.id), Some(admin), "auth.recovery_issued", "user", &user.id, json!({"channel": "org_admin"}))?;
    Ok(json!({"code": code, "expiresAt": expires_at, "email": user.email, "twoStepOn": two_step::is_on(tx, &user.id)?}))
}

/// Atomic under the store's write transaction: code consumption, password change, two-step sign-in off, session
/// revocation and audit. Two-step sign-in goes off because this is the way back for someone who lost their
/// authenticator and their recovery codes: after it, the new password alone signs in.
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

/// What a signed-in person gets when the password they typed as their current one is not it. `403`, not `401`: their
/// session is good, and a client must not take this for "signed out".
pub(crate) fn wrong_current() -> MiniError {
    MiniError::forbidden("The current password is not right.").with_detail(json!({"code": "wrong_password", "field": "currentPassword"}))
}

/// A signed-in person replaces their own password. `verified_hash` is the stored hash their current password was
/// checked against; if it is no longer the stored one, the password changed meanwhile and this change is refused.
/// Atomic under the store's write transaction: the new hash, the other sessions' revocation and the audit row.
/// Returns how many other sessions were signed out. The caller's own session is kept.
pub fn change(tx: &mut dyn Tx, caller: &service::Caller, verified_hash: &str, password_hash: &str) -> MiniResult<u64> {
    let stored = tx.user_by_email(&caller.user.email)?;
    if !stored.as_ref().is_some_and(|(u, h)| u.id == caller.user.id && h == verified_hash) {
        return Err(wrong_current());
    }
    tx.set_password_hash(&caller.user.id, password_hash)?;
    let revoked = tx.delete_other_user_tokens(&caller.user.id, &caller.token_id)?;
    service::audit(tx, None, Some(&caller.user), "auth.password_changed", "user", &caller.user.id, json!({"sessionsRevoked": revoked}))?;
    Ok(revoked)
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
    let revoked = tx.delete_other_user_tokens(&caller.user.id, &caller.token_id)?;
    service::audit(tx, None, Some(&caller.user), "auth.sessions_revoked", "user", &caller.user.id, json!({"sessionsRevoked": revoked}))?;
    Ok(revoked)
}
