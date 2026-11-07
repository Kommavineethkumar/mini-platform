//! Associated data: where a sealed value lives.
//!
//! The AEAD authenticates this context together with the ciphertext, so a sealed value copied to another
//! store, table, column or key fails to open. Without it, someone with write access to the database file
//! could swap two rows' ciphertexts (or a row's `summary` and `json`) and Mini would decrypt both happily.
//!
//! The design document (§ 4) lists "table | namespace | key | schema version". This adds the store and the
//! column, because a row can hold several sealed columns of the same key.

use crate::envelope::KeyId;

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

    /// Canonical bytes: domain tag, length-prefixed fields, then the envelope header (version, key id),
    /// so a changed header also fails authentication.
    pub(crate) fn encode(&self, version: u8, kid: KeyId) -> Vec<u8> {
        fn field(out: &mut Vec<u8>, s: &str) {
            out.extend_from_slice(&(s.len() as u32).to_le_bytes());
            out.extend_from_slice(s.as_bytes());
        }
        let mut out = Vec::with_capacity(64);
        out.extend_from_slice(b"mini-seal.aad.v1\0");
        field(&mut out, &self.store);
        field(&mut out, &self.table);
        field(&mut out, &self.column);
        out.extend_from_slice(&(self.key.len() as u32).to_le_bytes());
        for k in &self.key {
            field(&mut out, k);
        }
        out.extend_from_slice(&self.schema.to_le_bytes());
        out.push(version);
        out.extend_from_slice(&kid.0.to_be_bytes());
        out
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
