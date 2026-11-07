//! How the running binary is signed, as far as the Keychain cares (decisions D12 and design § 10).
//!
//! The parser is plain text processing and is built on every platform so it is tested on CI Linux; only
//! the call that runs `codesign` is macOS-only (`macos.rs`).

/// What `codesign -dv` says about an executable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SigningKind {
    /// Signed with a certificate (the free self-signed identity of D12, or a Developer ID). The designated
    /// requirement then names the identifier and the certificate, so it is the same in every release.
    Identity,
    /// Ad-hoc signature (`codesign --sign -`, also what the linker adds to local builds on Apple Silicon).
    /// The requirement is the exact code hash, so it changes with every build.
    AdHoc,
    /// Not signed at all.
    Unsigned,
    /// Could not tell (tool missing, output not understood).
    Unknown,
}

/// Parse the combined output of `codesign -dv --verbose=4 <path>` (it writes to stderr).
pub fn parse_codesign_output(out: &str) -> SigningKind {
    if out.contains("not signed at all") {
        return SigningKind::Unsigned;
    }
    // "Signature=adhoc" is the explicit line; "flags=0x20002(adhoc,linker-signed)" is the same fact.
    if out.lines().any(|l| l.trim() == "Signature=adhoc")
        || out.contains("(adhoc")
        || out.contains(",adhoc")
    {
        return SigningKind::AdHoc;
    }
    // A certificate-signed binary lists its chain: "Authority=<name>" lines and a signature size.
    if out
        .lines()
        .any(|l| l.trim_start().starts_with("Authority="))
    {
        return SigningKind::Identity;
    }
    SigningKind::Unknown
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_codesign_output() {
        let adhoc = "Executable=/Applications/Mini.app/Contents/MacOS/mini\nIdentifier=mini\nFormat=Mach-O thin (arm64)\nCodeDirectory v=20400 size=1234 flags=0x20002(adhoc,linker-signed) hashes=30+2 location=embedded\nSignature=adhoc\nTeamIdentifier=not set\n";
        assert_eq!(parse_codesign_output(adhoc), SigningKind::AdHoc);
        let ident = "Executable=/Applications/Mini.app/Contents/MacOS/mini\nIdentifier=dev.mini.Mini\nCodeDirectory v=20500 size=900 flags=0x0(none) hashes=20+7 location=embedded\nSignature size=1578\nAuthority=Mini Self-Signed\nTeamIdentifier=not set\n";
        assert_eq!(parse_codesign_output(ident), SigningKind::Identity);
        assert_eq!(
            parse_codesign_output("/x/mini: code object is not signed at all\n"),
            SigningKind::Unsigned
        );
        assert_eq!(parse_codesign_output(""), SigningKind::Unknown);
        assert_eq!(
            parse_codesign_output("codesign: command not found"),
            SigningKind::Unknown
        );
    }
}
