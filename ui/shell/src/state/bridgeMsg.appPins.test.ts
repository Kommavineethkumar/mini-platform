// A list or a number from the team's apps on a project's page (state/projectPins.ts): the messages the shell reads for them, checked strictly.
import { describe, expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {}, context = { account: "a", org: "o", workspace: "a/w", project: "p" };
const ok = (data: Record<string, unknown>) => parseAppMessage({ data: { mini: 1, ...data }, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
const ADD = { type: "appPins.change", id: "c1", context, add: { app: "local.repairs", table: "repairs", show: "is", field: "status", choice: "New" } };

describe("appPins", () => {
  it("read needs an id and a place, and carries nothing else", () => {
    expect(ok({ type: "appPins.read", id: "r1", context, app: "x" })).toEqual({ type: "appPins.read", id: "r1", context });
    for (const bad of [{ id: undefined }, { context: undefined }, { context: "x" }, { context: {} }]) expect(ok({ type: "appPins.read", id: "r1", context, ...bad })).toBeNull();
  });
  it("change puts one on or takes one off, in names that can stand in an address", () => {
    expect(ok({ ...ADD, add: { ...ADD.add, room: "x" } })).toEqual(ADD);
    const off = { type: "appPins.change", id: "c2", context, remove: { app: "local.repairs", id: "pin~p~repairs~open~~" } };
    expect(ok(off)).toEqual(off);
    for (const add of [{ app: "../x" }, { table: "a/b" }, { table: "__proto__" }, { show: "everything" }, { field: "a.b" }, { field: undefined }, { choice: undefined }, { choice: "x".repeat(401) }, { show: "open" }]) expect(ok({ ...ADD, add: { ...ADD.add, ...add } })).toBeNull();
    for (const bad of [{ add: undefined }, { remove: { app: "local.repairs", id: "x" } }, { add: undefined, remove: { app: "a/b", id: "x" } }, { add: undefined, remove: { app: "local.repairs", id: "a\nb" } }]) expect(ok({ ...ADD, ...bad })).toBeNull();
  });
});
