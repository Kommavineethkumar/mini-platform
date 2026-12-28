// The records of the team's own apps (state/appRecords.ts): the messages the shell reads for them, checked strictly.
import { describe, expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {};
const ok = (data: Record<string, unknown>) => parseAppMessage({ data: { mini: 1, ...data }, source: win, origin: "null" }, win, "http://127.0.0.1:7410");

describe("appRecords", () => {
  const READ = { type: "appRecords.read", id: "a1", app: "local.repairs", table: "repairs" }, CHANGE = { ...READ, type: "appRecords.change", record: "r1", fields: { status: "Done", urgent: true }, expect: { status: "", urgent: false } };
  it("kinds needs an id and carries nothing else", () => {
    expect(ok({ type: "appRecords.kinds", id: "a1", context: { workspace: "x" } })).toEqual({ type: "appRecords.kinds", id: "a1" });
    expect(ok({ type: "appRecords.kinds" })).toBeNull();
  });
  it("read names an app and a table that can stand in an address", () => {
    expect(ok({ ...READ, room: "x", context: { workspace: "x" } })).toEqual(READ);
    for (const bad of [{ id: undefined }, { app: "../x" }, { app: "a/b" }, { app: "a?b" }, { app: 5 }, { app: "" }, { table: "a.b" }, { table: "a/b" }, { table: "1a" }, { table: "__proto__" }, { table: undefined }]) expect(ok({ ...READ, ...bad })).toBeNull();
  });
  it("change carries plain values of a few fields", () => {
    expect(ok(CHANGE)).toEqual(CHANGE);
    const { expect: _e, ...bare } = CHANGE;
    expect(ok(bare)).toEqual(bare);
    for (const bad of [{ record: "" }, { record: "__proto__" }, { record: "a\nb" }, { fields: {} }, { fields: undefined }, { fields: { status: null } }, { fields: { status: { a: 1 } } }, { fields: { "a.b": "x" } }, { fields: { status: "x".repeat(401) } },
      { fields: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, 1])) }, { expect: "x" }, { expect: { status: [] } }]) expect(ok({ ...CHANGE, ...bad })).toBeNull();
  });
});
