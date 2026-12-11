//! One-time pairing codes: mint, expire, redeem. Pure plus a clock passed in by the caller.
use crate::state::hash_token;
use rand::RngCore;
use std::{collections::HashMap, time::Duration};

pub const CODE_TTL: Duration = Duration::from_secs(9 * 60);

/// No `0 O 1 I L`: the code is read off a screen and typed on a phone.
const ALPHABET: &[u8; 31] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 8;
const MAX_FAILURES: usize = 5;
/// Senders whose wrong codes are remembered. Past this, the one whose last wrong code is oldest is forgotten.
const MAX_TRACKED: usize = 1024;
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

    /// Case-insensitive. `Ok` spends the code.
    ///
    /// A message is an attempt at the code only when it is written as one (`MINI-XXXX-XXXX` as Settings
    /// shows it, or that without the `MINI-` or without the middle dash) and a code is live. Anything else
    /// is `Wrong` without counting toward the lockout: chatting before pairing, or an ordinary eight-letter
    /// word, cannot lock the owner out, and with no code live there is nothing to guess. The fifth wrong
    /// code from one sender within an hour returns `LockedOut`, and so does everything from that sender, a
    /// correct code included, until those failures are an hour old.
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
        let Some(live) = self.live.as_ref().filter(|live| now_ms < live.expires_at_ms) else {
            return Redeem::Wrong;
        };
        if live.hash == hash_token(&code) {
            self.live = None;
            self.failures.remove(sender_id);
            return Redeem::Ok;
        }
        if self.failures.len() >= MAX_TRACKED && !self.failures.contains_key(sender_id) {
            let oldest = self.failures.iter().min_by_key(|(_, times)| times.last().copied().unwrap_or(i64::MIN)).map(|(sender, _)| sender.clone());
            if let Some(oldest) = oldest {
                self.failures.remove(&oldest);
            }
        }
        let times = self.failures.entry(sender_id.to_owned()).or_default();
        times.push(now_ms);
        if times.len() >= MAX_FAILURES {
            Redeem::LockedOut
        } else {
            Redeem::Wrong
        }
    }

    /// True when `text` is written as a code (see [`Pairing::redeem`]).
    pub fn looks_like_code(text: &str) -> bool {
        normalize(text).is_some()
    }

    /// Expiry of the live code, if there is one and it has not expired.
    pub fn live_expiry(&self, now_ms: i64) -> Option<i64> {
        self.live.as_ref().map(|live| live.expires_at_ms).filter(|expires| now_ms < *expires)
    }
}

/// The eight code characters, upper-cased, or `None` when `text` is not written as a code: `MINI-XXXX-XXXX`,
/// `XXXX-XXXX` or `MINI-XXXXXXXX`. The bare eight characters are not one. They would make every eight-letter
/// word an attempt, or, uncounted, every guess a free one.
fn normalize(text: &str) -> Option<String> {
    let upper = text.trim().to_ascii_uppercase();
    let (prefixed, rest) = match upper.strip_prefix("MINI-") {
        Some(rest) => (true, rest),
        None => (false, upper.as_str()),
    };
    let code = match rest.split_once('-') {
        Some((first, second)) if first.len() == CODE_LEN / 2 && second.len() == CODE_LEN / 2 => [first, second].concat(),
        None if prefixed => rest.to_owned(),
        _ => return None,
    };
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
    fn redeem_accepts_the_code_with_its_prefix_or_its_dash() {
        for form in [|code: &str| format!("  mini-{code} "), |code: &str| format!("{}-{}", &code[..4], &code[4..])] {
            let mut pairing = Pairing::default();
            let minted = pairing.mint(0);
            let typed = form(&raw(&minted));
            assert_eq!(pairing.redeem("alice", &typed, 1), Redeem::Ok, "{typed}");
        }
    }

    /// The eight characters alone are an ordinary word as far as anyone can tell, so they are not a code:
    /// if they could be, every eight-letter guess would be a free one.
    #[test]
    fn the_bare_eight_characters_are_not_a_code_and_not_an_attempt() {
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        for i in 0..20 {
            assert_eq!(pairing.redeem("alice", &raw(&minted), i), Redeem::Wrong);
        }
        assert_eq!(pairing.live_expiry(30), Some(minted.expires_at_ms), "the bare characters spent the code");
        assert_eq!(pairing.redeem("alice", &minted.display, 30), Redeem::Ok);
    }

    #[test]
    fn eight_letter_words_do_not_count_toward_lockout() {
        let mut pairing = Pairing::default();
        let minted = pairing.mint(0);
        for (i, word) in ["password", "PURCHASE", "thursday", "ABCDEFGH", "mustache"].iter().cycle().take(20).enumerate() {
            assert_eq!(pairing.redeem("alice", word, i as i64), Redeem::Wrong);
        }
        assert_eq!(pairing.redeem("alice", &minted.display, 30), Redeem::Ok);
    }

    #[test]
    fn a_code_shaped_message_counts_only_while_a_code_is_live() {
        let mut pairing = Pairing::default();
        // No code has been minted: nothing can be guessed, so nothing is counted.
        for i in 0..20 {
            assert_eq!(pairing.redeem("alice", "MINI-2222-2222", i), Redeem::Wrong);
        }
        let minted = pairing.mint(100);
        assert_eq!(pairing.redeem("alice", &minted.display, 101), Redeem::Ok);
        // Spent, and later expired: the same.
        let ttl = CODE_TTL.as_millis() as i64;
        pairing.mint(200);
        for i in 0..20 {
            assert_eq!(pairing.redeem("bob", "MINI-2222-2222", 200 + ttl + i), Redeem::Wrong);
        }
        let minted = pairing.mint(300 + ttl);
        assert_eq!(pairing.redeem("bob", &minted.display, 301 + ttl), Redeem::Ok);
    }

    #[test]
    fn the_senders_remembered_for_wrong_codes_are_bounded_and_the_oldest_go_first() {
        let mut pairing = Pairing::default();
        pairing.mint(0);
        for i in 0..1_100 {
            assert_eq!(pairing.redeem(&format!("sender-{i}"), "MINI-2222-2222", i), Redeem::Wrong);
        }
        assert_eq!(pairing.failures.len(), 1_024);
        assert!(!pairing.failures.contains_key("sender-0") && !pairing.failures.contains_key("sender-75"));
        assert!(pairing.failures.contains_key("sender-76") && pairing.failures.contains_key("sender-1099"));
        // One already remembered is not evicted by its own next failure.
        for i in 0..4 {
            pairing.redeem("sender-76", "MINI-2222-2222", 2_000 + i);
        }
        assert_eq!(pairing.redeem("sender-76", "MINI-2222-2222", 2_010), Redeem::LockedOut);
        assert_eq!(pairing.failures.len(), 1_024);
    }

    #[test]
    fn looks_like_code_accepts_the_forms_settings_shows_and_nothing_else() {
        assert!(Pairing::looks_like_code("mini-abcd-efgh"));
        assert!(Pairing::looks_like_code("abcd-efgh"));
        assert!(Pairing::looks_like_code("MINI-ABCDEFGH"));
        assert!(!Pairing::looks_like_code("ABCDEFGH"));
        assert!(!Pairing::looks_like_code("a-b-c-d-e-f-g-h"));
        assert!(!Pairing::looks_like_code("abc-defgh"));
        assert!(!Pairing::looks_like_code("MINI-ABCDE-FGH"));
        assert!(!Pairing::looks_like_code("MINIABCD-EFGH"));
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
