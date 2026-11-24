// Browser tabs across a restart (wave 2, Task 10). Tabs are saved in storage.kv (`browser.tabs`, private tabs in
// `browser.private`; state.ts pushTabs/boot). A restart is a fresh module graph over the same store: what comes back is the
// tab list in order, each tab's URL and title, and the active tab. Private tabs never come back and are never in
// `browser.tabs`. A saved value that is corrupt or larger than storage.kv keeps must not throw: the Browser starts with no
// tabs (the Start page) and the next change saves a good value over it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KV } from "./core/types";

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
