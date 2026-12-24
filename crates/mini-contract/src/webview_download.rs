//! `host.webview` downloads that wait for the app (CONTRACT § 3.1.1, CR F3-4): `create {holdDownloads: true}` asks the
//! engine to wait for `answerDownload {id, downloadId, allow}` before a download of that page goes ahead or lands.
//!
//! The `download` event of `started` then says what the engine could do:
//! - `held: true`: the engine paused the transfer; no byte of the file is written before the answer.
//! - `held: false` with `awaitsAnswer: true`: the engine cannot pause it (the Chromium packs over CDP). The transfer runs,
//!   but the file keeps its temporary name and no `completed` is sent before the answer; a denial cancels it and deletes
//!   what was written.
//! - neither: the page did not ask, or the engine does not take part; the app stops it with `cancelDownload` or `stop`.
//!
//! Unanswered after [`ANSWER_TIMEOUT_MS`] a waiting download is denied, never allowed. [`DownloadAnswer::parse`] is the
//! one check of the op's arguments; the host runs it before any engine sees the call.
//!
//! `keepDownload {keepId, folder, name?, workspace?}` copies a finished download into the workspace's folder. The host
//! hands out the `keepId` on the `completed` event of a file it may copy, so an app never names a path to read
//! ([`DownloadKeep::parse`] checks the arguments; `crates/mini-host/src/engines/kept_downloads.rs` and
//! `crates/mini-caps/src/keep.rs` do the work).

use crate::{MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The op that answers a waiting download.
pub const OP: &str = "answerDownload";
/// The `create` argument that asks for the wait.
pub const CREATE_FLAG: &str = "holdDownloads";
/// A waiting download with no answer after this long is denied (the same backstop as a permission request).
pub const ANSWER_TIMEOUT_MS: u64 = 60_000;
/// The longest `downloadId` an engine hands out.
pub const ID_MAX: usize = 128;

/// Whether `id` can be a `downloadId`: 1 to [`ID_MAX`] letters, digits, `-`, `_`, `.` or `:`.
pub fn valid_download_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= ID_MAX && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

/// `create`'s `holdDownloads`: absent or `null` is `false`; anything but a boolean is refused.
pub fn hold_requested(args: &Value) -> MiniResult<bool> {
    match args.get(CREATE_FLAG) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err(MiniError::invalid("holdDownloads must be true or false.")),
    }
}

/// The validated arguments of `answerDownload`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadAnswer {
    /// The page.
    pub id: String,
    /// The `downloadId` of the `download` event.
    pub download_id: String,
    pub allow: bool,
}

impl DownloadAnswer {
    pub fn parse(args: &Value) -> MiniResult<DownloadAnswer> {
        let id = match args.get("id") {
            Some(Value::String(s)) if !s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control) => s.clone(),
            _ => return Err(MiniError::invalid("id is required: the page the download came from.")),
        };
        let download_id = match args.get("downloadId") {
            Some(Value::String(s)) if valid_download_id(s) => s.clone(),
            Some(Value::String(_)) => return Err(MiniError::invalid("downloadId is not valid.")),
            _ => return Err(MiniError::invalid("downloadId is required: the downloadId of the download event.")),
        };
        let allow = match args.get("allow") {
            Some(Value::Bool(b)) => *b,
            _ => return Err(MiniError::invalid("allow is required: true lets the download go ahead, false stops it.")),
        };
        Ok(DownloadAnswer { id, download_id, allow })
    }
}

/// The op that puts a copy of a finished download in the workspace's folder.
pub const KEEP_OP: &str = "keepDownload";
/// The field of a `completed` event that [`KEEP_OP`] takes. Only the host writes it.
pub const KEEP_ID: &str = "keepId";
/// The longest `folder` and `name`, in bytes.
pub const KEEP_FOLDER_MAX: usize = 512;
pub const KEEP_NAME_MAX: usize = 255;

/// The validated arguments of `keepDownload`. Whether `folder` is one the file may go in is for the folder rules
/// (`mini_caps::keep`), which have the disk in front of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadKeep {
    pub keep_id: String,
    /// Relative to the workspace's folder; empty is that folder itself.
    pub folder: String,
    /// The copy's name; absent keeps the file's own.
    pub name: Option<String>,
    /// The workspace the person was in when they pressed: refused when it is not the active one any more.
    pub workspace: Option<String>,
}

impl DownloadKeep {
    pub fn parse(args: &Value) -> MiniResult<DownloadKeep> {
        let keep_id = match args.get(KEEP_ID) {
            Some(Value::String(s)) if valid_download_id(s) => s.clone(),
            _ => return Err(MiniError::invalid("keepId is required: the keepId of the download's completed event.")),
        };
        let text = |key: &str, max: usize| match args.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if s.len() <= max && !s.chars().any(char::is_control) => Ok(Some(s.clone())),
            Some(_) => Err(MiniError::invalid(format!("{key} is not valid."))),
        };
        let folder = text("folder", KEEP_FOLDER_MAX)?
            .ok_or_else(|| MiniError::invalid("folder is required: a folder inside the workspace's own, or an empty text for that one."))?;
        let name = text("name", KEEP_NAME_MAX)?.filter(|n| !n.trim().is_empty());
        let workspace = text("workspace", ID_MAX)?.filter(|w| !w.is_empty());
        Ok(DownloadKeep { keep_id, folder, name, workspace })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ErrorCode;
    use serde_json::json;

    #[test]
    fn parses_an_answer_and_refuses_anything_else() {
        let a = DownloadAnswer::parse(&json!({ "id": "cr_wv1", "downloadId": "6b1f-2c", "allow": false })).unwrap();
        assert_eq!(a, DownloadAnswer { id: "cr_wv1".into(), download_id: "6b1f-2c".into(), allow: false });
        assert!(DownloadAnswer::parse(&json!({ "id": "w", "downloadId": "d", "allow": true })).unwrap().allow);
        for bad in [
            json!({ "downloadId": "d", "allow": true }),
            json!({ "id": "", "downloadId": "d", "allow": true }),
            json!({ "id": "w", "allow": true }),
            json!({ "id": "w", "downloadId": "", "allow": true }),
            json!({ "id": "w", "downloadId": "a b", "allow": true }),
            json!({ "id": "w", "downloadId": "../x", "allow": true }),
            json!({ "id": "w", "downloadId": "x".repeat(ID_MAX + 1), "allow": true }),
            json!({ "id": "w", "downloadId": "d" }),
            json!({ "id": "w", "downloadId": "d", "allow": "yes" }),
            json!({ "id": "w", "downloadId": "d", "allow": 1 }),
        ] {
            assert_eq!(DownloadAnswer::parse(&bad).unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
    }

    #[test]
    fn parses_a_keep_and_refuses_anything_else() {
        let k = DownloadKeep::parse(&json!({ "keepId": "kd_1f", "folder": "marketing/downloads", "name": "q3.csv", "workspace": "ws_1" })).unwrap();
        assert_eq!(k, DownloadKeep { keep_id: "kd_1f".into(), folder: "marketing/downloads".into(), name: Some("q3.csv".into()), workspace: Some("ws_1".into()) });
        let bare = DownloadKeep::parse(&json!({ "keepId": "kd_1f", "folder": "", "name": null })).unwrap();
        assert_eq!((bare.folder.as_str(), bare.name, bare.workspace), ("", None, None));
        for bad in [
            json!({ "folder": "a" }),
            json!({ "keepId": "", "folder": "a" }),
            json!({ "keepId": "../x", "folder": "a" }),
            json!({ "keepId": 3, "folder": "a" }),
            json!({ "keepId": "k" }),
            json!({ "keepId": "k", "folder": 1 }),
            json!({ "keepId": "k", "folder": "a\nb" }),
            json!({ "keepId": "k", "folder": "a\u{0}b" }),
            json!({ "keepId": "k", "folder": "x".repeat(KEEP_FOLDER_MAX + 1) }),
            json!({ "keepId": "k", "folder": "a", "name": ["b"] }),
            json!({ "keepId": "k", "folder": "a", "name": "x".repeat(KEEP_NAME_MAX + 1) }),
        ] {
            assert_eq!(DownloadKeep::parse(&bad).unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
        }
    }

    #[test]
    fn the_wait_is_asked_for_with_a_boolean_only() {
        assert!(!hold_requested(&json!({})).unwrap());
        assert!(!hold_requested(&json!({ "holdDownloads": null })).unwrap());
        assert!(!hold_requested(&json!({ "holdDownloads": false })).unwrap());
        assert!(hold_requested(&json!({ "holdDownloads": true })).unwrap());
        assert_eq!(hold_requested(&json!({ "holdDownloads": "true" })).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn download_ids_are_short_plain_tokens() {
        assert!(valid_download_id("0f5c2d8e-6a1b-4c3d-9e8f-123456789abc"));
        assert!(valid_download_id("dl_1.2:3"));
        assert!(!valid_download_id(""));
        assert!(!valid_download_id("a/b"));
        assert!(!valid_download_id(&"a".repeat(ID_MAX + 1)));
    }
}
