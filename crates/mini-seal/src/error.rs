//! Errors. The message is a sentence for a person (docs/dev/CONVENTIONS.md); `code()` is the stable
//! machine-readable reason a host puts in `detail.reason`. No variant ever carries a key, a passphrase,
//! a recovery key or a plaintext value.

use crate::keyring::SlotKind;

/// What people call the place that keeps passwords for them: a keyring on Linux (GNOME Keyring, KWallet), a keychain elsewhere.
pub const STORE: &str = if cfg!(target_os = "linux") { "keyring" } else { "keychain" };

pub type Result<T, E = SealError> = std::result::Result<T, E>;

#[derive(Debug, thiserror::Error)]
pub enum SealError {
    // ---- values
    #[error("This value is not sealed.")]
    NotSealed,
    #[error("This sealed value is damaged: {0}.")]
    BadEnvelope(&'static str),
    #[error("This value was sealed by a newer version of Mini (format {found}). Update Mini to read it.")]
    UnsupportedVersion { found: u8 },
    #[error("Could not unseal this value. The key is wrong, the data is damaged, or the value was moved to another place.")]
    OpenFailed,
    #[error("The key (number {kid}) that sealed this value is not available.")]
    UnknownKey { kid: u32 },
    #[error("Sealing failed: {0}.")]
    Crypto(&'static str),

    // ---- keyring lifecycle
    #[error(
        "A key file already exists here. Mini never creates a new key over existing sealed data."
    )]
    KeyringExists,
    #[error("Sealed data exists but its key file is missing. Mini will not create a new key over it. Restore keyring.json or use your recovery key on a backup.")]
    KeyringMissing,
    #[error("The key file is damaged: {0}.")]
    KeyringDamaged(&'static str),
    #[error("The key file was written by a newer version of Mini (format {found}). Update Mini to open it.")]
    KeyringTooNew { found: u32 },
    #[error("There is no {0} key slot.")]
    NoSuchSlot(SlotKind),
    #[error(
        "Removing this would leave no way to unlock on this computer. Add the other way first."
    )]
    LastDailySlot,
    #[error("Unknown store \"{0}\".")]
    UnknownStore(String),
    #[error("Store \"{0}\" already has a key.")]
    StoreExists(String),
    #[error("Store names use 1 to 32 characters from a-z, 0-9, dot, dash and underscore.")]
    BadStoreName,
    #[error("Key {kid} of store \"{store}\" is still in use, or does not exist.")]
    KeyNotRetirable { store: String, kid: u32 },

    // ---- unlocking
    #[error("That recovery key is not correct.")]
    WrongRecoveryKey,
    #[error("That passphrase is not correct.")]
    WrongPassphrase,
    #[error("Use a passphrase of at least {min} characters.")]
    PassphraseTooShort { min: usize },
    #[error("Choose a passphrase: this computer has no {store} that Mini can use ({0}).", store = STORE)]
    NeedsPassphrase(String),
    #[error("The key stored in this computer's {store} no longer opens the key file.", store = STORE)]
    OsKeyMismatch,
    #[error("The key is missing from this computer's {store} (it was reset, or this data came from another computer).", store = STORE)]
    OsKeyMissing,
    #[error("This computer's {store} refused access.", store = STORE)]
    OsAccessDenied,
    #[error("This computer's {store} is not available: {0}.", store = STORE)]
    OsUnavailable(String),
    #[error(
        "A key is already stored under this name in the {store}; Mini will not overwrite it.", store = STORE
    )]
    OsKeyExists,
    #[error("The {store} reported a problem: {0}.", store = STORE)]
    OsStore(String),

    // ---- recovery key and passphrase
    #[error("The recovery key does not look right: {0}.")]
    RecoveryKey(#[from] crate::recovery::RecoveryParseError),
    #[error("Unsupported key-derivation settings.")]
    BadKdf,

    // ---- backups (.minibackup)
    #[error("This is not a Mini backup, or it is damaged: {0}.")]
    BadBackup(&'static str),
    #[error("This backup was made by a newer version of Mini (format {found}). Update Mini to restore it.")]
    BackupTooNew { found: u32 },
    #[error("Could not open this backup: the passphrase or recovery key is wrong, or the file is damaged.")]
    BackupOpenFailed,

    // ---- plumbing
    #[error("Could not read or write the key file: {0}.")]
    Io(String),
    #[error("The data source failed: {0}.")]
    Source(String),
}

/// Why sealed stores are locked, for the "Locked" screen (docs/design/data-protection.md § 9, key loss).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LockReason {
    /// No usable OS keychain: ask the person for the passphrase (or set one, at first run).
    NeedsPassphrase,
    /// The keychain entry is gone or no longer matches: offer Enter recovery key.
    OsKeyLost,
    /// The person (or policy) refused the keychain prompt: offer Retry and Enter recovery key.
    OsAccessDenied,
    /// The key file is missing or damaged while sealed data exists.
    KeyringLost,
    /// The person (or auto-lock on idle or sleep) locked Mini on purpose: the keys were dropped from memory and
    /// the OS slot is not tried again by itself. Unlock with the passphrase or the recovery key.
    UserLocked,
}

impl SealError {
    /// Stable snake_case reason for `detail.reason`.
    pub fn code(&self) -> &'static str {
        use SealError::*;
        match self {
            NotSealed => "not_sealed",
            BadEnvelope(_) => "bad_envelope",
            UnsupportedVersion { .. } => "unsupported_version",
            OpenFailed => "open_failed",
            UnknownKey { .. } => "unknown_key",
            Crypto(_) => "crypto",
            KeyringExists => "keyring_exists",
            KeyringMissing => "keyring_missing",
            KeyringDamaged(_) => "keyring_damaged",
            KeyringTooNew { .. } => "keyring_too_new",
            NoSuchSlot(_) => "no_such_slot",
            LastDailySlot => "last_daily_slot",
            UnknownStore(_) => "unknown_store",
            StoreExists(_) => "store_exists",
            BadStoreName => "bad_store_name",
            KeyNotRetirable { .. } => "key_not_retirable",
            WrongRecoveryKey => "wrong_recovery_key",
            WrongPassphrase => "wrong_passphrase",
            PassphraseTooShort { .. } => "passphrase_too_short",
            NeedsPassphrase(_) => "needs_passphrase",
            OsKeyMismatch => "os_key_mismatch",
            OsKeyMissing => "os_key_missing",
            OsAccessDenied => "os_access_denied",
            OsUnavailable(_) => "os_unavailable",
            OsKeyExists => "os_key_exists",
            OsStore(_) => "os_store",
            RecoveryKey(_) => "recovery_key_format",
            BadKdf => "bad_kdf",
            BadBackup(_) => "bad_backup",
            BackupTooNew { .. } => "backup_too_new",
            BackupOpenFailed => "backup_open_failed",
            Io(_) => "io",
            Source(_) => "source",
        }
    }

    /// Map an unlock failure to the Locked screen's state. `None` for errors that are not a locked state.
    pub fn lock_reason(&self) -> Option<LockReason> {
        use SealError::*;
        match self {
            NoSuchSlot(SlotKind::Os) | OsUnavailable(_) | NeedsPassphrase(_) => {
                Some(LockReason::NeedsPassphrase)
            }
            OsKeyMissing | OsKeyMismatch => Some(LockReason::OsKeyLost),
            OsAccessDenied => Some(LockReason::OsAccessDenied),
            KeyringMissing | KeyringDamaged(_) => Some(LockReason::KeyringLost),
            _ => None,
        }
    }
}

impl From<std::io::Error> for SealError {
    fn from(e: std::io::Error) -> Self {
        SealError::Io(e.kind().to_string())
    }
}
