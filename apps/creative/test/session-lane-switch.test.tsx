// @vitest-environment happy-dom
// A narrow window shows one lane at a time: a row of lane tabs above it, and a sideways swipe on the lanes.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { laneStep, NARROW, SWIPE_MIN, swipeStep } from "../src/LaneSwitch";
import { Session } from "../src/Session";
import { CardField, KEYBOARD_SETTLE } from "../src/CardField";

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      settings: {},
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [],
        me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {},
      close() {},
      lookAt: vi.fn(),
    }),
  };
});
const fx = vi.hoisted(() => ({ room: undefined as unknown, narrow: false, coarse: false }));

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, lane: string, at: number): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(entries: Row[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {},
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
const realMatchMedia = window.matchMedia;
const mediaListeners = new Set<() => void>();
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  window.matchMedia = ((q: string) => ({
    get matches() { return q === NARROW ? fx.narrow : q === "(pointer: coarse)" ? fx.coarse : false; }, media: q, onchange: null,
    addEventListener: (_type: string, listener: () => void) => { if (q === NARROW) mediaListeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { if (q === NARROW) mediaListeners.delete(listener); },
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
const resize = (narrow: boolean) => act(() => {
  fx.narrow = narrow;
  for (const listener of mediaListeners) listener();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  window.matchMedia = realMatchMedia;
  mediaListeners.clear();
  fx.narrow = false;
  fx.coarse = false;
  vi.useRealTimers();
});

async function open() {
  fx.room = fakeRoom([cardRow("a1", "First idea", "ideas", 1), cardRow("a2", "Second idea", "ideas", 2), cardRow("b1", "Short one", "shortlist", 3)]);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('.lane-switch [role="tab"]')];
const shownLanes = () => [...root.querySelectorAll<HTMLElement>("section.lane")].filter(l => !l.hidden).map(l => l.getAttribute("aria-label"));

function touch(el: Element, type: string, x: number, y: number) {
  const e = new Event(type, { bubbles: true });
  const t = [{ clientX: x, clientY: y }];
  Object.defineProperty(e, type === "touchend" ? "changedTouches" : "touches", { value: t });
  if (type === "touchend") Object.defineProperty(e, "touches", { value: [] });
  el.dispatchEvent(e);
}

describe("lane steps", () => {
  it("moves one lane at a time and stops at the ends", () => {
    expect(laneStep(0, 3, 1)).toBe(1);
    expect(laneStep(2, 3, 1)).toBe(2);
    expect(laneStep(0, 3, -1)).toBe(0);
    expect(laneStep(1, 3, -1)).toBe(0);
    expect(laneStep(5, 3, 0)).toBe(2);
    expect(laneStep(0, 0, 1)).toBe(0);
  });

  it("takes a clearly sideways move of at least the threshold as a swipe", () => {
    expect(swipeStep(-SWIPE_MIN, 0)).toBe(1);
    expect(swipeStep(SWIPE_MIN + 10, 5)).toBe(-1);
    expect(swipeStep(-(SWIPE_MIN - 1), 0)).toBe(0);
    // Mostly up or down is a scroll, not a swipe.
    expect(swipeStep(-60, 50)).toBe(0);
    // Right to left: a finger moving right shows the next lane.
    expect(swipeStep(SWIPE_MIN, 0, true)).toBe(1);
    expect(swipeStep(-SWIPE_MIN, 0, true)).toBe(-1);
  });
});

describe("one lane at a time", () => {
  it("keeps every lane side by side without tabs in a wide window", async () => {
    await open();
    expect(root.querySelector(".lane-switch")).toBeNull();
    expect(shownLanes()).toEqual(["Ideas", "Shortlist", "Decided"]);
  });

  it("shows one lane with tabs that name each lane and its count", async () => {
    fx.narrow = true;
    await open();
    expect(tabs().map(t => t.textContent)).toEqual(["Ideas2 cards", "Shortlist1 card", "Decided"]);
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs()[0]?.querySelector("svg")).not.toBeNull();
    expect(shownLanes()).toEqual(["Ideas"]);
    const panel = tabs()[0]?.getAttribute("aria-controls");
    expect(panel && document.getElementById(panel)?.getAttribute("aria-label")).toBe("Ideas");

    await act(() => { tabs()[1]?.click(); });
    expect(shownLanes()).toEqual(["Shortlist"]);
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector(".lanes")?.getAttribute("data-enter")).toBe("next");

    await act(() => { tabs()[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(shownLanes()).toEqual(["Ideas"]);
    expect(root.querySelector(".lanes")?.getAttribute("data-enter")).toBe("prev");
    expect(document.activeElement).toBe(tabs()[0]);
  });

  it.each([
    ["Control+End", "End", { ctrlKey: true }],
    ["Command+Home", "Home", { metaKey: true }],
    ["Alt+Right", "ArrowRight", { altKey: true }],
    ["Shift+Left", "ArrowLeft", { shiftKey: true }],
    ["already handled End", "End", undefined],
  ] as const)("does not switch lanes for %s, while plain navigation still works", async (_name, key, modifiers) => {
    fx.narrow = true;
    await open();
    const short = tabs()[1];
    if (!short) throw new Error("Missing Shortlist tab");
    await act(() => { short.focus(); short.click(); });
    expect(shownLanes()).toEqual(["Shortlist"]);
    expect(document.activeElement).toBe(short);
    const handled = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
    if (!modifiers) handled.preventDefault();
    await act(() => { short.dispatchEvent(handled); });
    expect(shownLanes()).toEqual(["Shortlist"]);
    expect(document.activeElement).toBe(short);
    expect(handled.defaultPrevented).toBe(!modifiers);
    expect(short.getAttribute("aria-selected")).toBe("true");
    const plain = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    await act(() => { short.dispatchEvent(plain); });
    expect(plain.defaultPrevented).toBe(true);
    const index = key === "End" || key === "ArrowRight" ? 2 : 0;
    expect(shownLanes()).toEqual([index === 2 ? "Decided" : "Ideas"]);
    expect(document.activeElement).toBe(tabs()[index]);
  });


  it("keeps the keyboard in the selected lane when widening removes its tab", async () => {
    fx.narrow = true;
    await open();
    const first = tabs()[0];
    expect(first).toBeDefined();
    await act(() => {
      first?.focus();
      first?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(tabs()[2]);
    await resize(false);
    expect(tabs()).toHaveLength(0);
    expect(shownLanes()).toEqual(["Ideas", "Shortlist", "Decided"]);
    expect(document.activeElement).toBe(root.querySelector('section.lane[aria-label="Decided"] textarea'));
  });

  it("keeps a focused lane and its draft visible when narrowing", async () => {
    await open();
    const field = root.querySelector<HTMLTextAreaElement>('section.lane[aria-label="Shortlist"] textarea');
    expect(field).toBeTruthy();
    await act(() => {
      if (!field) throw new Error("Missing shortlist field");
      field.focus();
      field.value = "Draft";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await resize(true);
    expect(shownLanes()).toEqual(["Shortlist"]);
    expect(document.activeElement).toBe(field);
    expect(field?.value).toBe("Draft");
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
  });

  it.each([true, false])("does not take focus from the session header on resize (initial narrow %s)", async (narrow) => {
    fx.narrow = narrow;
    await open();
    const header = root.querySelector<HTMLButtonElement>('button[aria-label="All sessions"]');
    expect(header).toBeTruthy();
    header?.focus();
    await resize(!narrow);
    expect(document.activeElement).toBe(header);
    expect(shownLanes()).toEqual(narrow ? ["Ideas", "Shortlist", "Decided"] : ["Ideas"]);
  });

  it("lets the cards play their own arrivals again once the lane has slid in (batch 42)", async () => {
    fx.narrow = true;
    await open();
    await act(() => { tabs()[1]?.click(); });
    const lanes = root.querySelector(".lanes") as HTMLElement;
    const shown = lanes.querySelector<HTMLElement>(":scope > section.lane:not([hidden])")!;
    const ended = (el: Element, name: string) => {
      const e = new Event("animationend", { bubbles: true });
      Object.defineProperty(e, "animationName", { value: name });
      el.dispatchEvent(e);
    };
    // A card's own animation ending inside the lane does not count; only the lane's slide does.
    const inner = shown.querySelector(".card") ?? shown.firstElementChild!;
    await act(() => { ended(inner, "creative-lane-in"); });
    expect(lanes.getAttribute("data-enter")).toBe("next");
    await act(() => { ended(shown, "creative-in"); });
    expect(lanes.getAttribute("data-enter")).toBe("next");
    await act(() => { ended(shown, "creative-lane-in"); });
    expect(lanes.hasAttribute("data-enter")).toBe(false);
    // The next switch slides again.
    await act(() => { tabs()[2]?.click(); });
    expect(lanes.getAttribute("data-enter")).toBe("next");
  });

  it("changes the lane with a sideways swipe, not with a scroll", async () => {
    fx.narrow = true;
    await open();
    const lanes = root.querySelector(".lanes") as HTMLElement;
    await act(() => { touch(lanes, "touchstart", 200, 100); touch(lanes, "touchend", 120, 110); });
    expect(shownLanes()).toEqual(["Shortlist"]);
    await act(() => { touch(lanes, "touchstart", 200, 100); touch(lanes, "touchend", 180, 300); });
    expect(shownLanes()).toEqual(["Shortlist"]);
    await act(() => { touch(lanes, "touchstart", 100, 100); touch(lanes, "touchend", 200, 100); });
    expect(shownLanes()).toEqual(["Ideas"]);
    // A swipe that starts in the add field leaves the field's own gestures alone.
    const field = lanes.querySelector("section.lane:not([hidden]) textarea") as HTMLElement;
    await act(() => { touch(field, "touchstart", 200, 100); touch(field, "touchend", 100, 100); });
    expect(shownLanes()).toEqual(["Ideas"]);
  });

  it("puts / in the add field of the lane that is shown", async () => {
    fx.narrow = true;
    await open();
    await act(() => { tabs()[2]?.click(); });
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect((document.activeElement as HTMLElement | null)?.getAttribute("aria-label")).toBe("Add a decision");
  });
});

describe("the add field and the on-screen keyboard", () => {
  async function field() {
    await act(() => { render(<CardField ariaLabel="Add an idea" value="" onInput={() => {}} onEnter={() => {}} />, root); });
    const el = root.querySelector("textarea") as HTMLTextAreaElement;
    const scroll = vi.fn();
    el.scrollIntoView = scroll;
    return { el, scroll };
  }

  it("comes back into sight once the keyboard has opened on touch", async () => {
    fx.coarse = true;
    vi.useFakeTimers();
    const { el, scroll } = await field();
    await act(() => { el.focus(); });
    expect(scroll).not.toHaveBeenCalled();
    await act(() => { vi.advanceTimersByTime(KEYBOARD_SETTLE); });
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "nearest" }));
  });

  it("stays put with a mouse", async () => {
    vi.useFakeTimers();
    const { el, scroll } = await field();
    await act(() => { el.focus(); });
    await act(() => { vi.advanceTimersByTime(KEYBOARD_SETTLE); });
    expect(scroll).not.toHaveBeenCalled();
  });
});
