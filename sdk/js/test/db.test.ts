import { describe, expect, it } from "vitest";
import type { CapCaller } from "../src/caps";
import { makeDb } from "../src/db";

describe("mini.db", () => {
  it("asks host.fs, one op for each function", async () => {
    const calls: unknown[] = [];
    const db = makeDb({ cap: async (cap, op, args) => { calls.push([cap, op, args]); return {} as never; } } as Partial<CapCaller> as CapCaller);
    await db.tables("a.db");
    await db.rows("a.db", { table: "t", find: "x", where: [{ column: "c", is: "equals", value: 1 }], sort: { column: "c", down: true }, limit: 5, offset: 10, count: true });
    await db.cell("a.db", { table: "t", key: { row: "1" }, column: "c" });
    await db.query("a.db", "SELECT 1", { limit: 2 });
    await db.mark("a.db");
    await db.changes("a.db", "dbm_1");
    await db.unmark("dbm_1");
    expect(calls).toEqual([
      ["host.fs", "dbTables", { path: "a.db" }],
      ["host.fs", "dbRows", { path: "a.db", table: "t", find: "x", where: [{ column: "c", is: "equals", value: 1 }], sort: { column: "c", down: true }, limit: 5, offset: 10, count: true }],
      ["host.fs", "dbCell", { path: "a.db", table: "t", key: { row: "1" }, column: "c" }],
      ["host.fs", "dbQuery", { path: "a.db", sql: "SELECT 1", limit: 2 }],
      ["host.fs", "dbMark", { path: "a.db" }],
      ["host.fs", "dbChanges", { path: "a.db", markId: "dbm_1" }],
      ["host.fs", "dbUnmark", { markId: "dbm_1" }],
    ]);
  });
});
