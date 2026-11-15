//! Profile-scoped named tunnel secrets in Mini's existing platform keystore.
use mini_seal::osstore::{Availability, OsKeyStore, OsStoreError, ProtectionLevel};
use mini_store::Store;
use sha2::{Digest, Sha256};
use std::{path::Path, sync::Arc};
use zeroize::Zeroizing;

/// Share the selected backend with data protection, including the test backend.
pub(crate) struct SharedStore(pub Arc<dyn OsKeyStore>);
impl OsKeyStore for SharedStore {
    fn backend(&self) -> &'static str {
        self.0.backend()
    }
    fn level(&self) -> ProtectionLevel {
        self.0.level()
    }
    fn availability(&self) -> Availability {
        self.0.availability()
    }
    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
        self.0.create(account, secret)
    }
    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        self.0.read(account)
    }
    fn delete(&self, account: &str) -> Result<(), OsStoreError> {
        self.0.delete(account)
    }
}

pub(super) struct Credentials {
    backend: Arc<dyn OsKeyStore>,
    prefix: String,
}

impl Credentials {
    pub fn new(profile: &Path, backend: Arc<dyn OsKeyStore>) -> anyhow::Result<Self> {
        let path = profile.canonicalize()?;
        let prefix = format!(
            "relay-{}-",
            hex::encode(Sha256::digest(path.as_os_str().as_encoded_bytes()))
        );
        Ok(Self { backend, prefix })
    }

    fn account(&self, store: &Store) -> anyhow::Result<Option<String>> {
        let value = store
            .setting_get("relay.credential")
            .map_err(|e| anyhow::anyhow!(e.message))?;
        Ok(value.and_then(|v| v.as_str().map(str::to_owned)))
    }

    fn owns(&self, account: &str) -> bool {
        account.starts_with(&self.prefix)
            && account.len() == self.prefix.len() + 32
            && account[self.prefix.len()..]
                .bytes()
                .all(|b| b.is_ascii_hexdigit())
    }

    pub fn load(&self, store: &Store) -> anyhow::Result<Zeroizing<String>> {
        let Some(account) = self.account(store)? else {
            return Ok(Zeroizing::new(String::new()));
        };
        anyhow::ensure!(
            self.owns(&account),
            "Named tunnel credential belongs to another profile. Re-enter the token."
        );
        anyhow::ensure!(
            self.backend.level() >= ProtectionLevel::Standard,
            "Named tunnel tokens require a secure platform credential store."
        );
        let bytes = self.backend.read(&account).map_err(|_| {
            anyhow::anyhow!("Cannot read named tunnel token from the platform credential store.")
        })?;
        Ok(Zeroizing::new(std::str::from_utf8(&bytes)?.to_owned()))
    }

    /// Create, publish the non-secret reference, then retire the previous entry.
    /// A failed write never destroys the still-configured credential.
    pub fn save(&self, store: &Store, token: &str) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.backend.level() >= ProtectionLevel::Standard,
            "Named tunnel tokens require a secure platform credential store."
        );
        // A copied profile can replace its credential, but must never delete the original profile's entry.
        let old = self.account(store)?.filter(|account| self.owns(account));
        let new =
            (!token.is_empty()).then(|| format!("{}{:032x}", self.prefix, rand::random::<u128>()));
        if let Some(account) = &new {
            self.backend
                .create(account, token.as_bytes())
                .map_err(|_| {
                    anyhow::anyhow!(
                        "Cannot save named tunnel token in the platform credential store."
                    )
                })?;
        }
        if let Err(e) = store.setting_set("relay.credential", &serde_json::json!(new)) {
            if let Some(account) = &new {
                let _ = self.backend.delete(account);
            }
            anyhow::bail!(
                "Cannot save named tunnel credential reference: {}",
                e.message
            );
        }
        if let Some(account) = old {
            if self.backend.delete(&account).is_err() {
                tracing::warn!(
                    "could not retire an unused relay credential from the platform store"
                );
            }
        }
        Ok(())
    }
}
