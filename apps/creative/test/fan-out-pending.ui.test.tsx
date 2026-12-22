// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Card, Entry } from "../src/model";

const deny = vi.hoisted(() => vi.fn((): never => { throw new Error("Unexpected real Fan out fixture action"); }));
const fx = vi.hoisted(() => ({ room: undefined as unknown, send: vi.fn() }));
const me = { id: "me", name: "Fixture author" };
const scope = { kind: "personal", key: "fixture", label: { workspace: "Fixture" }, self: me };

vi.mock("@mini/sdk", () => ({
  CollabError: class extends Error {}, CollabConflictError: class extends Error {}, MiniApiError: class extends Error {},
  LIVE_KEY: "fixture-live",
  livePhase: deny, parseLiveState: deny, parseWorkOutline: deny,
  serveWorkHere: deny, workHereOf: deny, workHereSource: deny,
  feedbackNoteId: deny, fitFeedback: deny, serveWorkFeedback: deny,
  mini: {
    settings: { labsFanOut: true },
    collab: { scope: () => scope, onScope: () => () => {}, room: async () => fx.room },
    on: () => () => {}, request: deny, intents: { send: fx.send },
    ui: { setTitle: () => {}, openView: deny },
  },
  liveSession: () => ({
    snapshot: () => ({
      state: null, phase: "idle", people: [], hands: [], bursts: [],
      me: { id: "me", name: "Fixture author", hand: false, host: false },
      hostHere: false, canStart: true, canControl: false, canTakeOver: false,
    }),
    subscribe: () => () => {}, close() {}, lookAt() {},
  }),
}));
const { Session } = await import("../src/Session");
const ok = { ok: true, status: "ok", handler: "fake-builder" } as const;
const cancel = { ok: false, status: "cancelled", handler: null } as const;
const hold = <T,>() => {
  let settle!: (value: T) => void;
  const promise = new Promise<T>(resolve => { settle = resolve; });
  return { promise, settle };
};
function fakeRoom(wait: Promise<void>) {
  let entry: Entry<Card> = { id: "fixture-card", value: { t: "card", text: "Fixture build card", lane: "todo", by: me, at: 1 } };
  const listeners = new Set<() => void>();
  return {
    scope, status: "live", readOnly: false, capabilities: { canRead: true, canWrite: true, canArrange: true },
    entries: () => [entry], get: (id: string) => id === entry.id ? entry : undefined,
    arrangement: () => ({}), presence: () => [], setPresence: () => {}, close() {},
    subscribe: (kind: string, fn: () => void) => {
      if (kind === "change") listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    patch: vi.fn(async (id: string, change: Partial<Card>, base: Card) => {
      if (id !== entry.id || base.lane !== entry.value.lane || change.lane !== "doing") throw new Error("Unexpected fixture lane patch");
      await wait;
      entry = { ...entry, value: { ...entry.value, lane: "doing" } };
      for (const fn of [...listeners]) fn();
    }),
    update: deny, batch: deny,
  };
}
const menu = () => document.querySelector('[role="menu"][aria-label="Session options"]');
const command = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
  .find(el => el.textContent?.includes("Fan out 1 card in Builder"));
let root: HTMLDivElement;
const lane = () => root.querySelector('.card[data-card="fixture-card"]')?.closest("[data-lane]")?.getAttribute("data-lane");
const payload = { intent: "builder.fanout", data: { from: "Fixture board", lines: [{ text: "Fixture build card", by: "Fixture author" }] } };
async function show(wait: Promise<void>) {
  const room = fakeRoom(wait);
  fx.room = room;
  await act(async () => {
    render(<Session opening={{ session: "fixture-fan-out", title: "Fixture board", kind: "build" }} onBack={deny} />, root);
  });
  await vi.waitFor(() => expect(lane()).toBe("todo"));
  return room;
}
async function openMore() {
  expect(menu()).toBeNull();
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  if (!button) throw new Error("Missing Session More button");
  await act(() => button.click());
  await vi.waitFor(() => expect(menu()).not.toBeNull());
}
async function firstPress() {
  await openMore();
  const action = command();
  if (!action?.isConnected || action.disabled) throw new Error("Fan out fixture action did not reach an enabled entry");
  await act(() => action.click());
  await vi.waitFor(() => expect(menu()).toBeNull());
}
async function tryAgainWhileHeld() {
  await openMore();
  const action = command();
  if (action && !action.disabled && action.getAttribute("aria-disabled") !== "true") await act(() => action.click());
}
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.send.mockReset().mockResolvedValue(cancel);
  deny.mockClear();
  vi.stubGlobal("fetch", deny);
});
afterEach(async () => {
  try {
    await act(() => render(null, root));
    expect(deny).not.toHaveBeenCalled();
  } finally {
    root.remove();
    vi.unstubAllGlobals();
  }
});
it.each(["pending send", "pending lane update"] as const)("does not repeat the same Fan out while %s", async phase => {
  const send = hold<typeof ok | typeof cancel>();
  const move = hold<void>();
  fx.send.mockReturnValueOnce(send.promise);
  const room = await show(move.promise);
  try {
    await firstPress();
    expect(fx.send).toHaveBeenCalledExactlyOnceWith(payload);
    expect(room.patch).not.toHaveBeenCalled();
    if (phase === "pending lane update") {
      await act(async () => { send.settle(ok); await send.promise; });
      await vi.waitFor(() => expect(room.patch).toHaveBeenCalledTimes(1));
    }
    expect(lane()).toBe("todo");
    await tryAgainWhileHeld();
    expect(fx.send).toHaveBeenCalledExactlyOnceWith(payload);

    await act(async () => { send.settle(ok); move.settle(); await Promise.all([send.promise, move.promise]); });
    await vi.waitFor(() => expect(lane()).toBe("doing"));
    expect(room.patch).toHaveBeenCalledExactlyOnceWith("fixture-card", { lane: "doing" }, expect.objectContaining({ lane: "todo" }));
    await vi.waitFor(() => expect(root.textContent).toContain("1 card sent to Builder, now in Building."));
  } finally {
    await act(async () => { send.settle(cancel); move.settle(); await Promise.all([send.promise, move.promise]); });
  }
});
it("offers a fresh explicit Fan out after cancellation without automatically resending", async () => {
  const send = hold<typeof cancel>();
  fx.send.mockReturnValueOnce(send.promise).mockResolvedValueOnce(ok);
  const room = await show(Promise.resolve());
  try {
    await firstPress();
    await act(async () => { send.settle(cancel); await send.promise; });
    expect(fx.send).toHaveBeenCalledExactlyOnceWith(payload);
    expect(room.patch).not.toHaveBeenCalled();
    expect(lane()).toBe("todo");
    await firstPress();
    expect(fx.send.mock.calls).toEqual([[payload], [payload]]);
    await vi.waitFor(() => expect(lane()).toBe("doing"));
    expect(room.patch).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { send.settle(cancel); await send.promise; });
  }
});
