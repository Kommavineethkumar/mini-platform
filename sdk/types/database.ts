// What `host.fs` says about a SQLite file (docs/CONTRACT.md § 3.12.1; crates/mini-caps/src/fs/db).

/** A value as JSON can hold it: as it is, or an object for a long text that was cut, for bytes, and for numbers JSON would change. */
export type DbCell =
  | null | number | string
  /** The first part of a longer text; `size` is all of it in bytes. `from`: where the part begins, in the rows of `changes`. */
  | { text: string; size: number; from?: number }
  /** So many bytes. `type` for a PNG, JPEG, GIF or WebP, and `data` (base64) when it is a small one. */
  | { blob: number; type?: string; data?: string }
  | { int: string }
  | { real: "Infinity" | "-Infinity" };

export interface DbColumn { name: string; /** As the table declares it; may be "". */ type: string; /** Its place in the primary key, from 1. */ key?: number; required?: boolean }
/** A declared foreign key. An empty `to` means the primary key of `table`. */
export interface DbLink { columns: string[]; table: string; to: string[] }
export interface DbTable {
  name: string;
  /** "virtual" is worked out by an add-on such as a search index, and "shadow" is where that keeps its own things. */
  kind: "table" | "view" | "virtual" | "shadow";
  /** Null for a view, and when counting took too long. */
  rows: number | null;
  columns: DbColumn[];
  links: DbLink[];
  /** The statement that made it. */
  sql?: string;
  /** Why it cannot be read, as a sentence. */
  trouble?: string;
  columnsLeftOut?: number;
}
export interface DbTables {
  /** Changes when the file does. */
  stamp: string;
  /** In bytes, with what is kept beside it. */
  size: number;
  /** Another program is keeping recent changes in a file beside it. */
  wal: boolean;
  /** There are more tables than these 1,000. */
  more: boolean;
  tables: DbTable[];
}

/** Which row: made by the host, only good for the table it came from. */
export type DbKey = { row: string } | { key: DbCell[] };
export type DbCondition =
  | { column: string; is: "equals" | "not" | "over" | "under"; value: string | number | { int: string } }
  | { column: string; is: "has"; value: string }
  | { column: string; is: "empty" | "filled" };
export interface DbRowsOptions {
  table: string;
  /** Only this row. */
  key?: DbKey;
  /** Rows with this text in any column. */
  find?: string;
  /** All must hold. */
  where?: DbCondition[];
  sort?: { column: string; down?: boolean };
  /** 100, at most 500. */
  limit?: number;
  offset?: number;
  /** Also say how many rows there are in all (`total`). */
  count?: boolean;
}
export interface DbRows { stamp: string; columns: string[]; rows: DbCell[][]; /** One for each row; not for a view. */ keys?: DbKey[]; /** With `count`; null when counting took too long. */ total?: number | null }
/** One cell, up to 5 MB of it. `whole` is false when there is more. */
export type DbValue =
  | { stamp: string; whole: boolean; size: number; text: string }
  | { stamp: string; whole: boolean; size: number; data: string; type: string | null }
  | { stamp: string; whole: boolean; value: DbCell };
export interface DbAnswer { stamp: string; columns: string[]; rows: DbCell[][]; more: boolean; ms: number }

export interface DbMark { markId: string; /** When, in ms. */ at: number; stamp: string }
export interface DbRowChange { change: "added" | "changed" | "removed"; key: DbKey; before?: DbCell[]; after?: DbCell[]; /** The places of the columns that differ. */ cells?: number[] }
export interface DbTableChange {
  name: string;
  /** "tooLarge": not compared, because of its size, the time, or a primary key that is another one now. */
  status: "changed" | "new" | "gone" | "tooLarge" | "unreadable";
  /** Rows in all; null when it was not there, or counting took too long. */
  before: number | null;
  after: number | null;
  added?: number;
  changed?: number;
  removed?: number;
  /** What rows were told apart by. A row number may change when the row does not. */
  by?: "key" | "rowNumber";
  columns?: string[];
  /** The first of them. */
  rows?: DbRowChange[];
  columnsAdded?: string[];
  columnsRemoved?: string[];
  trouble?: string;
}
export interface DbChanges { stamp: string; at: number; tables: DbTableChange[]; /** Tables that are as they were. */ same: string[] }
