//! A minimal RFC 9421 profile for portal-to-portal requests (docs/design/company-and-federation.md § 3, Signing).
//!
//! ```text
//! Content-Digest: sha-256=:<base64 of SHA-256(body)>:
//! Signature-Input: fed=("@method" "@target-uri" "content-digest");created=<unix s>;nonce="<nonce>";keyid="<host>#<key id>";alg="ed25519"
//! Signature: fed=:<base64 of the Ed25519 signature of the signature base>:
//! ```
//!
//! A receiver accepts exactly these three components under the label `fed`, rebuilds the signature base from the
//! parameters as they were sent, and checks the digest against the body it read.

use crate::model::Host;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use sha2::{Digest, Sha256};

pub const LABEL: &str = "fed";
pub const COMPONENTS: &str = r#"("@method" "@target-uri" "content-digest")"#;
/// How far `created` may be from the receiver's clock.
pub const MAX_SKEW_SECS: i64 = 300;

pub fn content_digest(body: &[u8]) -> String {
    format!("sha-256=:{}:", B64.encode(Sha256::digest(body)))
}

/// The signature base (RFC 9421 § 2.5): one `"name": value` line per covered component, then `@signature-params`.
pub fn signature_base(components: &[(&str, &str)], params: &str) -> String {
    let mut s = String::new();
    for (name, value) in components {
        s.push_str(&format!("\"{name}\": {value}\n"));
    }
    s.push_str(&format!("\"@signature-params\": {params}"));
    s
}

/// The three header values of a signed request.
#[derive(Debug, Clone)]
pub struct Signed {
    pub content_digest: String,
    pub signature_input: String,
    pub signature: String,
}

pub fn sign(key: &SigningKey, keyid: &str, method: &str, target_uri: &str, body: &[u8], created: i64, nonce: &str) -> Signed {
    let digest = content_digest(body);
    let params = format!(r#"{COMPONENTS};created={created};nonce="{nonce}";keyid="{keyid}";alg="ed25519""#);
    let base = signature_base(&[("@method", method), ("@target-uri", target_uri), ("content-digest", &digest)], &params);
    let sig = key.sign(base.as_bytes());
    Signed { content_digest: digest, signature_input: format!("{LABEL}={params}"), signature: format!("{LABEL}=:{}:", B64.encode(sig.to_bytes())) }
}

/// Why a signature was not accepted. Every one answers `401` with this as `detail.code`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Headers missing, malformed, or covering other components.
    Malformed,
    /// `Content-Digest` is not the body's.
    Digest,
    /// `created` is more than [`MAX_SKEW_SECS`] away.
    Skew,
    /// This nonce was already used.
    Replay,
    /// The key id is not one the signing portal publishes (or published at the time).
    UnknownKey,
    /// The signature does not verify.
    BadSignature,
}

impl Refusal {
    pub fn code(self) -> &'static str {
        match self {
            Refusal::Malformed => "signature_malformed",
            Refusal::Digest => "digest_mismatch",
            Refusal::Skew => "signature_expired",
            Refusal::Replay => "signature_replayed",
            Refusal::UnknownKey => "unknown_key",
            Refusal::BadSignature => "bad_signature",
        }
    }
}

/// What a request's signature headers claim. Nothing in it is trusted until [`Claim::verify`] passes.
#[derive(Debug, Clone)]
pub struct Claim {
    /// The `@signature-params` value exactly as sent.
    params: String,
    digest: String,
    signature: [u8; 64],
    pub created: i64,
    pub nonce: String,
    /// The signing portal (the part of `keyid` before `#`).
    pub host: Host,
    /// The key's id on that portal (after `#`).
    pub key_id: String,
}

fn token_ok(s: &str, max: usize) -> bool {
    (1..=max).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

fn byte_sequence(s: &str) -> Option<Vec<u8>> {
    B64.decode(s.strip_prefix(':')?.strip_suffix(':')?).ok()
}

/// Parses the three headers and checks the digest against `body`.
pub fn parse(signature_input: &str, signature: &str, content_digest_header: &str, body: &[u8]) -> Result<Claim, Refusal> {
    let params = signature_input.trim().strip_prefix(LABEL).and_then(|r| r.strip_prefix('=')).ok_or(Refusal::Malformed)?;
    let rest = params.strip_prefix(COMPONENTS).ok_or(Refusal::Malformed)?;
    let (mut created, mut nonce, mut keyid, mut alg) = (None, None, None, None);
    for p in rest.split(';').skip(1) {
        let (k, v) = p.split_once('=').ok_or(Refusal::Malformed)?;
        let quoted = || v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).filter(|x| !x.contains(['"', '\\'])).map(String::from);
        let slot = match k {
            "created" if created.is_none() => {
                created = Some(v.parse::<i64>().map_err(|_| Refusal::Malformed)?);
                continue;
            }
            "nonce" => &mut nonce,
            "keyid" => &mut keyid,
            "alg" => &mut alg,
            _ => return Err(Refusal::Malformed),
        };
        if slot.is_some() {
            return Err(Refusal::Malformed);
        }
        *slot = Some(quoted().ok_or(Refusal::Malformed)?);
    }
    let (Some(created), Some(nonce), Some(keyid)) = (created, nonce, keyid) else {
        return Err(Refusal::Malformed);
    };
    if alg.as_deref() != Some("ed25519") || !rest.starts_with(';') || !(8..=128).contains(&nonce.len()) || !token_ok(&nonce, 128) {
        return Err(Refusal::Malformed);
    }
    let (host, key_id) = keyid.split_once('#').ok_or(Refusal::Malformed)?;
    let host = Host::parse(host).ok_or(Refusal::Malformed)?;
    if !token_ok(key_id, 64) {
        return Err(Refusal::Malformed);
    }
    let sig = signature.trim().strip_prefix(LABEL).and_then(|r| r.strip_prefix('=')).and_then(byte_sequence).ok_or(Refusal::Malformed)?;
    let signature: [u8; 64] = sig.try_into().map_err(|_| Refusal::Malformed)?;
    let digest = content_digest_header.trim();
    if digest.strip_prefix("sha-256=").and_then(byte_sequence).is_none() {
        return Err(Refusal::Malformed);
    }
    if digest != content_digest(body) {
        return Err(Refusal::Digest);
    }
    Ok(Claim { params: params.to_string(), digest: digest.to_string(), signature, created, nonce, host, key_id: key_id.to_string() })
}

impl Claim {
    /// `created` is within [`MAX_SKEW_SECS`] of `now_secs`: a range check, so a `created` anywhere in i64 cannot overflow.
    pub fn fresh(&self, now_secs: i64) -> bool {
        (now_secs.saturating_sub(MAX_SKEW_SECS)..=now_secs.saturating_add(MAX_SKEW_SECS)).contains(&self.created)
    }

    /// When it was signed, in ms; `None` when that is not a time (it never is once [`Claim::fresh`] passed).
    pub fn created_ms(&self) -> Option<i64> {
        self.created.checked_mul(1000)
    }

    /// The signature over this request (`method`, the receiver's own idea of `target_uri`) verifies with `key`.
    pub fn verify(&self, key: &VerifyingKey, method: &str, target_uri: &str) -> bool {
        let base = signature_base(&[("@method", method), ("@target-uri", target_uri), ("content-digest", &self.digest)], &self.params);
        key.verify_strict(base.as_bytes(), &Signature::from_bytes(&self.signature)).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;

    /// RFC 9421 § B.2.6 ("Signing a Request Using ed25519") with the test key of § B.1.4: the base serialises as the RFC's,
    /// signing it gives the RFC's signature (Ed25519 is deterministic) and the RFC's signature verifies.
    #[test]
    fn rfc9421_ed25519_known_answer() {
        let d: [u8; 32] = URL_SAFE_NO_PAD.decode("n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU").unwrap().try_into().unwrap();
        let x: [u8; 32] = URL_SAFE_NO_PAD.decode("JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs").unwrap().try_into().unwrap();
        let key = SigningKey::from_bytes(&d);
        assert_eq!(key.verifying_key().to_bytes(), x);
        let params = r#"("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519""#;
        let base = signature_base(
            &[
                ("date", "Tue, 20 Apr 2021 02:07:55 GMT"),
                ("@method", "POST"),
                ("@path", "/foo"),
                ("@authority", "example.com"),
                ("content-type", "application/json"),
                ("content-length", "18"),
            ],
            params,
        );
        assert_eq!(
            base,
            "\"date\": Tue, 20 Apr 2021 02:07:55 GMT\n\"@method\": POST\n\"@path\": /foo\n\"@authority\": example.com\n\
             \"content-type\": application/json\n\"content-length\": 18\n\"@signature-params\": (\"date\" \"@method\" \"@path\" \
             \"@authority\" \"content-type\" \"content-length\");created=1618884473;keyid=\"test-key-ed25519\""
        );
        let want = "wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==";
        assert_eq!(B64.encode(key.sign(base.as_bytes()).to_bytes()), want);
        let sig = Signature::from_bytes(&B64.decode(want).unwrap().try_into().unwrap());
        assert!(VerifyingKey::from_bytes(&x).unwrap().verify_strict(base.as_bytes(), &sig).is_ok());
    }

    /// RFC 9530 § B.1's `{"hello": "world"}` digest.
    #[test]
    fn content_digest_is_rfc9530_sha256() {
        assert_eq!(content_digest(b"{\"hello\": \"world\"}"), "sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:");
    }

    fn key(n: u8) -> SigningKey {
        SigningKey::from_bytes(&[n; 32])
    }

    const URI: &str = "https://b.test/fed/v1/inbox";

    fn signed(body: &[u8]) -> Signed {
        sign(&key(1), "a.test#k1", "POST", URI, body, 1_700_000_000, "nonce-1234")
    }

    #[test]
    fn a_signed_request_verifies_and_names_its_portal() {
        let s = signed(b"{}");
        assert_eq!(s.signature_input, r#"fed=("@method" "@target-uri" "content-digest");created=1700000000;nonce="nonce-1234";keyid="a.test#k1";alg="ed25519""#);
        let c = parse(&s.signature_input, &s.signature, &s.content_digest, b"{}").unwrap();
        assert_eq!((c.host.as_str(), c.key_id.as_str(), c.nonce.as_str(), c.created), ("a.test", "k1", "nonce-1234", 1_700_000_000));
        assert!(c.verify(&key(1).verifying_key(), "POST", URI));
        assert!(!c.verify(&key(2).verifying_key(), "POST", URI), "another key");
        assert!(!c.verify(&key(1).verifying_key(), "POST", "https://c.test/fed/v1/inbox"), "another receiver");
        assert!(!c.verify(&key(1).verifying_key(), "PUT", URI), "another method");
        assert!(c.fresh(1_700_000_000 + MAX_SKEW_SECS) && c.fresh(1_700_000_000 - MAX_SKEW_SECS));
        assert!(!c.fresh(1_700_000_000 + MAX_SKEW_SECS + 1) && !c.fresh(1_700_000_000 - MAX_SKEW_SECS - 1));
    }

    /// Review finding 3: `now - created` overflowed for a `created` near either end of i64 (a panic in debug builds, and in
    /// release a value that passed as fresh).
    #[test]
    fn a_created_far_from_now_is_never_fresh() {
        let now: i64 = 1_795_021_070;
        for created in [now.wrapping_add(i64::MIN), i64::MIN, i64::MIN + 1, i64::MAX, -1, 0, now - MAX_SKEW_SECS - 1, now + MAX_SKEW_SECS + 1] {
            let s = signed(b"{}");
            let c = parse(&s.signature_input.replace("created=1700000000", &format!("created={created}")), &s.signature, &s.content_digest, b"{}").unwrap();
            assert!(!c.fresh(now), "{created}");
        }
    }

    #[test]
    fn a_changed_body_or_parameter_is_refused() {
        let s = signed(b"{}");
        assert_eq!(parse(&s.signature_input, &s.signature, &s.content_digest, b"{ }").unwrap_err(), Refusal::Digest);
        // the digest header and body both changed: the digest matches, the signature does not
        let body = b"{\"x\":1}";
        let c = parse(&s.signature_input, &s.signature, &content_digest(body), body).unwrap();
        assert!(!c.verify(&key(1).verifying_key(), "POST", URI));
        // a later `created` (to dodge the skew check) breaks the signature
        let later = s.signature_input.replace("created=1700000000", "created=1700000100");
        let c = parse(&later, &s.signature, &s.content_digest, b"{}").unwrap();
        assert!(!c.verify(&key(1).verifying_key(), "POST", URI));
        // claiming another portal's key id
        let other = s.signature_input.replace("a.test#k1", "b.test#k1");
        assert_eq!(parse(&other, &s.signature, &s.content_digest, b"{}").unwrap().host.as_str(), "b.test");
    }

    #[test]
    fn only_this_profile_parses() {
        let s = signed(b"{}");
        for bad in [
            s.signature_input.replace("fed=", "sig1="),
            s.signature_input.replace(r#" "content-digest""#, ""),
            s.signature_input.replace(r#""@target-uri""#, r#""@path""#),
            s.signature_input.replace(r#"alg="ed25519""#, r#"alg="rsa-pss-sha512""#),
            s.signature_input.replace(r#";alg="ed25519""#, ""),
            s.signature_input.replace(r#";nonce="nonce-1234""#, ""),
            s.signature_input.replace("nonce-1234", "short"),
            s.signature_input.replace("a.test#k1", "a.test"),
            s.signature_input.replace("a.test#k1", "A.test#k1"),
            format!("{};expires=1", s.signature_input),
            format!("{};created=1", s.signature_input),
        ] {
            assert_eq!(parse(&bad, &s.signature, &s.content_digest, b"{}").map(|c| c.key_id).err(), Some(Refusal::Malformed), "{bad}");
        }
        assert_eq!(parse(&s.signature_input, "fed=:AAAA:", &s.content_digest, b"{}").unwrap_err(), Refusal::Malformed);
        assert_eq!(parse(&s.signature_input, &s.signature, "sha-512=:AAAA:", b"{}").unwrap_err(), Refusal::Malformed);
    }
}
