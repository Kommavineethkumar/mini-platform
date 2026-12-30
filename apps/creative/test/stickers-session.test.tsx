// @vitest-environment happy-dom
// Stickers and stamps (Labs): marks that stay on a card, put on from the card's menu or stamped from the sticker sheet.
// Off by default, and with the switch off the cards and menus are as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { newSticker, stickerId } from "../src/stickers";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 10 } },
  { id: "c2", value: { t: "card", text: "Book club", lane: "ideas", by: asha, at: 20 } },
  { id: stickerId("c1", "asha", "heart"), value: newSticker("c1", "heart", asha, 30) },
  { id: stickerId("c1", "me", "ship"), value: newSticker("c1", "ship", by, 31) },
];

function fakeRoom(list: { id: string; value: unknown }[], readOnly = false) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
type FakeRoom = ReturnType<typeof fakeRoom>;

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, readOnly = false) {
  fx.settings = settings;
  fx.room = fakeRoom(entries(), readOnly);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as FakeRoom;
}
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card[data-card]")].find(c => c.querySelector(".card-text")?.textContent === text);
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name);
const row = (text: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find(i => i.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

describe("stickers and stamps", () => {
  it("changes nothing while the switch is off, even with stickers saved", async () => {
    await open({});
    expect(root.querySelector(".stk-layer")).toBeNull();
    await click(named("More for Hack week"));
    expect(row("Add a sticker")).toBeUndefined();
  });

  it("shows the stickers on their card, in words for a screen reader", async () => {
    await open({ labsStickers: true });
    const c = card("Hack week");
    expect([...(c?.querySelectorAll(".stk-layer .stk") ?? [])].map((s) => s.getAttribute("data-kind"))).toEqual(["heart", "ship"]);
    expect(c?.textContent).toContain("Stickers: Heart from Asha, Ship it from you");
    expect(card("Book club")?.querySelector(".stk-layer")).toBeNull();
  });

  it("puts a sticker on from the card's menu, and takes yours off from the same place", async () => {
    const room = await open({ labsStickers: true });
    await click(named("More for Book club"));
    await click(row("Add a sticker"));
    const picks = [...document.querySelectorAll<HTMLButtonElement>(".stk-pick [role=menuitemcheckbox]")];
    expect(picks).toHaveLength(5);
    await click(picks[0]);
    await settle();
    expect(room.update).toHaveBeenCalledWith(stickerId("c2", "me", "star"), expect.objectContaining({ t: "sticker", card: "c2", kind: "star", by }));
    expect(said()).toBe("Put Star on Book club");

    await click(named("More for Hack week"));
    await click(row("Add a sticker"));
    const ship = document.querySelector<HTMLButtonElement>('.stk-pick [data-kind="ship"]');
    expect(ship?.getAttribute("aria-checked")).toBe("true");
    await click(ship);
    await settle();
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: stickerId("c1", "me", "ship") }]);
    expect(said()).toBe("Took Ship it off Hack week");
  });

  it("takes your own sticker off with a press on it, and leaves other people's alone", async () => {
    const room = await open({ labsStickers: true });
    const c = card("Hack week");
    expect(c?.querySelector('span.stk[data-kind="heart"]')).toBeTruthy();
    await click(c?.querySelector('button.stk[data-kind="ship"]'));
    await settle();
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: stickerId("c1", "me", "ship") }]);
  });

  it("stamps card after card from the sticker sheet, where each was pressed", async () => {
    const room = await open({ labsStickers: true });
    await click(named("More"));
    await click(row("Sticker sheet"));
    const sheet = document.querySelector('[role=toolbar][aria-label="Sticker sheet"]');
    expect(sheet).toBeTruthy();
    await click(sheet?.querySelector('button[data-kind="later"]'));
    expect(sheet?.querySelector('button[data-kind="later"]')?.getAttribute("aria-pressed")).toBe("true");
    const target = card("Book club")?.querySelector(".card-text");
    await act(() => { target?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: 0 })); });
    await settle();
    expect(room.update).toHaveBeenCalledWith(stickerId("c2", "me", "later"), expect.objectContaining({ t: "sticker", card: "c2", kind: "later" }));
    expect(said()).toBe("Stamped Later on Book club");
    await click(named("Close the sticker sheet"));
    expect(document.querySelector('[aria-label="Sticker sheet"]')).toBeNull();
  });

  it("takes the keyboard as it opens, so Escape puts the sheet away", async () => {
    await open({ labsStickers: true });
    await click(named("More"));
    await click(row("Sticker sheet"));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.activeElement?.closest('[aria-label="Sticker sheet"]')).toBeTruthy();
    await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.querySelector('[aria-label="Sticker sheet"]')).toBeNull();
    expect(document.activeElement).toBe(named("More"));
  });

  it("lets people who can only read see the stickers, not change them", async () => {
    await open({ labsStickers: true }, true);
    expect(card("Hack week")?.querySelectorAll(".stk-layer .stk")).toHaveLength(2);
    expect(card("Hack week")?.querySelector("button.stk")).toBeNull();
    await click(named("More"));
    expect(row("Sticker sheet")).toBeUndefined();
  });
});
