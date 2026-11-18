//! This portal's Ed25519 signing keys (docs/design/company-and-federation.md § 3, Identity).
//!
//! `federation-keys.json` in the data directory, readable by the portal's user only. The last key without `notAfter` signs;
//! a rotated key stays listed with the time it stopped signing, so a peer still verifies what it signed before. Keys that
//! stopped signing more than [`KEEP_RETIRED_MS`] ago are dropped at the next rotation. A revoked key (one that may have
//! leaked) is removed from the list at once, so peers stop accepting it when they next fetch this portal's keys (within
//! the hour).

use anyhow::Context;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ed25519_dalek::{SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const FILE: &str = "federation-keys.json";
pub const KEEP_RETIRED_MS: i64 = 30 * 24 * 3600 * 1000;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredKey {
    id: String,
    secret: String,
    created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    not_after: Option<i64>,
}

#[derive(Serialize, Deserialize, Default)]
struct KeyFile {
    keys: Vec<StoredKey>,
}

/// A key as peers see it.
#[derive(Debug, Clone)]
pub struct PublicKey {
    pub id: String,
    pub key: VerifyingKey,
    /// Signatures made after this (ms) are not accepted with this key.
    pub not_after: Option<i64>,
}

impl PublicKey {
    pub fn to_json(&self) -> Value {
        let mut v = json!({"id": self.id, "alg": "ed25519", "pub": B64.encode(self.key.to_bytes())});
        if let Some(t) = self.not_after {
            v["notAfter"] = json!(t);
        }
        v
    }

    /// Valid for a signature made at `created_ms`.
    pub fn covers(&self, created_ms: i64) -> bool {
        self.not_after.is_none_or(|t| created_ms <= t)
    }
}

/// The signing key and every key still published.
pub struct KeyRing {
    pub current_id: String,
    pub current: SigningKey,
    pub published: Vec<PublicKey>,
}

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

fn new_key(now: i64) -> StoredKey {
    let bytes: [u8; 32] = rand::random();
    let suffix: [u8; 2] = rand::random();
    StoredKey { id: format!("k{}{}", now / 1000, hex::encode(suffix)), secret: B64.encode(bytes), created_at: now, not_after: None }
}

fn read(dir: &Path) -> anyhow::Result<Option<KeyFile>> {
    let p = path(dir);
    match std::fs::read(&p) {
        Ok(b) => Ok(Some(serde_json::from_slice(&b).with_context(|| format!("{} is not a federation key file", p.display()))?)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).with_context(|| format!("cannot read {}", p.display())),
    }
}

/// Written next to the real file and renamed over it, so a crash never leaves half a key file.
fn write(dir: &Path, f: &KeyFile) -> anyhow::Result<()> {
    let p = path(dir);
    let tmp = dir.join(format!("{FILE}.tmp"));
    let bytes = serde_json::to_vec_pretty(f)?;
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    {
        use std::io::Write;
        let mut file = o.open(&tmp).with_context(|| format!("cannot write {}", tmp.display()))?;
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    std::fs::rename(&tmp, &p).with_context(|| format!("cannot write {}", p.display()))?;
    Ok(())
}

fn ring(f: &KeyFile) -> anyhow::Result<KeyRing> {
    let mut published = Vec::new();
    let mut current = None;
    for k in &f.keys {
        let bytes: [u8; 32] = B64.decode(&k.secret).ok().and_then(|b| b.try_into().ok()).with_context(|| format!("key {} is damaged", k.id))?;
        let sk = SigningKey::from_bytes(&bytes);
        published.push(PublicKey { id: k.id.clone(), key: sk.verifying_key(), not_after: k.not_after });
        if k.not_after.is_none() {
            current = Some((k.id.clone(), sk));
        }
    }
    let (current_id, current) = current.context("the federation key file has no current key")?;
    Ok(KeyRing { current_id, current, published })
}

/// The keys in `dir`, made on first use.
pub fn load_or_create(dir: &Path, now: i64) -> anyhow::Result<KeyRing> {
    if let Some(f) = read(dir)? {
        return ring(&f);
    }
    let f = KeyFile { keys: vec![new_key(now)] };
    write(dir, &f)?;
    tracing::info!(file = %path(dir).display(), "federation: made this portal's signing key");
    ring(&f)
}

/// Starts signing with a new key; the old one stays published with `notAfter = now`. Returns the new key's id. A running
/// portal reads its keys at start, so restart it afterwards.
pub fn rotate(dir: &Path, now: i64) -> anyhow::Result<String> {
    let mut f = read(dir)?.unwrap_or_default();
    for k in &mut f.keys {
        k.not_after.get_or_insert(now);
    }
    f.keys.retain(|k| k.not_after.is_none_or(|t| now - t < KEEP_RETIRED_MS));
    let k = new_key(now);
    let id = k.id.clone();
    f.keys.push(k);
    write(dir, &f)?;
    Ok(id)
}

/// Removes key `id` from the published keys. Revoking the key that signs first starts signing with a new one, whose id is
/// returned. A running portal reads its keys at start, so restart it afterwards.
pub fn revoke(dir: &Path, id: &str, now: i64) -> anyhow::Result<Option<String>> {
    let mut f = read(dir)?.context("this portal has no federation keys")?;
    let Some(i) = f.keys.iter().position(|k| k.id == id) else {
        anyhow::bail!("no federation key {id}; the keys are {}", f.keys.iter().map(|k| k.id.as_str()).collect::<Vec<_>>().join(", "));
    };
    let next = f.keys[i].not_after.is_none().then(|| new_key(now));
    f.keys.remove(i);
    let id = next.as_ref().map(|k| k.id.clone());
    f.keys.extend(next);
    write(dir, &f)?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_made_once_kept_private_and_rotation_keeps_the_old_one_listed() {
        let dir = tempfile::tempdir().unwrap();
        let a = load_or_create(dir.path(), 1_000).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(dir.path().join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let again = load_or_create(dir.path(), 2_000).unwrap();
        assert_eq!((again.current_id.as_str(), again.current.to_bytes()), (a.current_id.as_str(), a.current.to_bytes()));

        let id = rotate(dir.path(), 5_000).unwrap();
        let r = load_or_create(dir.path(), 6_000).unwrap();
        assert_eq!(r.current_id, id);
        assert_ne!(r.current.to_bytes(), a.current.to_bytes());
        let old = r.published.iter().find(|k| k.id == a.current_id).unwrap();
        assert_eq!(old.not_after, Some(5_000));
        assert!(old.covers(5_000) && !old.covers(5_001));
        assert_eq!(old.to_json()["notAfter"], 5_000);

        // a key retired long ago goes at the next rotation
        rotate(dir.path(), 5_000 + KEEP_RETIRED_MS).unwrap();
        let r = load_or_create(dir.path(), 0).unwrap();
        assert!(!r.published.iter().any(|k| k.id == a.current_id));
        assert_eq!(r.published.len(), 2);
    }

    #[test]
    fn a_revoked_key_is_no_longer_published() {
        let dir = tempfile::tempdir().unwrap();
        let a = load_or_create(dir.path(), 1_000).unwrap();
        let b = rotate(dir.path(), 2_000).unwrap();
        // a retired key goes at once
        assert_eq!(revoke(dir.path(), &a.current_id, 3_000).unwrap(), None);
        let r = load_or_create(dir.path(), 0).unwrap();
        assert_eq!(r.published.iter().map(|k| k.id.as_str()).collect::<Vec<_>>(), [b.as_str()]);
        // the signing key goes too, and a new one signs
        let c = revoke(dir.path(), &b, 4_000).unwrap().expect("a new signing key");
        let r = load_or_create(dir.path(), 0).unwrap();
        assert_eq!((r.current_id.as_str(), r.published.len()), (c.as_str(), 1));
        assert!(revoke(dir.path(), "k-nope", 5_000).is_err());
    }
}
