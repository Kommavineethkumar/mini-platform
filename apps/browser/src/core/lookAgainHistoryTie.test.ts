// Look again (Labs): kept page text goes once History has no visit to the page any more (core/lookAgainHistoryTie.ts), and the
// store's two ways to forget by row and by profile.
import { describe, expect, it } from "vitest";
import { HISTORY_TIE_GRACE_MS, tieVerdict, visitBook } from "./lookAgainHistoryTie";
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
