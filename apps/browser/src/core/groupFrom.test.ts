import { describe, expect, it } from "vitest";
import { closedEntry, readClosed } from "./closed";
import { planGroupEdits } from "./groupEdit";
import { backWords, pageHash, readGroupFrom, sameGroupFrom, withPages, type GroupFrom } from "./groupFrom";
import { GROUP_BACK_ACTION, buildEntries, tabActions } from "./sidebar";
import { restoreTabs, tabsReducer } from "./tabs";
import { toolbarMenu, type ToolbarInput } from "./toolbar";
import type { Tab, TabsState } from "./types";

const from: GroupFrom = { appId: "dev.mini.notes", view: "main", params: { noteId: "n_1" }, title: "Trip plan" };
const tab = (id: string, x: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 1, group: "g1", ...x });
const state = (x: Partial<TabsState> = {}): TabsState => ({ tabs: [tab("a"), tab("b")], groups: [{ id: "g1", name: "Trip plan", color: "#2f6fe4", collapsed: false, from }], activeId: "a", rev: 1, ...x });

describe("where a group's links came from", () => {
  it("is kept only when it reads, as a plain copy of what it knows", () => {
    expect(readGroupFrom({ ...from, extra: 1, pages: { ab1: "t_1", "BAD KEY": "t_2", cd: 7, ef: "../x" } })).toEqual({ ...from, pages: { ab1: "t_1" } });
    for (const bad of [null, 1, "x", [], {}, { ...from, appId: "a b" }, { ...from, appId: undefined }, { ...from, view: " " }, { ...from, view: "x".repeat(65) }, { ...from, params: [] }, { ...from, params: { t: "é".repeat(2100) } }]) expect(readGroupFrom(bad)).toBeUndefined();
    const loop: Record<string, unknown> = {}; loop.me = loop;
    expect(readGroupFrom({ ...from, params: loop })).toBeUndefined();
  });
  it("is one place whatever the order of its params, its title or its tabs", () => {
    expect(sameGroupFrom({ ...from, params: { a: 1, b: [{ c: 1, d: 2 }] } }, { ...from, title: "Else", pages: { a: "t" }, params: { b: [{ d: 2, c: 1 }], a: 1 } })).toBe(true);
    expect(sameGroupFrom(from, { ...from, view: "about" })).toBe(false);
    expect(sameGroupFrom(from, { ...from, appId: "dev.mini.schedule" })).toBe(false);
    expect(sameGroupFrom(undefined, undefined)).toBe(false);
  });
  it("remembers which tab is for which link, at most 60", () => {
    const more = withPages(from, Array.from({ length: 70 }, (_, i) => ({ url: `https://p${i}.example/`, id: `t_${i}` })));
    expect(Object.keys(more.pages ?? {})).toHaveLength(60);
    expect(more.pages?.[pageHash("http://www.p69.example")]).toBe("t_69");
  });
  it("says the way back in a line that fits", () => {
    expect(backWords(from)).toBe("Back to Trip plan");
    expect(backWords({ title: "" })).toBe("Back to where it came from");
    expect([...backWords({ title: "🌊".repeat(90) })].length).toBeLessThanOrEqual(48);
  });
});

describe("on the group", () => {
  it("survives being saved, renamed and recoloured, and goes with the group", () => {
    const back = restoreTabs(JSON.parse(JSON.stringify(state())), "shared");
    expect(back.groups[0]?.from).toEqual(from);
    const s = tabsReducer(tabsReducer(back, { type: "renameGroup", id: "g1", name: "Lake" }), { type: "setGroupColor", id: "g1", color: "#111111" });
    expect(s.groups[0]).toMatchObject({ name: "Lake", from });
    expect(tabsReducer(s, { type: "removeGroup", id: "g1" }).groups).toEqual([]);
    expect(restoreTabs({ ...state(), groups: [{ ...state().groups[0], from: { appId: 1 } }] }, "shared").groups[0]).not.toHaveProperty("from");
  });
  it("changes only through its own action, and only to one that reads", () => {
    const s = state();
    expect(tabsReducer(s, { type: "setGroupFrom", id: "g1", from: { ...from, title: "Later" } }).groups[0]?.from?.title).toBe("Later");
    expect(tabsReducer(s, { type: "setGroupFrom", id: "nope", from })).toBe(s);
    expect(tabsReducer(s, { type: "setGroupFrom", id: "g1", from: { appId: "" } as never })).toBe(s);
  });
  it("cannot be given by the edits an agent may make to groups", () => {
    const plain = state({ groups: [{ id: "g1", name: "Trip", color: "#2f6fe4", collapsed: false }] });
    const edited = planGroupEdits(plain, { edit: [{ group: "Trip", name: "Lake", from } as never] });
    expect(edited.state.groups[0]?.name).toBe("Lake");
    expect(edited.state.groups[0]).not.toHaveProperty("from");
  });
  it("is in the record of a closed tab, and read back checked", () => {
    const entry = closedEntry(tab("a"), state().groups, undefined, 5);
    expect(readClosed(JSON.parse(JSON.stringify([entry])))[0]?.group?.from).toEqual(from);
    expect(readClosed([{ ...entry, group: { ...entry?.group, from: { appId: 3 } } }])[0]?.group).not.toHaveProperty("from");
  });
});

describe("pages that join a group", () => {
  it("go right behind the tab named, and to the end without one", () => {
    const s = state({ tabs: [tab("a"), tab("b"), tab("z", { group: null })] }), items = [{ id: "c", url: "https://c.example/", group: "g1", now: 2 }];
    expect(tabsReducer(s, { type: "openMany", items, after: "b" }).tabs.map((t) => t.id)).toEqual(["a", "b", "c", "z"]);
    expect(tabsReducer(s, { type: "openMany", items, after: "gone" }).tabs.map((t) => t.id)).toEqual(["a", "b", "z", "c"]);
    expect(tabsReducer(s, { type: "openMany", items }).tabs.map((t) => t.id)).toEqual(["a", "b", "z", "c"]);
  });
});

describe("the menus", () => {
  const offered = (s: TabsState, openLinks: boolean) => buildEntries(s, { now: 2, openLinks }).map((e) => [e.id, e.actions?.find((a) => a.id === GROUP_BACK_ACTION)?.label]);
  it("offer the way back on the group's ordinary tabs, only while the lab is on", () => {
    const s = state({ tabs: [tab("a"), tab("bot", { agent: true }), tab("hush", { private: true }), tab("out", { group: null })] });
    expect(offered(s, false).every(([, l]) => l === undefined)).toBe(true);
    expect(offered(s, true)).toEqual([["a", "Back to Trip plan"], ["bot", undefined], ["hush", undefined], ["out", undefined]]);
    expect(offered(s, false).every(([, l]) => l === undefined)).toBe(true); // the kept entry follows the switch
    const one = s.tabs[0];
    if (one) expect(tabActions(one, s).some((a) => a.id === GROUP_BACK_ACTION)).toBe(false);
  });
  it("add one row to the page menu, only with words for it", () => {
    const menu = (groupBack?: string) => toolbarMenu({ url: "https://a.example/", web: true, zoom: 1, snoozed: [], closedCount: 0, groupBack } as unknown as ToolbarInput).filter((m, at) => m.id === "menu:groupBack" && at === 0); // first, so it is in sight before "More…"
    expect(menu()).toEqual([]);
    expect(menu("Back to Trip plan")).toEqual([{ id: "menu:groupBack", label: "Back to Trip plan", icon: "left" }]);
  });
});
