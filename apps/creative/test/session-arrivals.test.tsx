// @vitest-environment happy-dom
// A card someone else adds while the person is here: marked New for a moment, quietly.
import { type CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardOf, cardIdsOf, newCards, type Entry, type Item } from "../src/model";
import { ARRIVED_MS, Session } from "../src/Session";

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
const amy = { id: "amy", name: "Amy" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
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
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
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

const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text);
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const named = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const item = (name: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(i => i.textContent?.trim() === name);
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

const byAmy = (id: string, text: string, at = 5): Row => ({ id, value: { t: "card", text, lane: "ideas", by: amy, at } });

it("finds only the cards someone else added since the last look", () => {
  const before = cardIdsOf(boardOf([cardRow("a", "Hack week")] as Entry<Item>[], "brainstorm", "me"));
  const after = boardOf([cardRow("a", "Hack week"), cardRow("b", "Mine", "ideas", 2), byAmy("c", "Theirs")] as Entry<Item>[], "brainstorm", "me");
  expect(newCards(before, after, "me")).toEqual(["c"]);
});

it("does not mark what the room held when it opened", async () => {
  await open([byAmy("a", "Hack week")]);
  expect(root.querySelector(".new-mark, .card.arrived")).toBeNull();
});

it("marks a card someone else adds as New in a word, without moving focus or scrolling, then lets it go", async () => {
  const scroll = vi.fn();
  const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
  const had = proto.scrollIntoView;
  proto.scrollIntoView = scroll;
  try {
    const rows = [cardRow("a", "Hack week")];
    const room = await open(rows);
    const field = lane("Ideas").querySelector<HTMLInputElement>(".lane-add input");
    field?.focus();
    vi.useFakeTimers();
    rows.push(byAmy("b", "Customer day"));
    await act(() => room.change());
    const added = card("Customer day");
    expect(added?.classList.contains("arrived")).toBe(true);
    const mark = added?.querySelector(".new-mark");
    expect(mark?.textContent).toBe("New");
    expect(mark?.getAttribute("title")).toBe("Just added by Amy");
    expect(card("Hack week")?.querySelector(".new-mark")).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(scroll).not.toHaveBeenCalled();
    // A vote landing meanwhile does not keep the mark.
    await act(() => { vi.advanceTimersByTime(ARRIVED_MS / 2); });
    rows.push({ id: "v:b:amy", value: { t: "vote", card: "b", by: amy, at: 9 } });
    await act(() => room.change());
    await act(() => { vi.advanceTimersByTime(ARRIVED_MS / 2); });
    expect(root.querySelector(".new-mark, .card.arrived")).toBeNull();
  } finally {
    proto.scrollIntoView = had;
  }
});

it("does not mark a card this person adds", async () => {
  const rows = [cardRow("a", "Hack week")];
  const room = await open(rows);
  rows.push(cardRow("b", "My idea", "ideas", 3));
  await act(() => room.change());
  expect(card("My idea")).toBeTruthy();
  expect(root.querySelector(".new-mark")).toBeNull();
});
