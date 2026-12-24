//! Sealing for Mini's personal data at rest (decision D7, `docs/design/data-protection.md`).
//!
//! `mini-seal` is the cryptographic foundation of the data-protection plan: no SQLite, no HTTP, no host
//! types. `mini-store` and `mini-host` call into it (the next wave).
//!
//! | Module | What it owns | Design |
//! | --- | --- | --- |
//! | [`sealer`], [`envelope`], [`aad`] | XChaCha20-Poly1305 field sealing, the versioned envelope, per-value context binding | §§ 4, 5 |
//! | [`keyring`] | `keyring.json`: root key, a data key per store, key slots (OS, recovery, passphrase), rotation | § 4 |
//! | [`osstore`] | `OsKeyStore` and the macOS Keychain, Windows DPAPI, Linux Secret Service, memory and key-file stores | § 10 |
//! | [`recovery`], [`export`] | recovery key format with typo detection; Copy and Download text (D13) | §§ 9, 12 |
//! | [`kdf`] | Argon2id for the passphrase slot | § 10 |
//! | [`backup`] | the `.minibackup` container: versioned, chunked, authenticated, sealed with a key from a passphrase or the recovery key | § 9 |
//! | [`migrate`] | resumable sealing of plaintext and re-sealing after rotation | § 9 |
//!
//! A first-run sequence:
//!
//! ```no_run
//! use mini_seal::{keyring::{Keyring, CreateOptions}, osstore::default_os_store, aad::Aad, sealer::Sealer};
//! # fn main() -> mini_seal::Result<()> {
//! let dir = std::path::Path::new("/profile/keys");
//! let os = default_os_store(dir);
//! let created = Keyring::create(dir, &CreateOptions::new(&["kv", "activity", "requests"]), &*os)?;
//! let key_text = mini_seal::export::clipboard_text(&created.recovery_key); // show once, with Copy and Download
//! let sealer = created.unlocked.sealer("kv")?;
//! let aad = Aad::new("kv", "kv", "value").key("dev.mini.agent").key("conv:1");
//! let stored = sealer.seal_text("{\"hello\":\"world\"}", &aad)?; // "mini-seal:1:1:…"
//! assert_eq!(&**sealer.open_text(&stored, &aad)?, "{\"hello\":\"world\"}");
//! # drop(key_text); Ok(()) }
//! ```
//!
//! Blocking: Argon2id and the OS keystores block (and may show a system prompt). Call them from
//! `spawn_blocking`.
//!
//! Errors never contain secrets and have stable `code()`s; unlock failures map to the Locked screen through
//! `SealError::lock_reason()`.

#![deny(unsafe_code)]

pub mod aad;
pub mod backup;
pub mod envelope;
pub mod error;
pub mod export;
pub mod kdf;
pub mod keyring;
pub mod migrate;
pub mod osstore;
pub mod recovery;
pub mod sealer;
mod util;

pub use aad::{Aad, AadRef};
pub use envelope::{classify_text, is_sealed_text, Classification, KeyId};
pub use error::{LockReason, Result, SealError};
pub use keyring::{CreateOptions, Keyring, SlotKind, Unlocked};
pub use osstore::{default_os_store, OsKeyStore, ProtectionLevel};
pub use recovery::RecoveryKey;
pub use sealer::{DataKey, Sealer, XChaChaSealer};
