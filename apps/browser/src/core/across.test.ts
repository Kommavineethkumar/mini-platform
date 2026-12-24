// Tabs going to another workspace (core/across.ts): what leaves, what arrives, what Undo takes back.
import { describe, expect, it } from "vitest";
import { ACROSS_MAX, readAcross, readReceipt, receiveTabs, stillGiven, tabsToGive, takeBack, type AcrossTab } from "./across";
import type { ProjectProfile } from "./identity";
import { tabsReducer } from "./tabs";
import type { Tab, TabsState } from "./types";

const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
const state = (tabs: Tab[], groups: TabsState["groups"] = [], activeId: string | null = null): TabsState => ({ tabs, groups, activeId, rev: 1 });
const acme: ProjectProfile = { key: "acme-1", projectId: "prj_acme", name: "Acme launch", createdAt: 1 };
const research = { id: "g1", name: "Research", color: "#178542", collapsed: false };
const env = () => { let n = 0; return { now: 500, id: (p: string) => `${p}_${++n}` }; };
const at = <T,>(list: readonly T[], i: number): T => { const v = list[i]; if (v === undefined) throw new Error(`nothing at ${i}`); return v; };

describe("what leaves", () => {
  it("gives each tab's address, title, own name, group and profile, in the list's order", () => {
    const s = state([tab("a", { name: "Plan", group: "g1" }), tab("b", { profile: "project-acme-1" }), tab("c")], [research]);
    expect(tabsToGive(s, ["b", "a"], [acme], true)).toEqual({
      tabs: [
        { id: "a", url: "https://a.example/", title: "A", name: "Plan", group: { name: "Research", color: "#178542" } },
        { id: "b", url: "https://b.example/", title: "B", profile: { key: "acme-1", projectId: "prj_acme" }, project: "Acme launch" },
      ],
      stays: [],
    });
  });
  it("never gives a private, agent, Peek or snoozed tab, or one that shows no web page, and says nothing of them but why", () => {
    const s = state([
      tab("p", { private: true, url: "https://secret.example/" }), tab("k", { peek: true }), tab("ag", { agent: true }), tab("z", { snoozedUntil: 9 }),
      tab("n", { url: "mini://newtab" }), tab("f", { url: "file:///etc/hosts" }),
    ]);
    const out = tabsToGive(s, ["p", "k", "ag", "z", "n", "f"], [], true);
    expect(out.tabs).toEqual([]);
    expect(out.stays.map((x) => x.why)).toEqual(["private", "private", "agent", "snoozed", "page", "page"]);
    expect(JSON.stringify(out)).not.toContain("secret.example");
  });
  it("takes sign-in parts out of an address", () => {
    const s = state([tab("a", { url: "https://me:pw@a.example/x?id=4&access_token=abc#id_token=1" })]);
    expect(at(tabsToGive(s, ["a"], [], true).tabs, 0).url).toBe("https://a.example/x?id=4");
  });
  it("keeps a tab whose project profile is gone, and every tab when the organisation lets nothing out", () => {
    const s = state([tab("a", { profile: "project-gone" }), tab("b")]);
    expect(tabsToGive(s, ["a", "b"], [acme], true).stays).toEqual([{ id: "a", why: "profile" }]);
    expect(tabsToGive(s, ["a", "b"], [acme], false)).toEqual({ tabs: [], stays: [{ id: "a", why: "policy" }, { id: "b", why: "policy" }] });
  });
  it("closes only a tab that still shows the page that went", () => {
    expect(stillGiven(tab("a"), "https://a.example/")).toBe(true);
    expect(stillGiven(tab("a", { url: "https://a.example/next" }), "https://a.example/")).toBe(false);
    expect(stillGiven(tab("a", { snoozedUntil: 5 }), "https://a.example/")).toBe(false);
  });
});

describe("what a request may say", () => {
  const ok: AcrossTab = { url: "https://a.example/", title: "A" };
  it("takes what tabsToGive gives, leaving out what is only for the words", () => {
    const s = state([tab("a", { name: "Plan", group: "g1", profile: "project-acme-1", url: "https://me:pw@a.example/?q=a+b&token=1" })], [research]);
    expect(readAcross(tabsToGive(s, ["a"], [acme], true).tabs)).toEqual([{ url: "https://a.example/?q=a+b", title: "A", name: "Plan", group: { name: "Research", color: "#178542" }, profile: { key: "acme-1", projectId: "prj_acme" } }]);
  });
  it("refuses anything else, whole", () => {
    const bad: unknown[] = [
      undefined, [], {}, [null], [{ ...ok, url: "javascript:alert(1)" }], [{ ...ok, url: "file:///etc/hosts" }], [{ ...ok, url: "mini://history" }], [{ ...ok, url: "https://me:pw@a.example/" }],
      [{ ...ok, url: "https://a.example/?token=1" }], [{ ...ok, url: "https://a.example/?access%5Ftoken=1" }], [{ ...ok, url: "https://a.example/#access_token=1" }], [{ ...ok, url: `https://a.example/${"x".repeat(2100)}` }],
      [{ url: "https://a.example/" }], [{ ...ok, name: "" }], [{ ...ok, name: "x".repeat(61) }], [{ ...ok, name: 4 }], [{ ...ok, group: "Research" }], [{ ...ok, group: { name: " ", color: "#fff" } }],
      [{ ...ok, profile: "project-acme-1" }], [{ ...ok, profile: { key: "../x", projectId: "p" } }], [{ ...ok, profile: { key: "acme-1", projectId: "" } }],
      Array.from({ length: ACROSS_MAX + 1 }, () => ok), [ok, { ...ok, url: 5 }],
    ];
    for (const b of bad) expect(typeof readAcross(b), JSON.stringify(b)?.slice(0, 80)).toBe("string");
  });
});

describe("what arrives", () => {
  it("adds them asleep, in the background, after what is there, and leaves the tab in front alone", () => {
    const s = state([tab("mine", { lastActive: 9 })], [], "mine");
    const { state: next, receipt } = receiveTabs(s, [{ url: "https://a.example/", title: "A", name: "Plan" }, { url: "https://b.example/", title: "" }], [], env());
    expect(next.activeId).toBe("mine");
    expect(next.tabs.map((t) => t.url)).toEqual(["https://mine.example/", "https://a.example/", "https://b.example/"]);
    expect(at(next.tabs, 1)).toMatchObject({ title: "A", name: "Plan", sleeping: true, pinned: false, private: false, agent: false, group: null, lastActive: 500, openedAt: 500 });
    expect(at(next.tabs, 0)).toBe(at(s.tabs, 0));
    expect(receipt).toEqual({ added: [{ index: 0, id: "t_1", url: "https://a.example/", name: "Plan", group: null }, { index: 1, id: "t_2", url: "https://b.example/", group: null }], stays: [], groups: [] });
  });
  it("joins the group of the same name, in its place, and makes the others with their colour", () => {
    const s = state([tab("x", { group: "g1" }), tab("y")], [research]);
    const group = (name: string, color = "#c2477d") => ({ name, color });
    const { state: next, receipt } = receiveTabs(s, [
      { url: "https://a.example/", title: "A", group: group(" research ") }, { url: "https://b.example/", title: "B", group: group("Trip") }, { url: "https://c.example/", title: "C", group: group("Trip", "red") },
    ], [], env());
    expect(next.tabs.map((t) => t.title)).toEqual(["X", "A", "Y", "B", "C"]);
    expect(next.groups.map((g) => [g.name, g.color])).toEqual([["Research", "#178542"], ["Trip", "#c2477d"]]);
    expect(receipt.groups).toHaveLength(1);
    expect(at(next.tabs, 1).group).toBe("g1");
    expect(at(next.tabs, 3).group).toBe(at(next.tabs, 4).group);
  });
  it("adds a tab of a project profile only where the very same profile is, and never in Personal", () => {
    const t: AcrossTab = { url: "https://a.example/", title: "A", profile: { key: "acme-1", projectId: "prj_acme" } };
    expect(at(receiveTabs(state([]), [t], [acme], env()).state.tabs, 0).profile).toBe("project-acme-1");
    for (const profiles of [[], [{ ...acme, projectId: "prj_other" }], [{ ...acme, key: "other-1" }]]) {
      const { state: next, receipt } = receiveTabs(state([]), [t], profiles, env());
      expect(next.tabs).toEqual([]);
      expect(receipt).toEqual({ added: [], stays: [{ index: 0, why: "profile" }], groups: [] });
    }
  });
});

describe("Undo", () => {
  const start = state([tab("x", { group: "g1" })], [research], "x");
  const made = () => receiveTabs(start, [{ url: "https://a.example/", title: "A", group: { name: "Trip", color: "#c2477d" } }, { url: "https://b.example/", title: "B", group: { name: "Research", color: "#fff" } }], [], env());
  it("takes exactly those out again, with the group made for them, and leaves the group that was there", () => {
    const { state: s, receipt } = made();
    const back = takeBack(s, receipt);
    expect(back).toMatchObject({ removed: [0, 1], kept: [], gone: [] });
    expect(back.state.tabs).toEqual(start.tabs);
    expect(back.state.groups).toEqual(start.groups);
    expect(back.state.activeId).toBe("x");
  });
  it("leaves any that was used since: opened, gone elsewhere, named, pinned, moved or snoozed", () => {
    const { state: s, receipt } = made(), id = at(receipt.added, 0).id;
    const used: TabsState[] = [
      tabsReducer(s, { type: "activate", id, now: 900 }),
      tabsReducer(tabsReducer(s, { type: "activate", id, now: 500 }), { type: "activate", id: "x", now: 901 }),
      tabsReducer(s, { type: "update", id, patch: { url: "https://a.example/next" } }),
      tabsReducer(s, { type: "rename", id, name: "Mine now" }),
      tabsReducer(s, { type: "pin", id, pinned: true }),
      tabsReducer(s, { type: "setGroup", id, group: null }),
      tabsReducer(s, { type: "snooze", id, until: 9000, now: 900 }),
    ];
    for (const [i, u] of used.entries()) {
      const back = takeBack(u, receipt);
      expect(back.kept, `case ${i}`).toEqual([0]);
      expect(back.removed, `case ${i}`).toEqual([1]);
      expect(back.state.tabs.some((t) => t.id === id), `case ${i}`).toBe(true);
    }
  });
  it("says which are not there any more, and never touches another tab, whatever the receipt names", () => {
    const { state: s, receipt } = made();
    const closed = tabsReducer(s, { type: "close", id: at(receipt.added, 0).id });
    expect(takeBack(closed, receipt)).toMatchObject({ removed: [1], gone: [0] });
    const forged = takeBack(start, { added: [{ index: 0, id: "x", url: "https://x.example/", group: "g1" }], groups: ["g1"] });
    expect(forged).toMatchObject({ removed: [], kept: [0] });
    expect(forged.state).toBe(start);
  });
  it("reads a receipt back, and refuses what is not one", () => {
    const { receipt } = made();
    expect(readReceipt(JSON.parse(JSON.stringify(receipt)))).toEqual({ added: receipt.added, groups: receipt.groups });
    for (const bad of [undefined, {}, { added: [], groups: "g" }, { added: [{ id: 4 }], groups: [] }, { added: [{ index: 0, id: "a b", url: "", group: null }], groups: [] }]) expect(typeof readReceipt(bad)).toBe("string");
  });
});
