//! Compact gram signature of one projected Agent conversation, stored as the `docs.sig` BLOB of its row.
//!
//! The Agent profile keeps no FTS5 copy of a chat: its `verify = 0` row carries a small, lossy Bloom signature of the
//! projected body instead, so the 16 MiB page cap is spent on bits, not on postings. A signature answers "may this body
//! contain the term?" with no false negatives; a false positive only costs JS one more record to read and check.
//!
//! Lanes: one Bloom bit array per gram length in [`LANES`] (`k = 1`). Bit `i` lives in byte `i >> 3`, mask
//! `1 << (i & 7)`, with `i = hash(gram) & (bits - 1)`. Layout: one header byte per lane but the last (log2 of that
//! lane's byte length), then the lanes in [`LANES`] order; the last lane is the rest. Every lane is a power of two
//! between `1 << MIN_LOG` bytes and its maximum.
//!
//! What is hashed: every window of `n` consecutive body bytes that are all ASCII graphic (0x21..=0x7E) after ASCII
//! lower-casing, in the lane for `n`. A query term is ASCII graphic with 3..=256 bytes (`pick_term`), so every window
//! of the term is graphic and, if the folded body contains the folded term as a byte substring, every window of the
//! term is a window of the body whose bit is set. Hence [`Probe::may_contain`], which tests every window of the term
//! in every lane whose gram fits in it, never misses a body that holds the term (the projection's contract makes that
//! substring test equal to the JS rule for such terms).
//!
//! Why several lengths: on varied text most false candidates are not hash collisions but chats that hold every
//! 4-gram of a word without the word ("translation" from "transfer", "consular", "relation", ...). Longer grams cut
//! those for longer terms; the trigram lane keeps 3-byte terms answerable.
//!
//! Sizing: each lane is filled at its largest size, then halved while the halved lane would have at most 1/8 of its
//! bits set. Halving ORs the upper half onto the lower half, which is exactly the lane built at half the size, because
//! `i & (bits / 2 - 1) == (i & (bits - 1)) & (bits / 2 - 1)`. A short chat keeps a few dozen bytes; a long, varied one
//! keeps the full lanes, which then saturate and make it a candidate for more terms (never fewer).
//!
//! Nothing but the bits is kept: no gram, text, hash list or JSON leaves [`sign`], whose lane buffers live on its
//! stack and are zeroed before it returns.

/// `(gram length, log2 of the largest lane in bytes)`, shortest gram first: 1 KiB + 2 KiB + 2 KiB at most.
pub(super) const LANES: [(usize, u32); 3] = [(3, 10), (4, 11), (5, 11)];
const L: usize = LANES.len();
/// log2 of the smallest lane in bytes (8 B).
const MIN_LOG: u32 = 3;
/// Stack buffer per lane while signing: the largest lane.
const BUF: usize = 1 << 11;
/// A lane is halved while the halved lane would have at most `1 / FILL_INV` of its bits set.
const FILL_INV: u32 = 8;

/// murmur3's 64-bit finalizer: a bijection whose low bits depend on every input bit.
#[inline]
fn hash(mut h: u64) -> u32 {
    h ^= h >> 33;
    h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
    h ^= h >> 33;
    h = h.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
    (h ^ (h >> 33)) as u32
}

#[inline]
fn graphic(b: u8) -> bool {
    (0x21..=0x7e).contains(&b)
}

#[inline]
fn gram(window: u64, n: usize) -> u64 {
    window & ((1u64 << (8 * n)) - 1)
}

#[inline]
fn set(lane: &mut [u8], h: u32) {
    let i = h as usize & (lane.len() * 8 - 1);
    lane[i >> 3] |= 1 << (i & 7);
}

#[inline]
fn test(lane: &[u8], h: u32) -> bool {
    let i = h as usize & (lane.len() * 8 - 1);
    lane[i >> 3] & (1 << (i & 7)) != 0
}

/// Halves `lane` (a power of two of at least `1 << MIN_LOG` bytes) while the result stays at most 1/`FILL_INV` full;
/// returns the folded prefix.
fn fold(lane: &mut [u8]) -> &[u8] {
    let mut len = lane.len();
    while len > 1 << MIN_LOG {
        let half = len / 2;
        let ones: u32 = (0..half)
            .map(|j| (lane[j] | lane[j + half]).count_ones())
            .sum();
        if ones * FILL_INV > (half * 8) as u32 {
            break;
        }
        for j in 0..half {
            lane[j] |= lane[j + half];
        }
        len = half;
    }
    &lane[..len]
}

/// The signature of a projected body (any bytes; only graphic ASCII windows count).
pub(super) fn sign(body: &[u8]) -> Vec<u8> {
    let mut bufs = [[0u8; BUF]; L];
    let (mut window, mut run) = (0u64, 0usize);
    for &b in body {
        let b = b.to_ascii_lowercase();
        if !graphic(b) {
            run = 0;
            continue;
        }
        window = window << 8 | u64::from(b);
        run += 1;
        for (buf, &(n, log)) in bufs.iter_mut().zip(&LANES) {
            if run >= n {
                set(&mut buf[..1 << log], hash(gram(window, n)));
            }
        }
    }
    let mut out = Vec::new();
    let mut lanes: [&[u8]; L] = [&[]; L];
    for ((buf, &(_, log)), lane) in bufs.iter_mut().zip(&LANES).zip(&mut lanes) {
        *lane = fold(&mut buf[..1 << log]);
    }
    for lane in &lanes[..L - 1] {
        out.push(lane.len().trailing_zeros() as u8);
    }
    for lane in lanes {
        out.extend_from_slice(lane);
    }
    // The lanes are only bits of hashes, but they are wiped like every other buffer derived from a record.
    for buf in &mut bufs {
        buf.fill(0);
    }
    std::hint::black_box(&bufs);
    out
}

/// The lanes of a well-formed signature, in [`LANES`] order, or `None` (then the row is a candidate).
fn lanes(sig: &[u8]) -> Option<[&[u8]; L]> {
    let (head, mut rest) = sig.split_at_checked(L - 1)?;
    let mut out: [&[u8]; L] = [&[]; L];
    for i in 0..L {
        let len = match head.get(i) {
            Some(&log) => {
                let log = u32::from(log);
                if !(MIN_LOG..=LANES[i].1).contains(&log) {
                    return None;
                }
                1 << log
            }
            None => rest.len(),
        };
        if !len.is_power_of_two() || !(1 << MIN_LOG..=1 << LANES[i].1).contains(&len) {
            return None;
        }
        let (lane, tail) = rest.split_at_checked(len)?;
        out[i] = lane;
        rest = tail;
    }
    Some(out)
}

/// The hashed grams of one query term, ready to test against many signatures.
pub(super) struct Probe {
    /// Per lane, the hashes of the term's distinct grams of that length (empty when the term is shorter).
    grams: [Vec<u32>; L],
    /// The term is not one the signature can answer for (not 3..=256 graphic ASCII): every row is a candidate.
    any: bool,
}

impl Probe {
    pub(super) fn new(term: &str) -> Self {
        let t: Vec<u8> = term.bytes().map(|b| b.to_ascii_lowercase()).collect();
        let any = !(3..=256).contains(&t.len()) || !t.iter().copied().all(graphic);
        let grams = LANES.map(|(n, _)| {
            let mut h: Vec<u32> = if any {
                Vec::new()
            } else {
                t.windows(n)
                    .map(|w| hash(w.iter().fold(0u64, |a, &b| a << 8 | u64::from(b))))
                    .collect()
            };
            h.sort_unstable();
            h.dedup();
            h
        });
        Self { grams, any }
    }

    /// False only if the signed body cannot contain the term. A malformed signature is a candidate.
    pub(super) fn may_contain(&self, sig: &[u8]) -> bool {
        if self.any {
            return true;
        }
        let Some(lanes) = lanes(sig) else {
            return true;
        };
        // Longest grams first: they reject the most.
        (0..L)
            .rev()
            .all(|i| self.grams[i].iter().all(|&h| test(lanes[i], h)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lcg(seed: &mut u64) -> u64 {
        *seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *seed >> 33
    }

    #[test]
    fn every_substring_of_a_body_is_a_candidate() {
        // Short and long ASCII, punctuation, mixed case, controls, non-ASCII bytes and NUL around the terms.
        let alphabet = b"aAbBzZ09_-.!\"'()[]{}*:;~ \t\n\x01\x7f";
        let mut seed = 7;
        for round in 0..300 {
            let len = [5, 40, 600, 20_000][round % 4];
            let mut body: Vec<u8> = (0..len)
                .map(|_| alphabet[lcg(&mut seed) as usize % alphabet.len()])
                .collect();
            if round % 3 == 0 {
                body.extend_from_slice("ünïcödé K İ ".as_bytes());
            }
            let sig = sign(&body);
            assert!(lanes(&sig).is_some());
            let folded = body.to_ascii_lowercase();
            for _ in 0..200 {
                let n = 3 + lcg(&mut seed) as usize % 14;
                if folded.len() < n {
                    break;
                }
                let at = lcg(&mut seed) as usize % (folded.len() - n + 1);
                let Ok(term) = std::str::from_utf8(&folded[at..at + n]) else {
                    continue;
                };
                if !term.bytes().all(graphic) {
                    continue;
                }
                assert!(Probe::new(term).may_contain(&sig), "{term:?}");
                // Upper-cased terms fold the same way.
                assert!(Probe::new(&term.to_ascii_uppercase()).may_contain(&sig));
            }
        }
    }

    #[test]
    fn grams_never_span_a_separator() {
        // The bits are those of the graphic runs alone, whatever separates them and in whatever order.
        let sig = sign(b"abc def\nghijk");
        assert_eq!(sig, sign(b"GHIJK\x00\x01def\x7f\xc3\xa9abc"));
        assert_ne!(sig, sign(b"abcdef ghijk"));
        for present in ["abc", "def", "ghi", "hij", "ghij", "ghijk", "ABC"] {
            assert!(Probe::new(present).may_contain(&sig), "{present}");
        }
    }

    #[test]
    fn lanes_fold_to_the_fill_target_and_stay_in_bounds() {
        let empty = sign(b"");
        let mut expected = vec![MIN_LOG as u8; L - 1];
        expected.resize(L - 1 + L * 8, 0);
        assert_eq!(empty, expected);
        assert!(!Probe::new("abc").may_contain(&empty));
        let short = sign(b"plan the lisbon trip");
        assert!(short.len() <= L - 1 + L * 16, "{}", short.len());
        let mut seed = 3;
        let long: Vec<u8> = (0..300_000)
            .map(|_| b"abcdefghijklmnopqrstuvwxyz0123456789"[lcg(&mut seed) as usize % 36])
            .collect();
        let full = sign(&long);
        let max: usize = LANES.iter().map(|(_, log)| 1usize << log).sum();
        assert_eq!(full.len(), L - 1 + max);
        let lanes = lanes(&full).unwrap();
        for (lane, (_, log)) in lanes.iter().zip(LANES) {
            assert_eq!(lane.len(), 1 << log);
        }
    }

    #[test]
    fn malformed_signatures_and_unsuitable_terms_are_candidates() {
        let sig = sign(b"hello world");
        assert!(!Probe::new("zzz").may_contain(&sig));
        assert!(!Probe::new("zzzzzz").may_contain(&sig));
        let head = |logs: &[u8], body: usize| -> Vec<u8> {
            logs.iter()
                .copied()
                .chain(std::iter::repeat_n(0, body))
                .collect()
        };
        for bad in [
            vec![],
            head(&[MIN_LOG as u8; L - 1], 0),
            head(&[MIN_LOG as u8; L - 1], 8 * (L - 1)),
            head(&[MIN_LOG as u8; L - 1], 8 * (L - 1) + 12),
            head(&[MIN_LOG as u8; L - 1], 8 * (L - 1) + (1 << 12)),
            head(&[2; L - 1], 40),
            head(&[11; L - 1], 6000),
        ] {
            assert!(Probe::new("zzz").may_contain(&bad), "{bad:?}");
        }
        assert!(!Probe::new("zzz").may_contain(&head(&[MIN_LOG as u8; L - 1], 8 * L)));
        for term in ["zz", "a b", "é-é", &"z".repeat(257)] {
            assert!(Probe::new(term).may_contain(&sig), "{term}");
        }
    }
}
