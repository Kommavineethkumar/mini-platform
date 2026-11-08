//! The recovery key: 256 random bits a person can write down.
//!
//! Format: Crockford base32 (no I, L, O, U, so it survives being read aloud and handwriting), 56 characters
//! in 14 groups of 4 separated by dashes:
//!
//! ```text
//! 7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1
//! ```
//!
//! The 56 characters carry 280 bits: the 256-bit key followed by a 24-bit check taken from SHA-256 of the
//! key. Any corruption, including one mistyped character, is caught with probability 1 - 2^-24
//! (a mistake in the last six characters, the check itself, is caught with certainty). Parsing is forgiving about case, dashes and spaces, and reads `O` as `0` and `I`/`L` as `1`
//! (the Crockford rule). If the check fails, `suggest_fix` tries every single-character substitution and
//! every swap of neighbours and returns a candidate only when exactly one passes; it is a suggestion to
//! show the person, never applied silently.
//!
//! A `RecoveryKey` has no `Display`, no `Clone` and a redacted `Debug`, and wipes itself on drop, so it
//! cannot reach a log by accident. Text is produced only by `to_text` (into a `Zeroizing<String>`).

use crate::error::Result;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KEY_LEN: usize = 32;
const CHECK_LEN: usize = 3;
const CHARS: usize = (KEY_LEN + CHECK_LEN) * 8 / 5; // 56
const GROUP: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RecoveryParseError {
    #[error("it has {found} characters but should have {expected}")]
    WrongLength { expected: usize, found: usize },
    #[error("character {position} is not allowed (use the digits and letters from your copy)")]
    InvalidCharacter { position: usize },
    #[error("the check at the end does not match, so one or more characters are mistyped")]
    ChecksumMismatch,
}

/// 256-bit recovery key.
pub struct RecoveryKey(Zeroizing<[u8; KEY_LEN]>);

impl std::fmt::Debug for RecoveryKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecoveryKey(<redacted>)")
    }
}

impl PartialEq for RecoveryKey {
    fn eq(&self, other: &Self) -> bool {
        self.0.ct_eq(&*other.0).into()
    }
}

fn check_bytes(key: &[u8; KEY_LEN]) -> [u8; CHECK_LEN] {
    let mut h = Sha256::new();
    h.update(b"mini.recovery.check.v1");
    h.update(key);
    let d = h.finalize();
    [d[0], d[1], d[2]]
}

fn encode(data: &[u8]) -> Zeroizing<Vec<u8>> {
    let mut out = Zeroizing::new(Vec::with_capacity(CHARS));
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in data {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(ALPHABET[((acc >> bits) & 31) as usize]);
        }
        acc &= (1 << bits) - 1;
    }
    out
}

/// Normalize to canonical alphabet characters (values 0..31).
fn normalize(input: &str) -> std::result::Result<Zeroizing<Vec<u8>>, RecoveryParseError> {
    let mut vals = Zeroizing::new(Vec::with_capacity(CHARS));
    let mut pos = 0usize;
    for c in input.chars() {
        if c == '-' || c == '_' || c.is_whitespace() {
            continue;
        }
        pos += 1;
        let u = c.to_ascii_uppercase();
        let u = match u {
            'O' => '0',
            'I' | 'L' => '1',
            x => x,
        };
        let v = ALPHABET
            .iter()
            .position(|&a| a as char == u)
            .ok_or(RecoveryParseError::InvalidCharacter { position: pos })?;
        vals.push(v as u8);
    }
    if vals.len() != CHARS {
        return Err(RecoveryParseError::WrongLength {
            expected: CHARS,
            found: vals.len(),
        });
    }
    Ok(vals)
}

fn decode(vals: &[u8]) -> Zeroizing<[u8; KEY_LEN + CHECK_LEN]> {
    let mut out = Zeroizing::new([0u8; KEY_LEN + CHECK_LEN]);
    let (mut acc, mut bits, mut n) = (0u32, 0u32, 0usize);
    for &v in vals {
        acc = (acc << 5) | v as u32;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out[n] = (acc >> bits) as u8;
            n += 1;
            acc &= (1 << bits) - 1;
        }
    }
    out
}

fn verify(vals: &[u8]) -> Option<Zeroizing<[u8; KEY_LEN]>> {
    let data = decode(vals);
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    key.copy_from_slice(&data[..KEY_LEN]);
    let ok: bool = check_bytes(&key).ct_eq(&data[KEY_LEN..]).into();
    ok.then_some(key)
}

impl RecoveryKey {
    /// A new random key from the OS generator.
    pub fn generate() -> Result<Self> {
        Ok(Self(crate::util::random::<KEY_LEN>()?))
    }

    pub fn from_bytes(bytes: [u8; KEY_LEN]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    /// Parse what a person typed or pasted.
    pub fn parse(input: &str) -> std::result::Result<Self, RecoveryParseError> {
        let vals = normalize(input)?;
        verify(&vals)
            .map(Self)
            .ok_or(RecoveryParseError::ChecksumMismatch)
    }

    /// The grouped text form, `XXXX-XXXX-…` (69 characters). This is the only way the key becomes text.
    pub fn to_text(&self) -> Zeroizing<String> {
        let mut data = Zeroizing::new([0u8; KEY_LEN + CHECK_LEN]);
        data[..KEY_LEN].copy_from_slice(&*self.0);
        data[KEY_LEN..].copy_from_slice(&check_bytes(&self.0));
        let chars = encode(&*data);
        let mut s = Zeroizing::new(String::with_capacity(CHARS + CHARS / GROUP));
        for (i, c) in chars.iter().enumerate() {
            if i > 0 && i % GROUP == 0 {
                s.push('-');
            }
            s.push(*c as char);
        }
        s
    }

    /// The key-encryption key for the recovery slot. A hash with a domain tag, so the raw recovery key is
    /// never used directly as a cipher key.
    pub(crate) fn kek(&self) -> Zeroizing<[u8; 32]> {
        let mut h = Sha256::new();
        h.update(b"mini.seal.recovery.kek.v1");
        h.update(self.0.as_slice());
        Zeroizing::new(h.finalize().into())
    }

    /// The key for a `.minibackup` sealed with this recovery key: a domain-tagged hash of the key and the
    /// backup's random salt, so two backups never share a key and the raw key is never a cipher key.
    pub(crate) fn backup_key(&self, salt: &[u8]) -> Zeroizing<[u8; 32]> {
        let mut h = Sha256::new();
        h.update(b"mini.backup.recovery.v1");
        h.update((salt.len() as u32).to_le_bytes());
        h.update(salt);
        h.update(self.0.as_slice());
        Zeroizing::new(h.finalize().into())
    }

    /// A short public identifier, `8F2A-61C0`, to match a printed sheet to the keyring. It is 32 bits of a
    /// hash of the key: enough to tell sheets apart, useless for guessing the key.
    pub fn fingerprint(&self) -> String {
        let mut h = Sha256::new();
        h.update(b"mini.recovery.fingerprint.v1");
        h.update(self.0.as_slice());
        let d = h.finalize();
        let hex = crate::util::hex(&d[..4]).to_ascii_uppercase();
        format!("{}-{}", &hex[..4], &hex[4..])
    }
}

/// When `input` is well-formed but fails its check, try to repair it: every single-character substitution
/// and every swap of two neighbours. Returns the corrected text only if exactly one candidate passes.
/// Show it to the person to confirm; never unlock with it unprompted.
pub fn suggest_fix(input: &str) -> Option<Zeroizing<String>> {
    let vals = normalize(input).ok()?;
    if verify(&vals).is_some() {
        return None;
    }
    let mut found: Option<Zeroizing<Vec<u8>>> = None;
    let mut hits = 0;
    let mut try_candidate = |cand: &[u8]| {
        if verify(cand).is_some() {
            hits += 1;
            found = Some(Zeroizing::new(cand.to_vec()));
        }
    };
    let mut cand = Zeroizing::new(vals.to_vec());
    for i in 0..CHARS {
        let orig = cand[i];
        for v in 0..32u8 {
            if v != orig {
                cand[i] = v;
                try_candidate(&cand);
            }
        }
        cand[i] = orig;
    }
    for i in 0..CHARS - 1 {
        if cand[i] != cand[i + 1] {
            cand.swap(i, i + 1);
            try_candidate(&cand);
            cand.swap(i, i + 1);
        }
    }
    if hits != 1 {
        return None;
    }
    let vals = found?;
    let data = decode(&vals);
    let mut key = [0u8; KEY_LEN];
    key.copy_from_slice(&data[..KEY_LEN]);
    let rk = RecoveryKey::from_bytes(key);
    Some(rk.to_text())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> RecoveryKey {
        RecoveryKey::from_bytes(core::array::from_fn(|i| (i * 7 + 3) as u8))
    }

    #[test]
    fn text_shape_and_round_trip() {
        let k = key();
        let t = k.to_text();
        assert_eq!(t.len(), 56 + 13);
        assert_eq!(t.split('-').count(), 14);
        assert!(t.split('-').all(|g| g.len() == 4));
        assert!(t.chars().all(|c| c == '-' || ALPHABET.contains(&(c as u8))));
        assert!(RecoveryKey::parse(&t).unwrap() == k);
        // random keys round trip too
        for _ in 0..50 {
            let k = RecoveryKey::generate().unwrap();
            assert!(RecoveryKey::parse(&k.to_text()).unwrap() == k);
        }
    }

    #[test]
    fn parse_is_forgiving_about_formatting() {
        let k = key();
        let t = k.to_text();
        let sloppy = t.to_ascii_lowercase().replace('-', " ");
        assert!(RecoveryKey::parse(&sloppy).unwrap() == k);
        assert!(RecoveryKey::parse(&format!("  {}\n", t.replace('-', ""))).unwrap() == k);
        // ambiguous letters read per Crockford: O is 0, I and L are 1
        let swapped: String = t
            .chars()
            .map(|c| match c {
                '0' => 'O',
                '1' => 'l',
                c => c,
            })
            .collect();
        assert!(RecoveryKey::parse(&swapped).unwrap() == k);
    }

    #[test]
    fn detects_every_single_character_typo() {
        let k = key();
        let t = k.to_text().to_string();
        let idx: Vec<usize> = t
            .char_indices()
            .filter(|(_, c)| *c != '-')
            .map(|(i, _)| i)
            .collect();
        for &i in &idx {
            for &r in ALPHABET.iter() {
                if r as char == t.as_bytes()[i] as char {
                    continue;
                }
                let mut b = t.clone().into_bytes();
                b[i] = r;
                let s = String::from_utf8(b).unwrap();
                assert_eq!(
                    RecoveryKey::parse(&s).unwrap_err(),
                    RecoveryParseError::ChecksumMismatch,
                    "{i} {}",
                    r as char
                );
            }
        }
    }

    #[test]
    fn reports_length_and_invalid_characters() {
        let t = key().to_text().to_string();
        assert_eq!(
            RecoveryKey::parse(&t[..t.len() - 1]).unwrap_err(),
            RecoveryParseError::WrongLength {
                expected: 56,
                found: 55
            }
        );
        assert_eq!(
            RecoveryKey::parse("").unwrap_err(),
            RecoveryParseError::WrongLength {
                expected: 56,
                found: 0
            }
        );
        let bad = format!("U{}", &t[1..]); // U is not in the alphabet
        assert_eq!(
            RecoveryKey::parse(&bad).unwrap_err(),
            RecoveryParseError::InvalidCharacter { position: 1 }
        );
        let bad = format!("{}!", &t[..t.len() - 1]);
        assert_eq!(
            RecoveryKey::parse(&bad).unwrap_err(),
            RecoveryParseError::InvalidCharacter { position: 56 }
        );
        // the error text never contains the offending key material
        assert!(!RecoveryParseError::ChecksumMismatch
            .to_string()
            .contains(&t[..4]));
    }

    #[test]
    fn suggests_a_fix_for_one_typo_or_a_swap() {
        let k = key();
        let t = k.to_text().to_string();
        // substitution
        let mut b = t.clone().into_bytes();
        b[10] = if b[10] == b'A' { b'B' } else { b'A' };
        let fixed = suggest_fix(std::str::from_utf8(&b).unwrap()).expect("suggestion");
        assert_eq!(&*fixed, &t);
        // adjacent swap
        let mut b = t.clone().into_bytes();
        let i = (0..b.len() - 1)
            .find(|&i| b[i] != b'-' && b[i + 1] != b'-' && b[i] != b[i + 1])
            .unwrap();
        b.swap(i, i + 1);
        assert_eq!(&*suggest_fix(std::str::from_utf8(&b).unwrap()).unwrap(), &t);
        // a valid key needs no fix; two typos get no (wrong) suggestion
        assert!(suggest_fix(&t).is_none());
        let mut b = t.clone().into_bytes();
        b[0] = if b[0] == b'A' { b'B' } else { b'A' };
        b[30] = if b[30] == b'A' { b'B' } else { b'A' };
        assert!(suggest_fix(std::str::from_utf8(&b).unwrap()).is_none());
    }

    #[test]
    fn debug_is_redacted_and_fingerprint_is_stable() {
        let k = key();
        assert_eq!(format!("{k:?}"), "RecoveryKey(<redacted>)");
        let f = k.fingerprint();
        assert_eq!(f.len(), 9);
        assert_eq!(f, key().fingerprint());
        assert_ne!(f, RecoveryKey::from_bytes([1; 32]).fingerprint());
        assert!(!k.to_text().contains(&f));
    }

    #[test]
    fn kek_is_not_the_raw_key() {
        let k = RecoveryKey::from_bytes([5; 32]);
        assert_ne!(&*k.kek(), &[5u8; 32]);
        assert_eq!(&*k.kek(), &*RecoveryKey::from_bytes([5; 32]).kek());
    }
}
