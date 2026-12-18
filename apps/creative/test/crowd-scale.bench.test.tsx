// @vitest-environment happy-dom
// Creative with a crowd: a simulated session of 100 people and 300 cards, with the SDK's real live session on it.
// Guards what a crowd must never do to the board, by counting what is drawn (counts do not wobble with the machine):
//   - a pointer move or a heartbeat draws nothing at all;
//   - a reaction or a raised hand draws the live bar and one row of the people list, never a card or a lane;
//   - someone joining draws the header and lists, never a card;
//   - one card edited elsewhere draws that card and its lane only, and no row of the people list.
// It also logs the time each step took and holds it to a ceiling far above what it takes now, so a slip that makes
// a crowd ten times slower is caught without the test failing on a slow machine.
import { options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crowdRoom } from "./support/crowdRoom";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "team", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
}));
const { Session } = await import("../src/Session");

const PEOPLE = 100;
const CARDS = 300;

/** Component renders by name while `fn` runs. `__r` is Preact's hook just before a component renders (`_render`). */
async function drawn(fn: () => Promise<void>): Promise<{ total: number; of: (name: RegExp) => number; ms: number }> {
  const hooks = options as unknown as { __r?: (v: VNode) => void };
  const prev = hooks.__r;
  const names = new Map<string, number>();
  let total = 0;
  hooks.__r = (v) => {
    total++;
    const t = v.type as { displayName?: string; name?: string } | string;
    const n = typeof t === "string" ? t : t.displayName ?? t.name ?? "";
    names.set(n, (names.get(n) ?? 0) + 1);
    prev?.(v);
  };
  const t0 = performance.now();
  try { await fn(); } finally { hooks.__r = prev; }
  const ms = performance.now() - t0;
  return { total, ms, of: (re) => [...names].reduce((s, [n, c]) => (re.test(n) && !n.startsWith("Memo(") ? s + c : s), 0) };
}

let root: HTMLElement | null = null;
afterEach(async () => { const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; } });

async function crowded() {
  const crowd = crowdRoom({ people: PEOPLE, cards: CARDS, live: true });
  fx.room = crowd.room;
  const el = document.body.appendChild(document.createElement("div"));
  root = el;
  await act(async () => { render(<Session opening={{ session: "crowd", title: "All hands", kind: "brainstorm" }} onBack={() => {}} />, el); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(root.querySelectorAll(".card").length).toBeGreaterThan(50);
  return crowd;
}

const CARD = /^CardItem/;
const LANE = /^LaneColumn/;
const LIST = /^LivePeople$/;
const ROW = /^LivePersonRow/;
const log = (what: string, n: number, d: { total: number; ms: number }) =>
  console.log(`[creative crowd ${PEOPLE} people, ${CARDS} cards] ${what}: ${n} in ${d.ms.toFixed(0)} ms (${(d.ms / n).toFixed(2)} ms each), ${(d.total / n).toFixed(1)} components drawn each`);

describe(`Creative with ${PEOPLE} people`, () => {
  it("draws nothing when pointers move or heartbeats come in", async () => {
    const crowd = await crowded();
    const n = 500;
    const d = await drawn(async () => {
      for (let t = 0; t < n; t++) await act(async () => { if (t % 5 === 0) crowd.beat(t % PEOPLE); else crowd.move(t % PEOPLE, t); });
    });
    log("pointer moves and heartbeats", n, d);
    expect(d.total).toBe(0);
    // Was 16 ms each before the board stopped following pointers.
    expect(d.ms / n).toBeLessThan(2);
  });

  it("draws the live bar for a reaction, never a card or a lane", async () => {
    let crowd!: Awaited<ReturnType<typeof crowded>>;
    const opened = await drawn(async () => { crowd = await crowded(); });
    // Each person is a row of their own in the people list, so one can be drawn without the rest.
    expect(opened.of(ROW)).toBeGreaterThanOrEqual(PEOPLE);
    const n = 100;
    const d = await drawn(async () => {
      for (let t = 0; t < n; t++) await act(async () => { crowd.react(t % PEOPLE, 1_700_000_000_000 + t); });
    });
    log("reactions", n, d);
    // The people list is open, and redraws the one person who reacted, not all hundred.
    expect(d.of(LIST)).toBeGreaterThan(0);
    expect(d.of(ROW)).toBeLessThanOrEqual(d.of(LIST));
    expect(d.of(CARD)).toBe(0);
    expect(d.of(LANE)).toBe(0);
    expect(d.of(/^Session$/)).toBe(0);
    expect(d.total / n).toBeLessThanOrEqual(25);
    expect(d.ms / n).toBeLessThan(40);
  });

  it("draws no card when people come in", async () => {
    const crowd = await crowded();
    const n = 30;
    const d = await drawn(async () => {
      for (let t = 0; t < n; t++) await act(async () => { crowd.join(PEOPLE + t); });
    });
    log("people joining", n, d);
    expect(d.of(CARD)).toBe(0);
    // Each list draws the newcomer's row; everyone already in it stays as drawn.
    expect(d.of(ROW)).toBeLessThanOrEqual(d.of(LIST));
    expect(d.ms / n).toBeLessThan(60);
  });

  it("draws only the card that changed, and its lane, when someone edits elsewhere", async () => {
    const crowd = await crowded();
    const n = 30;
    const d = await drawn(async () => {
      for (let t = 0; t < n; t++) await act(async () => { crowd.edit(t, `Edited idea ${t}`); });
    });
    log("cards edited elsewhere", n, d);
    expect(d.of(ROW)).toBe(0);
    expect(d.of(CARD)).toBe(n);
    expect(d.of(LANE)).toBe(n);
    expect(d.ms / n).toBeLessThan(60);
  });
});
