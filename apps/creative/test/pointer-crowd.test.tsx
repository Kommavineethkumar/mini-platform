// @vitest-environment happy-dom
// Everyone's pointers (Labs) in a crowd: with the switch on, a simulated session of 100 people moving their pointers
// redraws the pointer layer only, never the board (a card, a lane or the session around them).
import { options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crowdRoom } from "./support/crowdRoom";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "team", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: { labsPointers: true }, on: () => () => {}, ui: { setTitle: () => {} },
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

describe(`Everyone's pointers with ${PEOPLE} people`, () => {
  it("draws the pointers that move and nothing of the board", async () => {
    const crowd = await crowded();
    const n = 300;
    const d = await drawn(async () => {
      for (let t = 0; t < n; t++) await act(async () => { crowd.move(t % PEOPLE, t); });
    });
    expect(d.of(/^PointerLayer$/)).toBeGreaterThan(0);
    expect(d.of(/^CardItem/)).toBe(0);
    expect(d.of(/^LaneColumn/)).toBe(0);
    expect(d.of(/^Session$/)).toBe(0);
    expect(d.ms / n).toBeLessThan(10);
  });
});
