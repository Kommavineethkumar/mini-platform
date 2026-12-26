//! Tasks a team deleted, kept so they can be brought back (`tasks::deleted`; migration `deleted_tasks`).
//!
//! `body` holds the rows a delete takes with it, as they were: the task, its comments with their replies and reactions, its
//! links, and whether its work order was paused. Rows are copied whole by column name, so a column added to those tables later
//! is kept without a change here.

use super::{db_err, SqliteTx};
use mini_contract::{MiniError, MiniResult};
use rusqlite::{params, types::ValueRef, Row};
use serde_json::{json, Map, Value};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS deleted_tasks(
  task_id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  title TEXT NOT NULL, column_id TEXT NOT NULL, created_by TEXT NOT NULL, comments INTEGER NOT NULL,
  deleted_by TEXT NOT NULL, deleted_at INTEGER NOT NULL,
  body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS deleted_tasks_board ON deleted_tasks(board_id, deleted_at DESC, task_id);
CREATE INDEX IF NOT EXISTS deleted_tasks_age ON deleted_tasks(deleted_at);
"#;

/// A deleted task without its body: what a list needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeletedTask {
    pub task_id: String,
    pub board_id: String,
    pub title: String,
    pub column_id: String,
    pub created_by: String,
    pub comments: i64,
    pub deleted_by: String,
    pub deleted_at: i64,
}

const COLS: &str = "task_id, board_id, title, column_id, created_by, comments, deleted_by, deleted_at";

fn deleted(r: &Row) -> rusqlite::Result<DeletedTask> {
    Ok(DeletedTask {
        task_id: r.get(0)?,
        board_id: r.get(1)?,
        title: r.get(2)?,
        column_id: r.get(3)?,
        created_by: r.get(4)?,
        comments: r.get(5)?,
        deleted_by: r.get(6)?,
        deleted_at: r.get(7)?,
    })
}

/// The tables a restore writes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kept {
    Task,
    Comment,
    Reply,
    Reaction,
    Pause,
}

impl Kept {
    fn table(self) -> &'static str {
        match self {
            Kept::Task => "tasks",
            Kept::Comment => "task_comments",
            Kept::Reply => "task_comment_threads",
            Kept::Reaction => "task_reactions",
            Kept::Pause => "p56_dispatch_pauses",
        }
    }
}

impl SqliteTx<'_> {
    /// Whole rows as objects by column name.
    fn rows_whole(&mut self, sql: &str, id: &str) -> MiniResult<Vec<Value>> {
        let mut st = self.prepare(sql)?;
        let names: Vec<String> = st.column_names().into_iter().map(String::from).collect();
        let mut rows = st.query([id]).map_err(db_err)?;
        let mut out = Vec::new();
        while let Some(r) = rows.next().map_err(db_err)? {
            let mut row = Map::new();
            for (i, name) in names.iter().enumerate() {
                let v = match r.get_ref(i).map_err(db_err)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(n) => json!(n),
                    ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
                    ValueRef::Blob(_) => return Err(MiniError::internal("a task's rows hold no blobs")),
                };
                row.insert(name.clone(), v);
            }
            out.push(Value::Object(row));
        }
        Ok(out)
    }

    /// What deleting a task takes with it.
    pub fn task_whole(&mut self, id: &str) -> MiniResult<Value> {
        let in_task = "comment_id IN (SELECT id FROM task_comments WHERE task_id = ?1)";
        Ok(json!({
            "task": self.rows_whole("SELECT * FROM tasks WHERE id = ?1", id)?.pop(),
            "comments": self.rows_whole("SELECT * FROM task_comments WHERE task_id = ?1 ORDER BY created_at, rowid", id)?,
            "replies": self.rows_whole(&format!("SELECT * FROM task_comment_threads WHERE {in_task}"), id)?,
            "reactions": self.rows_whole(&format!("SELECT * FROM task_reactions WHERE {in_task}"), id)?,
            "needs": self.rows_whole("SELECT * FROM task_dependencies WHERE task_id = ?1 ORDER BY created_at", id)?,
            "blocks": self.rows_whole("SELECT * FROM task_dependencies WHERE depends_on_task_id = ?1 ORDER BY created_at", id)?,
            "pause": self.rows_whole("SELECT * FROM p56_dispatch_pauses WHERE task_id = ?1", id)?,
            "children": self.rows_whole("SELECT id FROM tasks WHERE parent_task_id = ?1 ORDER BY created_at, id", id)?,
        }))
    }

    /// Puts a kept row back. Columns the table no longer has are left out; ones it gained since take their default.
    pub fn insert_kept(&mut self, what: Kept, row: &Map<String, Value>) -> MiniResult<()> {
        let table = what.table();
        let known = self.many("SELECT name FROM pragma_table_info(?1)", [table], |r| r.get::<_, String>(0))?;
        let (mut cols, mut values): (Vec<String>, Vec<rusqlite::types::Value>) = (Vec::new(), Vec::new());
        for name in known {
            let Some(v) = row.get(&name) else { continue };
            values.push(match v {
                Value::Null => rusqlite::types::Value::Null,
                Value::String(s) => s.clone().into(),
                Value::Number(n) => match n.as_i64() {
                    Some(n) => n.into(),
                    None => n.as_f64().unwrap_or_default().into(),
                },
                _ => return Err(MiniError::internal("a kept row holds only plain values")),
            });
            cols.push(format!("\"{name}\""));
        }
        let marks = vec!["?"; cols.len()].join(",");
        self.exec(&format!("INSERT INTO {table}({}) VALUES ({marks})", cols.join(",")), rusqlite::params_from_iter(values))?;
        Ok(())
    }

    pub fn keep_deleted_task(&mut self, t: &DeletedTask, body: &Value) -> MiniResult<()> {
        self.exec(
            &format!("INSERT OR REPLACE INTO deleted_tasks({COLS}, body) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
            params![t.task_id, t.board_id, t.title, t.column_id, t.created_by, t.comments, t.deleted_by, t.deleted_at, body.to_string()],
        )?;
        Ok(())
    }
    pub fn deleted_tasks(&mut self, board: &str, since: i64) -> MiniResult<Vec<DeletedTask>> {
        self.many(
            &format!("SELECT {COLS} FROM deleted_tasks WHERE board_id = ?1 AND deleted_at >= ?2 ORDER BY deleted_at DESC, task_id"),
            params![board, since],
            deleted,
        )
    }
    pub fn deleted_task(&mut self, id: &str, since: i64) -> MiniResult<Option<DeletedTask>> {
        self.one(&format!("SELECT {COLS} FROM deleted_tasks WHERE task_id = ?1 AND deleted_at >= ?2"), params![id, since], deleted)
    }
    pub fn deleted_task_body(&mut self, id: &str) -> MiniResult<Option<Value>> {
        let text: Option<String> = self.one("SELECT body FROM deleted_tasks WHERE task_id = ?1", [id], |r| r.get(0))?;
        text.map(|t| serde_json::from_str(&t).map_err(|e| MiniError::internal(format!("a deleted task cannot be read: {e}")))).transpose()
    }
    pub fn drop_deleted_task(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM deleted_tasks WHERE task_id = ?1", [id])?;
        Ok(())
    }
    /// Keeps the newest `keep` of a board.
    pub fn trim_deleted_tasks(&mut self, board: &str, keep: usize) -> MiniResult<()> {
        self.exec(
            "DELETE FROM deleted_tasks WHERE task_id IN \
             (SELECT task_id FROM deleted_tasks WHERE board_id = ?1 ORDER BY deleted_at DESC, task_id LIMIT -1 OFFSET ?2)",
            params![board, keep as i64],
        )?;
        Ok(())
    }
    pub fn any_deleted_task_before(&mut self, at: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM deleted_tasks WHERE deleted_at < ?1 LIMIT 1", [at], |r| r.get::<_, i64>(0))?.is_some())
    }
    pub fn drop_deleted_tasks_before(&mut self, at: i64) -> MiniResult<u64> {
        self.exec("DELETE FROM deleted_tasks WHERE deleted_at < ?1", [at])
    }
    pub fn board_by_id(&mut self, id: &str) -> MiniResult<Option<crate::tasks::Board>> {
        self.one(&format!("SELECT {} FROM task_boards WHERE id = ?1", super::BOARD_COLS), [id], super::board_row)
    }
    pub fn set_task_parent(&mut self, id: &str, parent: &str) -> MiniResult<()> {
        self.exec("UPDATE tasks SET parent_task_id = ?2 WHERE id = ?1", params![id, parent])?;
        Ok(())
    }
}
