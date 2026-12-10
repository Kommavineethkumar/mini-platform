//! A channel's bot token: the secret in the OS keystore, a non-secret reference in settings.
//! Blocking (keystore, disk): call from `spawn_blocking`.
use mini_seal::osstore::{OsKeyStore, ProtectionLevel};
use mini_store::Store;
use sha2::{Digest, Sha256};
use std::{path::Path, sync::Arc};
use zeroize::Zeroizing;

/// Profile-scoped bot tokens, with the same create / publish / retire order as `relay::credentials`.
pub struct Secrets {
    backend: Arc<dyn OsKeyStore>,
    prefix: String,
}

impl Secrets {
    pub fn new(profile: &Path, backend: Arc<dyn OsKeyStore>) -> anyhow::Result<Self> {
        let path = profile.canonicalize()?;
        let prefix = format!("channels-{}-", hex::encode(Sha256::digest(path.as_os_str().as_encoded_bytes())));
        Ok(Self { backend, prefix })
    }

    /// The keystore account `channel`'s setting points at, if any.
    fn account(store: &Store, channel: &str) -> anyhow::Result<Option<String>> {
        let value = store.setting_get(&setting(channel)).map_err(|e| anyhow::anyhow!(e.message))?;
        Ok(value.and_then(|v| v.as_str().map(str::to_owned)))
    }

    fn owns(&self, account: &str) -> bool {
        account.strip_prefix(&self.prefix).is_some_and(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()))
    }

    /// The saved token, or `None` when the channel has none.
    pub fn load(&self, store: &Store, channel: &str) -> anyhow::Result<Option<Zeroizing<String>>> {
        let Some(account) = Self::account(store, channel)? else {
            return Ok(None);
        };
        anyhow::ensure!(self.owns(&account), "The bot token belongs to another profile. Paste it again.");
        anyhow::ensure!(
            self.backend.level() >= ProtectionLevel::Standard,
            "Bot tokens require a secure platform credential store."
        );
        let bytes = self
            .backend
            .read(&account)
            .map_err(|_| anyhow::anyhow!("Cannot read the bot token from the platform credential store."))?;
        let token = std::str::from_utf8(&bytes)
            .map_err(|_| anyhow::anyhow!("The saved bot token is unreadable. Paste it again."))?;
        Ok(Some(Zeroizing::new(token.to_owned())))
    }

    /// Replace (`Some`) or remove (`None`) the token.
    ///
    /// Replacing: create, publish the non-secret reference, then retire the previous entry, so a failed
    /// write never destroys the token still configured.
    ///
    /// Removing goes the other way round, the secret first and then the reference to it. If the keystore
    /// will not let go, that is an error and the reference still names the entry, so removing can be tried
    /// again; the other order would report a token removed that is still in the keystore with nothing
    /// pointing at it.
    pub fn save(&self, store: &Store, channel: &str, token: Option<&str>) -> anyhow::Result<()> {
        anyhow::ensure!(token.is_none_or(valid_token), "That does not look like a bot token.");
        anyhow::ensure!(
            token.is_none() || self.backend.level() >= ProtectionLevel::Standard,
            "Bot tokens require a secure platform credential store."
        );
        // A copied profile can replace its token, but must never delete the original profile's entry.
        let old = Self::account(store, channel)?.filter(|account| self.owns(account));
        let Some(token) = token else {
            if let Some(account) = old {
                self.backend
                    .delete(&account)
                    .map_err(|_| anyhow::anyhow!("Cannot remove the bot token from the platform credential store."))?;
            }
            return store
                .setting_delete(&setting(channel))
                .map_err(|e| anyhow::anyhow!("Cannot remove the bot token reference: {}", e.message));
        };
        let new = format!("{}{:032x}", self.prefix, rand::random::<u128>());
        self.backend
            .create(&new, token.as_bytes())
            .map_err(|_| anyhow::anyhow!("Cannot save the bot token in the platform credential store."))?;
        if let Err(e) = store.setting_set(&setting(channel), &serde_json::json!(new)) {
            let _ = self.backend.delete(&new);
            anyhow::bail!("Cannot save the bot token reference: {}", e.message);
        }
        if let Some(account) = old {
            // The new token is saved and is the one in use; failing the call now would only hide that. The
            // old entry, which nothing points at any more, is left behind.
            if self.backend.delete(&account).is_err() {
                tracing::warn!("could not retire an unused channel credential from the platform store");
            }
        }
        Ok(())
    }
}

/// The settings key holding the keystore reference (never the token) for `channel`.
fn setting(channel: &str) -> String {
    format!("channels.{channel}.credential")
}

/// 1..=256 bytes, no control characters, no whitespace.
pub fn valid_token(token: &str) -> bool {
    (1..=256).contains(&token.len()) && !token.chars().any(|c| c.is_control() || c.is_whitespace())
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_seal::osstore::MemoryKeyStore;

    const TOKEN: &str = "123456789:AAH-secret_bot_token_value";

    fn fixture() -> (tempfile::TempDir, Store, MemoryKeyStore, Secrets) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open_in_memory().unwrap();
        let keys = MemoryKeyStore::new();
        let secrets = Secrets::new(dir.path(), Arc::new(keys.clone())).unwrap();
        (dir, store, keys, secrets)
    }

    fn reference(store: &Store) -> Option<String> {
        store.setting_get("channels.telegram.credential").unwrap().and_then(|v| v.as_str().map(str::to_owned))
    }

    #[test]
    fn valid_token_cases() {
        assert!(valid_token(TOKEN));
        assert!(valid_token("x"));
        assert!(valid_token(&"x".repeat(256)));
        assert!(!valid_token(""));
        assert!(!valid_token(&"x".repeat(257)));
        assert!(!valid_token("has space"));
        assert!(!valid_token("tab\there"));
        assert!(!valid_token("line\nbreak"));
        assert!(!valid_token("nul\0byte"));
        assert!(!valid_token("nbsp\u{a0}inside"));
    }

    #[test]
    fn save_load_delete_round_trip() {
        let (_dir, store, keys, secrets) = fixture();
        assert!(secrets.load(&store, "telegram").unwrap().is_none());

        secrets.save(&store, "telegram", Some(TOKEN)).unwrap();
        assert_eq!(secrets.load(&store, "telegram").unwrap().as_deref().map(String::as_str), Some(TOKEN));
        let account = reference(&store).unwrap();
        assert_eq!(keys.read(&account).unwrap().as_slice(), TOKEN.as_bytes());

        secrets.save(&store, "telegram", None).unwrap();
        assert!(secrets.load(&store, "telegram").unwrap().is_none());
        assert_eq!(reference(&store), None);
        assert!(keys.read(&account).is_err(), "the keystore entry is retired");
    }

    #[test]
    fn a_token_the_keystore_will_not_delete_is_not_reported_removed() {
        let (_dir, store, keys, secrets) = fixture();
        secrets.save(&store, "telegram", Some(TOKEN)).unwrap();
        let account = reference(&store).unwrap();
        keys.set_unavailable(Some("locked"));
        let error = secrets.save(&store, "telegram", None).unwrap_err().to_string();
        assert!(!error.contains("AAH-secret"), "{error}");
        // The reference still points at the entry, so removing it can be tried again.
        assert_eq!(reference(&store).as_deref(), Some(account.as_str()));
        keys.set_unavailable(None);
        secrets.save(&store, "telegram", None).unwrap();
        assert_eq!(reference(&store), None);
        assert!(keys.is_empty(), "the token was left in the keystore");
    }

    #[test]
    fn settings_hold_a_reference_and_never_the_token() {
        let (_dir, store, _keys, secrets) = fixture();
        secrets.save(&store, "telegram", Some(TOKEN)).unwrap();
        let all = serde_json::to_string(&store.settings_all().unwrap()).unwrap();
        assert!(!all.contains(TOKEN), "{all}");
        assert!(!all.contains("AAH-secret"), "{all}");
        let account = reference(&store).unwrap();
        assert!(account.starts_with("channels-") && secrets.owns(&account), "{account}");
        assert!(account.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), "{account}");
    }

    #[test]
    fn replacing_a_token_retires_the_old_entry() {
        let (_dir, store, keys, secrets) = fixture();
        secrets.save(&store, "telegram", Some(TOKEN)).unwrap();
        let first = reference(&store).unwrap();
        secrets.save(&store, "telegram", Some("987:second")).unwrap();
        let second = reference(&store).unwrap();
        assert_ne!(first, second);
        assert!(keys.read(&first).is_err());
        assert_eq!(secrets.load(&store, "telegram").unwrap().as_deref().map(String::as_str), Some("987:second"));
    }

    #[test]
    fn channels_are_independent() {
        let (_dir, store, _keys, secrets) = fixture();
        secrets.save(&store, "telegram", Some(TOKEN)).unwrap();
        assert!(secrets.load(&store, "other").unwrap().is_none());
        secrets.save(&store, "other", None).unwrap();
        assert!(secrets.load(&store, "telegram").unwrap().is_some());
    }

    #[test]
    fn an_invalid_token_is_refused_without_echoing_it() {
        let (_dir, store, _keys, secrets) = fixture();
        let error = secrets.save(&store, "telegram", Some("bad token 123:SECRET")).unwrap_err().to_string();
        assert!(!error.contains("SECRET"), "{error}");
        assert_eq!(reference(&store), None);
    }

    #[test]
    fn a_weak_keystore_refuses_to_hold_a_token() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open_in_memory().unwrap();
        let weak = MemoryKeyStore::with_level(ProtectionLevel::Weak);
        let secrets = Secrets::new(dir.path(), Arc::new(weak)).unwrap();
        assert!(secrets.save(&store, "telegram", Some(TOKEN)).is_err());
        assert_eq!(reference(&store), None);
        secrets.save(&store, "telegram", None).unwrap(); // removing needs no keystore
    }

    #[test]
    fn another_profiles_reference_is_refused_and_its_entry_left_alone() {
        let (_dir, store, keys, secrets) = fixture();
        secrets.save(&store, "telegram", Some(TOKEN)).unwrap();
        let account = reference(&store).unwrap();

        // The same settings opened under a copied profile.
        let copy = tempfile::tempdir().unwrap();
        let other = Secrets::new(copy.path(), Arc::new(keys.clone())).unwrap();
        assert!(other.load(&store, "telegram").is_err());
        other.save(&store, "telegram", Some("987:copy")).unwrap();
        assert_eq!(keys.read(&account).unwrap().as_slice(), TOKEN.as_bytes(), "the original entry survives");
        assert_eq!(other.load(&store, "telegram").unwrap().as_deref().map(String::as_str), Some("987:copy"));
    }
}
