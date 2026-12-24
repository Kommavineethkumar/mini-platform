//! `dbTables`: what is in the file, before any row is looked at.
use super::guard::{file_error, Look};
use super::{quoted, trouble};
use mini_contract::*;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::time::Duration;

/// A schema with more than this is cut, and the answer says so.
const MAX_TABLES: usize = 1_000;
/// Columns of one table that are read. The rest are named, not shown.
pub const MAX_COLUMNS: usize = 400;
/// All counting together, and one table's part of it.
const COUNTING: Duration = Duration::from_millis(1_500);
const COUNT_ONE: Duration = Duration::from_millis(500);
const MAX_MADE_BY: usize = 8_000;

pub struct Column {
    pub name: String,
    pub kind: String,
    pub key: i64,
    pub required: bool,
    pub hidden: bool,
}
pub struct Table {
    pub name: String,
    /// "table", "view", "virtual" or "shadow" (what a virtual table keeps its own things in).
    pub kind: String,
    pub without_rowid: bool,
    pub columns: Vec<Column>,
}
/// How one row is told from the others.
#[derive(Clone, PartialEq, Debug)]
pub enum Key {
    /// The row number, by a name no column has taken.
    Rowid(&'static str),
    /// Columns, by their place.
    Columns(Vec<usize>),
    None,
}

impl Table {
    pub fn key(&self) -> Key {
        if matches!(self.kind.as_str(), "view" | "virtual") {
            return Key::None;
        }
        if self.without_rowid {
            return Key::Columns(self.primary());
        }
        ["rowid", "_rowid_", "oid"]
            .into_iter()
            .find(|r| !self.columns.iter().any(|c| c.name.eq_ignore_ascii_case(r)))
            .map_or(Key::None, Key::Rowid)
    }
    /// The columns of the primary key, in its order.
    pub fn primary(&self) -> Vec<usize> {
        let mut key: Vec<(i64, usize)> = self
            .columns
            .iter()
            .enumerate()
            .filter(|(_, c)| c.key > 0)
            .map(|(i, c)| (c.key, i))
            .collect();
        key.sort_unstable();
        key.into_iter().map(|(_, i)| i).collect()
    }
    /// The row number is itself a column (`id INTEGER PRIMARY KEY`).
    pub fn numbered(&self) -> bool {
        let key = self.primary();
        !self.without_rowid
            && key.len() == 1
            && self.columns[key[0]].kind.eq_ignore_ascii_case("integer")
    }
    pub fn column(&self, name: &str) -> MiniResult<usize> {
        self.columns
            .iter()
            .position(|c| c.name.eq_ignore_ascii_case(name))
            .ok_or_else(|| {
                trouble(
                    ErrorCode::NotFound,
                    "no_column",
                    "There is no such column in this table.",
                )
            })
    }
}

/// Every table and view, by name. `only`: just this one.
pub fn read_tables(conn: &Connection, only: Option<&str>) -> rusqlite::Result<Vec<Table>> {
    let mut list = conn.prepare("SELECT name, type, wr FROM pragma_table_list WHERE schema = 'main' AND (?1 IS NULL OR name = ?1 COLLATE NOCASE) ORDER BY name COLLATE NOCASE LIMIT ?2")?;
    let mut tables = list
        .query_map(rusqlite::params![only, MAX_TABLES as i64 + 1], |r| {
            Ok(Table {
                name: r.get(0)?,
                kind: r.get(1)?,
                without_rowid: r.get(2)?,
                columns: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut columns = conn.prepare(
        "SELECT name, type, \"notnull\", pk, hidden FROM pragma_table_xinfo(?1) LIMIT 5000",
    )?;
    for t in &mut tables {
        // A view over a table that is gone has no columns to tell; it is still listed.
        let read = columns.query_map([&t.name], |r| {
            Ok(Column {
                name: r.get(0)?,
                kind: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                required: r.get(2)?,
                key: r.get(3)?,
                hidden: r.get::<_, i64>(4)? == 1,
            })
        });
        t.columns = read
            .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
            .or_else(|e| {
                if t.kind == "view" || t.kind == "virtual" {
                    Ok(Vec::new())
                } else {
                    Err(e)
                }
            })?;
        t.columns.retain(|c| !c.hidden);
    }
    Ok(tables)
}

pub fn table(conn: &Connection, name: &str) -> MiniResult<Table> {
    read_tables(conn, Some(name))
        .map_err(file_error)?
        .into_iter()
        .next()
        .ok_or_else(|| {
            trouble(
                ErrorCode::NotFound,
                "no_table",
                "There is no such table in this database.",
            )
        })
}

fn links(conn: &Connection, table: &str) -> rusqlite::Result<Vec<Value>> {
    let mut st = conn.prepare("SELECT id, \"table\", \"from\", \"to\" FROM pragma_foreign_key_list(?1) ORDER BY id, seq LIMIT 2000")?;
    let mut rows = st.query([table])?;
    let mut out: Vec<(i64, String, Vec<String>, Vec<String>)> = Vec::new();
    while let Some(r) = rows.next()? {
        let (id, to): (i64, Option<String>) = (r.get(0)?, r.get(3)?);
        if out.last().is_none_or(|l| l.0 != id) {
            out.push((id, r.get(1)?, Vec::new(), Vec::new()));
        }
        if let Some(l) = out.last_mut() {
            l.2.push(r.get(2)?);
            l.3.extend(to);
        }
    }
    // An empty `to` means the primary key of that table.
    Ok(out
        .into_iter()
        .map(|(_, table, from, to)| json!({ "columns": from, "table": table, "to": to }))
        .collect())
}

pub fn tables(look: &Look) -> MiniResult<Value> {
    let conn = &look.conn;
    let mut tables = read_tables(conn, None).map_err(file_error)?;
    let more = tables.len() > MAX_TABLES;
    tables.truncate(MAX_TABLES);
    let mut made_by = conn.prepare("SELECT substr(sql, 1, ?2) FROM sqlite_schema WHERE name = ?1 AND type IN ('table', 'view')").map_err(file_error)?;
    let started = std::time::Instant::now();
    let mut out = Vec::with_capacity(tables.len());
    for t in &tables {
        let time = COUNT_ONE.min(COUNTING.saturating_sub(started.elapsed()));
        // A view may be anything at all, so it is counted when it is opened. One table that cannot be read leaves the others.
        let (rows, trouble) = if t.kind == "view" || time.is_zero() {
            (None, None)
        } else {
            match look.briefly(time, || {
                conn.query_row(
                    &format!("SELECT count(*) FROM main.{}", quoted(&t.name)),
                    [],
                    |r| r.get::<_, i64>(0),
                )
            }) {
                Ok(n) => (n, None),
                Err(e) => {
                    let e = file_error(e);
                    if look.left().is_zero() {
                        return Err(e);
                    }
                    (None, Some(e.message))
                }
            }
        };
        let columns: Vec<Value> = t
            .columns
            .iter()
            .take(MAX_COLUMNS)
            .map(|c| {
                let mut v = json!({ "name": c.name, "type": c.kind });
                if c.key > 0 {
                    v["key"] = json!(c.key)
                }
                if c.required {
                    v["required"] = json!(true)
                }
                v
            })
            .collect();
        let mut v = json!({ "name": t.name, "kind": t.kind, "rows": rows, "columns": columns, "links": links(conn, &t.name).map_err(file_error)? });
        if t.columns.len() > MAX_COLUMNS {
            v["columnsLeftOut"] = json!(t.columns.len() - MAX_COLUMNS)
        }
        if let Some(words) = trouble {
            v["trouble"] = json!(words)
        }
        if let Ok(Some(sql)) = made_by
            .query_row(rusqlite::params![t.name, MAX_MADE_BY as i64], |r| {
                r.get::<_, Option<String>>(0)
            })
        {
            v["sql"] = json!(sql)
        }
        out.push(v);
    }
    Ok(json!({ "size": look.size, "wal": look.wal, "tables": out, "more": more }))
}
