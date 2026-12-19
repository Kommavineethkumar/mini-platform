// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import type { Card, Entry, Person } from "../src/model";

const fx = vi.hoisted(() => ({ room: undefined as unknown, send: vi.fn(), openView: vi.fn() }));
vi.mock("@mini/sdk", async original => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: {
    settings: { labsFanOut: true }, on: () => () => {},
    collab: {
      scope: () => ({ kind: "personal", key: "fixture", label: { workspace: "Fixture" } }),
      onScope: () => () => {},
      room: async () => fx.room,
    },
    intents: { send: fx.send },
    ui: { setTitle: () => {}, openView: fx.openView },
  },
  liveSession: () => ({
    snapshot: () => ({
      state: null, phase: "idle", people: [], hands: [], bursts: [],
      me: { id: "me", name: "Fixture author", hand: false, host: true },
      hostHere: true, canStart: true, canControl: true, canTakeOver: false,
    }),
    subscribe: () => () => {}, close: () => {}, lookAt: vi.fn(),
  }),
}));

const me: Person = { id: "me", name: "Fixture author" };
const cardRow = (id: string, text: string, at: number): Entry<Card> => ({ id, value: { t: "card", text, lane: "todo", by: me, at } });
function fakeRoom(initial: Entry<Card>[]) {
  let rows = initial;
  const listeners = new Set<() => void>();
  const changed = () => { for (const listener of listeners) listener(); };
  const move = (id: string, lane: string) => {
    rows = rows.map(row => row.id === id ? { ...row, value: { ...row.value, lane } } : row);
    changed();
  };
  return {
    scope: { kind: "personal", key: "fixture", label: { workspace: "Fixture" }, self: me },
    status: "live", readOnly: false, capabilities: { canRead: true, canWrite: true, canArrange: true },
    entries: () => [...rows], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), close: () => {}, get: (id: string) => rows.find(row => row.id === id),
    subscribe: (kind: string, listener: () => void) => {
      if (kind === "change") listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    move,
    patch: vi.fn(async (id: string, change: Partial<Card>, base: Card) => {
      // Model an ordinary stale-base rejection, not an unconstrained write past a newer lane.
      const current = rows.find(row => row.id === id)?.value;
      if (!current || current.lane !== base.lane) throw new Error("Synthetic stale lane");
      if (change.lane) move(id, change.lane);
    }),
    update: vi.fn(async () => {}), batch: vi.fn(async () => {}),
  };
}

it.each(["some still eligible", "none still eligible", "cancelled"] as const)("only moves cards still in To build when the held Fan out intent finishes: %s", async mode => {
  const root = document.body.appendChild(document.createElement("div"));
  const room = fakeRoom([cardRow("changed", "First fixture card", 1), cardRow("still", "Second fixture card", 2)]);
  fx.room = room;
  fx.send.mockReset();
  fx.openView.mockReset();
  type Receipt = { ok: boolean; status: "ok" | "cancelled"; handler: string | null };
  let finish!: (result: Receipt) => void;
  const held = new Promise<Receipt>(resolve => { finish = resolve; });
  fx.send.mockImplementation(() => held);
  const cardLane = (id: string) => root.querySelector(`.card[data-card="${id}"]`)?.closest<HTMLElement>("section.lane")?.dataset.lane;
  const result: Receipt = mode === "cancelled" ? { ok: false, status: "cancelled", handler: null } : { ok: true, status: "ok", handler: "fixture-builder" };
  try {
    await act(async () => { render(<Session opening={{ session: "fan-fixture", title: "Fixture build", kind: "build" }} onBack={() => {}} />, root); });
    await vi.waitFor(() => expect(cardLane("still")).toBe("todo"));
    const more = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
    if (!more) throw new Error("Expected a Session More menu");
    await act(() => { more.click(); });
    const action = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(el => el.textContent?.includes("Fan out 2 cards in Builder"));
    if (!action) throw new Error("Expected the real Creative Fan out action");
    await act(() => { action.click(); });
    expect(fx.send).toHaveBeenCalledExactlyOnceWith({
      intent: "builder.fanout",
      data: { from: "Fixture build", lines: expect.arrayContaining([
        { text: "First fixture card", by: "Fixture author" },
        { text: "Second fixture card", by: "Fixture author" },
      ]) },
    });
    expect(room.patch).not.toHaveBeenCalled();

    // A newer same-room snapshot places the first card in Done while Builder's fixture receipt is held.
    await act(() => {
      room.move("changed", "done");
      if (mode === "none still eligible") room.move("still", "done");
    });
    await vi.waitFor(() => expect(cardLane("changed")).toBe("done"));
    await act(async () => { finish(result); await held; });
    if (mode === "some still eligible") {
      await vi.waitFor(() => expect(cardLane("still")).toBe("doing"));
      expect(room.patch).toHaveBeenCalledExactlyOnceWith("still", { lane: "doing" }, expect.objectContaining({ text: "Second fixture card", lane: "todo" }));
    } else {
      expect(cardLane("still")).toBe(mode === "cancelled" ? "todo" : "done");
      expect(room.patch).not.toHaveBeenCalled();
    }
    expect(cardLane("changed")).toBe("done");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
    expect(fx.send).toHaveBeenCalledTimes(1);
    expect(fx.openView).not.toHaveBeenCalled();
    if (mode !== "cancelled") await vi.waitFor(() => expect(root.textContent).toContain("2 cards sent to Builder."));
    expect(root.textContent).not.toContain("now in Building");
  } finally {
    finish(result);
    await act(async () => { render(null, root); });
    root.remove();
  }
});
