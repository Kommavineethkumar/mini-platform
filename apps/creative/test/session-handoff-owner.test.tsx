// @vitest-environment happy-dom
// Catch up (Labs): opening a session you have been in before says what came in since, marks those cards and walks
// through them. Off by default, and with the switch off the board is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), request: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>, settingsListeners: new Set<(value: Record<string, unknown>) => void>() }));

vi.mock("@mini/sdk", () => {
  const unused = () => { throw new Error("Outside passive synthetic Creative fixture"); };
  return {
    CollabError: class extends Error {}, CollabConflictError: class extends Error {}, MiniApiError: class extends Error {},
    LIVE_KEY: "fixture-live",
    livePhase: unused, parseLiveState: unused, parseWorkOutline: unused,
    serveWorkHere: unused, workHereOf: unused, workHereSource: unused,
    feedbackNoteId: unused, fitFeedback: unused, serveWorkFeedback: unused,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) },
      get settings() { return fx.settings; },
      on: (event: string, listener: (value: Record<string, unknown>) => void) => {
        if (event !== "settings") return () => {};
        fx.settingsListeners.add(listener);
        return () => { fx.settingsListeners.delete(listener); };
      },
      request: fx.request,
      ui: { setTitle: () => {}, openView: fx.openView },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const by = { id: "me", name: "Rico" };
function fakeRoom(list: { id: string; value: unknown }[]) {
  const status: CollabStatus = "live";
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event === "change") listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => {
      list = [...list.filter(e => e.id !== id), { id, value }];
      for (const cb of listeners) cb();
    }),
  };
}
const entries = [{ id: "one", value: { t: "card", text: "Fixture note", lane: "ideas", by, at: 10 } }];
const earlier = [{ from: "canvas" as const, title: "Fixture board", at: 1 }];
const apps = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.builder", enabled: true }];
let root: HTMLDivElement;
let first: ReturnType<typeof fakeRoom>;
let next: ReturnType<typeof fakeRoom>;
let reply: (apps: unknown) => void;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  first = fakeRoom(entries);
  next = fakeRoom(entries);
  fx.rooms = new Map([["s.first", first], ["s.next", next]]);
  fx.settings = { labsTrail: true };
  const pending = new Promise<unknown>(resolve => { reply = resolve; });
  fx.request.mockReset().mockImplementation((method, path) => {
    if (method !== "GET" || path !== "/api/v1/apps?context=current") throw new Error("Unexpected fixture request");
    return pending;
  });
  fx.openView.mockReset();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settingsListeners.clear();
});
const drain = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const draw = async (session: string) => {
  await act(async () => { render(<Session opening={{ session, title: `Fixture ${session}`, kind: "brainstorm" }} onBack={() => {}} trail={earlier} />, root); await drain(); });
  await act(drain);
  expect(root.querySelector(".heading")?.textContent).toContain(`Fixture ${session}`);
  expect(root.querySelector(".card-text")?.textContent).toBe("Fixture note");
};
const press = async (label: string) => {
  const more = root.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
  if (!more) throw new Error("Missing Creative menu");
  await act(() => more.click());
  const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Session options"] button[role="menuitem"]')]
    .find(b => b.textContent?.trim() === label);
  if (!item) throw new Error(`Missing ${label}`);
  await act(async () => { item.click(); await drain(); });
};
const finish = (inventory: unknown) => act(async () => { reply(inventory); await drain(); });
const noWrites = () => {
  for (const room of [first, next]) {
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  }
};
const destinations = [
  ["Put on a board", "dev.mini.canvas"],
  ["Make an app from this", "dev.mini.builder"],
] as const;

it.each(destinations)("keeps fixture handoffs on their originating Creative visit: %s", async (label, destination) => {
  await draw("first");
  await press(label);
  expect(fx.request).toHaveBeenCalledTimes(1);
  expect(fx.openView).not.toHaveBeenCalled();
  await draw("next");
  await finish(apps);
  expect(fx.openView).not.toHaveBeenCalled();
  await press(label);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    app: destination, view: "main", params: { handoff: expect.objectContaining({ back: expect.objectContaining({ session: "next" }), trail: earlier }) },
  }));
  noWrites();
});

it("keeps fixture handoffs on their originating Creative visit: late missing destination", async () => {
  await draw("first");
  await press("Put on a board");
  await draw("next");
  await finish([]);
  expect(fx.openView).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Canvas is not installed here");
  await press("Put on a board");
  expect(root.textContent).toContain("Canvas is not installed here");
  noWrites();
});

it.each(destinations)("keeps fixture handoffs on their originating Creative visit: Trail off for %s", async (label, destination) => {
  await draw("first");
  await press(label);
  expect(fx.request).toHaveBeenCalledTimes(1);
  await act(() => {
    fx.settings = { labsTrail: false };
    for (const listener of fx.settingsListeners) listener(fx.settings);
  });
  await finish(apps);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    app: destination, view: "main", params: { handoff: expect.objectContaining({ back: expect.objectContaining({ session: "first" }) }) },
  }));
  expect(fx.openView.mock.calls[0]?.[0].params.handoff).not.toHaveProperty("trail");
  noWrites();
});
