// Live cards, the live half (Labs, `labs.sitecards`): when a page is read for a card and when it must not be, what is said for a
// page that is asleep, loading or in another view, and that nothing read is ever stored. Pages and storage are stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { SAY, SITE_CARD_SCHEMA, type SiteCard } from "./core/siteCards";

const tabs = signal<{ tabs: Record<string, unknown>[]; activeId: string | null }>({ tabs: [], activeId: null });
const pages = signal<Record<string, Record<string, unknown>>>({});
const owners = signal<Record<string, unknown>>({});
const evalIn = vi.fn<(id: string, src: string) => Promise<unknown>>();
let store: Record<string, unknown> = {};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const kv = {
  get: vi.fn(async (k: string) => structuredClone(store[k]) ?? null),
  set: vi.fn(async (k: string, v: unknown) => { store[k] = structuredClone(v); }),
  compareExchange: vi.fn(async (k: string, was: unknown, next: unknown) => { if (!same(store[k] ?? null, was)) return false; store[k] = structuredClone(next); return true; }),
};
let onContext: (() => void) | null = null, onStored: ((e: unknown) => void) | null = null;
const context = { workspace: "w1" };
vi.mock("./mini", () => ({ mini: { kv, context, app: { id: "dev.mini.browser" }, on: (what: string, fn: () => void) => { if (what === "context") onContext = fn; else onStored = fn; return () => { if (what === "context") onContext = null; else onStored = null; }; } }, viewInstance: () => "me" }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./pages", () => ({ evalIn, pages, owners }));
vi.mock("./core/ownership", () => ({ ownerOf: (o: Record<string, unknown>, id: string) => o[id] ?? null }));
const m = await import("./siteCards");

const URL_ = "https://shop.example/orders/9";
const card: SiteCard = { schema: SITE_CARD_SCHEMA, id: "c1", name: "Order", match: { host: "shop.example" }, at: 1, parts: [{ id: "p", label: "Status", as: "text", find: { path: "#s" } }] };
const says = (text: string) => ({ title: "Shop", signIn: false, parts: [{ found: true, text, rows: [] }] });
const setTab = (t: Record<string, unknown> = {}, p: Record<string, unknown> | null = {}) => {
  tabs.value = { tabs: [{ id: "t", url: URL_, title: "Shop", ...t }], activeId: "t" };
  pages.value = p ? { t: { wvId: 1, loadStart: 1, ...p } } : {};
};

beforeEach(() => {
  vi.clearAllMocks(); m.resetSiteCardsForTests();
  store = { "browser.siteCards": { v: 1, cards: [card], off: [] } }; context.workspace = "w1"; owners.value = {};
  evalIn.mockResolvedValue(says("Paid"));
  m.siteCardsOn.value = true; setTab();
});
afterEach(() => { vi.useRealTimers(); });

describe("the switch", () => {
  it("is off until the shell says so, and then no page is read", async () => {
    m.siteCardsOn.value = false;
    expect(await m.siteCardAnswer("t")).toBeNull();
    expect(evalIn).not.toHaveBeenCalled();
    let say: (c: { name: string; args?: unknown }) => void = () => {};
    m.watchSiteCards({ on: (_, fn) => { say = fn; return () => {}; } });
    say({ name: "labs.other", args: { on: true } }); expect(m.siteCardsOn.value).toBe(false);
    say({ name: m.SITE_CARDS_COMMAND, args: { on: "yes" } }); expect(m.siteCardsOn.value).toBe(false);
    say({ name: m.SITE_CARDS_COMMAND, args: { on: true } }); expect(m.siteCardsOn.value).toBe(true);
  });
});

describe("a card made or removed in another window", () => {
  const changed = { appId: "dev.mini.browser", workspace: "w1", key: "browser.siteCards" };
  it("counts here at once, for a tab that is open in this one", async () => {
    store = {};
    const stop = m.startSiteCards();
    expect(await m.siteCardAnswer("t")).toBeNull();
    store = { "browser.siteCards": { v: 1, cards: [card], off: [] } };
    onStored?.(changed); await vi.waitFor(async () => expect(await m.siteCardAnswer("t")).toMatchObject({ state: "live", name: "Order" }));
    store = { "browser.siteCards": { v: 1, cards: [], off: [] } };
    onStored?.(changed); await vi.waitFor(async () => expect(await m.siteCardAnswer("t")).toBeNull());
    stop();
  });
  it("takes nothing away when what is kept can't be read then", async () => {
    const stop = m.startSiteCards();
    await m.loadSiteCards();
    kv.get.mockRejectedValueOnce(new Error("not now"));
    onStored?.(changed); await vi.waitFor(() => expect(kv.get).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(m.siteCards.value.cards).toHaveLength(1);
    stop();
  });
});

describe("which pages are read", () => {
  it("reads the open page once and answers with the card's facts", async () => {
    expect(await m.siteCardAnswer("t")).toMatchObject({ state: "live", name: "Order", data: { kind: "list", items: [{ title: "Paid", subtitle: "Status" }] } });
    expect(evalIn).toHaveBeenCalledTimes(1);
  });
  it.each([["private", { private: true }], ["an agent's", { agent: { id: "a" } }], ["Mini's own", { url: "mini://newtab" }], ["a local file's", { url: "file:///a" }]])("never reads %s tab", async (_, t) => {
    setTab(t);
    expect(await m.siteCardAnswer("t")).toBeNull();
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("leaves a sleeping, unopened or loading page alone and says so", async () => {
    setTab({}, null);
    expect(await m.siteCardAnswer("t")).toEqual({ state: "say", name: "Order", note: SAY.open });
    setTab({}, { loading: true });
    expect(await m.siteCardAnswer("t")).toEqual({ state: "say", name: "Order", note: SAY.loading });
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("shows what it read last once the tab sleeps, and drops that when the address changes", async () => {
    await m.siteCardAnswer("t");
    setTab({ sleeping: true }, null);
    expect(await m.siteCardAnswer("t")).toMatchObject({ state: "kept", note: SAY.asleep, data: { items: [{ title: "Paid" }] } });
    setTab({ sleeping: true, url: "https://shop.example/other" }, null);
    expect(await m.siteCardAnswer("t")).toEqual({ state: "say", name: "Order", note: SAY.open });
  });
  it("sends the shell on to the view that holds the page", async () => {
    owners.value = { t: "other" };
    setTab({}, { wvId: undefined });
    await expect(m.siteCardAnswer("t")).rejects.toMatchObject({ code: "not_found" });
  });
  it("drops an answer from a page that has moved on, and one that comes too late", async () => {
    evalIn.mockImplementationOnce(async () => { setTab({ url: "https://bank.example/" }, { loadStart: 2 }); return says("Paid"); });
    expect(await m.siteCardAnswer("t")).toEqual({ state: "say", name: "Order", note: SAY.open });
    vi.useFakeTimers();
    setTab();
    evalIn.mockImplementationOnce(() => new Promise(() => {}));
    const late = m.siteCardAnswer("t");
    await vi.advanceTimersByTimeAsync(m.READ_MS + 1);
    expect(await late).toMatchObject({ state: "say" });
  });
  it("answers nothing when the switch goes off mid-read", async () => {
    evalIn.mockImplementationOnce(async () => { m.siteCardsOn.value = false; return says("Paid"); });
    expect(await m.siteCardAnswer("t")).toBeNull();
  });
});

describe("what is kept", () => {
  it("stores the cards and never what a page said", async () => {
    await m.siteCardAnswer("t");
    expect(kv.set).not.toHaveBeenCalled();
    expect(kv.compareExchange).not.toHaveBeenCalled();
    expect(await m.saveSiteCard({ ...card, id: "c2" })).toBe(true);
    expect(JSON.stringify(store)).not.toContain("Paid");
    expect(m.siteCards.value.cards.map((c) => c.id)).toEqual(["c2", "c1"]);
  });
  it("keeps a card another view saved meanwhile", async () => {
    kv.compareExchange.mockImplementationOnce(async () => { store["browser.siteCards"] = { v: 1, cards: [{ ...card, id: "theirs" }], off: [] }; return false; });
    expect(await m.saveSiteCard({ ...card, id: "mine" })).toBe(true);
    expect(m.siteCards.value.cards.map((c) => c.id)).toEqual(["mine", "theirs"]);
  });
  it("says when it could not save, and changes nothing", async () => {
    await m.loadSiteCards();
    kv.compareExchange.mockRejectedValueOnce(new Error("full"));
    expect(await m.removeSiteCard("c1")).toBe(false);
    expect(m.siteCards.value.cards).toHaveLength(1);
  });
  it("forgets another workspace's cards", async () => {
    const stop = m.startSiteCards();
    await m.loadSiteCards(true);
    expect(m.siteCards.value.cards).toHaveLength(1);
    context.workspace = "w2"; store = {};
    onContext?.();
    expect(m.siteCards.value.cards).toEqual([]);
    stop();
  });
  it("reads a tab once as the person leaves it", async () => {
    tabs.value = { tabs: [{ id: "t", url: URL_ }, { id: "u", url: "https://b.example/" }], activeId: "t" };
    const stop = m.startSiteCards();
    expect(evalIn).not.toHaveBeenCalled();
    tabs.value = { ...tabs.value, activeId: "u" };
    await vi.waitFor(() => expect(evalIn).toHaveBeenCalledTimes(1));
    expect(evalIn.mock.calls[0]?.[0]).toBe("t");
    stop();
  });
});

describe("a card with the page's own look", () => {
  const COPY = { w: 10, h: 10, bg: "", styles: [], root: { s: -1, c: ["Paid"] } };
  const answers = (facts: unknown, copies: unknown) => evalIn.mockImplementation(async (_, src) => (src.includes("var PLAIN") ? copies : facts));
  beforeEach(() => { store = { "browser.siteCards": { v: 1, cards: [{ ...card, look: "page" }], off: [] } }; });
  it("carries a checked copy of each part beside the facts", async () => {
    answers(says("Paid"), [COPY]);
    expect(await m.siteCardAnswer("t")).toMatchObject({ state: "live", data: { items: [{ title: "Paid" }] }, copies: [COPY] });
    answers(says("Paid"), [{ html: "<b>x</b>" }]);
    expect(await m.siteCardAnswer("t")).not.toHaveProperty("copies");
  });
  it("shows a part that has no words, like a picture", async () => {
    answers(says(""), [{ ...COPY, root: { s: -1, img: "data:image/png;base64,AAAA" } }]);
    expect(await m.siteCardAnswer("t")).toMatchObject({ state: "live", copies: [{ root: { img: expect.any(String) } }] });
  });
  it("copies nothing for a card that shows only facts", async () => {
    store = { "browser.siteCards": { v: 1, cards: [card], off: [] } };
    await m.siteCardAnswer("t");
    expect(evalIn).toHaveBeenCalledTimes(1);
  });
});

describe("a sleeping tab on a site the person allowed", () => {
  it("is kept with the cards, one site at a time, and only as a plain host", async () => {
    await m.setAwakeSite("shop.example", true);
    expect(store["browser.siteCards"]).toMatchObject({ awake: ["shop.example"] });
    await m.setAwakeSite("shop.example", false);
    expect(store["browser.siteCards"]).not.toHaveProperty("awake");
  });
});
