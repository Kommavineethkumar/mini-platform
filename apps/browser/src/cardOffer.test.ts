// Mini suggests a live card by itself (Labs, `labs.sitecards`): from the person's looks to a card on offer and their answer. Which
// pages it never reads, that nothing is kept without Keep, and that what is kept of the asking holds no address. Stand-in pages.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { PageRead, SiteCard, SiteCards } from "./core/siteCards";

type T = { id: string; url: string; private?: boolean; agent?: unknown; sleeping?: boolean };
const URL_ = "https://shop.example/orders/9?ref=mail";
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "x" }), history = signal<{ url: string; by: string; visitedAt: number }[]>([]);
const pages = signal<Record<string, Record<string, unknown>>>({}), owners = signal<Record<string, string>>({});
const siteCards = signal<SiteCards>({ v: 1, cards: [], off: [] }), siteCardsOn = signal(true), cardEditAsked = signal<{ tabId: string; offer?: SiteCard } | null>(null), cardShown = signal(false);
let store: Record<string, unknown> = {}, words = 1, never: string[] = [], read: Partial<PageRead> = {}, picks: unknown = null;
const evalIn = vi.fn(async (_id: string, src: string) => src.includes("createTreeWalker(root") ? picks ?? { signIn: false, picks: [{ path: "#status", words, score: 7 }] } : { text: "On the way", rows: [], label: "Status", mark: null });
const saveSiteCard = vi.fn(async (_: SiteCard) => true);
const context = { workspace: "w1" };
vi.mock("./mini", () => ({ mini: { context, kv: { get: async (k: string) => structuredClone(store[k]) ?? null, set: async (k: string, v: unknown) => { store[k] = structuredClone(v); } } }, viewInstance: () => "me" }));
vi.mock("./state", () => ({ tabs, history, uid: (p: string) => `${p}-1` }));
vi.mock("./pages", () => ({ evalIn, pages, owners }));
vi.mock("./elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("./core/ownership", () => ({ ownerOf: (o: Record<string, string>, id: string) => o[id] ?? null }));
vi.mock("./lookAgain", () => ({ loadNeverList: async () => never }));
vi.mock("./siteCards", () => ({
  siteCards, siteCardsOn, cardEditAsked, cardShown, saveSiteCard, loadSiteCards: async () => {}, mayHaveCard: (t?: T) => !!t && !t.private && !t.agent && t.url.startsWith("http"),
  readPage: async (_: string, parts: unknown[]) => ({ title: "Your order | Shop", signIn: false, parts: parts.map(() => ({ found: true, text: "On the way", rows: [] })), ...read }),
  copyPage: async (_: string, parts: unknown[]) => parts.map(() => ({ w: 90, h: 20, bg: "", styles: [], root: { s: -1, c: ["On the way"] } })),
}));
const { forgetNoticed, loadOffers, offerWord, offers, setOffersOn } = await import("./cardOffer");
const { OFFER_ACTION: LEFT, OFFER_CHANGE, OFFER_KEEP, OFFER_NO, OFFER_OFF } = await import("./core/cardOffer");

const NOW = new Date(2026, 11, 24, 15).getTime();
let now = NOW;
const look = async (n = 1, may = true, ms = 6_000) => { let out; for (let i = 0; i < n; i++) { now += 60_000; words++; out = (await offerWord(LEFT, "t", ms, may, now)).offer; } return out; };
beforeEach(() => {
  vi.clearAllMocks(); forgetNoticed(); store = {}; now = NOW; words = 1; never = []; read = {}; picks = null; history.value = []; owners.value = {}; siteCardsOn.value = true; context.workspace = "w1";
  siteCards.value = { v: 1, cards: [], off: [] }; cardEditAsked.value = null;
  tabs.value = { tabs: [{ id: "t", url: URL_ }], activeId: "x" }; pages.value = { t: { wvId: 1 } };
});

describe("noticing", () => {
  it("offers a card at the fifth short look, filled in, with why, and keeps no card", async () => {
    expect(await look(4)).toBeNull();
    expect(await look()).toMatchObject({ name: "Your order", host: "shop.example", why: "You looked at this page 5 times today, and this part kept changing.", data: { kind: "list" }, copies: [{ w: 90 }] });
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("reads nothing at the first look, and nothing after long ones", async () => {
    await look(); expect(evalIn).not.toHaveBeenCalled();
    expect(await look(9, true, 10 * 60_000)).toBeNull();
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("offers sooner for a page History has on four days", async () => {
    history.value = [0, 1, 2, 3].map((d) => ({ url: URL_, by: "you", visitedAt: NOW - d * 86_400_000 }));
    expect(await look()).toBeNull();
    expect(await look()).toMatchObject({ why: "You opened this page on 4 days lately." });
  });
  it("waits while the sidebar has no place for it, and goes on noticing", async () => {
    expect(await look(6, false)).toBeNull();
    expect(store["browser.cardOffers"]).toBeUndefined();
    expect(await look()).toMatchObject({ name: "Your order" });
  });
  it("starts over in another workspace and when History was cleared", async () => {
    history.value = Array.from({ length: 5 }, () => ({ url: "https://news.example/", by: "you", visitedAt: NOW }));
    await look(4); context.workspace = "w2"; expect(await look()).toBeNull();
    await look(3); history.value = []; expect(await look()).toBeNull();
  });
});

describe("where it never looks", () => {
  it.each<[string, () => void]>([
    ["a private tab", () => { tabs.value = { tabs: [{ id: "t", url: URL_, private: true }], activeId: "x" }; }],
    ["an agent's tab", () => { tabs.value = { tabs: [{ id: "t", url: URL_, agent: {} }], activeId: "x" }; }],
    ["a bank", () => { tabs.value = { tabs: [{ id: "t", url: "https://netbank.example.com/accounts" }], activeId: "x" }; }],
    ["a site the person never keeps", () => { never = ["shop.example"]; }],
    ["a page that is asleep", () => { pages.value = {}; }],
    ["a page that has a card", () => { siteCards.value = { v: 1, off: [], cards: [{ schema: "mini.siteCard/v1", id: "c", name: "Mine", match: { host: "shop.example" }, at: 1, parts: [] }] }; }],
    ["any page once the suggestions are off", () => { store["browser.cardOffers"] = { v: 1, off: true, last: 0, noes: 0, skip: [] }; }],
  ])("reads nothing on %s", async (_, set) => {
    set(); expect(await look(7)).toBeNull(); expect(evalIn).not.toHaveBeenCalled();
  });
  it("offers nothing on a page that asks to sign in, that has a ready-made card, or with nothing that stands out", async () => {
    picks = { signIn: true, picks: [] }; expect(await look(7)).toBeNull();
    picks = { signIn: false, picks: [{ path: "#a", words: 1, score: 3 }] }; expect(await look(3)).toBeNull();
    picks = null; read = { product: { name: "Lamp", price: "40", currency: "USD", stock: "in" } }; expect(await look(3)).toBeNull();
  });
  it("lets the view that holds the page answer", async () => {
    pages.value = {}; owners.value = { t: "other" };
    await expect(offerWord(LEFT, "t", 6_000, true, now)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("the answer", () => {
  it("Keep saves the card for that page only, in the page's own look", async () => {
    await look(5);
    expect(await offerWord(OFFER_KEEP, "t")).toEqual({ done: true });
    expect(saveSiteCard).toHaveBeenCalledWith(expect.objectContaining({ name: "Your order", look: "page", match: { host: "shop.example", path: "/orders/9" }, parts: [expect.objectContaining({ label: "Status", find: { path: "#status" } })] }));
  });
  it("Not now keeps a mark with no address, and this page is not offered again", async () => {
    await look(5);
    expect(await offerWord(OFFER_NO, "t", 0, true, now)).toEqual({ done: true });
    expect(JSON.stringify(store)).not.toMatch(/shop|orders|way/i);
    now += 2 * 86_400_000;
    expect(await look(8)).toBeNull();
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("asks once a day at most", async () => {
    await look(5);
    tabs.value = { tabs: [{ id: "t", url: "https://ci.example/build" }], activeId: "x" };
    expect(await look(8)).toBeNull();
    now += 86_400_000;
    expect(await look(5)).toMatchObject({ host: "ci.example" });
  });
  it("Change… opens the dialog with it, and keeps nothing yet", async () => {
    await look(5); await offerWord(OFFER_CHANGE, "t");
    expect(cardEditAsked.value).toMatchObject({ tabId: "t", offer: { name: "Your order" } });
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("takes no Keep for a tab that moved on, or one with nothing on offer", async () => {
    await look(5); tabs.value = { tabs: [{ id: "t", url: "https://other.example/" }], activeId: "x" };
    expect(await offerWord(OFFER_KEEP, "t")).toEqual({ done: false });
    await expect(offerWord(OFFER_KEEP, "t")).rejects.toMatchObject({ code: "not_found" });
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("can be turned off from the sidebar and on again in the dialog", async () => {
    await offerWord(OFFER_OFF, "t"); expect((await loadOffers()).off).toBe(true);
    await setOffersOn(true); expect(offers.value.off).toBeUndefined();
  });
});
