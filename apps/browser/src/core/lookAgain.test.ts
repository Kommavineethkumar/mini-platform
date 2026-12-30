import { describe, expect, it } from "vitest";
import {
  KEEP_MS, LOOK_KV, MAX_TEXT_CHARS, applyCapture, changedSince, createSnapshotStore, expire, looksSignedIn, mayKeep, normalisePageUrl,
  pruneIndex, snapshotKey, type SnapshotKv,
} from "./lookAgain";

const DAY = 24 * 60 * 60 * 1000;

/** An in-memory storage.kv with the operations the store uses. */
function memKv(opts: { cas?: boolean } = {}) {
  const m = new Map<string, unknown>();
  const clone = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return clone(m.get(k)) as T | undefined; },
    async set(k, v) { m.set(k, clone(v)); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
    async deleteMany(keys) { for (const k of keys) m.delete(k); },
  };
  if (opts.cas) kv.compareExchange = async (k, expected, next) => {
    if (JSON.stringify(m.get(k)) !== JSON.stringify(expected)) return false;
    m.set(k, clone(next));
    return true;
  };
  return kv;
}

const words = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");

describe("addresses", () => {
  it("drops the fragment, tracking parameters and credentials, keeps the rest", () => {
    expect(normalisePageUrl("https://News.example/a/b?id=7&utm_source=x&fbclid=y#top")).toBe("https://news.example/a/b?id=7");
    expect(normalisePageUrl("https://a.example/?utm_medium=mail")).toBe("https://a.example/");
    expect(normalisePageUrl("http://user:pw@a.example/p?q=1&gclid=2")).toBe("http://a.example/p?q=1");
  });

  it("refuses anything that is not http(s)", () => {
    for (const u of ["mini://history", "file:///etc/passwd", "about:blank", "data:text/html,hi", "javascript:alert(1)", "not a url", ""]) {
      expect(normalisePageUrl(u)).toBeNull();
    }
  });

  it("keys one page per profile", () => {
    const u = "https://a.example/";
    expect(snapshotKey(u)).toBe(snapshotKey(u));
    expect(snapshotKey(u)).not.toBe(snapshotKey(u, "project-x"));
    expect(snapshotKey(u)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("guesses sign-in pages cheaply: a password field or an account address", () => {
    expect(looksSignedIn("https://a.example/news", '<form><input type="password" name="p"></form>')).toBe(true);
    expect(looksSignedIn("https://accounts.example.com/x")).toBe(true);
    expect(looksSignedIn("https://a.example/login?next=/")).toBe(true);
    expect(looksSignedIn("https://a.example/settings/profile")).toBe(true);
    expect(looksSignedIn("https://a.example/blog/how-to-log-in-faster")).toBe(false);
    expect(looksSignedIn("https://news.example/world/2026/story", "<p>text</p>")).toBe(false);
  });

  it("never keeps private or agent tabs, or with the switch off", () => {
    const tab = { url: "https://a.example/", private: false, agent: false };
    expect(mayKeep(tab, true)).toBe(true);
    expect(mayKeep(tab, false)).toBe(false);
    expect(mayKeep({ ...tab, private: true }, true)).toBe(false);
    expect(mayKeep({ ...tab, agent: true }, true)).toBe(false);
    expect(mayKeep({ ...tab, url: "mini://newtab" }, true)).toBe(false);
  });
});

describe("versions", () => {
  const url = "https://a.example/";
  it("keeps the latest and the one before; the same text only moves 'seen'", () => {
    const a = applyCapture(undefined, { url, text: "one" }, 1000);
    expect(a).toEqual({ url, latest: { text: "one", at: 1000, seen: 1000 } });
    const same = applyCapture(a, { url, text: "one" }, 2000);
    expect(same.latest).toEqual({ text: "one", at: 1000, seen: 2000 });
    const b = applyCapture(same, { url, text: "two" }, 3000);
    expect(b.latest).toEqual({ text: "two", at: 3000, seen: 3000 });
    expect(b.prev).toEqual({ text: "one", at: 1000, seen: 2000 });
    const c = applyCapture(b, { url, text: "three" }, 4000);
    expect(c.prev?.text).toBe("two");
  });

  it("caps a version's text", () => {
    const s = applyCapture(undefined, { url, text: "x".repeat(MAX_TEXT_CHARS + 50) }, 1);
    expect(s.latest.text.length).toBe(MAX_TEXT_CHARS);
  });

  it("drops versions not seen for 30 days", () => {
    const s = { url, latest: { text: "new", at: 40 * DAY, seen: 40 * DAY }, prev: { text: "old", at: 0, seen: 5 * DAY } };
    expect(expire(s, 40 * DAY)).toEqual({ url, latest: s.latest });
    expect(expire(s, 40 * DAY + KEEP_MS + 1)).toBeUndefined();
  });

  it("replaces a snapshot filed for another address or profile", () => {
    const other = applyCapture(undefined, { url: "https://b.example/", text: "b" }, 1);
    expect(applyCapture(other, { url, text: "a" }, 2)).toEqual({ url, latest: { text: "a", at: 2, seen: 2 } });
  });
});

describe("pruneIndex", () => {
  const limits = { keepMs: KEEP_MS, maxPages: 3, maxTotalChars: 100, maxTextChars: 50 };
  it("drops expired rows, then the least recently seen past the page cap", () => {
    const now = 100 * DAY;
    const rows = [
      { k: "old", seen: now - KEEP_MS - 1, size: 1 },
      { k: "a", seen: now - 1, size: 1 }, { k: "b", seen: now - 2, size: 1 }, { k: "c", seen: now - 3, size: 1 }, { k: "d", seen: now - 4, size: 1 },
    ];
    const r = pruneIndex(rows, now, limits);
    expect(r.keep.map((x) => x.k)).toEqual(["a", "b", "c"]);
    expect(r.drop.sort()).toEqual(["d", "old"]);
  });

  it("holds the total size cap", () => {
    const r = pruneIndex([{ k: "a", seen: 3, size: 60 }, { k: "b", seen: 2, size: 30 }, { k: "c", seen: 1, size: 30 }], 3, limits);
    expect(r.keep.map((x) => x.k)).toEqual(["a", "b"]);
    expect(r.drop).toEqual(["c"]);
  });
});

describe("changedSince", () => {
  it("counts paragraphs added and removed", () => {
    expect(changedSince("A\n\nB\n\nC", "A\n\nB\n\nC")).toEqual({ added: 0, removed: 0, unchanged: 3, summary: "No changes" });
    expect(changedSince("A\n\nB", "A\n\nB\n\nC")).toMatchObject({ added: 1, removed: 0, summary: "1 paragraph added" });
    expect(changedSince("A\n\nB\n\nC", "A")).toMatchObject({ added: 0, removed: 2, summary: "2 paragraphs removed" });
    expect(changedSince("A\n\nB", "A\n\nB edited\n\nD")).toMatchObject({ added: 2, removed: 1, unchanged: 1, summary: "2 paragraphs added, 1 removed" });
  });

  it("ignores whitespace and moved paragraphs, and counts repeats", () => {
    expect(changedSince("A  one\n\nB", "B\n\n\nA one ")).toMatchObject({ added: 0, removed: 0, unchanged: 2 });
    expect(changedSince("A\n\nA", "A")).toMatchObject({ removed: 1, unchanged: 1 });
    expect(changedSince("", "")).toMatchObject({ summary: "No changes" });
  });
});

describe("the store", () => {
  const url = "https://news.example/story?id=1";
  const make = (opts: { on?: () => boolean; now?: () => number; limits?: Parameters<typeof createSnapshotStore>[0]["limits"]; cas?: boolean } = {}) => {
    const kv = memKv({ cas: opts.cas });
    const store = createSnapshotStore({ kv, enabled: opts.on ?? (() => true), now: opts.now, limits: opts.limits });
    return { kv, store };
  };

  it("keeps nothing while switched off", async () => {
    const { kv, store } = make({ on: () => false });
    expect(await store.record({ url, text: words(50) })).toBe(false);
    expect(kv.m.size).toBe(0);
  });

  it("keeps a page under its normalised address, with the version before", async () => {
    let t = 1000;
    const { kv, store } = make({ now: () => t, cas: true });
    expect(await store.record({ url: `${url}&utm_source=x#c`, text: "first" })).toBe(true);
    t = 2000;
    await store.record({ url, text: "second" });
    const s = await store.read(url);
    expect(s?.latest.text).toBe("second");
    expect(s?.prev?.text).toBe("first");
    expect(await store.count()).toBe(1);
    expect(await kv.get(LOOK_KV.index)).toEqual({ v: 1, rows: [{ k: snapshotKey("https://news.example/story?id=1"), seen: 2000, size: 11 }] });
  });

  it("answers the keys of the pages kept now, per profile, from the index alone", async () => {
    let t = 1000;
    const { store } = make({ now: () => t, limits: { keepMs: 5000 } });
    await store.record({ url, text: "personal" });
    await store.record({ url, profile: "project-a", text: "work" });
    expect(await store.keptKeys()).toEqual(new Set([snapshotKey(url), snapshotKey(url, "project-a")]));
    t = 7000;
    expect((await store.keptKeys()).size).toBe(0);
  });

  it("never keeps a page that is not http(s) or looks like a sign-in", async () => {
    const { kv, store } = make();
    expect(await store.record({ url: "mini://history", text: "x" })).toBe(false);
    expect(await store.record({ url: "https://a.example/account/orders", text: "x" })).toBe(false);
    expect(kv.m.size).toBe(0);
  });

  it("keeps profiles apart", async () => {
    const { store } = make();
    await store.record({ url, text: "personal" });
    await store.record({ url, profile: "project-a", text: "work" });
    expect((await store.read(url))?.latest.text).toBe("personal");
    expect((await store.read(url, "project-a"))?.latest.text).toBe("work");
    expect(await store.count()).toBe(2);
  });

  it("is capped: the least recently seen page goes", async () => {
    let t = 1;
    const { kv, store } = make({ now: () => t++, limits: { maxPages: 2 } });
    await store.record({ url: "https://a.example/1", text: "1" });
    await store.record({ url: "https://a.example/2", text: "2" });
    await store.record({ url: "https://a.example/3", text: "3" });
    expect(await store.count()).toBe(2);
    expect(await store.read("https://a.example/1")).toBeUndefined();
    expect(kv.m.has(LOOK_KV.page(snapshotKey("https://a.example/1")))).toBe(false);
    expect((await store.read("https://a.example/3"))?.latest.text).toBe("3");
  });

  it("forgets pages after 30 days", async () => {
    let t = 0;
    const { kv, store } = make({ now: () => t });
    await store.record({ url: "https://a.example/old", text: "old" });
    t = KEEP_MS + DAY;
    expect(await store.read("https://a.example/old")).toBeUndefined();
    expect(await store.count()).toBe(0);
    await store.record({ url: "https://a.example/new", text: "new" });
    expect(kv.m.has(LOOK_KV.page(snapshotKey("https://a.example/old")))).toBe(false);
    expect(await store.count()).toBe(1);
  });

  it("forgets one page, or everything (orphans included)", async () => {
    const { kv, store } = make();
    await store.record({ url: "https://a.example/1", text: "1" });
    await store.record({ url: "https://a.example/2", text: "2" });
    await store.forgetPage("https://a.example/1#x");
    expect(await store.read("https://a.example/1")).toBeUndefined();
    expect(await store.count()).toBe(1);
    await kv.set(LOOK_KV.page("orphan"), { url: "https://z.example/", latest: { text: "z", at: 1, seen: 1 } });
    await kv.set("browser.history", ["kept"]);
    await store.forgetAll();
    expect([...kv.m.keys()]).toEqual(["browser.history"]);
  });

  it("a write that started before Forget does not survive it", async () => {
    let on = true;
    const { kv, store } = make({ on: () => on });
    const write = store.record({ url, text: "x" });
    const forget = store.forgetAll();
    on = false;
    const late = store.record({ url, text: "y" });
    await Promise.all([write, forget, late]);
    expect(kv.m.size).toBe(0);
  });
});

describe("two windows over one store", () => {
  const TEXT = words(60), sitesKept = (kv: ReturnType<typeof memKv>) => JSON.stringify(kv.m.get(LOOK_KV.meta) ?? {});
  it.each([[true], [false]])("a site forgotten in one window is not written back by the other (compare and swap: %s)", async (cas) => {
    const kv = memKv({ cas }), here = createSnapshotStore({ kv, enabled: () => true }), there = createSnapshotStore({ kv, enabled: () => true });
    await here.record({ url: "https://secret.example/a", text: TEXT });
    await there.record({ url: "https://news.example/b", text: TEXT });
    expect(sitesKept(kv)).toContain("secret.example");
    await there.forgetSite("secret.example");
    await here.record({ url: "https://news.example/c", text: TEXT });
    expect(sitesKept(kv)).not.toContain("secret.example");
    await there.forgetAll();
    await here.record({ url: "https://last.example/d", text: TEXT });
    expect(sitesKept(kv)).not.toContain("news.example");
    expect(sitesKept(kv)).toContain("last.example");
  });
});
