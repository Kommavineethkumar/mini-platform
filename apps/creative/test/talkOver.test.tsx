// @vitest-environment happy-dom
// Talk over the differences (Trail, Labs; docs/design/trail.md). "Talk it over" on a board frame made into a Builder app arrives
// from Canvas as a review with the frame's parts (`screen`) and first cards seeded from how the app differs from the sketch
// (`seeded: { v: 1, cards: [{ text, part? }] }`). Creative, its lab on, reads them only from Canvas and only for a review, strictly
// (a malformed card dropped on its own, at most 12), lists them on the start sheet, and starts the session with them as ordinary
// cards about their parts in To change. Lab off: nothing read or added.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; value: unknown };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>,
  params: null as null | ((p: unknown) => unknown), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
      onScope: () => () => {},
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, on: () => () => {},
    request: async () => [{ id: "dev.mini.canvas", enabled: true }],
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { readSessionArrival } from "../src/handoff";
import { LIMITS, SKETCH_ID, validItem, type Card, type ScreenWords } from "../src/model";
import { arrivalSeeds, readSeedCard, readSeeded, SEED_LIMITS, seededNotice } from "../src/talkOver";

const by = { id: "me", name: "Rico" };
const SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];
const MISSING = { text: "Not in this frame now: the field “Due date”", part: { k: "field", t: "Due date" } };
const RENAMED = { text: "Sketch said “Log in”, this frame says “Sign in”", part: { k: "button", t: "Sign in" } };
const ADDED = { text: "Only in this frame: the button “Export”", part: { k: "button", t: "Export" } };
const seeded = (cards: unknown[] = [MISSING, RENAMED, ADDED]) => ({ v: 1, cards });
const arrival = (o: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Tally", kind: "review", cards: [], screen: SCREEN, seeded: seeded(), back: { go: "f1:2" }, ...o },
});

describe("what Creative reads of the seeded cards", () => {
  it("reads good cards, with their part as a card keeps it", () => {
    expect(readSeeded(seeded())).toEqual([
      { text: MISSING.text, about: { k: "field", t: "Due date" } },
      { text: RENAMED.text, about: { k: "button", t: "Sign in" } },
      { text: ADDED.text, about: { k: "button", t: "Export" } },
    ]);
    // A part is optional; the words are tidied as a starting card's are.
    expect(readSeedCard({ text: "  Talk about the order\r\n" })).toEqual({ text: "Talk about the order" });
    expect(readSeedCard({ text: "x".repeat(LIMITS.text) })?.text).toHaveLength(LIMITS.text);
  });

  it("drops a malformed card on its own: no words, too long, another key, or a part that does not read", () => {
    const bad: unknown[] = [
      null, "Not in the app yet", { text: "" }, { text: "   " }, { text: 7 }, { text: "x".repeat(LIMITS.text + 1) },
      { text: "Hi", by: "Asha" }, { text: "Hi", part: { k: "image", t: "Logo" } }, { text: "Hi", part: { k: "button", t: "Go", by: "Asha" } },
      { text: "Hi", part: { k: "button", t: "Two\nlines" } }, { text: "Hi", part: { k: "button", t: "x".repeat(61) } }, { text: "Hi", part: { k: "button" } },
      { text: "Hi", part: null }, { text: "Hi", part: "button" },
    ];
    for (const b of bad) expect(readSeedCard(b)).toBeNull();
    expect(readSeeded(seeded([MISSING, ...bad, ADDED])).map((c) => c.text)).toEqual([MISSING.text, ADDED.text]);
  });

  it("keeps at most 12, in the order they came", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ text: `Card ${i}`, part: { k: "field", t: `Field ${i}` } }));
    const read = readSeeded(seeded(many));
    expect(read).toHaveLength(SEED_LIMITS.cards);
    expect(read.at(-1)?.text).toBe("Card 11");
    // Malformed ones do not count toward the 12.
    expect(readSeeded(seeded([{ text: "" }, ...many])).at(-1)?.text).toBe("Card 11");
  });

  it("reads nothing but exactly { v: 1, cards }; only from Canvas, only for a review; never refuses the hand-off", () => {
    for (const s of [undefined, null, [], "cards", { cards: [MISSING] }, { v: 2, cards: [MISSING] }, { v: 1, cards: MISSING }, { v: 1, cards: [MISSING], by }]) {
      expect(readSeeded(s)).toEqual([]);
      expect(arrivalSeeds(arrival({ seeded: s }))).toBeNull();
      expect(readSessionArrival(arrival({ seeded: s }), Date.now())?.ok).toBe(true);
    }
    expect(arrivalSeeds(arrival())).toHaveLength(3);
    expect(arrivalSeeds(arrival({ from: "builder" }))).toBeNull();
    expect(arrivalSeeds(arrival({ kind: "brainstorm" }))).toBeNull();
    expect(arrivalSeeds(arrival({ seeded: seeded([{ text: "" }]) }))).toBeNull();
    expect(arrivalSeeds({ go: "f1:2" })).toBeNull();
    expect(seededNotice(3, "Canvas", ["To change"])).toBe("3 cards from Canvas added to To change.");
    expect(seededNotice(1, "Canvas", ["Works well", "To change", "To change"])).toBe("1 card from Canvas added to Works well and To change.");
  });
});

function fakeRoom(initial: Row[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; for (const fn of listeners) fn(); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.kv.clear(); fx.openView.mockReset(); fx.settings = { labsTrail: true };
  localStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };

describe("a session started to talk over the differences", () => {
  const mount = async () => {
    const sessions = fakeRoom([]);
    const session = fakeRoom([]);
    fx.rooms.set("sessions", sessions);
    fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    return { sessions, session };
  };
  const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); };
  const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const start = async () => {
    const b = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((x) => x.textContent?.trim() === "Start session");
    await act(async () => { b?.click(); });
    await flush();
    await flush();
  };
  const cards = (session: ReturnType<typeof fakeRoom>) => session.update.mock.calls.map((c) => c[1] as Card).filter((v) => v.t === "card");

  it("lists the cards on the sheet, each ticked, and starts the review with them as ordinary cards about their parts", async () => {
    const { sessions, session } = await mount();
    await send(arrival());
    expect(dialog()?.querySelector(".offer-cards .offer-label")?.textContent).toBe("Cards about what differs, in To change");
    expect([...(dialog()?.querySelectorAll(".offer-list li") ?? [])].map((li) => li.textContent)).toEqual([MISSING.text, RENAMED.text, ADDED.text]);
    expect(dialog()?.querySelector(".offer-cards .offer-count")?.textContent).toBe("All 3 cards will be added.");
    // Leave one out.
    const boxes = dialog()?.querySelectorAll<HTMLInputElement>('.offer-list input[type="checkbox"]');
    await act(async () => { boxes?.[1]?.click(); });
    expect(dialog()?.querySelector(".offer-cards .offer-count")?.textContent).toBe("2 of 3 cards will be added.");
    await start();
    expect(sessions.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "review" }));
    // The sketch shows the frame as it is now, as for any review of a sketch.
    expect(session.update.mock.calls.find((c) => c[0] === SKETCH_ID)?.[1]).toMatchObject({ t: "sketch", screen: SCREEN });
    const added = cards(session);
    expect(added.map((c) => ({ text: c.text, lane: c.lane, about: c.about }))).toEqual([
      { text: MISSING.text, lane: "change", about: { k: "field", t: "Due date" } },
      { text: ADDED.text, lane: "change", about: { k: "button", t: "Export" } },
    ]);
    // Ordinary cards: written by the person who started it, valid as any card, nothing from an app.
    for (const c of added) {
      expect(c.by).toEqual(by);
      expect(c.fromApp).toBeUndefined();
      expect(validItem("c1", c)).toBeNull();
    }
    expect(root.textContent).toContain("2 cards from Canvas added to To change.");
  });

  it("a hand-off with no seeded cards starts as a sketch review always did", async () => {
    const { session } = await mount();
    await send(arrival({ seeded: undefined }));
    expect(dialog()?.querySelector(".offer-cards")).toBeNull();
    expect(dialog()?.textContent).toContain("The session starts with no cards.");
    await start();
    expect(cards(session)).toHaveLength(0);
  });

  it("with the lab off, nothing is read or added", async () => {
    fx.settings = {};
    const { session } = await mount();
    await send(arrival());
    expect(dialog()?.querySelector(".offer-cards")).toBeNull();
    await start();
    expect(cards(session)).toHaveLength(0);
  });
});
