// The Browser offers to watch a page: when it looks at all, that it shows one line once a day, and what each answer does. Stand-in pages
// and a stand-in page watcher.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

type T = { id: string; url: string; title: string; private?: boolean; agent?: unknown; profile?: string };
const URL_ = "https://shop.example/lamp";
const DAY = 86_400_000, NOW = new Date(2026, 11, 24, 15).getTime();
const activeTab = signal<T | null>(null), history = signal<{ url: string; by: string; visitedAt: number }[]>([]);
const pages = signal<Record<string, Record<string, unknown>>>({}), visible = signal(true), cover = signal(false);
const tabsNoteOffer = signal<unknown>(null), loginOffer = signal<unknown>(null);
let store: Record<string, unknown> = {}, never: string[] = [], broken = false;
const SOLD = { kind: "thing", waiting: "soldout", signIn: false, signedIn: false, busy: false }, PLAIN = { ...SOLD, kind: "plain", waiting: null };
let said: unknown = SOLD;
const evalIn = vi.fn(async (_id: string, _script: string) => said);
const toast = vi.fn<(text: string, action?: string) => void>(), toastError = vi.fn();
let pressed: (cmd: { name: string; args?: unknown }) => void = () => {};
const context = { workspace: "w1" };
vi.mock("./mini", () => ({ mini: { context, ui: { toast, toastError }, on: (_: string, fn: typeof pressed) => { pressed = fn; return () => {}; }, kv: {
  get: async (k: string) => { if (broken) throw new Error("no"); return structuredClone(store[k]) ?? null; },
  set: async (k: string, v: unknown) => { store[k] = structuredClone(v); },
} } }));
vi.mock("./state", () => ({ activeTab, history }));
vi.mock("./pages", () => ({ evalIn, pages, visible, cover }));
vi.mock("./lookAgain", () => ({ loadNeverList: async () => never }));
vi.mock("./loginOffer", () => ({ loginOffer }));
vi.mock("./tabsNoteOffer", () => ({ tabsNoteOffer }));
const { LONG_MS, SETTLE_MS, considerWatch, offerWatches, refuseWatchOffer, setWatchOffersOn, stopWatchOffers, takeWatchOffer, watchOffersOn } = await import("./watchOffer");
const { watchOffer } = await import("./watchOfferNow");

const KEY = "browser.watchOffers";
const has = vi.fn(async (_url: string) => false), start = vi.fn();
let on = true, stop = () => {};
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const go = (url: string, more: Partial<T> = {}) => { activeTab.value = { id: "t", url, title: "Lamp", ...more }; pages.value = { t: { wvId: 1, loadStart: Math.random() } }; };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW); vi.clearAllMocks(); has.mockImplementation(async () => false);
  store = {}; never = []; broken = false; said = SOLD; history.value = []; on = true; context.workspace = "w1";
  visible.value = true; cover.value = false; tabsNoteOffer.value = null; loginOffer.value = null; activeTab.value = null; pages.value = {};
  stop = offerWatches({ on: () => on, has, start });
});
afterEach(() => { stop(); vi.useRealTimers(); });

describe("when it offers", () => {
  it("shows one line after the person settled on a sold-out page", async () => {
    go(URL_);
    vi.advanceTimersByTime(SETTLE_MS - 1); await settle();
    expect(evalIn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); await settle();
    expect(watchOffer.value).toMatchObject({ tabId: "t", url: URL_, why: "soldout" });
    expect(start).not.toHaveBeenCalled();
  });
  it("gives nothing to somebody passing through", async () => {
    go(URL_); vi.advanceTimersByTime(SETTLE_MS / 2); go("https://shop.example/chair"); vi.advanceTimersByTime(SETTLE_MS / 2); await settle();
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("offers for a page somebody keeps coming back to, out of History alone, and keeps no address or count", async () => {
    said = PLAIN; go("https://exams.example/results");
    expect(await considerWatch(NOW)).toBe(false);
    history.value = [6, 3].map((h) => ({ url: "https://exams.example/results", by: "you", visitedAt: NOW - h * 3_600_000 }));
    expect(await considerWatch(NOW)).toBe(true);
    expect(watchOffer.value?.why).toBe("checking");
    expect(JSON.stringify(store)).not.toMatch(/exams|results/);
    expect(Object.keys(store)).toEqual([KEY]);
  });
  it("does not take a page that is kept in front for long as a check", async () => {
    said = PLAIN; const url = "https://exams.example/results";
    history.value = [6, 3].map((h) => ({ url, by: "you", visitedAt: NOW - h * 3_600_000 }));
    go(url); vi.setSystemTime(NOW + LONG_MS); visible.value = false; visible.value = true;
    expect(await considerWatch(NOW + LONG_MS)).toBe(false);
  });
  it("goes when the person goes on to another page, tab or workspace, or the watcher is switched off", async () => {
    for (const leave of [() => go("https://shop.example/chair"), () => { activeTab.value = { id: "u", url: URL_, title: "" }; }, () => { context.workspace = "w2"; go(URL_); }]) {
      store = {}; context.workspace = "w1"; go(URL_); expect(await considerWatch(NOW)).toBe(true);
      leave(); expect(watchOffer.value).toBeNull();
    }
  });
});

describe("where it never looks", () => {
  it.each<[string, () => void]>([
    ["a private tab", () => go(URL_, { private: true })],
    ["an agent's tab", () => go(URL_, { agent: {} })],
    ["a bank", () => go("https://netbank.example.com/offers")],
    ["an account page", () => go("https://shop.example/account/orders")],
    ["a site the person never keeps", () => { go(URL_); never = ["shop.example"]; }],
    ["any page once the offers are off", () => { go(URL_); store[KEY] = { v: 1, off: true, last: 0, noes: 0, skip: [] }; }],
    ["any page while the watcher is off", () => { go(URL_); on = false; }],
    ["any page on a day a card was suggested", () => { go(URL_); store["browser.cardOffers"] = { v: 1, last: NOW - 3_600_000, noes: 0, skip: [] }; }],
    ["any page when what was kept can't be read", () => { go(URL_); broken = true; }],
    ["a page under another line", () => { go(URL_); tabsNoteOffer.value = {}; }],
    ["a page with a sign-in field in use", () => { go(URL_); loginOffer.value = {}; }],
  ])("reads nothing on %s", async (_, set) => {
    set(); expect(await considerWatch(NOW)).toBe(false); expect(evalIn).not.toHaveBeenCalled(); expect(watchOffer.value).toBeNull();
  });
  it("offers nothing for a page that is watched, or when the watcher can't say", async () => {
    go(URL_); has.mockImplementation(async () => true); expect(await considerWatch(NOW)).toBe(false);
    has.mockImplementation(async () => { throw new Error("no"); }); expect(await considerWatch(NOW)).toBe(false);
    expect(store).toEqual({});
  });
  it("offers nothing when the page answers something else, or the person left meanwhile", async () => {
    go(URL_); said = { html: "<b>" }; expect(await considerWatch(NOW)).toBe(false);
    said = SOLD; evalIn.mockImplementationOnce(async () => { go("https://shop.example/chair"); return SOLD; });
    expect(await considerWatch(NOW)).toBe(false);
    expect(store).toEqual({});
  });
});

describe("the answers", () => {
  const offer = async (now = NOW) => { go(URL_); expect(await considerWatch(now)).toBe(true); };
  it("Tell me hands the page to the watcher, with the words to wait for when the page has them", async () => {
    await offer(); expect(start).not.toHaveBeenCalled(); takeWatchOffer(); await settle();
    said = { ...SOLD, words: "sold out" }; store = {}; go("https://shop.example/chair"); expect(await considerWatch(NOW)).toBe(true); takeWatchOffer(); await settle();
    expect(start.mock.calls).toEqual([[{ tabId: "t", url: URL_, title: "Lamp", why: "soldout" }], [{ tabId: "t", url: "https://shop.example/chair", title: "Lamp", why: "soldout", words: "sold out" }]]);
    expect(watchOffer.value).toBeNull();
    expect(store[KEY]).toMatchObject({ noes: 0 });
  });
  it("Not for this page is for good, and other pages wait their turn", async () => {
    await offer(); refuseWatchOffer(); await settle();
    go(URL_); expect(await considerWatch(NOW + 400 * DAY)).toBe(false);
    go("https://shop.example/chair");
    expect(await considerWatch(NOW + DAY - 1)).toBe(false);
    expect(await considerWatch(NOW + DAY)).toBe(true);
  });
  it("Stop offering turns all of them off in one press, and the toast brings them back", async () => {
    await offer(); await stopWatchOffers();
    expect(watchOffer.value).toBeNull(); expect(watchOffersOn.value).toBe(false);
    go("https://shop.example/chair"); expect(await considerWatch(NOW + 400 * DAY)).toBe(false);
    expect(toast.mock.calls[0]?.[1]).toBe("Keep offering");
    pressed({ name: "toast.action", args: { action: "Keep offering" } }); await settle();
    expect(watchOffersOn.value).toBe(true);
    expect(await considerWatch(NOW + 400 * DAY)).toBe(true);
  });
  it("says so when that could not be saved", async () => {
    await offer(); broken = true; await stopWatchOffers();
    expect(toastError).toHaveBeenCalledTimes(1); expect(toast).not.toHaveBeenCalled();
    broken = false; expect(await setWatchOffersOn(true)).toBe(true);
  });
});
