// @vitest-environment happy-dom
// Live cards for websites in the sidebar (Labs, `labs.sitecards`, off): the row and the pinned tile open a card that asks the
// Browser what the page says, ask again while it is open and stop when it closes; when it must not ask at all; and the menu's row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { HOVER_OPEN_MS, dismissHoverCard } from "@mini/kit";
import { presenting } from "../../state/audience";
import { screenShared } from "../../state/glanceSafeStore";
import { labSiteCards, labTabCards } from "../../state/labSignals";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({ ok: true })), sidebarQuery: vi.fn(async () => null) }));
import { sidebarCommand, sidebarQuery } from "./commands";
import { PinButton } from "./Arc";
import { EntryMenu, EntryRow } from "./rows";
import { LIVE_CARD_MS } from "./siteCard";

const B = "dev.mini.browser";
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const tab = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id: "t1", kind: "tab", title: "Your order", url: "https://shop.example/orders/9", ...over });
const live = (title: string) => ({ ok: true, card: { state: "live", name: "Order", at: Date.now(), data: { kind: "list", items: [{ title, subtitle: "Status" }] } } });

let root: HTMLElement;
let tick = 0;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000 + ++tick * 60_000);
  vi.mocked(sidebarQuery).mockReset().mockResolvedValue(live("On the way")); vi.mocked(sidebarCommand).mockClear();
  labSiteCards.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 8, y: 100, width: 240, height: 28, top: 100, left: 8, right: 248, bottom: 128, toJSON: () => ({}) } as DOMRect);
});
afterEach(() => {
  act(() => { dismissHoverCard(); render(null, root); }); root.remove();
  labSiteCards.value = false; labTabCards.value = false; presenting.value = false; screenShared.value = false;
  vi.restoreAllMocks(); vi.useRealTimers();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const draw = (e: SbEntry) => act(() => render(h(Fragment, null, h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {}, sibs: "x" })), root));
const rest = async (sel = ".sb-r") => {
  const el = must(root.querySelector<HTMLElement>(sel));
  act(() => { el.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" })); });
  await wait(HOVER_OPEN_MS + 10);
  await wait(20);
  return el;
};
const card = () => document.querySelector<HTMLElement>(".mini-hovercard");

describe("resting on a web tab", () => {
  it("opens the card with the tab's name, then what its page says, and asks again while it is open", async () => {
    draw(tab());
    const row = await rest();
    expect(row.getAttribute("title")).toBeNull();
    expect(card()?.textContent).toContain("Your order");
    expect(card()?.textContent).toContain("On the way");
    expect(card()?.textContent).toContain("Order");
    expect(sidebarQuery).toHaveBeenCalledExactlyOnceWith(B, "action", { id: "t1", action: "site:card" });
    vi.mocked(sidebarQuery).mockResolvedValue(live("Delivered"));
    await wait(LIVE_CARD_MS + 10);
    expect(card()?.textContent).toContain("Delivered");
    act(() => { dismissHoverCard(); });
    const asked = vi.mocked(sidebarQuery).mock.calls.length;
    await wait(LIVE_CARD_MS * 3);
    expect(sidebarQuery).toHaveBeenCalledTimes(asked);
  });
  it("shows only the tab's name and site when its page has no card, and asks once", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, card: null });
    draw(tab()); await rest(); await wait(LIVE_CARD_MS * 2);
    expect(card()?.textContent).toBe("Your ordershop.example");
    expect(sidebarQuery).toHaveBeenCalledTimes(1);
  });
  it("draws what a page wrote as text", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue(live("<img src=x onerror=alert(1)>"));
    draw(tab()); await rest();
    expect(card()?.querySelector("img[src=x]")).toBeNull();
    expect(card()?.textContent).toContain("<img src=x onerror=alert(1)>");
    // Its one button is Mini's own Expand.
    expect(card()?.querySelector("button:not(.sb-live-out),a")).toBeNull();
  });
  it("shows the tab's picture only with Preview cards for tabs on, and not beside live facts", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, card: null });
    draw(tab({ thumbnail: PNG })); await rest();
    expect(card()?.querySelector("img")).toBeNull();
    act(() => { dismissHoverCard(); labTabCards.value = true; });
    await wait(1000); await rest();
    expect(card()?.querySelector("img")).not.toBeNull();
  });
});

describe("when the Browser is never asked", () => {
  it.each([["a private tab", { private: true }], ["a hidden tab", { redacted: true }], ["Mini's own page", { url: "mini://newtab" }]])("%s", async (_, over) => {
    draw(tab(over)); await rest(); await wait(LIVE_CARD_MS);
    expect(sidebarQuery).not.toHaveBeenCalled();
  });
  it.each([["the lab is off", () => { labSiteCards.value = false; }], ["presenting", () => { presenting.value = true; }], ["the screen is shared", () => { screenShared.value = true; }]])("%s", async (_, set) => {
    act(set);
    draw(tab()); const row = await rest(); await wait(LIVE_CARD_MS);
    expect(card()).toBeNull();
    expect(row.getAttribute("title")).toContain("Your order");
    expect(sidebarQuery).not.toHaveBeenCalled();
  });
  it("an open card goes as presenting starts", async () => {
    draw(tab()); await rest();
    expect(card()).not.toBeNull();
    act(() => { presenting.value = true; });
    await wait(10);
    expect(card()).toBeNull();
  });
});

it("a pinned tile opens the same card", async () => {
  act(() => render(h(PinButton, { e: tab({ pinned: true }), tab: 0 }), root));
  const tile = await rest(".sb-pin");
  expect(tile.getAttribute("title")).toBeNull();
  expect(tile.getAttribute("aria-label")).toContain("Your order");
  expect(card()?.textContent).toContain("On the way");
  act(() => { labSiteCards.value = false; });
  await wait(10);
  expect(must(root.querySelector(".sb-pin")).getAttribute("title")).toContain("Your order");
});

describe("Live card… in a tab's menu", () => {
  const row = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.includes("Live card…"));
  const open = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 1, y: 1 }, onClose: () => {}, onSnooze: () => {} }), root));
  it("brings the tab forward, then opens its card", async () => {
    open(tab());
    await act(async () => { row()?.click(); await vi.advanceTimersByTimeAsync(1); });
    expect(vi.mocked(sidebarCommand).mock.calls.map((c) => c.slice(1))).toEqual([["activate"], ["action", { action: "siteCard" }]]);
  });
  it("is not there with the lab off, or for a private tab", () => {
    open(tab({ private: true })); expect(row()).toBeUndefined();
    act(() => render(null, root)); labSiteCards.value = false;
    open(tab()); expect(row()).toBeUndefined();
  });
});

describe("a card with the page's own look", () => {
  const copies = [{ w: 300, h: 60, bg: "rgb(1, 1, 1)", styles: [{ color: "rgb(200, 0, 0)" }], root: { s: 0, c: ["Out for delivery"] } }];
  const look = (c: unknown = copies) => ({ ok: true, card: { ...live("Fact").card, copies: c } });
  const part = () => card()?.querySelector(".mini-pagecopy");
  it("draws the part instead of the facts, and does not draw it again while it is the same", async () => {
    vi.mocked(sidebarQuery).mockImplementation(async () => structuredClone(look()));
    draw(tab()); await rest();
    expect(part()?.shadowRoot?.textContent).toContain("Out for delivery");
    expect(card()?.textContent).not.toContain("Fact");
    const drawn = part()?.shadowRoot?.querySelector("span");
    await wait(LIVE_CARD_MS + 10);
    expect(part()?.shadowRoot?.querySelector("span")).toBe(drawn);
  });
  it("falls back to the facts when the copy is not one", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue(look([{ w: 1, html: "<b>x</b>" }]));
    draw(tab()); await rest();
    expect(part()).toBeNull();
    expect(card()?.textContent).toContain("Fact");
  });
  it("opens the page from its title, and a press on it does not put the card away first", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue(look());
    draw(tab()); await rest();
    const open = card()?.querySelector<HTMLElement>(".sb-live-open");
    act(() => { open?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(card()).not.toBeNull();
    act(() => { open?.click(); });
    expect(vi.mocked(sidebarCommand).mock.calls[0]?.slice(1)).toEqual(["activate"]);
    expect(card()).toBeNull();
  });
});
