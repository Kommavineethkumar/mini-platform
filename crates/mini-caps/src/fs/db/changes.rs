//! `dbChanges`: which rows came, went and changed between a mark and now.
//!
//! Both states are read in the order of the table's key, side by side, so nothing but the rows that differ is kept in memory.
use super::guard::{file_error, Look};
use super::open::Mark;
use super::quoted;
use super::read::{clipped, key_columns, plain};
use super::schema::{read_tables, Key, Table, MAX_COLUMNS};
use crate::util::*;
use mini_contract::*;
use rusqlite::fallible_streaming_iterator::FallibleStreamingIterator;
use rusqlite::types::ValueRef;
use rusqlite::Row;
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::time::Duration;

/// A table with more rows than this, before or after, is not compared: only its count is told.
const MAX_ROWS: i64 = 2_000_000;
/// Rows told one by one, over all tables.
const MAX_TOLD: usize = 1_000;
/// Characters of a cell in a changed row.
const CLIP: usize = 240;

pub fn since(mark: &Mark, now: &Look, args: &Value) -> MiniResult<Value> {
    let each = opt_u64(args, "limit")?.unwrap_or(100).min(500) as usize;
    mark.look(|then| {
        if then.stamp == now.stamp {
            return Ok(json!({ "at": mark.at, "tables": [], "same": [] }));
        }
        then.allow(now.left());
        let before = own_tables(then)?;
        let mut after: HashMap<String, Table> = own_tables(now)?
            .into_iter()
            .map(|t| (t.name.to_lowercase(), t))
            .collect();
        let mut pairs: Vec<(Option<Table>, Option<Table>)> = before
            .into_iter()
            .map(|t| {
                let now = after.remove(&t.name.to_lowercase());
                (Some(t), now)
            })
            .collect();
        pairs.extend(after.into_values().map(|t| (None, Some(t))));
        let mut counted = Vec::with_capacity(pairs.len());
        for (a, b) in pairs {
            let counts = (count(then, a.as_ref())?, count(now, b.as_ref())?);
            counted.push((a, b, counts));
        }
        // The small ones first: one large table does not take the time of all the others.
        counted.sort_by_key(|(_, _, (a, b))| a.unwrap_or(i64::MAX).max(b.unwrap_or(i64::MAX)));
        let (mut tables, mut same, mut told) = (Vec::new(), Vec::new(), MAX_TOLD);
        for (a, b, (na, nb)) in counted {
            let name = b
                .as_ref()
                .or(a.as_ref())
                .map(|t| t.name.clone())
                .unwrap_or_default();
            let large = |n: Option<i64>| n.is_none_or(|n| n > MAX_ROWS);
            let mut out = if large(na) || large(nb) || now.left() < Duration::from_millis(200) {
                json!({ "status": "tooLarge" })
            } else {
                match compare(then, now, a.as_ref(), b.as_ref(), each.min(told)) {
                    Ok(v) => v,
                    Err(e) if e.code == ErrorCode::Timeout => json!({ "status": "tooLarge" }),
                    Err(e) => json!({ "status": "unreadable", "trouble": e.message }),
                }
            };
            if out["status"] == "same" {
                same.push(name);
                continue;
            }
            told -= out["rows"].as_array().map_or(0, Vec::len).min(told);
            out["name"] = json!(name);
            out["before"] = json!(if a.is_some() { na } else { None });
            out["after"] = json!(if b.is_some() { nb } else { None });
            tables.push(out);
        }
        tables.sort_by_key(|t| t["name"].as_str().unwrap_or_default().to_lowercase());
        same.sort_by_key(|n| n.to_lowercase());
        Ok(json!({ "at": mark.at, "tables": tables, "same": same }))
    })
}

/// The tables a program keeps its rows in: not views, and not what SQLite or a search index writes for itself.
fn own_tables(look: &Look) -> MiniResult<Vec<Table>> {
    Ok(read_tables(&look.conn, None)
        .map_err(file_error)?
        .into_iter()
        .filter(|t| t.kind == "table" && !t.name.to_lowercase().starts_with("sqlite_"))
        .collect())
}

/// `Some(0)` for a table that is not there, `None` when counting took too long.
fn count(look: &Look, table: Option<&Table>) -> MiniResult<Option<i64>> {
    let Some(t) = table else { return Ok(Some(0)) };
    let n = look.briefly(Duration::from_secs(1), || {
        look.conn.query_row(
            &format!("SELECT count(*) FROM main.{}", quoted(&t.name)),
            [],
            |r| r.get(0),
        )
    });
    match n {
        Ok(n) => Ok(n),
        Err(e) => {
            let e = file_error(e);
            if e.code == ErrorCode::Timeout {
                Err(e)
            } else {
                Ok(None)
            }
        }
    }
}

/// What tells rows apart for a comparison: the key the program chose where it chose one, for a row number may change when the
/// row does not.
fn key_for(t: &Table) -> Key {
    let primary = t.primary();
    if !primary.is_empty() && !t.numbered() {
        Key::Columns(primary)
    } else {
        t.key()
    }
}

fn compare(
    then: &Look,
    now: &Look,
    a: Option<&Table>,
    b: Option<&Table>,
    told: usize,
) -> MiniResult<Value> {
    let Some(any) = b.or(a) else {
        return Ok(json!({ "status": "same" }));
    };
    let has = |t: &Table, name: &str| t.columns.iter().any(|c| c.name.eq_ignore_ascii_case(name));
    let names: Vec<String> = any
        .columns
        .iter()
        .filter(|c| a.is_none_or(|t| has(t, &c.name)) && b.is_none_or(|t| has(t, &c.name)))
        .take(MAX_COLUMNS)
        .map(|c| c.name.clone())
        .collect();
    let only = |here: Option<&Table>, there: Option<&Table>| -> Vec<String> {
        match (here, there) {
            (Some(h), Some(t)) => h
                .columns
                .iter()
                .filter(|c| !has(t, &c.name))
                .map(|c| c.name.clone())
                .collect(),
            _ => Vec::new(),
        }
    };
    let (came, left) = (only(b, a), only(a, b));
    let key = key_for(any);
    let keys = key_columns(any, &key);
    // The key changed with the table: the rows of the two cannot be told to be the same ones.
    if a.zip(b)
        .is_some_and(|(a, b)| key_columns(a, &key_for(a)) != key_columns(b, &key_for(b)))
        || keys.is_empty()
    {
        return Ok(json!({ "status": "tooLarge", "columnsAdded": came, "columnsRemoved": left }));
    }
    let n = keys.len();
    let select = keys
        .iter()
        .cloned()
        .chain(names.iter().map(|c| quoted(c)))
        .collect::<Vec<_>>()
        .join(", ");
    let order = keys
        .iter()
        .map(|k| {
            if matches!(key, Key::Rowid(_)) {
                k.clone()
            } else {
                format!("{k} COLLATE BINARY")
            }
        })
        .collect::<Vec<_>>()
        .join(", ");
    let sql = |t: Option<&Table>| {
        t.map_or_else(
            || {
                format!(
                    "SELECT {}",
                    vec!["NULL"; n + names.len()].join(", ") + " WHERE 0"
                )
            },
            |t| {
                format!(
                    "SELECT {select} FROM main.{} ORDER BY {order}",
                    quoted(&t.name)
                )
            },
        )
    };
    let mut old = then.conn.prepare(&sql(a)).map_err(file_error)?;
    let mut new = now.conn.prepare(&sql(b)).map_err(file_error)?;
    let (mut old, mut new) = (
        old.query([]).map_err(file_error)?,
        new.query([]).map_err(file_error)?,
    );
    old.advance().map_err(file_error)?;
    new.advance().map_err(file_error)?;
    let (mut added, mut changed, mut removed) = (0u64, 0u64, 0u64);
    let mut rows = Vec::new();
    let mut tell = |kind: &str,
                    row: &Row<'_>,
                    before: Option<Vec<Value>>,
                    after: Option<Vec<Value>>,
                    cells: Option<Vec<usize>>|
     -> rusqlite::Result<()> {
        if rows.len() >= told {
            return Ok(());
        }
        let id = if matches!(key, Key::Rowid(_)) {
            json!({ "row": row.get::<_, i64>(0)?.to_string() })
        } else {
            json!({ "key": (0..n).map(|i| Ok(plain(row.get_ref(i)?, 4_000, &mut 0))).collect::<rusqlite::Result<Vec<_>>>()? })
        };
        let mut v = json!({ "change": kind, "key": id });
        if let Some(b) = before {
            v["before"] = json!(b)
        }
        if let Some(a) = after {
            v["after"] = json!(a)
        }
        if let Some(c) = cells {
            v["cells"] = json!(c)
        }
        rows.push(v);
        Ok(())
    };
    let all = |row: &Row<'_>| {
        (0..names.len())
            .map(|i| Ok(plain(row.get_ref(n + i)?, CLIP, &mut 0)))
            .collect::<rusqlite::Result<Vec<Value>>>()
    };
    loop {
        let side = match (old.get(), new.get()) {
            (None, None) => break,
            (Some(o), None) => {
                removed += 1;
                tell("removed", o, Some(all(o).map_err(file_error)?), None, None)
                    .map_err(file_error)?;
                Ordering::Less
            }
            (None, Some(w)) => {
                added += 1;
                tell("added", w, None, Some(all(w).map_err(file_error)?), None)
                    .map_err(file_error)?;
                Ordering::Greater
            }
            (Some(o), Some(w)) => {
                let order = key_order(o, w, n).map_err(file_error)?;
                match order {
                    Ordering::Less => {
                        removed += 1;
                        if removed <= told as u64 {
                            tell("removed", o, Some(all(o).map_err(file_error)?), None, None)
                                .map_err(file_error)?
                        }
                    }
                    Ordering::Greater => {
                        added += 1;
                        if added <= told as u64 {
                            tell("added", w, None, Some(all(w).map_err(file_error)?), None)
                                .map_err(file_error)?
                        }
                    }
                    Ordering::Equal => {
                        let mut cells = Vec::new();
                        for i in 0..names.len() {
                            if o.get_ref(n + i).map_err(file_error)?
                                != w.get_ref(n + i).map_err(file_error)?
                            {
                                cells.push(i)
                            }
                        }
                        if !cells.is_empty() {
                            changed += 1;
                            if changed <= told as u64 {
                                let (mut x, mut y) =
                                    (all(o).map_err(file_error)?, all(w).map_err(file_error)?);
                                for &i in &cells {
                                    if let (Ok(p), Ok(q)) = (o.get_ref(n + i), w.get_ref(n + i)) {
                                        if let Some((p, q)) = around(p, q) {
                                            x[i] = p;
                                            y[i] = q;
                                        }
                                    }
                                }
                                tell("changed", w, Some(x), Some(y), Some(cells))
                                    .map_err(file_error)?;
                            }
                        }
                    }
                }
                order
            }
        };
        if side != Ordering::Greater {
            old.advance().map_err(file_error)?
        }
        if side != Ordering::Less {
            new.advance().map_err(file_error)?
        }
    }
    let status = match (a, b) {
        (None, _) => "new",
        (_, None) => "gone",
        _ if added + changed + removed == 0 && came.is_empty() && left.is_empty() => {
            return Ok(json!({ "status": "same" }))
        }
        _ => "changed",
    };
    Ok(json!({
        "status": status, "added": added, "changed": changed, "removed": removed, "by": if matches!(key, Key::Rowid(_)) && !any.numbered() { "rowNumber" } else { "key" },
        "columns": names, "rows": rows, "columnsAdded": came, "columnsRemoved": left,
    }))
}

/// Two long texts, each cut to the part where they begin to differ: their beginnings alone may be the same.
fn around(a: ValueRef<'_>, b: ValueRef<'_>) -> Option<(Value, Value)> {
    let (ValueRef::Text(x), ValueRef::Text(y)) = (a, b) else {
        return None;
    };
    if x.len().max(y.len()) <= CLIP {
        return None;
    }
    let differ = x.iter().zip(y).take_while(|(p, q)| p == q).count();
    let mut from = differ.saturating_sub(40);
    if from == 0 {
        return None;
    }
    // Not in the middle of a character; both are the same up to here.
    while from > 0 && x.get(from).is_some_and(|b| b & 0xc0 == 0x80) {
        from -= 1
    }
    let cut = |t: &[u8]| json!({ "text": clipped(&t[from.min(t.len())..], CLIP).0, "size": t.len(), "from": from });
    Some((cut(x), cut(y)))
}

fn key_order(a: &Row<'_>, b: &Row<'_>, n: usize) -> rusqlite::Result<Ordering> {
    for i in 0..n {
        let order = value_order(a.get_ref(i)?, b.get_ref(i)?);
        if order != Ordering::Equal {
            return Ok(order);
        }
    }
    Ok(Ordering::Equal)
}

/// SQLite's own order of values, with texts compared byte by byte (as the statements ask for).
fn value_order(a: ValueRef<'_>, b: ValueRef<'_>) -> Ordering {
    let rank = |v: &ValueRef<'_>| match v {
        ValueRef::Null => 0,
        ValueRef::Integer(_) | ValueRef::Real(_) => 1,
        ValueRef::Text(_) => 2,
        ValueRef::Blob(_) => 3,
    };
    match (a, b) {
        (ValueRef::Integer(x), ValueRef::Integer(y)) => x.cmp(&y),
        (ValueRef::Real(x), ValueRef::Real(y)) => x.total_cmp(&y),
        (ValueRef::Integer(x), ValueRef::Real(y)) => (x as f64).total_cmp(&y),
        (ValueRef::Real(x), ValueRef::Integer(y)) => x.total_cmp(&(y as f64)),
        (ValueRef::Text(x), ValueRef::Text(y)) | (ValueRef::Blob(x), ValueRef::Blob(y)) => x.cmp(y),
        _ => rank(&a).cmp(&rank(&b)),
    }
}
