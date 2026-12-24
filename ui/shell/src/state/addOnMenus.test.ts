// Rows add-ons add to an app's menu: whose rows, in what order, and how the shell checks the messages.
import { beforeEach, describe, expect, it } from "vitest";
import { ADD_ON_DATA_MAX } from "@mini/types/extensionPoints";
import { parseAppMessage } from "./bridgeMsg";
import { keepPluginMenus, menuRowsFor, pluginMenus, recordPluginMenus } from "./contributions";

const EDITOR = { id: "dev.mini.editor", extensionPoints: [{ id: "editor.command", version: "1.0.0", title: "Commands", ui: { slot: "context-menu" } }] };
const addOn = (title: string, range = "^1.0.0") => ({
  extends: [{ app: "dev.mini.editor", point: "editor.command", range }],
  contributes: { "editor.command": [{ id: "go", title, handlers: { run: "x.go.v1" } }] },
  actions: [{ id: "x.go.v1", handler: "worker", sideEffect: "none" }],
});
const ON = [{ id: "dev.b.two", name: "Two" }, { id: "dev.a.one", name: "One" }];

beforeEach(() => { keepPluginMenus(new Set()); });

describe("menuRowsFor", () => {
  it("lists the rows of the add-ons that are on, by add-on name, each with an id of its own", () => {
    recordPluginMenus("dev.a.one", addOn("Go")); recordPluginMenus("dev.b.two", addOn("Go")); recordPluginMenus("dev.c.off", addOn("Off"));
    expect(menuRowsFor(EDITOR, "editor.command", ON)).toEqual([
      { item: { id: "dev.a.one/go", title: "Go", from: "One" }, addOn: "dev.a.one", action: "x.go.v1" },
      { item: { id: "dev.b.two/go", title: "Go", from: "Two" }, addOn: "dev.b.two", action: "x.go.v1" },
    ]);
  });

  it("gives nothing for a point the app does not declare, or a version the add-on was not written for", () => {
    recordPluginMenus("dev.a.one", addOn("Go", "^2.0.0"));
    expect(menuRowsFor(EDITOR, "editor.command", ON)).toEqual([]);
    recordPluginMenus("dev.a.one", addOn("Go"));
    expect(menuRowsFor(EDITOR, "editor.other", ON)).toEqual([]);
    expect(menuRowsFor({ id: "dev.mini.editor" }, "editor.command", ON)).toEqual([]);
    expect(menuRowsFor({ ...EDITOR, id: "dev.mini.notes" }, "editor.command", ON)).toEqual([]);
  });

  it("keeps only add-ons that add to an app, and forgets removed ones", () => {
    recordPluginMenus("dev.p", { contributes: { "palette.commands": [] } });
    recordPluginMenus("dev.a.one", addOn("Go"));
    expect([...pluginMenus.value.keys()]).toEqual(["dev.a.one"]);
    keepPluginMenus(new Set());
    expect(pluginMenus.value.size).toBe(0);
  });
});

describe("the bridge messages", () => {
  const win = {} as Window;
  const parse = (m: object) => parseAppMessage({ data: { mini: 1, ...m }, source: win, origin: "null" } as never, win);
  it("need an id, a point and, to run, a row", () => {
    expect(parse({ type: "addons.menu", id: "1", point: "editor.command" })).toEqual({ type: "addons.menu", id: "1", point: "editor.command" });
    expect(parse({ type: "addons.menu", point: "editor.command" })).toBeNull();
    expect(parse({ type: "addons.run", id: "1", point: "editor.command", item: "a/go", input: { text: "x" } })).toEqual({ type: "addons.run", id: "1", point: "editor.command", item: "a/go", input: { text: "x" } });
    expect(parse({ type: "addons.run", id: "1", point: "editor.command", input: {} })).toBeNull();
  });
  it("refuse more than an add-on may be handed", () => {
    expect(parse({ type: "addons.run", id: "1", point: "editor.command", item: "a/go", input: "x".repeat(ADD_ON_DATA_MAX) })).toBeNull();
  });
});
