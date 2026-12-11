//! A channel's credential (a bot token, or several fields packed into one text): the secret in the OS
//! keystore, a non-secret reference in settings. Blocking (keystore, disk): call from `spawn_blocking`.
use super::adapter::CredentialField;
use mini_seal::osstore::{OsKeyStore, ProtectionLevel};
use mini_store::Store;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path, sync::Arc};
use zeroize::{Zeroize, Zeroizing};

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
        anyhow::ensure!(token.is_none_or(valid_secret), "That does not look like a bot token.");
        self.put(store, channel, token)
    }

    /// [`save`](Self::save) for a record the host made itself (an adapter's note of what it holds elsewhere,
    /// which can hold an address): kept the same way, and held to [`RECORD_MAX`] instead of the rule for a
    /// credential the owner types, which stays what it is.
    pub fn keep(&self, store: &Store, name: &str, record: Option<&str>) -> anyhow::Result<()> {
        anyhow::ensure!(record.is_none_or(valid_record), "That record cannot be kept.");
        self.put(store, name, record)
    }

    fn put(&self, store: &Store, channel: &str, token: Option<&str>) -> anyhow::Result<()> {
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

/// The longest record [`Secrets::keep`] takes.
const RECORD_MAX: usize = 4096;

/// A record of the host's own making: one line of text, up to [`RECORD_MAX`] bytes.
fn valid_record(record: &str) -> bool {
    (1..=RECORD_MAX).contains(&record.len()) && !record.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// The fields of a packed several-field credential, or `None` when `secret` is not one.
fn unpack(secret: &str) -> Option<BTreeMap<String, Zeroizing<String>>> {
    let fields: BTreeMap<String, String> = serde_json::from_str(secret).ok()?;
    Some(fields.into_iter().map(|(key, value)| (key, Zeroizing::new(value))).collect())
}

/// What the keystore will hold: one token, or several packed by [`pack`], each held to the token rule.
fn valid_secret(secret: &str) -> bool {
    match unpack(secret) {
        Some(fields) => !fields.is_empty() && fields.values().all(|value| valid_token(value)),
        None => valid_token(secret),
    }
}

/// Whether `secret` is a whole credential for a platform with these `fields`: what [`pack`] makes of them.
pub fn fits(fields: &[CredentialField], secret: &str) -> bool {
    match fields {
        [] => false,
        [_] => valid_token(secret),
        _ => unpack(secret).is_some_and(|given| {
            given.len() == fields.len() && fields.iter().all(|field| given.get(field.key).is_some_and(|value| valid_token(value)))
        }),
    }
}

/// The one text a channel's credential is kept and handed to its adapter as: the value itself for a single
/// field, otherwise a JSON object of key to value, keys in order, so equal credentials pack to equal text.
///
/// Every field is required and nothing else is accepted. The error names a field by its label and never
/// repeats anything that was sent: a value pasted where a key belongs is as secret as any other.
pub fn pack(fields: &[CredentialField], values: &BTreeMap<String, Zeroizing<String>>) -> Result<Zeroizing<String>, String> {
    if fields.is_empty() {
        return Err("This channel has no credentials to save.".to_owned());
    }
    if values.keys().any(|key| !fields.iter().any(|field| field.key == key)) {
        return Err("That is not one of this channel's credentials.".to_owned());
    }
    let mut packed = BTreeMap::new();
    for field in fields {
        let value = values.get(field.key).ok_or_else(|| format!("{} is missing.", field.label))?;
        if !valid_token(value) {
            return Err(format!("{} does not look right: 1 to 256 characters, no spaces.", field.label));
        }
        packed.insert(field.key, value.as_str());
    }
    if let [only] = fields {
        return packed.get(only.key).map(|value| Zeroizing::new((*value).to_owned())).ok_or_else(|| format!("{} is missing.", only.label));
    }
    let mut text = serde_json::to_string(&packed).map_err(|_| "Cannot read those credentials.".to_owned())?;
    let out = Zeroizing::new(text.clone());
    text.zeroize();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::super::adapter::credential;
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
    fn a_record_the_host_made_may_be_longer_than_a_credential_the_owner_types() {
        let (_dir, store, keys, secrets) = fixture();
        let url = format!("https://portal.example/portal/v1/hooks/{}", "k".repeat(2_000));
        let record = serde_json::json!({ "account": "acct_1", "id": "whi_1", "url": url, "verifyToken": "whv_token" }).to_string();
        secrets.keep(&store, "whatsapp.inbox", Some(&record)).unwrap();
        assert_eq!(secrets.load(&store, "whatsapp.inbox").unwrap().as_deref().map(String::as_str), Some(record.as_str()));
        // What the owner types is held to the rule it always was.
        assert!(secrets.save(&store, "telegram", Some(&record)).is_err());
        assert!(secrets.save(&store, "telegram", Some(&"x".repeat(257))).is_err());
        // A record is finite, and one line of text.
        for bad in ["x".repeat(RECORD_MAX + 1), "line\nbreak".to_owned(), "has space".to_owned(), String::new()] {
            assert!(secrets.keep(&store, "whatsapp.inbox", Some(&bad)).is_err(), "{} bytes", bad.len());
        }
        assert_eq!(secrets.load(&store, "whatsapp.inbox").unwrap().as_deref().map(String::as_str), Some(record.as_str()));
        secrets.keep(&store, "whatsapp.inbox", None).unwrap();
        assert!(keys.is_empty());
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

    const SLACK: [CredentialField; 2] = [
        CredentialField { key: "appToken", label: "App-level token", help: "" },
        CredentialField { key: "botToken", label: "Bot token", help: "" },
    ];

    fn values(pairs: &[(&str, &str)]) -> BTreeMap<String, Zeroizing<String>> {
        pairs.iter().map(|(key, value)| ((*key).to_owned(), Zeroizing::new((*value).to_owned()))).collect()
    }

    #[test]
    fn one_field_packs_to_its_value_and_several_to_an_object_the_adapter_reads() {
        let one = [CredentialField { key: "token", label: "Bot token", help: "" }];
        assert_eq!(pack(&one, &values(&[("token", TOKEN)])).unwrap().as_str(), TOKEN);

        let packed = pack(&SLACK, &values(&[("botToken", "xoxb-B"), ("appToken", "xapp-A")])).unwrap();
        assert_eq!(credential(&packed, "appToken").as_deref().map(String::as_str), Some("xapp-A"));
        assert_eq!(credential(&packed, "botToken").as_deref().map(String::as_str), Some("xoxb-B"));
        // The same values always pack to the same text, whatever order they came in: that is how the engine tells
        // a changed credential from the one it has.
        assert_eq!(packed, pack(&SLACK, &values(&[("appToken", "xapp-A"), ("botToken", "xoxb-B")])).unwrap());
    }

    #[test]
    fn packing_wants_every_field_and_nothing_else_and_never_echoes_a_value() {
        let refused = [
            values(&[("appToken", "xapp-SECRET")]),
            values(&[("appToken", "xapp-SECRET"), ("botToken", "xoxb SECRET")]),
            values(&[("appToken", "xapp-SECRET"), ("botToken", "")]),
            values(&[("appToken", "xapp-SECRET"), ("botToken", "xoxb-SECRET"), ("xoxb-SECRET", "pasted-in-the-wrong-place")]),
            values(&[]),
        ];
        for given in &refused {
            let error = pack(&SLACK, given).unwrap_err();
            assert!(!error.contains("SECRET") && !error.contains("pasted"), "{error}");
        }
        assert_eq!(pack(&SLACK, &refused[0]).unwrap_err(), "Bot token is missing.");
        // A platform with no fields has nothing to save.
        assert!(pack(&[], &values(&[])).is_err());
        assert!(pack(&[], &values(&[("token", TOKEN)])).is_err());
    }

    #[test]
    fn a_several_field_credential_is_one_keystore_entry() {
        let (_dir, store, keys, secrets) = fixture();
        let packed = pack(&SLACK, &values(&[("appToken", "xapp-A"), ("botToken", "xoxb-B")])).unwrap();
        secrets.save(&store, "telegram", Some(&packed)).unwrap();
        assert_eq!(keys.len(), 1);
        assert_eq!(secrets.load(&store, "telegram").unwrap().as_deref().map(String::as_str), Some(packed.as_str()));
        // Each field is held to the token rule here too, and a refusal echoes none of them.
        for bad in [r#"{"appToken":"xapp-A","botToken":"xoxb SECRET"}"#.to_owned(), format!(r#"{{"appToken":"{}"}}"#, "x".repeat(257)), "{}".to_owned()] {
            let error = secrets.save(&store, "telegram", Some(&bad)).unwrap_err().to_string();
            assert!(!error.contains("SECRET"), "{error}");
        }
        assert_eq!(secrets.load(&store, "telegram").unwrap().as_deref().map(String::as_str), Some(packed.as_str()));
    }
}
