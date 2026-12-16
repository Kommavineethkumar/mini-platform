// @vitest-environment happy-dom
// The live moments of a session: the card on screen, a lane's top card, a moved card and a vote count that changed.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardOf, lanesOf, movedCards, tallyOf, topOf, voteId, type Entry, type Item } from "../src/model";
import { LANDED_MS, Session, STAGE_EXIT_MS } from "../src/Session";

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
const nova = { id: "nova", name: "Nova" };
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
const voteRow = (card: string, who = amy, at = 10): Row => ({ id: voteId(card, who.id), value: { t: "vote", card, by: who, at } });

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

describe("pure helpers", () => {
  const board = (rows: Row[]) => boardOf(rows as Entry<Item>[], "brainstorm", "me");
  const ideas = (rows: Row[]) => {
    const [first] = board(rows).lanes;
    if (!first) throw new Error("Missing Ideas lane");
    return first.cards;
  };

  it("marks a top card only in a lane of three or more with one clear leader", () => {
    const three = [cardRow("a", "A"), cardRow("b", "B"), cardRow("c", "C")];
    expect(topOf(ideas(three))).toBeNull();
    expect(topOf(ideas([...three, voteRow("b")]))).toBe("b");
    expect(topOf(ideas([...three, voteRow("b"), voteRow("c")]))).toBeNull();
    expect(topOf(ideas([...three, voteRow("b"), voteRow("c"), voteRow("c", nova)]))).toBe("c");
    expect(topOf(ideas([cardRow("a", "A"), cardRow("b", "B"), voteRow("b")]))).toBeNull();
  });

  it("finds the cards that changed lane between two boards", () => {
    const before = lanesOf(board([cardRow("a", "A"), cardRow("b", "B")]));
    const after = board([cardRow("a", "A", "shortlist"), cardRow("b", "B"), cardRow("n", "New", "decided")]);
    expect(movedCards(before, after)).toEqual(["a"]);
  });

  it("says a board at a glance in plain words", () => {
    expect(tallyOf({ cards: 0, votes: 0 })).toBe("");
    expect(tallyOf({ cards: 1, votes: 0 })).toBe("1 card");
    expect(tallyOf({ cards: 12, votes: 1 })).toBe("12 cards · 1 vote");
    expect(tallyOf({ cards: 12, votes: 5 })).toBe("12 cards · 5 votes");
  });
});

it("says the cards and the votes in the header", async () => {
  await open([cardRow("a", "Hack week"), cardRow("b", "Customer day"), voteRow("a")]);
  expect(root.querySelector("header.bar")?.textContent).toContain("Brainstorm · 2 cards · 1 vote");
});

it("marks the clear leader of a lane as Top, in a word with an icon", async () => {
  const rows = [cardRow("a", "Hack week"), cardRow("b", "Customer day"), cardRow("c", "Quiet hours"), voteRow("b")];
  const room = await open(rows);
  const mark = card("Customer day")?.querySelector(".top-mark");
  expect(mark?.textContent).toBe("Top");
  expect(mark?.querySelector("svg")).not.toBeNull();
  expect(root.querySelectorAll(".top-mark")).toHaveLength(1);
  // A tie has no leader.
  rows.push(voteRow("c"));
  await act(() => room.change());
  expect(root.querySelector(".top-mark")).toBeNull();
});

it("rolls a vote count the way it changed, and not on first paint", async () => {
  const rows = [cardRow("a", "Hack week")];
  const room = await open(rows);
  const count = () => card("Hack week")?.querySelector(".vote-n > span");
  expect(count()?.textContent).toBe("0");
  expect(count()?.className ?? "").toBe("");
  rows.push(voteRow("a"));
  await act(() => room.change());
  expect(count()?.textContent).toBe("1");
  expect(count()?.className).toBe("tick-up");
  rows.pop();
  await act(() => room.change());
  expect(count()?.className).toBe("tick-down");
});

describe("the card on screen", () => {
  it("is labelled in plain words, in large type, and takes another card in the same box", async () => {
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week"), cardRow("b", "Customer day")]);
    const first = root.querySelector("section.stage");
    expect(first?.querySelector(".stage-label")?.textContent).toBe("On screen for everyone");
    expect(first?.querySelector(".stage-text")?.textContent).toBe("Hack week");
    expect(first?.querySelector(".stage-meta")?.textContent).toBe("Ideas · Rico");
    await live(hosting("b"));
    const next = root.querySelector("section.stage");
    expect(next?.querySelector(".stage-text")?.textContent).toBe("Customer day");
    expect(next).toBe(first);
  });

  it("leaves as a picture with nothing to press, then is gone", async () => {
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week")]);
    vi.useFakeTimers();
    await live(hosting(null));
    const leaving = root.querySelector("section.stage.leaving");
    expect(leaving?.getAttribute("aria-hidden")).toBe("true");
    expect(leaving?.textContent).toContain("Hack week");
    expect(leaving?.querySelector("button")).toBeNull();
    // Drawn at the height the stage had, its buttons as pictures, in a slot that closes under it.
    expect(leaving?.querySelector(".stage-actions")?.textContent).toContain("Full view");
    expect(leaving?.parentElement?.classList.contains("stage-slot")).toBe(true);
    expect(leaving?.parentElement?.classList.contains("closing")).toBe(true);
    expect(root.querySelectorAll("section.stage")).toHaveLength(1);
    await act(() => { vi.advanceTimersByTime(STAGE_EXIT_MS); });
    expect(root.querySelector("section.stage")).toBeNull();
  });

  it("goes at once when motion is reduced", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    fx.snap = hosting("a");
    await open([cardRow("a", "Hack week")]);
    await live(hosting(null));
    expect(root.querySelector("section.stage")).toBeNull();
  });
});

describe("a moved card", () => {
  it("is marked in its new lane and kept in sight when this person moved it, then settles", async () => {
    const scroll = vi.fn();
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = scroll;
    try {
      const rows = [cardRow("a", "Hack week"), cardRow("b", "Customer day")];
      const room = await open(rows);
      room.patch.mockImplementationOnce(async () => {
        rows[0] = cardRow("a", "Hack week", "shortlist");
        room.change();
      });
      await click(named(card("Hack week") ?? root, "More for Hack week"));
      vi.useFakeTimers();
      await click(item("Move to Shortlist"));
      const moved = lane("Shortlist").querySelector(".card");
      expect(moved?.classList.contains("landed")).toBe(true);
      expect(moved?.querySelector(".landed-mark")?.textContent).toBe("Moved here");
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(card("Customer day")?.classList.contains("landed")).toBe(false);
      await act(() => { vi.advanceTimersByTime(LANDED_MS); });
      expect(root.querySelector(".card.landed, .landed-mark")).toBeNull();
    } finally {
      proto.scrollIntoView = had;
    }
  });

  it("is marked when someone else moves it, without scrolling this person's view", async () => {
    const scroll = vi.fn();
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = scroll;
    try {
      const rows = [cardRow("a", "Hack week"), cardRow("b", "Customer day")];
      const room = await open(rows);
      rows[1] = cardRow("b", "Customer day", "decided");
      await act(() => room.change());
      expect(lane("Decided").querySelector(".landed-mark")?.textContent).toBe("Moved here");
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = had;
    }
  });
});

describe("the keyboard and the board through a first session", () => {
  const ended = (): Record<string, unknown> => ({
    ...hosting(null), phase: "ended", canStart: true, canControl: false,
    state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: 2, timer: null, spotlight: null },
  });

  it("goes with a card moved from its menu to the card in its new lane", async () => {
    const rows = [cardRow("a", "Hack week"), cardRow("b", "Customer day")];
    const room = await open(rows);
    room.patch.mockImplementationOnce(async () => {
      rows[0] = cardRow("a", "Hack week", "shortlist");
      room.change();
    });
    const more = named(card("Hack week") ?? root, "More for Hack week");
    more?.focus();
    await click(more);
    await click(item("Move to Shortlist"));
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(lane("Shortlist").querySelector('.card[data-card="a"]'));
  });

  it("goes to the recap, opened for the end, when the host ends the session from the live bar", async () => {
    fx.snap = hosting(null);
    await open([cardRow("a", "Hack week")]);
    const bar = root.querySelector(".live-bar") as HTMLElement;
    await click(named(bar, "End"));
    const confirm = named(root.querySelector(".live-bar") as HTMLElement, "End session");
    confirm?.focus();
    await click(confirm);
    await live(ended());
    await act(async () => { await Promise.resolve(); });
    const toggle = root.querySelector<HTMLElement>(".recap-toggle");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(toggle);
    // After the end, the start section says the work stays rather than what starting adds.
    const start = root.querySelector('section.start[aria-label="Start the session"]');
    expect(start?.textContent).toContain("The cards and the recap stay here.");
    expect(start?.textContent).not.toContain("Starting adds");
  });

  it("eases the recap row in with the board's first card, not on a board that opens with cards", async () => {
    const rows: Row[] = [];
    const room = await open(rows);
    expect(root.querySelector("section.recap")).toBeNull();
    rows.push(cardRow("a", "Hack week"));
    await act(() => room.change());
    expect(root.querySelector("section.recap")?.classList.contains("arrive")).toBe(true);
    await act(() => render(null, root));
    await open([cardRow("a", "Hack week")]);
    expect(root.querySelector("section.recap")?.classList.contains("arrive")).toBe(false);
  });
});
