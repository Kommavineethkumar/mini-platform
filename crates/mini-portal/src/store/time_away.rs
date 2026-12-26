//! Storage rows for time away (docs/PORTAL_API.md § Time away): the days somebody said they are away, and who covers for
//! them. There is no field for a reason, on purpose. The SQLite implementation is `sqlite/time_away.rs`.

/// One stretch of days. Days are the calendar days its person means (`YYYY-MM-DD`), with no time zone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimeAway {
    pub id: String,
    pub org_id: String,
    pub user_id: String,
    /// The first day away.
    pub from_day: String,
    /// The last day away.
    pub until_day: String,
    /// The first day is away from midday only.
    pub from_noon: bool,
    /// The last day is away until midday only.
    pub until_noon: bool,
    pub note: String,
    pub cover_id: Option<String>,
    /// Whoever covers has seen that they do, with these days.
    pub cover_seen: bool,
    /// Who said that they cannot cover, until somebody else is chosen.
    pub cover_declined: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl TimeAway {
    /// The first and the last half day of it, which compare as they follow each other.
    pub fn halves(&self) -> ((&str, bool), (&str, bool)) {
        ((&self.from_day, self.from_noon), (&self.until_day, !self.until_noon))
    }
    pub fn meets(&self, other: &TimeAway) -> bool {
        let ((from, until), (from2, until2)) = (self.halves(), other.halves());
        from <= until2 && from2 <= until
    }
}
