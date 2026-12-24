// Taking in a card from a file: what the person is shown before it is kept, and that nothing is kept without their Add.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_CARDS, SITE_CARD_SCHEMA, type PageRead, type SiteCard, type SiteCards } from "../core/siteCards";
import { cardFile } from "../core/siteCardFile";

const tabs = signal({ tabs: [{ id: "t", url: "https://shop.example/orders/1234" }, { id: "u", url: "https://news.example/" }] });
const siteCards = signal<SiteCards>(NO_CARDS), siteCardsOn = signal(true), cardShown = signal(false);
const readPage = vi.fn<(id: string, parts: readonly unknown[]) => Promise<PageRead | null>>();
const copyPage = vi.fn(async () => [{ v: 1, w: 200, h: 40, bg: "", styles: [{}], root: { s: 0, c: ["Out for delivery"] } }]);
const saveSiteCard = vi.fn(async (_: SiteCard) => true), quietToast = vi.fn(), saveBlob = vi.fn((_n: string, _d: string, _t: string) => true);
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../mini", () => ({ mini: { ui: { toastError: vi.fn() } } }));
vi.mock("../state", () => ({ tabs, uid: (p: string) => `${p}-new` }));
vi.mock("../pages", () => ({ evalIn: vi.fn() }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("../saveText", () => ({ saveBlob }));
vi.mock("../siteCards", () => ({ siteCards, siteCardsOn, cardShown, readPage, copyPage, saveSiteCard, setReadyCard: vi.fn(), removeSiteCard: vi.fn(), loadSiteCards: async () => {}, mayHaveCard: () => true }));
const { SiteCardDialog } = await import("./SiteCardDialog");
const { cardIncoming, openCardFile } = await import("../siteCardFile");
const { closeCardDraft, openCardDraft } = await import("../siteCardEdit");

const card: SiteCard = { schema: SITE_CARD_SCHEMA, id: "c1", name: "My order", match: { host: "shop.example", path: "/orders/*" }, at: 1, parts: [{ id: "a", label: "Status", as: "text", find: { path: "#s" } }, { id: "b", label: "Card number", as: "text", find: { path: "#n" } }] };
const file = (text = cardFile(card)) => ({ size: text.length, text: async () => text });
let root: HTMLElement;
const text = () => document.body.textContent ?? "";
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
const show = async (front = "t") => { await act(async () => { render(h(SiteCardDialog, { front }), root); }); await settle(); };
const press = async (label: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === label || x.getAttribute("aria-label") === label); if (!b) throw new Error(`no ${label}`); await act(async () => { b.click(); }); await settle(); };
beforeEach(() => {
  vi.clearAllMocks(); siteCards.value = NO_CARDS; siteCardsOn.value = true;
  readPage.mockImplementation(async (_, parts) => ({ title: "", signIn: false, parts: parts.map(() => ({ found: true, text: "Paid", rows: [] })) }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { cardIncoming.value = null; closeCardDraft(); render(null, root); }); root.remove(); });

it("shows the site, every part it reads and what it can't do, filled in from the page in front, and keeps nothing yet", async () => {
  expect(await openCardFile(file())).toBeNull();
  await show();
  for (const words of ["Add the card My order?", "someone else may have made it", "shop.example/orders/*", "Status, Card number", "Paid", "whoever made the card never sees it"]) expect(text()).toContain(words);
  expect(saveSiteCard).not.toHaveBeenCalled();
  await press("Cancel");
  expect(cardIncoming.value).toBeNull();
  expect(saveSiteCard).not.toHaveBeenCalled();
});
it("is kept on Add, as from a file", async () => {
  await openCardFile(file()); await show(); await press("Add card");
  expect(saveSiteCard.mock.calls[0]?.[0]).toMatchObject({ id: "card-new", name: "My order", from: "file" });
  expect(cardIncoming.value).toBeNull();
});
it("reads no page of another site", async () => {
  await openCardFile(file()); await show("u");
  expect(text()).toContain("Open a page of shop.example first to see it filled in.");
  expect(readPage).not.toHaveBeenCalled();
});
it("says which of the person's cards it takes the place of", async () => {
  siteCards.value = { v: 1, cards: [{ ...card, name: "Old one" }], off: [] };
  await openCardFile(file()); await show();
  expect(text()).toContain("Your card Old one, which stays in your list");
});
describe("a file that is no card", () => {
  it.each([["nonsense", "x", "isn't a live card"], ["a huge file", "x".repeat(40_000), "too big"]])("says so for %s", async (_, t, why) => {
    expect(await openCardFile(file(t))).toContain(why);
    expect(cardIncoming.value).toBeNull();
  });
  it("is not even read with the switch off", async () => {
    siteCardsOn.value = false;
    const f = file(), read = vi.spyOn(f, "text");
    expect(await openCardFile(f)).toBe("Live cards for websites is off.");
    expect(read).not.toHaveBeenCalled();
  });
});
it("a kept card can be saved as a file from the list", async () => {
  siteCards.value = { v: 1, cards: [{ ...card, match: { host: "other.example" }, from: "file" }], off: [] };
  await openCardDraft("t"); await show();
  expect(text()).toContain("other.example · from a file");
  await press("Save the card My order as a file");
  expect(saveBlob.mock.calls[0]?.[0]).toBe("my-order.minicard.json");
  expect(JSON.parse(saveBlob.mock.calls[0]?.[1] ?? "")).toMatchObject({ name: "My order", match: { host: "other.example" } });
});

it("draws a card with the page's own look as the page draws it, before it is kept", async () => {
  await openCardFile(file(cardFile({ ...card, look: "page" })));
  await show();
  expect(copyPage).toHaveBeenCalled();
  expect(document.querySelector(".mini-pagecopy")?.shadowRoot?.textContent).toContain("Out for delivery");
  expect(saveSiteCard).not.toHaveBeenCalled();
});
