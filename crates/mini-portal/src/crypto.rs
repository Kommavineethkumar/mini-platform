//! Small cryptographic helpers shared by persistence and service layers.

use sha2::{Digest, Sha256};

/// RFC 2104 HMAC-SHA256, returned as lowercase hexadecimal.
pub fn hmac_sha256(secret: &[u8], body: &[u8]) -> String {
    const BLOCK: usize = 64;
    let mut key = if secret.len() > BLOCK {
        Sha256::digest(secret).to_vec()
    } else {
        secret.to_vec()
    };
    key.resize(BLOCK, 0);
    let mut inner = Vec::with_capacity(BLOCK + body.len());
    let mut outer = Vec::with_capacity(BLOCK + 32);
    inner.extend(key.iter().map(|b| b ^ 0x36));
    inner.extend_from_slice(body);
    outer.extend(key.iter().map(|b| b ^ 0x5c));
    outer.extend_from_slice(&Sha256::digest(inner));
    hex::encode(Sha256::digest(outer))
}
