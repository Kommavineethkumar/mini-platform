// @vitest-environment happy-dom
// A lane's cards put in order by hand: dragged within the lane, or with Alt and an arrow key, and taken back with Undo.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { orderKey, BY_VOTES_SAID, PLACE_PASSED, Session } from "../src/Session";
import { voteId, type Item } from "../src/model";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, spotlight: vi.fn(async () => ({ ok: true })), lookAt: vi.fn(),
  }),
}));

type Row = { id: string; value: Item };
const by = { id: "me", name: "Rico" };
const card = (id: string, at: number, lane = "ideas", label?: "idea" | "risk"): Row => ({ id, value: { t: "card", text: `Card ${id}`, lane, by, at, ...(label ? { label } : {}) } });

/** A room whose writes land in `rows`, as the real one does. */
function fakeRoom(rows: Row[], readOnly = false) {
  const changed = new Set<() => void>(), arrangedNow = new Set<() => void>();
  const places: Record<string, unknown> = {};
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...rows], arrangement: () => ({ ...places }), presence: () => [], setPresence: vi.fn(), places,
    arrange: vi.fn(async (patch: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(patch)) if (v === null) delete places[k]; else places[k] = v;
      for (const f of [...arrangedNow]) f();
    }),
    subscribe(event: string, cb: () => void) { const set = event === "change" ? changed : event === "arrange" ? arrangedNow : null; set?.add(cb); return () => { set?.delete(cb); }; },
    changed: () => { for (const f of [...changed]) f(); },
    get: (id: string) => rows.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async (id: string, change: object) => {
      const i = rows.findIndex((e) => e.id === id), was = rows[i];
      if (was) rows[i] = { id, value: { ...was.value, ...change } as Item };
      room.changed();
    }),
    update: vi.fn(async (id: string, value: Item) => { rows.push({ id, value }); room.changed(); }),
    batch: vi.fn(async (ops: { op: string; id: string; value?: Item }[]) => {
      for (const o of ops) { const i = rows.findIndex((e) => e.id === o.id); if (o.op === "del" && i >= 0) rows.splice(i, 1); if (o.op === "set" && o.value) rows.push({ id: o.id, value: o.value }); }
      room.changed();
    }),
  };
  return room;
}

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
async function open(rows: Row[], readOnly = false) {
  const room = fakeRoom(rows, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  return room;
}
const el = (id: string) => { const e = root.querySelector<HTMLElement>(`[data-card="${id}"]`); if (!e) throw new Error(`Missing ${id}`); return e; };
const key = (id: string, k: string, o: KeyboardEventInit = {}) => act(async () => { el(id).focus(); el(id).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const named = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const click = async (e: HTMLElement | undefined) => { await act(async () => { expect(e, "element to click").toBeTruthy(); e?.click(); }); await flush(); };
const undoText = () => root.querySelector(".creative-undo")?.textContent ?? "";
const undo = () => click(named("Undo"));

const ideas = () => [...root.querySelectorAll<HTMLElement>('section.lane[aria-label="Ideas"] .card')].map((c) => c.dataset.card);
const said = () => root.querySelector('main > [role="status"].sr-only')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const rows = () => [card("a", 1), card("b", 2), card("c", 3), card("d", 4, "decided")];

// happy-dom has no `ondragstart` (and kin) on elements, so Preact would listen for "DragStart" instead of "dragstart".
const DRAG_PROPS = ["ondragstart", "ondragend", "ondragenter", "ondragover", "ondragleave", "ondrop"].filter((p) => !(p in HTMLElement.prototype));
beforeAll(() => { for (const p of DRAG_PROPS) Object.defineProperty(HTMLElement.prototype, p, { value: null, writable: true, configurable: true }); });
afterAll(() => { for (const p of DRAG_PROPS) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p]; });
const fire = async (on: Element, type: string, y = 0) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clientY", { value: y });
  Object.defineProperty(e, "pointerType", { value: "mouse" });
  await act(() => { on.dispatchEvent(e); });
  return e;
};
/** Cards 40 high, one under the other from the top. */
const layOut = () => { for (const [i, id] of ideas().entries()) if (id) el(id).getBoundingClientRect = () => ({ top: i * 40, bottom: i * 40 + 40, height: 40, left: 0, right: 200, width: 200, x: 0, y: i * 40, toJSON: () => ({}) }); };
const lift = async (id: string) => { layOut(); await fire(el(id), "pointerdown"); await fire(el(id), "dragstart"); };
const line = () => root.querySelector(".drop-line");

describe("a lane in the order people give it", () => {
  it("shows a line where the card will land, and none where it already is", async () => {
    const room = await open(rows());
    await lift("c");
    const lane = root.querySelector('section.lane[aria-label="Ideas"]') as HTMLElement;
    expect((await fire(lane, "dragover", 90)).defaultPrevented).toBe(false);
    expect(line()).toBeNull();
    expect((await fire(lane, "dragover", 30)).defaultPrevented).toBe(true);
    expect(line()).not.toBeNull();
    // Its own lane is not a lane to move to.
    expect(lane.textContent).not.toContain("Drop here");
    await fire(lane, "drop", 30);
    await flush();
    expect(ideas()).toEqual(["a", "c", "b"]);
    expect(line()).toBeNull();
    expect(room.patch).not.toHaveBeenCalled();
    expect(undoText()).toContain("Card moved in Ideas");
    expect(said()).toBe("Moved to 2 of 3 in Ideas");
    await undo();
    expect(ideas()).toEqual(["a", "b", "c"]);
    expect(room.places).toEqual({});
  });

  it("goes in at the gap under the pointer in another lane, and Undo puts it back where it was", async () => {
    const room = await open([...rows(), card("e", 5, "decided")]);
    await lift("b");
    const to = root.querySelector('section.lane[aria-label="Decided"]') as HTMLElement;
    const decided = () => [...to.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.card);
    for (const [i, id] of ["d", "e"].entries()) el(id).getBoundingClientRect = () => ({ top: i * 40, bottom: i * 40 + 40, height: 40, left: 0, right: 200, width: 200, x: 0, y: i * 40, toJSON: () => ({}) });
    await fire(to, "dragover", 30);
    expect(to.textContent).toContain("Drop here");
    expect(line()).not.toBeNull();
    await fire(to, "drop", 30);
    await flush();
    expect(decided()).toEqual(["d", "b", "e"]);
    expect(undoText()).toContain("Card moved to Decided");
    await undo();
    expect(decided()).toEqual(["d", "e"]);
    expect(ideas()).toEqual(["a", "b", "c"]);
    expect(room.places).toEqual({});
  });

  it("needs no place of its own where the lane's order puts it anyway", async () => {
    const room = await open(rows());
    await lift("b");
    const to = root.querySelector('section.lane[aria-label="Decided"]') as HTMLElement;
    await fire(to, "dragover", -10);
    await fire(to, "drop", -10);
    await flush();
    expect(room.patch).toHaveBeenCalledTimes(1);
    expect(room.arrange).not.toHaveBeenCalled();
  });

  it("takes every selected card along, says how many under the pointer, and puts them together", async () => {
    const room = await open([...rows(), card("e", 5, "decided")]);
    for (const id of ["a", "c", "e"]) await key(id, "x");
    const frame = vi.spyOn(globalThis, "requestAnimationFrame").mockReturnValue(0);
    await lift("a");
    expect(el("a").querySelector(".drag-count")?.textContent).toBe("3 cards");
    expect(["a", "b", "c", "e"].map((id) => el(id).classList.contains("dragging"))).toEqual([true, false, true, true]);
    frame.mockRestore();
    const to = root.querySelector('section.lane[aria-label="Decided"]') as HTMLElement;
    const decided = () => [...to.querySelectorAll<HTMLElement>(".card")].map((c) => c.dataset.card);
    for (const [i, id] of ["d", "e"].entries()) el(id).getBoundingClientRect = () => ({ top: i * 40, bottom: i * 40 + 40, height: 40, left: 0, right: 200, width: 200, x: 0, y: i * 40, toJSON: () => ({}) });
    await fire(to, "dragover", 5);
    await fire(to, "drop", 5);
    await flush();
    expect(decided()).toEqual(["a", "c", "e", "d"]);
    expect(undoText()).toContain("3 cards moved to Decided");
    await undo();
    expect(decided()).toEqual(["d", "e"]);
    expect(ideas()).toEqual(["a", "b", "c"]);
    expect(room.places).toEqual({});
  });

  it("goes one place at a time with Alt and an arrow, the keyboard with it, and back in one step", async () => {
    const room = await open(rows());
    await key("c", "ArrowUp", { altKey: true });
    await flush();
    expect(ideas()).toEqual(["a", "c", "b"]);
    await key("c", "ArrowUp", { altKey: true });
    await flush();
    expect(ideas()).toEqual(["c", "a", "b"]);
    expect(document.activeElement).toBe(el("c"));
    await key("c", "ArrowUp", { altKey: true });
    await settle();
    expect(said()).toBe("Already first in Ideas");
    expect(room.arrange).toHaveBeenCalledTimes(2);
    await undo();
    expect(ideas()).toEqual(["a", "b", "c"]);
    await key("a", "ArrowDown", { altKey: true });
    await flush();
    expect(ideas()).toEqual(["b", "a", "c"]);
  });

  it("leaves the card where someone else has put it since, and says so", async () => {
    const room = await open(rows());
    await key("c", "ArrowUp", { altKey: true });
    await flush();
    await act(async () => { await room.arrange({ "place:c": 0 }); });
    await undo();
    expect(ideas()).toEqual(["c", "a", "b"]);
    expect(root.querySelector(".creative-notice")?.textContent).toContain(PLACE_PASSED);
  });

  it("says why it was not moved, with nothing left to take back", async () => {
    const room = await open(rows());
    room.arrange.mockImplementationOnce(async () => { throw new Error("No network"); });
    await key("c", "ArrowUp", { altKey: true });
    await flush();
    expect(root.querySelector(".creative-undo")).toBeNull();
    expect(root.textContent).toContain("The card was not moved: No network");
  });

  it("is not offered while the cards go by votes, which says how to change that, nor to someone who can only look", async () => {
    localStorage.setItem(orderKey("x1"), "votes");
    let room = await open([...rows(), { id: voteId("b", "amy"), value: { t: "vote", card: "b", by: { id: "amy", name: "Amy" }, at: 9 } }]);
    expect(ideas()).toEqual(["b", "a", "c"]);
    await key("c", "ArrowUp", { altKey: true });
    expect(room.arrange).not.toHaveBeenCalled();
    expect(root.querySelector(".creative-notice")?.textContent).toContain(BY_VOTES_SAID);
    await act(() => render(null, root));
    localStorage.clear();
    room = await open(rows(), true);
    await key("c", "ArrowUp", { altKey: true });
    expect(room.arrange).not.toHaveBeenCalled();
  });
});
