//! What a connection to somebody else's database may do, and what its errors say to a person.
use super::{too_slow, trouble};
use mini_contract::*;
use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::limits::Limit;
use rusqlite::{Connection, ErrorCode as Lite};
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const MAX_SQL: usize = 20_000;
/// The longest text or bytes SQL may make or read. A longer cell is reported by its size, not read.
pub const MAX_VALUE: i32 = 32 * 1024 * 1024;

/// A connection that can only look, with a clock that ends whatever runs past its time.
pub struct Look {
    pub conn: Connection,
    /// Milliseconds after `began` at which work stops.
    until: Arc<AtomicU64>,
    began: Instant,
    /// Changes when the file does.
    pub stamp: String,
    /// In bytes, the `-wal` included.
    pub size: u64,
    /// The file keeps recent changes in a second file beside it (`-wal`).
    pub wal: bool,
}

/// Sqlite's own tables about tables, which say nothing more than the schema does.
const PRAGMAS: &[&str] = &[
    "table_info",
    "table_xinfo",
    "table_list",
    "index_list",
    "index_info",
    "index_xinfo",
    "foreign_key_list",
    "data_version",
];

fn allowed(ctx: AuthContext<'_>) -> Authorization {
    let ok = match ctx.action {
        AuthAction::Select | AuthAction::Read { .. } | AuthAction::Recursive => true,
        // Off by default in SQLite as well; named here so that it stays so.
        AuthAction::Function { function_name } => !["load_extension", "fts3_tokenizer"]
            .iter()
            .any(|f| function_name.eq_ignore_ascii_case(f)),
        AuthAction::Pragma { pragma_name, .. } => {
            PRAGMAS.iter().any(|p| pragma_name.eq_ignore_ascii_case(p))
        }
        _ => false,
    };
    if ok {
        Authorization::Allow
    } else {
        Authorization::Deny
    }
}

/// Settings that must hold before the first statement reads the file's schema.
pub fn harden(conn: &Connection) -> rusqlite::Result<()> {
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_ENABLE_TRIGGER, false)?;
    // "name" is a name and never a text, so a mistyped column is an error at its place.
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DQS_DML, false)?;
    for (limit, most) in [
        (Limit::SQLITE_LIMIT_LENGTH, MAX_VALUE),
        (Limit::SQLITE_LIMIT_SQL_LENGTH, 1_000_000), // also the length of a CREATE TABLE in the file
        (Limit::SQLITE_LIMIT_ATTACHED, 0),
        (Limit::SQLITE_LIMIT_WORKER_THREADS, 0),
        (Limit::SQLITE_LIMIT_EXPR_DEPTH, 200),
        (Limit::SQLITE_LIMIT_COMPOUND_SELECT, 100),
        (Limit::SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 1_000),
        (Limit::SQLITE_LIMIT_VDBE_OP, 250_000),
    ] {
        conn.set_limit(limit, most)?;
    }
    conn.busy_timeout(Duration::ZERO)?;
    conn.execute_batch("PRAGMA query_only=1; PRAGMA cell_size_check=1; PRAGMA mmap_size=0; PRAGMA cache_size=-8192;")
}

impl Look {
    /// Takes a hardened connection: from here on it only looks.
    pub fn new(
        mut conn: Connection,
        stamp: String,
        size: u64,
        wal: bool,
    ) -> rusqlite::Result<Look> {
        let until = Arc::new(AtomicU64::new(u64::MAX));
        let (began, end) = (Instant::now(), until.clone());
        conn.progress_handler(
            2_000,
            Some(move || began.elapsed().as_millis() as u64 > end.load(Ordering::Relaxed)),
        )?;
        conn.authorizer(Some(allowed))?;
        Ok(Look {
            conn,
            until,
            began,
            stamp,
            size,
            wal,
        })
    }
    /// Work may go on for `time` from now.
    pub fn allow(&self, time: Duration) {
        self.until.store(
            (self.began.elapsed() + time).as_millis() as u64,
            Ordering::Relaxed,
        );
    }
    pub fn left(&self) -> Duration {
        Duration::from_millis(
            self.until
                .load(Ordering::Relaxed)
                .saturating_sub(self.began.elapsed().as_millis() as u64),
        )
    }
    /// `f` within `time` of what is left. `None` when that was not enough; anything else that went wrong is the error.
    pub fn briefly<T>(
        &self,
        time: Duration,
        f: impl FnOnce() -> rusqlite::Result<T>,
    ) -> rusqlite::Result<Option<T>> {
        let all = self.until.load(Ordering::Relaxed);
        let end = (self.began.elapsed() + time).as_millis() as u64;
        self.until.store(end.min(all), Ordering::Relaxed);
        let out = f();
        self.until.store(all, Ordering::Relaxed);
        match out {
            Ok(v) => Ok(Some(v)),
            Err(e) if stopped(&e) && self.left() > Duration::ZERO => Ok(None),
            Err(e) => Err(e),
        }
    }
}

pub fn stopped(e: &rusqlite::Error) -> bool {
    e.sqlite_error_code() == Some(Lite::OperationInterrupted)
}

/// A failure of a statement that Mini wrote: it is about the file.
pub fn file_error(e: rusqlite::Error) -> MiniError {
    let message = e.to_string();
    match e.sqlite_error_code() {
        Some(Lite::OperationInterrupted) => too_slow(),
        Some(Lite::NotADatabase) => trouble(
            ErrorCode::InvalidInput,
            "not_a_database",
            "This file is not a database that Mini can read, or it is encrypted.",
        ),
        Some(Lite::DatabaseCorrupt) => trouble(
            ErrorCode::InvalidInput,
            "damaged",
            "Part of this database is damaged, so Mini could not read it.",
        ),
        Some(Lite::DatabaseBusy | Lite::DatabaseLocked) => busy(),
        Some(Lite::TooBig) => trouble(
            ErrorCode::InvalidInput,
            "too_large",
            "A value here is too large to show.",
        ),
        Some(Lite::PermissionDenied | Lite::CannotOpen) => {
            MiniError::forbidden("Mini may not read this file.")
        }
        Some(Lite::DiskFull) => trouble(
            ErrorCode::Internal,
            "disk_full",
            "There is not enough free space on this computer to work this out.",
        ),
        _ if message.contains("malformed") => trouble(
            ErrorCode::InvalidInput,
            "damaged",
            "Part of this database is damaged, so Mini could not read it.",
        ),
        _ if message.contains("no such module") => trouble(
            ErrorCode::InvalidInput,
            "needs_add_on",
            "This table needs an add-on of the program that made it, so Mini cannot read it.",
        ),
        _ if message.contains("no such table") => trouble(
            ErrorCode::NotFound,
            "no_table",
            "There is no such table in this database.",
        ),
        _ if message.contains("no such column") => trouble(
            ErrorCode::NotFound,
            "no_column",
            "There is no such column in this table.",
        ),
        _ => trouble(
            ErrorCode::InvalidInput,
            "unreadable",
            "Mini could not read this part of the database.",
        ),
    }
}

pub fn busy() -> MiniError {
    trouble(
        ErrorCode::Conflict,
        "busy",
        "The program that owns this database is writing to it. Try again in a moment.",
    )
}

/// A failure of SQL the person wrote: what is wrong, and at which character of it.
pub fn sql_error(e: rusqlite::Error, sql: &str) -> MiniError {
    let (raw, at) = match &e {
        rusqlite::Error::SqlInputError { msg, offset, .. } => {
            (msg.clone(), usize::try_from(*offset).ok())
        }
        rusqlite::Error::SqliteFailure(_, Some(msg)) => (msg.clone(), None),
        rusqlite::Error::MultipleStatement => (String::from("multiple"), None),
        other => (other.to_string(), None),
    };
    let code = e.sqlite_error_code();
    if matches!(code, Some(Lite::OperationInterrupted)) {
        return trouble(ErrorCode::Timeout, "too_slow", "This query took longer than 10 seconds, so Mini stopped it. Add a LIMIT or a narrower WHERE.");
    }
    if matches!(
        code,
        Some(
            Lite::NotADatabase
                | Lite::DatabaseCorrupt
                | Lite::DatabaseBusy
                | Lite::DatabaseLocked
                | Lite::DiskFull
        )
    ) {
        return file_error(e);
    }
    let after = |start: &str| raw.strip_prefix(start).map(|s| s.trim().to_string());
    let near = raw
        .strip_prefix("near \"")
        .and_then(|s| s.rsplit_once("\":"))
        .map(|(token, _)| token.to_string());
    let say = if raw == "multiple" {
        "Write one query at a time.".into()
    } else if let Some(name) = after("no such column:") {
        format!("There is no column called {name}.")
    } else if let Some(name) = after("no such table:") {
        format!("There is no table called {name}.")
    } else if let Some(name) = after("no such function:") {
        format!("There is no function called {name}.")
    } else if let Some(name) = after("ambiguous column name:") {
        format!("More than one table here has a column called {name}. Write the table's name before it.")
    } else if raw.starts_with("incomplete input") {
        "The query stops too early.".into()
    } else if let Some(token) = near {
        format!("Mini did not expect \"{token}\" here.")
    } else if raw.starts_with("unrecognized token") {
        "There is a character here that does not belong in a query.".into()
    } else if raw.contains("not authorized")
        || raw.contains("prohibited")
        || raw.contains("attempt to write")
    {
        return trouble(
            ErrorCode::Forbidden,
            "read_only",
            "Mini only reads this file. Write a query that starts with SELECT.",
        );
    } else if matches!(code, Some(Lite::TooBig)) || raw.contains("too big") {
        "This query makes or reads a value that is too large.".into()
    } else {
        // SQLite's own words, which name only what is in the query.
        format!("This query does not work: {}.", raw.trim_end_matches('.'))
    };
    // SQLite counts bytes; an editor counts characters (UTF-16 units, as a page does).
    let at = at
        .and_then(|byte| sql.get(..byte))
        .map(|before| before.encode_utf16().count());
    MiniError::new(ErrorCode::InvalidInput, say).with_detail(json!({ "reason": "sql", "at": at }))
}
