// The live card dialog: what it shows before and after a part is picked, saving, and asking before picked parts are lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_CARDS, type PageRead, type SiteCards } from "../core/siteCards";

const tabs = signal({ tabs: [{ id: "t", url: "https://shop.example/orders/1234" }] });
const siteCards = signal<SiteCards>(NO_CARDS), siteCardsOn = signal(true);
const readPage = vi.fn<(id: string, parts: readonly unknown[]) => Promise<PageRead | null>>();
const copyPage = vi.fn(async (_id: string, parts: readonly unknown[]) => parts.map(() => ({ w: 90, h: 20, bg: "", styles: [], root: { s: -1, c: ["Paid as drawn"] } })));
const saveSiteCard = vi.fn(async (_: unknown) => true), setReadyCard = vi.fn(async () => true), quietToast = vi.fn();
const pickElement = vi.fn(async () => ({ state: "picked", selector: "#p", url: "https://shop.example/orders/1234" }));
let n = 0;
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
const setAwakeSite = vi.fn(async (host: string, on: boolean) => { siteCards.value = { ...siteCards.value, awake: on ? [host] : [] }; return true; });
vi.mock("../live", () => ({ quietToast }));
const send = vi.fn(async (_: unknown) => ({}));
vi.mock("../mini", () => ({ mini: { ui: { toastError: vi.fn() }, intents: { send } } }));
vi.mock("../state", () => ({ tabs, uid: (p: string) => `${p}-${++n}` }));
vi.mock("../pages", () => ({ evalIn: async () => ({ text: "Paid", rows: [], label: "Status", mark: null }) }));
vi.mock("../elementPop", () => ({ pickElement }));
vi.mock("../siteCards", () => ({ cardShown: signal(false), siteCards, siteCardsOn, readPage, copyPage, saveSiteCard, setAwakeSite, setReadyCard, removeSiteCard: vi.fn(async () => true), loadSiteCards: async () => {}, mayHaveCard: () => true }));
// The person picks on the page and presses Make card (cardParts.ts has its own tests).
const startParts = vi.fn(async (id: string, o: { want?: string }): Promise<boolean> => openPickedDraft(id, "https://shop.example/orders/1234", { parts: [{ path: "#p" }], by: "person", want: o.want }));
vi.mock("../cardParts", () => ({ startParts: (id: string, o: { want?: string }) => startParts(id, o) }));
const { SiteCardDialog, pickedNote } = await import("./SiteCardDialog");
const { cardDraft, closeCardDraft, openCardDraft, openPickedDraft } = await import("../siteCardEdit");

let root: HTMLElement;
const text = () => document.body.textContent ?? "";
const press = async (label: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`no ${label}`); await act(async () => { b.click(); for (let i = 0; i < 30; i++) await Promise.resolve(); }); await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); };
beforeEach(async () => {
  vi.clearAllMocks(); siteCards.value = NO_CARDS;
  readPage.mockImplementation(async (_, parts) => ({ title: "Shop", signIn: false, parts: parts.map(() => ({ found: true, text: "Paid", rows: [] })) }));
  root = document.createElement("div"); document.body.appendChild(root);
  await openCardDraft("t");
  await act(async () => { render(h(SiteCardDialog, { front: "t" }), root); });
});
afterEach(() => { act(() => { closeCardDraft(); render(null, root); }); root.remove(); });

it("asks for a part first, and says what a card can't do", () => {
  expect(text()).toContain("Live card for shop.example");
  expect(text()).toContain("Pick parts of the page and they show here.");
  expect(text()).toContain("What the card reads stays on this device. It can't press anything or read what you type.");
  expect(text()).not.toContain("Save card");
});
it("fills the preview from the page once a part is picked, then saves", async () => {
  await press("Pick parts of the page");
  expect(document.querySelector(".sc-preview .mini-pagecopy")?.shadowRoot?.textContent).toContain("Paid as drawn");
  await press("Only the facts");
  expect(document.querySelector(".sc-preview")?.textContent).toContain("Paid");
  expect(document.querySelector(".sc-preview .mini-pagecopy")).toBeNull();
  await press("As on the page");
  expect([...document.querySelectorAll("input")].map((i) => i.value)).toEqual(expect.arrayContaining(["shop.example", "Status"]));
  expect(text()).toContain("Show it on");
  await press("Save card");
  expect(saveSiteCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ look: "page" }));
  expect(quietToast).toHaveBeenCalledWith("Card saved. Rest the pointer on this tab in the sidebar to see it.");
  expect(cardDraft.value).toBeNull();
});
it("asks once before picked parts are lost", async () => {
  await press("Pick parts of the page");
  await press("Cancel");
  expect(text()).toContain("Close without saving this card?");
  await press("Keep editing");
  expect(cardDraft.value).not.toBeNull();
  await press("Cancel"); await press("Close without saving");
  expect(cardDraft.value).toBeNull();
  expect(saveSiteCard).not.toHaveBeenCalled();
});
it("turns a ready-made card off", async () => {
  const t = document.querySelector<HTMLElement>('[role="switch"][aria-label="Price card"]');
  expect(t?.getAttribute("aria-checked")).toBe("true");
  await act(async () => { t?.click(); });
  expect(setReadyCard).toHaveBeenCalledWith("price", false);
});
it("hands the person's words to the agent as a draft there, and closes", async () => {
  const field = document.querySelector<HTMLInputElement>('input[placeholder="Order status and delivery day"]');
  if (!field) throw new Error("no field");
  await act(async () => { field.value = "price and stock"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Ask the agent");
  expect(send).toHaveBeenCalledWith({ beside: true, intent: "ask.agent", data: { prompt: expect.stringContaining("I want it to show: price and stock") } });
  expect(cardDraft.value).toBeNull();
});
it("says when the agent suggested the card, and waits while another tab is in front", async () => {
  await press("Pick parts of the page");
  await act(async () => { cardDraft.value = cardDraft.value && { ...cardDraft.value, suggested: "agent" }; });
  expect(text()).toContain("The agent suggested this card. Check it, then save it or close it.");
  await act(async () => { render(h(SiteCardDialog, { front: "other" }), root); });
  expect(text()).not.toContain("Live card for");
  expect(cardDraft.value).not.toBeNull();
});

describe("refreshing a card while its tab is asleep", () => {
  const toggle = () => document.querySelector<HTMLElement>('[role="switch"][aria-label="Refresh while the tab is asleep"]');
  it("is off, and asks for the site before it is on", async () => {
    await press("Pick parts of the page");
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle()?.click(); });
    expect(text()).toContain("Let cards open shop.example in the background?");
    expect(text()).toContain("signed in as you are there");
    await press("Not now");
    expect(setAwakeSite).not.toHaveBeenCalled();
    await act(async () => { toggle()?.click(); });
    await press("Allow shop.example");
    expect(setAwakeSite).toHaveBeenCalledExactlyOnceWith("shop.example", true);
    expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    await act(async () => { toggle()?.click(); });
    expect(setAwakeSite).toHaveBeenLastCalledWith("shop.example", false);
  });
  it("lists the other sites that were allowed, to take back", async () => {
    await act(async () => { siteCards.value = { ...siteCards.value, awake: ["mail.example"] }; });
    await act(async () => { document.querySelector<HTMLElement>('button[aria-label="Stop opening mail.example in the background"]')?.click(); });
    expect(setAwakeSite).toHaveBeenCalledWith("mail.example", false);
  });
});
it("has a switch for the cards Mini suggests, and says when a card is one", async () => {
  const toggle = document.querySelector<HTMLElement>('[aria-label="Let Mini suggest cards"]');
  expect(toggle).not.toBeNull();
  await press("Pick parts of the page");
  await act(async () => { cardDraft.value = cardDraft.value && { ...cardDraft.value, suggested: "mini" }; });
  expect(text()).toContain("Mini suggested this card. Check it, then save it or close it.");
});
it("has the agent's switch off to start, with what it sends beside it, and hides it with the suggestions off", async () => {
  const find = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  const AGENT = "Let Mini's agent pick what they show";
  const { offers } = await import("../cardOffer");
  await act(async () => { offers.value = { v: 1, last: 0, noes: 0, skip: [] }; });
  expect(text()).toContain("Off. Mini picks on this device");
  expect(text()).toContain("the words of up to 20 parts of the page to the Agent's model, once a day at most");
  expect(text()).toContain("It uses some of your usage");
  await act(async () => { offers.value = { ...offers.value, off: undefined, agent: true }; });
  expect(text()).toContain("On. The agent reads parts of the page without asking you each time");
  await act(async () => { offers.value = { v: 1, last: 0, noes: 0, skip: [], off: true, agent: true }; });
  expect(find(AGENT)).toBeNull();
  await act(async () => { offers.value = { v: 1, last: 0, noes: 0, skip: [] }; });
  expect(find(AGENT)).not.toBeNull();
});

it("keeps the keyboard beside a part that is removed, and on Save card when saving fails", async () => {
  // As browsers do: a control has a box, and one that is turned off loses the keyboard (happy-dom does neither).
  const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never);
  const watch = new MutationObserver(() => {
    const at = document.activeElement as HTMLButtonElement;
    if (!at.disabled) return;
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
  try {
    await press("Pick parts of the page");
    let fail = () => {};
    saveSiteCard.mockImplementationOnce(() => new Promise((_, no) => { fail = () => no(new Error("fixture")); }));
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Save card")?.focus();
    await press("Save card");
    await vi.waitFor(() => expect(document.activeElement).toBe(document.body));
    await act(async () => { fail(); });
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Save card"));
    const remove = document.querySelector<HTMLElement>(".sc-part button");
    await act(async () => { remove?.focus(); remove?.click(); });
    expect(remove?.isConnected).toBe(false);
    await vi.waitFor(() => expect(document.activeElement?.closest(".sc")).not.toBeNull());
  } finally { watch.disconnect(); boxes.mockRestore(); }
});
it("picks on the page with the words typed here, and says who chose the parts", async () => {
  const field = document.querySelector<HTMLInputElement>('input[placeholder="Order status and delivery day"]');
  await act(async () => { field!.value = "only the status"; field!.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Pick parts of the page");
  expect(startParts).toHaveBeenCalledExactlyOnceWith("t", { want: "only the status" });
  expect(text()).toContain("These are the parts you picked. Check the card, then save it.");
  expect(saveSiteCard).not.toHaveBeenCalled();
});
it("words the note by who chose, and says when parts didn't fit", () => {
  expect(pickedNote({ picked: { by: "agent", left: 0 }, want: "only the score" })).toBe("The agent chose this from the parts you picked, for “only the score”. Check the card, then save it.");
  expect(pickedNote({ picked: { by: "fallback", left: 0 }, want: "x" })).toContain("The agent didn't choose, so these are the parts as you picked them.");
  expect(pickedNote({ picked: { by: "person", left: 2 }, id: "c" })).toContain("2 parts didn't fit: a card shows up to 4.");
});
