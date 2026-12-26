//! How good the saved passwords are, worked out where they are kept (`vault/health`, docs/CONTRACT.md § 3).
//!
//! An app gets a score of 0 to 4 for each login, a word for why a weak one is weak, and which logins share a password, all by
//! item id. Never a password, its length, a part of it or a hash of it: a hash could be tried against a list of guesses.
//! Nothing leaves this computer: the words people use most are in this file, and no service is asked.
use crate::vault::{minis_own, Vault, VaultData, VaultItem};
use mini_contract::*;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use zeroize::Zeroizing;

/// Bits of guessing below which a password has the score of its place here: under 28 is 0 ("Very weak"), 80 and more is 4.
const STEPS: [f64; 4] = [28.0, 36.0, 60.0, 80.0];
/// Longer ones are judged by their start: it is strong by then or it repeats itself.
const MAX_CHARS: usize = 96;
/// Too short to be good at anything, whatever is in it.
const SHORT: usize = 8;

/// Most used first: a word's place is what it costs to guess. Passwords from public lists, then names, months and seasons.
const COMMON: &str = "password qwerty dragon monkey letmein football iloveyou admin welcome master login sunshine princess shadow baseball abc trustno superman michael batman \
    jesus hello freedom whatever secret passwort azerty qwertz ninja mustang jordan harley ranger hunter buster soccer hockey killer george charlie andrew michelle love pepper \
    jessica zaq daniel starwars klaster computer maggie summer ashley nicole chelsea biteme matthew access yankees dallas austin thunder taylor matrix william corvette martin \
    heather merlin diamond hammer silver anthony justin bailey patrick internet scooter orange golfer cookie richard samantha bigdog guitar jackson mickey chicken sparky snoopy \
    maverick phoenix camaro peanut morgan falcon cowboy ferrari samsung andrea smokey steelers joseph mercedes dakota arsenal eagles melissa boomer booboo spider nascar monster \
    tigers yellow gateway marina diablo bulldog compaq purple banana junior hannah porsche lakers iceman money cowboys london tennis ncc coffee scooby miller boston qazwsx \
    pokemon liverpool barcelona juventus google facebook linkedin apple amazon netflix twitter instagram windows microsoft android iphone minecraft fortnite roblox naruto \
    flower butterfly angel angels lovely babygirl loveme chocolate cheese ginger tigger pass passw changeme default guest root administrator user test temp demo sample system \
    server database manager office company business support service security private public family mother father sister brother friend friends forever always never nothing \
    january february march april june july august september october november december spring autumn winter monday tuesday wednesday thursday friday saturday sunday \
    alexander alexandra benjamin christian christopher daniela david eduardo elizabeth emily emma fernando francis gabriel hello isabella jacob james jennifer john joshua julia \
    kevin kumar laura lauren leonardo louise lucas maria mario mark mohammed muhammad nathan nicolas oliver olivia oscar pablo paula peter rachel rafael rebecca robert roberto \
    sandra sebastian simon sophie stefan stephanie steven susan thomas tiffany victor victoria vincent vanessa krishna ganesh lakshmi shiva india mumbai bangalore chennai delhi \
    paris berlin madrid lisbon newyork texas florida california chicago america canada mexico brazil england france germany italy spain australia china japan korea russia \
    apples cherry lemon mango pumpkin sugar honey candy cookies pizza burger water fire earth wind stone rock river ocean mountain forest garden house home school college \
    student teacher doctor lawyer engineer player gamer racer pilot captain soldier warrior knight wizard king queen prince legend hero champion winner lucky happy smile \
    dream music dance piano rocket galaxy planet star moon sun sky rainbow cloud storm lightning tiger lion eagle wolf bear horse kitty puppy doggy rabbit panda dolphin shark snake \
    blue green black white pink golden bronze platinum crystal magic mystery power energy speed turbo nitro super mega ultra alpha beta gamma delta omega";

/// The words passphrases were made from when the lists were still short: Vault's until late December 2026 (`OLD_WORDS` in
/// apps/vault/src/easy.ts) and `generatePassword`'s. Six of these are tried in no time.
const FEW_WORDS: &str = "acorn amber anchor apple arch arrow aspen atlas bamboo bay beach birch bloom blue breeze brook cedar cherry cloud clover coral cove dawn dune elm ember fern \
    field finch flame flint forest frost garden glade gold harbor hazel hill honey island ivy jade lake leaf lemon light maple meadow moon moss north ocean olive orbit otter pearl pine \
    rain reed river robin rose sage shore sky snow stone sun tide willow \
    beacon berry brave cabin crane delta drift eagle earth glass globe grove lunar mist opal orchid solar tiger trail wave";

const RUNS: [&str; 9] =
    ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "azertyuiop", "qwertzuiop", "1q2w3e4r5t6y7u8i9o0p", "1qaz2wsx3edc4rfv5tgb"];

/// Why a weak password is weak: the kind of thing, so that a person knows what to do differently.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Why {
    /// A word everybody tries first, with little added.
    Common,
    /// Made from the site, the item's name or the sign-in name.
    Own,
    /// Keys that follow one another, or something said again and again.
    Pattern,
    /// Only numbers.
    Digits,
    /// A passphrase of words from a list that was too short.
    FewWords,
    /// Nothing plain is wrong with it but that there is too little of it.
    Short,
}

impl Why {
    fn word(self) -> &'static str {
        match self {
            Why::Common => "common",
            Why::Own => "own",
            Why::Pattern => "pattern",
            Why::Digits => "digits",
            Why::FewWords => "few_words",
            Why::Short => "short",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Rating {
    pub bits: f64,
    /// 0 to 4, as `checkPassword` counts it.
    pub score: usize,
    /// Only for a weak one (0 or 1): about a good password an app learns that it is good.
    pub why: Option<Why>,
}

pub(crate) fn score_of(bits: f64) -> usize {
    STEPS.iter().take_while(|step| bits >= **step).count()
}

fn common() -> &'static HashMap<&'static str, usize> {
    static R: OnceLock<HashMap<&'static str, usize>> = OnceLock::new();
    R.get_or_init(|| {
        let mut out = HashMap::new();
        for (rank, word) in COMMON.split_whitespace().enumerate() {
            out.entry(word).or_insert(rank + 1);
        }
        out
    })
}

fn few_words() -> &'static HashSet<&'static str> {
    static R: OnceLock<HashSet<&'static str>> = OnceLock::new();
    R.get_or_init(|| FEW_WORDS.split_whitespace().collect())
}

/// With this many words even the short list was long enough (`ENOUGH_OLD_WORDS` in apps/vault/src/easy.ts).
const ENOUGH_WORDS: usize = 10;

/// "Amber-Moss-River-3": how many bits a passphrase of the short lists is worth, however long it looks. The list is public, so one
/// with too few words is weak whatever the bits say.
fn few_words_bits(low: &str) -> Option<f64> {
    let mut parts: Vec<&str> = low.split(['-', ' ', '_', '.']).collect();
    let digit = parts.last().is_some_and(|p| p.len() == 1 && p.as_bytes()[0].is_ascii_digit());
    if digit {
        parts.pop();
    }
    let words = few_words();
    if parts.len() < 2 || !parts.iter().all(|p| words.contains(p)) {
        return None;
    }
    let bits = parts.len() as f64 * (words.len() as f64).log2() + if digit { 3.4 } else { 0.0 };
    Some(if parts.len() < ENOUGH_WORDS { bits.min(STEPS[1] - 1.0) } else { bits })
}

/// "p@ssw0rd" as it is read.
fn letter_for(c: char) -> char {
    match c {
        '0' => 'o',
        '1' | '!' => 'i',
        '3' => 'e',
        '4' | '@' => 'a',
        '5' | '$' => 's',
        '7' => 't',
        other => other,
    }
}

/// How many characters from `at` on are a run of the keyboard, the alphabet or the numbers, either way.
fn run_at(low: &[char], at: usize) -> usize {
    let mut best = 0;
    for run in RUNS {
        let bytes = run.as_bytes();
        for start in 0..bytes.len() {
            if bytes[start] as char != low[at] {
                continue;
            }
            let up = low[at..].iter().zip(&bytes[start..]).take_while(|(a, b)| **a == **b as char).count();
            let down = low[at..].iter().zip(bytes[..=start].iter().rev()).take_while(|(a, b)| **a == **b as char).count();
            best = best.max(up).max(down);
        }
    }
    best
}

/// What a piece of the password is, for the reason given at the end.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Piece {
    Any,
    Common,
    Own,
    Pattern,
}

/// The least it takes to guess these characters, piece by piece: each piece is the cheapest of "any characters", a word from
/// the list, a word about the login, a run, a repeat or a year. Answers the bits and how many characters each kind covers.
fn least(chars: &[char], own: &[Zeroizing<String>], depth: u8) -> (f64, [usize; 4]) {
    let n = chars.len();
    let low: Zeroizing<Vec<char>> = Zeroizing::new(chars.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect());
    let read: Zeroizing<Vec<char>> = Zeroizing::new(low.iter().map(|c| letter_for(*c)).collect());
    let mut pool = 0.0;
    for (has, size) in [
        (chars.iter().any(|c| c.is_ascii_lowercase()), 26.0),
        (chars.iter().any(|c| c.is_ascii_uppercase()), 26.0),
        (chars.iter().any(|c| c.is_ascii_digit()), 10.0),
        (chars.iter().any(|c| c.is_ascii_punctuation() || *c == ' '), 33.0),
        (chars.iter().any(|c| !c.is_ascii()), 32.0),
    ] {
        if has {
            pool += size;
        }
    }
    let each = f64::max(pool, 2.0).log2();
    // best[i]: the least for the first i characters, where its last piece starts, and what that piece is.
    let mut best: Vec<(f64, usize, Piece)> = vec![(f64::INFINITY, 0, Piece::Any); n + 1];
    best[0] = (0.0, 0, Piece::Any);
    let digits_tail = low.iter().rev().skip_while(|c| !c.is_alphanumeric()).take_while(|c| c.is_ascii_digit()).count();
    let marks_tail = low.iter().rev().take_while(|c| c.is_ascii_punctuation()).count();
    let tail = if digits_tail <= 4 && marks_tail <= 2 { digits_tail + marks_tail } else { 0 };
    for at in 0..n {
        let base = best[at].0;
        let mut offer = |to: usize, bits: f64, piece: Piece| {
            if to <= n && base + bits < best[to].0 {
                best[to] = (base + bits, at, piece);
            }
        };
        offer(at + 1, each, Piece::Any);
        // "…2024!", "…1": what people put behind a word when a site asks for a number.
        if tail > 0 && at + tail == n {
            offer(n, digits_tail as f64 * 3.4 + marks_tail as f64 * 3.0 + 1.0, Piece::Any);
        }
        let figures = low[at..].iter().take_while(|c| c.is_ascii_digit()).count();
        if figures >= 3 {
            offer(at + figures, figures as f64 * 3.4 + 1.5, Piece::Any);
        }
        if figures >= 4 && matches!((low[at], low[at + 1]), ('1', '9') | ('2', '0')) {
            offer(at + 4, 6.0, Piece::Any);
        }
        for text in [&low, &read] {
            let mut word = Zeroizing::new(String::with_capacity(16));
            for to in at + 1..=n.min(at + 14) {
                let c = text[to - 1];
                if !c.is_ascii_lowercase() {
                    break;
                }
                word.push(c);
                if to - at < 3 {
                    continue;
                }
                let turned = f64::from(u8::from(chars[at..to].iter().any(|c| c.is_ascii_uppercase()))) + f64::from(u8::from(text[at..to] != low[at..to]));
                if let Some(rank) = common().get(word.as_str()) {
                    offer(to, ((*rank + 1) as f64).log2() + 1.0 + turned, Piece::Common);
                }
                if own.iter().any(|o| **o == *word) {
                    offer(to, 3.0 + turned, Piece::Own);
                }
            }
        }
        let run = run_at(&low, at);
        if run >= 3 {
            offer(at + run, 4.0 + (run as f64).log2(), Piece::Pattern);
        }
        for size in 1..=(n - at) / 2 {
            let times = 1 + low[at..].chunks_exact(size).skip(1).take_while(|c| *c == &low[at..at + size]).count();
            if times >= 2 && size * times >= 3 && depth > 0 {
                offer(at + size * times, least(&chars[at..at + size], own, depth - 1).0 + (times as f64).log2() + 1.0, Piece::Pattern);
            }
        }
    }
    let mut covers = [0; 4];
    let mut to = n;
    while to > 0 {
        let (_, from, piece) = best[to];
        covers[piece as usize] += to - from;
        to = from;
    }
    (best[n].0, covers)
}

/// Rate one password. `about`: the login's name, site and sign-in name, which are guessed early.
pub(crate) fn rate(password: &str, about: &[&str]) -> Rating {
    let chars: Zeroizing<Vec<char>> = Zeroizing::new(password.chars().take(MAX_CHARS).collect());
    let low = Zeroizing::new(password.trim().to_lowercase());
    let mut own: Vec<Zeroizing<String>> = about
        .iter()
        .flat_map(|text| text.split(|c: char| !c.is_alphabetic()))
        .filter(|word| (3..=14).contains(&word.chars().count()) && !matches!(word.to_lowercase().as_str(), "www" | "com" | "org" | "net" | "http" | "https" | "login"))
        .map(|word| Zeroizing::new(word.to_lowercase()))
        .collect();
    own.dedup();
    let (mut bits, covers) = least(&chars, &own, 1);
    let few = few_words_bits(&low).filter(|few| *few < bits);
    bits = few.unwrap_or(bits);
    if chars.len() < SHORT {
        bits = bits.min(STEPS[1] - 1.0);
    }
    let score = score_of(bits);
    let of = |piece: Piece| covers[piece as usize];
    let half = chars.len().div_ceil(2);
    let why = if few.is_some() {
        Why::FewWords
    } else if of(Piece::Own) >= half {
        Why::Own
    } else if of(Piece::Pattern) >= half {
        Why::Pattern
    } else if of(Piece::Common) >= half {
        Why::Common
    } else if chars.iter().all(char::is_ascii_digit) {
        Why::Digits
    } else {
        Why::Short
    };
    Rating { bits, score, why: (score < 2).then_some(why) }
}

/// `health {}`: `{locked, logins: [{id, score, why?}], reused: [[id, …]]}` for the person's logins. What Mini keeps for itself is left
/// out, and so is an item that cannot be read: one damaged item does not hide the rest. A locked vault answers as an empty one, as `list` does.
pub(crate) fn health(vault: &Vault) -> MiniResult<Value> {
    if vault.status().locked {
        return Ok(json!({ "locked": true, "logins": [], "reused": [] }));
    }
    let ids: Vec<String> = vault.list(None).into_iter().filter(|m| m.kind == "login" && !minis_own(&m.kind, m.username.as_deref())).map(|m| m.id).collect();
    // All at once is much quicker than one by one, and fails when one is damaged.
    let mut items: HashMap<String, VaultItem> = match vault.export_all() {
        Ok(all) => all.into_iter().map(|item| (item.id.clone(), item)).collect(),
        Err(_) => ids.iter().filter_map(|id| vault.reveal(id).ok()).map(|item| (item.id.clone(), item)).collect(),
    };
    items.retain(|_, item| matches!(item.data, VaultData::Login { .. }));
    let mut logins = Vec::with_capacity(ids.len());
    let mut same: HashMap<&str, Vec<&str>> = HashMap::new();
    for id in &ids {
        let Some(item) = items.get(id) else { continue };
        let VaultData::Login { site, username, password, .. } = &item.data else { continue };
        let rating = rate(password, &[&item.name, site, username]);
        logins.push(match rating.why {
            Some(why) => json!({ "id": id, "score": rating.score, "why": why.word() }),
            None => json!({ "id": id, "score": rating.score }),
        });
        same.entry(password.as_str()).or_default().push(id);
    }
    let mut reused: Vec<Vec<&str>> = same.into_values().filter(|ids| ids.len() > 1).collect();
    // By how many and then by id: the order says nothing about the passwords, and is the same each time.
    reused.sort_by(|a, b| b.len().cmp(&a.len()).then(a.cmp(b)));
    Ok(json!({ "locked": false, "logins": logins, "reused": reused }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn why(password: &str) -> (usize, Option<Why>) {
        let r = rate(password, &["Harbor Bank", "https://www.harborbank.example/login", "ava.stone@mail.example"]);
        (r.score, r.why)
    }

    #[test]
    fn weak_ones_are_weak_for_a_plain_reason() {
        for (password, reason) in [
            ("password", Why::Common),
            ("P@ssw0rd2024!", Why::Common),
            ("Sunshine1", Why::Common),
            ("iloveyou12", Why::Common),
            ("qwertyuiop", Why::Pattern),
            ("1q2w3e4r5t", Why::Pattern),
            ("aaaaaaaaaaaaaaaa", Why::Pattern),
            ("abcabcabcabc", Why::Pattern),
            ("harborbank1", Why::Own),
            ("Stone2023", Why::Own),
            ("8304917", Why::Digits),
            ("x7Kq9", Why::Short),
            ("amber-moss-river-pine", Why::FewWords),
            ("Cedar-Lake-Willow-3", Why::FewWords),
            ("amber-moss-river-pine-cove-dune-elm", Why::FewWords),
        ] {
            let (score, said) = why(password);
            assert!(score < 2, "{password}: {score}");
            assert_eq!(said, Some(reason), "{password}");
        }
    }

    #[test]
    fn good_ones_are_good_and_nothing_more_is_said() {
        for password in ["v9$Kq!2mZr7#Lw", "Tq8-vRmz-41Lp-xkWd", "correct horse battery staple wagon", "blue kettle walks 9 dogs", "ünïcödé-Zk4!pwx"] {
            let (score, said) = why(password);
            assert!(score >= 3, "{password}: {score}");
            assert_eq!(said, None);
        }
        // Neither: good enough to leave, and said as fair.
        assert_eq!(why("kq7wzp3x"), (2, None));
    }

    #[test]
    fn ten_words_of_the_short_list_are_enough_and_a_very_long_one_is_quick() {
        assert!(rate("amber-moss-river-pine-cove-dune-elm-fern-gold-ivy", &[]).score >= 2);
        let started = std::time::Instant::now();
        assert!(rate(&"aB3$kd9!".repeat(2_000), &[]).score >= 1);
        assert_eq!(rate("", &[]).score, 0);
        assert!(started.elapsed().as_secs() < 2);
    }
}
