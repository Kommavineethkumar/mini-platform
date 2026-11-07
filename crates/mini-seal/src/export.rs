//! Recovery key export for onboarding (decision D13: shown at first run, with Copy and Download).
//!
//! Everything here returns `Zeroizing<String>` or a struct that wipes itself. The host hands the string to
//! the shell once, over the shell-token connection, and must not store or log it. Text only; no HTML, so
//! nothing here can be injected into a page and the file opens in any editor.
//!
//! `SheetInfo.label` is shown on the sheet as typed (for example "Work laptop"); it is not secret.

use crate::recovery::RecoveryKey;
use crate::util::utc_date;
use zeroize::Zeroizing;

/// Non-secret details printed on the sheet.
#[derive(Debug, Clone, Default)]
pub struct SheetInfo {
    /// Who or what this protects, e.g. "Work laptop". Optional.
    pub label: Option<String>,
    /// Creation time, unix milliseconds.
    pub created_ms: u64,
}

/// A file for the Download button.
pub struct DownloadFile {
    pub file_name: String,
    pub mime: &'static str,
    pub contents: Zeroizing<String>,
}

impl std::fmt::Debug for DownloadFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DownloadFile")
            .field("file_name", &self.file_name)
            .field("contents", &"<redacted>")
            .finish()
    }
}

/// Text for the Copy button: the grouped key and nothing else, so it pastes cleanly into a password manager.
pub fn clipboard_text(key: &RecoveryKey) -> Zeroizing<String> {
    key.to_text()
}

/// A plain-text sheet laid out for printing in a monospace font (about 70 columns). The key is on two
/// lines of seven groups; the fingerprint lets the person match this sheet to Mini's Settings later.
pub fn printable_sheet(key: &RecoveryKey, info: &SheetInfo) -> Zeroizing<String> {
    let text = key.to_text();
    let groups: Vec<&str> = text.split('-').collect();
    let line1 = groups[..7].join("  ");
    let line2 = groups[7..].join("  ");
    let rule = "=".repeat(60);
    let mut s = Zeroizing::new(String::new());
    let mut push = |l: &str| {
        s.push_str(l);
        s.push('\n');
    };
    push(&rule);
    push("  MINI RECOVERY KEY");
    push(&rule);
    push("");
    if let Some(label) = info.label.as_deref().filter(|l| !l.trim().is_empty()) {
        // One line, no control characters, so a label cannot break the layout.
        let clean: String = label.chars().filter(|c| !c.is_control()).take(44).collect();
        push(&format!("  For:         {clean}"));
    }
    push(&format!(
        "  Created:     {} (UTC)",
        utc_date(info.created_ms)
    ));
    push(&format!("  Key check:   {}", key.fingerprint()));
    push("");
    push("  Your recovery key");
    push("");
    push(&format!("    {line1}"));
    push(&format!("    {line2}"));
    push("");
    push(&rule);
    push("  What this is for");
    push("");
    push("  Your chats, terminal text and browsing history in Mini");
    push("  are encrypted on this computer. If Mini can no longer");
    push("  unlock them (a new computer, a reset keychain, a");
    push("  reinstalled system), this key is the only way back in.");
    push("");
    push("  To use it, open Mini, choose Enter recovery key on the");
    push("  Locked screen, and type the key. Capitals, dashes and");
    push("  spaces do not matter. Mini checks the key and tells you");
    push("  about typing slips.");
    push("");
    push("  Keep it safe");
    push("");
    push("  * Anyone who has this key and a copy of your Mini data can");
    push("    read it. Store the sheet like a house key, not in Mini.");
    push("  * Mini cannot recover this key for you. If you lose it and");
    push("    your keychain stops working, the data cannot be opened.");
    push("  * In Settings you can make a new key. Old sheets then stop");
    push("    working; destroy them.");
    push("");
    push(&rule);
    s
}

/// The Download button: the sheet as `mini-recovery-key.txt`.
pub fn download_file(key: &RecoveryKey, info: &SheetInfo) -> DownloadFile {
    DownloadFile {
        file_name: format!(
            "mini-recovery-key-{}.txt",
            key.fingerprint().to_ascii_lowercase()
        ),
        mime: "text/plain; charset=utf-8",
        contents: printable_sheet(key, info),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> RecoveryKey {
        RecoveryKey::from_bytes([42; 32])
    }

    #[test]
    fn clipboard_is_just_the_key() {
        let t = clipboard_text(&key());
        assert_eq!(t.len(), 69);
        assert!(RecoveryKey::parse(&t).unwrap() == key());
    }

    #[test]
    fn sheet_contains_a_parsable_key_and_the_details() {
        let info = SheetInfo {
            label: Some("Work laptop\nINJECTED".into()),
            created_ms: 1_762_560_000_000,
        };
        let sheet = printable_sheet(&key(), &info);
        assert!(sheet.contains("2025-11-08"));
        assert!(sheet.contains(&key().fingerprint()));
        assert!(
            sheet.contains("Work laptopINJECTED"),
            "control characters are dropped"
        );
        assert!(sheet.lines().all(|l| l.len() <= 60), "fits a printed line");
        assert!(sheet.is_ascii());
        // two key lines, rejoined, parse back to the key
        let lines: Vec<&str> = sheet
            .lines()
            .filter(|l| {
                l.starts_with("    ")
                    && l.trim().len() > 20
                    && l.trim()
                        .chars()
                        .all(|c| c == ' ' || c.is_ascii_digit() || c.is_ascii_uppercase())
            })
            .collect();
        assert_eq!(lines.len(), 2);
        let joined = format!("{} {}", lines[0].trim(), lines[1].trim());
        assert!(RecoveryKey::parse(&joined).unwrap() == key());
    }

    #[test]
    fn download_has_a_safe_name_and_redacted_debug() {
        let d = download_file(&key(), &SheetInfo::default());
        assert!(d.file_name.starts_with("mini-recovery-key-") && d.file_name.ends_with(".txt"));
        assert!(d
            .file_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.'));
        assert_eq!(d.mime, "text/plain; charset=utf-8");
        assert!(!format!("{d:?}").contains(&clipboard_text(&key())[..9]));
    }
}
