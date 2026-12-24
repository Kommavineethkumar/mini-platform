// Reading the person's own open tabs: which tab is read, what is sent and kept, and when a tab is loaded again. The page is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>(), calls: { c: string; op: string; a: any }[] = [], listeners = new Map<string, Set<(v: unknown) => void>>();
const box = vi.hoisted(() => ({ page: null as unknown, asked: [] as string[], conditions: {} as unknown, blocked: false, typed: false }));
const cap = vi.fn(async (c: string, op: string, a: any = {}) => {
  calls.push({ c, op, a });
  if (c === "host.webview") return box.conditions;
  if (c === "notify" && op === "dnd") return { on: false, until: null };
  if (c !== "storage.kv") return {};
  if (op === "get") return { value: structuredClone(store.get(a.key)) ?? null };
  if (op === "compareExchangeMany") {
    for (const [k, v] of Object.entries<any>(a.checks)) if (JSON.stringify(store.get(k)) !== JSON.stringify(v.present ? v.value : undefined)) return { swapped: false };
    for (const [k, v] of Object.entries(a.entries)) store.set(k, structuredClone(v));
    for (const k of a.deleteKeys ?? []) store.delete(k);
    return { swapped: true };
  }
  return {};
});
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), openBrowserView: vi.fn(),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" }, context: { workspace: "w1" }, settings: { updatesQuiet: false }, handle: vi.fn(), request: vi.fn(async () => ({})), cap,
    on: (event: string, fn: (v: unknown) => void) => { const all = listeners.get(event) ?? new Set(); listeners.set(event, all.add(fn)); return () => all.delete(fn); },
    kv: { get: async (k: string) => store.get(k), set: async () => {}, delete: async () => {}, list: async () => [] }, ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() },
  },
}));
const loadUnseen = vi.hoisted(() => vi.fn());
vi.mock("./pages", async () => {
  const { signal } = await import("@preact/signals");
  return { formIsClean: async () => !box.typed, pages: signal({}), visible: signal(true), cover: signal(false), audible: signal(new Set()), answersScripts: () => true, evalIn: async (id: string) => { box.asked.push(id); return structuredClone(box.page); }, loadUnseen, scrollOf: async () => ({ x: 0, y: 40 }), restoreScrollOnLoad: vi.fn() };
});
vi.mock("./tabActions", () => ({ activate: vi.fn(), openTab: vi.fn() }));
vi.mock("./orgPolicy", () => ({ blockFor: () => (box.blocked ? { domain: "shop.example" } : null) }));

const S = await import("./state"), P = await import("./pages"), W = await import("./signedWatch"), R = await import("./signedWatchRun");
const { startUpdates } = await import("./startUpdates");

const URL_ = "https://shop.example/account/orders/4711", HOUR = 3_600_000;
const text = (status: string) => ["Your orders", "Hello Asha, here is what you bought from us this year.", "Status", status, "We send you a message when it leaves the warehouse.", "You can change the delivery day until it is sent."].join("\n");
const says = (t: string, over = {}) => { box.page = { ready: "complete", bytes: 1, url: URL_, title: "Orders", text: t, extra: [], data: [], password: false, check: "", ...over }; };
const tab = (id: string, over = {}) => ({ id, url: URL_, title: "Order 4711", pinned: false, private: false, agent: false, lastActive: 1, ...over });
const OTHER = tab("other", { url: "https://news.example/" });
let now = 0;
const show = (list: ReturnType<typeof tab>[], activeId: string | null) => { S.tabs.value = { tabs: list, groups: [], activeId, rev: 1 } as never; (P.pages as any).value = Object.fromEntries(list.map((t) => [t.id, { wvId: `wv_${t.id}`, loading: false, loadStart: now, loadCompletion: 1 }])); };
const round = async () => { const p = R.round(); await vi.advanceTimersByTimeAsync(20_000); await p; };
const later = (ms: number) => { now += ms; vi.setSystemTime(now); };
const notices = () => calls.filter((x) => x.c === "notify" && x.op === "toast").map((x) => x.a.text);
const change = { ask: "", rule: { kind: "change" as const }, refresh: false }, shipped = { ask: "when it says “Shipped”", rule: { kind: "says" as const, words: "Shipped" }, refresh: false };
const one = () => W.signedWatches.value[0]!;

beforeEach(() => {
  now = 1_800_000_000_000; vi.useFakeTimers({ now });
  store.clear(); calls.length = 0; box.asked.length = 0; box.conditions = {}; box.blocked = false; box.typed = false; loadUnseen.mockReset(); loadUnseen.mockResolvedValue("loaded");
  W.signedWatches.value = []; (P.visible as any).value = true; says(text("Packed"));
  show([tab("t"), OTHER], "t");
});
afterEach(() => { vi.useRealTimers(); });

describe("the yes", () => {
  it("is refused in a private tab, on a site that is blocked or never kept, and for a page about money, and writes nothing", async () => {
    show([tab("t", { private: true })], "t");
    await expect(W.allowAndWatch(tab("t", { private: true }), change)).rejects.toThrow("private tabs");
    show([tab("t")], "t"); box.blocked = true;
    await expect(W.allowAndWatch(tab("t"), change)).rejects.toThrow("organisation");
    box.blocked = false; store.set("browser.lookAgainNever", { v: 1, hosts: ["shop.example"] });
    await expect(W.allowAndWatch(tab("t"), change)).rejects.toThrow("never reads or keeps");
    store.clear(); show([tab("t", { url: "https://shop.example/account/billing" })], "t");
    await expect(W.allowAndWatch(tab("t", { url: "https://shop.example/account/billing" }), change)).rejects.toThrow("payments");
    expect(store.size).toBe(0);
  });
  it("is for the page that was asked about, not for where the tab went meanwhile", async () => {
    show([tab("t", { url: "https://shop.example/help" })], "t");
    await expect(W.allowAndWatch(tab("t"), change)).rejects.toThrow("another page");
  });
  it("goes with everything kept when the last page of the site is stopped", async () => {
    await W.allowAndWatch(tab("t"), change); await round();
    expect([...store.keys()].some((k) => k.startsWith("browser.signedWatch.marks."))).toBe(true);
    await W.stopSigned({ host: "shop.example" });
    expect([...store.keys()]).toEqual([]);
  });
});

describe("reading", () => {
  it("asks only the tab with the page, and keeps none of its words", async () => {
    await W.allowAndWatch(tab("t"), change); await round();
    expect(new Set(box.asked)).toEqual(new Set(["t"]));
    const kept = JSON.stringify([...store]);
    for (const word of ["Asha", "Packed", "warehouse"]) expect(kept).not.toContain(word);
    expect(one().readAt).toBeDefined();
  });
  it("tells of what came while another tab was in front, once, without the page's words", async () => {
    await W.allowAndWatch(tab("t"), change); await round();
    show([tab("t"), OTHER], "other"); says(text("Out for delivery")); later(60_000);
    await round(); await round();
    expect(notices()).toEqual(["Something changed on a page you watch at shop.example."]);
    expect(JSON.stringify(calls.filter((x) => x.c === "notify"))).not.toContain("delivery");
    show([tab("t")], "t"); await round();
    expect(one().news).toBeUndefined();
  });
  it("is done when the words came", async () => {
    await W.allowAndWatch(tab("t"), shipped); await round();
    show([tab("t"), OTHER], "other"); says(text("Shipped")); await round();
    expect(notices()).toEqual(["shop.example says “Shipped” now."]); expect(one().status).toBe("done");
    box.asked.length = 0; await round(); expect(box.asked).toEqual([]);
  });
  it("does not read a private or an agent's tab of the same address, one in another profile, a sleeping one, or one held by another view", async () => {
    await W.allowAndWatch(tab("t"), change);
    for (const over of [{ private: true }, { agent: true }, { profile: "project-b" }, { sleeping: true }, { url: "https://shop.example/account/orders" }]) { show([tab("t", over)], "t"); await round(); }
    show([tab("t")], "t"); (P.pages as any).value = { t: { wvId: "wv_t", loading: false, elsewhere: true } }; await round();
    expect(box.asked).toEqual([]);
  });
  it("stops at once, and forgets, when the organisation blocks the site or the person rules it out", async () => {
    await W.allowAndWatch(tab("t"), change); await round(); box.asked.length = 0;
    box.blocked = true; await round();
    expect(box.asked).toEqual([]); expect([...store.keys()].filter((k) => k.includes("marks"))).toEqual([]);
  });
  it("reads nothing when it cannot tell which sites are ruled out", async () => {
    await W.allowAndWatch(tab("t"), change);
    cap.mockImplementationOnce(async () => { throw new Error("locked"); }); await round();
    expect(box.asked).toEqual([]);
  });
  it("drops a reading of a watch the person stopped or changed meanwhile", async () => {
    await W.allowAndWatch(tab("t"), change);
    const p = R.round(); await vi.advanceTimersByTimeAsync(100); await W.pauseSigned(one().id, true); await vi.advanceTimersByTimeAsync(20_000); await p;
    expect(one().status).toBe("paused"); expect(one().readAt).toBeUndefined();
  });
  it("says signed out on the row and sends nothing", async () => {
    await W.allowAndWatch(tab("t"), change); await round();
    show([tab("t"), OTHER], "other"); says("Sign in\nEmail\nPassword", { password: true }); await round();
    expect(one().out).toBe("signed_out"); expect(notices()).toEqual([]);
  });
  it("stands on the new tab page until it is seen, with no word of the page", async () => {
    await W.allowAndWatch(tab("t"), change); const stop = R.startReading(); await vi.advanceTimersByTimeAsync(10_000);
    show([tab("t"), OTHER], "other"); says(text("Shipped")); await vi.advanceTimersByTimeAsync(70_000);
    expect(startUpdates.value).toMatchObject([{ title: "Order 4711", what: "Something changed" }]);
    await startUpdates.value[0]?.dismiss(); expect(startUpdates.value).toEqual([]); stop();
  });
});

describe("refreshing the tab", () => {
  const setUp = async (refresh = true) => { await W.allowAndWatch(tab("t"), { ...change, refresh }); await round(); show([tab("t"), OTHER], "other"); };
  it("never without the tick, never in front, once an hour behind others", async () => {
    await setUp(false); later(5 * HOUR); await round(); expect(loadUnseen).not.toHaveBeenCalled();
    await W.stopSigned({ host: "shop.example" }); show([tab("t")], "t"); await setUp();
    await round(); expect(loadUnseen).not.toHaveBeenCalled();
    later(HOUR); await round(); await round(); expect(loadUnseen).toHaveBeenCalledTimes(1);
    expect(loadUnseen).toHaveBeenCalledWith("t", URL_, true, 30_000);
    show([tab("t")], "t"); later(2 * HOUR); await round(); expect(loadUnseen).toHaveBeenCalledTimes(1);
  });
  it("leaves a page alone that has something typed in it, and asks again a minute later", async () => {
    await setUp(); later(HOUR); box.typed = true; await round(); expect(loadUnseen).not.toHaveBeenCalled(); expect(one().refreshedAt).toBeUndefined();
    box.typed = false; await round(); expect(loadUnseen).toHaveBeenCalledTimes(1);
  });
  it("ends a day after the person last looked", async () => { await setUp(); later(25 * HOUR); await round(); expect(loadUnseen).not.toHaveBeenCalled(); });
  it("waits while background work is paused, the battery is saved, or the tab plays something", async () => {
    await setUp(); later(HOUR);
    box.conditions = { paused: true }; await round(); box.conditions = { power: "saving" }; await round();
    box.conditions = {}; (P.audible as any).value = new Set(["t"]); await round(); (P.audible as any).value = new Set();
    expect(loadUnseen).not.toHaveBeenCalled();
  });
  it("stops when the site sent it to sign in, and does not try again", async () => {
    await setUp(); later(HOUR);
    loadUnseen.mockImplementationOnce(async () => { show([tab("t", { url: "https://shop.example/login?next=orders" }), OTHER], "other"); return "loaded"; });
    await round(); expect(one().out).toBe("signed_out"); expect(notices()).toEqual([]);
    later(3 * HOUR); await round(); expect(loadUnseen).toHaveBeenCalledTimes(1);
  });
});
