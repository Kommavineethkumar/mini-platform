// @vitest-environment happy-dom
// Say no to cookie notices, the live half: which pages are watched, what an answer from the page means, and what is kept. The page
// is pretend here; the script itself is tested in core/notices.page.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoticeAnswer } from "./core/notices";
import type { Tab } from "./core/types";

const store = new Map<string, unknown>(), toast = vi.fn(), set = vi.fn();
const fake = vi.hoisted(() => ({ heard: [] as ((e: unknown) => void)[], get: async (_k: string): Promise<unknown> => undefined }));
vi.mock("./mini", async (real) => {
  const m = await real<typeof import("./mini")>();
  const mine: Record<string, unknown> = {
    app: { id: "dev.mini.browser" }, context: { workspace: "w" }, on: (event: string, f: (e: unknown) => void) => { if (event === "storage.changed") fake.heard.push(f); return () => { fake.heard = fake.heard.filter((x) => x !== f); }; }, ui: { toast, toastError: vi.fn() },
    kv: { get: (k: string) => fake.get(k), set: async (k: string, v: unknown) => { set(k, v); store.set(k, v); } },
  };
  return { ...m, mini: new Proxy(m.mini, { get: (t, k) => (typeof k === "string" && k in mine ? mine[k] : Reflect.get(t, k)) }) };
});
const P = await import("./pages");
const { settings, tabs } = await import("./state");
const { noticeMark, noticeResults } = await import("./noticesLab");
const N = await import("./notices");
const { occlude } = await import("./shell");

const T = "t1", DOC = "0123456789abcdef", DOC2 = "fedcba9876543210";
/** What the page answers: null until the script is in it. */
let page: Partial<NoticeAnswer> | null = null, installed = 0, back = true, open = true, next: (() => void) | null = null;
const calls: string[] = [];
const run = vi.fn(async (_id: string, script: string): Promise<unknown> => {
  const call = /t\?t\.(\w+)\(/.exec(script)?.[1] ?? "install";
  calls.push(call);
  if (call === "install") { installed++; page ??= {}; return true; }
  if (page === null) return null;
  if (call === "bringBack") return back;
  if (call === "open") return open;
  if (call === "stop") return true;
  next?.();
  return { id: DOC, state: "looking", how: "no", host: "news.example", over: false, ...page };
});
vi.mock("./webview", async (real) => { const m = await real<typeof import("./webview")>(); return { ...m, wv: { ...m.wv, eval: (id: string, s: string) => run(id, s) } }; });

const tab = (p: Partial<Tab> = {}): Tab => ({ id: T, url: "https://news.example/", title: "News", pinned: false, private: false, agent: false, lastActive: 1, ...p }) as Tab;
const front = (t: Tab, active = true) => { tabs.value = { tabs: [t, tab({ id: "other", url: "mini://history" })], groups: [], activeId: active ? t.id : "other", rev: 1 }; };
const load = (n = 1) => { P.pages.value = { [T]: { wvId: "w1", loading: false, loadStart: n } }; };
const lab = (on: boolean) => { settings.value = { ...settings.peek(), labsNotices: on }; };
const go = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const kept = () => store.get("browser.notices");

beforeEach(() => {
  vi.useFakeTimers(); store.clear(); fake.get = async (k) => store.get(k); toast.mockReset(); set.mockReset(); run.mockClear(); calls.length = 0;
  page = null; installed = 0; back = true; open = true; next = null; P.visible.value = true;
  front(tab()); load(); lab(true); N.startNotices();
});
afterEach(async () => { N.resetNotices(); lab(false); await go(10); P.pages.value = {}; tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; vi.useRealTimers(); });

it("a site turned off in another window is left alone in this one too", async () => {
  front(tab(), false);
  await go(100);
  store.set("browser.notices", { answered: 0, off: ["news.example"], told: true });
  for (const f of fake.heard) f({ appId: "dev.mini.browser", workspace: "w", key: "browser.notices" });
  await go(100);
  expect(N.noticesHere(tab())).toBe(false);
  front(tab());
  await go(20_000);
  expect(installed).toBe(0);
});

describe("which page is watched", () => {
  it("the one in front: the script goes in once, is asked a few times, and then no more", async () => {
    await go(20_000);
    expect(installed).toBe(1);
    const n = calls.length;
    expect(n).toBeLessThan(20);
    await go(120_000);
    expect(calls.length).toBe(n);
  });
  it.each([["an Agent's tab", { agent: true }], ["an Agent's tab the person took over", { agent: true, control: "person" as const }], ["a page of Mini's own", { url: "mini://history" }]])("never %s", async (_n, p) => {
    await go(50); run.mockClear(); front(tab({ id: T, ...p })); load(2);
    await go(15_000);
    expect(run).not.toHaveBeenCalled();
  });
  it("not one behind another, and not while the Browser is out of sight; it is once looked at", async () => {
    front(tab(), false); await go(50); run.mockClear(); await go(15_000);
    expect(run).not.toHaveBeenCalled();
    P.visible.value = false; front(tab()); await go(5000);
    expect(run).not.toHaveBeenCalled();
    P.visible.value = true; await go(500);
    expect(installed).toBeGreaterThan(0);
  });
  it("nothing with the switch off, and the script is told to stop", async () => {
    await go(500); lab(false); await go(50);
    expect(calls.at(-1)).toBe("stop");
    run.mockClear(); load(3); await go(15_000);
    expect(run).not.toHaveBeenCalled();
    expect(noticeResults.value).toEqual({});
  });
  it("nothing while the kept list can't be read: a site may have been turned off", async () => {
    N.resetNotices(); await go(50); run.mockClear();
    fake.get = async () => { throw new Error("no store"); };
    N.startNotices(); load(4); await go(5000);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("a page under a dialog of Mini's", () => {
  it("is not asked while covered, and is once the dialog closes", async () => {
    const release = occlude("dialog"); await go(50); run.mockClear(); load(5); await go(20_000);
    expect(run).not.toHaveBeenCalled();
    release(); page = { state: "done" }; await go(1500);
    expect(noticeMark(T)).toBe(true);
  });
  it("a load that was watched to the end is not watched again when the person comes back to it", async () => {
    await go(20_000); run.mockClear();
    front(tab(), false); await go(50); front(tab()); await go(15_000);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("an answered notice", () => {
  it("shows the hand, is counted once, and is explained the first time only", async () => {
    page = { state: "done" }; await go(12_000);
    expect(noticeMark(T)).toBe(true);
    expect(kept()).toEqual({ answered: 1, off: [], told: true });
    expect(toast).toHaveBeenCalledOnce();
    page = { state: "done", id: DOC2 }; load(2); await go(3000);
    expect(kept()).toMatchObject({ answered: 2 });
    expect(toast).toHaveBeenCalledOnce();
  });
  it("the hand goes with the page, or stays when the answer itself loaded the page again", async () => {
    page = { state: "done" }; await go(1000);
    page = {}; load(2); await go(100);
    expect(noticeMark(T)).toBe(true);
    await go(10_000); load(3); await go(100);
    expect(noticeMark(T)).toBe(false);
    expect(noticeResults.value[T]?.said).toBe("no");
    front(tab({ url: "https://other.example/" })); await go(10);
    expect(noticeResults.value[T]).toBeUndefined();
  });
  it("a consent page of its own counts once the next page is there", async () => {
    front(tab({ url: "https://consent.google.com/m" }));
    page = { state: "leaving", host: "consent.google.com" }; await go(500);
    expect(kept()).toBeUndefined();
    page = { id: DOC2, host: "www.google.com" }; front(tab({ url: "https://www.google.com/" })); load(2); await go(500);
    expect(kept()).toMatchObject({ answered: 1 });
    expect(noticeMark(T)).toBe(true);
  });
  it("in a private tab: answered, with nothing stored, counted or said in a notice", async () => {
    front(tab({ private: true })); page = { state: "done" }; await go(1000);
    expect(noticeMark(T)).toBe(true);
    expect(set).not.toHaveBeenCalled(); expect(toast).not.toHaveBeenCalled();
    expect(await N.setNoticesHere(T, false)).toBe(true);
    expect(N.noticesHere(tab({ private: true }))).toBe(false);
    expect(N.noticesHere(tab())).toBe(true);
    expect(set).not.toHaveBeenCalled();
  });
  it("an answer about another page than the tab's is not believed", async () => {
    page = { state: "done", host: "elsewhere.example" }; await go(12_000);
    expect(noticeMark(T)).toBe(false); expect(kept()).toBeUndefined();
  });
  it("an answer that comes after the page went is dropped", async () => {
    page = { state: "done" }; next = () => { next = null; front(tab(), false); };
    await go(12_000);
    expect(kept()).toBeUndefined();
  });
});

describe("a notice Mini leaves", () => {
  it("that didn't close: the site isn't tried again", async () => {
    page = { state: "left", why: "stuck", over: true }; await go(1000);
    expect(noticeResults.value[T]).toMatchObject({ said: "left", why: "stuck" }); expect(noticeMark(T)).toBe(false);
    run.mockClear(); page = null; load(2); await go(15_000);
    expect(run).not.toHaveBeenCalled();
  });
  it("a site that loads again after every no is left alone after a few", async () => {
    for (let i = 0; i < 12; i++) { page = { state: "done", id: i.toString(16).padStart(16, "0") }; load(i + 2); await go(400); }
    expect(kept()).toMatchObject({ answered: N.LOOP_MAX });
  });
  it("one the person took over needs no word", async () => {
    page = { state: "left", why: "yours", over: true }; await go(1000);
    expect(noticeResults.value[T]).toBeUndefined();
  });
});

describe("the person's choices", () => {
  it("a site turned off is remembered and not watched; on again, it is", async () => {
    await go(300); expect(await N.setNoticesHere(T, false)).toBe(true);
    expect(kept()).toMatchObject({ off: ["news.example"] });
    N.resetNotices(); await go(50); run.mockClear(); N.startNotices(); load(2); await go(5000);
    expect(run).not.toHaveBeenCalled();
    await N.setNoticesHere(T, true); await go(500);
    expect(run).toHaveBeenCalled(); expect(kept()).toMatchObject({ off: [] });
  });
  it("show the notice again: Mini leaves that load alone, and says when the site has no way back", async () => {
    page = { state: "done" }; await go(12_000);
    const shown = N.showNotice(T); await go(2000);
    expect(await shown).toBeUndefined();
    run.mockClear(); await go(15_000); expect(run).not.toHaveBeenCalled();
    back = false; const no = N.showNotice(T); await go(3000); expect(await no).toBe(N.NO_WAY_BACK);
    back = true; open = false; const none = N.showNotice(T); await go(5000); expect(await none).toBe(N.NO_WAY_BACK);
  });
  it("a line says so only when the site has no way back, and fits the tab", async () => {
    await go(300); toast.mockReset();
    const ok = N.bringNoticeBack(tab()); await go(3000); await ok; expect(toast).not.toHaveBeenCalled();
    back = false;
    for (const [p, words] of [[false, "Forget this site"], [true, "new private tab"]] as const) { const w = N.bringNoticeBack(tab({ private: p })); await go(3000); await w; expect(toast.mock.lastCall?.[0]).toContain(words); }
  });
});
