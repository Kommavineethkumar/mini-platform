import { describe, expect, it } from "vitest";
import { MENU_ITEMS_MAX, extensionPointsOf, extensionPointsProblem, menuItemsOf } from "@mini/types/extensionPoints";
import { satisfies } from "../src/semver";

const POINT = { id: "editor.command", version: "1.2.0" };
const addOn = (entries: unknown, over: Record<string, unknown> = {}) => ({
  extends: [{ app: "dev.mini.editor", point: "editor.command", range: "^1.0.0" }],
  contributes: { "editor.command": entries },
  actions: [
    { id: "lines.sort.v1", handler: "worker", sideEffect: "none" }, { id: "lines.trim.v1", handler: "worker", sideEffect: "none" },
    { id: "lines.send.v1", handler: "worker", sideEffect: "external" }, { id: "lines.show.v1", handler: "ui", sideEffect: "none" },
  ],
  ...over,
});
const items = (m: unknown, host = "dev.mini.editor") => menuItemsOf(m, host, POINT, satisfies);
const sort = { id: "sort", title: " Sort lines ", description: "A to Z", needs: "selection", handlers: { run: "lines.sort.v1" } };

describe("an add-on's rows in an app's menu", () => {
  it("keeps a good row, trimmed", () => {
    expect(items(addOn([sort]))).toEqual([{ id: "sort", title: "Sort lines", description: "A to Z", needs: "selection", run: "lines.sort.v1" }]);
  });

  it("only for the app, the point and a version of it that the add-on was written for", () => {
    expect(items(addOn([sort]), "dev.mini.notes")).toEqual([]);
    expect(menuItemsOf(addOn([sort]), "dev.mini.editor", { id: "editor.command", version: "2.0.0" }, satisfies)).toEqual([]);
    expect(menuItemsOf(addOn([sort]), "dev.mini.editor", { id: "editor.panel", version: "1.0.0" }, satisfies)).toEqual([]);
    expect(items({ contributes: { "editor.command": [sort] } })).toEqual([]);
  });

  it("drops a row whose action could change something, has no worker behind it or belongs to somebody else", () => {
    const run = (action: string) => [{ id: "x", title: "X", handlers: { run: action } }];
    for (const a of ["lines.send.v1", "lines.show.v1", "notes.delete.v1"]) expect(items(addOn(run(a)))).toEqual([]);
  });

  it("drops a malformed or repeated row, and all past the limit", () => {
    expect(items(addOn([{ ...sort, id: "Bad id" }, { ...sort, title: "two\nlines" }, { ...sort, handlers: {} }, null, sort, sort]))).toHaveLength(1);
    expect(items(addOn(Array.from({ length: 40 }, (_, i) => ({ ...sort, id: `r${i}` }))))).toHaveLength(MENU_ITEMS_MAX);
    expect(items(addOn("sort"))).toEqual([]);
  });
});

describe("an app's points", () => {
  it("are read only when the whole list is good", () => {
    const good = { id: "editor.command", version: "1.0.0", title: "Commands", ui: { slot: "context-menu" } };
    expect(extensionPointsOf({ extensionPoints: [good] })).toEqual([good]);
    expect(extensionPointsOf({ extensionPoints: [good, { id: "x" }] })).toEqual([]);
    expect(extensionPointsProblem({})).toBeNull();
  });
});
