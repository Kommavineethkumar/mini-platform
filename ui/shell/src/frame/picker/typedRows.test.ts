import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { NO_LAUNCHER_SETTINGS, type LauncherOwnCommand } from "@mini/types/launcherSettings";
import { appSearches, splitThings, thingRows, thingsAppOf, thingsRow, type AppSearch } from "./appThings";
import { appCommandRows, ownCommandRows } from "./rows";
import { TYPED_MAX, typedOf, typedRows } from "./typedRows";

const books = {
  id: "dev.t.books", enabled: true, manifest: {
    schema: "mini.app/v1", id: "dev.t.books", name: "Books", version: "1.0.0", views: [{ id: "main", title: "Books", slots: ["pane"] }],
    actions: [{ id: "books.find.v1", title: "Find", sideEffect: "none" }, { id: "books.add.v1", title: "Add", sideEffect: "local" }],
    launcher: { search: { action: "books.find.v1" }, commands: [
      { id: "add", title: "Shelve a book", mode: "run", action: "books.add.v1", arguments: [{ name: "title", title: "Title", required: true }], input: { from: "launcher" }, fallback: true },
      { id: "other", title: "Say a title", mode: "run", action: "books.add.v1", arguments: [{ name: "title", title: "Title" }] },
    ] },
  },
};
const actions = books.manifest.actions.map((a) => ({ ...a, appId: books.id, appName: "Books" })) as unknown as ActionInfo[];
const own: LauncherOwnCommand[] = [{ id: "define", title: "Define", do: "ask", prompt: "Define {input}" }, { id: "plan", title: "Plan my day", do: "ask", prompt: "Plan" }];
const rows = [...appCommandRows([books]), ...ownCommandRows(own)];
const searches = appSearches([books], actions, NO_LAUNCHER_SETTINGS);
const base = { query: "buy milk", rows, listed: [], aliases: {}, searches, actions };
const titles = (o: Partial<Parameters<typeof typedRows>[0]> = {}) => typedRows({ ...base, ...o }).map((r) => r.title);

describe("rows that take what was typed", () => {
  it("are the commands that say so, the person's own with {input}, and the apps that are only looked in when asked to", () => {
    expect(titles()).toEqual(["Shelve a book: “buy milk”", "Define: “buy milk”", "Look in Books for “buy milk”"]);
    expect(titles({ query: "  " })).toEqual([]);
    expect(titles({ query: "b" })).toEqual(["Shelve a book: “b”", "Define: “b”"]);
    expect(titles({ query: `${"long ".repeat(30)}\nend` })[1]!.length).toBeLessThan(60);
  });
  it("leave out one that is listed for the words anyway, or whose alias was typed", () => {
    expect(titles({ listed: [rows[0]!] })).toEqual(["Define: “buy milk”", "Look in Books for “buy milk”"]);
    expect(titles({ query: "d milk", aliases: { "own:define": "d" } })).not.toContain("Define: “d milk”");
  });
  it("are six at most, those used most first", () => {
    const many = ownCommandRows(Array.from({ length: 8 }, (_, i): LauncherOwnCommand => ({ id: `c${i}`, title: `C${i}`, do: "ask", prompt: "{input}" })));
    const got = titles({ rows: [...many, ...rows], usage: new Map([["action:books.find.v1", 2], ["action:books.add.v1", 5]]) });
    expect(got).toHaveLength(TYPED_MAX);
    expect(got.slice(0, 3)).toEqual(["Shelve a book: “buy milk”", "Look in Books for “buy milk”", "C0: “buy milk”"]);
  });
  it("know what a command would run with the words", () => {
    expect(typedOf(typedRows(base)[0])).toMatchObject({ action: { id: "books.add.v1" }, input: { from: "launcher", title: "buy milk" }, text: "buy milk" });
  });
});

describe("which apps are asked", () => {
  const asked = (firstParty: boolean | undefined, s = {}) => appSearches([{ ...books, firstParty }], actions, { ...NO_LAUNCHER_SETTINGS, ...s }).map((x) => x.asked);
  const row = thingsRow(books.id);
  it("is one that came with Mini, or one the person chose; a hidden one is not there at all", () => {
    expect([asked(true), asked(undefined), asked(false, { shown: [row] })]).toEqual([[true], [false], [true]]);
    expect(asked(true, { hidden: [row] })).toEqual([]);
    expect(asked(undefined, { shown: ["launch:dev.t.other/*", "launch:dev.t.books/add"] })).toEqual([false]);
    expect([thingsAppOf(row), thingsAppOf("launch:dev.t.books/add")]).toEqual([books.id, null]);
  });
  it("is none that is off, whose action is not offered, or changes something", () => {
    expect(appSearches([{ ...books, enabled: false }], actions, NO_LAUNCHER_SETTINGS)).toEqual([]);
    expect(appSearches([books], [], NO_LAUNCHER_SETTINGS)).toEqual([]);
    expect(appSearches([books], [{ ...actions[0]!, sideEffect: "local" }], NO_LAUNCHER_SETTINGS)).toEqual([]);
  });
});

describe("what an app answered", () => {
  const s = searches[0] as AppSearch;
  const list = (items: unknown[], more = {}) => ({ screen: "list", items, ...more });
  const got = (out: unknown, q = "dune", search = s) => thingRows(search, out, q).map((r) => r.title);
  it("is at most five rows, the best named first", () => {
    expect(got(list([{ id: "0", title: "Quicksand undunes" }, ...Array.from({ length: 7 }, (_, i) => ({ id: `x${i}`, title: `Dune ${i}` })), { id: "9", title: "Dune" }]))).toEqual(["Dune", "Dune 0", "Dune 1", "Dune 2", "Dune 3"]);
  });
  it("is filtered here, unless the app did the search", () => {
    const items = [{ id: "1", title: "Dune" }, { id: "2", title: "Emma" }, { id: "3", title: "Sand", keywords: ["dune"] }];
    expect(got(list(items))).toEqual(["Dune", "Sand"]);
    expect(got(list(items, { search: "app" }))).toEqual(["Dune", "Emma", "Sand"]);
  });
  it("leaves out what is malformed and what nothing can be done with, and refuses what is no list", () => {
    expect(got(list([{ id: "1" }, { id: "2", title: "Dune", actions: [{ do: "copy", title: "Copy", text: "x" }] }, { id: "3", title: "Dune II" }]), "dune", { ...s, view: undefined })).toEqual(["Dune"]);
    expect(() => got({ screen: "detail", text: "x" })).toThrow();
    expect(() => got("no")).toThrow();
  });
  it("stands under the app's name", () => {
    const other = { ...s, appId: "dev.t.films", label: "Films" };
    const items = [...thingRows(s, list([{ id: "1", title: "Dune" }]), "dune"), ...thingRows(other, list([{ id: "1", title: "Dune" }]), "dune")];
    const groups = splitThings([{ kind: "app", title: "Apps", items: [] }, { kind: "thing", title: "x", items }]);
    expect(groups.map((g) => [g.key, g.title, g.items.length])).toEqual([[undefined, "Apps", 0], ["thing:dev.t.books", "Books", 1], ["thing:dev.t.films", "Films", 1]]);
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
  });
});
