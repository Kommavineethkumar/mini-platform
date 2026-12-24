//! Storage rows and repository methods for linked external reviews (Prompt 39). The SQLite implementation lives in
//! `sqlite/p39_external_review.rs`; `Tx` has this trait as a supertrait so services reach it through `&mut Tx<'_>`.


/// One connected provider scope of a project (`simulator` + `acme/widgets`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewSource {
    pub id: String,
    pub org_id: String,
    pub project_id: String,
    pub provider: String,
    /// The provider's repository or project the source reads (`acme/widgets`). Items outside it are never fetched.
    pub scope: String,
    /// The shared secret a provider signs deliveries with. Shown once when the source is connected.
    pub secret: String,
    /// `active`, `no_access` (the provider withdrew access) or `disconnected` (switched off in Mini).
    pub status: String,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// The mirrored fields of an external item: a closed list. Anything else a provider sends is dropped.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ReviewMirror {
    pub kind: String,
    pub number: i64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub author: String,
    /// The provider's own last-change time (ms): the order of updates.
    pub updated_at: i64,
}

/// One external item linked to the Mini task that holds its review.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewLink {
    pub id: String,
    pub org_id: String,
    pub project_id: String,
    pub source_id: String,
    /// `<kind>:<number>` — unique per source, so the same item is never linked twice.
    pub item_ref: String,
    pub task_id: String,
    pub mirror: ReviewMirror,
    /// The provider's `updatedAt` of the mirror Mini holds.
    pub version: i64,
    /// The last successful update (a fetch or a delivery that was applied or was already current).
    pub synced_at: i64,
    /// The last attempt that failed, and why. Cleared by the next success.
    pub checked_at: Option<i64>,
    pub check_error: Option<String>,
    pub created_by: String,
    pub created_at: i64,
}
