//! Only hardened local builds with our exact designated requirement use XPC.
use super::{map_status, parse_codesign_output, OsStoreError, SigningKind};
use std::ffi::{c_char, CStr, CString};
use zeroize::Zeroizing;

const CLIENT: &str = "dev.mini.Mini.local.v2";
const HELPER: &str = "dev.mini.Mini.local.keychain";
const LIMIT: usize = 1024 * 1024;

extern "C" {
    fn mini_seal_matches(requirement: *const c_char) -> bool;
    fn mini_seal_request(
        service: *const c_char,
        requirement: *const c_char,
        operation: *const c_char,
        account: *const c_char,
        secret: *const u8,
        length: usize,
        output: *mut u8,
        capacity: *mut usize,
    ) -> i32;
}

fn matches(requirement: &str) -> bool {
    let requirement = CString::new(requirement).unwrap();
    // SAFETY: the function only borrows this NUL-terminated string for the call.
    unsafe { mini_seal_matches(requirement.as_ptr()) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Helper {
    Verified([u8; 40]),
    Rejected,
}

pub(super) fn detect(details: &str, success: bool) -> Option<Helper> {
    let identifier = format!("Identifier={CLIENT}");
    if !details.lines().any(|line| line == identifier) {
        // The running process may still be opted in if codesign failed or the binary changed.
        return matches(&format!("identifier \"{CLIENT}\"")).then_some(Helper::Rejected);
    }
    Some(if success {
        verify(details, matches)
    } else {
        Helper::Rejected
    })
}

fn verify(details: &str, check: impl FnOnce(&str) -> bool) -> Helper {
    let hardened = details
        .lines()
        .filter(|line| line.starts_with("CodeDirectory "))
        .any(|line| line.split(['(', ',', ')']).any(|flag| flag == "runtime"));
    let mut requirements = details
        .lines()
        .filter_map(|line| line.strip_prefix("designated => "));
    let Some(requirement) = requirements.next() else {
        return Helper::Rejected;
    };
    let prefix = format!("identifier \"{CLIENT}\" and certificate leaf = H\"");
    let Some(hash) = requirement
        .strip_prefix(&prefix)
        .and_then(|s| s.strip_suffix('"'))
    else {
        return Helper::Rejected;
    };
    if !hardened
        || parse_codesign_output(details) != SigningKind::Identity
        || requirements.next().is_some()
        || hash.len() != 40
        || !hash.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !check(requirement)
    {
        return Helper::Rejected;
    }
    Helper::Verified(hash.to_ascii_lowercase().as_bytes().try_into().unwrap())
}

impl Helper {
    pub(super) fn request(
        self,
        op: &CStr,
        account: &str,
        secret: Option<&[u8]>,
    ) -> Result<Zeroizing<Vec<u8>>, OsStoreError> {
        let Self::Verified(hash) = self else {
            return Err(OsStoreError::Denied);
        };
        let hash = std::str::from_utf8(&hash).unwrap();
        let service = CString::new(format!("{HELPER}.{hash}")).unwrap();
        let requirement = CString::new(format!(
            "identifier \"{HELPER}\" and certificate leaf = H\"{hash}\""
        ))
        .unwrap();
        let account = CString::new(account).map_err(|_| OsStoreError::Denied)?;
        let (data, len) = secret.map_or((std::ptr::null(), 0), |s| (s.as_ptr(), s.len()));
        if len > LIMIT {
            return Err(OsStoreError::Denied);
        }
        let mut size = if op == c"read" { LIMIT } else { 0 };
        let mut bytes = Zeroizing::new(vec![0; size]);
        let output = if size == 0 {
            std::ptr::null_mut()
        } else {
            bytes.as_mut_ptr()
        };
        // SAFETY: all strings and slices remain live for this synchronous call.
        // The shim bounds the read by size and retains no Rust pointers.
        let status = unsafe {
            mini_seal_request(
                service.as_ptr(),
                requirement.as_ptr(),
                op.as_ptr(),
                account.as_ptr(),
                data,
                len,
                output,
                &mut size,
            )
        };
        if status != 0 {
            return Err(map_status(status));
        }
        bytes.truncate(size);
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_verified_hardened_local_signatures_are_accepted() {
        let hash = "AB12".repeat(10);
        let sample = format!("Identifier={CLIENT}\nAuthority=Local\nCodeDirectory flags=0x10000(runtime)\ndesignated => identifier \"{CLIENT}\" and certificate leaf = H\"{hash}\"");
        assert_eq!(
            verify(&sample, |_| true),
            Helper::Verified(*b"ab12ab12ab12ab12ab12ab12ab12ab12ab12ab12")
        );
        assert_eq!(verify(&sample, |_| false), Helper::Rejected);
        assert_eq!(detect(&sample, false), Some(Helper::Rejected));
        for altered in [
            sample.replace("runtime", "none"),
            sample.replace("Authority=Local", "Signature=adhoc"),
            sample.replace(CLIENT, "dev.mini.Mini.local"),
            sample.replace(&hash, "ab12"),
            sample.replace(&hash, &"x".repeat(40)),
            format!("{sample} or true"),
            format!("{sample}\n{sample}"),
        ] {
            assert_eq!(verify(&altered, |_| true), Helper::Rejected);
        }
    }

    #[test]
    fn rejected_signature_cannot_access_secrets() {
        assert!(matches!(
            Helper::Rejected.request(c"read", "mini-probe-test", None),
            Err(OsStoreError::Denied)
        ));
    }
}
