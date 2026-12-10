//! One-time pairing codes: mint, expire, redeem. Pure plus a clock passed in by the caller.
use crate::state::hash_token;
use rand::RngCore;
use std::{collections::HashMap, time::Duration};

pub const CODE_TTL: Duration = Duration::from_secs(9 * 60);

/// No `0 O 1 I L`: the code is read off a screen and typed on a phone.
const ALPHABET: &[u8; 31] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 8;
const MAX_FAILURES: usize = 5;
const FAILURE_WINDOW_MS: i64 = 60 * 60 * 1000;

/// A freshly minted code. `display` is the only place the code itself ever exists.
#[derive(Debug, Clone)]
pub struct Minted {
    /// `MINI-XXXX-XXXX`
    pub display: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Redeem {
    Ok,
    Wrong,
    LockedOut,
}

struct Live {
    hash: String,
    expires_at_ms: i64,
}

/// One channel's pairing: the hash of the live code, its expiry, and wrong-code times per sender.
#[derive(Default)]
pub struct Pairing {
    live: Option<Live>,
    failures: HashMap<String, Vec<i64>>,
}

impl Pairing {
    /// Mint a code valid for `CODE_TTL`, replacing any live code.
    pub fn mint(&mut self, now_ms: i64) -> Minted {
        let code = random_code();
        let expires_at_ms = now_ms.saturating_add(CODE_TTL.as_millis() as i64);
        self.live = Some(Live { hash: hash_token(&code), expires_at_ms });
        Minted { display: format!("MINI-{}-{}", &code[..4], &code[4..]), expires_at_ms }
    }

    /// Case-insensitive; ignores `MINI-` and dashes. `Ok` spends the code.
    ///
    /// Text that is not code-shaped is `Wrong` without counting toward the lockout, so chatting before
    /// pairing cannot lock the owner out. The fifth wrong code from one sender within an hour returns
    /// `LockedOut`, and so does everything from that sender, a correct code included, until those
    /// failures are an hour old.
    pub fn redeem(&mut self, sender_id: &str, text: &str, now_ms: i64) -> Redeem {
        self.failures.retain(|_, times| {
            times.retain(|at| now_ms.saturating_sub(*at) < FAILURE_WINDOW_MS);
            !times.is_empty()
        });
        if self.failures.get(sender_id).is_some_and(|times| times.len() >= MAX_FAILURES) {
            return Redeem::LockedOut;
        }
        let Some(code) = normalize(text) else {
            return Redeem::Wrong;
        };
        if self.live_expiry(now_ms).is_some() && self.live.as_ref().is_some_and(|live| live.hash == hash_token(&code)) {
            self.live = None;
            self.failures.remove(sender_id);
            return Redeem::Ok;
        }
        let times = self.failures.entry(sender_id.to_owned()).or_default();
        times.push(now_ms);
        if times.len() >= MAX_FAILURES {
            Redeem::LockedOut
        } else {
            Redeem::Wrong
        }
    }

    /// True when `text` has the shape of a code (either `MINI-XXXX-XXXX` or the bare eight characters).
    pub fn looks_like_code(text: &str) -> bool {
        normalize(text).is_some()
    }

    /// Expiry of the live code, if there is one and it has not expired.
    pub fn live_expiry(&self, now_ms: i64) -> Option<i64> {
        self.live.as_ref().map(|live| live.expires_at_ms).filter(|expires| now_ms < *expires)
    }
}

/// The eight code characters, upper-cased, or `None` when `text` is not code-shaped.
fn normalize(text: &str) -> Option<String> {
    let upper = text.trim().to_ascii_uppercase();
    let code: String = upper.strip_prefix("MINI-").unwrap_or(&upper).chars().filter(|c| *c != '-').collect();
    (code.len() == CODE_LEN && code.bytes().all(|b| ALPHABET.contains(&b))).then_some(code)
}

fn random_code() -> String {
    let mut code = String::with_capacity(CODE_LEN);
    let mut rng = rand::rng();
    // Rejection sampling: 248 is the largest multiple of 31 in a byte, so every character is equally likely.
    while code.len() < CODE_LEN {
        let mut byte = [0u8; 1];
        rng.fill_bytes(&mut byte);
        if byte[0] < 248 {
            code.push(ALPHABET[usize::from(byte[0]) % ALPHABET.len()] as char);
        }
    }
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR_MS: i64 = 60 * 60 * 1000;

    fn raw(minted: &Minted) -> String {
        minted.display.trim_start_matches("MINI-").replace('-', "")
    }

    #[test]
    fn minted_display_is_mini_xxxx_xxxx_from_the_unambiguous_alphabet() {
        let mut pairing = Pairing::default();
        for _ in 0..200 {
            let minted = pairing.mint(1_000);
            let parts: Vec<&str> = minted.display.split('-').collect();
            assert_eq!(parts.len(), 3, "{}", minted.display);
            assert_eq!(parts[0], "MINI");
            for group in &parts[1..] {
                assert_eq!(group.len(), 4);
                assert!(group.chars().all(|c| matches!(c, 'A'..='Z' | '2'..='9')), "{}", minted.display);
                assert!(!group.contains(['0', 'O', '1', 'I', 'L']), "{}", minted.display);
            }
            assert_eq!(minted.expires_at_ms, 1_000 + CODE_TTL.as_millis() as i64);
        }
    }

    #[test]
    fn redeem_accepts_the_display_form_in_any_case() {
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        assert_eq!(pairing.redeem("alice", &minted.display.to_lowercase(), 1), Redeem::Ok);
    }

    #[test]
    fn redeem_accepts_the_bare_eight_characters() {
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        assert_eq!(pairing.redeem("alice", &format!("  {} ", raw(&minted)), 1), Redeem::Ok);
    }

    #[test]
    fn looks_like_code_accepts_both_forms_and_nothing_else() {
        assert!(Pairing::looks_like_code("mini-abcd-efgh"));
        assert!(Pairing::looks_like_code("ABCDEFGH"));
        assert!(Pairing::looks_like_code(" MINI-ABCD-EFGH\n"));
        assert!(!Pairing::looks_like_code("hello"));
        assert!(!Pairing::looks_like_code("MINI-ABCD"));
        assert!(!Pairing::looks_like_code("ABCDEFG1")); // 1 is not in the alphabet
        assert!(!Pairing::looks_like_code("what is the weather"));
        assert!(!Pairing::looks_like_code(""));
    }

    #[test]
    fn a_second_sender_cannot_reuse_a_redeemed_code() {
        // Review Focus 5.
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        assert_eq!(pairing.redeem("alice", &minted.display, 1), Redeem::Ok);
        assert_eq!(pairing.redeem("mallory", &minted.display, 2), Redeem::Wrong);
        assert_eq!(pairing.live_expiry(2), None);
    }

    #[test]
    fn a_code_expires_after_nine_minutes() {
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        let ttl = CODE_TTL.as_millis() as i64;
        assert_eq!(ttl, 9 * 60 * 1000);
        assert_eq!(pairing.live_expiry(ttl - 1), Some(minted.expires_at_ms));
        assert_eq!(pairing.live_expiry(ttl), None);
        assert_eq!(pairing.redeem("alice", &minted.display, ttl), Redeem::Wrong);
    }

    #[test]
    fn the_fifth_wrong_code_in_an_hour_locks_the_sender_out() {
        let mut pairing = Pairing::default();
        pairing.mint(0);
        for i in 0..4 {
            assert_eq!(pairing.redeem("mallory", "MINI-2222-2222", i), Redeem::Wrong);
        }
        assert_eq!(pairing.redeem("mallory", "MINI-2222-2222", 4), Redeem::LockedOut);

        // A correct, live code is refused while locked out, and stays unspent for the owner.
        let minted = pairing.mint(10);
        assert_eq!(pairing.redeem("mallory", &minted.display, 11), Redeem::LockedOut);
        assert_eq!(pairing.live_expiry(11), Some(minted.expires_at_ms));
        // Another sender is unaffected.
        assert_eq!(pairing.redeem("alice", &minted.display, 12), Redeem::Ok);

        // Still locked just before the hour, free once the failures age out.
        let minted = pairing.mint(HOUR_MS - 10);
        assert_eq!(pairing.redeem("mallory", &minted.display, HOUR_MS - 1), Redeem::LockedOut);
        let minted = pairing.mint(HOUR_MS + 4);
        assert_eq!(pairing.redeem("mallory", &minted.display, HOUR_MS + 5), Redeem::Ok);
    }

    #[test]
    fn ordinary_chat_text_is_wrong_but_does_not_count_toward_lockout() {
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        for i in 0..20 {
            assert_eq!(pairing.redeem("alice", "hello there", i), Redeem::Wrong);
        }
        assert_eq!(pairing.redeem("alice", &minted.display, 30), Redeem::Ok);
    }

    #[test]
    fn minting_again_invalidates_the_first_code() {
        let mut pairing = Pairing::default();
        let first = pairing.mint(0);
        let second = pairing.mint(1);
        assert_ne!(first.display, second.display);
        assert_eq!(pairing.redeem("alice", &first.display, 2), Redeem::Wrong);
        assert_eq!(pairing.redeem("alice", &second.display, 3), Redeem::Ok);
    }

    #[test]
    fn redeem_without_a_live_code_is_wrong() {
        let mut pairing = Pairing::default();
        assert_eq!(pairing.live_expiry(0), None);
        assert_eq!(pairing.redeem("alice", "MINI-ABCD-EFGH", 0), Redeem::Wrong);
    }
}
