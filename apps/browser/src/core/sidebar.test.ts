import { describe, expect, it } from "vitest";
import { checkEntryKin } from "@mini/types";
import { buildEntries, CommandError, diffEntries, fitActions, planAction, planCommand, tabActions, tabToEntry, wakeEntries, BOOKMARK_TABS_GROUP, BOOKMARK_TABS_WINDOW, CLOSE_GROUP_ACTION, MAX_ACTIONS, MAX_ENTRIES, TIDY_ACTION, SHARE_GROUP_ACTION, UNGROUP_ACTION } from "./sidebar";
import { MAX_GROUP_NAME } from "./groupName";
import { markdownLink } from "./tabsMarkdown";
import { COPY_LINKS_GROUP, COPY_LINKS_WINDOW } from "./tabLinks";
import { emptyTabs, restoreTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { TabsState } from "./types";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}, now = 1000) =>
  r(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now, ...extra } as TabAction);
const uid = (p: string) => `${p}_new`;
const env = { now: 5000, uid };
const apply = (s: TabsState, ...a: TabAction[]) => a.reduce(r, s);

describe("entries", () => {
  it("publishes a tab with every field the sidebar uses", () => {
    let s = open(emptyTabs(), "a", {}, 1000);
    s = r(s, { type: "createGroup", id: "g1", name: "Research", tabId: "a", color: "#2f6fe4" });
    s = open(s, "b", { parentId: "a", agent: true, activate: false }, 2000);
    const entries = buildEntries(s, { now: 9000, activeId: "a", loading: new Set(["a"]), audible: new Set(["a"]), icons: { "a.example": "data:image/png;base64,AAAA" }, thumbs: { b: "data:image/jpeg;base64,/9j/xx" } });
    const a = entries.find((e) => e.id === "a")!;
    expect(a).toMatchObject({
      kind: "tab", title: "Title a", url: "https://a.example/page", icon: "data:image/png;base64,AAAA", openedAt: 1000, lastActiveAt: 1000, order: 0,
      group: { id: "g1", title: "Research", color: "#2f6fe4" }, state: { active: true, loading: true, audible: true },
    });
    expect(a.thumbnail).toBeUndefined(); // the tab on screen needs none
    const b = entries.find((e) => e.id === "b")!;
    expect(b).toMatchObject({ parentId: "a", subtitle: "Agent", state: { agent: true }, thumbnail: "data:image/jpeg;base64,/9j/xx" });
    expect(b.icon).toMatch(/^data:image\/svg\+xml,/); // letter tile until the page gives a real icon
  });

  it("pinned and snoozed tabs say so; a snoozed tab is never active", () => {
    let s = open(open(emptyTabs(), "a"), "b");
    s = apply(s, { type: "pin", id: "a", pinned: true }, { type: "snooze", id: "b", until: 99_000, now: 2000 });
    const e = Object.fromEntries(buildEntries(s, { now: 3000, activeId: "b" }).map((x) => [x.id, x]));
    expect(e.a.pinned).toBe(true);
    expect(e.b.snoozedUntil).toBe(99_000);
    expect(e.b.state?.active).toBeUndefined();
  });

  it("private tabs publish no address, title, icon or thumbnail", () => {
    const s = open(emptyTabs(), "p", { private: true, title: "Secret plans" });
    const e = buildEntries(s, { now: 1, thumbs: { p: "data:image/jpeg;base64,xx" }, icons: { "p.example": "data:image/png;base64,AA" } })[0];
    expect(JSON.stringify(e)).not.toMatch(/p\.example|Secret/);
    expect(e).toMatchObject({ title: "Private tab", subtitle: "Private" });
    expect(e.url).toBeUndefined(); expect(e.thumbnail).toBeUndefined();
  });

  it("only the tab in front carries its site's moving icon, and a sleeping or private one never", () => {
    const icon = "data:image/png;base64,AAAA", iconMotion = "data:image/gif;base64,BBBB", site = { "a.example": icon, "b.example": icon, "p.example": icon };
    const moving = { "a.example": iconMotion, "b.example": iconMotion, "p.example": iconMotion };
    let s = open(open(open(emptyTabs(), "a"), "b"), "p", { private: true });
    const built = (activeId: string) => buildEntries(s, { now: 1, activeId, icons: site, moving });
    const motions = (activeId: string) => built(activeId).filter((e) => e.iconMotion).map((e) => [e.id, e.icon, e.iconMotion]);
    expect(motions("a")).toEqual([["a", icon, iconMotion]]);
    expect(motions("b")).toEqual([["b", icon, iconMotion]]);
    expect(motions("p")).toEqual([]);
    expect(built("a")[0]).toBe(built("a")[0]); // the same row while nothing changed
    // Going to another tab sends both rows, the one left behind without it.
    const first = diffEntries(new Map(), built("a")), next = diffEntries(first.json, built("b"));
    expect(next.upsert.map((e) => [e.id, e.iconMotion])).toEqual([["a", undefined], ["b", iconMotion]]);
    // The icon arrives after the row was sent, and goes when the site's no longer moves.
    const plain = diffEntries(new Map(), buildEntries(s, { now: 1, activeId: "a", icons: site })), later = diffEntries(plain.json, built("a"));
    expect(later.upsert.map((e) => e.id)).toEqual(["a"]);
    expect(diffEntries(later.json, buildEntries(s, { now: 1, activeId: "a", icons: site, moving: {} })).upsert.map((e) => [e.id, e.iconMotion])).toEqual([["a", undefined]]);
    s = { ...s, tabs: s.tabs.map((t) => (t.id === "a" ? { ...t, sleeping: true } : t)) };
    expect(motions("a")).toEqual([]);
  });

  it("a tab whose page shows another icon carries that one, and a sleeping or private tab never", () => {
    const icon = "data:image/png;base64,AAAA", count = "data:image/png;base64,CCCC", icons = { "a.example": icon, "b.example": icon };
    let s = open(open(open(emptyTabs(), "a"), "b"), "p", { private: true });
    const held = (id: string, now?: string) => ({ [id]: { instance: "me", ...(now ? { icon: now } : {}) } });
    const built = (owners: Record<string, { instance: string; icon?: string }>) => buildEntries(s, { now: 1, activeId: "b", icons, owners });
    const plain = built(held("a")), counting = built(held("a", count));
    expect(counting.map((e) => [e.id, e.icon]).slice(0, 2)).toEqual([["a", count], ["b", icon]]);
    // One row is sent when the count comes, one when it goes.
    const sent = diffEntries(diffEntries(new Map(), plain).json, counting);
    expect(sent.upsert.map((e) => e.id)).toEqual(["a"]);
    expect(diffEntries(sent.json, built(held("a"))).upsert.map((e) => [e.id, e.icon])).toEqual([["a", icon]]);
    expect(built(held("a", "https://a.example/icon.png"))[0]?.icon).toBe(icon); // only a small picture is taken
    expect(built(held("p", count))[2]?.icon).not.toBe(count);
    s = { ...s, tabs: s.tabs.map((t) => (t.id === "a" ? { ...t, sleeping: true } : t)) };
    expect(built(held("a", count))[0]?.icon).toBe(icon);
  });

  it("drops a parent that is gone and a self-parent, and never outgrows the host's 500", () => {
    let s = open(open(emptyTabs(), "a", { parentId: "ghost" }), "b", { parentId: "b" });
    expect(buildEntries(s, { now: 1 }).map((e) => e.parentId)).toEqual([undefined, undefined]);
    s = emptyTabs();
    for (let i = 0; i < MAX_ENTRIES + 20; i++) s = open(s, `t${i}`, { activate: false }, i);
    const out = buildEntries(s, { now: 1 });
    expect(out).toHaveLength(MAX_ENTRIES);
    expect(out.some((e) => e.id === "t519")).toBe(true); // newest kept
  });

  it("keeps visible tabs ahead of hidden snoozed tabs at the host limit", () => {
    const s = open(emptyTabs(), "visible");
    const [tab] = s.tabs;
    if (!tab) throw new Error("Missing visible fixture");
    for (let i = 0; i < MAX_ENTRIES; i++) s.tabs.push({ ...tab, id: `later${i}`, lastActive: 2000 + i, snoozedUntil: 9000 });
    const rows = buildEntries(s, { now: 3000, activeId: null });
    expect(rows).toHaveLength(MAX_ENTRIES);
    expect(rows[0]?.id).toBe("visible");
  });

  it("keeps the selected row and Peek's parent when pinned tabs fill the sidebar", () => {
    let s = emptyTabs();
    for (let i = 0; i < MAX_ENTRIES; i++) s = open(s, `pin${i}`, { pinned: true }, i);
    s = open(s, "current", { parentId: "pin0" }, 1000);
    const expected = s.tabs.slice(1).map(t => t.id);
    for (const view of [s, open(s, "preview", { peek: true, parentId: "current" }, 1100)]) {
      const rows = buildEntries(view, { now: 1200, activeId: view.activeId });
      expect(rows.filter(e => e.state?.active).map(e => e.id)).toEqual(["current"]);
      expect(rows.map(e => e.id)).toEqual(expected);
      expect(rows.find(e => e.id === "current")?.parentId).toBeUndefined();
    }
  });

  it("keeps thumbnails inside a size budget", () => {
    let s = emptyTabs();
    for (let i = 0; i < 30; i++) s = open(s, `t${i}`, { activate: false }, i);
    const big = `data:image/jpeg;base64,${"A".repeat(60_000)}`;
    const thumbs = Object.fromEntries(s.tabs.map((t) => [t.id, big]));
    const withThumb = buildEntries(s, { now: 1, thumbs }).filter((e) => e.thumbnail);
    expect(withThumb.length).toBeGreaterThan(5);
    expect(withThumb.length * big.length).toBeLessThanOrEqual(900_000);
    expect(buildEntries(s, { now: 1, thumbs: { t1: `data:image/jpeg;base64,${"A".repeat(70_000)}` } }).some((e) => e.thumbnail)).toBe(false); // over 64 KB
  });

  it("the context menu follows the tab's state", () => {
    let s = open(open(emptyTabs(), "a"), "b");
    const ids = (id: string) => tabActions(s.tabs.find((t) => t.id === id)!, s).map((x) => x.id);
    expect(ids("a")).toEqual(expect.arrayContaining(["pin", "snooze:tonight", "snooze:tomorrow", "snooze:nextweek", "group:new", "copyLink", "duplicate", "sleep", "close"]));
    expect(ids("b")).not.toContain("sleep"); // the active tab
    s = apply(s, { type: "createGroup", id: "g1", name: "R", tabId: "a" }, { type: "snooze", id: "a", until: 99_999, now: 2 });
    expect(ids("a")).toEqual(expect.arrayContaining(["unsnooze", "group:none", "pin"]));
    expect(ids("a")).not.toContain("snooze:tonight");
    expect(ids("b")).toContain("group:g1");
    expect(tabActions(s.tabs[0], s).find((x) => x.id === "close")!.destructive).toBe(true);
  });
});

describe("snooze and private tabs", () => {
  it("a private tab offers no snooze and refuses one: it is gone when Mini closes, so it could never come back", () => {
    let s = open(emptyTabs(), "a");
    s = apply(s, { type: "open", id: "p", url: "https://p.example/", private: true, now: 2 });
    const p = s.tabs.find((t) => t.id === "p")!;
    expect(tabActions(p, s).filter((x) => x.id.startsWith("snooze"))).toEqual([]);
    for (const action of ["snooze:tonight", "snooze:pick", "snooze:change"])
      expect(() => planCommand(s, "sidebar.action", { id: "p", action }, { now: 5000, uid: (x) => x })).toThrowError(/Private tabs can’t be snoozed/);
    expect(() => planCommand(s, "sidebar.snooze", { id: "p", until: 5_000_000 }, { now: 5000, uid: (x) => x })).toThrowError(/Private tabs can’t be snoozed/);
  });
});

describe("diffing against what the host holds", () => {
  it("sends only changed entries and the ids that vanished", () => {
    let s = open(open(emptyTabs(), "a"), "b");
    const first = buildEntries(s, { now: 1 });
    const d1 = diffEntries(new Map(), first);
    expect(d1.upsert).toHaveLength(2);
    s = apply(s, { type: "update", id: "a", patch: { title: "New" } }, { type: "close", id: "b" });
    const d2 = diffEntries(d1.json, buildEntries(s, { now: 1 }));
    expect(d2.upsert.map((e) => e.id)).toEqual(["a"]);
    expect(d2.remove).toEqual(["b"]);
    expect(diffEntries(d2.json, buildEntries(s, { now: 1 })).upsert).toEqual([]);
  });

  it("compares favicons outside the JSON body across a full sidebar and sends only changed rows", () => {
    const icon = `data:image/png;base64,${"A".repeat(8000)}`;
    const rows = Array.from({ length: MAX_ENTRIES }, (_, i) => ({ id: String(i), kind: "tab" as const, title: "Docs", icon }));
    const first = diffEntries(new Map(), rows);
    expect([...first.json.values()].every(row => !row.body.includes("base64"))).toBe(true);
    expect(diffEntries(first.json, rows).upsert).toEqual([]);
    rows[20].icon = "data:image/png;base64,BBBB";
    expect(diffEntries(first.json, rows).upsert).toEqual([rows[20]]);
    const cleared = rows.map((row, i) => i === 20 ? { ...row, icon: undefined } : row);
    expect(diffEntries(first.json, cleared).upsert).toEqual([cleared[20]]);
  });

  it("keeps the thumbnail out of the serialised body and still sends an entry whose thumbnail changed", () => {
    const s = open(emptyTabs(), "a");
    const thumbA = `data:image/jpeg;base64,${"A".repeat(2000)}`;
    const d1 = diffEntries(new Map(), buildEntries(s, { now: 1, thumbs: { a: thumbA } }));
    const sent = d1.json.get("a");
    expect(sent?.thumb).toBe(thumbA);
    expect(sent?.body).not.toContain("base64");
    expect(diffEntries(d1.json, buildEntries(s, { now: 1, thumbs: { a: thumbA } })).upsert).toEqual([]);
    const d2 = diffEntries(d1.json, buildEntries(s, { now: 1, thumbs: { a: `data:image/jpeg;base64,${"B".repeat(2000)}` } }));
    expect(d2.upsert.map((e) => e.id)).toEqual(["a"]);
  });
});

describe("sidebar commands", () => {
  const base = () => apply(emptyTabs(), { type: "open", id: "a", url: "https://a.example/", now: 1 }, { type: "open", id: "b", url: "https://b.example/", now: 2 }, { type: "open", id: "p", url: "https://p.example/", private: true, now: 3, activate: false });

  it("activate and close", () => {
    expect(planCommand(base(), "sidebar.activate", { id: "a" }, env)).toEqual({ actions: [{ type: "activate", id: "a", now: 5000 }], effects: [{ kind: "activate", id: "a" }] });
    expect(planCommand(base(), "sidebar.close", { id: "b" }, env).effects).toEqual([{ kind: "close", id: "b" }]);
  });

  it("unknown tab and bad input are typed errors", () => {
    expect(() => planCommand(base(), "sidebar.activate", { id: "zzz" }, env)).toThrowError(expect.objectContaining({ code: "not_found" }));
    expect(() => planCommand(base(), "sidebar.activate", {}, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => planCommand(base(), "sidebar.activate", null, env)).toThrow(CommandError);
    expect(() => planCommand(base(), "sidebar.nope", { id: "a" }, env)).toThrowError(expect.objectContaining({ code: "not_found" }));
  });

  it("snooze validates the time, hides the tab and moves the active tab aside", () => {
    expect(() => planCommand(base(), "sidebar.snooze", { id: "a", until: 10 }, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => planCommand(base(), "sidebar.snooze", { id: "a", until: "tomorrow" }, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    const until = 5000 + 3_600_000;
    const plan = planCommand(base(), "sidebar.snooze", { id: "b", until }, env);
    expect(plan.effects).toEqual([{ kind: "snoozed", id: "b", until }]);
    // The shell snoozes several picked tabs at once and says so itself.
    expect(planCommand(base(), "sidebar.snooze", { id: "b", until, quiet: true }, env).effects).toEqual([{ kind: "snoozed", id: "b", until, quiet: true }]);
    const s = apply(base(), ...plan.actions);
    expect(s.tabs.find((t) => t.id === "b")!.snoozedUntil).toBe(until);
    expect(s.activeId).toBe("a");
  });

  it("an agent tab that is being driven refuses to snooze, but one the person took over may", () => {
    let s = apply(base(), { type: "open", id: "g", url: "https://g.example/", agent: true, now: 4, activate: false });
    expect(() => planCommand(s, "sidebar.snooze", { id: "g", until: 5000 + 5_000_000 }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
    s = apply(s, { type: "control", id: "g", control: "person" });
    expect(planCommand(s, "sidebar.snooze", { id: "g", until: 5000 + 5_000_000 }, env).effects[0]).toMatchObject({ kind: "snoozed" });
  });

  it("actions: snooze presets, pin, groups, copy, duplicate", () => {
    const s = base();
    const tonight = planCommand(s, "sidebar.action", { id: "a", action: "snooze:tomorrow" }, { now: 5000, uid });
    expect(tonight.actions[0]).toMatchObject({ type: "snooze", id: "a" });
    expect((tonight.actions[0] as any).until).toBeGreaterThan(5000);
    expect(planCommand(s, "sidebar.action", { id: "a", action: "pin" }, env).actions).toEqual([{ type: "pin", id: "a", pinned: true }]);
    expect(planCommand(s, "sidebar.action", { id: "a", action: "group:new" }, { now: 1, uid }).actions[0]).toMatchObject({ type: "createGroup", id: "g_new", tabId: "a" });
    expect(planCommand(s, "sidebar.action", { id: "a", action: "duplicate" }, env).effects).toEqual([{ kind: "duplicate", id: "a" }]);
    expect(planCommand(s, "sidebar.action", { id: "a", action: "copyLink" }, env).effects).toEqual([{ kind: "copyLink", id: "a" }]);
    expect(() => planCommand(s, "sidebar.action", { id: "a", action: "snooze:never" }, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    expect(() => planCommand(s, "sidebar.action", { id: "a", action: "explode" }, env)).toThrowError(expect.objectContaining({ code: "not_found" }));
    expect(() => planCommand(s, "sidebar.action", { id: "a", action: "group:ghost" }, env)).toThrowError(expect.objectContaining({ code: "not_found" }));
  });

  it("private tabs stay out of groups", () => {
    expect(() => planCommand(base(), "sidebar.action", { id: "p", action: "group:new" }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => planCommand(base(), "sidebar.move", { id: "p", groupId: "g1" }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
  });

  it("Add to new group names the group after the tab site", () => {
    expect(planCommand(base(), "sidebar.action", { id: "a", action: "group:new" }, env).actions[0]).toMatchObject({ type: "createGroup", name: "A", tabId: "a" });
  });
  it("Add to new group avoids an existing name", () => {
    const s = apply(base(), { type: "createGroup", id: "g1", name: "A", tabId: "a" }, { type: "open", id: "c", url: "https://a.example/more", now: 4 });
    expect(planCommand(s, "sidebar.action", { id: "c", action: "group:new" }, env).actions[0]).toMatchObject({ type: "createGroup", name: "A 2", tabId: "c" });
  });
  it("Add to new group on an agent tab falls back to Group N", () => {
    const s = apply(base(), { type: "open", id: "ag", url: "https://agent.example/", agent: true, now: 4, activate: false } as TabAction);
    expect(planCommand(s, "sidebar.action", { id: "ag", action: "group:new" }, env).actions[0]).toMatchObject({ type: "createGroup", name: "Group 1", tabId: "ag" });
  });

  describe("move (groups and order)", () => {
    const run = (s: TabsState, args: unknown) => apply(s, ...planCommand(s, "sidebar.move", args, env).actions);
    it("into an existing group", () => {
      let s = apply(base(), { type: "createGroup", id: "g1", name: "Research", tabId: "a" });
      s = run(s, { id: "b", groupId: "g1" });
      expect(s.tabs.find((t) => t.id === "b")!.group).toBe("g1");
      expect(s.groups).toHaveLength(1);
    });
    it("into a group that does not exist yet makes the group (Stacks drops a tab on a new pile)", () => {
      const s = run(base(), { id: "b", groupId: "pile_9" });
      expect(s.groups).toEqual([expect.objectContaining({ id: "pile_9", name: "B", collapsed: false })]);
      expect(s.tabs.find((t) => t.id === "b")!.group).toBe("pile_9");
    });
    it("moving into a missing group names it from the tab", () => {
      expect(planCommand(base(), "sidebar.move", { id: "b", groupId: "pile_9" }, env).actions[0]).toMatchObject({ type: "moveTo", groupId: "pile_9", name: "B" });
    });
    it("moving into an existing group adds no name", () => {
      const s = apply(base(), { type: "createGroup", id: "g1", name: "Research", tabId: "a" });
      expect(planCommand(s, "sidebar.move", { id: "b", groupId: "g1" }, env).actions[0]).not.toHaveProperty("name");
    });
    it("the same moveTo action replayed on two bases gives the same group name", () => {
      const [action] = planCommand(base(), "sidebar.move", { id: "b", groupId: "pile_9" }, env).actions;
      if (!action) throw new Error("expected a planned action");
      const other = apply(base(), { type: "createGroup", id: "g1", name: "B", tabId: "a" });
      expect(apply(base(), action).groups.map((g) => g.name)).toEqual(["B"]);
      expect(apply(other, action).groups.map((g) => g.name)).toEqual(["B", "B"]);
    });
    it("a moveTo into a missing group with a blank name makes a group called Group", () => {
      const s = apply(base(), { type: "moveTo", id: "b", groupId: "pile_9", name: "   " });
      expect(s.groups.map((g) => g.name)).toEqual(["Group"]);
    });
    it("a moveTo into a missing group cuts an over-long name to the limit, with no trailing space", () => {
      const long = apply(base(), { type: "moveTo", id: "b", groupId: "pile_9", name: "x".repeat(100) });
      expect(long.groups.map((g) => g.name)).toEqual(["x".repeat(MAX_GROUP_NAME)]);
      const spaced = apply(base(), { type: "moveTo", id: "b", groupId: "pile_9", name: `${"x".repeat(MAX_GROUP_NAME - 1)} tail` });
      expect(spaced.groups.map((g) => g.name)).toEqual(["x".repeat(MAX_GROUP_NAME - 1)]);
    });
    it("groupId null takes the tab out; a pinned tab joining a group is unpinned", () => {
      let s = apply(base(), { type: "createGroup", id: "g1", name: "R", tabId: "a" });
      s = run(s, { id: "a", groupId: null });
      expect(s.tabs.find((t) => t.id === "a")!.group).toBeNull();
      s = apply(s, { type: "pin", id: "b", pinned: true });
      s = run(s, { id: "b", groupId: "g1" });
      expect(s.tabs.find((t) => t.id === "b")).toMatchObject({ group: "g1", pinned: false });
    });
    it("order places the tab at that index and keeps its group when none is given", () => {
      let s = apply(base(), { type: "open", id: "c", url: "https://c.example/", now: 9 }, { type: "createGroup", id: "g1", name: "R", tabId: "c" });
      s = run(s, { id: "c", order: 0 });
      expect(s.tabs.map((t) => t.id)[0]).toBe("c");
      expect(s.tabs[0].group).toBe("g1");
      s = run(s, { id: "c", order: 99 });
      expect(s.tabs.at(-1)!.id).toBe("c");
    });
    it("rejects an empty or malformed move", () => {
      expect(() => planCommand(base(), "sidebar.move", { id: "a" }, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
      expect(() => planCommand(base(), "sidebar.move", { id: "a", order: -1 }, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
      expect(() => planCommand(base(), "sidebar.move", { id: "a", groupId: 7 }, env)).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    });
  });
});

describe("waking snoozed tabs without a view", () => {
  it("brings back due tabs and keeps the icon and thumbnail the host already holds", () => {
    let s = apply(emptyTabs(), { type: "open", id: "a", url: "https://a.example/", now: 1 }, { type: "open", id: "b", url: "https://b.example/", now: 2 });
    s = apply(s, { type: "snooze", id: "a", until: 5000, now: 10 }, { type: "snooze", id: "b", until: 90_000, now: 10 });
    const held = buildEntries(s, { now: 10, icons: { "a.example": "data:image/png;base64,REAL" }, thumbs: { a: "data:image/jpeg;base64,THUMB" } });
    const woken = apply(s, { type: "wakeDue", now: 6000 });
    expect(woken.tabs.find((t) => t.id === "a")!.snoozedUntil).toBeNull();
    expect(woken.tabs.find((t) => t.id === "b")!.snoozedUntil).toBe(90_000);
    const [e, ...rest] = wakeEntries(woken, held, ["a"], 6000);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ id: "a", icon: "data:image/png;base64,REAL", thumbnail: "data:image/jpeg;base64,THUMB", lastActiveAt: 6000 });
    expect(e.snoozedUntil).toBeUndefined();
    expect(tabToEntry(woken.tabs[1], woken, 1, { now: 1 }).snoozedUntil).toBe(90_000);
  });
});

describe("pause, hand back and inspect from the sidebar", () => {
  const withAgent = (control: "agent" | "person", paused?: boolean) => {
    const s = apply(emptyTabs(), { type: "open", id: "ag", url: "https://a.example/", agent: true, now: 1 } as never, { type: "control", id: "ag", control, paused } as never);
    return { s, t: s.tabs[0] };
  };
  it("an agent tab being driven offers Pause and Take over; a paused one offers Resume agent", () => {
    const d = withAgent("agent");
    expect(tabActions(d.t, d.s).map((x) => x.id)).toEqual(expect.arrayContaining(["pause", "takeover"]));
    const p = withAgent("person", true);
    const ids = tabActions(p.t, p.s).map((x) => x.id);
    expect(ids).toContain("resume");
    expect(ids).not.toContain("pause");
    expect(tabActions(p.t, p.s).find((x) => x.id === "resume")!.label).toBe("Resume agent");
    const h = withAgent("person");
    expect(tabActions(h.t, h.s).find((x) => x.id === "resume")!.label).toBe("Hand back to agent");
  });
  it("Inspect page only for web pages, and only when the engine can", () => {
    const d = withAgent("agent");
    expect(tabActions(d.t, d.s, undefined, false).map((x) => x.id)).not.toContain("inspect");
    expect(tabActions(d.t, d.s, undefined, true).map((x) => x.id)).toContain("inspect");
  });
  it("pause and inspect become effects; pausing a person's tab is refused", () => {
    const d = withAgent("agent");
    expect(planAction(d.s, d.t, "pause", env).effects).toEqual([{ kind: "pause", id: "ag" }]);
    expect(planAction(d.s, d.t, "inspect", env).effects).toEqual([{ kind: "inspect", id: "ag" }]);
    const mine = r(emptyTabs(), { type: "open", id: "m", url: "https://m.example/", now: 1 } as never);
    expect(() => planAction(mine, mine.tabs[0], "pause", env)).toThrow(/Only the agent's tabs/);
    const internal = r(emptyTabs(), { type: "open", id: "n", url: "mini://newtab", now: 1 } as never);
    expect(() => planAction(internal, internal.tabs[0], "inspect", env)).toThrow(/web pages/);
  });
  it("Hand back clears the pause", () => {
    const p = withAgent("person", true);
    const back = r(p.s, { type: "control", id: "ag", control: "agent" } as never);
    expect(back.tabs[0]).toMatchObject({ control: "agent", paused: undefined });
  });
});

it("publishes the other pane's engine, owner, loading and audio summary", () => {
  const state = open(emptyTabs(), "a");
  const entry = buildEntries(state, {
    now: 1000, loading: new Set(), audible: new Set(),
    owners: { a: { instance: "pane-a", engine: "chromium", loading: true, audible: true } },
    engines: { current: "system", engines: [{ id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true }], rules: {}, effective: () => "system" },
  })[0];
  expect(entry).toMatchObject({ ownerInstance: "pane-a", badge: "Chromium", state: { loading: true, audible: true } });
  expect(entry.actions?.map((a) => a.id)).toEqual(expect.arrayContaining(["splitTab", "windowTab"]));
  expect(entry.actions!.length).toBeLessThanOrEqual(32);
});

it("omits non-host sidebar URLs (e.g. data: or whitespace) so publish never fails", () => {
  const s = open(emptyTabs(), "a", { url: "data:text/html,<h1>Hi</h1>" });
  const entry = buildEntries(s, { now: 1000 })[0];
  expect(entry.url).toBeUndefined();
});

describe("kin: the opener as `from` (CONTRACT § 3.4, ROOMS-SPEC.md 3.8)", () => {
  it("a tab opened from another tab publishes from: opened with the opener's id", () => {
    const s = open(open(emptyTabs(), "a", {}, 1000), "b", { parentId: "a", activate: false }, 2000);
    const e = Object.fromEntries(buildEntries(s, { now: 3000 }).map((x) => [x.id, x]));
    expect(e.b.from).toEqual([{ rel: "opened", id: "a" }]);
    expect(e.a.from).toBeUndefined(); // opened by the person, not from a tab
    expect(JSON.stringify(e.b.from)).not.toMatch(/a\.example|Title a/); // ids only
  });

  it("an agent's new tab opened from a tab says so too", () => {
    const s = open(open(emptyTabs(), "a"), "b", { parentId: "a", agent: true, activate: false });
    expect(buildEntries(s, { now: 1 }).find((x) => x.id === "b")!.from).toEqual([{ rel: "opened", id: "a" }]);
  });

  it("never for a private tab, and never towards one", () => {
    let s = open(open(emptyTabs(), "a"), "p", { parentId: "a", private: true });
    expect(buildEntries(s, { now: 1 }).find((x) => x.id === "p")!.from).toBeUndefined();
    s = open(open(emptyTabs(), "q", { private: true }), "b", { parentId: "q" });
    expect(buildEntries(s, { now: 1 }).find((x) => x.id === "b")!.from).toBeUndefined();
  });

  it("no link once the opener is closed, or for a self-parent", () => {
    let s = open(open(emptyTabs(), "a"), "b", { parentId: "a" });
    s = r(s, { type: "close", id: "a" } as TabAction);
    expect(buildEntries(s, { now: 1 }).find((x) => x.id === "b")!.from).toBeUndefined();
    s = open(emptyTabs(), "c", { parentId: "c" });
    expect(buildEntries(s, { now: 1 })[0].from).toBeUndefined();
  });

  it("what it publishes is what the host keeps: every entry passes the shared kin check unchanged", () => {
    // A chain a -> b -> c, a private tab opened from c, and a tab opened from the private one: the host's check
    // (checkEntryKin, run by crates/mini-host on the same cases) must keep each from exactly as sent.
    let s = open(open(open(emptyTabs(), "a"), "b", { parentId: "a" }), "c", { parentId: "b" });
    s = open(open(s, "p", { parentId: "c", private: true }), "d", { parentId: "p" });
    const entries = buildEntries(s, { now: 1 });
    for (const e of JSON.parse(JSON.stringify(entries)) as typeof entries) {
      const kept = checkEntryKin(e);
      expect(kept.ok).toBe(true);
      expect(kept.ok && kept.from).toEqual(e.from ?? undefined);
    }
    expect(entries.map((e) => [e.id, e.from?.[0]?.id ?? null])).toEqual([["a", null], ["b", "a"], ["c", "b"], ["p", null], ["d", null]]);
  });

  it("the link reaches the host with the entry, and the headless wake-up keeps it", () => {
    const s = open(open(emptyTabs(), "a"), "b", { parentId: "a" });
    const first = diffEntries(new Map(), buildEntries(s, { now: 1 }));
    expect(first.upsert.find((x) => x.id === "b")!.from).toEqual([{ rel: "opened", id: "a" }]);
    expect(diffEntries(first.json, buildEntries(s, { now: 1 })).upsert).toEqual([]); // stable: no re-send
    expect(wakeEntries(s, [], ["b"], 1)[0].from).toEqual([{ rel: "opened", id: "a" }]);
  });
});

describe("kin: a tab copy Passing paper opened is `forked` from the tab it copied (CONTRACT § 3.4, § 5)", () => {
  it("publishes forked to the original while it is open, ids only, and the host keeps it unchanged", () => {
    const s = open(open(emptyTabs(), "a", {}, 1000), "b", { forkedFrom: "a", after: "a", activate: false }, 2000);
    const b = buildEntries(s, { now: 3000 }).find((x) => x.id === "b");
    expect(b?.from).toEqual([{ rel: "forked", id: "a" }]);
    expect(checkEntryKin(JSON.parse(JSON.stringify(b)))).toEqual({ ok: true, from: [{ rel: "forked", id: "a" }] });
    expect(buildEntries(s, { now: 3000 }).find((x) => x.id === "a")?.from).toBeUndefined();
    expect(wakeEntries(s, [], ["b"], 1)[0]?.from).toEqual([{ rel: "forked", id: "a" }]);
  });

  it("keeps it through a reload from storage, and drops it once the original is closed", () => {
    let s = open(open(emptyTabs(), "a"), "b", { forkedFrom: "a" });
    s = restoreTabs(JSON.parse(JSON.stringify(s)), "shared");
    expect(s.tabs.find((t) => t.id === "b")?.forkedFrom).toBe("a");
    s = r(s, { type: "close", id: "a" } as TabAction);
    expect(buildEntries(s, { now: 1 }).find((x) => x.id === "b")?.from).toBeUndefined();
  });

  it("never on a private or agent tab, never towards a private one, never to itself", () => {
    expect(open(open(emptyTabs(), "a"), "p", { forkedFrom: "a", private: true }).tabs.find((t) => t.id === "p")).not.toHaveProperty("forkedFrom");
    expect(open(open(emptyTabs(), "a"), "g", { forkedFrom: "a", agent: true }).tabs.find((t) => t.id === "g")).not.toHaveProperty("forkedFrom");
    expect(open(emptyTabs(), "c", { forkedFrom: "c" }).tabs[0]).not.toHaveProperty("forkedFrom");
    const s = open(open(emptyTabs(), "q", { private: true }), "b", { forkedFrom: "q" });
    expect(buildEntries(s, { now: 1 }).find((x) => x.id === "b")?.from).toBeUndefined();
  });
});

describe("Copy as Markdown link", () => {
  const tab = (s: TabsState, id: string) => {
    const found = s.tabs.find((t) => t.id === id);
    if (!found) throw new Error(`No tab ${id} in the test state`);
    return found;
  };
  const ids = (s: TabsState, id: string) => tabActions(tab(s, id), s).map((a) => a.id);
  const menu = () => open(open(open(emptyTabs(), "a"), "p", { private: true }), "i", { url: "mini://settings" });

  it("is offered straight after Copy link for a web tab", () => {
    const s = menu();
    const all = tabActions(tab(s, "a"), s);
    const at = all.findIndex((a) => a.id === "copyLink");
    expect(all[at + 1]).toEqual({ id: "copyMarkdownLink", label: "Copy as Markdown link" });
  });

  it("is not offered on a private tab or an internal page", () => {
    const s = menu();
    expect(ids(s, "p")).not.toContain("copyMarkdownLink");
    expect(ids(s, "i")).not.toContain("copyMarkdownLink");
  });

  it("offers Read later on a web tab, and neither offers nor plans it for a private tab or an internal page", () => {
    const s = menu();
    expect(tabActions(tab(s, "a"), s)).toContainEqual({ id: "readLater", label: "Read later" });
    expect(planCommand(s, "sidebar.action", { id: "a", action: "readLater" }, env)).toMatchObject({ actions: [], effects: [{ kind: "readLater", id: "a" }] });
    for (const id of ["p", "i"]) {
      expect(ids(s, id)).not.toContain("readLater");
      expect(() => planCommand(s, "sidebar.action", { id, action: "readLater" }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
    }
  });

  it("is not offered for a web address the action would refuse for being too long, but is at the limit", () => {
    const base = "https://l.example/";
    const s = open(open(menu(), "l", { url: base + "x".repeat(2000 - base.length + 1) }), "k", { url: base + "x".repeat(2000 - base.length) });
    expect(ids(s, "l")).toContain("copyLink");
    expect(ids(s, "l")).not.toContain("copyMarkdownLink");
    expect(ids(s, "k")).toContain("copyMarkdownLink");
    expect(planCommand(s, "sidebar.action", { id: "k", action: "copyMarkdownLink" }, env).effects).toHaveLength(1);
  });

  it("plans the copyLink effect with markdown on, and leaves plain Copy link alone", () => {
    const s = menu();
    expect(planCommand(s, "sidebar.action", { id: "a", action: "copyMarkdownLink" }, env).effects).toEqual([{ kind: "copyLink", id: "a", markdown: true }]);
    expect(planCommand(s, "sidebar.action", { id: "a", action: "copyLink" }, env).effects).toEqual([{ kind: "copyLink", id: "a" }]);
  });

  it("refuses a private tab in plain words and plans no effect", () => {
    const s = menu();
    expect(() => planCommand(s, "sidebar.action", { id: "p", action: "copyMarkdownLink" }, env)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "Private tabs can't be copied as a link." }),
    );
  });

  it("refuses a page that is not on the web, or whose address is too long", () => {
    const s = open(menu(), "l", { url: `https://l.example/${"x".repeat(2000)}` });
    for (const id of ["i", "l"]) {
      expect(() => planCommand(s, "sidebar.action", { id, action: "copyMarkdownLink" }, env)).toThrowError(
        expect.objectContaining({ code: "conflict", message: "This page can't be copied as a Markdown link." }),
      );
    }
  });

  describe("markdownLink", () => {
    it("escapes every special character of the title", () => {
      expect(markdownLink("a\\b`c*d_e[f]g<h>i", "https://x.example/")).toBe("[a\\\\b\\`c\\*d\\_e\\[f\\]g\\<h\\>i](https://x.example/)");
    });
    it("flattens line breaks and turns invisible characters into plain spaces", () => {
      expect(markdownLink("one\ntwo\tthree\u200bfour\u202efive", "https://x.example/")).toBe("[one two three four five](https://x.example/)");
    });
    it("keeps an address with a space or parentheses as one link", () => {
      expect(markdownLink("T", "https://x.example/a b(c)")).toBe("[T](https://x.example/a%20b%28c%29)");
    });
    it("falls back to the host for an empty or non-string title, and clips a long one", () => {
      expect(markdownLink("", "https://x.example/p")).toBe("[x.example](https://x.example/p)");
      expect(markdownLink(42, "https://x.example/p")).toBe("[x.example](https://x.example/p)");
      const long = markdownLink("y".repeat(300), "https://x.example/");
      const text = long.slice(1, long.indexOf("]("));
      expect(text).toHaveLength(200);
      expect(text.endsWith("…")).toBe(true);
    });
    it("gives nothing for a page that is not on the web", () => {
      for (const u of ["javascript:alert(1)", "about:blank", "", undefined]) expect(markdownLink("T", u)).toBe("");
    });
  });
});

describe("Move to a group (tab menu)", () => {
  const moves = (s: TabsState, id: string) => (buildEntries(s, { now: 5000 }).find((e) => e.id === id)?.actions ?? []).filter((x) => x.label.startsWith("Move to ")).map((x) => x.label.slice(8));
  /** Groups 0, 1, 2…, each with one tab of its own. */
  const many = (n: number) => {
    let s = open(emptyTabs(), "loose");
    for (let i = 0; i < n; i++) s = r(open(s, `t${i}`), { type: "createGroup", id: `g${i}`, name: `Group ${i}`, tabId: `t${i}` });
    return s;
  };

  it("offers the groups that have tabs, not those whose tabs were closed or moved out", () => {
    let s = many(6);
    expect(moves(s, "loose")).toEqual(["Group 1", "Group 2", "Group 3", "Group 4", "Group 5"]);
    for (const i of [0, 1, 2]) s = r(s, { type: "close", id: `t${i}` });
    s = r(s, { type: "moveTo", id: "t3", groupId: null });
    expect(moves(s, "loose")).toEqual(["Group 4", "Group 5"]);
    expect(moves(s, "t4")).toEqual(["Group 5"]);
  });

  it("gives a new group the plain name again once the one that had it is gone", () => {
    let s = r(open(emptyTabs(), "a"), { type: "createGroup", id: "g1", name: "B", tabId: "a" });
    s = open(s, "b");
    const named = () => planCommand(s, "sidebar.action", { id: "b", action: "group:new" }, env).actions[0];
    expect(named()).toMatchObject({ type: "createGroup", name: "B 2" });
    s = r(s, { type: "close", id: "a" });
    expect(named()).toMatchObject({ type: "createGroup", name: "B" });
  });
});

describe("Copy links for a group and for all tabs (tab menu)", () => {
  const tab = (s: TabsState, id: string) => {
    const found = s.tabs.find((t) => t.id === id);
    if (!found) throw new Error(`No tab ${id} in the test state`);
    return found;
  };
  const ids = (s: TabsState, id: string) => tabActions(tab(s, id), s).map((a) => a.id);
  const entryActions = (s: TabsState, id: string) => {
    const found = buildEntries(s, { now: 5000 }).find((e) => e.id === id);
    if (!found) throw new Error(`No entry for ${id} in the test state`);
    return (found.actions ?? []).map((a) => a.id);
  };
  const plan = (s: TabsState, id: string, action: string) => planCommand(s, "sidebar.action", { id, action }, env);
  /** a, b, c and d on the web; b and c in the group g1. */
  const trip = () => {
    let s = open(open(open(open(emptyTabs(), "a"), "b"), "c"), "d");
    s = r(s, { type: "createGroup", id: "g1", name: "Trip", tabId: "b" });
    return r(s, { type: "setGroup", id: "c", group: "g1" });
  };

  it("offers Copy links for this group only for a tab in a group with 2 or more shareable tabs", () => {
    const s = trip();
    expect(ids(s, "b")).toContain(COPY_LINKS_GROUP);
    expect(ids(s, "c")).toContain(COPY_LINKS_GROUP);
    expect(ids(s, "a")).not.toContain(COPY_LINKS_GROUP);
    expect(tabActions(tab(s, "b"), s).find((a) => a.id === COPY_LINKS_GROUP)?.label).toBe("Copy links for this group");
    const alone = r(open(emptyTabs(), "a"), { type: "createGroup", id: "g2", name: "Alone", tabId: "a" });
    expect(ids(open(alone, "b"), "a")).not.toContain(COPY_LINKS_GROUP);
    const withPage = r(open(alone, "i", { url: "mini://settings" }), { type: "setGroup", id: "i", group: "g2" });
    expect(ids(withPage, "a")).not.toContain(COPY_LINKS_GROUP);
  });

  it("offers Copy all tab links only when 2 or more tabs can be shared, and never on a private or agent tab", () => {
    expect(ids(open(emptyTabs(), "a"), "a")).not.toContain(COPY_LINKS_WINDOW);
    const page = open(open(emptyTabs(), "a"), "i", { url: "mini://settings" });
    expect(ids(page, "a")).not.toContain(COPY_LINKS_WINDOW);
    let s = open(open(emptyTabs(), "a"), "b");
    s = open(open(s, "p", { private: true }), "g", { agent: true, activate: false });
    expect(tabActions(tab(s, "a"), s).find((a) => a.id === COPY_LINKS_WINDOW)?.label).toBe("Copy all tab links");
    expect(ids(s, "b")).toContain(COPY_LINKS_WINDOW);
    expect(ids(s, "p")).not.toContain(COPY_LINKS_WINDOW);
    expect(ids(s, "g")).not.toContain(COPY_LINKS_WINDOW);
    expect(ids(s, "p")).not.toContain(COPY_LINKS_GROUP);
    expect(ids(s, "g")).not.toContain(COPY_LINKS_GROUP);
  });

  it("puts the new rows after Copy as Markdown link and keeps Close tab last", () => {
    const s = trip();
    const all = ids(s, "b");
    const at = all.indexOf("copyMarkdownLink");
    expect(all.slice(at + 1, at + 3)).toEqual([COPY_LINKS_GROUP, COPY_LINKS_WINDOW]);
    expect(all[all.length - 1]).toBe("close");
    expect(all.length).toBeLessThanOrEqual(MAX_ACTIONS);
  });

  it("fitActions drops the copy-links rows before group moves, engine rows and tidy rows, and keeps Close tab", () => {
    const filler = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `row${i}`, label: `Row ${i}` }));
    const tail = [
      { id: "group:g9", label: "Move to Nine" },
      { id: TIDY_ACTION, label: "Tidy inactive tabs" },
      { id: COPY_LINKS_GROUP, label: "Copy links for this group" },
      { id: COPY_LINKS_WINDOW, label: "Copy all tab links" },
      { id: "close", label: "Close tab", destructive: true },
    ];
    // Two over the limit: the two copy rows are enough to drop.
    const fit = fitActions([...filler(MAX_ACTIONS - 3), ...tail]).map((a) => a.id);
    expect(fit).toHaveLength(MAX_ACTIONS);
    expect(fit).not.toContain(COPY_LINKS_GROUP);
    expect(fit).not.toContain(COPY_LINKS_WINDOW);
    expect(fit).toContain("group:g9");
    expect(fit).toContain(TIDY_ACTION);
    expect(fit[fit.length - 1]).toBe("close");
    // Three over: the group move goes next, the tidy row stays.
    const more = fitActions([...filler(MAX_ACTIONS - 2), ...tail]).map((a) => a.id);
    expect(more).toHaveLength(MAX_ACTIONS);
    expect(more).not.toContain(COPY_LINKS_WINDOW);
    expect(more).not.toContain("group:g9");
    expect(more).toContain(TIDY_ACTION);
    expect(more[more.length - 1]).toBe("close");
  });

  it("refreshes a tab menu when another tab opens, closes or leaves the group (the entry cache)", () => {
    const one = open(open(emptyTabs(), "a"), "b");
    let s = r(one, { type: "createGroup", id: "g1", name: "Trip", tabId: "b" });
    expect(entryActions(s, "b")).not.toContain(COPY_LINKS_GROUP);
    expect(entryActions(s, "a")).toContain(COPY_LINKS_WINDOW);
    // Another tab joins the group: the tab that did not change gains the row.
    s = open(s, "c", { group: "g1" });
    expect(entryActions(s, "b")).toContain(COPY_LINKS_GROUP);
    // It leaves again.
    const before = tab(s, "b");
    s = r(s, { type: "setGroup", id: "c", group: null });
    expect(tab(s, "b")).toBe(before);
    expect(entryActions(s, "b")).not.toContain(COPY_LINKS_GROUP);
    // It goes to an internal page, and then is closed.
    s = r(s, { type: "update", id: "c", patch: { url: "mini://settings" } });
    s = r(s, { type: "close", id: "a" });
    expect(entryActions(s, "b")).not.toContain(COPY_LINKS_WINDOW);
    s = open(s, "d");
    expect(entryActions(s, "b")).toContain(COPY_LINKS_WINDOW);
    s = r(s, { type: "close", id: "d" });
    expect(entryActions(s, "b")).not.toContain(COPY_LINKS_WINDOW);
  });

  it("plans one copyLinks effect with id, the joined text and the count for the group", () => {
    const s = trip();
    expect(plan(s, "b", COPY_LINKS_GROUP)).toEqual({ actions: [], effects: [{ kind: "copyLinks", id: "b", text: "https://b.example/page\nhttps://c.example/page", count: 2 }] });
  });

  it("plans one copyLinks effect for all tabs", () => {
    const s = trip();
    expect(plan(s, "a", COPY_LINKS_WINDOW).effects).toEqual([
      { kind: "copyLinks", id: "a", text: "https://a.example/page\nhttps://b.example/page\nhttps://c.example/page\nhttps://d.example/page", count: 4 },
    ]);
  });

  it("refuses from a private tab, an agent tab, a tab with no group, and a group or window with fewer than 2 links, in plain words, with no effect", () => {
    let s = open(open(trip(), "p", { private: true }), "g", { agent: true, activate: false });
    for (const action of [COPY_LINKS_GROUP, COPY_LINKS_WINDOW]) {
      expect(() => plan(s, "p", action)).toThrowError(expect.objectContaining({ code: "conflict", message: "Private tabs can't copy other tabs' links." }));
      expect(() => plan(s, "g", action)).toThrowError(expect.objectContaining({ code: "conflict", message: "Agent tabs can't copy other tabs' links." }));
    }
    expect(() => plan(s, "a", COPY_LINKS_GROUP)).toThrowError(expect.objectContaining({ code: "conflict", message: "This tab isn't in a group." }));
    s = r(open(emptyTabs(), "a"), { type: "createGroup", id: "g2", name: "Alone", tabId: "a" });
    expect(() => plan(s, "a", COPY_LINKS_GROUP)).toThrowError(expect.objectContaining({ code: "conflict", message: "There are no other links to copy in this group." }));
    expect(() => plan(s, "a", COPY_LINKS_WINDOW)).toThrowError(expect.objectContaining({ code: "conflict", message: "There are no other links to copy." }));
  });
});

describe("Reopen closed tabs (tab menu)", () => {
  const tab = (s: TabsState, id: string) => {
    const found = s.tabs.find((t) => t.id === id);
    if (!found) throw new Error(`No tab ${id} in the test state`);
    return found;
  };
  const ids = (s: TabsState, id: string, closedCount?: number) => tabActions(tab(s, id), s, undefined, false, undefined, closedCount).map((a) => a.id);
  const menu = () => open(open(open(emptyTabs(), "a"), "p", { private: true }), "i", { url: "mini://settings" });

  it("is not offered with 0 or 1 closed tabs, and not without a count", () => {
    const s = menu();
    expect(ids(s, "a")).not.toContain("reopenClosedAll");
    expect(ids(s, "a", 0)).not.toContain("reopenClosedAll");
    expect(ids(s, "a", 1)).not.toContain("reopenClosedAll");
  });

  it("is offered from two, straight after Put to sleep and before Close tab", () => {
    const s = menu();
    const all = tabActions(tab(s, "a"), s, undefined, false, undefined, 2);
    const at = all.findIndex((a) => a.id === "reopenClosedAll");
    expect(all[at - 1]).toEqual({ id: "sleep", label: "Put to sleep" });
    expect(all[at]).toEqual({ id: "reopenClosedAll", label: "Reopen closed tabs" });
    expect(all[at + 1]?.id).toBe("close");
  });

  it("is never offered on a private tab", () => {
    expect(ids(menu(), "p", 20)).not.toContain("reopenClosedAll");
  });

  it("plans the reopen effect and no tab actions", () => {
    const plan = planCommand(menu(), "sidebar.action", { id: "a", action: "reopenClosedAll" }, env);
    expect(plan.effects).toEqual([{ kind: "reopenClosedAll", id: "a" }]);
    expect(plan.actions).toEqual([]);
  });

  it("refuses a private tab in plain words and plans no effect", () => {
    expect(() => planCommand(menu(), "sidebar.action", { id: "p", action: "reopenClosedAll" }, env)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "Private tabs can't reopen closed tabs." }),
    );
  });

  it("shows and hides the row with the count, and reuses the entry while the count's answer is unchanged", () => {
    const s = menu();
    const entry = (closedCount: number) => {
      const found = buildEntries(s, { now: 5000, closedCount }).find((e) => e.id === "a");
      if (!found) throw new Error("No entry for the test tab.");
      return found;
    };
    const has = (e: ReturnType<typeof entry>) => (e.actions ?? []).some((a) => a.id === "reopenClosedAll");
    const one = entry(1);
    const two = entry(2);
    const twoAgain = entry(2);
    const back = entry(1);
    expect(has(one)).toBe(false);
    expect(has(two)).toBe(true);
    expect(twoAgain).toBe(two);
    expect(has(back)).toBe(false);
  });

  it("keeps the menu within MAX_ACTIONS with many groups, and Close tab stays last", () => {
    let s = menu();
    for (let i = 0; i < 40; i++) {
      s = open(s, `t${i}`);
      s = r(s, { type: "createGroup", id: `g${i}`, name: `Group ${i}`, tabId: `t${i}` });
    }
    const all = tabActions(tab(s, "a"), s, undefined, false, undefined, 5);
    expect(all.length).toBeLessThanOrEqual(MAX_ACTIONS);
    expect(all.map((a) => a.id)).toContain("reopenClosedAll");
    expect(all[all.length - 1]?.id).toBe("close");
  });
});

describe("Tidy inactive tabs (tab menu)", () => {
  const tab = (s: TabsState, id: string) => {
    const found = s.tabs.find((t) => t.id === id);
    if (!found) throw new Error(`No tab ${id} in the test state`);
    return found;
  };
  const menu = () => open(open(open(emptyTabs(), "a"), "p", { private: true }), "g", { agent: true });
  const acts = (s: TabsState, id: string, tidyReady?: boolean) => tabActions(tab(s, id), s, undefined, false, undefined, 0, undefined, tidyReady);

  it("offers Tidy inactive tabs only when tidyReady is true", () => {
    const s = menu();
    expect(acts(s, "a").map((a) => a.id)).not.toContain(TIDY_ACTION);
    expect(acts(s, "a", false).map((a) => a.id)).not.toContain(TIDY_ACTION);
    const all = acts(s, "a", true);
    const at = all.findIndex((a) => a.id === TIDY_ACTION);
    expect(all[at]).toEqual({ id: "tidyInactive", label: "Tidy inactive tabs" });
    expect(all[at + 1]?.id).toBe("close");
  });

  it("has no Tidy inactive tabs row on a private or an agent tab even when tidyReady", () => {
    const s = menu();
    expect(acts(s, "p", true).map((a) => a.id)).not.toContain(TIDY_ACTION);
    expect(acts(s, "g", true).map((a) => a.id)).not.toContain(TIDY_ACTION);
  });

  it("fitActions drops the tidy row first, never the Close row", () => {
    const rows = [
      ...Array.from({ length: MAX_ACTIONS - 1 }, (_, i) => ({ id: `row${i}`, label: `Row ${i}` })), // one over the limit with tidy and Close
      { id: TIDY_ACTION, label: "Tidy inactive tabs" },
      { id: "close", label: "Close tab", destructive: true },
    ];
    const fit = fitActions(rows);
    expect(fit).toHaveLength(MAX_ACTIONS);
    expect(fit.map((a) => a.id)).not.toContain(TIDY_ACTION);
    expect(fit[fit.length - 1]?.id).toBe("close");
  });

  it("refreshes a tab menu when tidyReady flips (the entry cache)", () => {
    const s = menu();
    const entry = (tidyReady: boolean) => {
      const found = buildEntries(s, { now: 5000, tidyReady }).find((e) => e.id === "a");
      if (!found) throw new Error("No entry for the test tab.");
      return found;
    };
    const has = (e: ReturnType<typeof entry>) => (e.actions ?? []).some((a) => a.id === TIDY_ACTION);
    const off = entry(false);
    const on = entry(true);
    const onAgain = entry(true);
    const back = entry(false);
    expect(has(off)).toBe(false);
    expect(has(on)).toBe(true);
    expect(onAgain).toBe(on);
    expect(has(back)).toBe(false);
  });

  it("plans one tidyInactive effect and no tab actions", () => {
    const plan = planCommand(menu(), "sidebar.action", { id: "a", action: "tidyInactive" }, env);
    expect(plan.effects).toEqual([{ kind: "tidyInactive", id: "a" }]);
    expect(plan.actions).toEqual([]);
  });

  it("refuses a private tab and an agent tab in plain words", () => {
    expect(() => planCommand(menu(), "sidebar.action", { id: "p", action: "tidyInactive" }, env)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "Private tabs can't tidy other tabs." }),
    );
    expect(() => planCommand(menu(), "sidebar.action", { id: "g", action: "tidyInactive" }, env)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "Agent tabs can't tidy other tabs." }),
    );
  });
});

describe("Close group (tab menu)", () => {
  /** a, b and c on the web, b and c in the group g1 ("Trip"); the shell says g1 can be closed whole. */
  const trip = () => {
    const s = open(open(open(emptyTabs(), "a"), "b"), "c");
    return r(r(s, { type: "createGroup", id: "g1", name: "Trip", tabId: "b" }), { type: "setGroup", id: "c", group: "g1" });
  };
  const entryOf = (s: TabsState, id: string, closeGroups?: ReadonlySet<string>) => {
    const found = buildEntries(s, { now: 5000, closeGroups }).find((e) => e.id === id);
    if (!found) throw new Error(`No entry for ${id} in the test state`);
    return found;
  };
  const rows = (s: TabsState, id: string, closeGroups?: ReadonlySet<string>) => entryOf(s, id, closeGroups).actions ?? [];
  const ids = (s: TabsState, id: string, closeGroups?: ReadonlySet<string>) => rows(s, id, closeGroups).map((a) => a.id);
  const plan = (s: TabsState, id: string, action: string) => planCommand(s, "sidebar.action", { id, action }, env);
  const can = new Set(["g1"]);

  it("puts a destructive Close group row just above Close tab, for a tab in a group the shell says can be closed", () => {
    const s = trip();
    const list = rows(s, "b", can);
    expect(list.at(-2)).toEqual({ id: CLOSE_GROUP_ACTION, label: "Close group", destructive: true });
    expect(list.at(-1)?.id).toBe("close");
    expect(ids(s, "c", can)).toContain(CLOSE_GROUP_ACTION);
  });

  it("has no row without the shell's say-so, for an ungrouped tab, or for a group that is not in the set", () => {
    const s = trip();
    expect(ids(s, "b")).not.toContain(CLOSE_GROUP_ACTION);
    expect(ids(s, "b", new Set())).not.toContain(CLOSE_GROUP_ACTION);
    expect(ids(s, "b", new Set(["g2"]))).not.toContain(CLOSE_GROUP_ACTION);
    expect(ids(s, "a", can)).not.toContain(CLOSE_GROUP_ACTION);
    const tabB = s.tabs.find((t) => t.id === "b");
    if (!tabB) throw new Error("Tab b is missing from the test state");
    expect(tabActions(tabB, s).map((a) => a.id)).not.toContain(CLOSE_GROUP_ACTION);
  });

  it("has no row for a private tab or an agent tab, even when its group is in the set", () => {
    const s = trip();
    const odd = { ...s, tabs: s.tabs.map((t) => (t.id === "b" ? { ...t, private: true } : t.id === "c" ? { ...t, agent: true } : t)) };
    expect(ids(odd, "b", can)).not.toContain(CLOSE_GROUP_ACTION);
    expect(ids(odd, "c", can)).not.toContain(CLOSE_GROUP_ACTION);
  });

  it("refreshes a sibling's menu when the shell's set changes, and keeps the entry when nothing changed (the entry cache)", () => {
    const s = trip();
    const first = entryOf(s, "b", can);
    expect(first.actions?.map((a) => a.id)).toContain(CLOSE_GROUP_ACTION);
    // Nothing changed: the same entry comes back.
    expect(buildEntries(s, { now: 5000, closeGroups: new Set(["g1"]) }).find((e) => e.id === "b")).toBe(first);
    // The other tab closed, so the group is no longer worth closing whole: the tab that did not change loses the row.
    const left = r(s, { type: "close", id: "c" });
    expect(left.tabs.find((t) => t.id === "b")).toBe(s.tabs.find((t) => t.id === "b"));
    const after = entryOf(left, "b", new Set());
    expect(after).not.toBe(first);
    expect(after.actions?.map((a) => a.id)).not.toContain(CLOSE_GROUP_ACTION);
    // Another tab joins: the row comes back.
    const joined = open(left, "d", { group: "g1" });
    expect(buildEntries(joined, { now: 5000, closeGroups: can }).find((e) => e.id === "b")?.actions?.map((a) => a.id)).toContain(CLOSE_GROUP_ACTION);
  });

  it("plans one closeGroup effect with the tab's group and no tab actions", () => {
    expect(plan(trip(), "b", CLOSE_GROUP_ACTION)).toEqual({ actions: [], effects: [{ kind: "closeGroup", id: "b", groupId: "g1" }] });
  });

  it("refuses a private tab, an agent tab and a tab with no group in plain words", () => {
    const s = trip();
    const odd = { ...s, tabs: s.tabs.map((t) => (t.id === "b" ? { ...t, private: true } : t.id === "c" ? { ...t, agent: true } : t)) };
    expect(() => plan(odd, "b", CLOSE_GROUP_ACTION)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "Private tabs can't be closed as a group." }),
    );
    expect(() => plan(odd, "c", CLOSE_GROUP_ACTION)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "Agent tabs can't be closed as a group." }),
    );
    expect(() => plan(s, "a", CLOSE_GROUP_ACTION)).toThrowError(
      expect.objectContaining({ code: "conflict", message: "This tab isn't in a group." }),
    );
  });
});

describe("Bookmark this group and Bookmark all tabs (tab menu)", () => {
  const tab = (s: TabsState, id: string) => {
    const found = s.tabs.find((t) => t.id === id);
    if (!found) throw new Error(`No tab ${id} in the test state`);
    return found;
  };
  const rows = (s: TabsState, id: string) => tabActions(tab(s, id), s).filter((a) => a.id === BOOKMARK_TABS_GROUP || a.id === BOOKMARK_TABS_WINDOW);
  const plan = (s: TabsState, id: string, action: string) => planCommand(s, "sidebar.action", { id, action }, env);
  /** a, b, c and d on the web; b and c in the group g1. */
  const trip = () => {
    let s = open(open(open(open(emptyTabs(), "a"), "b"), "c"), "d");
    s = r(s, { type: "createGroup", id: "g1", name: "Trip", tabId: "b" });
    return r(s, { type: "setGroup", id: "c", group: "g1" });
  };

  it("offers one row: the group for a grouped tab, all tabs for an ungrouped one", () => {
    const s = trip();
    expect(rows(s, "b")).toEqual([{ id: BOOKMARK_TABS_GROUP, label: "Bookmark this group" }]);
    expect(rows(s, "a")).toEqual([{ id: BOOKMARK_TABS_WINDOW, label: "Bookmark all tabs" }]);
  });

  it("offers nothing on a private or agent tab, or when there is only one page", () => {
    let s = open(emptyTabs(), "a");
    expect(rows(s, "a")).toEqual([]);
    s = open(open(s, "b", { private: true }), "c", { agent: true, activate: false });
    expect(rows(s, "b")).toEqual([]);
    expect(rows(s, "c")).toEqual([]);
  });

  it("plans a bookmarkTabs effect that carries only the tab and the group, never addresses", () => {
    const s = trip();
    expect(plan(s, "b", BOOKMARK_TABS_GROUP)).toEqual({ actions: [], effects: [{ kind: "bookmarkTabs", id: "b", groupId: "g1" }] });
    expect(plan(s, "a", BOOKMARK_TABS_WINDOW)).toEqual({ actions: [], effects: [{ kind: "bookmarkTabs", id: "a" }] });
  });

  it("refuses a private or agent tab, an ungrouped tab for the group row, and a lone page", () => {
    let s = trip();
    expect(() => plan(s, "a", BOOKMARK_TABS_GROUP)).toThrowError(expect.objectContaining({ code: "conflict", message: "This tab isn't in a group." }));
    s = open(s, "p", { private: true });
    expect(() => plan(s, "p", BOOKMARK_TABS_WINDOW)).toThrowError(expect.objectContaining({ code: "conflict" }));
    const alone = open(emptyTabs(), "a");
    expect(() => plan(alone, "a", BOOKMARK_TABS_WINDOW)).toThrowError(expect.objectContaining({ code: "conflict", message: "There are no other pages to bookmark." }));
  });

  it("is dropped before the copy rows when the menu is too long", () => {
    const filler = Array.from({ length: MAX_ACTIONS }, (_, i) => ({ id: `row:${i}`, label: `R${i}` }));
    const fit = fitActions([...filler, { id: BOOKMARK_TABS_WINDOW, label: "Bookmark all tabs" }, { id: "close", label: "Close tab" }]);
    expect(fit.map((a) => a.id)).not.toContain(BOOKMARK_TABS_WINDOW);
    expect(fit).toHaveLength(MAX_ACTIONS);
  });
});

describe("Ungroup (tab menu action, used by the group header menu)", () => {
  const trip = () => {
    const s = open(open(open(emptyTabs(), "a"), "b"), "c");
    return r(r(s, { type: "createGroup", id: "g1", name: "Trip", tabId: "b" }), { type: "setGroup", id: "c", group: "g1" });
  };
  const plan = (s: TabsState, id: string) => planCommand(s, "sidebar.action", { id, action: UNGROUP_ACTION }, env);
  const ids = (s: TabsState, id: string) => (buildEntries(s, { now: 5000 }).find((e) => e.id === id)?.actions ?? []).map((a) => a.id);

  it("is offered beside Rename group… on a grouped tab, and not on a loose one", () => {
    const s = trip();
    expect(ids(s, "b")).toContain(UNGROUP_ACTION);
    expect(ids(s, "b").indexOf(UNGROUP_ACTION)).toBe(ids(s, "b").indexOf("renameGroup") + 1);
    expect(ids(s, "a")).not.toContain(UNGROUP_ACTION);
  });

  it("removes the group by id and says how many tabs were let go, without touching the tabs", () => {
    expect(plan(trip(), "b")).toEqual({
      actions: [{ type: "removeGroup", id: "g1" }],
      effects: [{ kind: "ungrouped", id: "b", name: "Trip", count: 2 }],
    });
    const after = r(trip(), { type: "removeGroup", id: "g1" });
    expect(after.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(after.tabs.every((t) => !t.group)).toBe(true);
  });

  it("refuses while an agent controls a member of the group", () => {
    const s = trip();
    const busy = { ...s, tabs: s.tabs.map((t) => (t.id === "c" ? { ...t, agent: true } : t)) } as TabsState;
    expect(() => plan(busy, "b")).toThrowError(expect.objectContaining({ code: "conflict" }));
  });

  it("refuses for a tab that is not in a group", () => {
    expect(() => plan(trip(), "a")).toThrowError(expect.objectContaining({ code: "conflict" }));
  });
});

describe("Share group with the team (tab action, used by the group header menu)", () => {
  const trip = () => r(open(open(emptyTabs(), "a"), "b"), { type: "createGroup", id: "g1", name: "Trip", tabId: "b" });
  const row = (id: string, shareGroups?: ReadonlyMap<string, string>) => buildEntries(trip(), { now: 5000, shareGroups }).find((e) => e.id === id)?.actions?.find((a) => a.id === SHARE_GROUP_ACTION);

  it("is offered in its own words on the tabs of a group that has something to share", () => {
    const can = new Map([["g1", "Share 2 more with the team…"]]);
    expect(row("b", can)?.label).toBe("Share 2 more with the team…");
    expect(row("a", can)).toBeUndefined();
    expect(row("b")).toBeUndefined();
  });

  it("brings the tab forward and asks about the group, and changes nothing by itself", () => {
    expect(planCommand(trip(), "sidebar.action", { id: "b", action: SHARE_GROUP_ACTION }, env)).toEqual({ actions: [], effects: [{ kind: "activate", id: "b" }, { kind: "shareGroup", id: "b", groupId: "g1" }] });
    expect(() => planCommand(trip(), "sidebar.action", { id: "a", action: SHARE_GROUP_ACTION }, env)).toThrowError(expect.objectContaining({ code: "conflict" }));
  });
});

describe("a sharing tab", () => {
  const tabs = { tabs: [{ id: "a", url: "https://a.example/", title: "A", private: false, agent: false, lastActive: 1 }], groups: [], activeId: "a", rev: 0 } as never;
  const stateOf = (env: Record<string, unknown>) => buildEntries(tabs, { now: 1000, ...env } as never)[0]?.state;

  it("carries state.sharing from the local set and from the holder's record, and drops it when neither says so", () => {
    expect(stateOf({ sharing: new Set(["a"]) })?.sharing).toBe(true);
    expect(stateOf({ owners: { a: { instance: "pane-b", sharing: true } } })?.sharing).toBe(true);
    expect(stateOf({ owners: { a: { instance: "pane-b", sharing: false } }, sharing: new Set(["a"]) })?.sharing).toBeUndefined();
    expect(stateOf({})?.sharing).toBeUndefined();
  });

  it("is not hidden by a mute, unlike sound", () => {
    const muted = { tabs: [{ id: "a", url: "https://a.example/", title: "A", private: false, agent: false, lastActive: 1, muted: true }], groups: [], activeId: "a", rev: 0 } as never;
    expect(buildEntries(muted, { now: 1000, sharing: new Set(["a"]) } as never)[0]?.state?.sharing).toBe(true);
  });
});

describe("pinned tile accent", () => {
  const pinned = (...ids: string[]) => ids.reduce((s, id) => r(open(s, id), { type: "pin", id, pinned: true } as TabAction), emptyTabs());
  const accent = (s: TabsState, accents: Record<string, string> | undefined, id = "a") => buildEntries(s, { now: 5000, accents }).find((e) => e.id === id)?.accent;

  it("gives a pinned web tab the colour its page gave", () => {
    expect(accent(pinned("a"), { a: "#2f6fe4" })).toBe("#2f6fe4");
  });

  it("gives an unpinned tab none, even when the env names a colour for it", () => {
    expect(accent(open(emptyTabs(), "a"), { a: "#2f6fe4" })).toBeUndefined();
  });

  it("gives a private or agent pinned tab none", () => {
    const priv = r(open(emptyTabs(), "a", { private: true }), { type: "pin", id: "a", pinned: true } as TabAction);
    expect(accent(priv, { a: "#2f6fe4" })).toBeUndefined();
    const agent = open(pinned("p"), "a", { agent: true });
    expect(agent.tabs.find((t) => t.id === "a")?.pinned).toBe(false);
    expect(accent(agent, { a: "#2f6fe4" })).toBeUndefined();
  });

  it("sends nothing for a pinned tab with no colour or an invalid one", () => {
    expect(accent(pinned("a"), undefined)).toBeUndefined();
    expect(accent(pinned("a"), {})).toBeUndefined();
    expect(accent(pinned("a"), { a: "url(x)" })).toBeUndefined();
    expect(accent(pinned("a"), { a: "rgba(1, 2, 3, 0.5)" })).toBeUndefined();
  });

  it("keeps the entry the same object for the same colour, so the diff finds no change", () => {
    const s = pinned("a", "b");
    const first = buildEntries(s, { now: 5000, accents: { a: "#2f6fe4" } });
    const again = buildEntries(s, { now: 6000, accents: { a: "#2f6fe4" } });
    expect(again[0]).toBe(first[0]);
    const sent = diffEntries(new Map(), first).json;
    expect(diffEntries(sent, again).upsert).toEqual([]);
  });

  it("sends one changed entry when the colour changes, and drops the field when it goes", () => {
    const s = pinned("a", "b");
    const first = buildEntries(s, { now: 5000, accents: { a: "#2f6fe4" } });
    const sent = diffEntries(new Map(), first).json;
    const changed = buildEntries(s, { now: 5000, accents: { a: "#e4572f" } });
    const d = diffEntries(sent, changed);
    expect(d.upsert.map((e) => [e.id, e.accent])).toEqual([["a", "#e4572f"]]);
    expect(JSON.parse(d.json.get("a")?.body ?? "{}").accent).toBe("#e4572f");
    const gone = diffEntries(d.json, buildEntries(s, { now: 5000 }));
    expect(gone.upsert.map((e) => [e.id, e.accent])).toEqual([["a", undefined]]);
    expect(JSON.parse(gone.json.get("a")?.body ?? "{}")).not.toHaveProperty("accent");
  });

  it("carries the colour in the body that is sent, also when the tab has a thumbnail", () => {
    const s = pinned("a");
    const e = buildEntries(s, { now: 5000, accents: { a: "#2f6fe4" }, thumbs: { a: "data:image/jpeg;base64,xx" } }).at(0) as ReturnType<typeof buildEntries>[number];
    expect(e.accent).toBe("#2f6fe4");
    expect(JSON.parse(diffEntries(new Map(), [e]).json.get("a")?.body ?? "{}").accent).toBe("#2f6fe4");
  });
});
