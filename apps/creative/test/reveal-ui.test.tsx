// @vitest-environment happy-dom
// Reveal together (Labs) on the screen: during a writing round, who is writing and who is done (never a word), "I'm done",
// a lane's ghost where someone writes, and an ending on the shared count. Off by default: the round is as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUND_ID } from "../src/round";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ setLive: (() => {}) as (x: unknown) => void, presence: [] as unknown[], room: undefined as unknown, settings: {} as Record<string, unknown>, live: {} as object, heard: [] as ((s: Record<string, unknown>) => void)[] }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); return () => {}; },
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false, ...fx.live,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(), setLive: fx.setLive,
    }),
  };
});

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const ben = { id: "ben", name: "Ben" };
const cardRow = (id: string, text: string, at: number, who = by): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => fx.presence, setPresence: vi.fn(), arrange: async () => {},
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

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.live = {};
  fx.heard = [];
  fx.presence = [];
  vi.restoreAllMocks();
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
function roundRows(starts: number, ends: number): Row[] {
  return [
    cardRow("c0", "Written before", starts - 5000, ben),
    cardRow("c1", "Ben's quiet idea", starts + 1000, ben),
    cardRow("c2", "My own idea", starts + 2000),
    { id: ROUND_ID, value: { t: "round", starts, ends, by, at: starts } },
  ];
}

describe("reveal together", () => {
  it("adds nothing to the round while its switch is off", async () => {
    const now = Date.now();
    await open({ labsRound: true }, roundRows(now - 10_000, now + 60_000));
    expect(root.querySelector(".round-bar")).not.toBeNull();
    expect(root.querySelector(".draft-strip")).toBeNull();
  });

  it("shows who is writing and where, without a word of it, and shares I'm done", async () => {
    const now = Date.now();
    const starts = now - 10_000;
    const shared: unknown[] = [];
    fx.setLive = (x) => { shared.push(x); };
    fx.presence = [{ id: "ben", name: "Ben", hue: 2, live: { "creative.draft": { r: starts, lane: "ideas", done: false } } }];
    await open({ labsRound: true, labsReveal: true }, roundRows(starts, now + 60_000));
    const strip = root.querySelector(".draft-strip");
    expect(strip?.querySelector('[aria-label="Ben: writing"]')).not.toBeNull();
    expect(strip?.textContent).toContain("1 writing");
    expect(root.querySelector('section.lane[data-lane="ideas"] .writing-ghost')?.getAttribute("aria-label")).toBe("Someone is writing here");
    expect(root.textContent).not.toContain("Ben's quiet idea");
    const done = [...root.querySelectorAll<HTMLElement>(".draft-strip button")].find((b) => b.textContent === "I'm done");
    await act(() => { done?.click(); });
    expect(shared.at(-1)).toEqual({ "creative.draft": { r: starts, lane: null, done: true } });
    expect(root.querySelector('.draft-strip [aria-label="You: done"]')).not.toBeNull();
  });

  it("with names off says how many are writing, never who", async () => {
    const now = Date.now(), starts = now - 10_000;
    fx.presence = [{ id: "ben", name: "Ben", hue: 2, live: { "creative.draft": { r: starts, lane: "ideas", done: false } } }];
    await open({ labsRound: true, labsReveal: true }, [...roundRows(starts, now + 60_000), { id: "names", value: { t: "names", off: true, by, at: starts } }]);
    const strip = root.querySelector(".draft-strip");
    expect(strip?.textContent).toContain("1 writing");
    expect(strip?.outerHTML).not.toContain("Ben");
    expect(strip?.querySelectorAll(".draft-face")).toHaveLength(1);
  });

  it("ends the round on the shared three-second count when it is finished early", async () => {
    const now = Date.now();
    const room = await open({ labsRound: true, labsReveal: true }, roundRows(now - 10_000, now + 60_000));
    const finish = [...root.querySelectorAll<HTMLElement>(".round-bar button")].find((b) => b.textContent === "Finish now");
    await act(() => { finish?.click(); });
    const sent = (room.update.mock.calls.at(-1) as unknown as [string, { ends: number }])[1];
    expect(sent.ends).toBeGreaterThan(Date.now() + 2000);
    expect(sent.ends).toBeLessThanOrEqual(Date.now() + 3000);
  });

  it("ends the round itself when everyone here is done", async () => {
    const now = Date.now();
    const starts = now - 10_000;
    // Vera can only look: there is nothing for her to finish, so nobody waits for her.
    fx.presence = [{ id: "ben", name: "Ben", hue: 2, live: { "creative.draft": { r: starts, lane: null, done: true } } }, { id: "vera", name: "Vera", role: "viewer", hue: 3 }];
    const room = await open({ labsRound: true, labsReveal: true }, roundRows(starts, now + 60_000));
    expect(room.update).not.toHaveBeenCalled();
    const done = [...root.querySelectorAll<HTMLElement>(".draft-strip button")].find((b) => b.textContent === "I'm done");
    await act(() => { done?.click(); });
    await settle();
    expect(room.update).toHaveBeenCalledWith(ROUND_ID, expect.objectContaining({ t: "round", starts }));
    const sent = (room.update.mock.calls.at(-1) as unknown as [string, { ends: number }])[1];
    expect(sent.ends).toBeLessThanOrEqual(Date.now() + 3000);
  });

  it("leaves the round to its own end when everyone is done but only someone who may not run the session could end it", async () => {
    const starts = Date.now() - 10_000, cara = { id: "cara", name: "Cara" };
    fx.presence = [{ id: "ben", name: "Ben", hue: 2, live: { "creative.draft": { r: starts, lane: null, done: true } } }];
    const everyoneDone = async (live: object) => {
      fx.live = { phase: "live", state: { on: true, host: cara, at: starts }, ...live };
      const room = await open({ labsRound: true, labsReveal: true }, roundRows(starts, Date.now() + 60_000));
      await act(() => { [...root.querySelectorAll<HTMLElement>(".draft-strip button")].find((b) => b.textContent === "I'm done")?.click(); });
      await settle();
      expect(root.querySelector('.draft-strip [aria-label="You: done"]')).not.toBeNull();
      const ended = (room.update.mock.calls as unknown as [string][]).filter(([id]) => id === ROUND_ID).length;
      await act(() => render(null, root));
      return ended;
    };
    // Cara runs it and her window is gone. This window comes first of those who are here, and still may not end it.
    expect(await everyoneDone({ hostHere: false, canControl: false })).toBe(0);
    expect(await everyoneDone({ state: { on: true, host: by, at: starts }, hostHere: true, canControl: true })).toBe(1);
  });
});
