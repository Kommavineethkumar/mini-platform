// @vitest-environment happy-dom
// Present a board (Labs) on the screen: the host picks a path from More and starts the show, moves it on and ends it,
// each stop also going on screen; the room sees the stop on stage, reacts, steps out to explore and rejoins. Off by
// default: the menu offers nothing and a stored show draws nothing.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHOW_ID, startShow, moveTo, type Show } from "../src/present";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  live: undefined as unknown as { spotlight: ReturnType<typeof vi.fn>; react: ReturnType<typeof vi.fn>; setLive: ReturnType<typeof vi.fn> },
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => {
      fx.live = { spotlight: vi.fn(async () => ({ ok: true })), react: vi.fn(() => true), setLive: vi.fn() };
      return {
        snapshot: () => fx.snap,
        subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
        close() {}, start: vi.fn(async () => ({ ok: true })), lookAt: vi.fn(), ...fx.live,
      };
    },
  };
});

const rico = { id: "me", name: "Rico" };
const ana = { id: "ana", name: "Ana" };
const meRow = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const snapOf = (host: boolean): Record<string, unknown> => ({
  state: { v: 1, title: "Offsite ideas", kind: "brainstorm", host: host ? rico : ana, startedAt: 1000, endedAt: null, timer: null, spotlight: null },
  phase: "live", people: [meRow], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host }, hostHere: true,
  canStart: false, canControl: host, canTakeOver: false,
});

type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, by = rico, lane = "ideas"): Row => ({ id, value: { t: "card", text, lane, by, at: 1 } });
const showRow = (s: Show): Row => ({ id: SHOW_ID, value: s });

function fakeRoom(entries: Row[]) {
  const watch = new Set<() => void>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) { if (event !== "change") return () => {}; watch.add(cb); return () => { watch.delete(cb); }; },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.listeners.clear();
  fx.settings = { labsPresent: true };
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .mini-scrim")) n.remove();
});

async function open(entries: Row[], host = true) {
  fx.snap = snapOf(host);
  const room = fakeRoom(entries);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
  return room;
}
const button = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const need = <T,>(x: T | null | undefined): T => { expect(x).toBeTruthy(); return x as T; };
const layer = () => document.querySelector<HTMLElement>(".show-layer");
const cards = [cardRow("a", "Hack week"), cardRow("b", "Customer day", ana)];

describe("presenting from More", () => {
  it("is offered to whoever runs the live session, only with the lab on", async () => {
    await open(cards);
    await click(root.querySelector('button[aria-label="More"]'));
    expect(items().some((i) => i.textContent?.trim() === "Present the board")).toBe(true);
    await act(() => render(null, root));
    for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .mini-scrim")) n.remove();

    fx.settings = {};
    await open(cards);
    await click(root.querySelector('button[aria-label="More"]'));
    expect(items().some((i) => i.textContent?.trim() === "Present the board")).toBe(false);
  });

  it("picks a path and starts the show for everyone, putting the first card on screen", async () => {
    const room = await open(cards);
    await click(root.querySelector('button[aria-label="More"]'));
    await click(items().find((i) => i.textContent?.trim() === "Present the board"));
    const sheet = need(document.querySelector<HTMLElement>(".show-sheet"));
    expect(sheet.querySelectorAll(".show-path-row")).toHaveLength(2);
    await click(button(sheet, "Leave out"));
    expect(sheet.querySelectorAll(".show-path-row")).toHaveLength(1);
    await click(button(sheet, "Start presenting"));
    expect(room.update).toHaveBeenCalledWith(SHOW_ID, expect.objectContaining({ t: "show", stops: [{ k: "card", id: "b" }], step: 0, on: true }));
    expect(fx.live.spotlight).toHaveBeenCalledWith("b");
  });
});

describe("the show", () => {
  it("draws nothing with the lab off, or from an earlier session", async () => {
    fx.settings = {};
    await open([...cards, showRow(startShow([{ k: "card", id: "a" }], rico, 5000))]);
    expect(layer()).toBeNull();
    await act(() => render(null, root));
    fx.settings = { labsPresent: true };
    await open([...cards, showRow(startShow([{ k: "card", id: "a" }], rico, 1000 - 120_000))]);
    expect(layer()).toBeNull();
  });

  it("lets the host move it on and end it, moving the spotlight with it", async () => {
    const show = startShow([{ k: "card", id: "a" }, { k: "card", id: "b" }, { k: "lane", id: "ideas" }], rico, 5000);
    const room = await open([...cards, showRow(show)]);
    const l = need(layer());
    expect(l.getAttribute("aria-label")).toBe("You are presenting");
    expect(l.querySelector(".show-stop .show-text")?.textContent).toBe("Hack week");
    expect(l.querySelector(".show-count")?.textContent).toBe("Stop 1 of 3");
    expect(l.querySelector<HTMLElement>('.show-stop[aria-label="This stop"]')?.tabIndex).toBe(0);
    expect(l.querySelector(".show-next")?.textContent).toBe("Next: Customer day");
    await click(button(l, "Next"));
    expect(room.update).toHaveBeenLastCalledWith(SHOW_ID, expect.objectContaining({ step: 1, on: true }));
    expect(fx.live.spotlight).toHaveBeenLastCalledWith("b");
    await click(button(l, "End the show"));
    expect(room.update).toHaveBeenLastCalledWith(SHOW_ID, expect.objectContaining({ on: false }));
    expect(fx.live.spotlight).toHaveBeenLastCalledWith(null);
  });

  it("moves on with the arrow keys and puts nothing on screen for a lane", async () => {
    const show = moveTo(startShow([{ k: "card", id: "a" }, { k: "lane", id: "ideas" }], rico, 5000), 0, rico, 5000);
    const room = await open([...cards, showRow(show)]);
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(room.update).toHaveBeenLastCalledWith(SHOW_ID, expect.objectContaining({ step: 1 }));
    expect(fx.live.spotlight).toHaveBeenLastCalledWith(null);
  });

  it("tells the writer their card is up, lets the room react, and step out and back in", async () => {
    const show = startShow([{ k: "card", id: "a" }], ana, 5000);
    await open([...cards, showRow(show)], false);
    const l = need(layer());
    expect(l.getAttribute("aria-label")).toBe("Ana is presenting");
    expect(l.querySelector(".show-yours")?.textContent).toContain("Your card is up");
    expect(button(l, "Next")).toBeUndefined();
    await click(button(l, "Agree"));
    expect(fx.live.react).toHaveBeenCalledWith("agree");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true })); });
    expect(fx.live.react).toHaveBeenLastCalledWith("love");
    await click(button(l, "Explore on my own"));
    expect(layer()).toBeNull();
    const chip = need(document.querySelector<HTMLElement>(".show-rejoin"));
    expect(chip.textContent).toContain("Ana is presenting · Stop 1 of 1");
    expect(fx.live.setLive).toHaveBeenLastCalledWith({ "creative.show": { aside: true } });
    await click(button(chip, "Rejoin"));
    expect(layer()).not.toBeNull();
    expect(fx.live.setLive).toHaveBeenLastCalledWith(null);
  });

  it("says a deleted card is no longer on the board rather than showing a hole", async () => {
    await open([...cards, showRow(startShow([{ k: "card", id: "zz" }], rico, 5000))]);
    expect(layer()?.querySelector(".show-gone")?.textContent).toBe("This stop is no longer on the board.");
  });
});
