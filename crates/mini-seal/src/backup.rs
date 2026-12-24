//! The `.minibackup` container (docs/design/data-protection.md § 9, DP8): a person's own data, sealed with a
//! key derived from a passphrase they choose or from their recovery key, so it can be restored on another
//! computer that has none of this computer's keys.
//!
//! This module is only the container. It does not know what is inside (the host puts a JSON document in it)
//! and has no SQLite, HTTP or host types.
//!
//! ```text
//! "MINIBACKUP\n"                       11 bytes, never encrypted
//! u32 big-endian header length         at most 4096
//! header JSON                          authenticated as part of every frame
//! frames, in order                     u32 big-endian length, then nonce (24) ‖ ciphertext ‖ tag (16)
//! ```
//!
//! * The header says `format`, `version` (1), `createdAt`, `wrap` (`passphrase` or `recovery`), the Argon2id
//!   parameters and salt (passphrase), the recovery key's public fingerprint (recovery), the chunk size and
//!   the producing app. It holds no secret.
//! * The plaintext is cut into chunks of at most 1 MiB; each is one XChaCha20-Poly1305 frame with a random
//!   nonce. Associated data = SHA-256 of the header ‖ frame index (u64) ‖ final flag, so frames cannot be
//!   reordered, dropped from the end, appended to or moved to another backup, and the header cannot be edited.
//! * A newer `version` is refused with its own error. An unfinished file (no final frame) is `BadBackup`.
//! * Wrong secret and tampering look the same on the first frame (`BackupOpenFailed`); later frames that fail
//!   are reported as damage. No error ever carries a key, a passphrase or plaintext.
//! * [`StandingKey`] is for backups made with nobody there to type the secret: the key of one salt, derived once and
//!   kept by the host in its own sealed store. The secret itself is not kept, and the key does not lead back to it.
//! * Passphrases are NFKC-normalised and at least `MIN_PASSPHRASE_CHARS` long when sealing; keys and
//!   plaintext buffers are wiped on drop.

use crate::error::{Result, SealError};
use crate::kdf::{check_new_passphrase, derive, Argon2Params};
use crate::recovery::RecoveryKey;
use crate::util::{b64, now_ms, random, unb64};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub const MAGIC: &[u8; 11] = b"MINIBACKUP\n";
pub const FORMAT: &str = "mini-backup";
pub const VERSION: u32 = 1;
pub const CHUNK: usize = 1 << 20;
const MAX_HEADER: usize = 4096;
/// A restore refuses more plaintext than this (a corrupt length cannot make Mini allocate gigabytes).
pub const MAX_PLAINTEXT: usize = 1 << 31;
const NONCE: usize = 24;
const TAG: usize = 16;
const SALT: usize = 16;

/// What seals or opens a backup.
pub enum BackupSecret<'a> {
    Passphrase(&'a str),
    Recovery(&'a RecoveryKey),
    /// A key derived earlier from one of the two above; the file opens with that secret like any other.
    Standing(&'a StandingKey),
}

/// The key of many backups, derived once from a passphrase or a recovery key, so a host can make backups on its own
/// without keeping either.
///
/// Every file sealed with it has the same salt and so the same cipher key. That is sound here: each frame has its own
/// random 192-bit nonce, and its associated data starts with the hash of a header that holds the time the file was made.
/// Whoever gets this key can open those files and nothing else: it is not the recovery key (which also opens the keyring)
/// and not the passphrase (which a person may use elsewhere), and neither can be worked out from it, except by guessing a
/// passphrase through Argon2id as with the file itself.
pub struct StandingKey {
    salt: [u8; SALT],
    /// `Some` for a passphrase, `None` for a recovery key.
    kdf: Option<Argon2Params>,
    recovery_fingerprint: Option<String>,
    key: Zeroizing<[u8; 32]>,
}

#[derive(Serialize, Deserialize)]
struct StandingDoc {
    v: u32,
    salt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kdf: Option<Argon2Params>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recovery_fingerprint: Option<String>,
    key: String,
}

impl Drop for StandingDoc {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.key);
    }
}

impl StandingKey {
    /// Derive the key from `secret` under a new random salt. Blocking for a passphrase (Argon2id).
    pub fn new(secret: &BackupSecret<'_>, kdf: Argon2Params) -> Result<Self> {
        let salt = *random::<SALT>()?;
        let (kdf, recovery_fingerprint) = match secret {
            BackupSecret::Passphrase(p) => {
                check_new_passphrase(p)?;
                (Some(kdf), None)
            }
            BackupSecret::Recovery(k) => (None, Some(k.fingerprint())),
            BackupSecret::Standing(_) => return Err(SealError::Crypto("a standing key comes from a passphrase or a recovery key")),
        };
        let key = key_for(secret, &salt, kdf.as_ref())?;
        Ok(Self { salt, kdf, recovery_fingerprint, key })
    }

    /// `passphrase` or `recovery`: what a person opens the files with.
    pub fn wrap(&self) -> &'static str {
        if self.kdf.is_some() { "passphrase" } else { "recovery" }
    }

    /// For a recovery key: its public fingerprint, to notice that the person has another one since.
    pub fn recovery_fingerprint(&self) -> Option<&str> {
        self.recovery_fingerprint.as_deref()
    }

    /// The key as text for a sealed store. It opens every backup made with it: never log it, show it or put it in a file.
    pub fn to_secret_text(&self) -> Result<Zeroizing<String>> {
        let doc = StandingDoc { v: 1, salt: b64(&self.salt), kdf: self.kdf, recovery_fingerprint: self.recovery_fingerprint.clone(), key: b64(&self.key[..]) };
        serde_json::to_string(&doc).map(Zeroizing::new).map_err(|_| SealError::Crypto("could not encode the backup key"))
    }

    pub fn from_secret_text(text: &str) -> Result<Self> {
        let bad = || SealError::Crypto("the kept backup key cannot be read");
        let doc: StandingDoc = serde_json::from_str(text).map_err(|_| bad())?;
        let salt = unb64(&doc.salt).and_then(|s| <[u8; SALT]>::try_from(s.as_slice()).ok()).ok_or_else(bad)?;
        let raw = unb64(&doc.key).map(Zeroizing::new).ok_or_else(bad)?;
        let key = Zeroizing::new(<[u8; 32]>::try_from(raw.as_slice()).map_err(|_| bad())?);
        if doc.v != 1 || doc.kdf.is_some() == doc.recovery_fingerprint.is_some() {
            return Err(bad());
        }
        let kdf = doc.kdf.map(|k| Argon2Params::from_file(k.m_kib, k.t, k.p)).transpose()?;
        Ok(Self { salt, kdf, recovery_fingerprint: doc.recovery_fingerprint.clone(), key })
    }
}

impl std::fmt::Debug for StandingKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StandingKey").field("wrap", &self.wrap()).finish_non_exhaustive()
    }
}

/// The public, unauthenticated-until-opened facts in the header. Safe to show before asking for the secret.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub version: u32,
    pub created_at: u64,
    /// `passphrase` or `recovery`.
    pub wrap: String,
    /// Recovery wrap only: the public fingerprint of the recovery key that seals it (`8F2A-61C0`).
    pub recovery_fingerprint: Option<String>,
    pub producer: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Header {
    format: String,
    version: u32,
    created_at: u64,
    wrap: String,
    cipher: String,
    chunk: u32,
    producer: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kdf: Option<KdfDoc>,
    salt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recovery_fingerprint: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct KdfDoc {
    alg: String,
    m: u32,
    t: u32,
    p: u32,
}

/// Options for `seal`.
pub struct SealOptions<'a> {
    /// Shown in the header (`mini 0.3.0`). No personal data.
    pub producer: &'a str,
    /// Argon2id settings for a passphrase backup.
    pub kdf: Argon2Params,
}

impl<'a> SealOptions<'a> {
    pub fn new(producer: &'a str) -> Self {
        Self { producer, kdf: Argon2Params::recommended() }
    }
}

fn key_for(secret: &BackupSecret<'_>, salt: &[u8], kdf: Option<&Argon2Params>) -> Result<Zeroizing<[u8; 32]>> {
    match secret {
        BackupSecret::Passphrase(p) => derive(p, salt, kdf.ok_or(SealError::BadKdf)?),
        BackupSecret::Recovery(k) => Ok(k.backup_key(salt)),
        // It is the key of one salt; for any other salt it is the wrong secret.
        BackupSecret::Standing(k) if k.salt == salt && k.kdf.as_ref() == kdf => Ok(k.key.clone()),
        BackupSecret::Standing(_) => Err(SealError::BackupOpenFailed),
    }
}

fn frame_aad(header_hash: &[u8; 32], index: u64, last: bool) -> Vec<u8> {
    let mut a = Vec::with_capacity(32 + 9);
    a.extend_from_slice(header_hash);
    a.extend_from_slice(&index.to_be_bytes());
    a.push(last as u8);
    a
}

/// Seal `plain` into a `.minibackup`. Blocking for a passphrase (Argon2id).
pub fn seal(plain: &[u8], secret: &BackupSecret<'_>, opts: &SealOptions<'_>) -> Result<Vec<u8>> {
    if plain.len() > MAX_PLAINTEXT {
        return Err(SealError::BadBackup("the data is too large for one backup"));
    }
    let mut salt = random::<SALT>()?;
    let kdf_doc = |k: &Argon2Params| KdfDoc { alg: "argon2id".into(), m: k.m_kib, t: k.t, p: k.p };
    let (wrap, kdf, fp, params) = match secret {
        BackupSecret::Passphrase(p) => {
            check_new_passphrase(p)?;
            ("passphrase", Some(kdf_doc(&opts.kdf)), None, Some(opts.kdf))
        }
        BackupSecret::Recovery(k) => ("recovery", None, Some(k.fingerprint()), None),
        BackupSecret::Standing(k) => {
            *salt = k.salt;
            (k.wrap(), k.kdf.as_ref().map(kdf_doc), k.recovery_fingerprint.clone(), k.kdf)
        }
    };
    let header = Header {
        format: FORMAT.into(),
        version: VERSION,
        created_at: now_ms(),
        wrap: wrap.into(),
        cipher: "xchacha20poly1305".into(),
        chunk: CHUNK as u32,
        producer: opts.producer.chars().take(60).collect(),
        kdf,
        salt: b64(&salt[..]),
        recovery_fingerprint: fp,
    };
    let hbytes = serde_json::to_vec(&header).map_err(|_| SealError::Crypto("could not encode the backup header"))?;
    if hbytes.len() > MAX_HEADER {
        return Err(SealError::BadBackup("header too large"));
    }
    let key = key_for(secret, &salt[..], params.as_ref())?;
    let cipher = XChaCha20Poly1305::new_from_slice(&key[..]).map_err(|_| SealError::Crypto("bad key length"))?;
    let hash: [u8; 32] = Sha256::digest(&hbytes).into();

    let mut out = Vec::with_capacity(MAGIC.len() + 4 + hbytes.len() + plain.len() + plain.len() / CHUNK * 44 + 64);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(hbytes.len() as u32).to_be_bytes());
    out.extend_from_slice(&hbytes);
    let chunks: Vec<&[u8]> = if plain.is_empty() { vec![&[][..]] } else { plain.chunks(CHUNK).collect() };
    let n = chunks.len();
    for (i, c) in chunks.into_iter().enumerate() {
        let nonce = random::<NONCE>()?;
        let ct = cipher
            .encrypt(&XNonce::from(*nonce), Payload { msg: c, aad: &frame_aad(&hash, i as u64, i + 1 == n) })
            .map_err(|_| SealError::Crypto("could not encrypt"))?;
        out.extend_from_slice(&((NONCE + ct.len()) as u32).to_be_bytes());
        out.extend_from_slice(&nonce[..]);
        out.extend_from_slice(&ct);
    }
    Ok(out)
}

struct Parsed<'a> {
    header: Header,
    hbytes: &'a [u8],
    frames: &'a [u8],
}

fn parse(bytes: &[u8]) -> Result<Parsed<'_>> {
    if bytes.len() < MAGIC.len() + 4 || &bytes[..MAGIC.len()] != MAGIC {
        return Err(SealError::BadBackup("this is not a Mini backup file"));
    }
    let l = u32::from_be_bytes(bytes[MAGIC.len()..MAGIC.len() + 4].try_into().expect("4 bytes")) as usize;
    let start = MAGIC.len() + 4;
    if l == 0 || l > MAX_HEADER || bytes.len() < start + l {
        return Err(SealError::BadBackup("the header is missing or cut short"));
    }
    let hbytes = &bytes[start..start + l];
    let header: Header = serde_json::from_slice(hbytes).map_err(|_| SealError::BadBackup("the header cannot be read"))?;
    if header.format != FORMAT {
        return Err(SealError::BadBackup("this is not a Mini backup file"));
    }
    if header.version > VERSION {
        return Err(SealError::BackupTooNew { found: header.version });
    }
    if header.version == 0 || header.cipher != "xchacha20poly1305" || header.chunk as usize != CHUNK {
        return Err(SealError::BadBackup("unsupported settings"));
    }
    Ok(Parsed { header, hbytes, frames: &bytes[start + l..] })
}

/// The header facts, without a secret. Errors are the same as `open` for a file that is not a backup or is too new.
pub fn inspect(bytes: &[u8]) -> Result<BackupInfo> {
    let p = parse(bytes)?;
    Ok(BackupInfo {
        version: p.header.version,
        created_at: p.header.created_at,
        wrap: p.header.wrap.clone(),
        recovery_fingerprint: p.header.recovery_fingerprint.clone(),
        producer: p.header.producer.clone(),
    })
}

/// Open a backup and return the plaintext. Blocking for a passphrase backup (Argon2id).
pub fn open(bytes: &[u8], secret: &BackupSecret<'_>) -> Result<Zeroizing<Vec<u8>>> {
    let p = parse(bytes)?;
    let salt = unb64(&p.header.salt).filter(|s| s.len() >= 8 && s.len() <= 64).ok_or(SealError::BadBackup("the header cannot be read"))?;
    // The secret must be the kind the backup was sealed with.
    let key = match (p.header.wrap.as_str(), secret) {
        ("passphrase", BackupSecret::Passphrase(_) | BackupSecret::Standing(_)) => {
            let k = p.header.kdf.as_ref().filter(|k| k.alg == "argon2id").ok_or(SealError::BadBackup("the header cannot be read"))?;
            let params = Argon2Params::from_file(k.m, k.t, k.p)?;
            key_for(secret, &salt, Some(&params))?
        }
        ("recovery", BackupSecret::Recovery(_) | BackupSecret::Standing(_)) => key_for(secret, &salt, None)?,
        ("passphrase" | "recovery", _) => return Err(SealError::BackupOpenFailed),
        _ => return Err(SealError::BadBackup("unsupported settings")),
    };
    let cipher = XChaCha20Poly1305::new_from_slice(&key[..]).map_err(|_| SealError::Crypto("bad key length"))?;
    let hash: [u8; 32] = Sha256::digest(p.hbytes).into();

    let mut out = Zeroizing::new(Vec::new());
    let mut rest = p.frames;
    let mut index = 0u64;
    loop {
        if rest.len() < 4 {
            return Err(SealError::BadBackup("the file is cut short"));
        }
        let l = u32::from_be_bytes(rest[..4].try_into().expect("4 bytes")) as usize;
        if !(NONCE + TAG..=NONCE + TAG + CHUNK).contains(&l) || rest.len() < 4 + l {
            return Err(SealError::BadBackup("the file is cut short"));
        }
        let frame = &rest[4..4 + l];
        let after = &rest[4 + l..];
        let last = after.is_empty();
        let nonce: [u8; NONCE] = frame[..NONCE].try_into().expect("24 bytes");
        let plain = cipher.decrypt(&XNonce::from(nonce), Payload { msg: &frame[NONCE..], aad: &frame_aad(&hash, index, last) });
        match plain {
            Ok(pt) => {
                let pt = Zeroizing::new(pt);
                if out.len() + pt.len() > MAX_PLAINTEXT {
                    return Err(SealError::BadBackup("the data is too large"));
                }
                out.extend_from_slice(&pt);
            }
            // A bad first frame is most likely a wrong secret; later ones are damage or a cut file (the final
            // flag is part of the associated data, so a truncated file fails on its new last frame).
            Err(_) if index == 0 => return Err(SealError::BackupOpenFailed),
            Err(_) => return Err(SealError::BadBackup("the file is damaged or cut short")),
        }
        if last {
            return Ok(out);
        }
        rest = after;
        index += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fast() -> SealOptions<'static> {
        SealOptions { producer: "mini test", kdf: Argon2Params::insecure_for_tests() }
    }
    const CANARY: &str = "CANARY-backup-9d41-secret-text";

    #[test]
    fn passphrase_round_trip_and_the_file_holds_no_plaintext() {
        let plain = format!("{{\"note\":\"{CANARY}\"}}");
        let f = seal(plain.as_bytes(), &BackupSecret::Passphrase("correct horse battery"), &fast()).unwrap();
        assert!(!f.windows(CANARY.len()).any(|w| w == CANARY.as_bytes()));
        assert!(f.starts_with(MAGIC));
        let info = inspect(&f).unwrap();
        assert_eq!((info.version, info.wrap.as_str()), (1, "passphrase"));
        assert_eq!(&**open(&f, &BackupSecret::Passphrase("correct horse battery")).unwrap(), plain.as_bytes());
    }

    #[test]
    fn recovery_key_round_trip_names_the_key_and_a_new_machine_needs_only_the_text() {
        let key = RecoveryKey::generate().unwrap();
        let f = seal(b"hello", &BackupSecret::Recovery(&key), &fast()).unwrap();
        let info = inspect(&f).unwrap();
        assert_eq!(info.recovery_fingerprint.as_deref(), Some(key.fingerprint().as_str()));
        // "Another machine": the key is typed from the printed sheet.
        let typed = RecoveryKey::parse(&key.to_text()).unwrap();
        assert_eq!(&**open(&f, &BackupSecret::Recovery(&typed)).unwrap(), b"hello");
        let other = RecoveryKey::generate().unwrap();
        assert!(matches!(open(&f, &BackupSecret::Recovery(&other)), Err(SealError::BackupOpenFailed)));
    }

    #[test]
    fn wrong_secret_and_wrong_kind_of_secret_fail_the_same_way() {
        let f = seal(b"x", &BackupSecret::Passphrase("correct horse battery"), &fast()).unwrap();
        assert!(matches!(open(&f, &BackupSecret::Passphrase("correct horse batterz")), Err(SealError::BackupOpenFailed)));
        let k = RecoveryKey::generate().unwrap();
        assert!(matches!(open(&f, &BackupSecret::Recovery(&k)), Err(SealError::BackupOpenFailed)));
    }

    #[test]
    fn integrity_any_flipped_byte_truncation_extension_and_reordering_are_refused() {
        let big: Vec<u8> = (0..(CHUNK * 2 + 100)).map(|i| (i % 251) as u8).collect();
        let s = BackupSecret::Passphrase("correct horse battery");
        let f = seal(&big, &s, &fast()).unwrap();
        assert_eq!(&**open(&f, &s).unwrap(), &big[..]);
        // flip a byte in the header, the first frame, a middle frame, and the last frame
        let start = MAGIC.len() + 4;
        let hl = u32::from_be_bytes(f[MAGIC.len()..start].try_into().unwrap()) as usize;
        for at in [start + 10, start + hl + 30, start + hl + 4 + CHUNK + 50, f.len() - 5] {
            let mut g = f.clone();
            g[at] ^= 1;
            assert!(open(&g, &s).is_err(), "flip at {at} must fail");
        }
        // truncated at a frame boundary: the new last frame lacks the final flag
        let first_len = 4 + u32::from_be_bytes(f[start + hl..start + hl + 4].try_into().unwrap()) as usize;
        assert!(open(&f[..start + hl + first_len], &s).is_err());
        assert!(open(&f[..f.len() - 1], &s).is_err());
        // extension
        let mut g = f.clone();
        g.extend_from_slice(&[0, 0, 0, 0]);
        assert!(open(&g, &s).is_err());
        // two frames swapped
        let l1 = u32::from_be_bytes(f[start + hl..start + hl + 4].try_into().unwrap()) as usize;
        let a = start + hl;
        let b = a + 4 + l1;
        let l2 = u32::from_be_bytes(f[b..b + 4].try_into().unwrap()) as usize;
        let mut sw = f[..a].to_vec();
        sw.extend_from_slice(&f[b..b + 4 + l2]);
        sw.extend_from_slice(&f[a..b]);
        sw.extend_from_slice(&f[b + 4 + l2..]);
        assert!(open(&sw, &s).is_err());
    }

    #[test]
    fn not_a_backup_and_a_newer_format_are_told_apart() {
        assert!(matches!(inspect(b"hello"), Err(SealError::BadBackup(_))));
        assert!(matches!(inspect(b"MINIBACKUP\n\0\0\0\x02{}"), Err(SealError::BadBackup(_))));
        let s = BackupSecret::Passphrase("correct horse battery");
        let f = seal(b"x", &s, &fast()).unwrap();
        let start = MAGIC.len() + 4;
        let hl = u32::from_be_bytes(f[MAGIC.len()..start].try_into().unwrap()) as usize;
        let h = String::from_utf8(f[start..start + hl].to_vec()).unwrap().replace("\"version\":1", "\"version\":9");
        let mut g = MAGIC.to_vec();
        g.extend_from_slice(&(h.len() as u32).to_be_bytes());
        g.extend_from_slice(h.as_bytes());
        g.extend_from_slice(&f[start + hl..]);
        assert!(matches!(inspect(&g), Err(SealError::BackupTooNew { found: 9 })));
        assert!(matches!(open(&g, &s), Err(SealError::BackupTooNew { found: 9 })));
    }

    #[test]
    fn files_made_with_a_standing_key_open_with_the_secret_it_came_from() {
        let phrase = "correct horse battery";
        let rk = RecoveryKey::generate().unwrap();
        for (secret, wrap) in [(BackupSecret::Passphrase(phrase), "passphrase"), (BackupSecret::Recovery(&rk), "recovery")] {
            let made = StandingKey::new(&secret, Argon2Params::insecure_for_tests()).unwrap();
            // Kept and read back, as the host does between two backups.
            let key = StandingKey::from_secret_text(&made.to_secret_text().unwrap()).unwrap();
            assert_eq!(key.wrap(), wrap);
            let s = BackupSecret::Standing(&key);
            let (a, b) = (seal(b"one", &s, &fast()).unwrap(), seal(b"two", &s, &fast()).unwrap());
            assert_eq!(inspect(&a).unwrap().wrap, wrap);
            assert_eq!(inspect(&a).unwrap().recovery_fingerprint.as_deref(), key.recovery_fingerprint());
            assert_eq!(&**open(&a, &secret).unwrap(), b"one", "the person's own secret opens it");
            assert_eq!(&**open(&b, &s).unwrap(), b"two");
            // Another file, even from the same secret, has another salt.
            let own = seal(b"x", &secret, &fast()).unwrap();
            assert!(matches!(open(&own, &s), Err(SealError::BackupOpenFailed)));
            let other = StandingKey::new(&secret, Argon2Params::insecure_for_tests()).unwrap();
            assert!(matches!(open(&a, &BackupSecret::Standing(&other)), Err(SealError::BackupOpenFailed)));
        }
        assert!(matches!(StandingKey::new(&BackupSecret::Passphrase("short"), Argon2Params::insecure_for_tests()), Err(SealError::PassphraseTooShort { .. })));
    }

    #[test]
    fn a_standing_key_holds_neither_secret_and_does_not_print_itself() {
        let rk = RecoveryKey::generate().unwrap();
        let key = StandingKey::new(&BackupSecret::Recovery(&rk), Argon2Params::insecure_for_tests()).unwrap();
        let text = key.to_secret_text().unwrap();
        assert!(!text.contains(&*rk.to_text()) && !text.contains(&rk.to_text().replace('-', "")));
        let doc: StandingDoc = serde_json::from_str(&text).unwrap();
        assert!(!format!("{key:?}").contains(&doc.key));
        for bad in ["", "{}", &text.replace("\"v\":1", "\"v\":2"), &text.replace(&doc.key, "AAAA")] {
            assert!(StandingKey::from_secret_text(bad).is_err());
        }
    }

    #[test]
    fn empty_data_works_and_short_passphrases_are_refused() {
        let s = BackupSecret::Passphrase("correct horse battery");
        let f = seal(b"", &s, &fast()).unwrap();
        assert!(open(&f, &s).unwrap().is_empty());
        assert!(matches!(seal(b"x", &BackupSecret::Passphrase("short"), &fast()), Err(SealError::PassphraseTooShort { .. })));
    }

    #[test]
    fn errors_never_contain_the_secret() {
        let pass = "very-secret-passphrase-123";
        let f = seal(b"x", &BackupSecret::Passphrase(pass), &fast()).unwrap();
        let e = open(&f, &BackupSecret::Passphrase("another-wrong-passphrase")).unwrap_err();
        for s in [e.to_string(), format!("{e:?}")] {
            assert!(!s.contains("another-wrong") && !s.contains(pass));
        }
        let key = RecoveryKey::generate().unwrap();
        let txt = key.to_text().to_string();
        let f = seal(b"x", &BackupSecret::Recovery(&key), &fast()).unwrap();
        assert!(!String::from_utf8_lossy(&f).contains(&txt));
    }
}
