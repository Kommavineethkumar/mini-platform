// Making a live card: picking parts, what is refused, which pages the card is for, and when the draft goes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { NO_CARDS, SITE_CARD_SCHEMA, type SiteCard, type SiteCards } from "./core/siteCards";

const tabs = signal<{ tabs: Record<string, unknown>[] }>({ tabs: [] });
const siteCards = signal<SiteCards>(NO_CARDS), siteCardsOn = signal(true);
const saveSiteCard = vi.fn(async (_: SiteCard) => true), removeSiteCard = vi.fn(async (_: string) => true);
let n = 0;
vi.mock("./state", () => ({ tabs, uid: (p: string) => `${p}-${++n}` }));
vi.mock("./pages", () => ({ evalIn: vi.fn() }));
vi.mock("./elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("./siteCards", () => ({ siteCards, siteCardsOn, saveSiteCard, removeSiteCard, loadSiteCards: async () => {}, mayHaveCard: (t?: { private?: boolean }) => !!t && !t.private }));
const m = await import("./siteCardEdit");

const URL_ = "https://www.shop.example/orders/1234";
const pickOf = (selector: string, url = URL_) => vi.fn(async () => ({ state: "picked" as const, selector, url })) as never;
const add = (selector: string, page: unknown, url?: string) => m.addPart({ pick: pickOf(selector, url), evalIn: async () => page });
const part = (text: string, more = {}) => ({ text, rows: [], label: "", mark: null, ...more });
const must = () => { const d = m.cardDraft.value; if (!d) throw new Error("no draft"); return d; };

beforeEach(async () => {
  vi.clearAllMocks(); n = 0; siteCards.value = NO_CARDS; siteCardsOn.value = true;
  tabs.value = { tabs: [{ id: "t", url: URL_ }] };
  await m.openCardDraft("t");
});

it("starts a new card for the site, for pages like this one", () => {
  expect(must()).toMatchObject({ host: "shop.example", name: "shop.example", parts: [], where: "similar", changed: false });
});
it("opens no card for a private tab or with the switch off", async () => {
  tabs.value = { tabs: [{ id: "p", url: URL_, private: true }] };
  expect(await m.openCardDraft("p")).toBe(false);
  tabs.value = { tabs: [{ id: "t", url: URL_ }] }; siteCardsOn.value = false;
  expect(await m.openCardDraft("t")).toBe(false);
});

describe("picking a part", () => {
  it("adds it with its name, its kind and the site's own mark", async () => {
    expect(await add("#p", part("₹1,299", { label: "Price", mark: { tag: "span", attr: "itemprop", value: "price" } }))).toBe("added");
    expect(must().parts).toEqual([{ id: "part-1", label: "Price", as: "number", find: { path: "#p", mark: { tag: "span", attr: "itemprop", value: "price" } } }]);
    expect(must().changed).toBe(true);
    expect(m.cardPicking.value).toBe(false);
  });
  it("refuses what a card can't show, and says which", async () => {
    expect(await add("#i", { typed: true })).toBe("typed");
    expect(await add("#e", part("  "))).toBe("empty");
    expect(await add("#x", null)).toBe("unavailable");
    expect(must().parts).toEqual([]);
    await add("#p", part("a"));
    expect(await add("#p", part("a"))).toBe("same");
    for (const s of ["#q", "#r", "#s"]) expect(await add(s, part("a"))).toBe("added");
    expect(await add("#t", part("a"))).toBe("full");
  });
  it("drops a pick made after the page moved on", async () => {
    expect(await add("#p", part("a"), "https://bank.example/")).toBe("cancelled");
    expect(must().parts).toEqual([]);
  });
  it("ignores a mark the page made up", async () => {
    await add("#p", part("a", { mark: { tag: "a],b", attr: "onclick", value: "x" } }));
    expect(must().parts[0]?.find).toEqual({ path: "#p" });
  });
});

describe("keeping it", () => {
  it("needs a part, then saves for the pages chosen", async () => {
    expect(await m.saveCardDraft()).toBe("incomplete");
    await add("#p", part("Paid", { label: "Status" }));
    m.nameCard("My order"); m.placeCard("site");
    expect(await m.saveCardDraft()).toBe("saved");
    expect(saveSiteCard.mock.calls[0]?.[0]).toMatchObject({ schema: SITE_CARD_SCHEMA, name: "My order", match: { host: "shop.example" } });
    expect(saveSiteCard.mock.calls[0]?.[0].match.path).toBeUndefined();
    expect(m.cardDraft.value).toBeNull();
  });
  it("keeps the draft when it could not be saved", async () => {
    await add("#p", part("Paid"));
    saveSiteCard.mockResolvedValueOnce(false);
    expect(await m.saveCardDraft()).toBe("failed");
    expect(must().parts).toHaveLength(1);
  });
  it("opens the kept card again, keeps its pages unless changed, and can remove it", async () => {
    const own: SiteCard = { schema: SITE_CARD_SCHEMA, id: "c1", name: "Order", match: { host: "shop.example", path: "/orders/*" }, at: 1, parts: [{ id: "a", label: "", as: "text", find: { path: "#a" } }] };
    siteCards.value = { v: 1, cards: [own], off: [] };
    await m.openCardDraft("t");
    expect(must()).toMatchObject({ id: "c1", where: "similar" });
    expect(m.draftCard(must(), 5)).toMatchObject({ id: "c1", match: own.match, at: 5 });
    expect(await m.removeDraftCard()).toBe(true);
    expect(removeSiteCard).toHaveBeenCalledWith("c1");
  });
});

it("goes when its tab closes, moves on or the switch goes off", async () => {
  const stop = m.startCardDraft();
  tabs.value = { tabs: [{ id: "t", url: "https://www.shop.example/other" }] };
  expect(m.cardDraft.value).toBeNull();
  await m.openCardDraft("t"); expect(m.cardDraft.value).not.toBeNull();
  tabs.value = { tabs: [] }; expect(m.cardDraft.value).toBeNull();
  tabs.value = { tabs: [{ id: "t", url: URL_ }] }; await m.openCardDraft("t");
  siteCardsOn.value = false; expect(m.cardDraft.value).toBeNull();
  stop();
});

describe("a card the agent suggests", () => {
  const words = [{ label: "Status", text: "Paid" }, { label: "Due", text: "Friday" }];
  const page = (at: unknown) => async (_: string, src: string) => (src.includes("createTreeWalker") ? at : { text: "Paid", rows: [], label: "From page", mark: null });
  it("opens as a draft under the agent's labels, and is not kept", async () => {
    expect(await m.suggestCardDraft("t", "My order", words, { evalIn: page(["#a", null]) })).toEqual({ state: "shown", found: [true, false] });
    expect(must()).toMatchObject({ name: "My order", suggested: "agent", changed: true, parts: [{ label: "Status", find: { path: "#a" } }] });
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("never replaces a card the person is working on", async () => {
    await add("#mine", part("a"));
    expect(await m.suggestCardDraft("t", "x", words, { evalIn: page(["#a", "#b"]) })).toEqual({ state: "busy" });
    expect(must().parts[0]?.find.path).toBe("#mine");
  });
  it("shows nothing when no words were found, the page made up a place, or the tab moved on", async () => {
    m.closeCardDraft();
    expect(await m.suggestCardDraft("t", "x", words, { evalIn: page([null, null]) })).toEqual({ state: "none" });
    expect(await m.suggestCardDraft("t", "x", words, { evalIn: page([{}, 7]) })).toEqual({ state: "none" });
    expect(await m.suggestCardDraft("t", "x", words, { evalIn: page("nope") })).toEqual({ state: "unavailable" });
    expect(await m.suggestCardDraft("t", "x", words, { evalIn: async (id, src) => { tabs.value = { tabs: [{ id: "t", url: "https://bank.example/" }] }; return page(["#a", "#b"])(id, src); } })).toEqual({ state: "unavailable" });
    expect(m.cardDraft.value).toBeNull();
  });
  it("is asked for in the person's words, with the site and nothing the page wrote", () => {
    const ask = m.describeAsk({ tabId: "t", host: "shop.example" }, "status\n and day");
    expect(ask).toContain("I want it to show: status and day");
    expect(ask).toContain("browser.card.suggest.v1");
    expect(ask).toContain("I check the card before it is saved.");
  });
});

describe("a card Mini suggests by itself", () => {
  const offer = { schema: "mini.siteCard/v1" as const, id: "o", name: "My order", match: { host: "shop.example" }, at: 1, look: "page" as const, parts: [{ id: "p", label: "Status", as: "text" as const, find: { path: "#a" } }] };
  it("opens to be changed, and is not kept", async () => {
    m.closeCardDraft();
    expect(await m.openOfferDraft("t", offer)).toBe(true);
    expect(must()).toMatchObject({ name: "My order", suggested: "mini", look: "page", changed: true, parts: offer.parts });
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("never replaces a card the person is working on", async () => {
    await add("#mine", part("a"));
    expect(await m.openOfferDraft("t", offer)).toBe(false);
    expect(must().parts[0]?.find.path).toBe("#mine");
  });
});

describe("a card made of parts picked on the page", () => {
  const page = async (_t: string, s: string) => (s.includes('"#pic"') ? part("", { pictured: true }) : s.includes('"#gone"') ? null : part("words", { label: "Its own name" }));
  const open = (c: Partial<Parameters<typeof m.openPickedDraft>[2]> = {}) => m.openPickedDraft("t", URL_, { parts: [{ path: "#a" }, { path: "#pic" }], by: "person", ...c }, { evalIn: page });
  it("opens filled in, in the page's look, named after the page, and is not kept", async () => {
    m.closeCardDraft(); tabs.value = { tabs: [{ id: "t", url: URL_, title: "Order 1234 | Shop" }] };
    expect(await open()).toBe(true);
    expect(must()).toMatchObject({ name: "Order 1234", look: "page", picked: { by: "person", left: 0 }, changed: true });
    expect(must().parts.map((p) => [p.find.path, p.label])).toEqual([["#a", "Its own name"], ["#pic", ""]]);
    expect(saveSiteCard).not.toHaveBeenCalled();
  });
  it("takes the agent's names and look, cut to size", async () => {
    m.closeCardDraft();
    expect(await open({ by: "agent", look: "facts", name: "My order", parts: [{ path: "#a", label: "L".repeat(90) }] })).toBe(true);
    expect(must()).toMatchObject({ name: "My order", look: "facts" });
    expect(must().parts[0]?.label.length).toBeLessThanOrEqual(40);
  });
  it("joins the card this page has, without changing its name or repeating a part, and says what didn't fit", async () => {
    m.closeCardDraft();
    const have = (path: string) => ({ id: path, label: path, as: "text" as const, find: { path } });
    siteCards.value = { ...NO_CARDS, cards: [{ schema: SITE_CARD_SCHEMA, id: "mine", name: "Mine", at: 1, match: { host: "shop.example" }, parts: ["#a", "#b", "#c"].map(have) }] };
    expect(await open({ parts: [{ path: "#a" }, { path: "#d" }, { path: "#e" }] })).toBe(true);
    expect(must()).toMatchObject({ id: "mine", name: "Mine", picked: { left: 1 } });
    expect(must().parts.map((p) => p.find.path)).toEqual(["#a", "#b", "#c", "#d"]);
  });
  it("opens nothing over a card being worked on, for a page that moved on, or when nothing is there", async () => {
    await add("#mine", part("a"));
    expect(await open()).toBe(false); expect(must().parts[0]?.find.path).toBe("#mine");
    m.closeCardDraft();
    expect(await open({ parts: [{ path: "#gone" }] })).toBe(false);
    expect(await m.openPickedDraft("t", "https://www.shop.example/other", { parts: [{ path: "#a" }], by: "person" }, { evalIn: page })).toBe(false);
    expect(m.cardDraft.value).toBeNull();
  });
});
