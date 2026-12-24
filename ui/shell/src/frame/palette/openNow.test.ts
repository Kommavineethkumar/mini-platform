import { describe, expect, it } from "vitest";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { LIST_MAX, OPEN_NOW_GROUP_KEY, foundOf, openNowItems, openOf, placeOpenNow, readGo, saysMore, type OpenView } from "./openNow";

const view = (id: string, app: string, title: string, used: number, more: Partial<OpenView> = {}): OpenView => ({ at: "view", id, appId: `dev.${app.toLowerCase()}`, app, title, where: "On screen", used, ...more });
const VIEWS = [
  view("a", "Editor", "budget.ts", 50, { front: true, where: "You are here" }),
  view("b", "Notes", "Q3 plan", 40, { at: "hidden", where: "Behind Editor", row: "n1" }),
  view("c", "Terminal", "server", 30, { at: "hidden" }),
  view("d", "Browser", "", 20),
  view("t", "Browser", "Harbour docs", 10, { at: "row", row: "tab-9" }),
];
const names = (typed: string, views = VIEWS) => openNowItems(views, typed).map((i) => i.title);
const g = (kind: PaletteGroup["kind"], items: PaletteItem[], key?: string): PaletteGroup => ({ kind, title: kind, items, ...(key ? { key } : {}) });
const item = (id: string, kind: PaletteItem["kind"], title: string, data?: unknown): PaletteItem => ({ id, kind, title, data });

describe("reading what was typed", () => {
  it("takes go to, switch and open as asking for what is open, with or without a name after them", () => {
    for (const t of ["go to", "go to ", "Switch", "switch to ", "open"]) expect(readGo(t)).toMatchObject({ list: true, sure: true, rest: "" });
    expect(readGo("go to q3 plan")).toEqual({ list: false, sure: true, rest: "q3 plan" });
    expect(readGo("open notes")).toEqual({ list: false, sure: false, rest: "notes" });
    for (const t of ["", "goto", "opening hours", "q3 plan", "go"]) expect(readGo(t)).toBeNull();
  });
});

describe("the rows", () => {
  it("says where a view named by what was typed is, and goes to it", () => {
    const [row] = openNowItems(VIEWS, "q3");
    expect(row).toMatchObject({ title: "Go to Q3 plan · Notes", sub: "Behind Editor" });
    expect(openOf(row)?.id).toBe("b");
  });
  it("finds a view by its app too, and one with no title by its app alone", () => {
    expect(names("terminal")).toEqual(["Go to server · Terminal"]);
    expect(names("browser")).toEqual(["Go to Browser"]);
  });
  it("lists nothing for a loose match, one letter or nothing at all", () => {
    for (const t of ["", "  ", "s", "lan", "erver"]) expect(names(t)).toEqual([]);
  });
  it("never offers the view the person is in by its name", () => {
    expect(names("budget")).toEqual([]);
  });
  it("lists every open view for go to, the one used last first and the one in front last", () => {
    expect(names("go to ")).toEqual(["Q3 plan · Notes", "server · Terminal", "Browser", "budget.ts · Editor"]);
    expect(names("open")).toEqual(names("switch"));
  });
  it("has nothing to list when the only thing open is in front", () => {
    expect(names("go to", VIEWS.slice(0, 1))).toEqual([]);
  });
  it("finds a tab no view is showing after go to, and leaves it to its own row otherwise", () => {
    expect(names("go to harbour")).toEqual(["Go to Harbour docs · Browser"]);
    expect(names("harbour")).toEqual([]);
  });
  it("keeps a long list short", () => {
    expect(names("go to", Array.from({ length: 30 }, (_, i) => view(`v${i}`, "Notes", `Note ${i}`, i)))).toHaveLength(LIST_MAX);
  });
  it("shows what an app shows and not its own name again", () => {
    expect(saysMore("Canvas", "Canvas", "Launch board")).toBe("Launch board");
    expect(saysMore("Notes", "notes", undefined)).toBe("");
  });
});

describe("its place in the list", () => {
  const items = openNowItems(VIEWS, "q3 plan");
  const app = item("app:notes", "app", "Notes", { appId: "dev.notes" });
  it("stands above opening the app again, under an answer and an alias", () => {
    const out = placeOpenNow([g("calc", [item("calc", "calc", "3")]), g("app", [app], "launcher:alias"), g("app", [app])], items, "q3 plan");
    expect(out.map((x) => x.key ?? x.kind)).toEqual(["calc", "launcher:alias", OPEN_NOW_GROUP_KEY, "app"]);
  });
  it("lets a row the words spell out in full stay first, and does not outrank it for a part of a name", () => {
    const cmd = item("command:q", "view", "q3"), other = item("command:r", "view", "q3 other");
    const out = placeOpenNow([g("view", [cmd, other])], openNowItems(VIEWS, "q3"), "q3");
    expect(out.map((x) => x.items[0]?.id)).toEqual(["command:q", "open-now:hidden:b", "command:r"]);
  });
  it("lists the same note once, and keeps what Notes found for its actions", () => {
    const note = item("note:n1", "note", "Q3 plan", { appId: "dev.notes", ref: "n1", title: "Q3 plan" }), twin = item("note:n2", "note", "Q3 plan", { appId: "dev.notes", ref: "n2", title: "Q3 plan" });
    const out = placeOpenNow([g("note", [twin, note])], items, "q3 plan");
    expect(out.flatMap((x) => x.items.map((i) => i.id))).toEqual(["open-now:hidden:b", "note:n2"]);
    expect(foundOf(out[0]?.items[0])?.id).toBe("note:n1");
    expect(foundOf(twin)).toBe(twin);
  });
  it("does not guess which of two things of one name a view shows", () => {
    const v = openNowItems([view("c", "Terminal", "server", 1)], "server");
    const hits = ["s1", "s2"].map((ref) => item(`session:${ref}`, "session", "server", { appId: "dev.terminal", ref, title: "server" }));
    expect(placeOpenNow([g("session", hits)], v, "server").flatMap((x) => x.items)).toHaveLength(3);
    expect(placeOpenNow([g("session", hits.slice(0, 1))], v, "server").flatMap((x) => x.items)).toHaveLength(1);
  });
  it("leads for go to and a name, and stands under a command that open begins", () => {
    const cmds = g("action", [item("action:o", "action", "Open terminal settings"), item("action:p", "action", "Open")]);
    const first = (typed: string) => placeOpenNow([cmds], openNowItems(VIEWS, typed), typed).map((x) => x.key ?? x.kind);
    expect(first("go to terminal")).toEqual([OPEN_NOW_GROUP_KEY, "action"]);
    expect(first("open terminal")).toEqual([OPEN_NOW_GROUP_KEY, "action"]);
    expect(first("open terminal settings")).toEqual(["action"]);
    expect(placeOpenNow([g("action", [item("action:f", "action", "Open server")])], openNowItems([view("c", "Terminal", "server 2", 1)], "open server"), "open server").map((x) => x.key ?? x.kind)).toEqual(["action", OPEN_NOW_GROUP_KEY]);
  });
  it("changes nothing with no rows", () => {
    const groups = [g("app", [app])];
    expect(placeOpenNow(groups, [], "x")).toEqual(groups);
  });
});
