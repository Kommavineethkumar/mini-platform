//! Storage row for what a person says about themselves to their organisation. The SQLite implementation lives in
//! `sqlite/profiles.rs`. Their time zone and usual hours are not here: the room `about` has them (`service::profiles`).

/// One person's words in one organisation. A person who says nothing has no row.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProfileRow {
    pub org_id: String,
    pub user_id: String,
    pub about: String,
    /// What they can help with, in the order they wrote it.
    pub help: Vec<String>,
    /// The languages they speak, by the names they wrote.
    pub languages: Vec<String>,
    pub updated_at: i64,
}
