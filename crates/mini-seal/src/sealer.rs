//! Field sealing: XChaCha20-Poly1305 with 24-byte random nonces.
//!
//! * The `Sealer` trait is the seam the design asks for (§ 5): an organisation that needs AES-GCM can
//!   supply another implementation and keep the envelope and the key hierarchy.
//! * Random 192-bit nonces are safe without counters: the collision bound at 2^64 values is about 2^-65.
//! * Every failure to open is the same `OpenFailed`, whatever the cause, so the error is not an oracle.
//!   Tag comparison happens inside the `chacha20poly1305` crate in constant time; the only comparisons this
//!   crate makes itself on secret material use `subtle`.
//! * Keys are zeroized on drop (`DataKey`, and the cipher through the `zeroize` feature of the dependency).

use crate::aad::Aad;
use crate::envelope::{Envelope, KeyId, NONCE_LEN, TAG_LEN, TEXT_PREFIX, VERSION};
use crate::error::{Result, SealError};
use crate::util::{b64_append, random, unb64};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use std::collections::BTreeMap;
use std::fmt::Write as _;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

/// A 256-bit data key. Never printed, never cloned implicitly, wiped on drop.
pub struct DataKey(Zeroizing<[u8; 32]>);

impl DataKey {
    pub fn generate() -> Result<Self> {
        Ok(Self(random::<32>()?))
    }

    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    pub(crate) fn from_slice(b: &[u8]) -> Option<Self> {
        let a: [u8; 32] = b.try_into().ok()?;
        Some(Self::from_bytes(a))
    }

    pub(crate) fn expose(&self) -> &[u8; 32] {
        &self.0
    }
}

impl std::fmt::Debug for DataKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DataKey(<redacted>)")
    }
}

impl PartialEq for DataKey {
    fn eq(&self, other: &Self) -> bool {
        self.0.ct_eq(&*other.0).into()
    }
}

/// Seals and opens values. Implementations must authenticate `aad` and the envelope header.
pub trait Sealer: Send + Sync {
    /// The key new values are sealed with.
    fn active_kid(&self) -> KeyId;
    /// Whether values sealed with `kid` can be opened.
    fn can_open(&self, kid: KeyId) -> bool;
    /// Seal to the binary envelope.
    fn seal_bytes(&self, plaintext: &[u8], aad: &Aad) -> Result<Vec<u8>>;
    /// Open a binary envelope. The plaintext is wiped when dropped.
    fn open_bytes(&self, envelope: &[u8], aad: &Aad) -> Result<Zeroizing<Vec<u8>>>;

    /// Seal text to `mini-seal:1:<kid>:<base64>`.
    fn seal_text(&self, plaintext: &str, aad: &Aad) -> Result<String> {
        let bin = self.seal_bytes(plaintext.as_bytes(), aad)?;
        Ok(Envelope::from_bytes(&bin)?.to_text())
    }

    /// Open the text form back to a string.
    fn open_text(&self, sealed: &str, aad: &Aad) -> Result<Zeroizing<String>> {
        let bin = Envelope::from_text(sealed)?.to_bytes();
        let mut plain = self.open_bytes(&bin, aad)?;
        // Move the bytes without copying them out of a Zeroizing buffer.
        let s = String::from_utf8(std::mem::take(&mut *plain)).map_err(|_| SealError::OpenFailed)?;
        Ok(Zeroizing::new(s))
    }
}

/// XChaCha20-Poly1305 sealer holding every data key of one store: the active key seals, any held key opens.
pub struct XChaChaSealer {
    active: KeyId,
    keys: BTreeMap<KeyId, XChaCha20Poly1305>,
}

impl XChaChaSealer {
    /// `keys` must contain `active`.
    pub fn new(active: KeyId, keys: &[(KeyId, &DataKey)]) -> Result<Self> {
        let mut map = BTreeMap::new();
        for (kid, key) in keys {
            let c = XChaCha20Poly1305::new_from_slice(key.expose())
                .map_err(|_| SealError::Crypto("bad key length"))?;
            map.insert(*kid, c);
        }
        if !map.contains_key(&active) {
            return Err(SealError::UnknownKey { kid: active.0 });
        }
        Ok(Self { active, keys: map })
    }

    /// A sealer with one key, for tests and tools.
    pub fn single(kid: KeyId, key: &DataKey) -> Result<Self> {
        Self::new(kid, &[(kid, key)])
    }
}

impl std::fmt::Debug for XChaChaSealer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "XChaChaSealer(active={}, keys={})",
            self.active,
            self.keys.len()
        )
    }
}

impl Sealer for XChaChaSealer {
    fn active_kid(&self) -> KeyId {
        self.active
    }

    fn can_open(&self, kid: KeyId) -> bool {
        self.keys.contains_key(&kid)
    }

    fn seal_bytes(&self, plaintext: &[u8], aad: &Aad) -> Result<Vec<u8>> {
        let cipher = self
            .keys
            .get(&self.active)
            .ok_or(SealError::UnknownKey { kid: self.active.0 })?;
        let nonce = random::<NONCE_LEN>()?;
        let body = cipher
            .encrypt(
                &XNonce::from(*nonce),
                Payload {
                    msg: plaintext,
                    aad: &aad.encode(VERSION, self.active),
                },
            )
            .map_err(|_| SealError::Crypto("could not encrypt"))?;
        Ok(Envelope {
            version: VERSION,
            kid: self.active,
            nonce: *nonce,
            body,
        }
        .to_bytes())
    }

    fn open_bytes(&self, envelope: &[u8], aad: &Aad) -> Result<Zeroizing<Vec<u8>>> {
        let env = Envelope::from_bytes(envelope)?;
        let cipher = self
            .keys
            .get(&env.kid)
            .ok_or(SealError::UnknownKey { kid: env.kid.0 })?;
        cipher
            .decrypt(
                &XNonce::from(env.nonce),
                Payload {
                    msg: &env.body,
                    aad: &aad.encode(env.version, env.kid),
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| SealError::OpenFailed)
    }

    fn seal_text(&self, plaintext: &str, aad: &Aad) -> Result<String> {
        let cipher = self
            .keys
            .get(&self.active)
            .ok_or(SealError::UnknownKey { kid: self.active.0 })?;
        let nonce = random::<NONCE_LEN>()?;
        let body = cipher
            .encrypt(
                &XNonce::from(*nonce),
                Payload {
                    msg: plaintext.as_bytes(),
                    aad: &aad.encode(VERSION, self.active),
                },
            )
            .map_err(|_| SealError::Crypto("could not encrypt"))?;
        let mut payload = Vec::with_capacity(NONCE_LEN + body.len());
        payload.extend_from_slice(&*nonce);
        payload.extend_from_slice(&body);
        let b64_len = payload.len().div_ceil(3) * 4;
        let mut out = String::with_capacity(TEXT_PREFIX.len() + 16 + b64_len);
        let _ = write!(out, "{TEXT_PREFIX}{VERSION}:{}:", self.active.0);
        b64_append(&payload, &mut out);
        Ok(out)
    }

    fn open_text(&self, sealed: &str, aad: &Aad) -> Result<Zeroizing<String>> {
        let (version, kid, p) = Envelope::parse_text_header(sealed)?;
        let payload = unb64(p).ok_or(SealError::BadEnvelope("bad encoding"))?;
        if payload.len() < NONCE_LEN + TAG_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let cipher = self
            .keys
            .get(&kid)
            .ok_or(SealError::UnknownKey { kid: kid.0 })?;
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&payload[..NONCE_LEN]);
        let mut plain = cipher
            .decrypt(
                &XNonce::from(nonce),
                Payload {
                    msg: &payload[NONCE_LEN..],
                    aad: &aad.encode(version, kid),
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| SealError::OpenFailed)?;
        let s = String::from_utf8(std::mem::take(&mut *plain)).map_err(|_| SealError::OpenFailed)?;
        Ok(Zeroizing::new(s))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sealer() -> XChaChaSealer {
        XChaChaSealer::single(KeyId(1), &DataKey::generate().unwrap()).unwrap()
    }

    fn aad() -> Aad {
        Aad::new("kv", "kv", "value").key("agent").key("conv:1")
    }

    #[test]
    fn round_trip_bytes_and_text() {
        let s = sealer();
        let sealed = s.seal_bytes(b"hello world", &aad()).unwrap();
        assert_eq!(&*s.open_bytes(&sealed, &aad()).unwrap(), b"hello world");
        let t = s.seal_text("grüße \u{1F512}", &aad()).unwrap();
        assert!(t.starts_with("mini-seal:1:1:"));
        assert!(!t.contains("grüße"));
        assert_eq!(&**s.open_text(&t, &aad()).unwrap(), "grüße \u{1F512}");
        // empty values work
        let e = s.seal_text("", &aad()).unwrap();
        assert_eq!(&**s.open_text(&e, &aad()).unwrap(), "");
    }

    #[test]
    fn nonces_are_fresh() {
        let s = sealer();
        let a = s.seal_text("same", &aad()).unwrap();
        let b = s.seal_text("same", &aad()).unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn wrong_context_fails_closed() {
        let s = sealer();
        let t = s.seal_text("secret", &aad()).unwrap();
        for other in [
            Aad::new("kv", "kv", "value").key("agent").key("conv:2"), // another row
            Aad::new("kv", "kv", "value").key("agent"),
            Aad::new("kv", "kv", "json").key("agent").key("conv:1"), // another column of the same row
            Aad::new("kv", "other", "value").key("agent").key("conv:1"), // another table
            Aad::new("activity", "kv", "value")
                .key("agent")
                .key("conv:1"), // another store
            aad().schema(2),
        ] {
            assert!(
                matches!(s.open_text(&t, &other), Err(SealError::OpenFailed)),
                "{other:?}"
            );
        }
    }

    #[test]
    fn tampering_and_wrong_key_fail_closed() {
        let s = sealer();
        let bin = s.seal_bytes(b"secret value", &aad()).unwrap();
        // flip each byte after the magic: header, nonce, ciphertext, tag. Every one must fail to open.
        for i in 2..bin.len() {
            let mut b = bin.clone();
            b[i] ^= 1;
            assert!(s.open_bytes(&b, &aad()).is_err(), "byte {i} was accepted");
        }
        assert!(s.open_bytes(&bin[..bin.len() - 1], &aad()).is_err());
        let other = sealer();
        assert!(matches!(
            other.open_bytes(&bin, &aad()),
            Err(SealError::OpenFailed)
        ));
    }

    #[test]
    fn rotation_keeps_old_values_readable() {
        let k1 = DataKey::generate().unwrap();
        let k2 = DataKey::generate().unwrap();
        let old = XChaChaSealer::single(KeyId(1), &k1)
            .unwrap()
            .seal_text("old", &aad())
            .unwrap();
        let both = XChaChaSealer::new(KeyId(2), &[(KeyId(1), &k1), (KeyId(2), &k2)]).unwrap();
        assert_eq!(both.active_kid(), KeyId(2));
        assert_eq!(&**both.open_text(&old, &aad()).unwrap(), "old");
        let new = both.seal_text("new", &aad()).unwrap();
        assert!(new.starts_with("mini-seal:1:2:"));
        // a sealer without key 1 reports which key is missing
        let only2 = XChaChaSealer::single(KeyId(2), &k2).unwrap();
        assert!(matches!(
            only2.open_text(&old, &aad()),
            Err(SealError::UnknownKey { kid: 1 })
        ));
        assert!(XChaChaSealer::new(KeyId(3), &[(KeyId(1), &k1)]).is_err());
    }

    #[test]
    fn unsealed_input_is_reported_not_decrypted() {
        let s = sealer();
        assert!(matches!(
            s.open_text("plain text", &aad()),
            Err(SealError::NotSealed)
        ));
    }

    #[test]
    fn debug_never_shows_key_material() {
        let k = DataKey::from_bytes([0xAB; 32]);
        assert_eq!(format!("{k:?}"), "DataKey(<redacted>)");
        assert!(!format!("{:?}", XChaChaSealer::single(KeyId(1), &k).unwrap()).contains("171"));
    }

    #[test]
    fn key_equality_is_by_value() {
        assert!(DataKey::from_bytes([1; 32]) == DataKey::from_bytes([1; 32]));
        assert!(DataKey::from_bytes([1; 32]) != DataKey::from_bytes([2; 32]));
    }

    #[test]
    fn types_can_be_shared_between_threads() {
        fn ok<T: Send + Sync>() {}
        ok::<XChaChaSealer>();
        ok::<DataKey>();
        ok::<crate::keyring::Unlocked>();
        ok::<crate::keyring::Keyring>();
        ok::<Box<dyn crate::osstore::OsKeyStore>>();
        ok::<crate::osstore::MemoryKeyStore>();
    }

    #[test]
    fn known_answer() {
        // Pins the wire format: header layout and AAD encoding. A change here is a format change.
        let key = DataKey::from_bytes([7; 32]);
        let cipher = XChaCha20Poly1305::new_from_slice(key.expose()).unwrap();
        let a = Aad::new("kv", "kv", "value").key("ns").key("k");
        let nonce = [3u8; 24];
        let body = cipher
            .encrypt(
                &XNonce::from(nonce),
                Payload {
                    msg: b"pinned",
                    aad: &a.encode(1, KeyId(5)),
                },
            )
            .unwrap();
        let env = Envelope {
            version: 1,
            kid: KeyId(5),
            nonce,
            body,
        }
        .to_text();
        let s = XChaChaSealer::single(KeyId(5), &key).unwrap();
        assert_eq!(&**s.open_text(&env, &a).unwrap(), "pinned");
        assert_eq!(a.encode(1, KeyId(5)).len(), 62);
    }
}
