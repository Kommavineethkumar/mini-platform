//! Storage rows for announcements (docs/PORTAL_API.md § Announcements): what an admin tells the whole organisation or one
//! workspace, and who saw it or confirmed that they read it. The SQLite implementation is `sqlite/announcement.rs`.

/// One announcement. It is planned until `published_at`, up for its readers until `taken_down_at`, and stays in the archive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Announcement {
    pub id: String,
    pub org_id: String,
    /// `None`: the whole organisation.
    pub workspace_id: Option<String>,
    pub author_id: String,
    pub title: String,
    /// Markdown as it was written. Whoever draws it never sets it as HTML.
    pub body: String,
    /// Guests read it too. Off unless the author says so: a guest is somebody from outside.
    pub guests: bool,
    /// People are asked to confirm that they read it.
    pub ask_confirm: bool,
    /// Which asking counts: asking again after a correction raises it, so earlier confirmations stand as history only.
    pub confirm_round: i64,
    /// The day to confirm by, `YYYY-MM-DD`.
    pub confirm_by: Option<String>,
    pub pinned_until: Option<i64>,
    /// When a planned one goes out. `None` with no `published_at`: it was held back (its author may no longer post there).
    pub publish_at: Option<i64>,
    pub published_at: Option<i64>,
    pub created_at: i64,
    pub edited_at: Option<i64>,
    pub edited_by: Option<String>,
    pub reminded_at: Option<i64>,
    pub taken_down_at: Option<i64>,
    pub taken_down_by: Option<String>,
    /// Raised by every change, so that two people who edit at once do not write over each other.
    pub revision: i64,
}

/// What one person did with an announcement.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AnnouncementRead {
    pub seen_at: Option<i64>,
    pub confirmed_at: Option<i64>,
    /// The round they confirmed in; 0 when they never did.
    pub confirmed_round: i64,
}

/// Somebody the announcement is for, with what they did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnnouncementReader {
    pub user_id: String,
    pub name: String,
    pub read: AnnouncementRead,
}

/// Which announcements a list asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnnouncementState {
    Live,
    Planned,
    Down,
}
