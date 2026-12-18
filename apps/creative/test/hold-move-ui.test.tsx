// @vitest-environment happy-dom
// Move cards by holding them (Labs) on the screen: a finger resting on a card picks it up, carries it, and puts it down in
// the lane (or on the lane's name) where it lets go; letting go in its own lane puts it back. A finger that moves first is
// scrolling, and nothing is picked up. Off by default: holding a card does nothing.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, TAB_OPEN_MS } from "../src/holdMove";
import { NARROW } from "../src/LaneSwitch";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, narrow: false }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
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
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, lane: string, at: number): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {},
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async (_id: string, _change: unknown, _base: unknown) => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
let under: Element | null = null;
const realMatchMedia = window.matchMedia;
const realFromPoint = document.elementFromPoint;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  under = null;
  window.matchMedia = ((q: string) => ({
    matches: q === NARROW ? fx.narrow : q === "(pointer: coarse)", media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  document.elementFromPoint = (() => under) as typeof document.elementFromPoint;
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  window.matchMedia = realMatchMedia;
  document.elementFromPoint = realFromPoint;
  fx.settings = {};
  fx.narrow = false;
});

async function open(settings: Record<string, unknown>) {
  fx.settings = settings;
  fx.room = fakeRoom([cardRow("a1", "First idea", "ideas", 1), cardRow("a2", "Second idea", "ideas", 2), cardRow("b1", "Short one", "shortlist", 3)]);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}

function touch(el: Element, type: string, x: number, y: number) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const t = [{ clientX: x, clientY: y }];
  Object.defineProperty(e, type === "touchend" ? "changedTouches" : "touches", { value: t });
  if (type === "touchend") Object.defineProperty(e, "touches", { value: [] });
  el.dispatchEvent(e);
  return e;
}
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("missing from the page");
  return x;
}
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const card = (id: string) => must(root.querySelector<HTMLElement>(`.card[data-card="${id}"]`));
const text = (id: string) => must(card(id).querySelector(".card-text"));
const lane = (id: string) => must(root.querySelector<HTMLElement>(`section.lane[data-lane="${id}"]`));
const said = () => root.querySelector(".hold-said")?.textContent ?? "";

describe("move cards by holding them", () => {
  it("does nothing while the switch is off", async () => {
    await open({});
    await act(() => { touch(text("a1"), "touchstart", 40, 40); });
    await wait(HOLD_MS + 80);
    expect(card("a1").classList.contains("dragging")).toBe(false);
    expect(root.querySelector(".hold-ghost")).toBeNull();
  });

  it("picks a card up after a short hold and puts it down in the lane it is let go over", async () => {
    const room = await open({ labsHoldMove: true });
    const start = text("a1");
    await act(() => { touch(start, "touchstart", 40, 40); });
    expect(card("a1").hasAttribute("data-hold-press")).toBe(true);
    await wait(HOLD_MS + 80);
    expect(card("a1").classList.contains("dragging")).toBe(true);
    expect(root.querySelector(".hold-ghost .card-text")?.textContent).toBe("First idea");
    expect(said()).toContain("Picked up “First idea”");
    expect(lane("shortlist").classList.contains("can-drop")).toBe(true);

    under = lane("shortlist");
    let moved!: Event;
    await act(() => { moved = touch(start, "touchmove", 300, 60); });
    expect(moved.defaultPrevented).toBe(true);
    await wait(60);
    expect(lane("shortlist").classList.contains("drop-over")).toBe(true);
    expect(lane("shortlist").textContent).toContain("Drop here");

    await act(() => { touch(start, "touchend", 300, 60); });
    await wait(400);
    expect(room.patch).toHaveBeenCalledWith("a1", { lane: "shortlist" }, expect.objectContaining({ text: "First idea" }));
    expect(root.querySelector(".hold-ghost")).toBeNull();
    expect(said()).toBe("Moved to Shortlist.");
  });

  it("puts the card back when it is let go in its own lane", async () => {
    const room = await open({ labsHoldMove: true });
    const start = text("a1");
    await act(() => { touch(start, "touchstart", 40, 40); });
    await wait(HOLD_MS + 80);
    under = lane("ideas");
    await act(() => { touch(start, "touchmove", 60, 120); });
    await wait(40);
    await act(() => { touch(start, "touchend", 60, 120); });
    await wait(400);
    expect(room.patch).not.toHaveBeenCalled();
    expect(card("a1").classList.contains("dragging")).toBe(false);
    expect(said()).toBe("Put back.");
  });

  it("lets a finger that moves first scroll, without picking anything up", async () => {
    await open({ labsHoldMove: true });
    const start = text("a1");
    await act(() => { touch(start, "touchstart", 40, 40); });
    let moved!: Event;
    await act(() => { moved = touch(start, "touchmove", 40, 90); });
    expect(moved.defaultPrevented).toBe(false);
    await wait(HOLD_MS + 80);
    expect(card("a1").classList.contains("dragging")).toBe(false);
    expect(card("a1").hasAttribute("data-hold-press")).toBe(false);
  });

  it("does not start from a card's buttons", async () => {
    await open({ labsHoldMove: true });
    const button = must(card("a1").querySelector("button"));
    await act(() => { touch(button, "touchstart", 40, 40); });
    await wait(HOLD_MS + 80);
    expect(card("a1").classList.contains("dragging")).toBe(false);
  });

  it("one lane at a time: a lane's name held under the card opens it, and letting go there moves the card", async () => {
    fx.narrow = true;
    const room = await open({ labsHoldMove: true });
    const shown = () => [...root.querySelectorAll<HTMLElement>("section.lane")].filter((l) => !l.hidden).map((l) => l.dataset.lane);
    expect(shown()).toEqual(["ideas"]);
    const start = text("a1");
    await act(() => { touch(start, "touchstart", 40, 200); });
    await wait(HOLD_MS + 80);
    const tab = must(root.querySelectorAll('.lane-switch [role="tab"]')[1]);
    under = tab;
    await act(() => { touch(start, "touchmove", 200, 20); });
    await wait(60);
    expect(tab.hasAttribute("data-hold-over")).toBe(true);
    await act(() => { touch(start, "touchmove", 201, 20); });
    await wait(TAB_OPEN_MS + 120);
    expect(shown()).toEqual(["shortlist"]);
    expect(said()).toBe("Shortlist is open.");
    await act(() => { touch(start, "touchend", 201, 20); });
    await wait(400);
    expect(room.patch).toHaveBeenCalledWith("a1", { lane: "shortlist" }, expect.anything());
    expect(tab.hasAttribute("data-hold-over")).toBe(false);
  });
});
