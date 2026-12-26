//! The versioned envelope around a sealed value.
//!
//! Binary form (what `seal_bytes` returns):
//!
//! ```text
//! offset  size  field
//!      0     2  magic "MS"
//!      2     1  format version (1)
//!      3     4  key id, big endian (which data key sealed it; lets a store hold old and new keys during rotation)
//!      7    24  XChaCha20 nonce, random per value
//!     31     n  ciphertext, then the 16-byte Poly1305 tag
//! ```
//!
//! Text form, for SQLite TEXT columns (docs/design/data-protection.md § 4): `mini-seal:1:<kid>:<base64>`
//! where the base64 covers `nonce ‖ ciphertext ‖ tag`. Both forms carry the same header values and use the
//! same associated data, so they convert into each other without re-encrypting.

use crate::error::{Result, SealError};
use crate::util::{b64, unb64, valid_b64_decoded_len};

pub const MAGIC: [u8; 2] = *b"MS";
pub const VERSION: u8 = 1;
pub const TEXT_PREFIX: &str = "mini-seal:";
pub const NONCE_LEN: usize = 24;
pub const TAG_LEN: usize = 16;
pub(crate) const HEADER_LEN: usize = 7;

/// Identifies a data key within a store. Starts at 1; rotation adds 1.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize, serde::Deserialize,
)]
#[serde(transparent)]
pub struct KeyId(pub u32);

impl std::fmt::Display for KeyId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

/// A parsed envelope. Holds ciphertext only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    pub version: u8,
    pub kid: KeyId,
    pub nonce: [u8; NONCE_LEN],
    /// Ciphertext followed by the tag.
    pub body: Vec<u8>,
}

/// What a stored string is. Used to find unsealed legacy values and to route reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Classification {
    /// No `mini-seal:` prefix: a legacy plaintext value (still readable, per the migration rules).
    Plain,
    /// A well-formed envelope header.
    Sealed { version: u8, kid: KeyId },
    /// Starts with `mini-seal:` but is not a well-formed envelope.
    Damaged,
}

impl Envelope {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(HEADER_LEN + NONCE_LEN + self.body.len());
        out.extend_from_slice(&MAGIC);
        out.push(self.version);
        out.extend_from_slice(&self.kid.0.to_be_bytes());
        out.extend_from_slice(&self.nonce);
        out.extend_from_slice(&self.body);
        out
    }

    /// Borrowed binary header parser for zero-copy `open_bytes`.
    pub(crate) fn parse_bytes_parts(b: &[u8]) -> Result<(u8, KeyId, [u8; NONCE_LEN], &[u8])> {
        if b.len() < 2 || b[..2] != MAGIC {
            return Err(SealError::NotSealed);
        }
        if b.len() < HEADER_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let version = b[2];
        if version != VERSION {
            return Err(SealError::UnsupportedVersion { found: version });
        }
        if b.len() < HEADER_LEN + NONCE_LEN + TAG_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let kid = KeyId(u32::from_be_bytes([b[3], b[4], b[5], b[6]]));
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&b[HEADER_LEN..HEADER_LEN + NONCE_LEN]);
        Ok((version, kid, nonce, &b[HEADER_LEN + NONCE_LEN..]))
    }

    pub fn from_bytes(b: &[u8]) -> Result<Self> {
        let (version, kid, nonce, body) = Self::parse_bytes_parts(b)?;
        Ok(Self {
            version,
            kid,
            nonce,
            body: body.to_vec(),
        })
    }

    pub fn to_text(&self) -> String {
        let mut payload = Vec::with_capacity(NONCE_LEN + self.body.len());
        payload.extend_from_slice(&self.nonce);
        payload.extend_from_slice(&self.body);
        format!(
            "{TEXT_PREFIX}{}:{}:{}",
            self.version,
            self.kid.0,
            b64(&payload)
        )
    }

    /// Parse the `mini-seal:<version>:<kid>:<b64>` header without base64-decoding the payload.
    pub(crate) fn parse_text_header(s: &str) -> Result<(u8, KeyId, &str)> {
        let rest = s.strip_prefix(TEXT_PREFIX).ok_or(SealError::NotSealed)?;
        let mut it = rest.splitn(3, ':');
        let (v, k, p) = match (it.next(), it.next(), it.next()) {
            (Some(v), Some(k), Some(p)) => (v, k, p),
            _ => return Err(SealError::BadEnvelope("missing fields")),
        };
        let version: u8 = v
            .parse()
            .map_err(|_| SealError::BadEnvelope("bad version"))?;
        if version != VERSION {
            return Err(SealError::UnsupportedVersion { found: version });
        }
        let kid = KeyId(
            k.parse()
                .map_err(|_| SealError::BadEnvelope("bad key id"))?,
        );
        Ok((version, kid, p))
    }

    pub fn from_text(s: &str) -> Result<Self> {
        let (version, kid, p) = Self::parse_text_header(s)?;
        let payload = unb64(p).ok_or(SealError::BadEnvelope("bad encoding"))?;
        if payload.len() < NONCE_LEN + TAG_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&payload[..NONCE_LEN]);
        Ok(Self {
            version,
            kid,
            nonce,
            body: payload[NONCE_LEN..].to_vec(),
        })
    }
}

/// Classify a stored string without decrypting or allocating.
pub fn classify_text(s: &str) -> Classification {
    let Some(rest) = s.strip_prefix(TEXT_PREFIX) else {
        return Classification::Plain;
    };
    let mut it = rest.splitn(3, ':');
    let (Some(v), Some(k), Some(p)) = (it.next(), it.next(), it.next()) else {
        return Classification::Damaged;
    };
    let Ok(version) = v.parse::<u8>() else {
        return Classification::Damaged;
    };
    let Ok(kid) = k.parse::<u32>() else {
        return Classification::Damaged;
    };
    if version != VERSION {
        // A well-formed header with a version we do not know is still "sealed" (by a newer Mini).
        return Classification::Sealed {
            version,
            kid: KeyId(kid),
        };
    }
    match valid_b64_decoded_len(p) {
        Some(n) if n >= NONCE_LEN + TAG_LEN => Classification::Sealed {
            version,
            kid: KeyId(kid),
        },
        _ => Classification::Damaged,
    }
}

/// True when the string is a sealed value (any version, any key).
pub fn is_sealed_text(s: &str) -> bool {
    matches!(classify_text(s), Classification::Sealed { .. })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Envelope {
        Envelope {
            version: 1,
            kid: KeyId(7),
            nonce: [9; 24],
            body: vec![5; 20],
        }
    }

    #[test]
    fn binary_and_text_round_trip() {
        let e = sample();
        assert_eq!(Envelope::from_bytes(&e.to_bytes()).unwrap(), e);
        let t = e.to_text();
        assert!(t.starts_with("mini-seal:1:7:"));
        assert_eq!(Envelope::from_text(&t).unwrap(), e);
        assert_eq!(
            classify_text(&t),
            Classification::Sealed {
                version: 1,
                kid: KeyId(7)
            }
        );
    }

    #[test]
    fn classification() {
        assert_eq!(classify_text("{\"hello\":1}"), Classification::Plain);
        assert_eq!(classify_text(""), Classification::Plain);
        assert_eq!(classify_text("mini-seal:1:7:@@@"), Classification::Damaged);
        assert_eq!(classify_text("mini-seal:1:7"), Classification::Damaged);
        assert_eq!(classify_text("mini-seal:1:x:AAAA"), Classification::Damaged);
        // short payload
        assert_eq!(classify_text("mini-seal:1:7:AAAA"), Classification::Damaged);
        // a newer version is sealed, not plain
        assert_eq!(
            classify_text(&format!("mini-seal:2:3:{}", b64(&[0u8; 60]))),
            Classification::Sealed {
                version: 2,
                kid: KeyId(3)
            }
        );
    }

    #[test]
    fn rejects_bad_binary() {
        assert!(matches!(
            Envelope::from_bytes(b"hello"),
            Err(SealError::NotSealed)
        ));
        assert!(matches!(
            Envelope::from_bytes(b"MS"),
            Err(SealError::BadEnvelope(_))
        ));
        let mut b = sample().to_bytes();
        b[2] = 9;
        assert!(matches!(
            Envelope::from_bytes(&b),
            Err(SealError::UnsupportedVersion { found: 9 })
        ));
        let b = sample().to_bytes();
        assert!(matches!(
            Envelope::from_bytes(&b[..b.len().min(40)]),
            Err(SealError::BadEnvelope(_))
        ));
    }
}
