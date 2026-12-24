//! Associated data: where a sealed value lives.
//!
//! The AEAD authenticates this context together with the ciphertext, so a sealed value copied to another
//! store, table, column or key fails to open. Without it, someone with write access to the database file
//! could swap two rows' ciphertexts (or a row's `summary` and `json`) and Mini would decrypt both happily.
//!
//! The design document (§ 4) lists "table | namespace | key | schema version". This adds the store and the
//! column, because a row can hold several sealed columns of the same key.

use crate::envelope::KeyId;

/// Borrowed context a value is bound to (zero heap allocation on hot seal/open paths).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AadRef<'a> {
    pub store: &'a str,
    pub table: &'a str,
    pub column: &'a str,
    pub keys: &'a [&'a str],
    pub schema: u32,
}

impl<'a> AadRef<'a> {
    #[inline]
    pub const fn new(store: &'a str, table: &'a str, column: &'a str, keys: &'a [&'a str]) -> Self {
        Self {
            store,
            table,
            column,
            keys,
            schema: 1,
        }
    }

    #[inline]
    pub const fn schema(mut self, version: u32) -> Self {
        self.schema = version;
        self
    }

    #[inline]
    pub(crate) fn encode_buf(&self, version: u8, kid: KeyId) -> AadBuf {
        encode_aad_parts(self.store, self.table, self.column, self.keys.iter().copied(), self.keys.len(), self.schema, version, kid)
    }
}

const AAD_STACK_CAP: usize = 256;

/// Stack-backed encoded AAD buffer (zero heap allocation for typical AADs <= 256 bytes).
pub(crate) struct AadBuf {
    stack: [u8; AAD_STACK_CAP],
    len: usize,
    overflow: Option<Vec<u8>>,
}

impl AadBuf {
    #[inline]
    pub(crate) fn as_slice(&self) -> &[u8] {
        match &self.overflow {
            Some(v) => v.as_slice(),
            None => &self.stack[..self.len],
        }
    }
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn encode_aad_parts<'a, I>(
    store: &str,
    table: &str,
    column: &str,
    keys: I,
    keys_len: usize,
    schema: u32,
    version: u8,
    kid: KeyId,
) -> AadBuf
where
    I: Iterator<Item = &'a str> + Clone,
{
    const DOMAIN: &[u8] = b"mini-seal.aad.v1\0";
    let mut total = DOMAIN.len() + 4 + store.len() + 4 + table.len() + 4 + column.len() + 4 + 4 + 1 + 4;
    for k in keys.clone() {
        total += 4 + k.len();
    }
    if total <= AAD_STACK_CAP {
        let mut stack = [0u8; AAD_STACK_CAP];
        let mut pos = 0usize;
        let mut push = |bytes: &[u8]| {
            stack[pos..pos + bytes.len()].copy_from_slice(bytes);
            pos += bytes.len();
        };
        push(DOMAIN);
        push(&(store.len() as u32).to_le_bytes());
        push(store.as_bytes());
        push(&(table.len() as u32).to_le_bytes());
        push(table.as_bytes());
        push(&(column.len() as u32).to_le_bytes());
        push(column.as_bytes());
        push(&(keys_len as u32).to_le_bytes());
        for k in keys {
            push(&(k.len() as u32).to_le_bytes());
            push(k.as_bytes());
        }
        push(&schema.to_le_bytes());
        push(&[version]);
        push(&kid.0.to_be_bytes());
        AadBuf {
            stack,
            len: pos,
            overflow: None,
        }
    } else {
        let mut out = Vec::with_capacity(total);
        out.extend_from_slice(DOMAIN);
        for s in [store, table, column] {
            out.extend_from_slice(&(s.len() as u32).to_le_bytes());
            out.extend_from_slice(s.as_bytes());
        }
        out.extend_from_slice(&(keys_len as u32).to_le_bytes());
        for k in keys {
            out.extend_from_slice(&(k.len() as u32).to_le_bytes());
            out.extend_from_slice(k.as_bytes());
        }
        out.extend_from_slice(&schema.to_le_bytes());
        out.push(version);
        out.extend_from_slice(&kid.0.to_be_bytes());
        AadBuf {
            stack: [0u8; AAD_STACK_CAP],
            len: 0,
            overflow: Some(out),
        }
    }
}

/// Context a value is bound to. Build one per value: `Aad::new("kv", "kv", "value").key(ns).key(k)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Aad {
    store: String,
    table: String,
    column: String,
    key: Vec<String>,
    schema: u32,
}

impl Aad {
    /// `store` names the key domain (`kv`, `activity`, `requests`), `table` and `column` the SQL location.
    pub fn new(
        store: impl Into<String>,
        table: impl Into<String>,
        column: impl Into<String>,
    ) -> Self {
        Self {
            store: store.into(),
            table: table.into(),
            column: column.into(),
            key: Vec::new(),
            schema: 1,
        }
    }

    /// Add one component of the row's identity (a namespace, a key, a primary key). Order matters;
    /// components are length-prefixed so `("ab","c")` and `("a","bc")` differ.
    pub fn key(mut self, part: impl Into<String>) -> Self {
        self.key.push(part.into());
        self
    }

    /// The schema version of the sealed payload (bump when the plaintext's meaning changes).
    pub fn schema(mut self, version: u32) -> Self {
        self.schema = version;
        self
    }

    pub fn store(&self) -> &str {
        &self.store
    }

    /// Stack-backed canonical AAD bytes (zero heap allocation for AADs <= 256 bytes).
    #[inline]
    pub(crate) fn encode_buf(&self, version: u8, kid: KeyId) -> AadBuf {
        encode_aad_parts(
            &self.store,
            &self.table,
            &self.column,
            self.key.iter().map(String::as_str),
            self.key.len(),
            self.schema,
            version,
            kid,
        )
    }

    /// Canonical bytes: domain tag, length-prefixed fields, then the envelope header (version, key id),
    /// so a changed header also fails authentication.
    #[cfg(test)]
    pub(crate) fn encode(&self, version: u8, kid: KeyId) -> Vec<u8> {
        self.encode_buf(version, kid).as_slice().to_vec()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encoding_is_unambiguous() {
        let k = KeyId(1);
        let a = Aad::new("kv", "kv", "value")
            .key("ab")
            .key("c")
            .encode(1, k);
        let b = Aad::new("kv", "kv", "value")
            .key("a")
            .key("bc")
            .encode(1, k);
        let c = Aad::new("kv", "kv", "value").key("abc").encode(1, k);
        assert_ne!(a, b);
        assert_ne!(a, c);
        assert_ne!(
            Aad::new("kv", "kv", "value").encode(1, k),
            Aad::new("kvk", "v", "value").encode(1, k)
        );
        assert_ne!(
            Aad::new("a", "bc", "d").encode(1, k),
            Aad::new("ab", "c", "d").encode(1, k)
        );
        assert_ne!(
            a,
            Aad::new("kv", "kv", "value")
                .key("ab")
                .key("c")
                .schema(2)
                .encode(1, k)
        );
        assert_ne!(
            a,
            Aad::new("kv", "kv", "value")
                .key("ab")
                .key("c")
                .encode(1, KeyId(2))
        );
    }
}
