//! What the person reads when Mini does not start. Opened from a dock, a menu or the taskbar, Mini has no window yet and no
//! terminal, so without this its icon only goes away again, and the reason is in the log.

use std::path::Path;

/// Microsoft's page for the WebView2 Runtime.
pub const WEBVIEW2_PAGE: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

/// The WebView2 Runtime is not installed (Windows). The text is for a terminal; [`words`] has the message box's.
#[derive(Debug)]
pub struct NeedsWebView2;

impl std::fmt::Display for NeedsWebView2 {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Mini needs the Microsoft Edge WebView2 Runtime, which is not installed on this PC. \
             Install it from {WEBVIEW2_PAGE} (the Evergreen Runtime) and start Mini again. \
             Or run `mini serve` and open the address it prints in a browser."
        )
    }
}

impl std::error::Error for NeedsWebView2 {}

/// What the host says when another Mini holds the profile (`mini-host/src/lib.rs`).
const PROFILE_IN_USE: &str = "already in use by another Host";

/// Why Mini did not start and what to do about it. `folder` is where Mini keeps its data.
pub fn words(error: &anyhow::Error, folder: &Path) -> String {
    let folder = folder.display();
    if error.downcast_ref::<NeedsWebView2>().is_some() {
        return format!(
            "Mini needs the Microsoft Edge WebView2 Runtime to open. It is a free part of Windows that is missing on this PC.\n\n\
             Get the Evergreen Runtime from {WEBVIEW2_PAGE}, then open Mini again."
        );
    }
    let detail = format!("{error:#}");
    if detail.contains(PROFILE_IN_USE) {
        return format!("Mini is already running, but it does not answer.\n\n{CLOSE_IT} Then open Mini again.");
    }
    let refused = error.downcast_ref::<mini_host::NotStarted>().and_then(|e| e.0.detail.as_ref());
    let kind = error.chain().find_map(|e| e.downcast_ref::<std::io::Error>()).map(std::io::Error::kind);
    use std::io::ErrorKind as K;
    let reason = refused.and_then(|d| d["reason"].as_str()).or(match kind {
        Some(K::StorageFull | K::QuotaExceeded) => Some("disk_full"),
        Some(K::PermissionDenied | K::ReadOnlyFilesystem) => Some("read_only"),
        _ => None,
    });
    match reason {
        Some("database_missing" | "database_damaged") => format!(
            "Mini could not open, because its saved data is missing or damaged. Mini did not start over, and it changed nothing.\n\n\
             If you have a copy of the file mini.db, put it in this folder and open Mini again:\n{folder}\n\n\
             If you have a backup, or want to start with an empty Mini, move that folder to a safe place, then open Mini. \
             For a backup, press “I have a Mini backup” on its first page."
        ),
        Some("profile_too_new") => "Mini could not open, because your data was last used with a newer Mini. Nothing was changed.\n\n\
             Update Mini, then open it again."
            .into(),
        Some("disk_full") => "Mini could not open, because the disk is full. What you saved is still there.\n\n\
             Free some space, then open Mini again."
            .into(),
        Some("read_only") => format!(
            "Mini could not open, because it is not allowed to save in its own folder:\n{folder}\n\n\
             Allow changes to that folder, then open Mini again."
        ),
        _ => format!("Mini could not open.\n\n{detail}\n\nTry again. If it keeps happening, restart this computer."),
    }
}

#[cfg(target_os = "macos")]
const CLOSE_IT: &str = "Press Option+Command+Esc, choose Mini and press Force Quit.";
#[cfg(windows)]
const CLOSE_IT: &str = "Press Ctrl+Shift+Esc to open Task Manager and end Mini there.";
#[cfg(not(any(target_os = "macos", windows)))]
const CLOSE_IT: &str = "End Mini in your system monitor, or restart this computer.";

/// Does a start that failed get a message box? Not when it was made in a terminal, which shows the printed text, and not one
/// that nobody asked for (at sign-in, or for a standalone app, which has a message of its own).
pub fn shown(in_terminal: bool, args: &[String]) -> bool {
    !in_terminal && !crate::background::background_flag(args.iter().cloned()) && !crate::background::for_own_apps_flag(args.iter().cloned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{ErrorCode, MiniError};

    fn said(error: anyhow::Error) -> String {
        // As it reaches the person: with what the desktop was doing around it.
        let text = words(&error.context("starting the Mini host"), Path::new("/home/sam/Mini"));
        assert!(!text.contains('\u{2014}') && !text.contains("profile") && !text.contains("Internal"), "{text}");
        text
    }

    fn refused(reason: &str) -> anyhow::Error {
        mini_host::NotStarted(MiniError::new(ErrorCode::Conflict, "what the log says").with_detail(serde_json::json!({ "reason": reason }))).into()
    }

    #[test]
    fn data_that_is_missing_or_damaged_says_that_nothing_was_changed_and_what_to_do() {
        for reason in ["database_missing", "database_damaged"] {
            let text = said(refused(reason));
            assert!(text.contains("missing or damaged") && text.contains("changed nothing") && text.contains("/home/sam/Mini"), "{text}");
            assert!(!text.contains("the log says"), "{text}");
        }
    }

    #[test]
    fn the_first_page_has_the_button_the_message_names() {
        assert!(include_str!("../../../ui/shell/src/pages/onboarding/index.tsx").contains("I have a Mini backup"));
    }

    #[test]
    fn a_newer_mini_a_full_disk_and_a_closed_folder_each_say_what_to_do() {
        assert!(said(refused("profile_too_new")).contains("Update Mini"));
        assert!(said(refused("disk_full")).contains("Free some space"));
        assert!(said(std::io::Error::from(std::io::ErrorKind::StorageFull).into()).contains("Free some space"));
        assert!(said(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into()).contains("/home/sam/Mini"));
    }

    #[test]
    fn the_reasons_are_the_ones_the_store_gives() {
        let store = concat!(include_str!("../../mini-store/src/lib.rs"), include_str!("../../mini-store/src/damage.rs"));
        for reason in ["database_missing", "database_damaged", "profile_too_new", "disk_full", "read_only"] {
            assert!(store.contains(&format!("\"reason\": \"{reason}\"")), "{reason}");
        }
    }

    #[test]
    fn a_missing_webview2_is_said_plainly_with_the_page_to_get_it() {
        let e = anyhow::Error::from(NeedsWebView2);
        assert!(e.to_string().contains(WEBVIEW2_PAGE) && e.to_string().contains("mini serve"), "the terminal text keeps both");
        let text = said(e);
        assert!(text.contains(WEBVIEW2_PAGE) && !text.contains("mini serve"), "{text}");
    }

    #[test]
    fn a_mini_that_does_not_answer_says_how_to_close_it_and_anything_else_says_what_happened() {
        assert!(include_str!("../../mini-host/src/lib.rs").contains(PROFILE_IN_USE), "the host's words changed");
        let e = anyhow::anyhow!("This Mini profile is already in use by another Host: /x").context("starting the Mini host");
        assert!(words(&e, Path::new("/x")).starts_with("Mini is already running"));
        assert!(said(anyhow::anyhow!("no graphics")).contains("no graphics"));
    }

    #[test]
    fn only_a_start_the_person_made_and_cannot_read_gets_a_box() {
        let args = |a: &[&str]| a.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
        assert!(shown(false, &args(&["mini"])));
        assert!(!shown(true, &args(&["mini"])));
        assert!(!shown(false, &args(&["mini", "--background"])));
        assert!(!shown(false, &args(&["mini", "--for-own-apps"])));
    }
}
