// @vitest-environment happy-dom
// Dragging a card onto another lane: a second way to move it beside the card's menu, through the same move.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dropsOn, grabbable, Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));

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

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, lane: string, at: number): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(entries: Row[], readOnly = false) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly,
    capabilities: { canArrange: !readOnly, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async (_id: string, _change: unknown, _base: unknown) => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

// happy-dom has no `ondragstart` (and kin) on elements, so Preact would listen for "DragStart" instead of "dragstart".
// Browsers have them; the test gives happy-dom the same, so the app's handlers are bound as they are in a browser.
const DRAG_PROPS = ["ondragstart", "ondragend", "ondragenter", "ondragover", "ondragleave", "ondrop"];
const shimmed: string[] = [];
beforeAll(() => {
  for (const p of DRAG_PROPS) {
    if (p in HTMLElement.prototype) continue;
    Object.defineProperty(HTMLElement.prototype, p, { value: null, writable: true, configurable: true });
    shimmed.push(p);
  }
});
afterAll(() => { for (const p of shimmed) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p]; });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

const board = (): Row[] => [
  cardRow("a1", "First idea", "ideas", 1), cardRow("a2", "Second idea", "ideas", 2), cardRow("b1", "Short one", "shortlist", 3),
];

async function open(entries: Row[], readOnly = false) {
  const room = fakeRoom(entries, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const card = (text: string) => {
  const c = [...root.querySelectorAll<HTMLElement>(".card")].find(el => el.querySelector(".card-text")?.textContent === text);
  if (!c) throw new Error(`Missing card "${text}"`);
  return c;
};
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
async function fire(el: Element, type: string, init: Record<string, unknown> = {}): Promise<Event> {
  const e = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(init)) Object.defineProperty(e, k, { value: v });
  await act(() => { el.dispatchEvent(e); });
  return e;
}
const press = (el: Element, pointerType = "mouse") => fire(el, "pointerdown", { pointerType });

describe("drop helpers", () => {
  it("takes a drop only on another lane of a writable board", () => {
    const d = { id: "a1", from: "ideas" };
    expect(dropsOn(d, "shortlist", false)).toBe(true);
    expect(dropsOn(d, "ideas", false)).toBe(false);
    expect(dropsOn(d, "shortlist", true)).toBe(false);
    expect(dropsOn(null, "shortlist", false)).toBe(false);
  });

  it("picks a card up by its body with a mouse or pen, never by its buttons or with touch", () => {
    const li = document.createElement("li");
    li.innerHTML = `<p>Text</p><button>Vote</button><form><input></form>`;
    const [p, button, form] = [...li.children];
    const input = li.querySelector("input");
    expect(grabbable(p ?? null, li, "mouse")).toBe(true);
    expect(grabbable(li, li, "pen")).toBe(true);
    expect(grabbable(p ?? null, li, "touch")).toBe(false);
    expect(grabbable(button ?? null, li, "mouse")).toBe(false);
    expect(grabbable(form ?? null, li, "mouse")).toBe(false);
    expect(grabbable(input, li, "mouse")).toBe(false);
    expect(grabbable(document.body, li, "mouse")).toBe(false);
  });
});

describe("dragging a card to another lane", () => {
  it("highlights the lane under the pointer with the words Drop here, and moves the card the way the menu does", async () => {
    const room = await open(board());
    const c = card("First idea");
    expect(c.getAttribute("draggable")).toBe("true");
    await press(c.querySelector(".card-text") as Element);
    await fire(c, "dragstart");
    expect(c.classList.contains("dragging")).toBe(true);
    // The lane it is in takes nothing; the others can.
    expect(lane("Ideas").classList.contains("can-drop")).toBe(false);
    expect(lane("Decided").classList.contains("can-drop")).toBe(true);

    const over = await fire(lane("Shortlist"), "dragover");
    expect(over.defaultPrevented).toBe(true);
    expect(lane("Shortlist").classList.contains("drop-over")).toBe(true);
    expect(lane("Shortlist").textContent).toContain("Drop here");
    expect(lane("Decided").textContent).not.toContain("Drop here");

    await fire(lane("Shortlist"), "dragleave", { relatedTarget: document.body });
    expect(lane("Shortlist").classList.contains("drop-over")).toBe(false);

    await fire(lane("Shortlist"), "dragover");
    await fire(lane("Shortlist"), "drop");
    await fire(c, "dragend");
    expect(room.patch).toHaveBeenCalledTimes(1);
    expect(room.patch).toHaveBeenCalledWith("a1", { lane: "shortlist" }, expect.objectContaining({ text: "First idea" }));
    expect(root.querySelector(".drop-over, .can-drop, .dragging")).toBeNull();
  });

  it("does nothing when dropped back on its own lane", async () => {
    const room = await open(board());
    const c = card("First idea");
    await fire(c, "dragstart");
    const over = await fire(lane("Ideas"), "dragover");
    expect(over.defaultPrevented).toBe(false);
    await fire(lane("Ideas"), "drop");
    expect(room.patch).not.toHaveBeenCalled();
  });

  it("puts the card back when Escape is pressed mid-drag", async () => {
    const room = await open(board());
    const c = card("First idea");
    await fire(c, "dragstart");
    await fire(lane("Shortlist"), "dragover");
    expect(lane("Shortlist").classList.contains("drop-over")).toBe(true);
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".drop-over, .dragging")).toBeNull();
    await fire(lane("Shortlist"), "drop");
    expect(room.patch).not.toHaveBeenCalled();
  });

  it("does not start from the vote or More buttons, or from a touch", async () => {
    const room = await open(board());
    const c = card("First idea");
    await press(c.querySelector(".vote") as Element);
    expect((await fire(c, "dragstart")).defaultPrevented).toBe(true);
    await press(c.querySelector(".card-more button") as Element);
    expect((await fire(c, "dragstart")).defaultPrevented).toBe(true);
    await press(c.querySelector(".card-text") as Element, "touch");
    expect((await fire(c, "dragstart")).defaultPrevented).toBe(true);
    expect(c.classList.contains("dragging")).toBe(false);
    await fire(lane("Shortlist"), "drop");
    expect(room.patch).not.toHaveBeenCalled();
  });

  it("cannot be dragged while being edited, so its text can be selected", async () => {
    await open(board());
    const c = card("First idea");
    await act(() => { c.focus(); c.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
    expect(c.querySelector(".card-edit")).not.toBeNull();
    expect(c.getAttribute("draggable")).not.toBe("true");
    expect((await fire(c, "dragstart")).defaultPrevented).toBe(true);
  });

  it("is off on a phone or tablet with no mouse or pen, where the card's menu moves it and nothing says Drop here", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === "(pointer: coarse)", media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      const room = await open(board());
      const c = card("First idea");
      expect(c.getAttribute("draggable")).not.toBe("true");
      expect((await fire(c, "dragstart")).defaultPrevented).toBe(true);
      await fire(lane("Shortlist"), "dragover");
      expect(root.querySelector(".drop-here, .drop-over, .can-drop")).toBeNull();
      expect(room.patch).not.toHaveBeenCalled();
      // The menu still moves it.
      expect(c.querySelector('button[aria-haspopup="menu"]')).not.toBeNull();
    } finally { window.matchMedia = real; }
  });

  it("stays on for a touch laptop or a tablet with a trackpad (a fine pointer is there too)", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === "(pointer: coarse)" || q === "(any-pointer: fine)", media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      await open(board());
      expect(card("First idea").getAttribute("draggable")).toBe("true");
    } finally { window.matchMedia = real; }
  });

  it("is off for someone who can only look", async () => {
    const room = await open(board(), true);
    const c = card("First idea");
    expect(c.getAttribute("draggable")).not.toBe("true");
    expect((await fire(c, "dragstart")).defaultPrevented).toBe(true);
    await fire(lane("Shortlist"), "dragover");
    await fire(lane("Shortlist"), "drop");
    expect(root.querySelector(".drop-over, .can-drop")).toBeNull();
    expect(room.patch).not.toHaveBeenCalled();
  });
});

it("picks out no words with a press that may become a drag, and leaves a double-click to pick one", async () => {
  await open(board());
  const c = card("First idea"), words = document.getSelection(), text = c.querySelector(".card-text") as Element;
  const down = async (detail: number) => { await press(text); await fire(text, "mousedown", { button: 0, detail }); };
  words?.selectAllChildren(text);
  await down(1);
  expect(words?.rangeCount).toBe(0);
  expect(c.hasAttribute("data-pressed")).toBe(true);
  await fire(c, "dragstart", { dataTransfer: { setData: vi.fn(), setDragImage: vi.fn() } });
  await fire(c, "dragend");
  expect(c.hasAttribute("data-pressed")).toBe(false);
  await down(1);
  await fire(text, "mouseup");
  words?.selectAllChildren(text);
  await down(2);
  expect(c.hasAttribute("data-pressed")).toBe(false);
  expect(String(words)).toBe("First idea");
  // Its buttons are pressed, not dragged by.
  await press(c.querySelector("button") as Element);
  await fire(c.querySelector("button") as Element, "mousedown", { button: 0, detail: 1 });
  expect(c.hasAttribute("data-pressed")).toBe(false);
});
