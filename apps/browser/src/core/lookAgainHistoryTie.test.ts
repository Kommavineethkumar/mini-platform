// Look again (Labs): kept page text goes once History has no visit to the page any more (core/lookAgainHistoryTie.ts), and the
// store's two ways to forget by row and by profile.
import { describe, expect, it } from "vitest";
import { HISTORY_TIE_GRACE_MS, clearCovers, clearedVerdict, readHistoryCleared, tieVerdict, visitBook, visitFor } from "./lookAgainHistoryTie";
import { LOOK_KV, createSnapshotStore, snapshotKey, type SnapshotKv } from "./lookAgain";
import type { HistoryEntry } from "./types";

const visit = (url: string, over: Partial<HistoryEntry> = {}): HistoryEntry => ({ url, title: "", visitedAt: 1000, by: "you", ...over });
const key = (url: string, profile?: string) => snapshotKey(url, profile);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a visit book"); return v; };

describe("visitBook", () => {
  it("can't tell anything from a list it cannot read", () => {
    expect(visitBook(undefined)).toBeNull();
    expect(visitBook({ entries: [] })).toBeNull();
  });

  it("files the person's visits as Look again files pages: no fragment, no tracking, by profile", () => {
    const book = must(visitBook([
      visit("https://news.example/story?utm_source=x#c"),
      visit("https://docs.example/a", { profile: "project-acme" }),
      visit("https://agent.example/b", { by: "agent", run: "r1" }),
    ]));
    expect(book.keys.has(key("https://news.example/story"))).toBe(true);
    expect(book.keys.has(key("https://docs.example/a", "project-acme"))).toBe(true);
    expect(book.keys.has(key("https://docs.example/a"))).toBe(false); // the personal profile never visited it
    expect(book.keys.has(key("https://agent.example/b"))).toBe(false); // an agent's visit is not the person's
    expect(book.full).toBe(false);
  });

  it("knows when the list is at its cap, and its oldest visit", () => {
    const book = must(visitBook([visit("https://a.example/", { visitedAt: 50 }), visit("https://b.example/", { visitedAt: 70 })], 2));
    expect(book).toMatchObject({ full: true, oldest: 50 });
    expect(visitBook([])).toMatchObject({ full: false, oldest: Infinity });
  });
});

describe("tieVerdict", () => {
  const now = 10_000_000;
  const old = now - HISTORY_TIE_GRACE_MS - 1;
  const book = must(visitBook([visit("https://kept.example/")]));

  it("keeps a page History still has a visit to", () => {
    expect(tieVerdict({ k: key("https://kept.example/"), seen: old }, book, now)).toBe("keep");
  });

  it("forgets a page whose visits are gone", () => {
    expect(tieVerdict({ k: key("https://gone.example/"), seen: old }, book, now)).toBe("forget");
    expect(tieVerdict({ k: key("https://gone.example/"), seen: old }, must(visitBook([])), now)).toBe("forget");
  });

  it("waits on a page read in the last minute, whose visit may still be on its way", () => {
    expect(tieVerdict({ k: key("https://new.example/"), seen: now - 5_000 }, book, now)).toBe("wait");
  });

  it("keeps a page read before the oldest visit of a full list, which may only have aged out of the cap", () => {
    const full = must(visitBook([visit("https://a.example/", { visitedAt: 5_000_000 })], 1));
    expect(tieVerdict({ k: key("https://gone.example/"), seen: 4_000_000 }, full, now)).toBe("keep");
    expect(tieVerdict({ k: key("https://gone.example/"), seen: 6_000_000 }, full, now)).toBe("forget");
  });
});

describe("a partial clear (the visit a reading came from is gone, an older one is left)", () => {
  const now = 10_000_000;
  const hour = 3_600_000;
  const url = "https://news.example/story";

  it("knows each page's newest visit, by profile, leaving out the agent's", () => {
    const book = must(visitBook([
      visit(url, { visitedAt: 100 }),
      visit(`${url}#c`, { visitedAt: 300 }),
      visit(url, { visitedAt: 200 }),
      visit(url, { visitedAt: 900, by: "agent", run: "r1" }),
      visit(url, { visitedAt: 400, profile: "project-acme" }),
    ]));
    expect(book.newest.get(key(url))).toBe(300);
    expect(book.newest.get(key(url, "project-acme"))).toBe(400);
  });

  it("finds the visit a reading came from: the person's newest to that page in that profile, not after the reading", () => {
    const list = [
      visit(`${url}?utm_source=mail`, { visitedAt: 100 }),
      visit(url, { visitedAt: 500 }),
      visit(url, { visitedAt: 700, by: "agent", run: "r1" }),
      visit(url, { visitedAt: 600, profile: "project-acme" }),
      visit("https://other.example/", { visitedAt: 650 }),
      visit(url, { visitedAt: 900 }),
    ];
    expect(visitFor(list, url, undefined, 800)).toBe(500);
    expect(visitFor(list, url, undefined, 1000)).toBe(900);
    expect(visitFor(list, url, "project-acme", 1000)).toBe(600);
    expect(visitFor(list, url, undefined, 50)).toBeUndefined();
    expect(visitFor(undefined, url, undefined, 1000)).toBeUndefined();
    expect(visitFor([{ nope: true }], url, undefined, 1000)).toBeUndefined();
  });

  it("forgets a page whose reading came from a deleted visit, though an older visit is left", () => {
    // Visited yesterday and again half an hour ago; "Last hour" deleted the recent visit only.
    const book = must(visitBook([visit(url, { visitedAt: now - 24 * hour })]));
    expect(tieVerdict({ k: key(url), seen: now - hour / 2, v: now - hour / 2 }, book, now)).toBe("forget");
  });

  it("keeps a page whose reading came from a visit still there, or from a later one it merged into", () => {
    const book = must(visitBook([visit(url, { visitedAt: now - 24 * hour }), visit(url, { visitedAt: now - 2 * hour })]));
    expect(tieVerdict({ k: key(url), seen: now - 2 * hour, v: now - 2 * hour }, book, now)).toBe("keep");
    expect(tieVerdict({ k: key(url), seen: now - 3 * hour, v: now - 3 * hour }, book, now)).toBe("keep");
  });

  it("keeps a page with no visit on record, as before: a reload History never recorded does not count against it", () => {
    const book = must(visitBook([visit(url, { visitedAt: now - 24 * hour })]));
    expect(tieVerdict({ k: key(url), seen: now - hour / 2 }, book, now)).toBe("keep");
  });

  it("asks nothing new of a page with no visits left: the rules before decide", () => {
    const full = must(visitBook([visit("https://a.example/", { visitedAt: 5_000_000 })], 1));
    expect(tieVerdict({ k: key(url), seen: 4_000_000, v: 4_000_000 }, full, now)).toBe("keep");
    expect(tieVerdict({ k: key(url), seen: now - 5_000, v: now - 6_000 }, must(visitBook([])), now)).toBe("wait");
  });
});

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}
const text = "One two three four five six seven eight nine ten. ".repeat(6);

describe("the store", () => {
  it("forgetRows deletes the picked pages and their index rows, and answers their keys", async () => {
    const kv = memKv();
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => 1000 });
    await store.record({ url: "https://a.example/", text });
    await store.record({ url: "https://b.example/", text });
    const gone = await store.forgetRows((r) => r.k === key("https://a.example/"));
    expect(gone).toEqual([key("https://a.example/")]);
    expect(await store.read("https://a.example/")).toBeUndefined();
    expect(await store.read("https://b.example/")).toBeDefined();
    expect(kv.m.has(LOOK_KV.page(key("https://a.example/")))).toBe(false);
    expect(await store.count()).toBe(1);
    expect(await store.forgetRows(() => false)).toEqual([]);
  });

  it("files the visit each reading came from with the page's row, and keeps it through a reading with none", async () => {
    const kv = memKv();
    let t = 1000;
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => t });
    const row = async () => ((await kv.get<{ rows: { k: string; v?: number }[] }>(LOOK_KV.index))?.rows ?? []).find((r) => r.k === key("https://a.example/"));
    await store.record({ url: "https://a.example/", text });
    expect(await row()).not.toHaveProperty("v");
    t = 2000;
    await store.record({ url: "https://a.example/", text, visit: 1990 });
    expect((await row())?.v).toBe(1990);
    t = 3000;
    await store.record({ url: "https://a.example/", text });
    expect((await row())?.v).toBe(1990);
    t = 4000;
    await store.record({ url: "https://a.example/", text, visit: 3990 });
    expect((await row())?.v).toBe(3990);
    await store.forgetRows(() => false);
    expect((await row())?.v).toBe(3990);
  });

  it("forgetProfile deletes every page kept in that profile and no other", async () => {
    const kv = memKv();
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => 1000 });
    await store.record({ url: "https://a.example/", text, profile: "project-acme" });
    await store.record({ url: "https://b.example/", text, profile: "project-acme" });
    await store.record({ url: "https://a.example/", text });
    await store.record({ url: "https://c.example/", text, profile: "project-other" });
    expect(await store.forgetProfile("project-acme")).toBe(2);
    expect(await store.read("https://a.example/", "project-acme")).toBeUndefined();
    expect(await store.read("https://b.example/", "project-acme")).toBeUndefined();
    expect(await store.read("https://a.example/")).toBeDefined();
    expect(await store.read("https://c.example/", "project-other")).toBeDefined();
    expect(await store.count()).toBe(2);
  });
});

describe("the shell's word that browsing data was deleted", () => {
  const now = 10_000_000;
  const hour = 3_600_000;

  it("reads a range of times, and nothing else", () => {
    expect(readHistoryCleared({ until: now })).toEqual({ until: now });
    expect(readHistoryCleared({ since: now - hour, until: now, url: "https://a.example/" })).toEqual({ since: now - hour, until: now });
    for (const bad of [undefined, null, 5, "x", {}, { until: "now" }, { until: Number.NaN }, { since: "x", until: now }, { since: now + 1, until: now }]) {
      expect(readHistoryCleared(bad)).toBeNull();
    }
  });

  it("covers readings inside the range only", () => {
    const lastHour = { since: now - hour, until: now };
    expect(clearCovers(lastHour, now - 1)).toBe(true);
    expect(clearCovers(lastHour, now - hour)).toBe(true);
    expect(clearCovers(lastHour, now - hour - 1)).toBe(false);
    expect(clearCovers(lastHour, now + 1)).toBe(false); // read after the clear was asked
    expect(clearCovers({ until: now }, 0)).toBe(true);
  });

  it("forgets a page read in the range whatever History says, and judges the rest as before", () => {
    const book = must(visitBook([visit("https://kept.example/", { visitedAt: now - 2 * hour })]));
    const lastHour = { since: now - hour, until: now };
    // Read a moment ago with its visit still on its way: the ordinary check would wait.
    expect(tieVerdict({ k: key("https://new.example/"), seen: now - 1_000 }, book, now)).toBe("wait");
    expect(clearedVerdict({ k: key("https://new.example/"), seen: now - 1_000 }, book, now, lastHour)).toBe("forget");
    // Its visit still listed, but read inside the range.
    expect(clearedVerdict({ k: key("https://kept.example/"), seen: now - 10 }, book, now, lastHour)).toBe("forget");
    // Read before the range, with its visit kept.
    expect(clearedVerdict({ k: key("https://kept.example/"), seen: now - 2 * hour }, book, now, lastHour)).toBe("keep");
    // Read before the range, with no visit left.
    expect(clearedVerdict({ k: key("https://gone.example/"), seen: now - 2 * hour }, book, now, lastHour)).toBe("forget");
    // A list that can't be read: only the range decides.
    expect(clearedVerdict({ k: key("https://gone.example/"), seen: now - 2 * hour }, null, now, lastHour)).toBe("keep");
    expect(clearedVerdict({ k: key("https://gone.example/"), seen: now - 10 }, null, now, lastHour)).toBe("forget");
  });
});
