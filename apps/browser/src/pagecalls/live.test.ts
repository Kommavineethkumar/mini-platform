// @vitest-environment happy-dom
// The live half: when the engine is asked and when it is left alone, what one press caused, and what is handed to another app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const T = Date.now();
const h = vi.hoisted(() => ({ log: [] as Record<string, unknown>[], asked: 0, opened: 0, now: 0, events: [] as ((e: unknown) => void)[], invoke: null as null | ((a: string, i: unknown) => Promise<unknown>) }));
const activeTab = signal({ id: "t1", url: "https://shop.example/", title: "Shop" }), settings = signal({ labsPageCalls: true }), visible = signal(true);
const pages = signal<Record<string, { wvId: string }>>({ t1: { wvId: "w1" }, t2: { wvId: "w2" } });
const ui = { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() };
const panel = signal<unknown>(null);
vi.mock("../state", () => ({ activeTab, settings }));
vi.mock("../mini", () => ({ mini: { ui } }));
vi.mock("../pages", () => ({ pages, visible, engineOfTab: () => "chr", webviewIdOf: (id: string) => pages.peek()[id]?.wvId, evalIn: async () => [h.opened, h.now || Date.now()] }));
vi.mock("../engines/registry", () => ({ automationOf: () => ({ network: "full" }), engineById: () => ({ id: "chr", family: "chromium", label: "Chromium" }) }));
vi.mock("../pagecheck/checks", () => ({ panel }));
vi.mock("../markup/files", () => ({ invokeWaiting: (a: string, i: unknown) => h.invoke?.(a, i) }));
const copied: string[] = [];
vi.mock("../tabActions", () => ({ copyAndToast: async (t: string, said: string) => { copied.push(t, said); return true; } }));
vi.mock("../webview", () => ({ wv: { onEvent: (f: (e: unknown) => void) => { h.events.push(f); return () => { h.events = h.events.filter((x) => x !== f); }; }, network: async (_id: string, a: { since?: number; limit: number }) => { h.asked++; const e = h.log.filter((x) => (x.seq as number) > (a.since ?? 0)).slice(0, a.limit); return { entries: e, next: h.log.length, complete: true }; } } }));
const M = await import("./live");
M.callsTuning.pollMs = 10; M.callsTuning.watchMs = 10; M.callsTuning.settleMs = 10;

const add = (what: string, at: number, more: Record<string, unknown> = {}) => { const [method, path] = what.split(" "); h.log.push({ seq: h.log.length + 1, method, url: `https://shop.example${path}`, type: "fetch", status: 200, ms: 5, ts: T + at, ...more }); };
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const names = () => { const l = M.look.peek(); return l ? M.callsShown(l, M.watch.peek()).calls.map((c) => `${c.method} ${new URL(c.url).pathname}`) : null; };
const first = () => { const c = M.look.peek()?.calls[0]; if (!c) throw new Error("no call"); return c; };
beforeEach(() => { Object.assign(h, { log: [], asked: 0, opened: T - 100, now: 0, invoke: null }); copied.length = 0; settings.value = { labsPageCalls: true }; visible.value = true; panel.value = null; activeTab.value = { id: "t1", url: "https://shop.example/", title: "Shop" }; });
afterEach(async () => { M.closeCalls(); await wait(15); vi.clearAllMocks(); });

describe("reading a page's calls", () => {
  it("asks only while the panel is open and the Browser is seen, and keeps nothing once it closes", async () => {
    await wait();
    expect(h.asked).toBe(0);
    add("GET /cart", 0);
    M.openCalls();
    await wait();
    expect(names()).toEqual(["GET /cart"]);
    for (const [hide, show] of [[() => { visible.value = false; }, () => { visible.value = true; }], [() => { panel.value = { view: "list" }; }, () => { panel.value = null; }]] as const) {
      hide(); await wait(15);
      const at = h.asked; await wait();
      expect(h.asked).toBe(at);
      show(); await wait();
      expect(h.asked).toBeGreaterThan(at);
    }
    M.closeCalls(); await wait(15);
    const at = h.asked; await wait();
    expect([h.asked, M.look.peek(), h.events.length]).toEqual([at, null, 0]);
    M.openCalls(); await wait(); settings.value = { labsPageCalls: false }; await wait(15);
    expect([M.look.peek(), M.shown.peek()]).toEqual([null, null]);
  });
  it("shows what came since the page opened, and starts again when another page comes", async () => {
    add("GET /before", -5000); add("GET /cart", 0);
    M.openCalls(); await wait();
    expect(names()).toEqual(["GET /cart"]);
    h.opened = T + 1000; add("GET /next", 1500);
    for (const f of h.events) f({ id: "w1", event: "loaded" });
    await wait();
    expect(names()).toEqual(["GET /next"]);
    activeTab.value = { id: "t2", url: "https://other.example/", title: "Other" };
    await wait();
    expect(M.look.peek()?.tabId).toBe("t2");
  });
});

describe("Watch what this does", () => {
  it("leaves only what came between the two presses, without what the page does by itself, also over a page change", async () => {
    for (const t of [0, 1000, 2000, 3000]) add("GET /inbox", t);
    add("GET /cart", 3100);
    M.openCalls(); await wait();
    h.now = T + 3500; await M.startWatch();
    add("POST /orders", 3600, { status: 500 }); add("GET /inbox", 4000);
    h.opened = T + 4100; for (const f of h.events) f({ id: "w1", event: "loaded" });
    add("GET /thanks", 4200);
    await wait();
    h.now = T + 5000; await M.endWatch();
    add("GET /later", 6000); await wait();
    expect(names()).toEqual(["POST /orders", "GET /thanks"]);
    const l = M.look.peek();
    expect(l && M.callsShown(l, M.watch.peek()).alone).toBe(1);
  });
});

describe("handing a call on", () => {
  it("Tests gets how and where, with a named blank for a key", async () => {
    let got: unknown;
    h.invoke = async (_a, i) => { got = i; return { opened: true }; };
    add("POST /orders?token=abc123xyz&page=2", 0); M.openCalls(); await wait();
    await M.openInTests(first());
    expect(got).toEqual({ text: "curl -X POST 'https://shop.example/orders?token={{token}}&page=2'" });
    expect(ui.toast.mock.calls[0]?.[0]).toMatch(/headers, sign-in and body before/);
  });
  it("without Tests it offers the Library; another failure is said as one", async () => {
    add("GET /cart", 0); M.openCalls(); await wait();
    h.invoke = async () => { throw { code: "not_found", message: "No installed app provides this action." }; };
    await M.openInTests(first());
    expect(M.noTests.peek()).toBe(true);
    M.getTests();
    expect(ui.openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { tab: "apps", show: "dev.mini.testing" } });
    h.invoke = async () => { throw { code: "request_denied" }; };
    await M.openInTests(first());
    expect([M.noTests.peek(), ui.toastError.mock.calls.length]).toEqual([false, 1]);
  });
  it("the copy for a bug report covers keys; the person's own copy of an address says that it holds one", async () => {
    add("GET /stock?api_key=abc123xyz", 0, { status: 403 }); M.openCalls(); await wait();
    const l = M.look.peek();
    if (!l) throw new Error("no list");
    await M.copyReport(M.digestFor(M.callsShown(l, null).calls), "1 call failed since the page opened.");
    expect(copied[0]).toContain("GET /stock?api_key=…: Failed, 403");
    expect(copied[0]).not.toContain("abc123xyz");
    await M.copyAddress(first());
    expect(copied.slice(2)).toEqual(["https://shop.example/stock?api_key=abc123xyz", "Address copied. It holds a key, so take care where you paste it."]);
  });
});
