//! `dbRows`, `dbCell` and `dbQuery`: rows in pages, with long cells cut and their true size told.
use super::guard::{file_error, sql_error, Look, MAX_SQL, MAX_VALUE};
use super::schema::{self, Key, Table, MAX_COLUMNS};
use super::{quoted, trouble};
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use rusqlite::types::{ToSql, ToSqlOutput, ValueRef};
use rusqlite::{params_from_iter, Statement};
use serde_json::{json, Map, Value};
use std::time::Duration;

const MAX_ROWS: u64 = 500;
const MAX_SKIP: u64 = 100_000_000;
/// Characters of a cell that go into a page of rows; fewer when there are many columns.
const CLIP: usize = 1_000;
/// Text in one answer, all cells together, at about most this many characters.
const PAGE: usize = 4_000_000;
/// A picture this small goes with its row.
const PICTURE: usize = 48 * 1024;
const PICTURES: usize = 3 * 1024 * 1024;
/// The most of one cell that `dbCell` gives.
const CELL: usize = 5 * 1024 * 1024;
const COUNTING: Duration = Duration::from_millis(1_500);

/// A value as JSON can hold it. A number JSON would change, a long text and bytes come as an object that says what they are.
pub fn plain(v: ValueRef<'_>, clip: usize, pictures: &mut usize) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(n) if n.unsigned_abs() <= 1 << 53 => json!(n),
        ValueRef::Integer(n) => json!({ "int": n.to_string() }),
        ValueRef::Real(n) if n.is_finite() => json!(n),
        ValueRef::Real(n) => json!({ "real": if n > 0.0 { "Infinity" } else { "-Infinity" } }),
        ValueRef::Text(t) => {
            let (text, whole) = clipped(t, clip);
            if whole {
                json!(text)
            } else {
                json!({ "text": text, "size": t.len() })
            }
        }
        ValueRef::Blob(b) => {
            let mut out = json!({ "blob": b.len() });
            if let Some(mime) = picture(b) {
                out["type"] = json!(mime);
                if b.len() <= PICTURE && b.len() <= *pictures {
                    *pictures -= b.len();
                    out["data"] = json!(base64::engine::general_purpose::STANDARD.encode(b));
                }
            }
            out
        }
    }
}

/// The first `chars` characters, and whether that is all. Bytes that are no text show as `�`.
pub fn clipped(bytes: &[u8], chars: usize) -> (String, bool) {
    let part = &bytes[..bytes.len().min(chars.saturating_mul(4))];
    let text = String::from_utf8_lossy(part);
    match text.char_indices().nth(chars) {
        Some((end, _)) => (text[..end].to_string(), false),
        None if part.len() < bytes.len() => (text.trim_end_matches('\u{fffd}').to_string(), false),
        None => (text.into_owned(), true),
    }
}

fn picture(b: &[u8]) -> Option<&'static str> {
    match b {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// A value of the app's, bound and never written into the SQL.
struct Bound(rusqlite::types::Value);
impl ToSql for Bound {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        self.0.to_sql()
    }
}
fn bound(v: &Value) -> MiniResult<Bound> {
    use rusqlite::types::Value as V;
    let bad = || MiniError::invalid("`value` must be a text, a number or {int}");
    Ok(Bound(match v {
        Value::String(s) => V::Text(s.clone()),
        Value::Number(n) => n
            .as_i64()
            .map(V::Integer)
            .or_else(|| n.as_f64().map(V::Real))
            .ok_or_else(bad)?,
        Value::Object(o) => V::Integer(
            o.get("int")
                .and_then(Value::as_str)
                .and_then(|s| s.parse().ok())
                .ok_or_else(bad)?,
        ),
        _ => return Err(bad()),
    }))
}

/// `%text%` for LIKE, with the person's own `%` and `_` meaning themselves.
fn like(text: &str) -> MiniResult<Bound> {
    if text.chars().count() > 200 {
        return Err(MiniError::invalid(
            "the text to find is longer than 200 characters",
        ));
    }
    let safe = text
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    Ok(Bound(rusqlite::types::Value::Text(format!("%{safe}%"))))
}

/// `WHERE …` from `find` and `where`, each value bound.
fn conditions(table: &Table, args: &Value) -> MiniResult<(String, Vec<Bound>)> {
    let (mut parts, mut values) = (Vec::new(), Vec::new());
    if let Some(text) = opt_str(args, "find").filter(|t| !t.is_empty()) {
        values.push(like(text)?);
        let any: Vec<String> = table
            .columns
            .iter()
            .take(MAX_COLUMNS)
            .map(|c| {
                let c = quoted(&c.name);
                format!("(typeof({c}) <> 'blob' AND {c} LIKE ?1 ESCAPE '\\')")
            })
            .collect();
        if !any.is_empty() {
            parts.push(format!("({})", grouped(&any)))
        }
    }
    if let Some(key) = args.get("key").filter(|k| !k.is_null()) {
        parts.extend(this_row(table, key, &mut values)?);
    }
    let list = match args.get("where") {
        None | Some(Value::Null) => &[][..],
        Some(Value::Array(a)) if a.len() <= 20 => a,
        Some(_) => {
            return Err(MiniError::invalid(
                "`where` must be a list of at most 20 conditions",
            ))
        }
    };
    for c in list {
        let name = quoted(&table.columns[table.column(arg_str(c, "column")?)?].name);
        let value = c.get("value").unwrap_or(&Value::Null);
        let mut with = |sql: &str, v: Bound| {
            values.push(v);
            parts.push(
                sql.replace('@', &name)
                    .replace('?', &format!("?{}", values.len())),
            )
        };
        match arg_str(c, "is")? {
            "equals" => with("@ = ?", bound(value)?),
            "not" => with("@ IS NOT ?", bound(value)?),
            "over" => with("@ > ?", bound(value)?),
            "under" => with("@ < ?", bound(value)?),
            "has" => with(
                "(typeof(@) <> 'blob' AND @ LIKE ? ESCAPE '\\')",
                like(
                    value
                        .as_str()
                        .ok_or_else(|| MiniError::invalid("`value` must be a text"))?,
                )?,
            ),
            "empty" => parts.push(format!("({name} IS NULL OR {name} = '')")),
            "filled" => parts.push(format!("({name} IS NOT NULL AND {name} <> '')")),
            _ => {
                return Err(MiniError::invalid(
                    "`is` must be equals, not, has, over, under, empty or filled",
                ))
            }
        }
    }
    Ok((
        if parts.is_empty() {
            String::new()
        } else {
            format!(" WHERE {}", parts.join(" AND "))
        },
        values,
    ))
}

/// Many conditions joined by OR, as a tree and not a chain: SQLite limits how deep an expression goes.
fn grouped(parts: &[String]) -> String {
    match parts {
        [one] => one.clone(),
        _ => {
            let (a, b) = parts.split_at(parts.len() / 2);
            format!("({} OR {})", grouped(a), grouped(b))
        }
    }
}

/// What to select so that a cell too large to hold is told by its size and not read.
fn shown(table: &Table) -> Vec<String> {
    let columns = table.columns.iter().take(MAX_COLUMNS);
    let guarded = table.columns.len() <= MAX_COLUMNS;
    columns.flat_map(|c| {
        let c = quoted(&c.name);
        let most = MAX_VALUE / 4;
        if guarded { vec![format!("CASE WHEN octet_length({c}) > {most} THEN NULL ELSE {c} END"), format!("CASE WHEN octet_length({c}) > {most} THEN typeof({c}) || octet_length({c}) END")] } else { vec![c, "NULL".into()] }
    }).collect()
}
/// Cells of a row selected by [`shown`], from column `from` on.
fn cells(
    row: &rusqlite::Row<'_>,
    from: usize,
    columns: usize,
    clip: usize,
    pictures: &mut usize,
) -> rusqlite::Result<Vec<Value>> {
    (0..columns).map(|i| {
        let large: Option<String> = row.get(from + i * 2 + 1)?;
        Ok(match large.as_deref() {
            Some(l) if l.starts_with("blob") => json!({ "blob": l[4..].parse::<u64>().unwrap_or(0) }),
            Some(l) => json!({ "text": "", "size": l.trim_start_matches(char::is_alphabetic).parse::<u64>().unwrap_or(0) }),
            None => plain(row.get_ref(from + i * 2)?, clip, pictures),
        })
    }).collect()
}

fn page(args: &Value) -> MiniResult<(u64, u64)> {
    Ok((
        opt_u64(args, "limit")?.unwrap_or(100).min(MAX_ROWS),
        opt_u64(args, "offset")?.unwrap_or(0).min(MAX_SKIP),
    ))
}
fn clip_for(rows: u64, columns: usize) -> usize {
    (PAGE / (rows.max(1) as usize * columns.max(1))).clamp(60, CLIP)
}

/// The key of a row, for `dbCell`: `{row}` or `{key: [...]}`.
pub fn key_of(row: &rusqlite::Row<'_>, key: &Key) -> rusqlite::Result<Value> {
    Ok(match key {
        Key::Rowid(_) => json!({ "row": row.get::<_, i64>(0)?.to_string() }),
        Key::Columns(c) => {
            json!({ "key": (0..c.len()).map(|i| Ok(plain(row.get_ref(i)?, 4_000, &mut 0))).collect::<rusqlite::Result<Vec<_>>>()? })
        }
        Key::None => Value::Null,
    })
}
pub fn key_columns(table: &Table, key: &Key) -> Vec<String> {
    match key {
        Key::Rowid(r) => vec![(*r).into()],
        Key::Columns(c) => c.iter().map(|&i| quoted(&table.columns[i].name)).collect(),
        Key::None => Vec::new(),
    }
}

pub fn rows(look: &Look, args: &Value) -> MiniResult<Value> {
    let conn = &look.conn;
    let table = schema::table(conn, arg_str(args, "table")?)?;
    let (limit, offset) = page(args)?;
    let (filter, values) = conditions(&table, args)?;
    let (key, from) = (table.key(), quoted(&table.name));
    let sort = match args.get("sort") {
        None | Some(Value::Null) => None,
        Some(s) => Some(format!(
            "{}{}",
            quoted(&table.columns[table.column(arg_str(s, "column")?)?].name),
            if opt_bool(s, "down").unwrap_or(false) {
                " DESC"
            } else {
                ""
            }
        )),
    };
    let keys = key_columns(&table, &key);
    // The key last, so that rows with the same value keep their places from one page to the next.
    let order: Vec<String> = sort.iter().cloned().chain(keys.iter().cloned()).collect();
    let order = if order.is_empty() {
        String::new()
    } else {
        format!(" ORDER BY {}", order.join(", "))
    };
    let columns = table.columns.len().min(MAX_COLUMNS);
    let (clip, mut pictures) = (clip_for(limit, columns), PICTURES);
    let (mut out, mut out_keys) = (Vec::new(), Vec::new());
    if limit > 0 && columns > 0 {
        let select = [keys.clone(), shown(&table)].concat().join(", ");
        let params = params_from_iter(values.iter());
        if let Key::Rowid(rowid) = key {
            // The row numbers first: sorting then carries numbers around, and not whole rows with everything in them.
            let numbers: Vec<i64> = conn
                .prepare(&format!(
                    "SELECT {rowid} FROM main.{from}{filter}{order} LIMIT {limit} OFFSET {offset}"
                ))
                .and_then(|mut st| st.query_map(params, |r| r.get(0))?.collect())
                .map_err(file_error)?;
            let mut one = conn
                .prepare(&format!(
                    "SELECT {select} FROM main.{from} WHERE {rowid} = ?1"
                ))
                .map_err(file_error)?;
            for n in numbers {
                let (k, c) = one
                    .query_row([n], |r| {
                        Ok((key_of(r, &key)?, cells(r, 1, columns, clip, &mut pictures)?))
                    })
                    .map_err(file_error)?;
                out_keys.push(k);
                out.push(c);
            }
        } else {
            let mut all = conn
                .prepare(&format!(
                    "SELECT {select} FROM main.{from}{filter}{order} LIMIT {limit} OFFSET {offset}"
                ))
                .map_err(file_error)?;
            let mut got = all.query(params).map_err(file_error)?;
            while let Some(r) = got.next().map_err(file_error)? {
                out_keys.push(key_of(r, &key).map_err(file_error)?);
                out.push(cells(r, keys.len(), columns, clip, &mut pictures).map_err(file_error)?);
            }
        }
    }
    let mut answer = Map::from_iter([
        (
            "columns".to_string(),
            json!(table
                .columns
                .iter()
                .take(MAX_COLUMNS)
                .map(|c| &c.name)
                .collect::<Vec<_>>()),
        ),
        ("rows".to_string(), json!(out)),
    ]);
    if key != Key::None {
        answer.insert("keys".into(), json!(out_keys));
    }
    if opt_bool(args, "count").unwrap_or(false) {
        let total = look
            .briefly(COUNTING, || {
                conn.query_row(
                    &format!("SELECT count(*) FROM main.{from}{filter}"),
                    params_from_iter(values.iter()),
                    |r| r.get::<_, i64>(0),
                )
            })
            .map_err(file_error)?;
        answer.insert("total".into(), json!(total));
    }
    Ok(Value::Object(answer))
}

/// The conditions that pick the row a key names; what they compare with is added to `values`.
fn this_row(table: &Table, key: &Value, values: &mut Vec<Bound>) -> MiniResult<Vec<String>> {
    let bad = || MiniError::invalid("`key` is not one of this table's");
    let (names, own) = match (
        table.key(),
        key.get("row").and_then(Value::as_str),
        key.get("key").and_then(Value::as_array),
    ) {
        (Key::Rowid(r), Some(n), _) => (
            vec![r.to_string()],
            vec![Bound(rusqlite::types::Value::Integer(
                n.parse().map_err(|_| bad())?,
            ))],
        ),
        (k @ Key::Columns(_), _, Some(parts)) => (
            key_columns(table, &k),
            parts.iter().map(bound).collect::<MiniResult<Vec<_>>>()?,
        ),
        _ => return Err(bad()),
    };
    if names.len() != own.len() {
        return Err(bad());
    }
    let from = values.len();
    values.extend(own);
    Ok(names
        .iter()
        .enumerate()
        .map(|(i, n)| format!("{n} = ?{}", from + i + 1))
        .collect())
}

pub fn cell(look: &Look, args: &Value) -> MiniResult<Value> {
    let table = schema::table(&look.conn, arg_str(args, "table")?)?;
    let column = quoted(&table.columns[table.column(arg_str(args, "column")?)?].name);
    let gone = || {
        trouble(
            ErrorCode::NotFound,
            "no_row",
            "This row is no longer in the database.",
        )
    };
    let mut values = Vec::new();
    let is = this_row(
        &table,
        args.get("key")
            .ok_or_else(|| MiniError::invalid("`key` is required"))?,
        &mut values,
    )?;
    let sql = format!(
        "SELECT {column} FROM main.{} WHERE {}",
        quoted(&table.name),
        is.join(" AND ")
    );
    look.conn
        .query_row(&sql, params_from_iter(values.iter()), |r| {
            Ok(match r.get_ref(0)? {
                ValueRef::Text(t) => { let (text, whole) = clipped(t, CELL / 4); json!({ "text": text, "size": t.len(), "whole": whole }) }
                ValueRef::Blob(b) => { let part = &b[..b.len().min(CELL)]; json!({ "data": base64::engine::general_purpose::STANDARD.encode(part), "type": picture(b), "size": b.len(), "whole": part.len() == b.len() }) }
                other => json!({ "value": plain(other, CLIP, &mut 0), "whole": true }),
            })
        })
        .map_err(|e| if e == rusqlite::Error::QueryReturnedNoRows { gone() } else { file_error(e) })
}

pub fn query(look: &Look, args: &Value) -> MiniResult<Value> {
    let sql = arg_str(args, "sql")?;
    if sql.len() > MAX_SQL {
        return Err(MiniError::invalid(
            "the query is longer than 20,000 characters",
        ));
    }
    let (limit, offset) = page(args)?;
    let wrong = |e| sql_error(e, sql);
    let nothing = || {
        trouble(
            ErrorCode::InvalidInput,
            "sql",
            "Write a query that starts with SELECT.",
        )
    };
    if sql.trim().trim_end_matches(';').is_empty() {
        return Err(nothing());
    }
    let started = std::time::Instant::now();
    let mut st: Statement<'_> = look.conn.prepare(sql).map_err(wrong)?;
    // The authorizer has refused everything that writes; this is what SQLite itself says of the statement.
    if !st.readonly() {
        return Err(trouble(
            ErrorCode::Forbidden,
            "read_only",
            "Mini only reads this file. Write a query that starts with SELECT.",
        ));
    }
    let names: Vec<String> = st.column_names().map(String::from).collect();
    if names.is_empty() || st.parameter_count() > 0 {
        return Err(if names.is_empty() {
            nothing()
        } else {
            trouble(ErrorCode::InvalidInput, "sql", "Write the values into the query itself: Mini has nothing to put in place of ? or :name.")
        });
    }
    let columns = names.len().min(MAX_COLUMNS);
    let (clip, mut pictures) = (clip_for(limit, columns), PICTURES);
    let mut got = st.query([]).map_err(wrong)?;
    let (mut out, mut skipped, mut more) = (Vec::new(), 0, false);
    while let Some(r) = got.next().map_err(wrong)? {
        if skipped < offset {
            skipped += 1;
        } else if out.len() as u64 >= limit {
            more = true;
            break;
        } else {
            out.push(
                (0..columns)
                    .map(|i| Ok(plain(r.get_ref(i)?, clip, &mut pictures)))
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(wrong)?,
            );
        }
    }
    Ok(
        json!({ "columns": names[..columns], "rows": out, "more": more, "ms": started.elapsed().as_millis() as u64 }),
    )
}
