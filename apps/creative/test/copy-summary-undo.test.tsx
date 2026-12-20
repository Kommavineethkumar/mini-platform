// @vitest-environment happy-dom
// A fake clipboard and inert session notices only; no document or host writes.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { sayTold } from "../src/sessionInStep";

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
let root: HTMLDivElement;
let room: ReturnType<typeof fakeRoom>;
let result: (ok: boolean) => void;
let execBefore: PropertyDescriptor | undefined;
const undo = vi.fn(async () => true);
const clipboard = vi.fn();
const fallback = vi.fn(() => false);

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  room = fakeRoom(entries);
  fx.rooms = new Map([["s.first", room]]);
  const pending = new Promise<void>((resolve, reject) => {
    result = ok => ok ? resolve() : reject(new Error("Fixture clipboard refused"));
  });
  clipboard.mockReset().mockReturnValue(pending);
  fallback.mockClear();
  undo.mockClear();
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText: clipboard } as unknown as Clipboard);
  execBefore = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settingsListeners.clear();
  vi.restoreAllMocks();
  if (execBefore) Object.defineProperty(document, "execCommand", execBefore);
  else Reflect.deleteProperty(document, "execCommand");
});
const drain = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const offer = (said: string) => act(() => sayTold({ session: "first", room, said, undo }));
const undoNotice = () => root.querySelector(".creative-undo");
const pressCopy = async () => {
  const more = root.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
  if (!more) throw new Error("Missing Creative menu");
  await act(() => more.click());
  const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Session options"] button[role="menuitem"]')]
    .find(b => b.textContent?.trim() === "Copy summary");
  if (!item) throw new Error("Missing Copy summary");
  await act(() => item.click());
};
it.each([
  { startOffer: false, newer: true, ok: true, tag: "new offer on success" },
  { startOffer: true, newer: true, ok: true, tag: "replacement on success" },
  { startOffer: true, newer: true, ok: false, tag: "replacement on refusal" },
  { startOffer: true, newer: false, ok: true, tag: "same offer on success" },
  { startOffer: true, newer: false, ok: false, tag: "same offer on refusal" },
  { startOffer: false, newer: false, ok: true, tag: "copy alone" },
])("scopes Creative copy feedback to the original Undo: $tag", async ({ startOffer, newer, ok }) => {
  await act(async () => {
    render(<Session opening={{ session: "first", title: "Fixture", kind: "brainstorm" }} onBack={() => {}} />, root);
    await drain();
  });
  await act(drain);
  expect(root.querySelector(".card-text")?.textContent).toBe("Fixture note");
  if (startOffer) {
    await offer("Original recovery");
    expect(undoNotice()?.textContent).toContain("Original recovery");
  } else expect(undoNotice()).toBeNull();
  await pressCopy();
  expect(clipboard).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Fixture note"));
  if (newer) {
    await offer("New recovery");
    expect(undoNotice()?.textContent ?? "").toContain("New recovery");
  }

  await act(async () => { result(ok); await drain(); });

  if (newer) {
    expect(undoNotice()?.textContent ?? "").toContain("New recovery");
    expect(undoNotice()?.querySelector("button")?.isConnected).toBe(true);
    expect(root.textContent).not.toContain("summary could not be copied");
  } else {
    expect(undoNotice()).toBeNull();
    expect(root.textContent).toContain(ok ? "Summary copied" : "summary could not be copied");
  }
  expect(fallback).toHaveBeenCalledTimes(ok ? 0 : 1);
  expect(undo).not.toHaveBeenCalled();
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
});
