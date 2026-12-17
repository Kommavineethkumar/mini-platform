// @vitest-environment happy-dom
// Card stacks (Labs) on the board: a stack shows its top card and "N more like this", opens in place, and is built and
// taken apart from the card's menu or by dropping one card on another. Off by default, and with the switch off the
// board is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { stackId, voteId } from "../src/model";
import { Session } from "../src/Session";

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
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, lane = "ideas"): Row => ({ id, value: { t: "card", text, lane, by, at } });
const link = (card: string, onto: string, at = 50): Row => ({ id: stackId(card), value: { t: "stack", card, onto, by, at } });
const entries = (): Row[] => [
  cardRow("c1", "Hack week", 10), cardRow("c2", "Hackathon in spring", 20), cardRow("c3", "Book club", 30),
  cardRow("c4", "Ship log", 40, "shortlist"),
  { id: voteId("c1", "ben"), value: { t: "vote", card: "c1", by: ben, at: 60 } },
  { id: voteId("c2", "ben"), value: { t: "vote", card: "c2", by: ben, at: 61 } },
];

function fakeRoom(list: Row[], readOnly = false) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

// happy-dom has no `ondragstart` (and kin) on elements, so Preact would bind "DragStart"; give it the browser's props.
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

type FakeRoom = ReturnType<typeof fakeRoom>;
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, extra: Row[] = [], list = [...entries(), ...extra]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as FakeRoom;
}
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card[data-card]")].find(c => c.querySelector(".card-text")?.textContent === text);
const texts = () => [...root.querySelectorAll(".card[data-card] .card-text")].map(c => c.textContent);
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name);
const row = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === text);
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map(i => i.textContent?.trim());
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
async function fire(el: Element, type: string): Promise<Event> {
  const e = new Event(type, { bubbles: true, cancelable: true });
  await act(() => { el.dispatchEvent(e); });
  return e;
}

describe("card stacks", () => {
  it("changes nothing while the switch is off, even with stacks saved", async () => {
    await open({}, [link("c2", "c1")]);
    expect(texts()).toContain("Hackathon in spring");
    expect(root.querySelector(".stack-more, .stack-edge")).toBeNull();
    await click(named("More for Hack week"));
    expect(rows()).not.toContain("Stack onto");
  });

  it("shows a closed stack as its top card with how many are under it, and opens it in place", async () => {
    await open({ labsStacks: true }, [link("c2", "c1")]);
    expect(texts()).toEqual(["Hack week", "Book club", "Ship log"]);
    const top = card("Hack week");
    const more = top?.querySelector<HTMLButtonElement>(".stack-more");
    expect(more?.textContent).toBe("1 more like this");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    expect(more?.getAttribute("aria-description")).toBe("2 votes in this stack");
    expect(top?.querySelectorAll(".stack-edge")).toHaveLength(1);

    await click(more);
    expect(texts()).toEqual(["Hack week", "Hackathon in spring", "Book club", "Ship log"]);
    expect(card("Hackathon in spring")?.classList.contains("tucked")).toBe(true);
    expect(card("Hack week")?.querySelector(".stack-more")?.getAttribute("aria-expanded")).toBe("true");
    expect(card("Hack week")?.querySelector(".stack-edge")).toBeNull();
  });

  it("stacks a card onto another from its menu, nearest cards first, and says so", async () => {
    const room = await open({ labsStacks: true });
    await click(named("More for Book club"));
    await click(row("Stack onto"));
    expect(rows()).toEqual(["Back", "Hackathon in spring", "Hack week"]);
    await click(row("Hack week"));
    await settle();
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: stackId("c3"), value: expect.objectContaining({ t: "stack", card: "c3", onto: "c1", by }) }]);
    expect(said()).toBe("Stacked Book club with Hack week");
  });

  it("takes a card out of its stack, and spreads a whole stack, from the menu", async () => {
    const room = await open({ labsStacks: true }, [link("c2", "c1"), link("c3", "c1", 51)]);
    await click(card("Hack week")?.querySelector(".stack-more"));
    await click(named("More for Book club"));
    expect(rows()).not.toContain("Stack onto");
    await click(row("Take out of the stack"));
    await settle();
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: stackId("c3") }]);
    expect(said()).toBe("Took Book club out of its stack");

    await click(named("More for Hack week"));
    await click(row("Spread out the stack"));
    await settle();
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: stackId("c2") }, { op: "del", id: stackId("c3") }]);
    expect(said()).toBe("Took 2 cards out of the stack");
  });

  it("stacks a card dropped on the middle of another, with the words Stack here while it is over it", async () => {
    const room = await open({ labsStacks: true });
    const book = card("Book club");
    const hack = card("Hack week");
    if (!book || !hack) throw new Error("missing card");
    await fire(book, "dragstart");
    const over = await fire(hack, "dragover");
    expect(over.defaultPrevented).toBe(true);
    expect(card("Hack week")?.classList.contains("stack-over")).toBe(true);
    expect(card("Hack week")?.textContent).toContain("Stack here");
    await fire(card("Hack week") as Element, "drop");
    await fire(book, "dragend");
    await settle();
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: stackId("c3"), value: expect.objectContaining({ card: "c3", onto: "c1" }) }]);
    // The lane does not also take it as a move.
    expect(room.patch).not.toHaveBeenCalled();
    expect(root.querySelector(".stack-over")).toBeNull();
  });

  it("takes no drop onto a card while the switch is off", async () => {
    const room = await open({});
    const book = card("Book club");
    const hack = card("Hack week");
    if (!book || !hack) throw new Error("missing card");
    await fire(book, "dragstart");
    await fire(hack, "dragover");
    expect(root.querySelector(".stack-over")).toBeNull();
    await fire(hack, "drop");
    await fire(book, "dragend");
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("slides a card that goes into a closed stack up under its top card, and leaves no picture of a delete", async () => {
    const list = entries();
    const room = await open({ labsStacks: true }, [], list);
    list.push(link("c3", "c1"));
    await act(() => room.change());
    expect(texts()).toEqual(["Hack week", "Hackathon in spring", "Ship log"]);
    const pics = [...root.querySelectorAll<HTMLElement>(".card-gone")];
    expect(pics).toHaveLength(1);
    expect(pics[0]?.classList.contains("tucking")).toBe(true);
    expect(pics[0]?.textContent).toContain("Book club");
    expect(card("Hack week")?.querySelector(".stack-more")?.textContent).toBe("1 more like this");
  });
});
