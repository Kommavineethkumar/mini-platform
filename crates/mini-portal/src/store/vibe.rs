//! Storage rows for the vibe checks of a shared app (`service::vibe`). The SQLite side is `sqlite/vibe.rs`.

use serde_json::Value;

/// One answer to "does this app keep to the style and rules of this place?", for one listing and so for one version of the app.
#[derive(Debug, Clone, PartialEq)]
pub struct VibeCheck {
    pub id: String,
    pub listing_id: String,
    /// `maker`: whoever shared it ran it. `admin`: someone who can let it in did. `bot`: the place's bot did.
    pub kind: String,
    pub by_user: String,
    pub bot: Option<String>,
    pub bot_name: Option<String>,
    pub result: Value,
    pub note: Option<String>,
    pub confirmed: bool,
    pub at: i64,
}
