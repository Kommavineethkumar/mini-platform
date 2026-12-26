// @vitest-environment happy-dom
// Session commands (Labs): K opens a bar that finds any action, card or person, or writes a card; 1 to 5 react, H raises
// a hand and N adds a card to the lane of the card in hand. Off by default, so K does nothing until the switch is on.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
  settings: {} as Record<string, unknown>,
  live: undefined as unknown as { react: ReturnType<typeof vi.fn>; raiseHand: ReturnType<typeof vi.fn>; setTimer: ReturnType<typeof vi.fn> },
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
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => (fx.live = {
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
    } as never),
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
    patch: vi.fn(async () => {}), batch: vi.fn(async (_ops: { op: string; id: string }[]) => {}), update: vi.fn(async (_id: string, _value: unknown) => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
  fx.settings = { labsCommands: true };
  localStorage.clear();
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

const hosting = (): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: by, startedAt: 1, endedAt: null, timer: null, spotlight: null },
  me: { id: "me", name: "Rico", hand: false, host: true },
});
const bar = () => document.querySelector<HTMLElement>(".cmd-bar");
const input = () => must(bar()?.querySelector<HTMLInputElement>(".cmd-input"), "command field");
const rows = () => [...(bar()?.querySelectorAll<HTMLElement>(".cmd-row .cmd-title") ?? [])].map(r => r.textContent);
const typeIn = (text: string) => act(() => { const i = input(); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); });

describe("session commands", () => {
  it("does nothing on K while the Labs switch is off", async () => {
    fx.settings = {};
    await open(board());
    await key(document.body, "k");
    expect(bar()).toBeNull();
  });

  it("opens on K, lists the session's commands with their keys, and gives the keyboard back on Escape", async () => {
    await open(board());
    const first = card("First idea");
    await focus(first);
    await key(first, "k");
    expect(bar()?.getAttribute("aria-label")).toBe("Commands");
    expect(document.activeElement).toBe(input());
    expect(bar()?.textContent).toContain("On the cardFirst idea");
    expect(rows().slice(0, 2)).toEqual(["Vote for this card", "Edit this card"]);
    expect(bar()?.querySelector('[aria-selected="true"] .kbd')?.textContent).toBe("V");
    await key(input(), "Escape");
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(first);
  });

  it("writes plain words as a card, in the lane they start with", async () => {
    const room = await openLive(board());
    await key(document.body, "k");
    await typeIn("Short: rent bikes");
    expect(rows()[0]).toBe("Add “rent bikes” to Shortlist");
    await key(input(), "Enter");
    await settle();
    expect(bar()).toBeNull();
    expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ t: "card", text: "rent bikes", lane: "shortlist" }));
  });

  it("finds a card by its words and takes the keyboard to it", async () => {
    await open(board());
    await key(document.body, "k");
    await typeIn("second");
    const hit = must([...(bar()?.querySelectorAll<HTMLElement>(".cmd-row") ?? [])].find(r => r.dataset.group === "Cards"), "card row");
    await click(hit);
    await settle();
    await act(async () => { await new Promise(r => setTimeout(r, 80)); });
    expect(document.activeElement).toBe(card("Second idea"));
  });

  it("reacts on 1 to 5 and raises a hand on H while the session runs, and says so", async () => {
    fx.snap = hosting();
    await open(board());
    await key(document.body, "3");
    expect(fx.live.react).toHaveBeenCalledWith("love");
    await key(document.body, "h");
    expect(fx.live.raiseHand).toHaveBeenCalledWith(true);
    await settle();
    expect(root.textContent).toContain("Your hand is up");
  });

  it("leaves 1 to 5 and H alone before the session runs, and while typing", async () => {
    await open(board());
    await key(document.body, "1");
    await key(document.body, "h");
    expect(fx.live.react).not.toHaveBeenCalled();
    expect(fx.live.raiseHand).not.toHaveBeenCalled();
    fx.snap = hosting();
    for (const f of fx.listeners) await act(() => f());
    const field = must(lane("Ideas").querySelector<HTMLTextAreaElement>(".lane-add textarea"), "add field");
    await key(field, "2");
    expect(fx.live.react).not.toHaveBeenCalled();
  });

  it("starts a timer from a number, for whoever runs the session", async () => {
    fx.snap = hosting();
    await open(board());
    await key(document.body, "k");
    await typeIn("7");
    expect(rows()[0]).toBe("Timer for 7 minutes");
    await key(input(), "Enter");
    await settle();
    expect(fx.live.setTimer).toHaveBeenCalledWith(7);
  });

  it("takes N on a card to its lane's add field", async () => {
    await open(board());
    const one = card("Short one");
    await focus(one);
    await key(one, "n");
    await settle();
    expect(document.activeElement).toBe(lane("Shortlist").querySelector(".lane-add textarea"));
  });

  it("is in the More menu and in the keyboard sheet", async () => {
    await open(board());
    await click(named(root, "More"));
    const item = must([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(m => m.textContent?.includes("Commands")), "Commands item");
    expect(item.textContent).toContain("K");
    await click(item);
    await settle();
    expect(bar()).not.toBeNull();
    await key(input(), "Escape");
    await key(document.body, "?");
    const sheet = document.querySelector('[role="dialog"]');
    expect(sheet?.textContent).toContain("Labs: Session commands");
  });

  it("remembers what was used, and shows it first next time", async () => {
    fx.snap = hosting();
    await open(board());
    await key(document.body, "k");
    await typeIn("raise");
    await key(input(), "Enter");
    await settle();
    await key(document.body, "k");
    expect(bar()?.querySelector(".cmd-head")?.textContent).toBe("Recent");
    expect(rows()[0]).toBe("Raise your hand");
    expect(rows().filter(r => r === "Raise your hand")).toHaveLength(1);
  });
});
