//! Two-step sign-in with an authenticator app (docs/PORTAL_API.md § Two-step sign-in).
//!
//! The second step is a time-based one-time code (RFC 6238: HMAC-SHA-1, 6 digits, 30 seconds). The rules, each pinned
//! by a test here or in `tests/two_step.rs`:
//!
//! * A code is good for the step the server is in and one step either side (`WINDOW`), so a clock up to 30 seconds
//!   out still signs in.
//! * A step is used once. The account remembers the newest step it accepted and refuses that step and every older
//!   one, so a code read over a shoulder cannot be used again, even inside its window.
//! * The secret is given to the person once, when they set it up, and never again. It is never audited or logged.
//!   It is stored as it is in the portal's database (the server has to compute codes from it), so the database file
//!   needs the same care as before.
//! * Recovery codes are shown once and kept only as SHA-256 hashes. Each works once, in place of a code. A typed
//!   code's hash is compared with each stored hash without stopping at the first difference.
//! * Turning it on signs the account's other sessions out: they were made with the password alone.
//! * No way in is ever left closed: a reset code from the operator or an org admin (`recovery`) sets a new password
//!   and turns two-step sign-in off in the same write.

use crate::service::{self, Caller};
use crate::setup_code;
use crate::store::two_step::TwoStepRow;
use crate::store::Tx;
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};

/// Seconds in one step.
pub const PERIOD: u64 = 30;
/// Digits in a code.
pub const DIGITS: u32 = 6;
/// Steps accepted either side of the server's own.
pub const WINDOW: u64 = 1;
/// Recovery codes made when two-step sign-in is turned on.
pub const RECOVERY_CODES: usize = 10;
const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/// Recovery codes: the setup-code alphabet (no 0/O, 1/I), 16 symbols of 5 bits (80 bits) as `ABCD-EFGH-JKLM-NPQR`.
const RECOVERY_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RECOVERY_LEN: usize = 16;

// ---------------------------------------------------------------- RFC 3174, 2104, 4226, 6238

/// RFC 3174 SHA-1. Used only inside HMAC for authenticator apps, which all speak it.
fn sha1(data: &[u8]) -> [u8; 20] {
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    let mut h = [0x6745_2301u32, 0xefcd_ab89, 0x98ba_dcfe, 0x1032_5476, 0xc3d2_e1f0];
    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 80];
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, word) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5a82_7999),
                20..=39 => (b ^ c ^ d, 0x6ed9_eba1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8f1b_bcdc),
                _ => (b ^ c ^ d, 0xca62_c1d6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*word);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e]) {
            *x = x.wrapping_add(y);
        }
    }
    let mut out = [0u8; 20];
    for (i, x) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&x.to_be_bytes());
    }
    out
}

/// RFC 2104 HMAC over SHA-1.
fn hmac_sha1(key: &[u8], message: &[u8]) -> [u8; 20] {
    const BLOCK: usize = 64;
    let mut k = if key.len() > BLOCK { sha1(key).to_vec() } else { key.to_vec() };
    k.resize(BLOCK, 0);
    let mut inner: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    inner.extend_from_slice(message);
    let mut outer: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    outer.extend_from_slice(&sha1(&inner));
    sha1(&outer)
}

/// RFC 4226 HOTP: the code of `counter` under `key`, as `digits` decimal digits.
fn hotp(key: &[u8], counter: u64, digits: u32) -> String {
    let mac = hmac_sha1(key, &counter.to_be_bytes());
    let at = (mac[19] & 15) as usize;
    let n = u32::from_be_bytes([mac[at], mac[at + 1], mac[at + 2], mac[at + 3]]) & 0x7fff_ffff;
    format!("{:0width$}", n % 10u32.pow(digits), width = digits as usize)
}

fn base32_encode(bytes: &[u8]) -> String {
    let (mut out, mut acc, mut bits) = (String::new(), 0u32, 0u32);
    for b in bytes {
        acc = (acc << 8) | u32::from(*b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(BASE32[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

fn base32_decode(text: &str) -> Option<Vec<u8>> {
    let (mut out, mut acc, mut bits) = (Vec::new(), 0u32, 0u32);
    for c in text.bytes() {
        let v = match c.to_ascii_uppercase() {
            u @ b'A'..=b'Z' => u - b'A',
            d @ b'2'..=b'7' => d - b'2' + 26,
            b' ' | b'-' | b'=' => continue,
            _ => return None,
        };
        acc = (acc << 5) | u32::from(v);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    (!out.is_empty()).then_some(out)
}

/// The step a moment falls in: whole 30-second periods since the Unix epoch.
pub fn step_at(unix_secs: u64) -> u64 {
    unix_secs / PERIOD
}

/// The code an authenticator app shows for `secret` (Base32) at `unix_secs`.
pub fn code_at(secret: &str, unix_secs: u64) -> MiniResult<String> {
    let key = base32_decode(secret).ok_or_else(|| MiniError::internal("two-step secret is unreadable"))?;
    Ok(hotp(&key, step_at(unix_secs), DIGITS))
}

/// The step `code` belongs to, if it is a code of this secret that may still be used at `unix_secs`: within `WINDOW`
/// steps of now, and newer than `last_step` (the newest step this account already accepted). Every candidate step is
/// compared, without stopping at the first match.
pub fn accepted_step(secret: &str, code: &str, unix_secs: u64, last_step: u64) -> Option<u64> {
    let key = base32_decode(secret)?;
    let now = step_at(unix_secs);
    let mut found = None;
    for step in now.saturating_sub(WINDOW)..=now + WINDOW {
        let same = setup_code::ct_eq(hotp(&key, step, DIGITS).as_bytes(), code.as_bytes());
        if same && step > last_step && found.is_none() {
            found = Some(step);
        }
    }
    found
}

fn new_secret() -> String {
    let mut bytes = [0u8; 20];
    rand::Rng::fill(&mut rand::rng(), &mut bytes);
    base32_encode(&bytes)
}

fn new_recovery_code() -> String {
    let mut bytes = [0u8; RECOVERY_LEN];
    rand::Rng::fill(&mut rand::rng(), &mut bytes);
    let mut out = String::with_capacity(RECOVERY_LEN + 3);
    for (i, b) in bytes.iter().enumerate() {
        if i > 0 && i % 4 == 0 {
            out.push('-');
        }
        out.push(RECOVERY_ALPHABET[(*b & 31) as usize] as char);
    }
    out
}

/// `otpauth://` address an authenticator app reads, by hand or from a QR code.
fn otpauth_uri(email: &str, secret: &str) -> String {
    let mut label = String::new();
    for b in email.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_') {
            label.push(b as char);
        } else {
            label.push_str(&format!("%{b:02X}"));
        }
    }
    format!("otpauth://totp/Mini:{label}?secret={secret}&issuer=Mini&algorithm=SHA1&digits={DIGITS}&period={PERIOD}")
}

// ---------------------------------------------------------------- refusals

/// Sign-in: the password was right and this account also needs a code. Not a failed attempt.
pub(crate) fn required() -> MiniError {
    MiniError::new(ErrorCode::Unauthenticated, "Enter the 6-digit code from your authenticator app.")
        .with_detail(json!({"code": "two_step_required", "field": "code"}))
}

/// Sign-in: the code was not right. Counts against the account's sign-in failure budget.
pub(crate) fn invalid_at_sign_in() -> MiniError {
    MiniError::new(ErrorCode::Unauthenticated, "That code is not right. Use the newest code from your authenticator app, or a recovery code.")
        .with_detail(json!({"code": "two_step_invalid", "field": "code"}))
}

/// A signed-in person typed a wrong code. `403`, not `401`: their session is good.
pub(crate) fn wrong_code() -> MiniError {
    MiniError::forbidden("That code is not right. Use the newest code from your authenticator app.")
        .with_detail(json!({"code": "two_step_invalid", "field": "code"}))
}

fn not_on() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "Two-step sign-in is not on for this account.").with_detail(json!({"code": "two_step_off"}))
}

// ---------------------------------------------------------------- the account's state

/// How the second step was proved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Proof {
    App,
    RecoveryCode,
}

fn unix_now() -> u64 {
    (now_ms() / 1000).max(0) as u64
}

/// Whether sign-in to this account asks for a code.
pub fn is_on(tx: &mut dyn Tx, user_id: &str) -> MiniResult<bool> {
    Ok(tx.two_step_get(user_id)?.is_some_and(|r| r.enabled))
}

/// Checks `code` (an app code or a recovery code) for an account with two-step sign-in on, and uses it up: the step is
/// remembered, or the recovery code is deleted. `None`: not a good code. Call inside the write that acts on it.
fn consume(tx: &mut dyn Tx, user_id: &str, row: &TwoStepRow, code: &str) -> MiniResult<Option<Proof>> {
    if code.len() > 64 {
        return Ok(None);
    }
    let compact: String = code.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    if compact.len() == DIGITS as usize && compact.bytes().all(|b| b.is_ascii_digit()) {
        let Some(step) = accepted_step(&row.secret, &compact, unix_now(), row.last_step.max(0) as u64) else {
            return Ok(None);
        };
        tx.two_step_set_last_step(user_id, step as i64)?;
        return Ok(Some(Proof::App));
    }
    if compact.len() == RECOVERY_LEN && tx.two_step_recovery_take(user_id, &setup_code::hash_code(&compact))? {
        return Ok(Some(Proof::RecoveryCode));
    }
    Ok(None)
}

/// The second step of `POST /auth/login`, inside the write that creates the session. An account without two-step
/// sign-in passes. With it: no code is [`required`], a wrong or used one is [`invalid_at_sign_in`].
pub fn check_at_sign_in(tx: &mut dyn Tx, user_id: &str, code: Option<&str>) -> MiniResult<Option<Proof>> {
    let Some(row) = tx.two_step_get(user_id)?.filter(|r| r.enabled) else {
        return Ok(None);
    };
    let Some(code) = code.map(str::trim).filter(|c| !c.is_empty()) else {
        return Err(required());
    };
    match consume(tx, user_id, &row, code)? {
        Some(proof) => Ok(Some(proof)),
        None => Err(invalid_at_sign_in()),
    }
}

/// `GET /me/two-step`.
pub fn status(tx: &mut dyn Tx, user_id: &str) -> MiniResult<Value> {
    let row = tx.two_step_get(user_id)?;
    let enabled = row.as_ref().is_some_and(|r| r.enabled);
    let left = if enabled { tx.two_step_recovery_count(user_id)? } else { 0 };
    Ok(json!({"enabled": enabled, "pending": row.is_some() && !enabled, "recoveryCodesLeft": left}))
}

/// `POST /me/two-step/setup`: a new secret that is not in use until [`confirm`]. Asking again replaces it.
pub fn setup(tx: &mut dyn Tx, caller: &Caller) -> MiniResult<Value> {
    if is_on(tx, &caller.user.id)? {
        return Err(MiniError::new(ErrorCode::Conflict, "Two-step sign-in is already on. Turn it off before you set it up again.")
            .with_detail(json!({"code": "two_step_on"})));
    }
    let secret = new_secret();
    tx.two_step_put_pending(&caller.user.id, &secret, now_ms())?;
    Ok(json!({
        "secret": secret,
        "otpauthUri": otpauth_uri(&caller.user.email, &secret),
        "digits": DIGITS, "period": PERIOD, "algorithm": "SHA1",
    }))
}

fn fresh_recovery_codes(tx: &mut dyn Tx, user_id: &str) -> MiniResult<Vec<String>> {
    let codes: Vec<String> = (0..RECOVERY_CODES).map(|_| new_recovery_code()).collect();
    let hashes: Vec<String> = codes.iter().map(|c| setup_code::hash_code(c)).collect();
    tx.two_step_recovery_replace(user_id, &hashes)?;
    Ok(codes)
}

/// `POST /me/two-step/confirm`: the person proves their app shows this secret's codes; two-step sign-in is on from
/// here and the account's other sessions are signed out. Returns the recovery codes, this once.
pub fn confirm(tx: &mut dyn Tx, caller: &Caller, code: &str) -> MiniResult<Value> {
    let id = &caller.user.id;
    let Some(row) = tx.two_step_get(id)?.filter(|r| !r.enabled) else {
        return Err(MiniError::new(ErrorCode::Conflict, "Start setting up two-step sign-in first.").with_detail(json!({"code": "two_step_not_started"})));
    };
    let compact: String = code.chars().filter(|c| c.is_ascii_digit()).take(DIGITS as usize + 1).collect();
    let Some(step) = accepted_step(&row.secret, &compact, unix_now(), 0) else {
        return Err(wrong_code());
    };
    // The confirming code is used up too: it cannot be the code of the first sign-in.
    tx.two_step_enable(id, step as i64, now_ms())?;
    let codes = fresh_recovery_codes(tx, id)?;
    // Every other session was made with the password alone. They end here, in the same write, so nothing signed in
    // before the second step existed stays signed in past it. The session asking stays.
    let revoked = tx.delete_user_tokens_except(id, &caller.token_id)?;
    service::audit(tx, None, Some(&caller.user), "auth.two_step_on", "user", id, json!({"recoveryCodes": codes.len(), "otherSessionsRevoked": revoked}))?;
    Ok(json!({"ok": true, "recoveryCodes": codes, "otherSessionsRevoked": revoked}))
}

/// The proof `disable` and `new_recovery_codes` ask for, after the caller's password was checked.
fn prove(tx: &mut dyn Tx, caller: &Caller, code: &str) -> MiniResult<Proof> {
    let row = tx.two_step_get(&caller.user.id)?.filter(|r| r.enabled).ok_or_else(not_on)?;
    consume(tx, &caller.user.id, &row, code.trim())?.ok_or_else(wrong_code)
}

/// Sensitive requests that are not about two-step sign-in itself (an owner making a reset code for a member), after
/// the caller's password was checked: an account with two-step sign-in on also gives a code, which is used up. An
/// account without it passes. No code is `403 two_step_required` (not a guess), a wrong one is [`wrong_code`].
pub fn prove_again(tx: &mut dyn Tx, user_id: &str, code: Option<&str>) -> MiniResult<Option<Proof>> {
    let Some(row) = tx.two_step_get(user_id)?.filter(|r| r.enabled) else {
        return Ok(None);
    };
    let Some(code) = code.map(str::trim).filter(|c| !c.is_empty()) else {
        return Err(MiniError::forbidden("Enter the 6-digit code from your authenticator app.")
            .with_detail(json!({"code": "two_step_required", "field": "code"})));
    };
    consume(tx, user_id, &row, code)?.map(Some).ok_or_else(wrong_code)
}

/// `POST /me/two-step/disable`, after the password was checked: a code, and two-step sign-in is off.
pub fn disable(tx: &mut dyn Tx, caller: &Caller, code: &str) -> MiniResult<Value> {
    let proof = prove(tx, caller, code)?;
    tx.two_step_delete(&caller.user.id)?;
    service::audit(tx, None, Some(&caller.user), "auth.two_step_off", "user", &caller.user.id,
        json!({"by": "self", "recoveryCodeUsed": proof == Proof::RecoveryCode}))?;
    Ok(json!({"ok": true}))
}

/// `POST /me/two-step/recovery-codes`, after the password was checked: a code, and a new set replaces the old one.
pub fn new_recovery_codes(tx: &mut dyn Tx, caller: &Caller, code: &str) -> MiniResult<Value> {
    prove(tx, caller, code)?;
    let codes = fresh_recovery_codes(tx, &caller.user.id)?;
    service::audit(tx, None, Some(&caller.user), "auth.two_step_recovery_codes", "user", &caller.user.id, json!({"recoveryCodes": codes.len()}))?;
    Ok(json!({"ok": true, "recoveryCodes": codes}))
}

/// A reset of the account by code (`recovery::redeem`) turns two-step sign-in off: the person who lost their
/// authenticator and their recovery codes gets back in with the new password alone. Returns whether it was on.
pub(crate) fn clear_for_reset(tx: &mut dyn Tx, user_id: &str) -> MiniResult<bool> {
    let was_on = is_on(tx, user_id)?;
    tx.two_step_delete(user_id)?;
    Ok(was_on)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RFC 6238 Appendix B, the SHA-1 rows: secret `12345678901234567890`, 8 digits.
    const RFC_KEY: &[u8] = b"12345678901234567890";
    const RFC_ROWS: [(u64, &str); 6] = [
        (59, "94287082"),
        (1_111_111_109, "07081804"),
        (1_111_111_111, "14050471"),
        (1_234_567_890, "89005924"),
        (2_000_000_000, "69279037"),
        (20_000_000_000, "65353130"),
    ];

    #[test]
    fn sha1_and_hmac_match_their_rfcs() {
        assert_eq!(hex::encode(sha1(b"abc")), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(hex::encode(sha1(b"")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(hex::encode(sha1(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")), "84983e441c3bd26ebaae4aa1f95129e5e54670f1");
        // RFC 2202 cases 1, 2 and 6 (a key longer than the block).
        assert_eq!(hex::encode(hmac_sha1(&[0x0b; 20], b"Hi There")), "b617318655057264e28bc0b6fb378c8ef146be00");
        assert_eq!(hex::encode(hmac_sha1(b"Jefe", b"what do ya want for nothing?")), "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79");
        assert_eq!(hex::encode(hmac_sha1(&[0xaa; 80], b"Test Using Larger Than Block-Size Key - Hash Key First")), "aa4ae5e15272d00e95705637ce8a3b55ed402112");
    }

    #[test]
    fn codes_match_the_rfc_6238_test_vectors() {
        let secret = base32_encode(RFC_KEY);
        assert_eq!(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(base32_decode(&secret).unwrap(), RFC_KEY);
        for (at, code) in RFC_ROWS {
            assert_eq!(hotp(RFC_KEY, step_at(at), 8), code, "at {at}");
            // The six digits an authenticator app shows are the last six of the eight.
            assert_eq!(code_at(&secret, at).unwrap(), code[2..], "at {at}");
        }
        // RFC 4226 Appendix D, counters 0 and 9.
        assert_eq!(hotp(RFC_KEY, 0, 6), "755224");
        assert_eq!(hotp(RFC_KEY, 9, 6), "520489");
    }

    #[test]
    fn base32_round_trips_and_forgives_spacing_and_case() {
        for len in 1..=24 {
            let bytes: Vec<u8> = (0..len as u8).map(|i| i.wrapping_mul(37)).collect();
            assert_eq!(base32_decode(&base32_encode(&bytes)).unwrap(), bytes);
        }
        assert_eq!(base32_decode("gezd gnbv-GY3T qojq").unwrap(), b"1234567890");
        assert!(base32_decode("not base 32!").is_none());
        assert!(base32_decode("").is_none());
    }

    /// The window rule: the server's step and one either side, and nothing else.
    #[test]
    fn a_code_is_good_one_step_either_side_of_now_and_no_further() {
        let secret = new_secret();
        let now = 1_700_000_015; // 15 seconds into its step
        let step = step_at(now);
        let code = |offset: i64| code_at(&secret, (now as i64 + offset * 30) as u64).unwrap();
        assert_eq!(accepted_step(&secret, &code(0), now, 0), Some(step));
        assert_eq!(accepted_step(&secret, &code(-1), now, 0), Some(step - 1), "a clock 30 seconds slow");
        assert_eq!(accepted_step(&secret, &code(1), now, 0), Some(step + 1), "a clock 30 seconds fast");
        assert_eq!(accepted_step(&secret, &code(-2), now, 0), None, "two steps old");
        assert_eq!(accepted_step(&secret, &code(2), now, 0), None, "two steps ahead");
        // The edges of a step: its first and last second are the same step.
        let first = step * 30;
        assert_eq!(step_at(first), step_at(first + 29));
        assert_eq!(step_at(first + 30), step + 1);
        assert_eq!(code_at(&secret, first).unwrap(), code_at(&secret, first + 29).unwrap());
        // A step's code stays good until the end of the next step: for 30 to 59 seconds after the app stops showing
        // it, depending on when in its step it was read. A code read in a step's last second is good 30 seconds
        // later and refused 31 seconds later.
        let late = code_at(&secret, first + 29).unwrap();
        assert_eq!(accepted_step(&secret, &late, first + 29 + 30, 0), Some(step));
        assert_eq!(accepted_step(&secret, &late, first + 29 + 31, 0), None);
        // …and it is accepted from the last step before its own: up to 30 seconds before the server's clock gets there.
        assert_eq!(accepted_step(&secret, &late, first - 30, 0), Some(step));
        assert_eq!(accepted_step(&secret, &late, first - 31, 0), None);
        // Things that are not codes.
        for junk in ["", "12345", "1234567", "abcdef", "12 34 56"] {
            assert_eq!(accepted_step(&secret, junk, now, 0), None, "{junk:?}");
        }
    }

    /// The replay rule: a step is used once, and so is every step before it.
    #[test]
    fn a_used_step_and_every_older_one_is_refused() {
        let secret = new_secret();
        let now = 1_700_000_015;
        let step = step_at(now);
        let code = |offset: i64| code_at(&secret, (now as i64 + offset * 30) as u64).unwrap();
        assert_eq!(accepted_step(&secret, &code(0), now, step), None, "the same code again");
        assert_eq!(accepted_step(&secret, &code(-1), now, step), None, "the code before a used one");
        assert_eq!(accepted_step(&secret, &code(1), now, step), Some(step + 1), "the next code is new");
        assert_eq!(accepted_step(&secret, &code(0), now, step - 1), Some(step));
        // Thirty seconds on, the next code works and the used one still does not.
        assert_eq!(accepted_step(&secret, &code(0), now + 30, step), None);
        assert_eq!(accepted_step(&secret, &code(1), now + 30, step), Some(step + 1));
    }

    #[test]
    fn secrets_and_recovery_codes_are_long_and_never_repeat() {
        let s = new_secret();
        assert_eq!(s.len(), 32, "160 bits");
        assert_eq!(base32_decode(&s).unwrap().len(), 20);
        assert_ne!(new_secret(), new_secret());
        let c = new_recovery_code();
        assert_eq!(c.len(), 19);
        assert_eq!(c.chars().filter(|ch| ch.is_ascii_alphanumeric()).count(), RECOVERY_LEN);
        assert!(!c.contains(['0', 'O', '1', 'I']));
        assert_ne!(new_recovery_code(), new_recovery_code());
        assert_eq!(setup_code::hash_code(&c), setup_code::hash_code(&c.to_lowercase().replace('-', " ")));
    }

    #[test]
    fn the_otpauth_address_names_the_account_and_the_rule() {
        let uri = otpauth_uri("ann+work@acme.test", "GEZDGNBVGY3TQOJQ");
        assert_eq!(uri, "otpauth://totp/Mini:ann%2Bwork%40acme.test?secret=GEZDGNBVGY3TQOJQ&issuer=Mini&algorithm=SHA1&digits=6&period=30");
    }
}
