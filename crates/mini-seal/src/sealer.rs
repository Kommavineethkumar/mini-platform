//! Field sealing: XChaCha20-Poly1305 with 24-byte random nonces.
//!
//! * The `Sealer` trait is the seam the design asks for (§ 5): an organisation that needs AES-GCM can
//!   supply another implementation and keep the envelope and the key hierarchy.
//! * Random 192-bit nonces are safe without counters: the collision bound at 2^64 values is about 2^-65.
//! * Every failure to open is the same `OpenFailed`, whatever the cause, so the error is not an oracle.
//!   Tag comparison happens inside the `chacha20poly1305` crate in constant time; the only comparisons this
//!   crate makes itself on secret material use `subtle`.
//! * Keys are zeroized on drop (`DataKey`, and the cipher through the `zeroize` feature of the dependency).

use crate::aad::{Aad, AadRef};
use crate::envelope::{Envelope, KeyId, HEADER_LEN, MAGIC, NONCE_LEN, TAG_LEN, TEXT_PREFIX, VERSION};
use crate::error::{Result, SealError};
use crate::util::{b64_append, random, random_nonce, unb64, unb64_slice};
use chacha20poly1305::aead::{Aead, AeadInOut, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use std::collections::BTreeMap;
use subtle::ConstantTimeEq;
use zeroize::{Zeroize, Zeroizing};

/// Small stack tier covers typical KV entries (<= 256 B) without zeroing a 2 KiB stack frame.
const STACK_SMALL_MAX: usize = 256;
const STACK_SMALL_SEAL_BUF: usize = NONCE_LEN + STACK_SMALL_MAX + TAG_LEN;
const STACK_SMALL_OPEN_BUF: usize = NONCE_LEN + STACK_SMALL_MAX + TAG_LEN + 4;
/// Medium stack tier for in-place text sealing/opening without intermediate heap buffers.
const STACK_SEAL_MAX: usize = 2048;
const STACK_OPEN_BUF: usize = NONCE_LEN + STACK_SEAL_MAX + TAG_LEN + 4;

/// Safe RAII guard that wipes only the exact active slice of a stack buffer on scope exit.
struct WipeOnDrop<'a>(&'a mut [u8]);
impl Drop for WipeOnDrop<'_> {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

#[inline]
fn push_u32_ascii(out: &mut String, mut n: u32) {
    let mut digits = [0u8; 10];
    let mut i = digits.len();
    loop {
        i -= 1;
        digits[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    if let Ok(s) = std::str::from_utf8(&digits[i..]) {
        out.push_str(s);
    }
}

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
        let s = String::from_utf8(std::mem::take(&mut *plain)).map_err(|e| {
            let _ = Zeroizing::new(e.into_bytes());
            SealError::OpenFailed
        })?;
        Ok(Zeroizing::new(s))
    }
}

/// XChaCha20-Poly1305 sealer holding every data key of one store: the active key seals, any held key opens.
pub struct XChaChaSealer {
    active: KeyId,
    active_cipher: XChaCha20Poly1305,
    keys: BTreeMap<KeyId, XChaCha20Poly1305>,
}

impl XChaChaSealer {
    /// `keys` must contain `active`.
    pub fn new(active: KeyId, keys: &[(KeyId, &DataKey)]) -> Result<Self> {
        let mut map = BTreeMap::new();
        let mut active_cipher = None;
        for (kid, key) in keys {
            let c = XChaCha20Poly1305::new_from_slice(key.expose())
                .map_err(|_| SealError::Crypto("bad key length"))?;
            if *kid == active {
                active_cipher = Some(
                    XChaCha20Poly1305::new_from_slice(key.expose())
                        .map_err(|_| SealError::Crypto("bad key length"))?,
                );
            }
            map.insert(*kid, c);
        }
        let Some(active_cipher) = active_cipher else {
            return Err(SealError::UnknownKey { kid: active.0 });
        };
        Ok(Self {
            active,
            active_cipher,
            keys: map,
        })
    }

    /// A sealer with one key, for tests and tools.
    pub fn single(kid: KeyId, key: &DataKey) -> Result<Self> {
        Self::new(kid, &[(kid, key)])
    }

    #[inline]
    fn cipher_for(&self, kid: KeyId) -> Result<&XChaCha20Poly1305> {
        if kid == self.active {
            Ok(&self.active_cipher)
        } else {
            self.keys.get(&kid).ok_or(SealError::UnknownKey { kid: kid.0 })
        }
    }

    #[inline]
    fn seal_into_slice(
        &self,
        nonce: [u8; NONCE_LEN],
        pt: &[u8],
        aad_bytes: &[u8],
        buf: &mut [u8],
        out: &mut String,
    ) -> Result<()> {
        let ct_end = NONCE_LEN + pt.len();
        let payload_len = ct_end + TAG_LEN;
        buf[..NONCE_LEN].copy_from_slice(&nonce);
        buf[NONCE_LEN..ct_end].copy_from_slice(pt);
        let tag = self
            .active_cipher
            .encrypt_inout_detached(
                &XNonce::from(nonce),
                aad_bytes,
                (&mut buf[NONCE_LEN..ct_end]).into(),
            )
            .map_err(|_| SealError::Crypto("could not encrypt"))?;
        buf[ct_end..payload_len].copy_from_slice(tag.as_slice());
        b64_append(&buf[..payload_len], out);
        Ok(())
    }

    fn seal_text_with_aad(&self, plaintext: &str, aad_bytes: &[u8]) -> Result<String> {
        let nonce = random_nonce()?;
        let pt = plaintext.as_bytes();
        let payload_len = NONCE_LEN + pt.len() + TAG_LEN;
        let b64_len = payload_len.div_ceil(3) * 4;
        let mut out = String::with_capacity(TEXT_PREFIX.len() + 16 + b64_len);
        out.push_str(TEXT_PREFIX);
        push_u32_ascii(&mut out, u32::from(VERSION));
        out.push(':');
        push_u32_ascii(&mut out, self.active.0);
        out.push(':');
        if pt.len() <= STACK_SMALL_MAX {
            let mut stack = [0u8; STACK_SMALL_SEAL_BUF];
            self.seal_into_slice(nonce, pt, aad_bytes, &mut stack, &mut out)?;
        } else if pt.len() <= STACK_SEAL_MAX {
            let mut stack = [0u8; NONCE_LEN + STACK_SEAL_MAX + TAG_LEN];
            self.seal_into_slice(nonce, pt, aad_bytes, &mut stack, &mut out)?;
        } else {
            let mut payload = Vec::with_capacity(payload_len);
            payload.extend_from_slice(&nonce);
            payload.extend_from_slice(pt);
            let tag = self
                .active_cipher
                .encrypt_inout_detached(
                    &XNonce::from(nonce),
                    aad_bytes,
                    (&mut payload[NONCE_LEN..]).into(),
                )
                .map_err(|_| SealError::Crypto("could not encrypt"))?;
            payload.extend_from_slice(tag.as_slice());
            b64_append(&payload, &mut out);
        }
        Ok(out)
    }

    #[inline]
    fn open_in_stack_with<R>(
        cipher: &XChaCha20Poly1305,
        p: &str,
        aad_bytes: &[u8],
        stack: &mut [u8],
        f: impl FnOnce(&str) -> R,
    ) -> Result<R> {
        let decoded_len = unb64_slice(p, stack).ok_or(SealError::BadEnvelope("bad encoding"))?;
        if decoded_len < NONCE_LEN + TAG_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&stack[..NONCE_LEN]);
        let plain_end = decoded_len - TAG_LEN;
        let mut tag_bytes = [0u8; TAG_LEN];
        tag_bytes.copy_from_slice(&stack[plain_end..decoded_len]);
        // Only the decrypted plaintext region holds secret material; wipe it even on UTF-8 error or panic.
        let wipe = WipeOnDrop(&mut stack[NONCE_LEN..plain_end]);
        cipher
            .decrypt_inout_detached(
                &XNonce::from(nonce),
                aad_bytes,
                (&mut *wipe.0).into(),
                (&tag_bytes).into(),
            )
            .map_err(|_| SealError::OpenFailed)?;
        let s = std::str::from_utf8(wipe.0).map_err(|_| SealError::OpenFailed)?;
        Ok(f(s))
    }

    fn open_text_with_aad_cb<R>(
        &self,
        kid: KeyId,
        p: &str,
        aad_bytes: &[u8],
        f: impl FnOnce(&str) -> R,
    ) -> Result<R> {
        let cipher = self.cipher_for(kid)?;
        // Tiered stack fast paths avoid heap allocation and wipe only the exact decrypted plaintext slice.
        if p.len() <= (STACK_SMALL_OPEN_BUF / 3) * 4 {
            let mut stack = [0u8; STACK_SMALL_OPEN_BUF];
            return Self::open_in_stack_with(cipher, p, aad_bytes, &mut stack, f);
        }
        if p.len() <= (STACK_OPEN_BUF / 3) * 4 {
            let mut stack = [0u8; STACK_OPEN_BUF];
            return Self::open_in_stack_with(cipher, p, aad_bytes, &mut stack, f);
        }
        let mut buf = unb64(p).ok_or(SealError::BadEnvelope("bad encoding"))?;
        if buf.len() < NONCE_LEN + TAG_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&buf[..NONCE_LEN]);
        let plain_end = buf.len() - TAG_LEN;
        let mut tag_bytes = [0u8; TAG_LEN];
        tag_bytes.copy_from_slice(&buf[plain_end..]);
        let wipe = WipeOnDrop(&mut buf[NONCE_LEN..plain_end]);
        cipher
            .decrypt_inout_detached(
                &XNonce::from(nonce),
                aad_bytes,
                (&mut *wipe.0).into(),
                (&tag_bytes).into(),
            )
            .map_err(|_| SealError::OpenFailed)?;
        let s = std::str::from_utf8(wipe.0).map_err(|_| SealError::OpenFailed)?;
        Ok(f(s))
    }

    fn open_text_with_aad(
        &self,
        kid: KeyId,
        p: &str,
        aad_bytes: &[u8],
    ) -> Result<Zeroizing<String>> {
        let cipher = self.cipher_for(kid)?;
        if p.len() <= (STACK_SMALL_OPEN_BUF / 3) * 4 {
            let mut stack = [0u8; STACK_SMALL_OPEN_BUF];
            return Self::open_in_stack_with(cipher, p, aad_bytes, &mut stack, |s| {
                Zeroizing::new(s.to_owned())
            });
        }
        if p.len() <= (STACK_OPEN_BUF / 3) * 4 {
            let mut stack = [0u8; STACK_OPEN_BUF];
            return Self::open_in_stack_with(cipher, p, aad_bytes, &mut stack, |s| {
                Zeroizing::new(s.to_owned())
            });
        }
        let mut buf = Zeroizing::new(unb64(p).ok_or(SealError::BadEnvelope("bad encoding"))?);
        if buf.len() < NONCE_LEN + TAG_LEN {
            return Err(SealError::BadEnvelope("too short"));
        }
        let mut nonce = [0u8; NONCE_LEN];
        nonce.copy_from_slice(&buf[..NONCE_LEN]);
        let plain_end = buf.len() - TAG_LEN;
        let mut tag_bytes = [0u8; TAG_LEN];
        tag_bytes.copy_from_slice(&buf[plain_end..]);
        cipher
            .decrypt_inout_detached(
                &XNonce::from(nonce),
                aad_bytes,
                (&mut buf[NONCE_LEN..plain_end]).into(),
                (&tag_bytes).into(),
            )
            .map_err(|_| SealError::OpenFailed)?;
        let plain_len = plain_end - NONCE_LEN;
        buf.copy_within(NONCE_LEN..plain_end, 0);
        buf[plain_len..].fill(0);
        buf.truncate(plain_len);
        let s = String::from_utf8(std::mem::take(&mut *buf)).map_err(|e| {
            let _ = Zeroizing::new(e.into_bytes());
            SealError::OpenFailed
        })?;
        Ok(Zeroizing::new(s))
    }

    /// Zero-AAD-allocation text seal using a borrowed [`AadRef`].
    pub fn seal_text_ref(&self, plaintext: &str, aad: AadRef<'_>) -> Result<String> {
        let aad_buf = aad.encode_buf(VERSION, self.active);
        self.seal_text_with_aad(plaintext, aad_buf.as_slice())
    }

    /// Zero-AAD-allocation text open using a borrowed [`AadRef`].
    pub fn open_text_ref(&self, sealed: &str, aad: AadRef<'_>) -> Result<Zeroizing<String>> {
        let (version, kid, p) = Envelope::parse_text_header(sealed)?;
        let aad_buf = aad.encode_buf(version, kid);
        self.open_text_with_aad(kid, p, aad_buf.as_slice())
    }

    /// Open a text envelope and pass the plaintext slice directly to `f`, wiping the plaintext
    /// buffer immediately on return without allocating an owned `String` (for payloads <= 2 KiB,
    /// zero heap allocations occur).
    pub fn open_text_ref_with<R>(
        &self,
        sealed: &str,
        aad: AadRef<'_>,
        f: impl FnOnce(&str) -> R,
    ) -> Result<R> {
        let (version, kid, p) = Envelope::parse_text_header(sealed)?;
        let aad_buf = aad.encode_buf(version, kid);
        self.open_text_with_aad_cb(kid, p, aad_buf.as_slice(), f)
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
        kid == self.active || self.keys.contains_key(&kid)
    }

    fn seal_bytes(&self, plaintext: &[u8], aad: &Aad) -> Result<Vec<u8>> {
        let nonce = random_nonce()?;
        let aad_buf = aad.encode_buf(VERSION, self.active);
        let mut out = Vec::with_capacity(HEADER_LEN + NONCE_LEN + plaintext.len() + TAG_LEN);
        out.extend_from_slice(&MAGIC);
        out.push(VERSION);
        out.extend_from_slice(&self.active.0.to_be_bytes());
        out.extend_from_slice(&nonce);
        let ct_start = out.len();
        out.extend_from_slice(plaintext);
        let tag = self
            .active_cipher
            .encrypt_inout_detached(
                &XNonce::from(nonce),
                aad_buf.as_slice(),
                (&mut out[ct_start..]).into(),
            )
            .map_err(|_| SealError::Crypto("could not encrypt"))?;
        out.extend_from_slice(tag.as_slice());
        Ok(out)
    }

    fn open_bytes(&self, envelope: &[u8], aad: &Aad) -> Result<Zeroizing<Vec<u8>>> {
        let (version, kid, nonce, body) = Envelope::parse_bytes_parts(envelope)?;
        let cipher = self.cipher_for(kid)?;
        let aad_buf = aad.encode_buf(version, kid);
        cipher
            .decrypt(
                &XNonce::from(nonce),
                Payload {
                    msg: body,
                    aad: aad_buf.as_slice(),
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| SealError::OpenFailed)
    }

    fn seal_text(&self, plaintext: &str, aad: &Aad) -> Result<String> {
        let aad_buf = aad.encode_buf(VERSION, self.active);
        self.seal_text_with_aad(plaintext, aad_buf.as_slice())
    }

    fn open_text(&self, sealed: &str, aad: &Aad) -> Result<Zeroizing<String>> {
        let (version, kid, p) = Envelope::parse_text_header(sealed)?;
        let aad_buf = aad.encode_buf(version, kid);
        self.open_text_with_aad(kid, p, aad_buf.as_slice())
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

    #[test]
    #[ignore]
    fn bench_mini_seal_hot_paths() {
        use crate::envelope::classify_text;
        use std::hint::black_box;
        use std::time::Instant;

        let k1 = DataKey::from_bytes([7; 32]);
        let k2 = DataKey::from_bytes([9; 32]);
        let s = XChaChaSealer::new(KeyId(2), &[(KeyId(1), &k1), (KeyId(2), &k2)]).unwrap();
        let a = Aad::new("kv", "kv", "value").key("app:dev.mini.notes:local:home").key("note:12345");
        let small = r#"{"id":"note_123","title":"Meeting Notes","tags":["work","perf"],"updatedAt":1700000000000,"body":"Short note payload for KV latency test."}"#;
        let large = format!("{{\"body\":\"{}\"}}", "x".repeat(32_768));
        let sealed_small = s.seal_text(small, &a).unwrap();
        let sealed_large = s.seal_text(&large, &a).unwrap();

        let bench = |name: &str, iters: u64, mut f: Box<dyn FnMut()>| {
            for _ in 0..iters.min(500) {
                f();
            }
            let t0 = Instant::now();
            for _ in 0..iters {
                f();
            }
            let ns = t0.elapsed().as_nanos() as f64 / iters as f64;
            println!("BENCH {name:<36} {ns:>10.1} ns/op ({iters} iters)");
        };

        let a_ref = AadRef::new("kv", "kv", "value", &["app:dev.mini.notes:local:home", "note:12345"]);
        bench("seal::aad_encode", 200_000, Box::new(|| {
            black_box(a.encode(VERSION, KeyId(2)));
        }));
        bench("seal::aad_ref_encode_buf", 500_000, Box::new(|| {
            black_box(a_ref.encode_buf(VERSION, KeyId(2)).as_slice().len());
        }));
        bench("seal::seal_text_150b", 20_000, Box::new(|| {
            black_box(s.seal_text(black_box(small), black_box(&a)).unwrap());
        }));
        bench("seal::seal_text_ref_150b", 20_000, Box::new(|| {
            black_box(s.seal_text_ref(black_box(small), black_box(a_ref)).unwrap());
        }));
        bench("seal::open_text_150b", 50_000, Box::new(|| {
            black_box(s.open_text(black_box(&sealed_small), black_box(&a)).unwrap());
        }));
        bench("seal::open_text_ref_150b", 50_000, Box::new(|| {
            black_box(s.open_text_ref(black_box(&sealed_small), black_box(a_ref)).unwrap());
        }));
        bench("seal::open_text_ref_with_150b", 50_000, Box::new(|| {
            black_box(s.open_text_ref_with(black_box(&sealed_small), black_box(a_ref), |pt| pt.len()).unwrap());
        }));
        bench("seal::seal_text_32kb", 2_000, Box::new(|| {
            black_box(s.seal_text(black_box(&large), black_box(&a)).unwrap());
        }));
        bench("seal::open_text_32kb", 2_000, Box::new(|| {
            black_box(s.open_text(black_box(&sealed_large), black_box(&a)).unwrap());
        }));
        bench("seal::open_text_ref_with_32kb", 2_000, Box::new(|| {
            black_box(s.open_text_ref_with(black_box(&sealed_large), black_box(a_ref), |pt| pt.len()).unwrap());
        }));
        bench("seal::classify_text_32kb", 20_000, Box::new(|| {
            black_box(classify_text(black_box(&sealed_large)));
        }));
    }
}
