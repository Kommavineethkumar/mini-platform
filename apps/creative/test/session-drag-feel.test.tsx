// @vitest-environment happy-dom
// Dragging feels physical: the card lifts, its place stays as an outline, the lane under it draws a line where the
// card will go and scrolls near its edges, a called-off drag settles back, and a move is said once in the status line.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { dropIndex, edgeStep, Session } from "../src/Session";
import type { CardView } from "../src/model";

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

const said = () => root.querySelector('main > [role="status"].sr-only')?.textContent ?? "";
const frame = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const view = (id: string, at: number, votes = 0): CardView =>
  ({ id, card: { t: "card", text: id, lane: "x", by, at }, votes, mine: false, voters: [] }) as unknown as CardView;

describe("drop place and edge scrolling", () => {
  it("puts the drop line where the card will really stand, by when it was written or by votes", () => {
    const lane = [view("b", 2, 0), view("d", 4, 3)];
    expect(dropIndex(lane, view("a", 1), false)).toBe(0);
    expect(dropIndex(lane, view("c", 3), false)).toBe(1);
    expect(dropIndex(lane, view("e", 5), false)).toBe(2);
    expect(dropIndex(lane, view("a", 1, 1), true)).toBe(1);
    expect(dropIndex(lane, view("e", 5, 9), true)).toBe(0);
  });

  it("scrolls towards the edge the pointer is near, faster nearer it, never past the cap", () => {
    expect(edgeStep(300, 0, 600)).toBe(0);
    expect(edgeStep(10, 0, 600)).toBeLessThan(0);
    expect(edgeStep(590, 0, 600)).toBeGreaterThan(0);
    expect(Math.abs(edgeStep(2, 0, 600))).toBeGreaterThan(Math.abs(edgeStep(40, 0, 600)));
    expect(edgeStep(-30, 0, 600)).toBe(-14);
    expect(edgeStep(5000, 0, 600)).toBe(0);
    expect(edgeStep(5, 0, 600, 48, 6)).toBeGreaterThanOrEqual(-6);
  });
});

describe("dragging a card feels physical", () => {
  it("lifts the card, then keeps its place as an outline while the lane under it draws a drop line", async () => {
    await open(board());
    const c = card("First idea");
    await press(c.querySelector(".card-text") as Element);
    await fire(c, "dragstart");
    expect(c.classList.contains("dragging")).toBe(true);
    expect(c.classList.contains("lifting")).toBe(true);
    await frame();
    expect(c.classList.contains("lifting")).toBe(false);
    expect(c.classList.contains("dragging")).toBe(true);

    expect(lane("Shortlist").querySelector(".drop-line")).toBeNull();
    await fire(lane("Shortlist"), "dragover");
    const line = lane("Shortlist").querySelector<HTMLElement>(".drop-line");
    expect(line?.getAttribute("aria-hidden")).toBe("true");
    expect(line?.style.transform).toMatch(/^translateY\(/);
    // The outline and the words "Drop here" say it too, not only a colour.
    expect(lane("Shortlist").classList.contains("drop-over")).toBe(true);
    expect(lane("Shortlist").textContent).toContain("Drop here");
    expect(lane("Ideas").querySelector(".drop-line")).toBeNull();

    await fire(lane("Shortlist"), "drop");
    await fire(c, "dragend");
    expect(root.querySelector(".drop-line")).toBeNull();
  });

  it("says the move once in the status line, dropped or picked from the menu", async () => {
    await open(board());
    const c = card("First idea");
    await fire(c, "dragstart");
    await fire(lane("Shortlist"), "dragover");
    await fire(lane("Shortlist"), "drop");
    await frame();
    expect(said()).toBe("Moved to Shortlist.");

    const more = card("Second idea").querySelector(".card-more button") as HTMLElement;
    await act(() => { more.click(); });
    const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Move to Decided");
    await act(() => { item?.click(); });
    await frame();
    expect(said()).toBe("Moved to Decided.");
  });

  it("settles a called-off card back into its place", async () => {
    const room = await open(board());
    const c = card("First idea");
    await fire(c, "dragstart");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(c.classList.contains("dragging")).toBe(false);
    expect(c.classList.contains("back")).toBe(true);
    expect(room.patch).not.toHaveBeenCalled();
  });
});

describe("drag styles", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  it("moves the drop line by transform only and stills all of it under reduced motion", () => {
    expect(css).toMatch(/\.drop-line \{[^}]*transition: transform var\(--dur-fast\) var\(--ease\)/);
    const reduced = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
    const own = css.split("\n").filter((l) => l.startsWith(':root[data-motion="reduced"]')).join("\n");
    for (const sel of [".card.dragging > *", ".drop-line", ".card.back"]) {
      expect(reduced).toContain(`.creative-app ${sel}`);
      expect(own).toContain(`:root[data-motion="reduced"] .creative-app ${sel}`);
    }
  });
  it("keeps an edge on the lifted card and the drop line in forced colours", () => {
    const forced = css.split("\n").filter((l) => l.startsWith("@media (forced-colors: active)")).join("\n");
    expect(forced).toMatch(/\.card\.dragging\.lifting \{ outline: 2px solid Highlight/);
    expect(forced).toMatch(/\.drop-line \{[^}]*Highlight/);
  });
});
