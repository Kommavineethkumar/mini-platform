//! Linux Secret Service over D-Bus (GNOME Keyring, KWallet, KeePassXC, …) through the `secret-service` crate.
//!
//! Choice of crate (see the README): `secret-service` 5.2 is dual MIT/Apache-2.0 and has a stable release,
//! offers a blocking API on top of `zbus` (no tokio needed), and speaks the Secret Service protocol with
//! the DH-encrypted session. `oo7` (MIT, GNOME) is newer and also covers the Flatpak portal, but pulls
//! `ashpd`, `tokio` and more, and its 0.7 line had been out for days when this was written. Flatpak is not
//! decided (design § 10); revisit then.
//!
//! Behaviour:
//! * The item lives in the **default collection** (alias `default`, normally "login"). Mini does not fall back to
//!   the `session` collection, which is memory-only and would lose the key at logout.
//! * Item attributes: `service = dev.mini.Mini.seal`, `account = <account>`.
//! * A locked collection is unlocked through the service's own prompt; dismissing it is `Denied`.
//! * No session bus, no service on the bus, or no default collection is `Unavailable`: the caller must ask
//!   for a passphrase. There is no per-application check in the Secret Service API (design § 10), so the
//!   level is Standard, and an empty-password login keyring gives no protection (README).
//! * Calls block, and unlocking can wait for a person: use `spawn_blocking`.

use super::{Availability, OsKeyStore, OsStoreError, ProtectionLevel, SERVICE};
use secret_service::blocking::{Collection, SecretService};
use secret_service::{EncryptionType, Error};
use std::collections::HashMap;
use zeroize::Zeroizing;

#[derive(Debug, Clone, Copy, Default)]
pub struct SecretServiceStore;

impl SecretServiceStore {
    pub fn new() -> Self {
        Self
    }
}

fn map_err(e: Error) -> OsStoreError {
    let no_service = || no_service(&std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default());
    match &e {
        Error::Unavailable => OsStoreError::Unavailable(no_service().into()),
        Error::NoResult => {
            OsStoreError::Unavailable("no keyring is chosen as the default one".into())
        }
        Error::Locked | Error::Prompt | Error::PromptDisconnected => OsStoreError::Denied,
        Error::Zbus(_) | Error::ZbusFdo(_) if is_missing_service(&e.to_string()) => {
            OsStoreError::Unavailable(no_service().into())
        }
        // Messages from zbus describe the bus, not secrets.
        _ => OsStoreError::Other(format!("the keyring answered with an error ({e})")),
    }
}

/// Nothing keeps passwords for apps in this session: said by the name the desktop gives the thing that should.
fn no_service(desktop: &str) -> &'static str {
    let is = |name: &str| desktop.split(':').any(|d| d.eq_ignore_ascii_case(name));
    if is("KDE") {
        "KWallet is not running or is turned off in System Settings"
    } else if is("GNOME") {
        "GNOME Keyring is not running"
    } else {
        "no keyring is running, such as GNOME Keyring or KWallet"
    }
}

/// D-Bus error texts for "nobody owns org.freedesktop.secrets" and "no bus socket".
fn is_missing_service(text: &str) -> bool {
    [
        "ServiceUnknown",
        "NameHasNoOwner",
        "not provided by any .service",
        "No such file",
    ]
    .iter()
    .any(|m| text.contains(m))
}

/// Connect, open the default collection, unlock it if needed, and run `f`.
fn with_collection<T>(
    f: impl FnOnce(&Collection<'_>) -> Result<T, OsStoreError>,
) -> Result<T, OsStoreError> {
    let ss = SecretService::connect(EncryptionType::Dh).map_err(map_err)?;
    let col = ss.get_default_collection().map_err(map_err)?;
    if col.is_locked().map_err(map_err)? {
        col.unlock().map_err(map_err)?;
    }
    f(&col)
}

fn attrs(account: &str) -> HashMap<&str, &str> {
    HashMap::from([("service", SERVICE), ("account", account)])
}

impl OsKeyStore for SecretServiceStore {
    fn backend(&self) -> &'static str {
        "secret-service"
    }

    fn level(&self) -> ProtectionLevel {
        ProtectionLevel::Standard
    }

    fn availability(&self) -> Availability {
        let why = |e: Error| match map_err(e) {
            OsStoreError::Unavailable(r) => r,
            other => other.to_string(),
        };
        let ss = match SecretService::connect(EncryptionType::Dh) {
            Ok(s) => s,
            Err(e) => return Availability::Unavailable(why(e)),
        };
        let result = match ss.get_default_collection() {
            Ok(_) => Availability::Available,
            Err(e) => Availability::Unavailable(why(e)),
        };
        result
    }

    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
        with_collection(|col| {
            if !col
                .search_items(attrs(account))
                .map_err(map_err)?
                .is_empty()
            {
                return Err(OsStoreError::AlreadyExists);
            }
            col.create_item(
                "Mini data protection key",
                attrs(account),
                secret,
                false,
                "application/octet-stream",
            )
            .map(|_| ())
            .map_err(map_err)
        })
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        with_collection(|col| {
            let items = col.search_items(attrs(account)).map_err(map_err)?;
            let item = items.first().ok_or(OsStoreError::NotFound)?;
            item.ensure_unlocked().map_err(map_err)?;
            item.get_secret().map(Zeroizing::new).map_err(map_err)
        })
    }

    fn delete(&self, account: &str) -> Result<(), OsStoreError> {
        with_collection(|col| {
            for item in col.search_items(attrs(account)).map_err(map_err)? {
                item.delete().map_err(map_err)?;
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs only where a real Secret Service with an unlocked default collection exists (a desktop session,
    /// or `dbus-run-session` + `gnome-keyring-daemon --unlock`). Elsewhere it reports and passes.
    #[test]
    fn a_missing_keyring_is_named_as_the_desktop_names_it() {
        assert!(no_service("KDE").starts_with("KWallet"));
        assert!(no_service("ubuntu:GNOME").starts_with("GNOME Keyring"));
        assert!(no_service("sway").starts_with("no keyring"));
    }

    #[test]
    fn real_secret_service_if_present() {
        let s = SecretServiceStore::new();
        match s.availability() {
            Availability::Available => {
                let account = format!(
                    "kek-test-{}-g1",
                    crate::util::hex(&*crate::util::random::<6>().unwrap())
                );
                super::super::conformance(&s, &account);
            }
            Availability::Unavailable(why) => eprintln!("skipped: no Secret Service here ({why})"),
        }
    }

    #[test]
    fn maps_errors_to_the_states_the_locked_screen_knows() {
        assert!(matches!(
            map_err(Error::Unavailable),
            OsStoreError::Unavailable(_)
        ));
        assert!(matches!(
            map_err(Error::NoResult),
            OsStoreError::Unavailable(_)
        ));
        assert_eq!(map_err(Error::Prompt), OsStoreError::Denied);
        assert_eq!(map_err(Error::Locked), OsStoreError::Denied);
        assert!(matches!(
            map_err(Error::Crypto("x")),
            OsStoreError::Other(_)
        ));
        assert!(is_missing_service(
            "org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable"
        ));
        assert!(!is_missing_service("something else"));
    }

    #[test]
    fn no_session_bus_is_unavailable_not_a_panic() {
        // In the test environment there is usually no bus (CI containers); where there is one the other test
        // covers the real service. Either way this must return, not hang or panic.
        let _ = SecretServiceStore::new().availability();
    }
}
