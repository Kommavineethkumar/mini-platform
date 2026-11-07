//! macOS login Keychain through Security.framework (`security-framework` + a little direct FFI).
//!
//! The KEK is a generic-password item (`kSecClassGenericPassword`, service `dev.mini.Mini.seal`, account
//! `kek-<keyring id>-g<n>`) added by Mini itself with `SecItemAdd`. The old vault path ran
//! `/usr/bin/security add-generic-password -w <hex>`, which puts the key on the command line and lists the
//! `security` tool as a trusted application; this does neither.
//!
//! # Access control (what **needs verification on a real Mac**)
//!
//! For file-based (login) keychain items the ACL decides who may read without a prompt. Two modes:
//!
//! * `KeychainAccess::AppBound` (level **Strong**): no access object is supplied, so Keychain uses its
//!   default, which trusts the *creating application*. Other processes of the same user get a password
//!   prompt (or a refusal when there is no GUI). Whether "the same application" survives an update depends
//!   on the code signature (D12):
//!   - signed with the stable self-signed identity: the designated requirement is
//!     `identifier "dev.mini.Mini" and certificate leaf = H"…"`, identical in every release, so access
//!     should carry over. Losing the `.p12` changes the leaf hash and brings the prompt back once.
//!   - ad-hoc signed: the requirement is the exact code hash. Every new build is a different application
//!     to the Keychain, so the person is prompted after each update (and a Deny gives the Locked screen).
//! * `KeychainAccess::AnyApp` (level **Standard**): the item is created with `SecAccessCreate(label, NULL, …)`,
//!   (a NULL trusted-application list), which means any application may read the item without a prompt.
//!   This is what `security add-generic-password -A` does. Used when the binary is ad-hoc signed, so local builds
//!   never prompt.
//!
//! `MacKeychainStore::auto()` runs `/usr/bin/codesign -dv` on the current executable once and picks
//! `AppBound` for a certificate-signed binary and `AnyApp` otherwise. Unverified assumptions, to check with
//! Keychain Access > the item > Access Control and with `codesign -d -r-` on two builds:
//!
//!   1. A `SecItemAdd` without `kSecAttrAccess` trusts only the creating app (documented behaviour for the
//!      legacy keychain; not exercised here).
//!   2. `SecAccessCreate(…, NULL, …)` yields an item readable by any app without a prompt.
//!   3. The designated requirement of a release signed with `tools/make-signing-identity.sh` is stable across
//!      two releases (the release check in design § 10).
//!   4. Behaviour when the login keychain is locked (screen saver, SSH): expected `errSecInteractionNotAllowed`,
//!      mapped to `Denied`.
//!
//! The data-protection keychain (`kSecUseDataProtectionKeychain`) is not used: it needs an application
//! identifier from an Apple developer team, which Mini does not have (DISTRIBUTION.md).
//!
//! # Unsafe
//!
//! Three FFI declarations (`SecAccessCreate`, `kSecAttrAccess`) and two calls (`SecItemAdd`, `SecAccessCreate`).
//! The reads and deletes use safe `security-framework` wrappers. Secret bytes passed to Core Foundation
//! (`CFData`) live in memory that Mini cannot zeroize; they are short-lived.

// The only unsafe code in the crate besides the Windows DPAPI calls; each block has a SAFETY comment.
#![allow(unsafe_code)]

use super::signing::{parse_codesign_output, SigningKind};
use super::{Availability, OsKeyStore, OsStoreError, ProtectionLevel, SERVICE};
use core_foundation::array::CFArrayRef;
use core_foundation::base::{CFType, TCFType};
use core_foundation::data::CFData;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::{CFString, CFStringRef};
use security_framework::os::macos::access::SecAccess;
use security_framework::passwords::{delete_generic_password, generic_password, PasswordOptions};
use security_framework_sys::base::{errSecDuplicateItem, errSecItemNotFound, SecAccessRef};
use security_framework_sys::item::{
    kSecAttrAccount, kSecAttrLabel, kSecAttrService, kSecClass, kSecClassGenericPassword,
    kSecValueData,
};
use security_framework_sys::keychain_item::SecItemAdd;
use zeroize::Zeroizing;

// Declared here because security-framework-sys does not bind them. Both are macOS-only symbols of
// Security.framework (SecAccess.h, SecItem.h).
#[link(name = "Security", kind = "framework")]
extern "C" {
    static kSecAttrAccess: CFStringRef;
    fn SecAccessCreate(
        descriptor: CFStringRef,
        trusted_list: CFArrayRef,
        access_ref: *mut SecAccessRef,
    ) -> i32;
}

// OSStatus values from SecBase.h that map to "the person or the system said no" / "no keychain".
const ERR_USER_CANCELED: i32 = -128;
const ERR_AUTH_FAILED: i32 = -25293;
const ERR_INTERACTION_NOT_ALLOWED: i32 = -25308;
const ERR_NOT_AVAILABLE: i32 = -25291;
const ERR_NO_SUCH_KEYCHAIN: i32 = -25294;
const ERR_INVALID_KEYCHAIN: i32 = -25295;

/// Who may read the item without a prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeychainAccess {
    /// Only the creating application (default ACL). Level Strong.
    AppBound,
    /// Any application. Level Standard.
    AnyApp,
}

#[derive(Debug, Clone, Copy)]
pub struct MacKeychainStore {
    access: KeychainAccess,
}

impl MacKeychainStore {
    pub fn new(access: KeychainAccess) -> Self {
        Self { access }
    }

    /// Inspect this executable's signature and choose: certificate-signed gets `AppBound`, anything else
    /// (ad hoc, unsigned, unknown) gets `AnyApp`.
    pub fn auto() -> Self {
        Self::new(match current_signing() {
            SigningKind::Identity => KeychainAccess::AppBound,
            _ => KeychainAccess::AnyApp,
        })
    }

    pub fn access(&self) -> KeychainAccess {
        self.access
    }
}

/// Run `/usr/bin/codesign -dv --verbose=4 <this executable>` and parse it.
pub fn current_signing() -> SigningKind {
    let Ok(exe) = std::env::current_exe() else {
        return SigningKind::Unknown;
    };
    match std::process::Command::new("/usr/bin/codesign")
        .args(["-dv", "--verbose=4"])
        .arg(&exe)
        .output()
    {
        Ok(o) => parse_codesign_output(&format!(
            "{}{}",
            String::from_utf8_lossy(&o.stderr),
            String::from_utf8_lossy(&o.stdout)
        )),
        Err(_) => SigningKind::Unknown,
    }
}

fn map_status(code: i32) -> OsStoreError {
    match code {
        c if c == errSecItemNotFound => OsStoreError::NotFound,
        c if c == errSecDuplicateItem => OsStoreError::AlreadyExists,
        ERR_USER_CANCELED | ERR_AUTH_FAILED | ERR_INTERACTION_NOT_ALLOWED => OsStoreError::Denied,
        ERR_NOT_AVAILABLE | ERR_NO_SUCH_KEYCHAIN | ERR_INVALID_KEYCHAIN => {
            OsStoreError::Unavailable("the login keychain is not available".into())
        }
        c => OsStoreError::Other(format!("Keychain error {c}")),
    }
}

fn open_access() -> Result<SecAccess, OsStoreError> {
    let label = CFString::new("Mini data protection key");
    let mut access: SecAccessRef = std::ptr::null_mut();
    // SAFETY: `label` is a live CFString; a NULL trusted list means "any application"; `access` is a valid
    // out-pointer. On success the returned object is owned by us (Create rule).
    let st = unsafe { SecAccessCreate(label.as_concrete_TypeRef(), std::ptr::null(), &mut access) };
    if st != 0 || access.is_null() {
        return Err(map_status(st));
    }
    // SAFETY: `access` is a non-null SecAccessRef returned by a Create function, so we own one reference.
    Ok(unsafe { SecAccess::wrap_under_create_rule(access) })
}

impl OsKeyStore for MacKeychainStore {
    fn backend(&self) -> &'static str {
        "macos-keychain"
    }

    fn level(&self) -> ProtectionLevel {
        match self.access {
            KeychainAccess::AppBound => ProtectionLevel::Strong,
            KeychainAccess::AnyApp => ProtectionLevel::Standard,
        }
    }

    fn availability(&self) -> Availability {
        // The login keychain exists for every logged-in GUI user; failures surface on first use.
        Availability::Available
    }

    fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
        // Keys of the attribute dictionary are Apple's CFString constants (get rule: not ours to release).
        // SAFETY: the statics are valid CFStringRefs for the life of the process.
        let key = |s: CFStringRef| unsafe { CFString::wrap_under_get_rule(s) }.as_CFType();
        let value = Zeroizing::new(secret.to_vec());
        let mut pairs: Vec<(CFType, CFType)> = vec![
            (
                key(unsafe { kSecClass }),
                key(unsafe { kSecClassGenericPassword }),
            ),
            (
                key(unsafe { kSecAttrService }),
                CFString::new(SERVICE).as_CFType(),
            ),
            (
                key(unsafe { kSecAttrAccount }),
                CFString::new(account).as_CFType(),
            ),
            (
                key(unsafe { kSecAttrLabel }),
                CFString::new("Mini data protection key").as_CFType(),
            ),
            (
                key(unsafe { kSecValueData }),
                CFData::from_buffer(&value).as_CFType(),
            ),
        ];
        if self.access == KeychainAccess::AnyApp {
            let access = open_access()?;
            pairs.push((key(unsafe { kSecAttrAccess }), access.as_CFType()));
        }
        let dict = CFDictionary::from_CFType_pairs(&pairs);
        // SAFETY: `dict` is a live CFDictionary of CF types; a NULL result pointer means we do not want the
        // added item back.
        let st = unsafe { SecItemAdd(dict.as_concrete_TypeRef(), std::ptr::null_mut()) };
        if st == 0 {
            Ok(())
        } else {
            Err(map_status(st))
        }
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        generic_password(PasswordOptions::new_generic_password(SERVICE, account))
            .map(Zeroizing::new)
            .map_err(|e| map_status(e.code()))
    }

    fn delete(&self, account: &str) -> Result<(), OsStoreError> {
        match delete_generic_password(SERVICE, account) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == errSecItemNotFound => Ok(()),
            Err(e) => Err(map_status(e.code())),
        }
    }
}
