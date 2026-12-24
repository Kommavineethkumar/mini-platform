// Typed helpers over the `db*` ops of `host.fs` (crates/mini-caps/src/fs/db): look inside a SQLite file, read only.
import type { DbAnswer, DbChanges, DbKey, DbMark, DbRows, DbRowsOptions, DbTables, DbValue } from "@mini/types";
import type { CapCaller } from "./caps";

export interface Db {
  /** The tables and views of a SQLite file, with their columns, row counts and foreign keys. */
  tables(path: string): Promise<DbTables>;
  /** A page of rows, sorted and filtered by the database. */
  rows(path: string, opts: DbRowsOptions): Promise<DbRows>;
  /** All of one cell, up to 5 MB. */
  cell(path: string, opts: { table: string; key: DbKey; column: string }): Promise<DbValue>;
  /** The answer to one SELECT. What is wrong with it is an error whose `detail` has `reason: "sql"` and `at`, the place in the text. */
  query(path: string, sql: string, opts?: { limit?: number; offset?: number }): Promise<DbAnswer>;
  /** Keep the state of now, to ask later what changed since. Give it back with `unmark`. */
  mark(path: string): Promise<DbMark>;
  /** The rows added, changed and removed since a mark, table by table. */
  changes(path: string, markId: string, opts?: { limit?: number }): Promise<DbChanges>;
  unmark(markId: string): Promise<void>;
}

export const makeDb = (c: CapCaller): Db => ({
  tables: (path) => c.cap("host.fs", "dbTables", { path }),
  rows: (path, o) => c.cap("host.fs", "dbRows", { path, ...o }),
  cell: (path, o) => c.cap("host.fs", "dbCell", { path, ...o }),
  query: (path, sql, o) => c.cap("host.fs", "dbQuery", { path, sql, ...o }),
  mark: (path) => c.cap("host.fs", "dbMark", { path }),
  changes: (path, markId, o) => c.cap("host.fs", "dbChanges", { path, markId, ...o }),
  async unmark(markId) { await c.cap("host.fs", "dbUnmark", { markId }); },
});
