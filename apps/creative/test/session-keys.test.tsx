// @vitest-environment happy-dom
// Keyboard-first cards: one Tab stop per lane, arrow keys between cards and lanes, V to vote, E to edit, and a quiet line.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId } from "../src/model";
import { CARD_KEYS, Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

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
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});

type Row = { id: string; value: unknown; pending?: boolean };
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async (_id: string, _change: object, _base?: unknown) => {}), batch: vi.fn(async (_ops: { op: string; id: string }[]) => {}), update: vi.fn(async (_id: string, _value: unknown) => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
});
afterEach(async () => {
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-motion");
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

async function open(entries: Row[]) {
  const room = fakeRoom(entries);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

function must<T>(value: T | null | undefined, description: string): T {
  if (value == null) throw new Error(`Missing ${description}`);
  return value;
}
const card = (text: string) => must([...root.querySelectorAll<HTMLElement>(".card")]
  .find(c => c.querySelector(".card-text")?.textContent === text), `card named "${text}"`);
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const named = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });


const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
});
const focus = (el: HTMLElement) => act(() => {
  // A real Tab press reaches the document's keydown first.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  el.focus();
});
const board = (): Row[] => [
  cardRow("a1", "First idea", "ideas", 1), cardRow("a2", "Second idea", "ideas", 2), cardRow("a3", "Third idea", "ideas", 3),
  cardRow("b1", "Short one", "shortlist", 4), cardRow("b2", "Short two", "shortlist", 5),
];

/** A room whose writes land, as the real one does, so a vote shows on the board. */
async function openLive(entries: Row[]) {
  const room = await open(entries);
  room.update.mockImplementation(async (id: string, value: unknown) => { entries.push({ id, value }); room.change(); });
  room.batch.mockImplementation(async (ops: { op: string; id: string }[]) => {
    for (const o of ops) { const i = entries.findIndex(e => e.id === o.id); if (i >= 0) entries.splice(i, 1); }
    room.change();
  });
  return room;
}

describe("keyboard on cards", () => {
  it("gives each lane one Tab stop, the first card, and names the keys on the card", async () => {
    await open(board());
    const stops = [...root.querySelectorAll<HTMLElement>(".card")].filter(c => c.tabIndex === 0).map(c => must(c.querySelector(".card-text"), "card text").textContent);
    expect(stops).toEqual(["First idea", "Short one"]);
    expect(card("Second idea").tabIndex).toBe(-1);
    expect(card("First idea").title).toBe("Arrow keys move between cards. V votes, E edits, L labels, X selects, number keys pick the lane");
  });

  it("moves down and up within a lane, and the Tab stop follows", async () => {
    await open(board());
    await focus(card("First idea"));
    await key(card("First idea"), "ArrowDown");
    expect(document.activeElement).toBe(card("Second idea"));
    expect(card("Second idea").tabIndex).toBe(0);
    expect(card("First idea").tabIndex).toBe(-1);
    await key(card("Second idea"), "ArrowDown");
    await key(card("Third idea"), "ArrowDown");
    expect(document.activeElement).toBe(card("Third idea"));
    await key(card("Third idea"), "ArrowUp");
    expect(document.activeElement).toBe(card("Second idea"));
  });

  it("moves left and right to the nearest card of the next lane with cards", async () => {
    await open(board());
    await focus(card("Second idea"));
    await key(card("Second idea"), "ArrowRight");
    expect(document.activeElement).toBe(card("Short two"));
    // Decided is empty: nothing further right.
    await key(card("Short two"), "ArrowRight");
    expect(document.activeElement).toBe(card("Short two"));
    await key(card("Short two"), "ArrowLeft");
    expect(document.activeElement).toBe(card("Second idea"));
  });

  it("leaves keys alone with a modifier, in a field, or with a menu open", async () => {
    const room = await open(board());
    await focus(card("First idea"));
    await key(card("First idea"), "ArrowDown", { ctrlKey: true });
    await key(card("First idea"), "v", { metaKey: true });
    await key(card("First idea"), "v", { altKey: true });
    expect(document.activeElement).toBe(card("First idea"));
    expect(room.update).not.toHaveBeenCalled();
    // The vote button inside the card keeps its own keys.
    await key(must(card("First idea").querySelector(".vote"), "vote button"), "v");
    expect(room.update).not.toHaveBeenCalled();
    // The add field is for typing.
    const input = must(lane("Ideas").querySelector<HTMLInputElement>(".lane-add textarea"), "add field");
    await key(input, "v");
    expect(room.update).not.toHaveBeenCalled();
    // An open menu keeps the keyboard.
    await click(named(card("First idea"), "More for First idea"));
    expect(document.body.querySelector("[role=menu]")).not.toBeNull();
    await key(card("First idea"), "v");
    await key(card("First idea"), "ArrowDown");
    expect(room.update).not.toHaveBeenCalled();
  });

  it("says no count while the votes are hidden", async () => {
    const amy = { id: "amy", name: "Amy" };
    await openLive([...board(), { id: voteId("a1", "amy"), value: { t: "vote", card: "a1", by: amy, at: 1 } }, { id: "rules", value: { t: "rules", votes: 0, hidden: true, by: amy, at: 1 } }]);
    await focus(card("First idea"));
    await key(card("First idea"), "v");
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelector('main > [role="status"].sr-only')?.textContent).toBe("Voted for First idea, votes hidden");
    await key(card("First idea"), "v");
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelector('main > [role="status"].sr-only')?.textContent).toBe("Took back your vote for First idea, votes hidden");
  });

  it("votes with V and says the result to screen readers", async () => {
    const entries = board();
    const room = await openLive(entries);
    await focus(card("First idea"));
    await key(card("First idea"), "v");
    expect(room.update).toHaveBeenCalledWith(voteId("a1", "me"), expect.objectContaining({ t: "vote", card: "a1" }));
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelector('main > [role="status"].sr-only')?.textContent).toBe("Voted for First idea, 1 vote");
    expect(must(card("First idea").querySelector(".vote"), "vote button").getAttribute("aria-pressed")).toBe("true");
    await key(card("First idea"), "V");
    await act(async () => { await Promise.resolve(); });
    expect(root.querySelector('main > [role="status"].sr-only')?.textContent).toBe("Took back your vote for First idea, 0 votes");
    // Held down, the key does not vote again and again.
    await key(card("First idea"), "v", { repeat: true });
    expect(room.update).toHaveBeenCalledTimes(1);
  });

  it("edits with E, and Escape hands the keyboard back to the card", async () => {
    const room = await open(board());
    await focus(card("Second idea"));
    await key(card("Second idea"), "e");
    const input = must(root.querySelector<HTMLInputElement>(".card-edit textarea"), "card edit field");
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    // Typing V in the field is text, not a vote.
    await key(input, "v");
    expect(room.update).not.toHaveBeenCalled();
    await key(input, "Escape");
    expect(root.querySelector(".card-edit")).toBeNull();
    expect(document.activeElement).toBe(card("Second idea"));
  });

  it("moves the card to a lane with 1, 2 or 3, and the keyboard goes with it", async () => {
    const entries = board();
    const room = await open(entries);
    room.patch.mockImplementation(async (id: string, change: object) => {
      const i = entries.findIndex(e => e.id === id);
      const was = must(entries[i], "patched card");
      entries[i] = { ...was, value: { ...(was.value as object), ...change } };
      room.change();
    });
    await focus(card("Second idea"));
    // The lane it is in already: nothing to do. No fourth lane either.
    await key(card("Second idea"), "1");
    await key(card("Second idea"), "4");
    await key(card("Second idea"), "2", { ctrlKey: true });
    expect(room.patch).not.toHaveBeenCalled();
    await key(card("Second idea"), "3");
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(room.patch).toHaveBeenCalledExactlyOnceWith("a2", { lane: "decided" }, expect.objectContaining({ lane: "ideas" }));
    expect(lane("Decided").contains(card("Second idea"))).toBe(true);
    expect(document.activeElement).toBe(card("Second idea"));
    expect(root.querySelector('main > [role="status"].sr-only')?.textContent).toBe("Moved to Decided.");
  });

  it.each(["Delete", "Backspace"])("deletes the card with %s and offers Undo", async (k: string) => {
    const room = await openLive(board());
    await focus(card("First idea"));
    await key(card("First idea"), k, { repeat: true });
    // In the add field the key is for typing.
    await key(must(lane("Ideas").querySelector(".lane-add textarea"), "add field"), k);
    expect(room.batch).not.toHaveBeenCalled();
    await key(card("First idea"), k);
    await act(async () => { await Promise.resolve(); });
    expect(room.batch).toHaveBeenCalledExactlyOnceWith([{ op: "del", id: "a1", seen: true }]);
    expect(root.querySelector(".creative-undo")?.textContent).toContain("Card deleted");
    expect(document.activeElement).toBe(card("Second idea"));
  });

  describe("Ctrl+C on a card", () => {
    const writeText = vi.fn(async (_text: string) => {});
    const nav = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    beforeEach(() => { writeText.mockReset(); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } }); });
    afterEach(() => { if (nav) Object.defineProperty(navigator, "clipboard", nav); else Reflect.deleteProperty(navigator, "clipboard"); });
    const said = () => root.querySelector('main > [role="status"].sr-only')?.textContent;

    it.each([false, true])("copies its words and says so (view only: %s)", async (readOnly: boolean) => {
      fx.room = Object.assign(fakeRoom(board()), { readOnly });
      await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      const c = card("Second idea");
      await focus(c);
      expect(c.getAttribute("aria-keyshortcuts")).toContain("Control+C");
      // A plain C is not a card key: Comment pins has it.
      await key(c, "c");
      expect(writeText).not.toHaveBeenCalled();
      await key(c, "c", { ctrlKey: true });
      await act(async () => { await new Promise(r => setTimeout(r, 0)); });
      expect(writeText).toHaveBeenCalledExactlyOnceWith("Second idea");
      expect(c.querySelector(".saved-mark")?.textContent).toBe("Copied");
      expect(said()).toBe("Copied Second idea");
      expect(document.activeElement).toBe(c);
    });

    it("leaves selected words to the browser, and says when the clipboard refuses", async () => {
      await open(board());
      const c = card("First idea");
      await focus(c);
      const picked = vi.spyOn(globalThis, "getSelection").mockReturnValue({ toString: () => "idea" } as Selection);
      await key(c, "c", { ctrlKey: true });
      expect(writeText).not.toHaveBeenCalled();
      picked.mockRestore();
      writeText.mockRejectedValueOnce(new Error("Not allowed"));
      await key(c, "c", { ctrlKey: true });
      await act(async () => { await new Promise(r => setTimeout(r, 0)); });
      expect(root.querySelector('.creative-error-slot')?.textContent).toContain("The card could not be copied");
      expect(c.querySelector(".saved-mark")).toBeNull();
    });
  });

  it("shows the keys line after a card is reached from the keyboard, and hides it on pointer use", async () => {
    await open(board());
    const line = () => root.querySelector(".keys-line");
    expect(line()).toBeNull();
    // Pressed with the pointer: no line.
    await act(() => { document.dispatchEvent(new Event("pointerdown", { bubbles: true })); card("First idea").focus(); });
    expect(line()).toBeNull();
    await act(() => { card("First idea").blur(); });
    await focus(card("First idea"));
    expect(line()?.textContent).toBe(CARD_KEYS);
    expect(CARD_KEYS).toBe("Arrow keys move between cards. V votes, E edits, L labels, X selects, number keys pick the lane");
    // Not until the press is over: its place closes, and what is being pressed must stay under the pointer.
    await act(() => { document.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(line()).not.toBeNull();
    await act(async () => { document.dispatchEvent(new Event("pointerup", { bubbles: true })); await new Promise((r) => setTimeout(r, 5)); });
    expect(line()).toBeNull();
  });
});

describe("cards for a screen reader", () => {
  it("are a named list in each lane, and a card just added is said", async () => {
    const room = await open(board());
    const cards = must(lane("Ideas").querySelector('ul[role="list"][aria-label="Cards in Ideas"]'), "card list");
    expect(cards.querySelectorAll(".card")).toHaveLength(3);
    const field = must(lane("Ideas").querySelector<HTMLTextAreaElement | HTMLInputElement>("form textarea, form input"), "add field");
    await act(() => { field.value = "Fourth idea"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must(field.closest("form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(room.update).toHaveBeenCalled();
    expect([...root.querySelectorAll('.sr-only[role="status"]')].map(e => e.textContent)).toContain("Added Fourth idea");
  });
});
