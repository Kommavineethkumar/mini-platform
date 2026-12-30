import { describe, expect, it } from "vitest";
import { dayOf } from "@mini/types/snoozeRepeat";
import worker from "./worker";
import { KV, type BookmarksState, type HistoryEntry, type TabsState } from "./core/types";
import { restoreTabs } from "./core/tabs";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

function ctx(initial: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(initial));
  return {
    kv,
    cap: async (capability: string, op: string, args: any) => {
      expect(capability).toBe("storage.kv");
      if (op === "get") return { value: kv.get(args.key) ?? null };
      if (op === "set") { kv.set(args.key, JSON.parse(JSON.stringify(args.value))); return {}; }
      if (op === "delete") { kv.delete(args.key); return {}; }
      if (op === "compareExchange") {
        const expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(kv.get(args.key)) !== JSON.stringify(expected)) return { swapped: false };
        kv.set(args.key, structuredClone(args.replacement.value));
        return { swapped: true };
      }
      throw new Error(`unexpected op ${op}`);
    },
  };
}

const tabsState: TabsState = {
  rev: 3, activeId: "a",
  groups: [{ id: "g1", name: "Research", color: "#000", collapsed: false }],
  tabs: [
    { id: "a", url: "https://a.example/", title: "A", group: "g1", pinned: false, private: false, agent: false, lastActive: 5 },
    { id: "p", url: "https://secret.example/", title: "Secret", group: null, pinned: false, private: true, agent: false, lastActive: 6 },
    { id: "ag", url: "https://b.example/", title: "B", group: null, pinned: false, private: false, agent: true, control: "agent", lastActive: 7 },
  ],
};

describe("browser.tabs.list.v1", () => {
  it("lists tabs without private ones, with group names", async () => {
    const out = await worker["browser.tabs.list.v1"]({}, ctx({ [KV.tabs]: tabsState }));
    expect(out.tabs.map((t) => t.id)).toEqual(["a", "ag"]);
    expect(out.tabs[0]).toMatchObject({ group: "Research", active: true });
    expect(JSON.stringify(out)).not.toContain("secret.example");
  });
  it("is empty with nothing stored", async () => {
    expect(await worker["browser.tabs.list.v1"]({}, ctx())).toEqual({ tabs: [] });
  });
  it("gives every tab a group key: the name, or null when ungrouped or the group is gone", async () => {
    const state: TabsState = {
      ...tabsState,
      tabs: [
        ...tabsState.tabs,
        { id: "lost", url: "https://c.example/", title: "C", group: "gone", pinned: false, private: false, agent: false, lastActive: 8 },
        { id: "z", url: "https://d.example/", title: "D", group: "g1", pinned: false, private: false, agent: false, lastActive: 9, snoozedUntil: 10 },
      ],
    };
    const out = await worker["browser.tabs.list.v1"]({}, ctx({ [KV.tabs]: state }));
    expect(Object.fromEntries(out.tabs.map((t) => [t.id, t.group]))).toEqual({ a: "Research", ag: null, lost: null, z: "Research" });
    expect(out.tabs.every((t) => "group" in t)).toBe(true);
  });
  it("documents the group key in the manifest's output schema", async () => {
    const { default: manifest } = await import("../manifest.json");
    const action = manifest.actions.find((a: { id: string }) => a.id === "browser.tabs.list.v1") as { output: { properties: { tabs: { items: { properties: Record<string, unknown> } } } } };
    expect(Object.keys(action.output.properties.tabs.items.properties)).toEqual(expect.arrayContaining(["id", "title", "group"]));
  });
});

describe("browser.tabs.export.v1", () => {
  const marks: BookmarksState = {
    folders: [],
    items: [
      { id: "m1", url: "https://kept.example/", title: "Kept", folder: null, addedAt: 1 },
      { id: "m2", url: "https://hidden.example/", title: "Hidden", folder: null, addedAt: 2, private: true },
    ],
  } as BookmarksState;
  const stored = () => ctx({ [KV.tabs]: tabsState, [KV.bookmarks]: marks });
  const person = { actor: { kind: "user" } } as const;
  /** About 50,000 characters of Markdown: over the agent budget (20,000), well under the person's (200,000). */
  const bulky = () => ctx({
    [KV.tabs]: {
      rev: 1, activeId: null, groups: [],
      tabs: Array.from({ length: 400 }, (_, i) => ({
        id: `t${i}`, url: `https://bulk.example/page-${i}`, title: `Long page title number ${i} ${"word ".repeat(18)}`,
        group: null, pinned: false, private: false, agent: false, lastActive: i,
      })),
    } as TabsState,
  });

  it("exports open tabs and bookmarks, never private or agent tabs", async () => {
    const out = await worker["browser.tabs.export.v1"]({}, { ...stored(), ...person });
    expect(out).toMatchObject({ tabs: 1, bookmarks: 2, cut: 0 });
    expect(out.markdown).toContain("(https://a.example/)");
    expect(out.markdown).toContain("(https://kept.example/)");
    expect(out.markdown).not.toContain("secret.example");
    expect(out.markdown).not.toContain("b.example");
  });
  const overflowKey = `${KV.tabs}.shard.1`;
  const overflowTab = { ...must(tabsState.tabs[0], "first tab"), id: "overflow", title: "Overflow research", url: "https://overflow.example/reading" };

  it("includes open tabs from overflow in the Markdown export's saved groups", async () => {
    const c = ctx({
      [KV.tabs]: { ...tabsState, shards: 1 },
      [overflowKey]: { tabs: [overflowTab], groups: [], activeId: null, rev: 2 },
      [KV.bookmarks]: marks,
    });
    const reads: string[] = [];
    const cap: typeof c.cap = async (capability, op, args) => {
      expect(op).toBe("get");
      reads.push(args.key);
      return c.cap(capability, op, args);
    };
    const out = await worker["browser.tabs.export.v1"]({}, { ...c, ...person, cap });
    expect(out).toMatchObject({ tabs: 2, bookmarks: 2, cut: 0 });
    expect(out.markdown).toContain("## Research\n\n- [A](https://a.example/)\n- [Overflow research](https://overflow.example/reading)");
    expect(reads.sort()).toEqual([KV.tabs, overflowKey, KV.bookmarks].sort());
  });

  it.each(["missing", "malformed", "overlapping", "refused"] as const)("does not claim a complete Markdown export when a declared shard is %s", async problem => {
    const c = ctx({
      [KV.tabs]: { ...tabsState, shards: 1 },
      ...(problem === "missing" ? {} : { [overflowKey]: { tabs: problem === "malformed" ? [overflowTab, null] : problem === "overlapping" ? [tabsState.tabs[0]] : [overflowTab] } }),
      [KV.bookmarks]: marks,
    });
    const cap: typeof c.cap = (capability, op, args) => {
      expect(op).toBe("get");
      if (problem === "refused" && args.key === overflowKey) return Promise.reject(new Error("Fixture read unavailable"));
      return c.cap(capability, op, args);
    };
    await expect(worker["browser.tabs.export.v1"]({}, { ...c, ...person, cap })).rejects.toThrow("Couldn’t read all saved tabs for export.");
  });

  it("leaves a bookmark made in a private tab out for the agent", async () => {
    const out = await worker["browser.tabs.export.v1"]({}, stored());
    expect(out).toMatchObject({ tabs: 1, bookmarks: 1 });
    expect(out.markdown).not.toContain("hidden.example");
  });
  it("treats a user call made inside an agent run as the agent: no private bookmark, smaller budget", async () => {
    const out = await worker["browser.tabs.export.v1"]({}, { ...stored(), actor: { kind: "user" }, task: "run-1" });
    expect(out.bookmarks).toBe(1);
    expect(out.markdown).not.toContain("hidden.example");
    const big = await worker["browser.tabs.export.v1"]({}, { ...bulky(), actor: { kind: "user" }, task: "run-1" });
    expect(big.cut).toBeGreaterThan(0);
    expect(big.markdown.length).toBeLessThanOrEqual(20_000);
  });
  it("gives the person the large budget and a caller with no actor the small one", async () => {
    const mine = await worker["browser.tabs.export.v1"]({}, { ...bulky(), ...person });
    expect(mine.cut).toBe(0);
    expect(mine.tabs).toBe(400);
    expect(mine.markdown.length).toBeGreaterThan(20_000);
    const agent = await worker["browser.tabs.export.v1"]({}, bulky());
    expect(agent.cut).toBeGreaterThan(0);
    expect(agent.markdown.length).toBeLessThanOrEqual(20_000);
  });
  it("says there is nothing to list with nothing stored", async () => {
    expect(await worker["browser.tabs.export.v1"]({}, ctx())).toMatchObject({ tabs: 0, bookmarks: 0, cut: 0 });
  });
  it("does not change what is stored", async () => {
    const c = stored();
    const before = JSON.stringify([...c.kv]);
    await worker["browser.tabs.export.v1"]({}, c);
    expect(JSON.stringify([...c.kv])).toBe(before);
  });
});

describe("browser.history.search.v1", () => {
  const history: HistoryEntry[] = Array.from({ length: 60 }, (_, i) => ({ url: `https://s.example/p${i}`, title: i % 2 ? "Odd page" : "Even page", visitedAt: i, by: i % 5 === 0 ? "agent" : "you" }));
  it("searches newest first and honours limit", async () => {
    const out = await worker["browser.history.search.v1"]({ q: "even", limit: 3 }, ctx({ [KV.history]: history }));
    expect(out.entries.map((e) => e.visitedAt)).toEqual([58, 56, 54]);
  });
  it("defaults the limit and caps it", async () => {
    expect((await worker["browser.history.search.v1"]({}, ctx({ [KV.history]: history }))).entries).toHaveLength(25);
    expect((await worker["browser.history.search.v1"]({ limit: 9999 }, ctx({ [KV.history]: history }))).entries).toHaveLength(60);
  });
  it("since and until narrow the answer", async () => {
    const out = await worker["browser.history.search.v1"]({ since: 10, until: 14 }, ctx({ [KV.history]: history }));
    expect(out.entries.map((e) => e.visitedAt)).toEqual([14, 13, 12, 11, 10]);
  });
  it("a window works together with q and limit", async () => {
    const out = await worker["browser.history.search.v1"]({ q: "even", since: 10, until: 20, limit: 2 }, ctx({ [KV.history]: history }));
    expect(out.entries.map((e) => e.visitedAt)).toEqual([20, 18]);
  });
  it("null since/until are treated as not given", async () => {
    const out = await worker["browser.history.search.v1"]({ q: "even", limit: 3, since: null, until: null }, ctx({ [KV.history]: history }));
    expect(out.entries.map((e) => e.visitedAt)).toEqual([58, 56, 54]);
  });
  it.each([["since", "yesterday"], ["since", -1], ["since", NaN], ["since", Infinity], ["until", "tomorrow"], ["until", -5], ["until", NaN], ["until", Infinity]])(
    "rejects %s = %s with invalid_input",
    async (field, value) => {
      const c = ctx({ [KV.history]: history });
      const err = await worker["browser.history.search.v1"]({ [field]: value }, c).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "invalid_input" });
      expect((err as Error).message).toContain(field);
    },
  );
  it("rejects since later than until with invalid_input and a plain sentence", async () => {
    const err = await worker["browser.history.search.v1"]({ since: 20, until: 10 }, ctx({ [KV.history]: history })).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "invalid_input" });
    expect((err as Error).message).toBe("since must not be later than until.");
  });
  it("visits outside the window stay out of the answer, whatever their address", async () => {
    const outside: HistoryEntry[] = [
      { url: "https://secret.example/before", title: "Before the window", visitedAt: 5, by: "you" },
      { url: "https://secret.example/after", title: "After the window", visitedAt: 5000, by: "you" },
    ];
    const stored = { [KV.history]: [...history, ...outside] };
    const windowed = await worker["browser.history.search.v1"]({ since: 10, until: 14, limit: 200 }, ctx(stored));
    expect(windowed.entries.map((e) => e.visitedAt)).toEqual([14, 13, 12, 11, 10]);
    expect(JSON.stringify(windowed)).not.toContain("secret.example");
    // Without the window the same rows do come back, so the check above is about the window.
    const open = await worker["browser.history.search.v1"]({ limit: 200 }, ctx(stored));
    expect(JSON.stringify(open)).toContain("secret.example/after");
    expect(open.entries).toHaveLength(62);
  });
});

describe("bookmarks", () => {
  it("adds, dedupes and files into a folder (created on demand)", async () => {
    const c = ctx();
    const a = await worker["browser.bookmark.add.v1"]({ url: "example.com/docs", title: "Docs", folder: "Research" }, c);
    expect(a.created).toBe(true);
    const again = await worker["browser.bookmark.add.v1"]({ url: "https://example.com/docs", title: "Docs v2" }, c);
    expect(again).toMatchObject({ id: a.id, created: false });
    const list = await worker["browser.bookmarks.list.v1"]({}, c);
    expect(list.folders).toEqual(["Research"]);
    expect(list.bookmarks).toHaveLength(1);
    expect(list.bookmarks[0]).toMatchObject({ title: "Docs v2", folder: "Research", url: "https://example.com/docs" });
    const stored = c.kv.get(KV.bookmarks) as BookmarksState;
    expect(must(stored.items[0], "first item").folder).toBe(must(stored.folders[0], "first folder").id);
  });
  it("lists only the bookmarks with given addresses, in their order, and one made in a private tab only to the person", async () => {
    const item = (id: string, more = {}) => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), folder: null, addedAt: 1, ...more });
    const saved = { [KV.bookmarks]: { folders: [], items: [item("a"), item("b"), item("c", { private: true })] } };
    const list = (urls: unknown) => worker["browser.bookmarks.list.v1"]({ urls }, ctx(saved));
    const got = await list(["https://b.example/", "https://a.example/", "https://b.example/", "https://c.example/", "https://gone.example/"]);
    expect(got.bookmarks.map((x) => x.id)).toEqual(["b", "a"]);
    expect(got.text).toContain("[B](https://b.example/)");
    expect((await list([])).count).toBe(0);
    for (const bad of ["https://a.example/", [1], Array(201).fill("https://a.example/")]) await expect(list(bad)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("rejects non-web URLs with invalid_input", async () => {
    await expect(worker["browser.bookmark.add.v1"]({ url: "javascript:alert(1)" }, ctx())).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["browser.bookmark.add.v1"]({}, ctx())).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("browser.snooze.wake.v1", () => {
  function wctx(initial: Record<string, unknown>, held: unknown[] = []) {
    const storage = ctx(initial);
    const calls: { cap: string; op: string; args: any }[] = [];
    return {
      kv: storage.kv, calls,
      cap: async (cap: string, op: string, args: any) => {
        calls.push({ cap, op, args });
        if (cap === "storage.kv") return storage.cap(cap, op, args);
        if (cap === "shell.sidebar" && op === "list") return { entries: held };
        return {};
      },
    };
  }
  const base = (until: number | null, until2: number | null = null): TabsState => ({
    rev: 1, activeId: "a", groups: [],
    tabs: [
      { id: "a", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: false, lastActive: 1 },
      { id: "s", url: "https://s.example/", title: "Slow read", group: null, pinned: false, private: false, agent: false, lastActive: 2, snoozedUntil: until },
      { id: "t", url: "https://t.example/", title: "Later", group: null, pinned: false, private: false, agent: false, lastActive: 3, snoozedUntil: until2 },
    ],
  });

  it.each([0, 499, 500])("wakes a large batch without exceeding the host limit with %i existing rows", async count => {
    const state = base(1);
    const example = state.tabs[1];
    if (!example) throw new Error("Missing snoozed fixture");
    state.tabs = Array.from({ length: 2000 }, (_, i) => ({ ...example, id: `s${i}` }));
    state.activeId = null;
    const held = Array.from({ length: count }, (_, i) => ({
      id: i === 0 ? "s1999" : `existing${i}`, kind: "tab", title: "Held", snoozedUntil: 1,
    }));
    const c = wctx({ [KV.tabs]: state }, held);
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 2000 });
    const entries = c.calls.find(x => x.cap === "shell.sidebar" && x.op === "upsert")?.args.entries;
    const ids = entries.map((e: { id: string }) => e.id);
    expect(new Set([...held.map(e => e.id), ...ids]).size).toBe(500);
    if (count) expect(ids).toContain("s1999");
    expect((c.kv.get(KV.tabs) as TabsState).tabs.every(t => !t.snoozedUntil)).toBe(true);
  });

  it("brings due tabs back with no Browser view open: tab list, sidebar entry and a toast", async () => {
    const c = wctx({ [KV.tabs]: base(Date.now() - 1000, Date.now() + 3_600_000) }, [{ id: "s", kind: "tab", title: "Slow read", icon: "data:image/png;base64,REAL", snoozedUntil: 1 }]);
    const out = await worker["browser.snooze.wake.v1"]({}, c);
    expect(out).toEqual({ woken: 1 });
    const saved = c.kv.get(KV.tabs) as TabsState, back = must(restoreTabs(saved, "shared").tabs.find((t) => t.id === "s"), "tab s");
    expect(back.snoozedUntil).toBeNull();
    expect(back.backAt).toBe(back.lastActive); // what the next view goes by, to name it on the new tab page
    expect(must(saved.tabs.find((t) => t.id === "t"), "tab t").snoozedUntil).toBeGreaterThan(Date.now());
    const up = must(c.calls.find((x) => x.cap === "shell.sidebar" && x.op === "upsert"), "sidebar upsert");
    expect(up.args.entries[0]).toMatchObject({ id: "s", icon: "data:image/png;base64,REAL" });
    expect(up.args.entries[0].snoozedUntil).toBeUndefined();
    expect(must(c.calls.find((x) => x.cap === "notify"), "notify call").args.text).toBe("Slow read is back");
    expect(c.calls.some((x) => x.cap === "schedule" && x.op === "remove")).toBe(false); // another tab is still snoozed
  });

  it("says once that several are back, and leaves a page that repeats open with its rule", async () => {
    const s = base(Date.now() - 1000, Date.now() - 1000);
    const slow = must(s.tabs[1], "slow tab");
    slow.snoozeRepeat = { at: "09:00", days: [1, 2, 3, 4, 5] };
    const c = wctx({ [KV.tabs]: s });
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 2 });
    expect(c.calls.filter((x) => x.cap === "notify").map((x) => x.args.text)).toEqual(["Slow read and 1 more tab are back"]);
    expect((c.kv.get(KV.tabs) as TabsState).tabs.find((t) => t.id === "s")).toMatchObject({ snoozedUntil: null, snoozeRepeat: { at: "09:00", days: [1, 2, 3, 4, 5] } });
    // An open page needs no clock: its next time starts when it is closed.
    expect(c.calls.find((x) => x.cap === "schedule")).toMatchObject({ op: "remove" });
  });

  it("does not restore or announce a snoozed tab a view closed during the wake", async () => {
    const initial = base(Date.now() - 1000);
    const c = wctx({ [KV.tabs]: initial });
    const cap = c.cap;
    let closed = false;
    c.cap = async (capability, op, args) => {
      if (!closed && capability === "storage.kv" && args.key === KV.tabs && op !== "get") {
        c.kv.set(KV.tabs, { ...initial, rev: initial.rev + 1, tabs: initial.tabs.filter((t) => t.id !== "s") });
        closed = true;
      }
      return cap(capability, op, args);
    };
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 0, nothingToDo: true });
    expect((c.kv.get(KV.tabs) as TabsState).tabs.map((t) => t.id)).toEqual(["a", "t"]);
    expect(c.calls.filter((x) => x.cap === "shell.sidebar" || x.cap === "notify")).toEqual([]);
  });

  it("removes its own schedule once nothing is snoozed; does nothing when nothing is due", async () => {
    const c = wctx({ [KV.tabs]: base(Date.now() - 1000) });
    await worker["browser.snooze.wake.v1"]({}, c);
    expect(c.calls.find((x) => x.cap === "schedule")).toMatchObject({ op: "remove", args: { id: "snooze.wake" } });
    const idle = wctx({ [KV.tabs]: base(Date.now() + 9e6) });
    expect(await worker["browser.snooze.wake.v1"]({}, idle)).toEqual({ woken: 0, nothingToDo: true });
    expect(idle.calls.filter((x) => x.cap !== "storage.kv")).toEqual([]);
  });

  it("keeps the wake schedule when a tab is snoozed during schedule cleanup", async () => {
    const c = wctx({ [KV.tabs]: base(null) });
    const cap = c.cap;
    let scheduled = true;
    const until = Date.now() + 3_600_000;
    c.cap = async (capability, op, args) => {
      if (capability === "schedule" && op === "remove") {
        const concurrentSnooze = base(until);
        c.kv.set(KV.tabs, concurrentSnooze);
        scheduled = false;
      }
      if (capability === "schedule" && op === "set") scheduled = true;
      return cap(capability, op, args);
    };
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 0, nothingToDo: true });
    expect((c.kv.get(KV.tabs) as TabsState).tabs.find(t => t.id === "s")?.snoozedUntil).toBe(until);
    expect(scheduled).toBe(true);
    expect(c.calls.at(-1)).toMatchObject({ cap: "schedule", op: "set", args: { id: "snooze.wake", action: "browser.snooze.wake.v1" } });
  });

  it("opens a set of pages at its time with no Browser view open, says so once, and keeps its clock", async () => {
    const s = base(null), now = new Date();
    const at = new Date(now.getTime() - 60_000), hm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    s.sets = [{ id: "g1", name: "Morning", color: "#2f6fe4", when: { at: hm }, day: dayOf(at.getTime()), pages: [{ id: "n", url: "https://news.example/", title: "News" }, { id: "w", url: "https://weather.example/", title: "Weather" }] }];
    const c = wctx({ [KV.tabs]: s });
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 2 });
    const saved = c.kv.get(KV.tabs) as TabsState;
    expect(saved.activeId).toBe("a");
    expect(saved.tabs.filter((t) => t.group === "g1").map((t) => t.id)).toEqual(["n", "w"]);
    expect(must(c.calls.find((x) => x.cap === "shell.sidebar" && x.op === "upsert"), "sidebar upsert").args.entries.map((e: { id: string; group?: { title: string } }) => [e.id, e.group?.title])).toEqual([["n", "Morning"], ["w", "Morning"]]);
    expect(c.calls.filter((x) => x.cap === "notify").map((x) => x.args.text)).toEqual(["Morning is ready: 2 pages"]);
    expect(c.calls.some((x) => x.cap === "schedule")).toBe(false); // it opens again tomorrow
    const again = c.calls.length;
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 0, nothingToDo: true });
    expect(c.calls.slice(again).filter((x) => x.cap !== "storage.kv")).toEqual([]);
  });

  it("never touches private tabs (their list is not the worker's to read)", async () => {
    const s = base(null); s.tabs.push({ id: "p", url: "https://p.example/", title: "P", group: null, pinned: false, private: true, agent: false, lastActive: 4, snoozedUntil: Date.now() - 5 });
    const c = wctx({ [KV.tabs]: s });
    expect((await worker["browser.snooze.wake.v1"]({}, c)).woken).toBe(0);
  });
});

describe("browser.page.snooze.v1", () => {
  const person = { actor: { kind: "user" } } as const;
  function sctx(initial: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    const storage = ctx(initial), calls: { cap: string; op: string; args: Record<string, unknown> }[] = [];
    return {
      ...person, ...extra, kv: storage.kv, calls,
      cap: async (cap: string, op: string, args: Record<string, unknown>) => {
        if (cap === "storage.kv") return storage.cap(cap, op, args);
        calls.push({ cap, op, args });
        return cap === "shell.sidebar" && op === "list" ? { entries: [] } : {};
      },
    };
  }
  const url = "https://example.com/plans", later = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const saved = (c: { kv: Map<string, unknown> }) => (c.kv.get(KV.tabs) as TabsState).tabs;

  it("puts the page away with no Browser open: the tab list, the sidebar and the clock that brings it back", async () => {
    const c = sctx({ [KV.tabs]: tabsState }), until = later(3);
    const out = await worker["browser.page.snooze.v1"]({ url, until }, c);
    expect(out).toMatchObject({ url, until, created: true, undo: { action: "browser.page.snooze.undo.v1", input: { tabId: out.tabId, until } } });
    expect(must(saved(c).find((t) => t.id === out.tabId))).toMatchObject({ url, private: false, agent: false, snoozedUntil: Date.parse(until) });
    expect((c.kv.get(KV.tabs) as TabsState).activeId).toBe("a");
    expect(c.calls).toContainEqual({ cap: "schedule", op: "set", args: expect.objectContaining({ id: "snooze.wake", action: "browser.snooze.wake.v1" }) });
    expect(must(c.calls.find((x) => x.op === "upsert")).args.entries).toEqual([expect.objectContaining({ id: out.tabId, snoozedUntil: Date.parse(until) })]);
  });
  it("works before the Browser was ever opened, and the wake brings the page back", async () => {
    const c = sctx();
    const { tabId } = await worker["browser.page.snooze.v1"]({ url, until: later(1) }, c);
    const s = c.kv.get(KV.tabs) as TabsState;
    c.kv.set(KV.tabs, { ...s, tabs: s.tabs.map((t) => ({ ...t, snoozedUntil: 1 })) });
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toEqual({ woken: 1 });
    expect(must(saved(c).find((t) => t.id === tabId)).snoozedUntil).toBeNull();
  });
  it("keeps one of a page: a second snooze moves its time, and the undo puts the first back", async () => {
    const c = sctx(), first = later(1), second = later(5);
    const a = await worker["browser.page.snooze.v1"]({ url, until: first }, c), b = await worker["browser.page.snooze.v1"]({ url, until: second }, c);
    expect(b).toMatchObject({ tabId: a.tabId, created: false });
    expect(await worker["browser.page.snooze.undo.v1"](b.undo.input, c)).toMatchObject({ undone: true });
    expect(saved(c)).toEqual([expect.objectContaining({ id: a.tabId, snoozedUntil: Date.parse(first) })]);
    expect(await worker["browser.page.snooze.undo.v1"](a.undo.input, c)).toMatchObject({ undone: true });
    expect(saved(c)).toEqual([]);
    expect(c.calls.at(-1)).toEqual({ cap: "shell.sidebar", op: "remove", args: { ids: [a.tabId] } });
    expect(await worker["browser.page.snooze.undo.v1"](a.undo.input, c)).toMatchObject({ undone: false });
  });
  it("comes back on a rule, and the undo puts the earlier rule back", async () => {
    const c = sctx(), first = later(1), second = later(5), daily = { at: "09:00" }, monthly = { at: "10:30", monthDay: 1 };
    const a = await worker["browser.page.snooze.v1"]({ url, until: first, repeat: daily }, c), b = await worker["browser.page.snooze.v1"]({ url, until: second, repeat: monthly }, c);
    expect(saved(c)).toEqual([expect.objectContaining({ id: a.tabId, snoozedUntil: Date.parse(second), snoozeRepeat: monthly })]);
    expect(must(c.calls.filter((x) => x.op === "upsert").at(-1)).args.entries).toEqual([expect.objectContaining({ snoozeRepeat: monthly })]);
    expect(await worker["browser.page.snooze.undo.v1"](b.undo.input, c)).toMatchObject({ undone: true });
    expect(saved(c)).toEqual([expect.objectContaining({ id: a.tabId, snoozedUntil: Date.parse(first), snoozeRepeat: daily })]);
    for (const repeat of ["daily", {}, { at: "9am" }, { at: "09:00", days: [9] }, { at: "09:00", days: [1], monthDay: 2 }]) await expect(worker["browser.page.snooze.v1"]({ url, until: first, repeat }, c)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("uses the profile new tabs open in, and the personal one when that profile is gone", async () => {
    const profiles = [{ key: "acme", projectId: "p1", name: "Acme", createdAt: 1 }];
    const inAcme = sctx({ [KV.newTabProfile]: "project-acme", [KV.profiles]: profiles }), gone = sctx({ [KV.newTabProfile]: "project-acme", [KV.profiles]: [] });
    await worker["browser.page.snooze.v1"]({ url, until: later(1) }, inAcme);
    await worker["browser.page.snooze.v1"]({ url, until: later(1) }, gone);
    expect([saved(inAcme)[0]?.profile, saved(gone)[0]?.profile]).toEqual(["project-acme", undefined]);
  });
  it("refuses what is not a web page, a link that may sign someone in, and a time that cannot be; nothing is saved", async () => {
    const c = sctx(), until = later(1);
    for (const bad of ["example.com", "javascript:alert(1)", "file:///etc/hosts", "mini://newtab", `${url}?token=abc123`, `${url}#access_token=abc`, "https://sam:pw@example.com/", "https://example.com/magic-link/9f3ab27c1d8e4f60aa", `https://example.com/${"a".repeat(2_000)}`])
      await expect(worker["browser.page.snooze.v1"]({ url: bad, until }, c), bad).rejects.toMatchObject({ code: "invalid_input" });
    for (const when of [undefined, "", "tomorrow", later(-1), later(24 * 400)]) await expect(worker["browser.page.snooze.v1"]({ url, until: when }, c)).rejects.toMatchObject({ code: "invalid_input" });
    expect([c.kv.size, c.calls]).toEqual([0, []]);
  });
  it("lets only the person take one back", async () => {
    const c = sctx(), { undo } = await worker["browser.page.snooze.v1"]({ url, until: later(1) }, c);
    await expect(worker["browser.page.snooze.undo.v1"](undo.input, { ...c, actor: { kind: "agent" } })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["browser.page.snooze.undo.v1"](undo.input, { ...c, task: "run" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(saved(c)).toHaveLength(1);
  });
});

describe("browser.tabs.group.v1", () => {
  const many: TabsState = {
    rev: 1, activeId: "a", groups: [{ id: "g1", name: "Research", color: "#000000", collapsed: false }],
    tabs: [
      { id: "a", url: "https://a.example/x?token=1", title: "A", group: "g1", pinned: false, private: false, agent: false, lastActive: 1 },
      { id: "b", url: "https://b.example/", title: "B", group: null, pinned: false, private: false, agent: false, lastActive: 2 },
      { id: "c", url: "https://c.example/", title: "C", group: null, pinned: true, private: false, agent: false, lastActive: 3 },
      { id: "p", url: "https://secret.example/", title: "Secret", group: null, pinned: false, private: true, agent: false, lastActive: 4 },
      { id: "s", url: "https://s.example/", title: "Snoozed", group: null, pinned: false, private: false, agent: false, snoozedUntil: Date.now() + 1e6, lastActive: 5 },
    ],
  };
  it("with no input it only lists titles and hosts, never full addresses or private tabs", async () => {
    const c = ctx({ [KV.tabs]: many });
    const out = await worker["browser.tabs.group.v1"]({}, c);
    expect(out.tabs.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(out.tabs[0]).toEqual({ id: "a", title: "A", host: "a.example", group: "Research", pinned: false, agent: false, duplicateOf: null });
    expect(JSON.stringify(out)).not.toMatch(/token=1|secret\.example|s\.example/);
    expect(out.applied).toEqual({ grouped: 0, ungrouped: 0, skipped: [] });
    expect(c.kv.get(KV.tabs)).toBe(many); // nothing written
  });
  it("names the twin a duplicate tab could close in favour of, by id only", async () => {
    const twins: TabsState = {
      rev: 1, activeId: "b", groups: [],
      tabs: [
        { id: "a", url: "https://a.example/doc?token=9&utm_source=x", title: "Doc", group: null, pinned: false, private: false, agent: false, lastActive: 1 },
        { id: "b", url: "https://a.example/doc?token=9#part", title: "Doc", group: null, pinned: false, private: false, agent: false, lastActive: 2 },
        { id: "p", url: "https://a.example/doc?token=9", title: "Doc", group: null, pinned: false, private: true, agent: false, lastActive: 3 },
      ],
    };
    const out = await worker["browser.tabs.group.v1"]({}, ctx({ [KV.tabs]: twins }));
    expect(out.tabs.map((t) => [t.id, t.duplicateOf])).toEqual([["a", "b"], ["b", null]]);
    expect(JSON.stringify(out)).not.toMatch(/token=9|\/doc/);
  });
  it("files tabs into a new group and an existing one, and says what it skipped", async () => {
    const c = ctx({ [KV.tabs]: many });
    const out = await worker["browser.tabs.group.v1"]({ groups: [{ name: "Shopping", tabIds: ["b", "c", "p", "zz", "s"] }, { name: "research", tabIds: ["b"] }] }, c);
    expect(out.applied.grouped).toBe(2); // b into Shopping, then b again into the existing Research
    expect(out.applied.skipped).toEqual(expect.arrayContaining([{ id: "c", reason: "pinned" }, { id: "p", reason: "not_found" }, { id: "zz", reason: "not_found" }, { id: "s", reason: "snoozed" }]));
    const saved = c.kv.get(KV.tabs) as TabsState;
    expect(must(saved.tabs.find((t) => t.id === "b"), "tab b").group).toBe(must(saved.groups.find((g) => g.name === "Research"), "Research group").id);
    expect(must(saved.tabs.find((t) => t.id === "p"), "tab p").group).toBeNull();
    expect(saved.groups.map((g) => g.name)).not.toContain("Shopping"); // emptied again by the second request, so removed
  });
  it("creates a group with a valid colour, ungroups, and removes a group nobody is in", async () => {
    const c = ctx({ [KV.tabs]: many });
    const made = await worker["browser.tabs.group.v1"]({ groups: [{ name: "Reading", tabIds: ["b"], color: "#ff0000" }] }, c);
    expect(made.groups.find((g) => g.name === "Reading")).toEqual({ name: "Reading", count: 1 });
    expect(must((c.kv.get(KV.tabs) as TabsState).groups.find((g) => g.name === "Reading"), "Reading group").color).toBe("#ff0000");
    const gone = await worker["browser.tabs.group.v1"]({ ungroup: ["a", "b", "nope"] }, c);
    expect(gone.applied).toMatchObject({ ungrouped: 2, skipped: [{ id: "nope", reason: "not_found" }] });
    expect((c.kv.get(KV.tabs) as TabsState).groups).toEqual([]);
  });
  it("rejects bad input before touching storage", async () => {
    const c = ctx({ [KV.tabs]: many });
    for (const bad of [{ groups: [{ name: "", tabIds: ["a"] }] }, { groups: [{ name: "x", tabIds: [] }] }, { groups: [{ name: "x", tabIds: [1] }] }, { groups: [{ name: "n".repeat(41), tabIds: ["a"] }] }, { ungroup: "a" }, { groups: Array.from({ length: 21 }, () => ({ name: "x", tabIds: ["a"] })) }]) {
      await expect(worker["browser.tabs.group.v1"](bad as never, c)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(c.kv.get(KV.tabs)).toBe(many);
  });
});

it("keeps both bookmarks when two worker reads see the same saved state", async () => {
  const c = ctx();
  const add = worker["browser.bookmark.add.v1"];
  const results = await Promise.all([
    add({ url: "https://fixture.test/first", title: "First" }, c),
    add({ url: "https://fixture.test/second", title: "Second" }, c),
  ]);
  const stored = await worker["browser.bookmarks.list.v1"]({}, c);
  expect(stored.bookmarks.map(x => x.url).sort()).toEqual(["https://fixture.test/first", "https://fixture.test/second"]);
  expect(stored.bookmarks.map(x => x.id).sort()).toEqual(results.map(x => x.id).sort());
});

it("browser.tabs.group.v1 keeps a group whose tabs are all in another part of a very long list", async () => {
  const part = `${KV.tabs}.shard.1`, far = { id: "g9", name: "Far away", color: "#111", collapsed: false };
  const c = ctx({
    [KV.tabs]: { ...tabsState, groups: [...tabsState.groups, far], shards: 1, parts: [part] },
    [part]: { tabs: [{ ...tabsState.tabs[0], id: "z", url: "https://z.example/", group: far.id }], groups: [], activeId: null, rev: 3 },
  });
  await worker["browser.tabs.group.v1"]({ groups: [{ name: "Reading", tabIds: ["ag"] }] }, c);
  expect((c.kv.get(KV.tabs) as TabsState).groups.map((g) => g.name)).toEqual(["Research", "Far away", "Reading"]);
});

describe("a tab in another part of a very long list", () => {
  const part = `${KV.tabs}.shard.1`, far = { ...tabsState.tabs[0], id: "z", url: "https://z.example/", title: "Far", group: null, private: false, pinned: false };
  const long = (z: object) => ctx({
    [KV.tabs]: { ...tabsState, shards: 1, parts: [part] },
    [part]: { tabs: [{ ...far, id: "y", url: "https://y.example/" }, { ...far, ...z }], groups: [], activeId: null, rev: 3 },
  });
  const whole = (c: ReturnType<typeof ctx>) => {
    const root = c.kv.get(KV.tabs) as TabsState & { parts?: string[] };
    return [...root.tabs, ...(root.parts ?? []).flatMap((k) => (c.kv.get(k) as TabsState).tabs)];
  };
  it("is put in a group", async () => {
    const c = long({}), before = whole(c).map((t) => t.id);
    expect(await worker["browser.tabs.group.v1"]({ groups: [{ name: "Reading", tabIds: ["z"] }] }, c)).toMatchObject({ applied: { grouped: 1, skipped: [] } });
    const group = (c.kv.get(KV.tabs) as TabsState).groups.find((g) => g.name === "Reading")?.id;
    expect(whole(c).find((t) => t.id === "z")?.group).toBe(group);
    expect(whole(c).map((t) => t.id)).toEqual(before);
    // The part it was in made way for a new one.
    expect([...c.kv.keys()].filter((k) => k.startsWith(`${KV.tabs}.shard.`))).toHaveLength(1);
  });
  it("comes back from snooze when its time has come", async () => {
    const c = long({ snoozedUntil: Date.now() - 1000 });
    expect(await worker["browser.snooze.wake.v1"]({}, c)).toMatchObject({ woken: 1 });
    expect(whole(c).find((t) => t.id === "z")?.snoozedUntil ?? null).toBeNull();
  });
  it("keeps its part when another window saves a new list in between", async () => {
    const c = long({ snoozedUntil: Date.now() - 1000 }), cap = c.cap;
    let once = true;
    c.cap = async (a, op, args) => {
      if (once && op === "compareExchange" && args?.key === KV.tabs) { once = false; c.kv.set(KV.tabs, { ...(c.kv.get(KV.tabs) as object), rev: 99 }); }
      return cap(a, op, args);
    };
    await worker["browser.snooze.wake.v1"]({}, c);
    expect(whole(c).map((t) => t.id).slice(-2)).toEqual(["y", "z"]);
    expect([...c.kv.keys()].filter((k) => k.startsWith(`${KV.tabs}.shard.`))).toHaveLength(1);
  });
});

describe("browser.tabs.group.v1 edit and dissolve", () => {
  const tab = (id: string, over: Partial<TabsState["tabs"][number]> = {}): TabsState["tabs"][number] =>
    ({ id, url: `https://${id}.example/secret?token=1`, title: id.toUpperCase(), group: null, pinned: false, private: false, agent: false, lastActive: 1, ...over });
  const world = (): TabsState => ({
    rev: 1, activeId: "a",
    groups: [
      { id: "g1", name: "Research", color: "#2f6fe4", collapsed: false },
      { id: "g2", name: "Reading", color: "#178542", collapsed: false },
    ],
    tabs: [tab("a", { group: "g1" }), tab("b", { group: "g1" }), tab("c", { group: "g2" }), tab("p", { private: true }), tab("z", { group: "g2", snoozedUntil: 4_000_000_000_000 })],
  });
  const call = (input: unknown, c = ctx({ [KV.tabs]: world() })) => worker["browser.tabs.group.v1"](input as Parameters<(typeof worker)["browser.tabs.group.v1"]>[0], c);
  const saved = (c: ReturnType<typeof ctx>) => c.kv.get(KV.tabs) as TabsState;

  it("renames, recolours and dissolves by group name in one write and reports what changed", async () => {
    const c = ctx({ [KV.tabs]: world() });
    let writes = 0;
    const cap = c.cap;
    const counting = { ...c, cap: async (a: string, op: string, args: Record<string, unknown>) => { if (op === "compareExchange" || op === "set") writes++; return cap(a, op, args); } };
    const out = await call({ edit: [{ group: "research", name: "Trip planning", color: "Green" }], dissolve: ["READING"] }, counting);
    expect(writes).toBe(1);
    expect(out.applied).toMatchObject({
      grouped: 0, ungrouped: 0, skipped: [],
      edited: {
        renamed: [{ from: "Research", to: "Trip planning" }],
        recoloured: [{ group: "Trip planning", color: "green" }],
        dissolved: [{ group: "Reading", tabs: 2 }],
      },
      skippedGroups: [],
    });
    expect(out.groups).toEqual([{ name: "Trip planning", count: 2 }]);
    expect(out.tabs.find((t) => t.id === "a")?.group).toBe("Trip planning");
    expect(out.tabs.find((t) => t.id === "c")?.group).toBeNull();
    const after = saved(c);
    expect(after.groups).toEqual([{ id: "g1", name: "Trip planning", color: "#178542", collapsed: false }]);
    expect(after.tabs.map((t) => t.id)).toEqual(["a", "b", "c", "p", "z"]);
    expect(after.tabs.find((t) => t.id === "z")).toMatchObject({ group: null });
    expect(after.tabs.find((t) => t.id === "z")?.snoozedUntil).toBeGreaterThan(Date.now());
  });

  it("reports a skipped group with its reason and still applies the rest", async () => {
    const out = await call({ edit: [{ group: "Nope", name: "X" }, { group: "Reading", name: "Research" }, { group: "Reading", color: "teal" }] });
    expect(out.applied.skippedGroups).toEqual([
      { group: "Nope", reason: "no_such_group" },
      { group: "Reading", reason: "name_taken" },
      { group: "Reading", reason: "bad_color" },
    ]);
    expect(out.applied.edited).toEqual({ renamed: [], recoloured: [], dissolved: [] });
  });

  it("can edit a group the same call just filled", async () => {
    const out = await call({ groups: [{ name: "Fresh", tabIds: ["a"] }], edit: [{ group: "fresh", name: "Brand new", color: "orange" }] });
    expect(out.groups.map((g) => g.name)).toContain("Brand new");
    expect(out.applied.edited?.renamed).toEqual([{ from: "Fresh", to: "Brand new" }]);
    expect(out.applied.edited?.recoloured).toEqual([{ group: "Brand new", color: "orange" }]);
  });

  it("leaves applied exactly as before when edit and dissolve are not sent", async () => {
    const c = ctx({ [KV.tabs]: world() });
    const out = await call({}, c);
    expect(out.applied).toEqual({ grouped: 0, ungrouped: 0, skipped: [] });
    const withEmpty = await call({ edit: [], dissolve: [] }, c);
    expect(withEmpty.applied).toMatchObject({ edited: { renamed: [], recoloured: [], dissolved: [] }, skippedGroups: [] });
    expect(c.kv.get(KV.tabs)).toEqual(world());
  });

  it("rejects more than 20 edits, more than 20 dissolves, an edit with nothing to change", async () => {
    const c = ctx({ [KV.tabs]: world() });
    const edit = (n: number) => Array.from({ length: n }, () => ({ group: "Research", name: "X" }));
    const bad: unknown[] = [
      { edit: edit(21) }, { dissolve: Array.from({ length: 21 }, () => "Research") },
      { edit: [{ group: "Research" }] }, { edit: [{ name: "X" }] }, { edit: [{ group: "", name: "X" }] },
      { edit: [{ group: "Research", name: 5 }] }, { edit: [{ group: "Research", color: 5 }] },
      { edit: "Research" }, { edit: [null] }, { dissolve: "Research" }, { dissolve: [7] }, { dissolve: [""] },
      { groups: [{ name: "Research", tabIds: ["a"] }], dissolve: ["research"] },
      { edit: [{ group: "Reading", name: "R" }], dissolve: ["Reading"] },
    ];
    for (const input of bad) await expect(call(input, c)).rejects.toMatchObject({ code: "invalid_input" });
    expect(c.kv.get(KV.tabs)).toEqual(world());
  });

  it("never lists a private tab and keeps ids and addresses out of the output after an edit", async () => {
    const out = await call({ edit: [{ group: "Research", name: "Plans" }], dissolve: ["Reading"] });
    const text = JSON.stringify(out);
    expect(text).not.toContain("secret");
    expect(text).not.toContain("token=1");
    expect(text).not.toContain("g1");
    expect(out.tabs.map((t) => t.id)).not.toContain("p");
    expect(out.tabs.map((t) => t.id)).not.toContain("z");
  });

  it("keeps tidy calls (groups and ungroup) working with the old input", async () => {
    const c = ctx({ [KV.tabs]: world() });
    const out = await call({ groups: [{ name: "Loose", tabIds: ["c"] }], ungroup: ["a"] }, c);
    expect(out.applied).toEqual({ grouped: 1, ungrouped: 1, skipped: [] });
  });
});

describe("browser.tabs.list.v1 and export with project profiles", () => {
  const acme = { key: "acme-1", projectId: "prj_acme", name: "Acme launch", createdAt: 1 };
  const t = (id: string, over: Partial<TabsState["tabs"][number]> = {}): TabsState["tabs"][number] =>
    ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), group: null, pinned: false, private: false, agent: false, lastActive: 1, ...over });
  const state = (): TabsState => ({
    rev: 1, activeId: "a", groups: [],
    tabs: [
      t("a", { profile: "project-acme-1" }), t("b"), t("gone", { profile: "project-old-9" }),
      t("priv", { private: true, profile: "project-acme-1" }), t("ag", { agent: true, profile: "project-acme-1" }),
    ],
  });
  /** A ctx that counts reads of the profile list. */
  const counted = (initial: Record<string, unknown>) => {
    const c = ctx(initial);
    const reads = { profiles: 0 };
    const cap = c.cap;
    return { ...c, reads, cap: async (a: string, op: string, args: Record<string, unknown>) => { if (op === "get" && args.key === KV.profiles) reads.profiles++; return cap(a, op, args); } };
  };

  it("browser.tabs.list.v1 adds profile only for a project tab, never for personal, private or agent tabs", async () => {
    const out = await worker["browser.tabs.list.v1"]({}, ctx({ [KV.tabs]: state(), [KV.profiles]: [acme] }));
    const by = Object.fromEntries(out.tabs.map((x) => [x.id, x]));
    expect(by.a).toMatchObject({ profile: "Acme launch" });
    expect(by.gone).toMatchObject({ profile: "Missing project profile" });
    expect("profile" in (by.b ?? {})).toBe(false);
    expect("profile" in (by.ag ?? {})).toBe(false);
    expect(out.tabs.map((x) => x.id)).not.toContain("priv");
    expect(JSON.stringify(out)).not.toContain("project-acme-1");
  });

  it("browser.tabs.list.v1 omits profile for every tab when the profile list cannot be read", async () => {
    for (const bad of [undefined, "oops", { not: "a list" }]) {
      const out = await worker["browser.tabs.list.v1"]({}, ctx({ [KV.tabs]: state(), ...(bad === undefined ? {} : { [KV.profiles]: bad }) }));
      expect(out.tabs.some((x) => "profile" in x)).toBe(false);
    }
    const c = ctx({ [KV.tabs]: state(), [KV.profiles]: [acme] });
    const real = c.cap;
    const failing = { ...c, cap: async (a: string, op: string, args: Record<string, unknown>) => { if (args?.key === KV.profiles) throw new Error("storage down"); return real(a, op, args); } };
    const out = await worker["browser.tabs.list.v1"]({}, failing);
    expect(out.tabs.map((x) => x.id)).toEqual(["a", "b", "gone", "ag"]);
    expect(out.tabs.some((x) => "profile" in x)).toBe(false);
  });

  it("browser.tabs.list.v1 does not read the profile list when no tab has a profile", async () => {
    const c = counted({ [KV.tabs]: { ...state(), tabs: [t("b"), t("priv", { private: true, profile: "project-acme-1" })] }, [KV.profiles]: [acme] });
    await worker["browser.tabs.list.v1"]({}, c);
    expect(c.reads.profiles).toBe(0);
  });

  it("browser.tabs.export.v1 lists project tabs under the project name", async () => {
    const out = await worker["browser.tabs.export.v1"]({}, ctx({ [KV.tabs]: state(), [KV.profiles]: [acme] }));
    expect(out.markdown).toContain("## Acme launch\n\n- [A](https://a.example/)");
    expect(out.markdown).toContain("## Missing project profile\n\n- [GONE](https://gone.example/)");
    expect(out.markdown).toContain("## Other tabs\n\n- [B](https://b.example/)");
  });

  it("browser.tabs.export.v1 lists project tabs as before when the profile list cannot be read", async () => {
    const out = await worker["browser.tabs.export.v1"]({}, ctx({ [KV.tabs]: state() }));
    expect(out.markdown).not.toContain("Acme launch");
    expect(out.markdown).not.toContain("Missing project profile");
    expect(out.markdown).toContain("[A](https://a.example/)");
    expect(out.tabs).toBe(3);
  });
});

describe("browser.icons.v1", () => {
  const PNG = "data:image/png;base64,AAAA";
  const icons = { "example.com": PNG, "private-only.test": "https://not-an-image.test/x.png" };
  const asAgentApp = { actor: { kind: "app", appId: "dev.mini.agent" } };
  const run = (input: unknown, c: unknown = { ...ctx({ [KV.icons]: icons }), ...asAgentApp }) => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)["browser.icons.v1"](input, c);
  const as = (actor: unknown, extra: object = {}) => ({ ...ctx({ [KV.icons]: icons }), actor, ...extra });

  it("answers the icons for the listed addresses", async () => {
    const out = await run({ urls: ["https://www.example.com/a?b=1", "https://nothing.test/", "mailto:a@example.com", "https://private-only.test/"] });
    expect(out).toEqual({ icons: { "https://www.example.com/a?b=1": PNG } });
  });

  it("answers nothing to an agent run (ctx.task)", async () => {
    const out = await run({ urls: ["https://example.com/"] }, { ...ctx({ [KV.icons]: icons }), ...asAgentApp, task: "run-1" } as never);
    expect(out).toEqual({ icons: {} });
  });

  // Which sites have an icon is which sites the person visited, the same as the history the person has to approve for any
  // caller but their own screens. So only the person and the screens that show icons are answered.
  it.each([
    ["the person", { kind: "user" }],
    ["the Browser itself", { kind: "app", appId: "dev.mini.browser" }],
    ["the Agent's own screen", { kind: "app", appId: "dev.mini.agent" }],
  ])("answers %s", async (_who, actor) => {
    expect(await run({ urls: ["https://example.com/"] }, as(actor))).toEqual({ icons: { "https://example.com/": PNG } });
  });

  it.each([
    ["an agent running a task", { kind: "agent", appId: "dev.mini.agent" }, {}],
    ["an agent that passes no task", { kind: "agent" }, {}],
    ["an external agent", { kind: "external" }, {}],
    ["another app", { kind: "app", appId: "dev.example.other" }, {}],
    ["a caller the host did not name", undefined, {}],
    ["the system", { kind: "system" }, {}],
    ["the Agent's screen inside a run", { kind: "app", appId: "dev.mini.agent" }, { task: "run-1" }],
  ])("does not say which sites were visited to %s", async (_who, actor, extra) => {
    expect(await run({ urls: ["https://example.com/", "https://www.example.com/x"] }, as(actor, extra))).toEqual({ icons: {} });
  });

  it("reads nothing from storage for a caller it will not answer", async () => {
    const base = ctx({ [KV.icons]: icons });
    const read: string[] = [];
    const spy = { ...base, actor: { kind: "external" }, cap: async (cap: string, op: string, args: { key?: string }) => { read.push(`${op}:${args?.key}`); return base.cap(cap, op, args); } };
    await run({ urls: ["https://example.com/"] }, spy as never);
    expect(read).toEqual([]);
  });

  it("rejects an empty list, more than 20 addresses and a non-string", async () => {
    await expect(run({ urls: [] })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run({})).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run(undefined)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run({ urls: Array.from({ length: 21 }, (_, i) => `https://s${i}.test/`) })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run({ urls: ["https://example.com/", 7] })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run({ urls: [`https://example.com/${"a".repeat(2048)}`] })).rejects.toMatchObject({ code: "invalid_input" });
    expect(await run({ urls: Array.from({ length: 20 }, (_, i) => `https://s${i}.test/`) })).toEqual({ icons: {} });
  });

  it("answers an empty set when the stored icons cannot be read", async () => {
    const broken = { ...asAgentApp, cap: async () => { throw new Error("storage is down"); } };
    expect(await run({ urls: ["https://example.com/"] }, broken as never)).toEqual({ icons: {} });
  });

  it("never reads anything but the icon store", async () => {
    const base = ctx({ [KV.icons]: icons, [KV.history]: [{ url: "https://example.com/", title: "T", visitedAt: 1 }], [KV.tabs]: tabsState });
    const read: string[] = [];
    const spy = { ...base, ...asAgentApp, cap: async (cap: string, op: string, args: { key?: string }) => { read.push(`${op}:${args?.key}`); return base.cap(cap, op, args); } };
    await run({ urls: ["https://example.com/"] }, spy as never);
    expect(read).toEqual([`get:${KV.icons}`]);
  });

  it("is declared in the manifest as a read-only worker action", async () => {
    const { default: manifest } = await import("../manifest.json");
    const action = manifest.actions.find((a: { id: string }) => a.id === "browser.icons.v1") as unknown as { sideEffect: string; handler: string; input: { properties: { urls: unknown } }; title: string };
    expect(action).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(action.input.properties.urls).toMatchObject({ type: "array", minItems: 1, maxItems: 20 });
    expect(action.title).toBe("Site icons");
  });
});
