// Browser tabs across a restart (wave 2, Task 10). Tabs are saved in storage.kv (`browser.tabs`, private tabs in
// `browser.private`; state.ts pushTabs/boot). A restart is a fresh module graph over the same store: what comes back is the
// tab list in order, each tab's URL and title, and the active tab. Private tabs never come back and are never in
// `browser.tabs`. A saved value that is corrupt or larger than storage.kv keeps must not throw: the Browser starts with no
// tabs (the Start page) and the next change saves a good value over it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SAVED_TABS_BYTES, restoreTabs } from "./core/tabs";
import { KV, type TabsState } from "./core/types";

type State = typeof import("./state");
type Mini = typeof import("./mini");

/** A Browser view started the way a fresh Mini session starts one (no other Browser view open: private tabs are wiped). */
async function start(): Promise<{ S: State; mini: Mini["mini"] }> {
  vi.resetModules();
  const M = await import("./mini");
  await M.ready();
  const S = await import("./state");
  await S.boot({ wipePrivate: true });
  return { S, mini: M.mini };
}

const shown = (S: State) => S.tabs.value.tabs.map((t) => ({ url: t.url, title: t.title }));

beforeEach(() => { localStorage.clear(); });

describe("tabs come back after a restart", () => {
  it.each(["open", "update"])("keeps the session restorable when a page supplies an oversized title on %s", async source => {
    const { S, mini } = await start();
    const prefix = `${"界".repeat(299)}🌏`;
    const title = prefix + "界".repeat(400_000);
    await S.dispatch({ type: "open", id: "a", url: "https://alpha.example/", title: "Alpha", now: 1 });
    await S.dispatch({ type: "open", id: "b", url: "https://beta.example/", title: source === "open" ? title : "", now: 2 });
    if (source === "update") await S.dispatch({ type: "update", id: "b", patch: { title } });
    const saved = await mini.kv.get(KV.tabs);
    expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBeLessThan(MAX_SAVED_TABS_BYTES);
    const after = await start();
    expect(shown(after.S)).toEqual([{ url: "https://alpha.example/", title: "Alpha" }, { url: "https://beta.example/", title: prefix }]);
    expect(after.S.tabs.value.activeId).toBe("b");
  });

  it("restores the tab list in order, each tab's URL and title, and the active tab", async () => {
    const before = await start();
    await before.S.dispatch({ type: "open", id: "a", url: "https://alpha.example/", now: 1 });
    await before.S.dispatch({ type: "open", id: "b", url: "https://beta.example/", now: 2 });
    await before.S.dispatch({ type: "open", id: "c", url: "https://gamma.example/", now: 3 });
    await before.S.dispatch({ type: "update", id: "a", patch: { title: "Alpha" } }, { type: "update", id: "b", patch: { title: "Beta" } }, { type: "update", id: "c", patch: { title: "Gamma" } });
    await before.S.dispatch({ type: "move", id: "c", beforeId: "a" });
    await before.S.dispatch({ type: "activate", id: "b", now: 4 });
    const want = [{ url: "https://gamma.example/", title: "Gamma" }, { url: "https://alpha.example/", title: "Alpha" }, { url: "https://beta.example/", title: "Beta" }];
    expect(shown(before.S)).toEqual(want);

    const after = await start();
    expect(after.S).not.toBe(before.S);
    expect(shown(after.S)).toEqual(want);
    expect(after.S.tabs.value.activeId).toBe("b");
    expect(after.S.activeTab.value?.title).toBe("Beta");
  });
});

describe("tab groups in an overflow shard", () => {
  it("keeps exact groups, active tab and order across a cold restore and a later save", async () => {
    const before = await start();
    const rootGroup = { id: "g-research", name: "Research", color: "#224477", collapsed: false };
    const namesake = { id: "g-other", name: rootGroup.name, color: "#aa6633", collapsed: false };
    const count = 1503; // The normal writer puts the first 1,500 tabs in the root record.
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `fixture-tab-${i}`,
      url: "mini://newtab",
      group: i === 1499 || i === 1500 ? rootGroup.id : i === 1501 ? namesake.id : null,
      now: i + 1,
    }));
    await before.S.dispatch(
      { type: "createGroup", ...rootGroup },
      { type: "createGroup", ...namesake },
      { type: "openMany", items: rows, activateLast: true },
    );

    const pairs = (state: State) => state.tabs.peek().tabs.map(t => [t.id, t.group]);
    const expected = rows.map(t => [t.id, t.group]);
    const activeId = rows.at(-1)?.id;
    expect(pairs(before.S)).toEqual(expected);
    const root = await before.mini.kv.get<TabsState & { shards: number }>(KV.tabs);
    const shard = await before.mini.kv.get<TabsState>(`${KV.tabs}.shard.1`);
    expect(root).toMatchObject({ groups: [rootGroup, namesake], shards: 1, activeId });
    expect(root?.tabs).toHaveLength(1500);
    expect(shard?.groups).toEqual([]);
    expect(shard?.tabs.map(t => [t.id, t.group])).toEqual(expected.slice(1500));

    const after = await start();
    expect(after.S.tabs.peek().activeId).toBe(activeId);
    expect(after.S.tabs.peek().groups).toEqual([rootGroup, namesake]);
    expect(pairs(after.S), "exact group membership must survive the shard boundary").toEqual(expected);
    // A later ordinary edit re-reads the saved state before writing. It must not persist flattened memberships.
    await after.S.dispatch({ type: "update", id: rows[0].id, patch: { title: "Fixture retitled" } });
    const savedAgain = await after.mini.kv.get<TabsState>(`${KV.tabs}.shard.1`);
    expect(savedAgain?.groups).toEqual([]);
    expect(savedAgain?.tabs.map(t => [t.id, t.group])).toEqual(expected.slice(1500));
    const reopened = await start();
    expect(reopened.S.tabs.peek().tabs[0]?.title).toBe("Fixture retitled");
    expect(reopened.S.tabs.peek().activeId).toBe(activeId);
    expect(pairs(reopened.S)).toEqual(expected);
  });

  it("does not adopt a missing group or a group listed only in an overflow shard", async () => {
    const { mini } = await start();
    const group = { id: "g-canonical", name: "Research", color: "#224477", collapsed: false };
    const stale = { ...group, id: "g-stale" };
    const row = (id: string, group: string) => ({
      id, group, url: "mini://bookmarks", title: "Fixture", pinned: false, private: false, agent: false, lastActive: 1,
    });
    await mini.kv.set(KV.tabs, { tabs: [row("root", group.id)], groups: [group], activeId: "root", rev: 1, shards: 1 });
    await mini.kv.set(`${KV.tabs}.shard.1`, {
      tabs: [row("no-match", "g-missing"), row("only-in-shard", stale.id)],
      groups: [stale], activeId: null, rev: 1,
    });

    const after = await start();
    expect(after.S.tabs.peek().groups).toEqual([group]);
    expect(after.S.tabs.peek().tabs.map(t => [t.id, t.group])).toEqual([
      ["root", group.id], ["no-match", null], ["only-in-shard", null],
    ]);
  });
});

it.each(["read refused", "read missing", "incomplete rows"] as const)(
  "does not rewrite the Browser session when a saved overflow shard has %s", async (failure) => {
    const before = await start();
    const rows = Array.from({ length: 1503 }, (_, i) => ({
      id: `fixture-overflow-${i}`, url: "mini://newtab", title: `Fixture tab ${i}`, now: i + 1,
    }));
    await before.S.dispatch({ type: "openMany", items: rows, activateLast: true });
    const shardKey = `${KV.tabs}.shard.1`;
    const ids = rows.map(row => row.id);
    const active = ids.at(-1);
    const get = before.mini.kv.get.bind(before.mini.kv);
    const storedRoot = await get<TabsState & { shards: number }>(KV.tabs);
    const storedShard = await get<TabsState>(shardKey);
    expect(storedRoot?.tabs).toHaveLength(1500);
    expect(storedRoot?.shards).toBe(1);
    expect(storedShard?.tabs.map(t => t.id)).toEqual(ids.slice(1500));
    if (!storedShard) throw new Error("Expected the fixture overflow shard");

    const read = vi.spyOn(before.mini.kv, "get").mockImplementation(async (key, ...rest) => {
      if (key !== shardKey) return get(key, ...rest);
      if (failure === "read refused") throw new Error("Fixture shard read unavailable");
      if (failure === "read missing") return undefined;
      return { ...storedShard, tabs: [storedShard.tabs[0], null, storedShard.tabs[2]] };
    });
    const write = vi.spyOn(before.mini.kv, "set");
    const compare = vi.spyOn(before.mini, "cap");
    const retitle = { type: "update", id: rows[0].id, patch: { title: "Fixture updated title" } } as const;
    try {
      await before.S.dispatch(retitle);
      expect(read.mock.calls.some(([k]) => k === shardKey)).toBe(true);
      expect((await get<typeof storedRoot>(KV.tabs))?.shards, "an incomplete read must not change which shards the root references").toBe(1);
      expect(await get(KV.tabs)).toEqual(storedRoot);
      expect(await get(shardKey)).toEqual(storedShard);
      expect(write.mock.calls.filter(([k]) => k === KV.tabs || k.startsWith(`${KV.tabs}.shard.`))).toEqual([]);
      expect(compare.mock.calls.filter(([cap, op]) => cap === "storage.kv" && op === "compareExchange")).toEqual([]);
      expect(before.S.tabs.peek().tabs.map(t => t.id)).toEqual(ids);
    } finally { read.mockRestore(); write.mockRestore(); compare.mockRestore(); }

    const reopened = await start();
    expect(reopened.S.tabs.peek().tabs.map(t => t.id)).toEqual(ids);
    expect(reopened.S.tabs.peek().activeId).toBe(active);
    expect(reopened.S.tabs.peek().tabs[0]?.title).toBe(rows[0].title);
    await reopened.S.dispatch(retitle);
    const savedNormally = await start();
    expect(savedNormally.S.tabs.peek().tabs[0]?.title).toBe(retitle.patch.title);
    expect(savedNormally.S.tabs.peek().tabs.map(t => t.id)).toEqual(ids);
    expect(savedNormally.S.tabs.peek().activeId).toBe(active);
  },
);

it.each(["refused", "missing", "malformed"] as const)("keeps the open workspace intact when an overflow read is %s during refresh", async failure => {
  const { mini } = await start();
  const row = (id: string) => ({ id, url: "mini://bookmarks", title: id, lastActive: 1, private: false, agent: false });
  const root = { tabs: [row("Root")], groups: [], activeId: "open-overflow", rev: 1, shards: 1 };
  const shard = { tabs: [row("other-overflow"), row("open-overflow")], groups: [], activeId: null, rev: 1 };
  const shardKey = `${KV.tabs}.shard.1`;
  await mini.kv.set(KV.tabs, root);
  await mini.kv.set(shardKey, shard);
  const open = await start();
  expect(open.S.activeTab.peek()?.id).toBe("open-overflow");
  const exact = open.S.tabs.peek();
  const read = open.mini.kv.get.bind(open.mini.kv);
  const broken = vi.spyOn(open.mini.kv, "get").mockImplementation(async (key, ...args) => {
    if (key !== shardKey) return read(key, ...args);
    if (failure === "refused") throw new Error("Fixture overflow temporarily unavailable");
    return failure === "missing" ? undefined : { ...shard, tabs: [shard.tabs[0], null] };
  });
  try {
    const problem = await open.S.refreshTabs().catch((e: unknown) => e);
    expect(open.S.activeTab.peek()?.id, "the current tab must not disappear for an unconfirmed read").toBe("open-overflow");
    expect(open.S.tabs.peek()).toBe(exact);
    expect(problem).toBeInstanceOf(Error);
    expect(await read(KV.tabs)).toEqual(root);
    expect(await read(shardKey)).toEqual(shard);
  } finally { broken.mockRestore(); }

  await open.mini.kv.set(shardKey, { ...shard, tabs: [shard.tabs[0], { ...shard.tabs[1], title: "Changed by peer" }], rev: 2 });
  await open.S.refreshTabs();
  expect(open.S.activeTab.peek()).toMatchObject({ id: "open-overflow", title: "Changed by peer" });
});

describe("per-project profiles", () => {
  it("come back after a restart: the profile list, the profile new tabs use, and each tab's own profile", async () => {
    const before = await start();
    const P = await import("./profiles");
    const acme = await P.ensureProfile({ id: "proj-acme", name: "Acme", orgName: "Org" });
    await P.chooseNewTabIdentity({ kind: "project", key: acme.key });
    await P.openIn("https://acme.example/", { kind: "project", key: acme.key });
    await P.openIn("https://me.example/", { kind: "personal" });
    // A tab stores its profile as `project-<key>` (core/identity.ts profileField); a personal tab has none.
    expect(before.S.tabs.value.tabs.map((t) => [t.url, t.profile ?? null])).toEqual([["https://acme.example/", `project-${acme.key}`], ["https://me.example/", null]]);

    const after = await start();
    const P2 = await import("./profiles");
    const PS = await import("./profileState");
    await P2.loadProfiles();
    expect(PS.profiles.value.map((p) => [p.key, p.projectId, p.name])).toEqual([[acme.key, "proj-acme", "Acme"]]);
    expect(PS.newTabIdentity.value).toEqual({ kind: "project", key: acme.key });
    expect(after.S.tabs.value.tabs.map((t) => [t.url, t.profile ?? null])).toEqual([["https://acme.example/", `project-${acme.key}`], ["https://me.example/", null]]);
  });
});

describe("private tabs", () => {
  it("are never written to the saved tab list and do not come back after a restart", async () => {
    const before = await start();
    await before.S.dispatch({ type: "open", id: "pub", url: "https://public.example/", title: "Public", now: 1 });
    await before.S.dispatch({ type: "open", id: "sec", url: "https://secret.example/", title: "Secret", private: true, now: 2 });
    expect(before.S.tabs.value.tabs.map((t) => t.id)).toEqual(["pub", "sec"]);
    const saved = JSON.stringify(await before.mini.kv.get(KV.tabs));
    expect(saved).toContain("public.example");
    expect(saved).not.toContain("secret.example");
    expect(before.S.tabs.value.activeId).toBe("sec");

    const after = await start();
    expect(after.S.tabs.value.tabs.map((t) => t.id)).toEqual(["pub"]);
    expect(after.S.tabs.value.activeId).toBe("pub");
    expect(await after.mini.kv.get(KV.private)).toBeUndefined();
    expect(JSON.stringify(localStorage)).not.toContain("secret.example");
  });

  it("a private tab saved in the shared list (an old or tampered value) is not restored", async () => {
    const { mini } = await start();
    await mini.kv.set(KV.tabs, { tabs: [{ id: "x", url: "https://leak.example/", title: "Leak", pinned: false, private: true, agent: false, lastActive: 1 }], groups: [], activeId: "x", rev: 1 });
    const after = await start();
    expect(after.S.tabs.value.tabs).toEqual([]);
    expect(after.S.tabs.value.activeId).toBeNull();
  });
});

describe("a corrupt or oversized saved value", () => {
  const good = { id: "ok", url: "https://ok.example/", title: "Ok", pinned: false, private: false, agent: false, lastActive: 1 };
  const corrupt: [string, unknown][] = [
    ["a string", "not tabs"],
    ["a number", 42],
    ["an array", [good]],
    ["tabs that is not a list", { tabs: "x", groups: [], activeId: null, rev: 1 }],
    ["entries that are not tabs", { tabs: [null, 5, "t", { id: 3 }, { id: "no-url" }, { url: "https://no-id.example/" }], groups: "x", activeId: 9, rev: "x" }],
  ];

  for (const [name, value] of corrupt) {
    it(`(${name}) does not throw; the Browser starts with no tabs and the next tab saves over it`, async () => {
      const first = await start();
      await first.mini.kv.set(KV.tabs, value);
      await first.mini.kv.set(KV.focus, { tabId: 7 });
      const after = await start();
      expect(after.S.tabs.value.tabs).toEqual([]);
      expect(after.S.tabs.value.activeId).toBeNull();
      expect(after.S.ready.value).toBe(true);
      await after.S.dispatch({ type: "open", id: "fresh", url: "https://fresh.example/", now: 5 });
      await after.S.refreshTabs();
      expect(after.S.tabs.value.tabs.map((t) => t.id)).toEqual(["fresh"]);
      const again = await start();
      expect(again.S.tabs.value.tabs.map((t) => t.url)).toEqual(["https://fresh.example/"]);
    });
  }

  it("keeps the good tabs of a list that also holds broken entries", async () => {
    const { mini } = await start();
    await mini.kv.set(KV.tabs, { tabs: [good, null, { id: "ok", url: "https://dup.example/" }, { ...good, id: "g2", url: "https://two.example/", title: 7, pinned: "yes", group: 5 }], groups: [{ id: "g", name: "G", color: "#2f6fe4", collapsed: false }, { id: 1 }], activeId: "g2", rev: 3 });
    const after = await start();
    expect(after.S.tabs.value.tabs.map((t) => [t.id, t.url, t.title, t.pinned, t.group ?? null])).toEqual([["ok", "https://ok.example/", "Ok", false, null], ["g2", "https://two.example/", "", false, null]]);
    expect(after.S.tabs.value.groups.map((g) => g.id)).toEqual(["g"]);
    expect(after.S.tabs.value.activeId).toBe("g2");
  });

  it("larger than storage.kv keeps (1 MB) is not restored and does not throw", async () => {
    const { mini } = await start();
    const many = Array.from({ length: 6000 }, (_, i) => ({ ...good, id: `t${i}`, url: `https://many.example/${"p".repeat(200)}/${i}` }));
    await mini.kv.set(KV.tabs, { tabs: many, groups: [], activeId: "t0", rev: 1 });
    const after = await start();
    expect(after.S.tabs.value.tabs).toEqual([]);
    expect(after.S.tabs.value.activeId).toBeNull();
    await after.S.dispatch({ type: "open", id: "fresh", url: "https://fresh.example/", now: 5 });
    expect(after.S.tabs.value.tabs.map((t) => t.id)).toEqual(["fresh"]);
  });

  it("a tab whose group is missing (or was dropped as malformed) comes back ungrouped; a tab in a kept group stays in it", () => {
    const r = restoreTabs({ tabs: [{ ...good, id: "a", group: "g" }, { ...good, id: "b", group: "bad" }, { ...good, id: "c", group: "gone" }], groups: [{ id: "g", name: "G" }, { id: 7, name: "bad" }, { id: "" }], activeId: "a", rev: 1 }, "shared");
    expect(r.tabs.map((t) => [t.id, t.group ?? null])).toEqual([["a", "g"], ["b", null], ["c", null]]);
    expect(r.groups.map((g) => g.id)).toEqual(["g"]);
  });

  it("accepts exactly one MiB and rejects one extra byte even with mixed-width titles", () => {
    const record = (title: string) => ({ tabs: [{ ...good, title }], groups: [], activeId: "ok", rev: 1 });
    const prefix = "🌏世".repeat(100_000);
    const bytes = new TextEncoder().encode(JSON.stringify(record(prefix))).length;
    const title = prefix + "a".repeat(MAX_SAVED_TABS_BYTES - bytes);
    expect(restoreTabs(record(title), "shared").activeId).toBe("ok");
    expect(restoreTabs(record(`${title}a`), "shared").tabs).toEqual([]);
  });

  it("measures the 1 MB limit in UTF-8 bytes, as the host does, not in characters", () => {
    // 400,000 three-byte characters: 400 K characters (under the limit) but 1.2 MB (over it).
    const wide = { tabs: [{ ...good, title: "世".repeat(400_000) }], groups: [], activeId: "ok", rev: 1 };
    expect(JSON.stringify(wide).length).toBeLessThan(MAX_SAVED_TABS_BYTES);
    expect(restoreTabs(wide, "shared").tabs).toEqual([]);
    const fits = { tabs: [{ ...good, title: "世".repeat(300_000) }], groups: [], activeId: "ok", rev: 1 };
    expect(restoreTabs(fits, "shared").tabs.map((t) => t.title.length)).toEqual([300_000]);
  });

  it("a corrupt private list does not stop a second Browser view from starting", async () => {
    const { mini } = await start();
    await mini.kv.set(KV.tabs, { tabs: [good], groups: [], activeId: "ok", rev: 1 });
    await mini.kv.set(KV.private, { tabs: "x", rev: 1 });
    vi.resetModules();
    const M = await import("./mini");
    await M.ready();
    const S = await import("./state");
    await S.boot({ wipePrivate: false });
    expect(S.tabs.value.tabs.map((t) => t.id)).toEqual(["ok"]);
  });
});

it("opens the Start page after a restart when the last visible tab was snoozed", async () => {
  const { S, mini } = await start();
  const now = Date.now();
  const until = now + 60_000;
  await S.dispatch({ type: "open", id: "later", url: "https://fixture.example/later", now });
  await S.dispatch({ type: "snooze", id: "later", now, until });
  expect(S.tabs.value.activeId).toBeNull();
  const saved = await mini.kv.get<{ activeId: string | null }>(KV.tabs);
  expect(saved?.activeId).toBeNull();
  const after = await start();
  expect(after.S.activeTab.value).toBeNull();
  expect(after.S.tabs.value.tabs).toMatchObject([{ id: "later", snoozedUntil: until }]);
});

it("does not restore a snoozed tab selected in an older session or focus hint", async () => {
  const { S, mini } = await start();
  const now = Date.now();
  const until = now + 60_000;
  await S.dispatch({ type: "open", id: "later", url: "https://fixture.example/later", now });
  await S.dispatch({ type: "snooze", id: "later", now, until });
  await mini.kv.set(KV.tabs, { ...S.tabs.value, activeId: "later" });
  await mini.kv.set(KV.focus, { tabId: "later" });
  const after = await start();
  expect(after.S.activeTab.value).toBeNull();
  expect(after.S.tabs.value.tabs).toMatchObject([{ id: "later", snoozedUntil: until }]);
});

it("keeps remembered pin passages with real epoch timestamps through tab changes and restart", async () => {
  const { S } = await start();
  const now = Date.now();
  const id = "t_pinned";
  const home = "https://pin.example/original";
  const away = "https://pin.example/away";
  const spot = { x: 0, y: 280, sel: "Fixture saved passage", at: now };
  const second = { x: 0, y: 890, sel: "Another fixture passage", at: now + 1 };
  await S.dispatch({ type: "open", id, url: home, title: "Original", pinned: true, now });
  await S.dispatch({ type: "placeSpot", id, spot }, { type: "placeAdd", id, placeId: "second", spot: second });
  await S.dispatch({ type: "update", id, patch: { url: away, title: "Away" } });
  const after = await start();
  expect(after.S.tabs.value.tabs.find(t => t.id === id)).toMatchObject({
    url: away,
    home: { url: home, spot, more: [{ id: "second", spot: second }] },
  });
});

describe("scope-bound reviewed background tabs", () => {
  const address = "https://reviewed-tab.fixture.invalid/guide";
  const profile = "project-reviewed";
  async function setup(selection: "active" | "empty" | "snoozed" | "private-only" = "active") {
    const { S, mini } = await start();
    const ps = await import("./profileState");
    ps.profiles.value = [{ key: "reviewed", projectId: "project-a", name: "Reviewed", createdAt: 1 }];
    ps.newTabIdentity.value = { kind: "project", key: "different-default" };
    const first = { account: "account-a", org: "org-a", workspace: "workspace-a", project: "project-a" };
    let context = first;
    let review = true;
    const listeners = new Set<() => void>();
    const current = vi.spyOn(mini, "context", "get").mockImplementation(() => context);
    const listen = vi.spyOn(mini, "on").mockImplementation((type, listener) => {
      if (type !== "context") throw new Error("Unexpected guarded-tab fixture event");
      const changed = () => listener({ ...context, type: "context", at: Date.now() });
      listeners.add(changed);
      return () => { listeners.delete(changed); };
    });
    const seeded = (id: string): TabsState => ({
      tabs: [{ id, url: "https://existing.fixture.invalid/", title: id, pinned: false, private: false, agent: false, lastActive: 1 }],
      groups: [], activeId: id, rev: 1,
    });
    const a = seeded("a-home");
    const privateTab = { ...a.tabs[0]!, id: "a-private", private: true };
    if (selection === "empty" || selection === "private-only") { a.tabs = []; a.activeId = null; }
    if (selection === "snoozed") a.tabs[0]!.snoozedUntil = Date.now() + 60_000;
    const privateRows = selection === "private-only" ? { tabs: [privateTab], rev: 1 } : undefined;
    const saved = new Map<string, TabsState>([[first.workspace, a], ["workspace-b", seeded("b-home")]]);
    S.tabs.value = structuredClone(privateRows ? { ...a, tabs: privateRows.tabs, activeId: privateTab.id } : a);
    type Gate = { entered: Promise<void>; release: () => void; wait: () => Promise<void> };
    const gate = (): Gate => {
      let release!: () => void, enter!: () => void;
      const done = new Promise<void>(resolve => { release = resolve; });
      const entered = new Promise<void>(resolve => { enter = resolve; });
      return { release, entered, wait: async () => { enter(); await done; } };
    };
    let nextRead: Gate | undefined;
    let nextCAS: { gate: Gate; conflict: boolean } | undefined;
    const get = vi.spyOn(mini.kv, "get").mockImplementation(async (key, workspace) => {
      if (workspace !== context.workspace) throw new Error("Fixture guarded Browser read context changed");
      const value = key === KV.tabs ? structuredClone(saved.get(workspace))
        : key === KV.private && workspace === first.workspace ? structuredClone(privateRows) : undefined;
      if (key === KV.tabs && nextRead) {
        const pause = nextRead;
        nextRead = undefined;
        await pause.wait();
      }
      return value;
    });
    const swap = async (key: string, _expected: unknown, next: unknown, workspace?: string) => {
      if (key !== KV.tabs || workspace !== context.workspace) throw new Error("Fixture guarded Browser commit context changed");
      const pause = nextCAS;
      nextCAS = undefined;
      if (!pause?.conflict) saved.set(workspace, structuredClone(next as TabsState));
      if (pause) await pause.gate.wait();
      return !pause?.conflict;
    };
    const atomic = mini.kv as { compareExchange: NonNullable<typeof mini.kv.compareExchange> };
    const exchange = vi.spyOn(atomic, "compareExchange").mockImplementation(swap);
    const bridge: { cap(capability: string, op: string, args: unknown): Promise<unknown> } = mini;
    const cap = vi.spyOn(bridge, "cap").mockImplementation(async (_cap, op, args) => {
      if (op !== "compareExchange") throw new Error("Unexpected ordinary-tab fixture capability");
      const a = args as { key: string; expected: { value: unknown }; replacement: { value: unknown }; expectedWorkspace?: string };
      return { swapped: await swap(a.key, a.expected.value, a.replacement.value, a.expectedWorkspace) };
    });
    const set = vi.spyOn(mini.kv, "set").mockResolvedValue();
    const change = (next: Partial<typeof first>) => {
      context = { ...first, ...next };
      for (const cb of listeners) cb();
    };
    return {
      S, mini, first, saved, change, get, exchange, cap, set,
      retireReview: () => { review = false; },
      pauseRead: () => nextRead = gate(),
      pauseCAS: (conflict: boolean) => { const pause = gate(); nextCAS = { gate: pause, conflict }; return pause; },
      open: (identity: string | null = profile) => S.commitReviewedBackgroundTab(address, identity, () => review),
      seen: () => [...saved].filter(([, state]) => state.tabs.some(tab => tab.url === address)).map(([workspace]) => workspace),
      close: () => { current.mockRestore(); listen.mockRestore(); get.mockRestore(); exchange.mockRestore(); cap.mockRestore(); set.mockRestore(); },
    };
  }

  it("never saves the approved A page into B after an unrelated queue slot", async () => {
    const f = await setup();
    const gate = f.pauseRead();
    try {
      const ordinary = f.S.dispatch({ type: "open", id: "ordinary", url: "mini://newtab", now: 2 });
      await gate.entered;
      const asked = f.open();
      f.change({ workspace: "workspace-b", project: "project-b" });
      gate.release();
      await ordinary;
      const result = await asked;
      expect(f.seen(), "no reviewed URL may enter workspace B from A").toEqual([]);
      expect(result).toBeUndefined();
      expect(f.exchange).not.toHaveBeenCalled();
      expect(f.S.tabs.peek().tabs.some(tab => tab.url === address)).toBe(false);
    } finally { gate.release(); f.close(); }
  });

  it.each(["workspace", "project", "account", "org", "away and back", "review"] as const)(
    "retires a reviewed tab during a guarded read (%s)", async changed => {
      const f = await setup();
      const gate = f.pauseRead();
      try {
        const asked = f.open();
        await gate.entered;
        const paintedBefore = f.S.tabs.peek().tabs.some(tab => tab.url === address);
        if (changed === "review") f.retireReview();
        else if (changed === "away and back") { f.change({ project: "intermediate" }); f.change({}); }
        else f.change({ [changed]: "different" });
        gate.release();
        const result = await asked;
        expect(f.seen()).toEqual([]);
        expect(paintedBefore).toBe(false);
        expect(result).toBeUndefined();
        expect(f.exchange).not.toHaveBeenCalled();
        expect(f.set).not.toHaveBeenCalled();
      } finally { gate.release(); f.close(); }
    },
  );

  it("does not retry a conflicting reviewed tab save once the context changed", async () => {
    const f = await setup();
    const gate = f.pauseCAS(true);
    try {
      const asked = f.open();
      await gate.entered;
      const reads = f.get.mock.calls.length;
      f.change({ project: "different" });
      gate.release();
      expect(await asked).toBeUndefined();
      expect(f.exchange).toHaveBeenCalledTimes(1);
      expect(f.get).toHaveBeenCalledTimes(reads);
      expect(f.seen()).toEqual([]);
      expect(f.S.tabs.peek().tabs.some(tab => tab.url === address)).toBe(false);
    } finally { gate.release(); f.close(); }
  });

  it("does not publish into B after an acknowledged A write returns", async () => {
    const f = await setup();
    const gate = f.pauseCAS(false);
    try {
      const asked = f.open();
      await gate.entered;
      f.change({ workspace: "workspace-b", project: "project-b" });
      f.S.tabs.value = structuredClone(f.saved.get("workspace-b")!);
      gate.release();
      expect(await asked).toBeUndefined();
      expect(f.seen()).toEqual([f.first.workspace]);
      expect(f.S.tabs.peek().tabs.map(t => t.id)).toEqual(["b-home"]);
      expect(f.exchange).toHaveBeenCalledTimes(1);
    } finally { gate.release(); f.close(); }
  });

  it.each([null, profile])("commits exactly one reviewed background tab with profile %s", async identity => {
    const f = await setup();
    const gate = f.pauseCAS(false);
    try {
      const asked = f.open(identity);
      await gate.entered;
      expect(f.S.tabs.peek().tabs.map(t => t.id)).toEqual(["a-home"]);
      gate.release();
      const id = await asked;
      expect(id).toBeDefined();
      const checkTab = (state?: TabsState) => {
        expect(state?.activeId).toBe("a-home");
        expect(state?.tabs.map(t => t.id)).toEqual(["a-home", id]);
        expect(state?.tabs[1]).toMatchObject({ id, url: address, private: false, agent: false });
        expect(state?.tabs[1]?.profile).toBe(identity ?? undefined);
      };
      checkTab(f.saved.get(f.first.workspace));
      checkTab(f.S.tabs.peek());
      expect(f.exchange).toHaveBeenCalledTimes(1);
      expect(f.exchange.mock.calls[0]?.[3]).toBe(f.first.workspace);
      expect(f.set).not.toHaveBeenCalled();
      expect(f.cap).not.toHaveBeenCalled();
    } finally { gate.release(); f.close(); }
  });

  it.each(["empty", "snoozed", "private-only"] as const)(
    "restores a reviewed tab in the background after restart (%s public selection)", async selection => {
      const f = await setup(selection);
      let stored: TabsState | undefined;
      let id: string | undefined;
      try {
        id = await f.open(null);
        stored = f.saved.get(f.first.workspace);
        expect(id).toBeDefined();
        expect(stored?.tabs.some(tab => tab.id === id && tab.url === address)).toBe(true);
        expect(f.S.tabs.peek().activeId).not.toBe(id);
        if (selection === "private-only") expect(f.S.tabs.peek().activeId).toBe("a-private");
        expect(f.exchange).toHaveBeenCalledExactlyOnceWith(KV.tabs, expect.anything(), stored, f.first.workspace);
      } finally { f.close(); }

      // A fresh Browser module graph and its real boot path read the exact saved public root.
      await f.mini.kv.set(KV.tabs, stored);
      const restarted = await start();
      expect(restarted.S.tabs.peek().tabs.some(tab => tab.id === id)).toBe(true);
      expect(restarted.S.tabs.peek().activeId).toBeNull();
      expect(stored?.activeId).toBeNull();
    },
  );

  it("keeps the ordinary tab save fallback when no public tab was active", async () => {
    const f = await setup("empty");
    try {
      await f.S.dispatch({ type: "open", id: "ordinary-background", url: "mini://newtab", activate: false, now: 9 });
      expect(f.saved.get(f.first.workspace)?.activeId).toBe("ordinary-background");
      expect(f.cap).toHaveBeenCalledTimes(1);
      expect(f.exchange).not.toHaveBeenCalled();
    } finally { f.close(); }
  });

  it("never uses unguarded storage if the reviewed commit cannot be confirmed", async () => {
    const f = await setup();
    try {
      f.exchange.mockResolvedValueOnce(undefined);
      await expect(f.open()).rejects.toThrow("could not confirm the reviewed tab");
      expect(f.set).not.toHaveBeenCalled();
      expect(f.cap).not.toHaveBeenCalled();
      expect(f.seen()).toEqual([]);
      expect(f.S.tabs.peek().tabs.some(tab => tab.url === address)).toBe(false);
    } finally { f.close(); }
  });
});
