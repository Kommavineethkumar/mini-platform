//! Storage rows for organisation-shared Builder starters: an app page, header and plan shared across an
//! organisation so teammates can start new apps from it in Builder's gallery and Workshop.
//! The SQLite implementation lives in `sqlite/builder_starters.rs`.

/// One organisation-shared Builder starter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuilderStarterRow {
    pub id: String,
    pub org_id: String,
    pub name: String,
    pub about: String,
    pub icon: String,
    /// JSON array of up to 3 short summary lines ("3 screens: ...").
    pub has_json: String,
    /// JSON object matching Builder's `AppHeader`.
    pub header_json: String,
    /// The sanitised HTML document of the starter.
    pub html: String,
    /// The starter's build plan text, for subsequent changes in Builder.
    pub plan: String,
    /// Optional reverse-domain app id suggested when authoring from this starter in Workshop.
    pub app_id: Option<String>,
    pub version: i64,
    pub created_by: String,
    pub updated_by: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub retracted_at: Option<i64>,
}
