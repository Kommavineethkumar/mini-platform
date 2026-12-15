// Rename a tab: the person's own name for a tab is kept on it (Tab.name), shown wherever the tab is listed instead of the page
// title, kept across navigation and restart, and cleared by an empty name (Reset name). Private and agent tabs are never named.
import { describe, expect, it } from "vitest";
import { MAX_ACTIONS, RENAME_ACTION, RENAME_GROUP_ACTION, RENAME_RESET_ACTION, buildEntries, planAction, planCommand, tabActions } from "./sidebar";
import { MAX_GROUP_NAME } from "./groupName";
import { MAX_TAB_NAME, emptyTabs, restoreTabs, tabName, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import { closedEntry } from "./closed";
import type { Spot } from "./place";
import type { EngineMenuCtx } from "../engines/model";
import type { Tab, TabsState } from "./types";
import { pageTitle } from "./url";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now: 1000, activate: false, ...extra } as TabAction);
const env = { now: 5000, uid: (p: string) => `${p}_made` };
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);
const tab = (s: TabsState, id = "a"): Tab => { const t = s.tabs.find((x) => x.id === id); if (!t) throw new Error(`no tab ${id}`); return t; };
const rename = (s: TabsState, name: string, id = "a") => r(s, { type: "rename", id, name });
const plan = (s: TabsState, id: string, name: unknown) => planCommand(s, "sidebar.action", { id, action: RENAME_ACTION, name }, env);
const ids = (t: Tab, s: TabsState, withRename = false) => tabActions(t, s, undefined, false, undefined, 0, undefined, false, withRename).map((a) => a.id);

function base() {
  let s = open(emptyTabs(), "a");
  s = open(s, "b");
  s = open(s, "p", { private: true });
  return open(s, "ag", { agent: true });
}

describe("the rename action", () => {
  it("stores the name on that tab only, bumps rev, and leaves title, url and order alone", () => {
    const s0 = base();
    const s1 = rename(s0, "Docs");
    expect(tab(s1).name).toBe("Docs");
    expect(tab(s1).title).toBe("Title a");
    expect(tab(s1).url).toBe("https://a.example/page");
    expect(s1.rev).toBe(s0.rev + 1);
    expect(s1.tabs.map((t) => t.id)).toEqual(s0.tabs.map((t) => t.id));
    expect(tab(s1, "b")).toBe(tab(s0, "b"));
    expect("name" in tab(s1, "b")).toBe(false);
  });

  it("is kept when the page navigates or changes its title", () => {
    const s = apply(base(), { type: "rename", id: "a", name: "Docs" }, { type: "update", id: "a", patch: { url: "https://other.example/x", title: "Other page" } });
    expect(tab(s).url).toBe("https://other.example/x");
    expect(tab(s).title).toBe("Other page");
    expect(tab(s).name).toBe("Docs");
  });

  it("trims the name, folds spaces, tabs and line breaks into one space, and replaces control characters", () => {
    expect(tab(rename(base(), "  Trip \t planning\n\n notes  ")).name).toBe("Trip planning notes");
    expect(tab(rename(base(), "Docs\u0007 notes")).name).toBe("Docs notes");
    expect(tab(rename(base(), "A\u0000B")).name).toBe("A B");
    expect(tabName(12)).toBe("");
    expect(tabName(undefined)).toBe("");
  });

  it("takes out invisible characters, and a name with nothing visible in it is no name", () => {
    for (const blank of ["\u200b", "\u3164", "\u2800", "\u115f\u1160", "\uffa0", "\u202e", "\u2060\ufeff", "\u200d", "\u200b \u3164 \u2800"]) {
      expect(tabName(blank)).toBe("");
      const s = rename(rename(base(), "Docs"), blank);
      expect("name" in tab(s)).toBe(false);
      expect(pageTitle(tab(s))).toBe("Title a");
      expect("name" in tab(rename(base(), blank))).toBe(false);
    }
    expect(tab(rename(base(), "\u202eDocs")).name).toBe("Docs");
    expect(tab(rename(base(), "Do\u200bcs\u00ad")).name).toBe("Docs");
    expect(tab(rename(base(), "Trip\u3164\u2800notes")).name).toBe("Trip notes");
  });

  it("keeps the joiners and tags that emoji need", () => {
    const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}";
    expect(tab(rename(base(), family)).name).toBe(family);
    const england = "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}";
    expect(tab(rename(base(), england)).name).toBe(england);
    expect(tabName(tabName(`  ${family} \u202e x `))).toBe(tabName(`  ${family} \u202e x `));
  });

  it("cuts a long name to 60 characters without splitting an emoji pair", () => {
    expect(tab(rename(base(), "x".repeat(90))).name).toBe("x".repeat(MAX_TAB_NAME));
    const kept = tab(rename(base(), `${"x".repeat(59)}😀tail`)).name ?? "";
    expect(kept).toBe(`${"x".repeat(59)}😀`);
    expect(Array.from(kept)).toHaveLength(MAX_TAB_NAME);
    expect(tab(rename(base(), `${"x".repeat(60)}😀`)).name).toBe("x".repeat(60));
    expect(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(kept)).toBe(false);
  });

  it("removes the name when it is empty or blank (Reset name), so the page title shows again", () => {
    for (const blank of ["", "   ", "\n\t "]) {
      const s = rename(rename(base(), "Docs"), blank);
      expect("name" in tab(s)).toBe(false);
      expect(pageTitle(tab(s))).toBe("Title a");
    }
  });

  it("answers the very same state when nothing changes", () => {
    const named = rename(base(), "Docs");
    expect(rename(named, "Docs")).toBe(named);
    expect(rename(named, "  Docs ")).toBe(named);
    const s = base();
    expect(rename(s, "")).toBe(s);
    expect(rename(s, "   ")).toBe(s);
  });

  it("leaves an unknown tab, a private tab and an agent tab as they are", () => {
    const s = base();
    expect(rename(s, "Docs", "nope")).toBe(s);
    expect(rename(s, "Docs", "p")).toBe(s);
    expect(rename(s, "Docs", "ag")).toBe(s);
  });

  it("does not change the real page title that history, bookmarks, links and the Agent read", () => {
    const s = rename(base(), "Docs");
    expect(tab(s).title).toBe("Title a");
  });
});

describe("a saved name", () => {
  const raw = (extra: Record<string, unknown>) => ({
    tabs: [{ id: "n", url: "https://n.example/", title: "Page", pinned: false, private: false, agent: false, lastActive: 0, ...extra }],
    groups: [], activeId: null, rev: 1,
  });

  it("survives JSON.stringify then restoreTabs, with the same name and title", () => {
    const s = restoreTabs(JSON.parse(JSON.stringify(rename(base(), "Docs"))), "shared");
    expect(tab(s).name).toBe("Docs");
    expect(tab(s).title).toBe("Title a");
  });

  it("is dropped when it is a number, blank, too long or has control characters, and the tab still restores", () => {
    for (const bad of [7, "", "   ", "x".repeat(MAX_TAB_NAME + 1), "a\u0000b", " Docs ", "\u200b", "\u3164", "\u2800", "\u202eDocs", "Do\u200bcs", null, { name: "x" }]) {
      const s = restoreTabs(raw({ name: bad }), "shared");
      expect(s.tabs).toHaveLength(1);
      expect("name" in tab(s, "n")).toBe(false);
    }
    expect(tab(restoreTabs(raw({ name: "Fine" }), "shared"), "n").name).toBe("Fine");
  });

  it("is dropped on a private tab and on an agent tab", () => {
    const priv = restoreTabs(raw({ private: true, name: "Secret" }), "private");
    expect(priv.tabs).toHaveLength(1);
    expect("name" in tab(priv, "n")).toBe(false);
    const agent = restoreTabs(raw({ agent: true, name: "Bot" }), "shared");
    expect(agent.tabs).toHaveLength(1);
    expect("name" in tab(agent, "n")).toBe(false);
  });
});

describe("what a tab is called", () => {
  it("is its name first, then its title, then its host, then its address", () => {
    const url = "https://docs.example/a";
    expect(pageTitle({ title: "Page", url, name: "Mine" })).toBe("Mine");
    expect(pageTitle({ title: "Page", url })).toBe("Page");
    expect(pageTitle({ title: "", url })).toBe("docs.example");
    expect(pageTitle({ title: "", url: "nothing" })).toBe("nothing");
    expect(pageTitle({ title: "", url: "mini://history", name: "Old stuff" })).toBe("Old stuff");
    expect(pageTitle({ title: "", url: "mini://history" })).toBe("History");
  });

  it("is the name in the sidebar entry, current after every rename and reset, and still Private tab for a private tab", () => {
    const title = (s: TabsState, id = "a") => buildEntries(s, { now: 9000 }).find((e) => e.id === id)?.title;
    const s1 = rename(base(), "One");
    expect(title(s1)).toBe("One");
    const s2 = rename(s1, "Two");
    expect(title(s2)).toBe("Two");
    expect(title(rename(s2, ""))).toBe("Title a");
    const p = base();
    const sneaky: TabsState = { ...p, tabs: p.tabs.map((t) => (t.id === "p" ? { ...t, name: "Secret" } : t)) };
    expect(title(sneaky, "p")).toBe("Private tab");
  });
});

describe("the Rename tab… menu row", () => {
  it("is not in the Browser's own menu by default, and is in the sidebar's for a web tab", () => {
    const s = base();
    expect(ids(tab(s), s)).not.toContain(RENAME_ACTION);
    expect(tabActions(tab(s), s, undefined, false, undefined, 0, undefined, false, true)).toContainEqual({ id: "rename", label: "Rename tab…" });
  });

  it("is never offered for a private tab or an agent tab", () => {
    const s = base();
    expect(ids(tab(s, "p"), s, true)).not.toContain(RENAME_ACTION);
    expect(ids(tab(s, "ag"), s, true)).not.toContain(RENAME_ACTION);
  });

  it("is in the sidebar entry of a normal tab, and the entry stays within the host's limit", () => {
    const e = buildEntries(base(), { now: 9000 }).find((x) => x.id === "a");
    expect(e?.actions?.map((a) => a.id)).toContain(RENAME_ACTION);
    expect(e?.actions?.length).toBeLessThanOrEqual(MAX_ACTIONS);
    const priv = buildEntries(base(), { now: 9000 }).find((x) => x.id === "p");
    expect(priv?.actions?.map((a) => a.id)).not.toContain(RENAME_ACTION);
  });

  it("offers Reset name beside it only once the tab has a name of its own, which is how the shell's dialog knows", () => {
    const s = base();
    expect(ids(tab(s), s, true)).not.toContain(RENAME_RESET_ACTION);
    const named = rename(s, "Docs");
    expect(tabActions(tab(named), named, undefined, false, undefined, 0, undefined, false, true)).toContainEqual({ id: "renameReset", label: "Reset name" });
    expect(ids(tab(named), named)).not.toContain(RENAME_RESET_ACTION);
    expect(ids(tab(rename(named, "")), rename(named, ""), true)).not.toContain(RENAME_RESET_ACTION);
    const entry = buildEntries(named, { now: 9000 }).find((x) => x.id === "a");
    expect(entry?.actions?.map((a) => a.id)).toEqual(expect.arrayContaining([RENAME_ACTION, RENAME_RESET_ACTION]));
  });

  it("stays in the fullest menu, which is still within the limit and still ends with Close tab", () => {
    const spot = (y: number): Spot => ({ x: 0, y, sel: `Passage ${y}`, h: 4000, at: 4000 });
    let s = open(emptyTabs(), "a");
    s = apply(s, { type: "pin", id: "a", pinned: true }, { type: "placeSpot", id: "a", spot: spot(100) });
    s = apply(s, { type: "placeAdd", id: "a", placeId: "p1", spot: spot(900) }, { type: "placeAdd", id: "a", placeId: "p2", spot: spot(1800) }, { type: "placeAdd", id: "a", placeId: "p3", spot: spot(2700) });
    s = r(s, { type: "update", id: "a", patch: { url: "https://elsewhere.example/" } });
    for (let i = 0; i < 6; i++) s = r(s, { type: "createGroup", id: `g${i}`, name: `Group ${i}` });
    const engine = (id: string) => ({ id, family: "chromium" as const, label: id, builtIn: false, installed: true, downloaded: true, available: true });
    const eng: EngineMenuCtx = { engines: [engine("c1"), engine("c2"), engine("c3")], current: "system", rules: {}, effective: () => "system" };
    const all = tabActions(tab(s), s, eng, true, { muted: true, state: "failed" }, 5, false, true, true);
    const got = all.map((a) => a.id);
    expect(got).toContain("home");
    expect(got.some((id) => id.startsWith("place:") || id.startsWith("movedPlace:"))).toBe(true);
    expect(got).toContain(RENAME_ACTION);
    expect(all.length).toBeLessThanOrEqual(MAX_ACTIONS);
    expect(got.at(-1)).toBe("close");
  });
});

describe("sidebar.action rename", () => {
  it("renames the tab: one rename action, no effects, and the shown title is the name", () => {
    const p = plan(base(), "a", "Docs");
    expect(p.actions).toEqual([{ type: "rename", id: "a", name: "Docs" }]);
    expect(p.effects).toEqual([]);
    expect(pageTitle(tab(apply(base(), ...p.actions)))).toBe("Docs");
  });

  it("treats a name with nothing visible in it as empty: it resets a named tab and changes nothing on an unnamed one", () => {
    const named = rename(base(), "Docs");
    for (const blank of ["\u200b", "\u3164", "\u2800", "\u202e"]) {
      expect(plan(named, "a", blank).actions).toEqual([{ type: "rename", id: "a", name: "" }]);
      expect(plan(base(), "a", blank).actions).toEqual([]);
    }
  });

  it("resets the name when it is empty", () => {
    const named = rename(base(), "Docs");
    const p = plan(named, "a", "");
    expect(p.actions).toEqual([{ type: "rename", id: "a", name: "" }]);
    expect("name" in tab(apply(named, ...p.actions))).toBe(false);
  });

  it("resets the name through the renameReset action the shell's dialog sends, and refuses it where rename is refused", () => {
    const reset = (s: TabsState, id: string) => planCommand(s, "sidebar.action", { id, action: RENAME_RESET_ACTION }, env);
    const named = rename(base(), "Docs");
    const p = reset(named, "a");
    expect(p.actions).toEqual([{ type: "rename", id: "a", name: "" }]);
    expect(p.effects).toEqual([]);
    expect(pageTitle(tab(apply(named, ...p.actions)))).toBe("Title a");
    expect(reset(base(), "a").actions).toEqual([]);
    expect(() => reset(base(), "p")).toThrow("Private tabs can't be renamed.");
    expect(() => reset(base(), "ag")).toThrow("Agent tabs can't be renamed.");
  });

  it("does nothing when an unchanged dialog hands back the page title of an unnamed tab", () => {
    expect(plan(base(), "a", "Title a").actions).toEqual([]);
    expect(plan(base(), "a", "  Title   a ").actions).toEqual([]);
    const long = open(emptyTabs(), "a", { title: "y".repeat(100) });
    expect(plan(long, "a", "y".repeat(100)).actions).toEqual([]);
    expect(plan(long, "a", "y".repeat(MAX_TAB_NAME)).actions).toEqual([]);
    const named = rename(base(), "Docs");
    expect(plan(named, "a", "Title a").actions).toEqual([{ type: "rename", id: "a", name: "Title a" }]);
  });

  it("refuses a private tab and an agent tab in plain words", () => {
    expect(() => plan(base(), "p", "Docs")).toThrowError(expect.objectContaining({ code: "conflict", message: "Private tabs can't be renamed." }));
    expect(() => plan(base(), "ag", "Docs")).toThrowError(expect.objectContaining({ code: "conflict", message: "Agent tabs can't be renamed." }));
  });

  it("refuses a missing or non-text name, a name over 200 characters, and an unknown tab", () => {
    for (const bad of [undefined, null, 4, ["x"]]) {
      expect(() => plan(base(), "a", bad)).toThrowError(expect.objectContaining({ code: "invalid_input", message: "Give the tab a name, or leave it empty to use the page title again." }));
    }
    expect(() => plan(base(), "a", "x".repeat(201))).toThrowError(expect.objectContaining({ code: "invalid_input", message: `That name is too long. Use up to ${MAX_TAB_NAME} characters.` }));
    expect(plan(base(), "a", "x".repeat(200)).actions).toHaveLength(1);
    expect(() => plan(base(), "nope", "Docs")).toThrowError(expect.objectContaining({ code: "not_found" }));
    const s = base();
    expect(() => planAction(s, tab(s, "a"), RENAME_ACTION, env, {})).toThrowError(expect.objectContaining({ code: "invalid_input" }));
  });
});

describe("Undo close and Reopen recently closed", () => {
  it("remembers the custom name of a renamed tab without replacing its page title", () => {
    const named = tab(rename(base(), "Docs"));
    const entry = closedEntry(named, [], undefined, 9000);
    expect(entry).toMatchObject({ title: "Title a", name: "Docs" });
  });
});

describe("Rename group…", () => {
  const grouped = () => apply(base(), { type: "createGroup", id: "g1", name: "Trip", tabId: "a" });
  const planGroup = (s: TabsState, id: string, name: unknown) =>
    planCommand(s, "sidebar.action", { id, action: RENAME_GROUP_ACTION, name }, env);
  const groupName = (s: TabsState) => s.groups.find((g) => g.id === "g1")?.name;

  it("is offered on a grouped tab, and not on an ungrouped one or without the rename rows", () => {
    const s = grouped();
    expect(tabActions(tab(s), s, undefined, false, undefined, 0, undefined, false, true)).toContainEqual({ id: "renameGroup", label: "Rename group…" });
    expect(ids(tab(s, "b"), s, true)).not.toContain("renameGroup");
    expect(ids(tab(s), s, false)).not.toContain("renameGroup");
  });

  it("renames the tab's group in one action and leaves the tab's own name alone", () => {
    const s = grouped();
    const p = planGroup(s, "a", "  Summer\n trip ");
    expect(p).toEqual({ actions: [{ type: "renameGroup", id: "g1", name: "Summer trip" }], effects: [] });
    const after = apply(s, ...p.actions);
    expect(groupName(after)).toBe("Summer trip");
    expect(tab(after).name).toBeUndefined();
  });

  it("refuses the reviewed group's rename if the refreshed tab moved to another group with the same name", () => {
    const s = apply(grouped(), { type: "setGroup", id: "b", group: "g1" }, { type: "createGroup", id: "g2", name: "Trip", tabId: "a" });
    expect(tab(s).group).toBe("g2");
    expect(tab(s, "b").group).toBe("g1");
    expect(s.groups.map(g => g.name)).toEqual(["Trip", "Trip"]);
    const args = { id: "a", action: RENAME_GROUP_ACTION, name: "New" };
    expect(() => planCommand(s, "sidebar.action", { ...args, expectedGroupId: "g1" }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
    const fresh = planCommand(s, "sidebar.action", { ...args, expectedGroupId: "g2" }, env);
    expect(fresh).toEqual({ actions: [{ type: "renameGroup", id: "g2", name: "New" }], effects: [] });
    expect(groupName(apply(s, ...fresh.actions))).toBe("Trip");
  });

  it("refuses when the tab is ungrouped after the group was reviewed", () => {
    const s = apply(grouped(), { type: "setGroup", id: "a", group: null });
    expect(() => planCommand(s, "sidebar.action", {
      id: "a", action: RENAME_GROUP_ACTION, name: "New", expectedGroupId: "g1",
    }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
  });

  it("cuts a long name at the group limit by whole characters", () => {
    const p = planGroup(grouped(), "a", "\u{1F600}".repeat(MAX_GROUP_NAME + 5));
    expect(p.actions).toEqual([{ type: "renameGroup", id: "g1", name: "\u{1F600}".repeat(MAX_GROUP_NAME) }]);
  });

  it("plans nothing for the same name", () => {
    expect(planGroup(grouped(), "a", " Trip ")).toEqual({ actions: [], effects: [] });
  });

  it("refuses an empty, invisible, missing or oversized name in plain words, and keeps the group's name", () => {
    for (const bad of ["", "   ", "\u200b", undefined, 7, "x".repeat(201)]) {
      expect(() => planGroup(grouped(), "a", bad)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    }
  });

  it("refuses a tab that is not in a group", () => {
    expect(() => planGroup(grouped(), "b", "New")).toThrowError(expect.objectContaining({ code: "not_found" }));
  });
});

