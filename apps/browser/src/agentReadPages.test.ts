// The marks behind "Agents can only read this page": which address is which page, and the store. The refusals themselves are in
// automation.test.ts, where the real actions run.
import { beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "browser.agentReadPages";
const store = new Map<string, unknown>();
let workspace = "w1";
let failRead = false;
let failWrite = false;
let afterRead: (() => void) | undefined;
vi.mock("./mini", () => ({
  standalone: false,
  mini: {
    get context() { return { workspace }; },
    on: () => () => {},
    kv: {
      get: async (k: string) => {
        if (failRead) throw new Error("host unavailable");
        const v = store.get(`${workspace}|${k}`);
        const after = afterRead; afterRead = undefined; after?.();
        return v;
      },
      compareExchange: async (k: string, before: unknown, next: unknown) => {
        if (failWrite) throw new Error("host unavailable");
        if (store.get(`${workspace}|${k}`) !== before) return false;
        store.set(`${workspace}|${k}`, next);
        return true;
      },
    },
  },
}));
const R = await import("./agentReadPages");
const kept = () => store.get(`${workspace}|${KEY}`);
const page = (url: string, extra: { private?: boolean } = {}) => ({ url, private: false, ...extra });

beforeEach(() => { store.clear(); workspace = "w1"; failRead = false; failWrite = false; afterRead = undefined; R.readPages.value = []; });

describe("which page an address is", () => {
  it("is the site and the path, so an added query, a #fragment or a trailing slash is still that page", () => {
    const k = R.pageKey("https://docs.example/plan");
    expect(k).toBeTruthy();
    for (const same of ["https://docs.example/plan/", "https://docs.example/plan?x=1", "https://docs.example/plan#top", "https://docs.example/plan?a=b#c", "https://docs.example//plan", "https://docs.example/%70lan"]) {
      expect(R.pageKey(same), same).toBe(k);
    }
  });
  it("is another page for another path or another site", () => {
    const k = R.pageKey("https://docs.example/plan");
    for (const other of ["https://docs.example/", "https://docs.example/plan/edit", "https://docs.example/Plan", "https://other.example/plan"]) {
      expect(R.pageKey(other), other).not.toBe(k);
    }
  });
  it("is nothing for what is not a web page", () => {
    for (const none of [null, undefined, "", "about:blank", "file:///etc/hosts", "not a url", `https://docs.example/${"a".repeat(2000)}`]) expect(R.pageKey(none), String(none)).toBeNull();
  });
  it("a path that cannot be decoded is kept as written", () => {
    expect(R.pageKey("https://docs.example/%zz")).toContain("%zz");
  });
});

describe("the marks", () => {
  it("anything unusable in the store is left out", () => {
    expect(R.parseReadPages(["a/b", 3, null, "", "a/b", "x".repeat(2000)])).toEqual(["a/b"]);
    expect(R.parseReadPages({ a: 1 })).toEqual([]);
  });
  it("marking keeps the page, and marking it again or taking it off leaves the others alone", async () => {
    await R.setReadPage(page("https://a.example/one"), true);
    await R.setReadPage(page("https://a.example/two?x=1"), true);
    await R.setReadPage(page("https://a.example/two"), true);
    expect(kept()).toHaveLength(2);
    await R.setReadPage(page("https://a.example/one"), false);
    expect(R.readOnlyFor(R.readPages.value, "https://a.example/one")).toBe(false);
    expect(R.readOnlyFor(R.readPages.value, "https://a.example/two")).toBe(true);
  });
  it("a private tab and an empty tab are never marked", async () => {
    expect(await R.setReadPage(page("https://a.example/", { private: true }), true)).toBeNull();
    expect(await R.setReadPage(page("about:blank"), true)).toBeNull();
    expect(kept()).toBeUndefined();
  });
  it("another window's mark written in between is kept", async () => {
    afterRead = () => store.set(`w1|${KEY}`, ["https://b.example/other"]);
    await R.setReadPage(page("https://a.example/one"), true);
    expect(kept()).toHaveLength(2);
  });
  it("a full list refuses the new mark and never drops an old one", async () => {
    const full = Array.from({ length: R.READ_PAGES_MAX }, (_, i) => `https://a.example/${i}`);
    store.set(`w1|${KEY}`, full);
    await expect(R.setReadPage(page("https://b.example/new"), true)).rejects.toThrow(/up to 1000 pages/);
    expect(kept()).toBe(full);
  });
  it("a mark that was not saved is not shown as one", async () => {
    failWrite = true;
    await expect(R.setReadPage(page("https://a.example/one"), true)).rejects.toThrow();
    expect(R.readPages.value).toEqual([]);
  });
  it("belongs to its workspace", async () => {
    await R.setReadPage(page("https://a.example/one"), true);
    workspace = "w2";
    await expect(R.assertMayChange(page("https://a.example/one"))).resolves.toBeUndefined();
    workspace = "w1";
    await expect(R.assertMayChange(page("https://a.example/one"))).rejects.toMatchObject({ code: "denied_by_rule" });
  });
});

describe("the guard", () => {
  it("refuses when the marks cannot be read, since the page may be marked", async () => {
    failRead = true;
    await expect(R.assertMayChange(page("https://a.example/one"))).rejects.toMatchObject({ code: "upstream_error" });
  });
  it("reads the store and not what this window last drew", async () => {
    store.set(`w1|${KEY}`, [R.pageKey("https://a.example/one")]);
    expect(R.readPages.value).toEqual([]);
    await expect(R.assertMayChange(page("https://a.example/one?x"))).rejects.toMatchObject({ code: "denied_by_rule" });
  });
});
